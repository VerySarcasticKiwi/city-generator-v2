/** Side streets of a European city: uneven blocks and quiet closes.
 *
 *  - A quarter is laid out in courses, like brickwork: long streets at uneven distances, and between
 *    each pair cross streets of their own, so that most streets end on another instead of crossing it.
 *    Measured in eight old towns, only 10 to 15% of junctions have four arms.
 *  - Every park has a street round it, with houses facing the green.
 *  - Narrow lanes cut through some of the blocks.
 *  - Closes lead into the larger blocks: short dead ends that make up a fifth of all street ends and
 *    corners in those towns. */

import type { Rng } from "../rng";
import { Noise2D } from "../noise";
import { ZONE } from "../zoning";
import { distToSegment, obb, ringArea, ringCentroid, type P2 } from "../geom";
import { traceCells } from "../waterOutline";
import { resample } from "../roads/route";
import { pointInRing } from "../buildings";
import { extractFaces, ringCrossings } from "../roads/faces";
import { cellIndex, heightAt, isWater, segmentWet } from "../roads/field";
import { segIntersect, type Pt, type RoadGraph } from "../roads/graph";
import type { OldTown } from "../oldtown";
import type { Terrain } from "../terrain";
import { addFrontage, addLocal, addStretches, CLEARANCE_M, nearParallelRoad, type Quarter, type StreetCtx } from "../roads/local";
import { ROAD_SPECS } from "../roads/classes";
import { M } from "../dmath";

/** Share of the distances and their range, m. */
type Mix = readonly (readonly [number, number, number])[];
interface Course { zones: ReadonlySet<number>; strips: Mix; cross: Mix }

const COURSES: readonly Course[] = [
  { zones: new Set<number>([ZONE.mixed, ZONE.resHigh, ZONE.cbd, ZONE.resLow]), strips: [[0.45, 44, 58], [0.27, 62, 92], [0.28, 100, 160]], cross: [[0.44, 42, 62], [0.26, 62, 110], [0.3, 120, 220]] },
  { zones: new Set<number>([ZONE.commercial, ZONE.industrial]), strips: [[0.5, 130, 180], [0.5, 180, 260]], cross: [[0.5, 150, 220], [0.5, 220, 340]] },
];
/** Chance that a cross street carries straight on over the long street. */
const THROUGH = 0.24;
/** Otherwise its corner is at least this far from the one opposite, m. */
const STAGGER_M = 24;
/** Bends of the whole pattern: size and distance between them, m. */
const BEND_M = 15, BEND_LENGTH_M = 420;
const SAMPLE_M = 25;

const draw = (mix: Mix, rng: Rng): number => {
  let u = rng.next();
  for (const [share, from, to] of mix) { if (u < share) return rng.range(from, to); u -= share; }
  return mix[mix.length - 1][1];
};

/** Parks smaller than this get no street round them, m². */
const PARK_MIN_M2 = 2200;
/** The street runs this far outside the park, m. */
const PARK_SIDE_M = 8;

/** A street round every park, with houses on its far side that look out on the green. */
export function lineParks(ctx: StreetCtx): void {
  const { t, z } = ctx;
  for (const [ring] of traceCells((k) => z.zone[k] === ZONE.park, t.cols, t.rows, t.cellM, ctx.W, ctx.H)) {
    if (Math.abs(ringArea(ring)) < PARK_MIN_M2) continue;
    const line = resample([...ring, ring[0]].map(([x, y]) => ({ x, y })), SAMPLE_M);
    if (line.length < 6) continue;
    line.pop();
    // Anticlockwise, so the outside is on the right.
    const out = line.map((p, i) => {
      const a = line[(i + line.length - 1) % line.length], b = line[(i + 1) % line.length], l = M.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: p.x + (PARK_SIDE_M * (b.y - a.y)) / l, y: p.y - (PARK_SIDE_M * (b.x - a.x)) / l };
    });
    addFrontage(ctx, [...out, out[0]]);
  }
}

