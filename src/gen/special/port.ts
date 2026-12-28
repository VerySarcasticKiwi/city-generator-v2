/** Port: a container terminal and a break-bulk wharf on the coast or a large lake.
 *
 * Layout follows a typical small North American port (Port of Everett, Duluth-Superior, Burlington
 * harbour, scaled by population):
 *  - a marginal wharf with ship-to-shore gantry cranes on 30.5 m (100 ft) gauge rails;
 *  - a container yard behind it, with 40 ft boxes (12.19 × 2.44 × 2.59 m) stacked up to 4 high in
 *    blocks 6 rows wide, served by rubber-tyred gantries;
 *  - transit sheds and finger piers 25 m wide for general cargo;
 *  - a truck gate and an access road to the arterial network.
 * The site needs flat land on the shore with open water in front, at least 1.2 km from downtown
 * (working waterfronts sit apart from the CBD). It stays clear of highways, the railway and the
 * airport; arterials that would cross it end at the gate fence. */

import { isLimitedAccess } from "../roads/interchanges";
import type { DensityField } from "../density";
import { WATER, type Terrain } from "../terrain";
import type { Bounds } from "../types";
import type { Rng } from "../rng";
import type { RoadGraph, Pt } from "../roads/graph";
import { segIntersect } from "../roads/graph";
import { heightAt, segmentWet } from "../roads/field";
import type { P2, Ring } from "../geom";
import type { RailPoint } from "./rail";
import type { Boat } from "./waterfront";
import { M } from "../dmath";

/** 40 ft ISO container, metres. */
export const CONTAINER = { length: 12.19, width: 2.44, height: 2.59 } as const;
/** Ship-to-shore crane rail gauge (100 ft), metres. */
export const CRANE_GAUGE_M = 30.5;

export interface ContainerStack {
  /** Centre, world metres. */
  x: number;
  y: number;
  /** Long axis direction, radians. */
  angle: number;
  tiers: number;
  color: number;
}

export interface Crane {
  /** Landside and waterside leg pairs' midpoints, and the boom tip over the water. */
  land: P2;
  water: P2;
  tip: P2;
  back: P2;
  /** Along-quay direction (unit). */
  along: P2;
  /** Boom height, metres. */
  heightM: number;
}

export interface Port {
  /** Fenced land: quay, yard, sheds, gate. */
  site: Ring;
  /** Wharf deck along the shore (partly over water). */
  wharf: Ring;
  piers: Ring[];
  /** Crane rails (landside, waterside). */
  craneRails: [P2, P2][];
  cranes: Crane[];
  stacks: ContainerStack[];
  sheds: Ring[];
  /** Quay line (the berth face) from end to end. */
  quay: [P2, P2];
  /** A small harbour (European style) instead of a terminal: its boats, and the slipway. */
  harbour?: {
    boats: Boat[]; slipway: Ring;
    /** Mediterranean harbours: floating docks, the light at the end of the mole, and the ferry. */
    docks?: Ring[]; light?: P2; ferry?: Boat;
    /** Restaurants on the quay, each with the ground its tables stand on. */
    tables?: { house: Ring; deck: Ring }[];
  };
}

export interface PortResult {
  port: Port;
  cut: Set<number>;
  access: [Pt, Pt] | null;
}

interface Frame {
  c: P2;
  u: P2;
  v: P2;
}
const W = (f: Frame, s: number, t: number): P2 => [f.c[0] + f.u[0] * s + f.v[0] * t, f.c[1] + f.u[1] * s + f.v[1] * t];
const local = (f: Frame, p: Pt): [number, number] => {
  const dx = p.x - f.c[0], dy = p.y - f.c[1];
  return [dx * f.u[0] + dy * f.u[1], dx * f.v[0] + dy * f.v[1]];
};
function rect(f: Frame, s0: number, s1: number, t0: number, t1: number): Ring {
  const r: Ring = [W(f, s0, t0), W(f, s1, t0), W(f, s1, t1), W(f, s0, t1)];
  return f.u[0] * f.v[1] - f.u[1] * f.v[0] > 0 ? r : r.reverse();
}

