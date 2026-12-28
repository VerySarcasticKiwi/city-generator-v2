/** Road surface geometry from the road graph, to scale.
 *
 * The graph is first joined into ways: runs of edges of one class through nodes where nothing
 * else meets (and straight through highway overpasses). Each way is drawn as ribbons for every
 * band of its cross-section, trimmed back at each junction. A junction gets one pavement
 * polygon whose sides are the trimmed ends of its arms, joined by kerb curves round each corner
 * (a quadratic curve through the point where the two kerb lines meet), so arms and junction
 * share edges exactly: no gaps and no overlaps. Corners get concrete aprons, junction arms get
 * zebra crosswalks, arterials get stop bars, and cul-de-sacs a turning circle.
 *
 * The output is plain triangles per material, so it can be tested without a GPU. */

import type { RoadNetwork } from "../../gen/types";
import type { RoadClass } from "../../gen/roads/classes";
import { CLASS_RANK, CUL_DE_SAC_PAVED_RADIUS_M, EURO_TURNING_RADIUS_M, PLAIN_END_RADIUS_M, ROAD_SPECS } from "../../gen/roads/classes";
import { isLimitedAccess } from "../../gen/roads/interchanges";
import type { P2 } from "../../gen/geom";
import type { RoadVariant } from "../../gen/roads/graph";
import { CORNER_RADIUS_M, CROSS_SECTIONS, DASH_M, GAP_M, LINE_W, sectionOf, type Surface } from "./crossSections";

export type Material =
  | "asphalt-local" | "asphalt-arterial" | "asphalt-highway" | "asphalt-lane" | "asphalt-ramp"
  | "sidewalk" | "verge" | "median" | "parapet"
  | "bike" | "tram" | "rail" | "paving"
  | "mark-white" | "mark-yellow";

export interface Way {
  cls: RoadClass;
  variant?: RoadVariant;
  rowM?: number;
  nodes: number[];
  pts: P2[];
  /** Per segment: carried on a bridge. */
  bridge: boolean[];
  lengthM: number;
  /** Trim at each end, metres along the way. */
  trim: [number, number];
  /** Drawn this much above its class: the upper highway where two highways cross. */
  lift?: number;
}

export interface Arm {
  way: number;
  atStart: boolean;
  /** Unit direction away from the junction. */
  dir: P2;
  cls: RoadClass;
  variant?: RoadVariant;
  rowM?: number;
  setback: number;
  /** Kerb points where the arm's pavement meets the junction polygon. */
  left: P2;
  right: P2;
}

export interface Junction {
  node: number;
  arms: Arm[];
  /** Pavement polygon, counter-clockwise. */
  pavement: P2[];
}

export interface RoadGeometry {
  ways: Way[];
  junctions: Junction[];
  /** Flat triangle lists (x, y, z per vertex) by material. */
  tris: Map<Material, number[]>;
  /** The spans carried on bridges, at their true height (only where `RoadOptions.spans` is given). */
  decks: Map<Material, number[]>;
}

/** A stretch of a way between two distances along it. */
export interface Span {
  from: number;
  to: number;
}

export interface RoadOptions {
  /** The stretches of a way that leave the ground (sorted, apart). They go into `decks` instead of
   * the flat map, at the height `deckZ` gives for a point and its distance along the way. */
  spans?: (w: Way) => Span[];
  deckZ?: (w: Way, s: number, p: P2) => number;
  /** Open water and railway tracks: a highway's grass verge stops there. */
  noVerge?: (x: number, y: number) => boolean;
  /** Whether a junction with these arms has crosswalks (all of three arms or more if left out). */
  crossings?: (at: P2, arms: Arm[]) => boolean;
  /** European streets: white markings, trams, bike lanes and closed lanes as the edges say. */
  euro?: boolean;
  /** Junctions drawn as roundabouts: outer edge of the carriageway and radius of the island. */
  roundabouts?: { node: number; r: number; island: number }[];
}

/** Ramps lie just under the highway, so where one leaves the main line it runs out from under the
 * highway's pavement, as a taper does. */