/** Fills the part of a quarter that lies inside `rings` (an area between main roads). */
export function layCourses(ctx: StreetCtx, rings: Pt[][], q: Quarter): void {
  const { t, z, g, rng } = ctx;
  const xs = rings.flat().map((p) => p.x), ys = rings.flat().map((p) => p.y);
  if (Math.min(...xs) > q.x + q.reach || Math.max(...xs) < q.x - q.reach || Math.min(...ys) > q.y + q.reach || Math.max(...ys) < q.y - q.reach) return;
  const u = { x: M.cos(q.theta), y: M.sin(q.theta) }, n = { x: -u.y, y: u.x };
  const bend = new Noise2D(rng);
  const at = (s: number, o: number): Pt => {
    const x = q.x + u.x * s + n.x * o, y = q.y + u.y * s + n.y * o;
    return { x: x + BEND_M * bend.noise(x / BEND_LENGTH_M, y / BEND_LENGTH_M), y: y + BEND_M * bend.noise(x / BEND_LENGTH_M + 50, y / BEND_LENGTH_M) };
  };
  const straight = (s: number, o: number): Pt => ({ x: q.x + u.x * s + n.x * o, y: q.y + u.y * s + n.y * o });
  /** The stretches of a line of the pattern inside the area. */
  const inside = (s0: number, o0: number, s1: number, o1: number): [number, number][] => {
    const ts = ringCrossings(straight(s0, o0), straight(s1, o1), rings), out: [number, number][] = [];
    for (let i = 0; i + 1 < ts.length; i += 2) out.push([ts[i], ts[i + 1]]);
    return out;
  };
  for (const course of COURSES) {
    const mine = (p: Pt) => course.zones.has(z.zone[cellIndex(t, p.x, p.y)]) && q.holds(p);
    let any = false;
    for (let a = -q.reach; a < q.reach && !any; a += 60) for (let b = -q.reach; b < q.reach && !any; b += 60) {
      const p = straight(a, b);
      any = p.x > 0 && p.y > 0 && p.x < ctx.W && p.y < ctx.H && mine(p) && rings.reduce((s, r) => s !== pointInRing([p.x, p.y], r.map((v) => [v.x, v.y])), false);
    }
    if (!any) continue;
    const lines: number[] = [];
    for (let o = -q.reach + rng.range(0, 60); o < q.reach; o += draw(course.strips, rng)) lines.push(o);
    for (const o of lines) for (const [a, b] of inside(-q.reach, o, q.reach, o)) {
      const len = (b - a) * 2 * q.reach, k = Math.max(1, Math.ceil(len / SAMPLE_M)), pts: Pt[] = [];
      for (let i = 0; i <= k; i++) pts.push(at(-q.reach + (a + ((b - a) * i) / k) * 2 * q.reach, o));
      addStretches(ctx, pts, u, mine);
    }
    let before: number[] = [];
    for (let j = 0; j + 1 < lines.length; j++) {
      // The stretches of the strip that belong to the quarter. Each is closed off at both ends, so
      // that a block never runs on into a park or open country.
      const mid = [0.15, 0.5, 0.85].map((f) => lines[j] + f * (lines[j + 1] - lines[j])), runs: [number, number][] = [];
      const within = (s: number) => mid.every((o) => {
        const p = at(s, o);
        return p.x > 0 && p.y > 0 && p.x < ctx.W && p.y < ctx.H && mine(p) && !isWater(t, p.x, p.y) && rings.reduce((on, r) => on !== pointInRing([p.x, p.y], r.map((v) => [v.x, v.y])), false);
      });
      for (let s = -q.reach, open = false; s <= q.reach; s += 10) {
        const on = within(s);
        if (on && !open) runs.push([s, s]);
        if (on) runs[runs.length - 1][1] = s;
        open = on;
      }
      const own: number[] = [];
      for (const [s0, s1] of runs) {
        if (s1 - s0 < 40) continue;
        own.push(s0 + 2);
        for (let s = s0 + 2 + draw(course.cross, rng); s < s1 - 38; s += draw(course.cross, rng)) {
          const near = before.reduce((best, v) => (Math.abs(v - s) < Math.abs(best - s) ? v : best), Infinity);
          if (Math.abs(near - s) < 45) s = rng.next() < THROUGH ? near : near + (s < near && near - STAGGER_M - own[own.length - 1] > 40 ? -1 : 1) * rng.range(STAGGER_M, 45);
          if (s < s1 - 38 && s - own[own.length - 1] > 38) own.push(s);
        }
        own.push(s1 - 2);
      }
      for (const s of own) for (const [a, b] of inside(s, lines[j], s, lines[j + 1])) {
        const from = lines[j] + a * (lines[j + 1] - lines[j]), len = (b - a) * (lines[j + 1] - lines[j]);
        if (len < 34) continue;
        const k = Math.max(2, Math.ceil(len / SAMPLE_M)), pts: Pt[] = [];
        for (let i = 0; i <= k; i++) pts.push(at(s, from + (len * i) / k));
        const ok = pts.every((p, i) => {
          if (p.x <= 0 || p.y <= 0 || p.x >= ctx.W || p.y >= ctx.H || isWater(t, p.x, p.y)) return false;
          if (i && Math.abs(heightAt(t, p.x, p.y) - heightAt(t, pts[i - 1].x, pts[i - 1].y)) / (len / k) > ROAD_SPECS.local.maxGrade) return false;
          return i === 0 || i === k || (mine(p) && !nearParallelRoad(g, p, n, 32));
        });
        if (ok) for (let i = 0; i < k; i++) addLocal(ctx, pts[i], pts[i + 1]);
      }
      before = own;
    }
  }
}