/** Longest access road where a road is a must, m. */
const ACCESS_MAX_M = 1500;

/** Farthest a terminal is built out into the sea, m, how deep and how wide the water is dug in front of
 * it, m, and the height of its ground above the sea. */
const DEEP_OUT_M = 150, DREDGED_M = 9, BERTH_M = 85, SHOAL_M = 70, GROUND_M = 2.5;

/** Fills the ground of a terminal that is built out into the sea, and digs the berth in front of it. */
export function reclaimPort(t: Terrain, port: Port, people: Float32Array): void {
  const c = ringMiddle(port.site);
  const q = port.quay, l = M.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), u: P2 = [(q[1][0] - q[0][0]) / l, (q[1][1] - q[0][1]) / l];
  let v: P2 = [-u[1], u[0]];
  if ((q[0][0] - c[0]) * v[0] + (q[0][1] - c[1]) * v[1] < 0) v = [-v[0], -v[1]];
  let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (const p of port.site) {
    const s = p[0] * u[0] + p[1] * u[1], w = p[0] * v[0] + p[1] * v[1];
    s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, w); t1 = Math.max(t1, w);
  }
  for (let j = 0; j < t.rows; j++) for (let i = 0; i < t.cols; i++) {
    const x = (i + 0.5) * t.cellM, y = (j + 0.5) * t.cellM, s = x * u[0] + y * u[1], w = x * v[0] + y * v[1], k = j * t.cols + i;
    const side = Math.max(0, s0 - s, s - s1), out = w - t1;
    if (side > SHOAL_M || w < t0 || out > BERTH_M + SHOAL_M) continue;
    if (out <= 2) {
      if (side > 5) continue;
      t.water[k] = WATER.land;
      t.heights[k] = Math.max(t.heights[k], t.seaLevel + GROUND_M);
      people[k] = 0;
    } else if (side <= 5 && out > 12 && out <= BERTH_M) {
      t.water[k] = WATER.sea;
      t.heights[k] = Math.min(t.heights[k], t.seaLevel - DREDGED_M);
      people[k] = 0;
    } else if (t.water[k] === WATER.sea) {
      // The bed slopes up from the berth to what it was.
      const f = 1 - Math.min(1, M.hypot(side, Math.max(0, out - BERTH_M)) / SHOAL_M);
      t.heights[k] = Math.min(t.heights[k], t.seaLevel - DREDGED_M * f);
    }
  }
}
const ringMiddle = (r: Ring): P2 => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];

/** Container colours: the big carriers' liveries, muted. */
const BOX_COLORS = [0x2f6db5, 0xc0392b, 0xd9822b, 0x3e8e5a, 0x8e9aa6, 0x6b4f8a, 0xe2c044, 0x2b2f36, 0xb5651d];

/** Smallest American city with a container port, people. Ports are on the coast: no cargo ship
 * reaches a lake a few hundred metres across. */
export const PORT_MIN_POPULATION = 25_000;