const Z_CLASS: Record<RoadClass, number> = { lane: 0.38, local: 0.4, arterial: 0.43, ramp: 0.46, highway: 0.5 };
/** Highway embankment grass: above lots and rail land, below every road surface. */
const Z_HIGHWAY_VERGE = 0.3;
const Z_SURFACE: Record<Surface | "junction" | "mark", number> = { verge: 0, sidewalk: 0.002, median: 0.002, asphalt: 0.004, bike: 0.004, tram: 0.004, paving: 0.004, rail: 0.0065, junction: 0.005, mark: 0.008 };
const CURVE_STEPS = 6;
/** Decks are drawn in pieces no longer than this, so they follow the road's profile, m. */
const DECK_STEP_M = 5;
/** Markings lie this far above the deck, m: enough not to flicker seen from a distance. */
const DECK_MARK_M = 0.06;
/** Depth of a bridge's edge beams below the roadway, and height of its parapet, m. */
const BEAM_M = 1.5;
const PARAPET_M = 1;

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const len = (a: P2) => Math.hypot(a[0], a[1]);
const unit = (a: P2): P2 => mul(a, 1 / (len(a) || 1));
const left = (d: P2): P2 => [-d[1], d[0]];

export function buildRoadGeometry(net: RoadNetwork, opts: RoadOptions = {}): RoadGeometry {
  const tris = new Map<Material, number[]>(), decks = new Map<Material, number[]>();
  const emit = (m: Material, z: number, a: P2, b: P2, c: P2) => {
    let arr = tris.get(m);
    if (!arr) tris.set(m, (arr = []));
    // Keep every triangle counter-clockwise (facing up).
    const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) >= 0;
    const [p, q] = ccw ? [b, c] : [c, b];
    arr.push(a[0], a[1], z, p[0], p[1], z, q[0], q[1], z);
  };
  const quad = (m: Material, z: number, a: P2, b: P2, c: P2, d: P2) => {
    emit(m, z, a, b, c);
    emit(m, z, a, c, d);
  };

  const ways = buildWays(net);
  const euro = !!opts.euro;
  const circles = new Map((opts.roundabouts ?? []).map((r) => [r.node, r]));
  const P = (n: number): P2 => [net.nodes[n].x, net.nodes[n].y];
  const deg = new Uint16Array(net.nodes.length);
  const onHighway = new Uint8Array(net.nodes.length);
  for (const e of net.edges) { deg[e.a]++; deg[e.b]++; if (e.cls === "highway") onHighway[e.a] = onHighway[e.b] = 1; }

  // Way ends grouped by node.
  const ends = new Map<number, { way: number; atStart: boolean }[]>();
  ways.forEach((w, k) => {
    for (const atStart of [true, false]) {
      const n = atStart ? w.nodes[0] : w.nodes[w.nodes.length - 1];
      if (!ends.has(n)) ends.set(n, []);
      ends.get(n)!.push({ way: k, atStart });
    }
  });

  const junctions: Junction[] = [];
  for (const [node, list] of ends) {
    if (list.length < 2) continue; // dead end (cul-de-sac) or a lone way end at an overpass
    // Ramps end under the highway they leave: no junction pavement there.
    if (list.every(({ way }) => ways[way].cls === "ramp") && onHighway[node]) continue;
    const c = P(node);
    const arms: Arm[] = list.map(({ way, atStart }) => {
      const w = ways[way];
      const next = atStart ? w.pts[1] : w.pts[w.pts.length - 2];
      return { way, atStart, dir: unit(sub(next, c)), cls: w.cls, variant: w.variant, rowM: w.rowM, setback: 0, left: c, right: c };
    });
    arms.sort((a, b) => Math.atan2(a.dir[1], a.dir[0]) - Math.atan2(b.dir[1], b.dir[0]));
    const m = arms.length;
    const circle = circles.get(node);
    if (circle) {
      roundabout(node, c, arms, circle);
      continue;
    }
    const hp = (a: Arm) => sectionOf(a, euro).halfPavement;
    const ho = (a: Arm) => sectionOf(a, euro).halfOuter;
    // Corner between arm i's left kerb and arm i+1's right kerb, at offsets hi and hj.
    const corner = (i: number, hi: number, hj: number): P2 => {
      const A = arms[i], B = arms[(i + 1) % m];
      const pa = add(c, mul(left(A.dir), hi)), pb = add(c, mul(left(B.dir), -hj));
      const x = lineIntersect(pa, A.dir, pb, B.dir);
      const far = 3 * Math.max(hi, hj);
      if (!x || len(sub(x, c)) > far || (m === 2 && Math.abs(dot(A.dir, B.dir)) > 0.985)) return mul(add(pa, pb), 0.5);
      return x;
    };
    const inner = arms.map((_, i) => corner(i, hp(arms[i]), hp(arms[(i + 1) % m])));
    const outer = arms.map((_, i) => corner(i, ho(arms[i]), ho(arms[(i + 1) % m])));
    arms.forEach((a, i) => {
      const prev = (i - 1 + m) % m;
      let s = 0;
      for (const p of [inner[prev], inner[i], outer[prev], outer[i]]) s = Math.max(s, dot(sub(p, c), a.dir));
      const w = ways[a.way];
      a.setback = Math.min(s + CORNER_RADIUS_M, 0.45 * w.lengthM);
      w.trim[a.atStart ? 0 : 1] = a.setback;
      const base = add(c, mul(a.dir, a.setback));
      a.left = add(base, mul(left(a.dir), hp(a)));
      a.right = add(base, mul(left(a.dir), -hp(a)));
    });
    const pavement: P2[] = [];
    arms.forEach((a, i) => {
      const b = arms[(i + 1) % m];
      pavement.push(a.right, a.left, ...curve(a.left, inner[i], b.right));
    });
    junctions.push({ node, arms, pavement });

    // Pavement: fan from the node (the polygon is star-shaped around it).
    const z = Math.max(...arms.map((a) => Z_CLASS[a.cls])) + Z_SURFACE.junction;
    const mat = arms.every((a) => a.variant === "ped") ? "paving" : asphaltOf(arms.reduce((best, a) => (rank(a.cls) > rank(best) ? a.cls : best), arms[0].cls));
    for (let k = 0; k < pavement.length; k++) emit(mat, z, c, pavement[k], pavement[(k + 1) % pavement.length]);

    // Corner aprons between two kerbed arms.
    arms.forEach((a, i) => {
      const b = arms[(i + 1) % m];
      if (isLimitedAccess(a.cls) || isLimitedAccess(b.cls)) return;
      const ia = curve(a.left, inner[i], b.right, true);
      const oa = add(add(c, mul(a.dir, a.setback)), mul(left(a.dir), ho(a)));
      const ob = add(add(c, mul(b.dir, b.setback)), mul(left(b.dir), -ho(b)));
      const oc = curve(oa, outer[i], ob, true);
      const za = Math.min(Z_CLASS[a.cls], Z_CLASS[b.cls]) + Z_SURFACE.sidewalk;
      const apron = a.variant === "ped" && b.variant === "ped" ? "paving" : "sidewalk";
      for (let k = 0; k + 1 < ia.length; k++) quad(apron, za, ia[k], ia[k + 1], oc[k + 1], oc[k]);
    });

    // Tram tracks run on through the junction.
    if (euro) for (const [i, a] of arms.entries()) for (const b of arms.slice(i + 1)) if (isTram(a) && isTram(b)) tracks([add(c, mul(a.dir, a.setback)), c, add(c, mul(b.dir, b.setback))], z);
    // Crosswalks and stop bars where three or more streets meet.
    // (On European side streets people cross where they like.)
    if (m >= 3 && (euro ? arms.some((a) => a.cls === "arterial") : opts.crossings?.(c, arms) ?? true)) {
      for (const a of arms) {
        if (isLimitedAccess(a.cls) || a.variant === "ped" || ways[a.way].lengthM < 2 * a.setback + 12) continue;
        const h = hp(a), n = left(a.dir), zM = Z_CLASS[a.cls] + Z_SURFACE.mark;
        const at = (s: number, y: number) => add(add(c, mul(a.dir, a.setback + s)), mul(n, y));
        for (let y = -h + 0.6; y + 0.6 <= h - 0.4; y += 1.2) quad("mark-white", zM, at(0.6, y), at(3.6, y), at(3.6, y + 0.6), at(0.6, y + 0.6));
        if (a.cls === "arterial") quad("mark-white", zM, at(4.4, 0.3), at(4.9, 0.3), at(4.9, h - 0.3), at(4.4, h - 0.3));
      }
    }
  }

  // Highways keep a 90 m right-of-way: grass embankments either side of the shoulders, drawn
  // under every other road so crossing streets and ramps sit on top.
  const hwOuter = ROAD_SPECS.highway.rightOfWayM / 2 - 1;
  ways.forEach((w) => {
    if (w.cls !== "highway") return;
    const whole = cut(w, 0, w.lengthM), { noVerge } = opts;
    const pieces: { run: Run; h: number }[] = [{ run: noVerge ? densify(whole, 15) : whole, h: CROSS_SECTIONS.highway.halfOuter }];
    // Under a bridge the grass runs right across, seen from the side.
    for (const s of opts.spans?.(w) ?? []) pieces.push({ run: densify(cut(w, s.from, s.to), 15), h: 0 });
    for (const { run, h } of pieces) {
      if (run.pts.length < 2) continue;
      const normals = miterNormals(run.pts);
      for (const sign of [1, -1]) {
        const far = h ? hwOuter : CROSS_SECTIONS.highway.halfOuter;
        // The verge ends at the water's edge, or at the tracks.
        const reach = run.pts.map((p, k) => {
          let r = far;
          if (noVerge) for (r = h; r < far; r += 3) { const q = add(p, mul(normals[k], sign * r)); if (noVerge(q[0], q[1])) break; }
          return Math.min(r, far);
        });
        for (let k = 0; k + 1 < run.pts.length; k++) {
          if (run.bridge[k] && !noVerge) continue;
          const a = run.pts[k], b = run.pts[k + 1], na = normals[k], nb = normals[k + 1];
          quad("verge", Z_HIGHWAY_VERGE, add(a, mul(na, sign * h)), add(b, mul(nb, sign * h)), add(b, mul(nb, sign * reach[k + 1])), add(a, mul(na, sign * reach[k])));
        }
      }
    }
  });

  // Ribbons for each way's bands, then lane markings.
  ways.forEach((w) => {
    const xs = sectionOf(w, euro);
    for (const run of groundRuns(w, w.trim[0], w.lengthM - w.trim[1], opts)) {
      const normals = miterNormals(run.pts);
      for (const band of xs.bands) {
        for (const sign of [1, -1]) {
          const o1 = sign * band.from, o2 = sign * band.to;
          for (let k = 0; k + 1 < run.pts.length; k++) {
            const bridge = run.bridge[k];
            const mat: Material = band.surface === "asphalt" ? asphaltOf(w.cls) : bridge && KERBSIDE.has(band.surface) ? "parapet" : band.surface;
            const z = Z_CLASS[w.cls] + Z_SURFACE[band.surface] + (w.lift ?? 0);
            const a = run.pts[k], b = run.pts[k + 1], na = normals[k], nb = normals[k + 1];
            quad(mat, z, add(a, mul(na, o1)), add(b, mul(nb, o1)), add(b, mul(nb, o2)), add(a, mul(na, o2)));
          }
        }
      }
    }
    if (!xs.markings.length) return;
    // Markings stop short of crosswalks and stop bars.
    for (const run of groundRuns(w, w.trim[0] + 6, w.lengthM - w.trim[1] - 6, opts)) {
      const mN = miterNormals(run.pts);
      const zM = Z_CLASS[w.cls] + Z_SURFACE.mark + (w.lift ?? 0);
      for (const line of xs.markings) {
        const off = run.pts.map((p, k) => add(p, mul(mN[k], line.offset)));
        const mat: Material = line.color === "white" ? "mark-white" : "mark-yellow";
        strokeLine(off, line.dashed, (a, b) => {
          const n = mul(left(unit(sub(b, a))), LINE_W / 2);
          quad(mat, zM, add(a, n), add(b, n), sub(b, n), sub(a, n));
        });
      }
    }
  });
  if (opts.spans && opts.deckZ) for (const w of ways) for (const s of opts.spans(w)) buildDeck(w, s, opts.deckZ, decks, euro);

  // Cul-de-sac turning circles at local dead ends.
  net.nodes.forEach((p, n) => {
    if (deg[n] !== 1) return;
    const e = net.edges.find((x) => x.a === n || x.b === n)!;
    if (e.cls !== "local") return;
    const c: P2 = [p.x, p.y], r = p.plain ? PLAIN_END_RADIUS_M : euro ? EURO_TURNING_RADIUS_M : CUL_DE_SAC_PAVED_RADIUS_M, z = Z_CLASS.local;
    const ring = (rad: number) => Array.from({ length: 33 }, (_, k) => add(c, [Math.cos((k / 32) * Math.PI * 2) * rad, Math.sin((k / 32) * Math.PI * 2) * rad] as P2));
    const pave = ring(r), v = ring(r + (euro ? 0.6 : 1.5)), sw = ring(r + (euro ? 2.6 : 3.3));
    for (let k = 0; k < 32; k++) {
      emit("asphalt-local", z + Z_SURFACE.junction, c, pave[k], pave[k + 1]);
      quad("verge", z + Z_SURFACE.verge, pave[k], pave[k + 1], v[k + 1], v[k]);
      quad("sidewalk", z + Z_SURFACE.sidewalk, v[k], v[k + 1], sw[k + 1], sw[k]);
    }
  });

  return { ways, junctions, tris, decks };

  /** Rails along a line, over a junction. */
  function tracks(line: P2[], z: number): void {
    const n = miterNormals(line);
    for (const t of [1.7, -1.7]) for (const rail of [0.7175, -0.7175]) for (let k = 0; k + 1 < line.length; k++) {
      const o = (i: number, w: number) => add(line[i], mul(n[i], t + rail + w));
      quad("rail", z + 0.0015, o(k, 0.09), o(k + 1, 0.09), o(k + 1, -0.09), o(k, -0.09));
    }
  }

  /** A roundabout: a round carriageway with a planted island, each arm widening into it with a
   * splitter island, a give-way line and a zebra crossing. */
  function roundabout(node: number, c: P2, arms: Arm[], { r, island }: { r: number; island: number }): void {
    const cls = arms.reduce((best, a) => (rank(a.cls) > rank(best) ? a.cls : best), arms[0].cls);
    const mat = asphaltOf(cls), z = Math.max(...arms.map((a) => Z_CLASS[a.cls])) + Z_SURFACE.junction;
    const low = Math.min(...arms.map((a) => Z_CLASS[a.cls])), zM = z + 0.003;
    const N = 48, on = (th: number, rad: number): P2 => [c[0] + Math.cos(th) * rad, c[1] + Math.sin(th) * rad];
    const ring = (m: Material, zz: number, r0: number, r1: number) => {
      for (let k = 0; k < N; k++) {
        const a = (k / N) * 2 * Math.PI, b = ((k + 1) / N) * 2 * Math.PI;
        if (r0 <= 0) emit(m, zz, c, on(a, r1), on(b, r1));
        else quad(m, zz, on(a, r0), on(a, r1), on(b, r1), on(b, r0));
      }
    };
    ring("verge", low + Z_SURFACE.verge, r, r + 1.6);
    ring("sidewalk", low + Z_SURFACE.sidewalk, r + 1.6, r + 4);
    ring(mat, z, 0, r);
    ring("sidewalk", zM, 0, island);
    ring("median", zM + 0.001, 0, island - (island > 8 ? 1.6 : 0.8));
    const pavement: P2[] = Array.from({ length: N }, (_, k) => on((k / N) * 2 * Math.PI, r));
    for (const a of arms) {
      const w = ways[a.way], h = sectionOf(a, euro).halfPavement, n = left(a.dir), limited = isLimitedAccess(a.cls);
      const s = Math.min(Math.sqrt(Math.max(1, r * r - h * h)) - 0.3, 0.48 * w.lengthM);
      a.setback = s;
      w.trim[a.atStart ? 0 : 1] = s;
      const at = (d: number, y: number) => add(add(c, mul(a.dir, d)), mul(n, y));
      a.left = at(s, h);
      a.right = at(s, -h);
      const long = w.lengthM > 2 * s + 24;
      const th = Math.atan2(a.dir[1], a.dir[0]), half = Math.asin(Math.min(1, h / r));
      if (long) for (const side of [1, -1]) {
        // The mouth opens towards the circle.
        const from = at(s + 8, side * h), to = on(th + side * (half + 0.24), r), mid = at(s + 1.5, side * (h + 0.6));
        const edge = [from, ...curve(from, mid, to), to];
        for (let k = 0; k + 1 < edge.length; k++) emit(mat, z - 0.0005, at(s - 0.5, side * h * 0.9), edge[k], edge[k + 1]);
      }
      if (limited || !long || isTram(a)) {
        if (isTram(a)) {
          for (const y of [3.2]) quad("tram", zM + 0.0015, at(0, y), at(s + 0.4, y), at(s + 0.4, -y), at(0, -y));
          tracks([c, at(s + 0.4, 0)], zM + 0.002);
        }
      } else {
        const tip = euro ? (h > 5 ? 1.2 : 0.7) : a.cls === "arterial" ? 1.5 : 0.8;
        // Splitter island, open where the zebra crosses.
        quad("sidewalk", zM, at(s + 1.2, tip), at(s + 3.4, tip * 0.85), at(s + 3.4, -tip * 0.85), at(s + 1.2, -tip));
        emit("sidewalk", zM, at(s + 6.8, tip * 0.7), at(s + 13, 0), at(s + 6.8, -tip * 0.7));
      }
      const inner = isTram(a) ? 3.8 : 0.4;
      if (!limited && long) for (let y = -h + 0.6; y + 0.6 <= h - 0.4; y += 1.2) if (!isTram(a) || Math.abs(y + 0.3) > 3.6) quad("mark-white", zM, at(s + 3.7, y), at(s + 6.5, y), at(s + 6.5, y + 0.6), at(s + 3.7, y + 0.6));
      // Give way to traffic on the circle: a broken line across the lanes that enter it (those on
      // the left, seen from the middle: traffic keeps right).
      for (let y = inner; y + 0.5 < h; y += 1) {
        const p = Math.asin(Math.min(1, y / r)), q = Math.asin(Math.min(1, (y + 0.5) / r));
        quad("mark-white", zM, on(th + p, r + 0.2), on(th + p, r - 0.3), on(th + q, r - 0.3), on(th + q, r + 0.2));
      }
    }
    junctions.push({ node, arms, pavement });
  }
}