/** Chance of a close in a block with room for one, by what stands there. */
const CLOSE_CHANCE: Partial<Record<number, number>> = { [ZONE.suburban]: 0.95, [ZONE.resLow]: 0.9, [ZONE.resHigh]: 0.8, [ZONE.mixed]: 0.6 };
/** Blocks smaller than this have none; larger ones may have one more per this much, m². */
const CLOSE_MIN_M2 = 6000, CLOSE_PER_M2 = 9000;
/** Length of a close, its distance from other streets at the end and on the way, and from corners, m. */
const CLOSE_MIN_M = 44, CLOSE_MAX_M = 110, CLOSE_CLEAR_M = 34, CLOSE_SIDE_M = 28, CLOSE_CORNER_M = 24;

/** Blocks of this size may have a narrow lane cut through them, and how many do, m². */
const LANE_FROM_M2 = 4200, LANE_TO_M2 = 13_000, LANE_CHANCE = 0.55;

/** Blocks of this size may have a small one cut off at an end, how many do, and how long it is, m. */
const END_FROM_M2 = 2300, END_TO_M2 = 24_000, END_CHANCE = 0.6, END_MIN_M = 23, END_MAX_M = 33;

/** Narrow lanes straight across some blocks, from one long side to the other: through the middle, or
 * (`ends`) near one end, which leaves one of the very small blocks every old town is dotted with. */
function addLanes(ctx: StreetCtx, near: (p: Pt, r: number) => boolean, ends = false): void {
  const { g, t, z, rng } = ctx;
  for (const f of extractFaces(g)) {
    if (f.area < (ends ? END_FROM_M2 : LANE_FROM_M2) || f.area > (ends ? END_TO_M2 : LANE_TO_M2) || rng.next() > (ends ? END_CHANCE : LANE_CHANCE)) continue;
    const poly = f.nodes.map((v): [number, number] => [g.nodes[v].x, g.nodes[v].y]);
    const { u, long, short, centre } = obb(poly), skew = rng.range(-0.12, 0.12);
    const shift = ends ? (long / 2 - rng.range(END_MIN_M, END_MAX_M)) * (rng.next() < 0.5 ? 1 : -1) : rng.range(-0.14, 0.14) * long;
    if (long < 78) continue;
    const c = { x: centre[0] + u[0] * shift, y: centre[1] + u[1] * shift }, h = M.atan2(u[0], -u[1]) + skew;
    if (!(z.zone[cellIndex(t, c.x, c.y)] in CLOSE_CHANCE)) continue;
    const A = { x: c.x - short * M.cos(h), y: c.y - short * M.sin(h) }, B = { x: c.x + short * M.cos(h), y: c.y + short * M.sin(h) };
    const hits: { p: Pt; ok: boolean }[] = [];
    f.nodes.forEach((v, i) => {
      const w = f.nodes[(i + 1) % f.nodes.length], hit = segIntersect(A, B, g.nodes[v], g.nodes[w]);
      if (!hit) return;
      const p = { x: A.x + hit.t * (B.x - A.x), y: A.y + hit.t * (B.y - A.y) };
      const e = g.adj[v].map((k) => g.edges[k]).find((q) => q.a === w || q.b === w);
      hits.push({ p, ok: !!e && !e.bridge && (e.cls === "local" || e.cls === "arterial" || (ends && e.cls === "lane")) });
    });
    if (hits.length !== 2 || hits.some((q) => !q.ok || near(q.p, 12))) continue;
    const [p, q] = [hits[0].p, hits[1].p];
    // Clear of the corners at both ends, and of every other street.
    if (f.nodes.some((v) => g.adj[v].length >= 3 && [p, q].some((o) => M.hypot(g.nodes[v].x - o.x, g.nodes[v].y - o.y) < (ends ? 21 : 26)))) continue;
    if ([0.25, 0.5, 0.75].some((s) => near({ x: p.x + s * (q.x - p.x), y: p.y + s * (q.y - p.y) }, 12))) continue;
    if (Math.abs(heightAt(t, p.x, p.y) - heightAt(t, q.x, q.y)) / M.hypot(p.x - q.x, p.y - q.y) > ROAD_SPECS.lane.maxGrade) continue;
    addLocal(ctx, p, q, "lane");
  }
}