export function buildPort(
  t: Terrain, d: DensityField, g: RoadGraph, bounds: Bounds, population: number,
  rail: RailPoint[], avoid: Ring[], rng: Rng,
  /** Only sites with a road to one of these nodes will do (given the roads the site cuts). */
  joined?: (cut: ReadonlySet<number>) => (node: number) => boolean,
  /** The whole quay on open water, however the shore bends: the terminal is built out into the sea
   * (see `reclaimPort`), as ports on open coasts are. */
  deep = false,
): PortResult | null {
  const isOpen = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= bounds.widthM || y >= bounds.heightM) return false;
    const k = Math.floor(y / t.cellM) * t.cols + Math.floor(x / t.cellM);
    return t.water[k] === WATER.sea || t.water[k] === WATER.lake;
  };
  const wet = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= bounds.widthM || y >= bounds.heightM) return false;
    return t.water[Math.floor(y / t.cellM) * t.cols + Math.floor(x / t.cellM)] !== WATER.land;
  };
  // The full quay on flat land if the shore has room for it, else a shorter one, graded a little.
  const full = Math.round(400 + 400 * Math.min(1, population / 100_000));
  let L = full, D = 220, relief = 8, apart = 1200;
  const centre = d.centres[0];

  // Shore cells: land with open water (sea or lake) next to them.
  const shore: P2[] = [];
  const step = Math.max(1, Math.round(40 / t.cellM));
  for (let j = 1; j < t.rows - 1; j += step) {
    for (let i = 1; i < t.cols - 1; i += step) {
      const k = j * t.cols + i;
      if (t.water[k] !== WATER.land) continue;
      const nb = [k - 1, k + 1, k - t.cols, k + t.cols];
      if (nb.some((q) => t.water[q] === WATER.sea || t.water[q] === WATER.lake)) shore.push([(i + 0.5) * t.cellM, (j + 0.5) * t.cellM]);
    }
  }
  if (!shore.length) return null;

  let best = null as { f: Frame; score: number; cut: Set<number> } | null;
  const all: { f: Frame; score: number; cut: Set<number> }[] = [];
  const search = () => {
    for (const c of shore) {
      if (M.hypot(c[0] - centre.x, c[1] - centre.y) < apart) continue;
      // Seaward direction: mean offset to open water within 200 m.
      let vx = 0, vy = 0;
      for (let dy = -200; dy <= 200; dy += 25) for (let dx = -200; dx <= 200; dx += 25) {
        if (dx * dx + dy * dy <= 40000 && isOpen(c[0] + dx, c[1] + dy)) { vx += dx; vy += dy; }
      }
      const vl = M.hypot(vx, vy);
      if (vl < 1) continue;
      const v: P2 = [vx / vl, vy / vl], u: P2 = [-v[1], v[0]];
      const f: Frame = { c, u, v };
      const out = deep ? quayLine(f) : 0;
      if (out === null) continue;
      f.c = W(f, 0, out);
      const s = score(f);
      if (s) s.score += out / 60;
      if (s && joined) all.push({ f, ...s });
      if (s && (!best || s.score < best.score)) best = { f, ...s };
    }
  };
  for ([L, D, relief, apart] of [[full, 220, 8, 1200], [Math.max(400, Math.round(full * 0.7)), 200, 11, 1100], [320, 170, 14, 900]]) {
    search();
    if (joined) {
      all.sort((a, b) => a.score - b.score);
      for (const c of all.splice(0)) {
        const gate = W(c.f, 0, -D), a = access({ x: gate[0], y: gate[1] }, c.f, c.cut);
        if (a && M.hypot(a[0].x - a[1].x, a[0].y - a[1].y) < ACCESS_MAX_M) return layout(c.f, c.cut);
      }
    } else if (best) break;
  }
  if (joined) return null;
  if (!best) return null;
  return layout(best.f, best.cut);

  /** How far out from the shore the first straight line lies that is all water, m. */
  function quayLine(f: Frame): number | null {
    for (let q = 0; q <= DEEP_OUT_M; q += 5) {
      let open = true;
      for (let s = -L / 2; s <= L / 2 && open; s += 20) for (const tt of [q + 16, q + 40]) { const [x, y] = W(f, s, tt); if (!isOpen(x, y)) { open = false; break; } }
      if (open) return q;
    }
    return null;
  }

  function score(f: Frame): { score: number; cut: Set<number> } | null {
    const corners = [W(f, -L / 2, -D), W(f, L / 2, -D), W(f, L / 2, 0), W(f, -L / 2, 0)];
    if (corners.some(([x, y]) => x < 30 || y < 30 || x > bounds.widthM - 30 || y > bounds.heightM - 30)) return null;
    // Land behind the quay: mostly dry (inlets get filled) and flat.
    let dry = 0, n = 0, lo = Infinity, hi = -Infinity;
    for (let s = -L / 2; s <= L / 2; s += 40) for (let tt = -D; tt <= -20; tt += 40) {
      const [x, y] = W(f, s, tt);
      n++;
      if (!wet(x, y)) {
        dry++;
        const h = heightAt(t, x, y);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
    }
    if (dry / n < (deep ? 0.5 : 0.85) || hi - lo > relief) return null;
    // Open water in front: a berth pocket 250 m out along the whole quay.
    let open = 0, m = 0;
    for (let s = -L / 2; s <= L / 2; s += 40) for (let tt = 40; tt <= 280; tt += 60) {
      const [x, y] = W(f, s, tt);
      m++;
      if (isOpen(x, y)) open++;
    }
    if (open / m < (deep ? 0.97 : 0.85)) return null;
    // Clear of the railway, the airport and highways.
    const pad = (p: Pt) => {
      const [s, tt] = local(f, p);
      return s > -L / 2 - 30 && s < L / 2 + 30 && tt > -D - 30 && tt < 60;
    };
    if (rail.some(pad)) return null;
    for (const r of avoid) if (r.some(([x, y]) => pad({ x, y }))) return null;
    for (let s = -L / 2; s <= L / 2; s += 50) for (let tt = -D; tt <= 0; tt += 50) {
      const [x, y] = W(f, s, tt);
      if (avoid.some((r) => inRing([x, y], r))) return null;
    }
    const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
    const cut = new Set<number>();
    for (const e of g.edgesNear(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))) {
      const ed = g.edges[e];
      const a = local(f, g.nodes[ed.a]), b = local(f, g.nodes[ed.b]);
      if (!boxHit(a, b, -L / 2, L / 2, -D, 0)) continue;
      if (isLimitedAccess(ed.cls)) return null;
      cut.add(e);
    }
    // Near a highway is good (trucks); downtown distance about 2 to 3 km is typical.
    let hwy = Infinity;
    for (const e of g.edgesNear(f.c[0] - 3000, f.c[1] - 3000, f.c[0] + 3000, f.c[1] + 3000)) {
      if (g.edges[e].cls !== "highway") continue;
      const p = g.nodes[g.edges[e].a];
      hwy = Math.min(hwy, M.hypot(p.x - f.c[0], p.y - f.c[1]));
    }
    const r = M.hypot(f.c[0] - centre.x, f.c[1] - centre.y);
    return {
      score: Math.min(hwy, 4000) / 1500 + Math.abs(r - 2500) / 2000 + (hi - lo) / 4 + (1 - dry / n) * 3 + cut.size * 0.1 + rng.next() * 0.3,
      cut,
    };
  }

  function layout(f: Frame, cut: Set<number>): PortResult {
    const split = -L / 2 + Math.round(L * 0.55);
    const stacks: ContainerStack[] = [];
    const angle = M.atan2(f.u[1], f.u[0]);
    // Yard blocks: 8 bays (along the quay) × 6 rows, 15 m driving lanes between blocks.
    const bay = CONTAINER.length + 0.4, row = CONTAINER.width + 0.3;
    for (let tt = -70; tt - 6 * row > -D + 25; tt -= 6 * row + 18) {
      for (let s0 = -L / 2 + 20; s0 + 8 * bay < split - 20; s0 += 8 * bay + 15) {
        for (let b = 0; b < 8; b++) for (let r = 0; r < 6; r++) {
          if (rng.next() < 0.12) continue; // empty slots
          const [x, y] = W(f, s0 + (b + 0.5) * bay, tt - (r + 0.5) * row);
          stacks.push({ x, y, angle, tiers: 1 + Math.floor(rng.next() * 4), color: BOX_COLORS[Math.floor(rng.next() * BOX_COLORS.length)] });
        }
      }
    }
    // Ship-to-shore cranes: rails 30.5 m apart, the waterside rail 3 m back from the berth face.
    const tWater = 9, tLand = tWater - CRANE_GAUGE_M;
    const nCranes = Math.min(L < 400 ? 2 : 4, population >= 50_000 ? 4 : population >= 20_000 ? 3 : 2);
    const cranes: Crane[] = [];
    const span = split - (-L / 2) - 80;
    for (let k = 0; k < nCranes; k++) {
      const s = -L / 2 + 40 + (span * (k + 0.5)) / nCranes;
      // (Where the shore turns out under one, an American quay does without it.)
      if (!g.euro) { const [x, y] = W(f, s, tWater + 50); if (!isOpen(x, y)) continue; }
      cranes.push({
        land: W(f, s, tLand), water: W(f, s, tWater), tip: W(f, s, tWater + 50), back: W(f, s, tLand - 15),
        along: f.u, heightM: 42,
      });
    }
    const piers: Ring[] = [];
    const pierCount = L >= 600 ? 2 : 1;
    for (let k = 0; k < pierCount; k++) {
      const s = split + ((L / 2 - split) * (k + 0.5)) / pierCount;
      const ring = rect(f, s - 12.5, s + 12.5, 0, 180);
      let water = 0;
      for (let tt = 20; tt <= 180; tt += 40) {
        const [x, y] = W(f, s, tt);
        if (isOpen(x, y)) water++;
      }
      if (water >= 4) piers.push(ring);
    }
    const sheds: Ring[] = [];
    const shedW = (L / 2 - split - 60) / 2;
    // A shed stands on dry land: where the shore wanders back into the site, it is left out.
    const dry = (s0: number, s1: number, t0: number, t1: number) => {
      for (let s = s0 - 10; s <= s1 + 10; s += 10) for (let tt = t0 - 10; tt <= t1 + 10; tt += 10) {
        const [x, y] = W(f, s, tt);
        if (wet(x, y)) return false;
      }
      return true;
    };
    if (shedW > 30) for (let k = 0; k < 2; k++) {
      const s0 = split + 20 + k * (shedW + 20);
      if (dry(s0, s0 + shedW, -150, -70)) sheds.push(rect(f, s0, s0 + shedW, -150, -70));
    }

    const port: Port = {
      site: rect(f, -L / 2, L / 2, -D, 0),
      wharf: rect(f, -L / 2, split, -45, 12),
      piers,
      craneRails: [[W(f, -L / 2 + 10, tLand), W(f, split - 10, tLand)], [W(f, -L / 2 + 10, tWater), W(f, split - 10, tWater)]],
      cranes,
      stacks,
      sheds,
      quay: [W(f, -L / 2, 12), W(f, split, 12)],
    };
    const gate = W(f, 0, -D);
    return { port, cut, access: access({ x: gate[0], y: gate[1] }, f, cut) };
  }

  function access(p: Pt, f: Frame, cut: ReadonlySet<number>): [Pt, Pt] | null {
    const cands: { id: number; d: number }[] = [];
    const own = joined?.(cut);
    g.nodes.forEach((n, id) => {
      const edges = g.adj[id].filter((e) => !cut.has(e));
      if (!edges.length || edges.some((e) => isLimitedAccess(g.edges[e].cls))) return;
      if (local(f, n)[1] > -D || (own && !own(id))) return;
      cands.push({ id, d: M.hypot(n.x - p.x, n.y - p.y) });
    });
    cands.sort((a, b) => a.d - b.d);
    for (const { id } of cands.slice(0, 8)) {
      const q = g.nodes[id];
      if (segmentWet(t, p, q)) continue;
      let blocked = false;
      for (const e of g.edgesNear(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y))) {
        if (isLimitedAccess(g.edges[e].cls) && segIntersect(p, q, g.nodes[g.edges[e].a], g.nodes[g.edges[e].b])) blocked = true;
      }
      for (let k = 0; k < rail.length - 1 && !blocked; k++) if (segIntersect(p, q, rail[k], rail[k + 1])) blocked = true;
      if (!blocked) return [p, { x: q.x, y: q.y }];
    }
    return null;
  }
}

function inRing(p: P2, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Liang–Barsky: does segment ab (local coordinates) touch the box? */
function boxHit(a: [number, number], b: [number, number], s0: number, s1: number, t0: number, t1: number): boolean {
  let lo = 0, hi = 1;
  const ds = b[0] - a[0], dt = b[1] - a[1];
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > hi) return false; if (r > lo) lo = r; } else { if (r < lo) return false; if (r < hi) hi = r; }
    return true;
  };
  return clip(-ds, a[0] - s0) && clip(ds, s1 - a[0]) && clip(-dt, a[1] - t0) && clip(dt, t1 - a[1]) && lo <= hi;
}