const isTram = (a: { variant?: RoadVariant }): boolean => a.variant === "tram" || a.variant === "tram-bike";
/** What turns into the bridge's edge beam on a flat map. */
const KERBSIDE = new Set<Surface>(["verge", "sidewalk"]);

/** The road on the ground runs this far in under the end of a bridge deck, so that no seam shows, m. */
const DECK_LAP_M = 1;

/** The parts of a way between s0 and s1 that lie on the ground. */
function groundRuns(w: Way, s0: number, s1: number, opts: RoadOptions): Run[] {
  const out: Run[] = [];
  let from = s0;
  for (const span of opts.spans?.(w) ?? []) {
    out.push(cut(w, from, Math.min(s1, span.from + DECK_LAP_M)));
    from = Math.max(from, span.to - DECK_LAP_M);
  }
  out.push(cut(w, from, s1));
  return out.filter((r) => r.pts.length >= 2);
}

/** A bridge: the roadway's bands and markings at their true height, a parapet along each edge and
 * a beam under it. Piers are added by whoever knows the ground (see ../structures). */
function buildDeck(w: Way, span: Span, deckZ: NonNullable<RoadOptions["deckZ"]>, out: Map<Material, number[]>, euro = false): void {
  const xs = sectionOf(w, euro);
  const run = densify(cut(w, span.from, span.to), DECK_STEP_M);
  if (run.pts.length < 2) return;
  const normals = miterNormals(run.pts);
  let s = span.from;
  const z = run.pts.map((p, k) => { if (k) s += len(sub(p, run.pts[k - 1])); return deckZ(w, s, p); });
  const at = (m: Material) => { let l = out.get(m); if (!l) out.set(m, (l = [])); return l; };
  type V = [number, number, number];
  const face = (m: Material, a: V, b: V, c: V, d: V) => at(m).push(...a, ...b, ...c, ...a, ...c, ...d);
  const v = (k: number, off: number, up: number): V => { const p = add(run.pts[k], mul(normals[k], off)); return [p[0], p[1], z[k] + up]; };
  const ho = xs.halfOuter;
  for (let k = 0; k + 1 < run.pts.length; k++) {
    for (const band of xs.bands) for (const sign of [1, -1]) {
      // Left to right, so that both sides face up.
      const [o1, o2] = sign > 0 ? [band.from, band.to] : [-band.to, -band.from];
      const mat: Material = band.surface === "asphalt" ? asphaltOf(w.cls) : band.surface === "verge" ? "sidewalk" : band.surface;
      const up = band.surface === "rail" ? 0.05 : 0;
      face(mat, v(k, o1, up), v(k + 1, o1, up), v(k + 1, o2, up), v(k, o2, up));
    }
    for (const o of [ho, -ho]) {
      const e = o + Math.sign(o) * 0.35;
      face("parapet", v(k, e, -BEAM_M), v(k + 1, e, -BEAM_M), v(k + 1, e, PARAPET_M), v(k, e, PARAPET_M));
      face("parapet", v(k, o, 0), v(k + 1, o, 0), v(k + 1, o, PARAPET_M), v(k, o, PARAPET_M));
      face("sidewalk", v(k, o, PARAPET_M), v(k + 1, o, PARAPET_M), v(k + 1, e, PARAPET_M), v(k, e, PARAPET_M));
    }
  }
  for (const line of xs.markings) {
    const off = run.pts.map((p, k) => add(p, mul(normals[k], line.offset)));
    const mat: Material = line.color === "white" ? "mark-white" : "mark-yellow";
    let seg = 0;
    strokeLine(off, line.dashed, (a, b) => {
      const n = mul(left(unit(sub(b, a))), LINE_W / 2);
      // Height along the piece of deck this stroke lies on.
      while (seg + 2 < off.length && dot(sub(a, off[seg + 1]), sub(off[seg + 1], off[seg])) >= -1e-6) seg++;
      const d = sub(off[seg + 1], off[seg]), h = (p: P2) => z[seg] + (dot(sub(p, off[seg]), d) / dot(d, d)) * (z[seg + 1] - z[seg]) + DECK_MARK_M;
      const [p, q, r, t] = [sub(a, n), sub(b, n), add(b, n), add(a, n)];
      face(mat, [...p, h(a)], [...q, h(b)], [...r, h(b)], [...t, h(a)]);
    });
  }
}