/** Narrow lanes, and dead ends into the middle of the larger blocks. */
export function addCloses(ctx: StreetCtx, near: (p: Pt, r: number) => boolean): void {
  addLanes(ctx, near);
  // Not where the whole map is crowded: every street takes ground from homes.
  if (ctx.params.population / ctx.params.areaKm2 < 12_000) addLanes(ctx, near, true);
  const { g, t, z, rng } = ctx;
  const faces = extractFaces(g).filter((f) => f.area > CLOSE_MIN_M2 && f.area < 400_000);
  // Where the edges were before any close was added: adding one splits an edge.
  const rings = faces.map((f) => f.nodes.map((v) => ({ v, x: g.nodes[v].x, y: g.nodes[v].y, corner: g.adj[v].length >= 3 })));
  const cls = new Map<string, string>();
  for (const e of g.edges) cls.set(`${Math.min(e.a, e.b)},${Math.max(e.a, e.b)}`, e.bridge ? "bridge" : e.cls);
  for (const ring of rings) {
    const poly = ring.map((p): [number, number] => [p.x, p.y]);
    const area = Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    const sides = ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length] }));
    const corners = ring.filter((p) => p.corner);
    const tips: Pt[] = [];
    const most = Math.min(8, Math.floor((area - CLOSE_MIN_M2) / CLOSE_PER_M2) + 1);
    for (let trial = 0; trial < 14 * most && tips.length < most; trial++) {
      const { a, b } = sides[Math.floor(rng.next() * sides.length)], u = rng.range(0.1, 0.9);
      const l = M.hypot(b.x - a.x, b.y - a.y), kind = cls.get(`${Math.min(a.v, b.v)},${Math.max(a.v, b.v)}`);
      const want = rng.range(CLOSE_MIN_M, CLOSE_MAX_M), turn = rng.range(-0.18, 0.18), bend = rng.range(-0.3, 0.3);
      if (kind !== "local" && kind !== "arterial") continue;
      const p = { x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y) };
      if (corners.some((c) => M.hypot(c.x - p.x, c.y - p.y) < CLOSE_CORNER_M)) continue;
      // Faces run anticlockwise, so the block lies to the left.
      const h = M.atan2(b.x - a.x, -(b.y - a.y)) + turn;
      if (l < 1) continue;
      const others = sides.filter((s) => distToSegment([p.x, p.y], [s.a.x, s.a.y], [s.b.x, s.b.y]) > 6);
      const gap = (q: Pt) => Math.min(...others.map((s) => distToSegment([q.x, q.y], [s.a.x, s.a.y], [s.b.x, s.b.y])));
      const path = [p];
      let length = 0, fine = 0;
      for (let d = 11; d <= want; d += 11) {
        const last = path[path.length - 1], th = h + (d > want / 2 ? bend : 0), q = { x: last.x + 11 * M.cos(th), y: last.y + 11 * M.sin(th) };
        const zone = z.zone[cellIndex(t, q.x, q.y)];
        if (!pointInRing([q.x, q.y], poly) || isWater(t, q.x, q.y) || !(zone in CLOSE_CHANCE) || near(q, CLEARANCE_M)) break;
        if (Math.abs(heightAt(t, q.x, q.y) - heightAt(t, last.x, last.y)) / 11 > ROAD_SPECS.local.maxGrade) break;
        const room = gap(q);
        if (d > 14 && (room < CLOSE_SIDE_M || tips.some((s) => M.hypot(s.x - q.x, s.y - q.y) < 52))) break;
        path.push(q);
        length = d;
        if (room >= CLOSE_CLEAR_M && length >= CLOSE_MIN_M) fine = path.length;
      }
      if (!fine) continue;
      const way = path.slice(0, fine), tip = way[way.length - 1];
      if (rng.next() > CLOSE_CHANCE[z.zone[cellIndex(t, tip.x, tip.y)]]!) { tips.push(tip); continue; }
      // As one or two straight pieces.
      const mid = way[Math.floor(way.length / 2)];
      const first = addLocal(ctx, p, mid);
      if (!first || first.length < 2) continue;
      addLocal(ctx, mid, tip);
      tips.push(tip, mid);
    }
  }
}

/** How near the line of the walls a road runs along it, m. */
const ALONG_WALLS_M = 12;

/** A small town without a ring road: the main roads through it keep only the parts of the ring they
 * need to stay joined, and the rest, the longest parts first, is a street like any other. */