const rank = (c: RoadClass) => CLASS_RANK[c];
const asphaltOf = (c: RoadClass): Material => `asphalt-${c}`;

/** Joins edges into ways through plain pass-through nodes and highway overpasses. */
export function buildWays(net: RoadNetwork): Way[] {
  const inc: number[][] = net.nodes.map(() => []);
  net.edges.forEach((e, k) => { inc[e.a].push(k); inc[e.b].push(k); });
  /** The edge that continues `k` through node `n`, or -1 if the way stops there. */
  const through = (n: number, k: number): number => {
    const cls = net.edges[k].cls;
    const same = inc[n].filter((x) => net.edges[x].cls === cls);
    if (inc[n].length === 2 && same.length === 2 && (net.edges[same[0]].variant !== net.edges[same[1]].variant || net.edges[same[0]].rowM !== net.edges[same[1]].rowM)) return -1;
    if (inc[n].length === 2 && same.length === 2) return same[0] === k ? same[1] : same[0];
    if (net.nodes[n].overpass && same.length === 2 && (cls === "highway" || inc[n].length === 4)) return same[0] === k ? same[1] : same[0];
    // Two highways crossing: each carries straight on.
    if (net.nodes[n].overpass && cls === "highway" && same.length === 4) return straightest(n, k, same);
    // The main line runs straight through where a ramp leaves or joins it; the ramp ends there.
    if (cls === "highway" && same.length === 2 && inc[n].every((x) => isLimitedAccess(net.edges[x].cls))) return same[0] === k ? same[1] : same[0];
    return -1;
  };
  const dirFrom = (n: number, k: number): P2 => {
    const e = net.edges[k], o = net.nodes[e.a === n ? e.b : e.a];
    return unit([o.x - net.nodes[n].x, o.y - net.nodes[n].y]);
  };
  const straightest = (n: number, k: number, same: number[]): number => {
    const d = dirFrom(n, k);
    let best = -1, bd = -0.5;
    for (const x of same) if (x !== k && -dot(d, dirFrom(n, x)) > bd) { bd = -dot(d, dirFrom(n, x)); best = x; }
    return best;
  };
  const used = new Uint8Array(net.edges.length);
  const ways: Way[] = [];
  net.edges.forEach((e0, k0) => {
    if (used[k0]) return;
    used[k0] = 1;
    // Walk backwards from e0.a, then forwards from e0.b.
    const back: { n: number; k: number }[] = [];
    let n = e0.a, k = k0;
    for (;;) {
      const nk = through(n, k);
      if (nk < 0 || used[nk]) break;
      used[nk] = 1;
      const e = net.edges[nk];
      const other = e.a === n ? e.b : e.a;
      back.push({ n: other, k: nk });
      n = other;
      k = nk;
    }
    const nodes = [...back.map((b) => b.n).reverse(), e0.a, e0.b];
    const segs = [...back.map((b) => b.k).reverse(), k0];
    n = e0.b; k = k0;
    for (;;) {
      const nk = through(n, k);
      if (nk < 0 || used[nk]) break;
      used[nk] = 1;
      const e = net.edges[nk];
      const other = e.a === n ? e.b : e.a;
      nodes.push(other);
      segs.push(nk);
      n = other;
      k = nk;
    }
    const pts = nodes.map((x) => [net.nodes[x].x, net.nodes[x].y] as P2);
    let L = 0;
    for (let i = 0; i + 1 < pts.length; i++) L += len(sub(pts[i + 1], pts[i]));
    ways.push({ cls: e0.cls, ...(e0.variant ? { variant: e0.variant } : {}), ...(e0.rowM ? { rowM: e0.rowM } : {}), nodes, pts, bridge: segs.map((s) => net.edges[s].bridge), lengthM: L, trim: [0, 0] });
  });
  // Where two highways cross, the one with the later edge ids bridges the other.
  net.nodes.forEach((node, n) => {
    if (!node.overpass || inc[n].filter((k) => net.edges[k].cls === "highway").length !== 4) return;
    const through = ways.filter((w) => w.cls === "highway" && w.nodes.slice(1, -1).includes(n));
    if (through.length === 2) through.sort((a, b) => Math.max(...a.nodes) - Math.max(...b.nodes))[1].lift = 0.02;
  });
  return ways;
}

interface Run {
  pts: P2[];
  /** Per segment. */
  bridge: boolean[];
}

/** The same run with points no further apart than `step`. */
function densify(r: Run, step: number): Run {
  const pts: P2[] = r.pts.slice(0, 1), bridge: boolean[] = [];
  for (let k = 0; k + 1 < r.pts.length; k++) {
    const a = r.pts[k], b = r.pts[k + 1], n = Math.max(1, Math.ceil(len(sub(b, a)) / step));
    for (let i = 1; i <= n; i++) { pts.push(add(a, mul(sub(b, a), i / n))); bridge.push(r.bridge[k]); }
  }
  return { pts, bridge };
}

/** The part of a way between arclengths s0 and s1, with its per-segment bridge flags. */
function cut(w: Way, s0: number, s1: number): Run {
  if (s1 - s0 < 0.01) return { pts: [], bridge: [] };
  const pts: P2[] = [], bridge: boolean[] = [];
  let s = 0;
  for (let i = 0; i + 1 < w.pts.length; i++) {
    const a = w.pts[i], b = w.pts[i + 1], L = len(sub(b, a));
    const t0 = Math.max(0, (s0 - s) / L), t1 = Math.min(1, (s1 - s) / L);
    if (t1 > t0) {
      const p = add(a, mul(sub(b, a), t0)), q = add(a, mul(sub(b, a), t1));
      if (!pts.length) pts.push(p);
      pts.push(q);
      bridge.push(w.bridge[i]);
    }
    s += L;
  }
  return { pts, bridge };
}