export function openRing(g: RoadGraph, ot: OldTown): void {
  const n = ot.outline.length;
  const onRing = (v: number) => ot.outline.some((p, i) => distToSegment([g.nodes[v].x, g.nodes[v].y], p, ot.outline[(i + 1) % n]) < ALONG_WALLS_M);
  const ring = new Set<number>();
  g.edges.forEach((e, k) => { if (e.cls === "arterial" && !e.bridge && onRing(e.a) && onRing(e.b)) ring.add(k); });
  const main = (v: number) => g.adj[v].filter((k) => g.edges[k].cls === "arterial");
  const joint = (v: number) => main(v).length !== 2 || main(v).some((k) => !ring.has(k));
  // The ring in parts, from one main road to the next.
  const parts: { edges: number[]; from: number; to: number; m: number }[] = [];
  const seen = new Set<number>();
  for (const first of ring) {
    if (seen.has(first)) continue;
    const part = { edges: [first], from: g.edges[first].a, to: g.edges[first].b, m: 0 };
    seen.add(first);
    for (const end of ["from", "to"] as const) {
      while (!joint(part[end])) {
        const k = main(part[end]).find((q) => !seen.has(q));
        if (k === undefined) break;
        seen.add(k);
        part.edges.push(k);
        part[end] = g.edges[k].a === part[end] ? g.edges[k].b : g.edges[k].a;
      }
    }
    part.m = part.edges.reduce((s, k) => s + M.hypot(g.nodes[g.edges[k].a].x - g.nodes[g.edges[k].b].x, g.nodes[g.edges[k].a].y - g.nodes[g.edges[k].b].y), 0);
    parts.push(part);
  }
  /** Whether main roads still lead from one end of a part to the other without it. */
  const joined = (from: number, to: number, without: ReadonlySet<number>) => {
    const reached = new Set([from]), todo = [from];
    while (todo.length) {
      const v = todo.pop()!;
      if (v === to) return true;
      for (const k of main(v)) {
        const w = g.edges[k].a === v ? g.edges[k].b : g.edges[k].a;
        if (!without.has(k) && !reached.has(w)) { reached.add(w); todo.push(w); }
      }
    }
    return false;
  };
  for (const p of parts.sort((a, b) => b.m - a.m || a.edges[0] - b.edges[0])) {
    if (p.from !== p.to && !joined(p.from, p.to, new Set(p.edges))) continue;
    for (const k of p.edges) g.edges[k] = { ...g.edges[k], cls: "local" };
  }
}

/** A street to the station square where none passes it, from the nearest one that can be reached.
 * `blocked`: across the tracks, an airfield and so on. */
export function stationStreet(g: RoadGraph, t: Terrain, st: { centre: P2; building: P2[] }, blocked: (a: Pt, b: Pt) => boolean): void {
  const c = ringCentroid(st.building), l = M.hypot(c[0] - st.centre[0], c[1] - st.centre[1]), n: P2 = [(c[0] - st.centre[0]) / l, (c[1] - st.centre[1]) / l];
  const front = { x: st.centre[0] + n[0] * SQUARE_FRONT_M, y: st.centre[1] + n[1] * SQUARE_FRONT_M };
  if (isWater(t, front.x, front.y)) return;
  const near: { q: Pt; d: number }[] = [];
  for (const e of g.edges) {
    if (e.bridge || (e.cls !== "local" && e.cls !== "arterial" && e.cls !== "lane")) continue;
    const a = g.nodes[e.a], b = g.nodes[e.b], dx = b.x - a.x, dy = b.y - a.y;
    const u = Math.min(1, Math.max(0, ((front.x - a.x) * dx + (front.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    const q = { x: a.x + u * dx, y: a.y + u * dy }, d = M.hypot(q.x - front.x, q.y - front.y);
    if (d < SQUARE_REACH_M) near.push({ q, d });
  }
  near.sort((a, b) => a.d - b.d);
  if (!near.length || near[0].d < SQUARE_SERVED_M) return;
  for (const { q, d } of near.slice(0, 40)) {
    // Out over the square's street side, never back towards the platforms.
    if (((q.x - front.x) * n[0] + (q.y - front.y) * n[1]) / d < -0.1 || segmentWet(t, front, q) || blocked(front, q)) continue;
    if (Math.abs(heightAt(t, front.x, front.y) - heightAt(t, q.x, q.y)) / d > ROAD_SPECS.local.maxGrade) continue;
    g.addSegment(front, q, "local");
    return;
  }
}

/** Middle of the street in front of the station, from the track; and how far off a street may be to
 * serve the square, or to be joined to it, m. */
const SQUARE_FRONT_M = 49, SQUARE_SERVED_M = 28, SQUARE_REACH_M = 420;