/** Per-vertex offset directions (left side) with mitred joints, capped for sharp bends. */
function miterNormals(pts: P2[]): P2[] {
  const segN = pts.slice(0, -1).map((p, i) => left(unit(sub(pts[i + 1], p))));
  return pts.map((_, i) => {
    if (i === 0) return segN[0];
    if (i === pts.length - 1) return segN[segN.length - 1];
    const m = unit(add(segN[i - 1], segN[i]));
    const cos = Math.max(0.4, dot(m, segN[i]));
    return mul(m, 1 / cos);
  });
}

/** Quadratic curve from a to b with control point c, excluding a and b unless `ends`. */
function curve(a: P2, c: P2, b: P2, ends = false): P2[] {
  const out: P2[] = [];
  for (let k = ends ? 0 : 1; k <= (ends ? CURVE_STEPS : CURVE_STEPS - 1); k++) {
    const t = k / CURVE_STEPS, u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return out;
}

function lineIntersect(p: P2, d: P2, q: P2, e: P2): P2 | null {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-6) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  return add(p, mul(d, t));
}

/** Calls `seg` for each stroked piece of a polyline: whole, or 3 m dashes with 9 m gaps. */
function strokeLine(pts: P2[], dashed: boolean, seg: (a: P2, b: P2) => void): void {
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], L = len(sub(b, a));
    if (L < 1e-6) continue;
    if (!dashed) {
      seg(a, b);
    } else {
      const period = DASH_M + GAP_M;
      let t = 0;
      while (t < L) {
        const phase = (s + t) % period;
        const inDash = phase < DASH_M;
        const step = Math.min(L - t, inDash ? DASH_M - phase : period - phase);
        if (inDash) seg(add(a, mul(sub(b, a), t / L)), add(a, mul(sub(b, a), (t + step) / L)));
        t += step;
      }
    }
    s += L;
  }
}
