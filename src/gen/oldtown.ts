/** The old town of a city that grew from a walled core (the "European" style): an irregular
 * outline where the walls stood, an irregular market square near the middle, and a web of
 * narrow lanes, with main lanes radiating from the square to the old gates and crooked cross
 * lanes between them. Outside it the town grows as usual, with a ring road on the line of the
 * old walls (Vienna's Ring, Quebec City's and Montreal's old towns, New Orleans' Rampart St). */

import type { CityParams } from "../params";
import type { DensityField } from "./density";
import type { Terrain } from "./terrain";
import type { Bounds, RoadNetwork } from "./types";
import type { Building } from "./buildings";
import type { Parcel } from "./parcels";
import { distToSegment, ringArea, ringCentroid } from "./geom";
import type { Rng } from "./rng";
import type { P2, Ring } from "./geom";
import { isWater } from "./roads/field";
import { pavedM } from "./roads/classes";
import { pointInRing } from "./buildings";
import type { Pt } from "./roads/graph";
import { M } from "./dmath";

export interface OldTown {
  centre: P2;
  /** Mean radius of the old walls, m. */
  radiusM: number;
  /** The line of the old walls (closed ring, counter-clockwise, not repeated at the end). */
  outline: Ring;
  /** The market square (closed ring). */
  square: Ring;
  /** European cities with a green belt: the line of the walls themselves. The belt lies between it
   * and `outline`, which is then the line of the ring road. */
  core?: Ring;
  /** European cities: laid out as a planned grid along this direction (radians), not grown. */
  gridAxis?: number;
  /** European small towns that never had a ring road: the street on the line of the walls is an
   * ordinary one. */
  ringless?: true;
  /** Mediterranean cities: the town meets the sea at a quay, with no beach in front of it. */
  quay?: true;
  /** Mediterranean cities: the stretches of the walls that still stand. */
  walls?: P2[][];
}

/** Old towns of 250 to 700 m radius: about 1 km across for a town of 40,000 today. */
export function oldTownRadius(population: number): number {
  return Math.min(700, 220 + 1.4 * Math.sqrt(population));
}

export function planOldTown(t: Terrain, d: DensityField, bounds: Bounds, params: CityParams, rng: Rng): OldTown | null {
  if (params.style !== "european") return null;
  const c = d.centres[0];
  const R = Math.min(oldTownRadius(params.population), 0.35 * Math.min(bounds.widthM, bounds.heightM));
  // Walls follow no circle: three low harmonics with random phases, then pulled in from water
  // (towns stood on the bank, with the river as their moat).
  const h = [2, 3, 4, 5].map((k) => ({ k, a: rng.range(0.04, 0.13) / Math.sqrt(k - 1), p: rng.range(0, 2 * Math.PI) }));
  // Stretched along a random axis (most old towns are longer one way, often along the river).
  const stretch = rng.range(0.72, 0.95), axis = rng.range(0, Math.PI);
  const N = 56;
  const radii: number[] = [];
  for (let i = 0; i < N; i++) {
    const th = (i / N) * 2 * Math.PI;
    const e = 1 / M.hypot(M.cos(th - axis), M.sin(th - axis) / stretch);
    let r = R * e * Math.sqrt(stretch) * (1 + h.reduce((s, q) => s + q.a * M.sin(q.k * th + q.p), 0));
    while (r > 0.4 * R) {
      const x = c.x + r * M.cos(th), y = c.y + r * M.sin(th);
      if (x > 50 && y > 50 && x < bounds.widthM - 50 && y < bounds.heightM - 50 && !isWater(t, x, y) && !isWater(t, x + 30 * M.cos(th), y + 30 * M.sin(th))) break;
      r -= 15;
    }
    radii.push(r);
  }
  // Smooth the pull-back from water so the walls bend round the bank instead of notching in.
  for (let pass = 0; pass < 3; pass++) {
    const prev = [...radii];
    for (let i = 0; i < N; i++) radii[i] = Math.min(prev[i], (prev[(i + N - 1) % N] + 2 * prev[i] + prev[(i + 1) % N]) / 4);
  }
  const outline: Ring = radii.map((r, i) => {
    const th = (i / N) * 2 * Math.PI;
    return [c.x + r * M.cos(th), c.y + r * M.sin(th)];
  });
  // Market square: an irregular pentagon or hexagon of 40 to 60 m "radius", on dry land.
  const n = rng.int(5, 6), rot = rng.range(0, 2 * Math.PI), sr = rng.range(38, 55);
  const square: Ring = [];
  for (let i = 0; i < n; i++) {
    const th = rot + ((i + rng.range(-0.2, 0.2)) / n) * 2 * Math.PI;
    const r = sr * rng.range(0.8, 1.2);
    square.push([c.x + r * M.cos(th), c.y + r * M.sin(th)]);
  }
  return { centre: [c.x, c.y], radiusM: R, outline, square };
}

export function insideOldTown(ot: OldTown, x: number, y: number): boolean {
  return pointInRing([x, y], ot.outline);
}

/** Whether a point is within `marginM` outside the walls, or inside them. */
export function nearOldTown(ot: OldTown, x: number, y: number, marginM: number): boolean {
  const dx = x - ot.centre[0], dy = y - ot.centre[1];
  return M.hypot(dx, dy) < wallRadius(ot, M.atan2(dy, dx)) + marginM;
}

/** Distance from the centre to the walls in direction `th`. */
function wallRadius(ot: OldTown, th: number): number {
  const N = ot.outline.length;
  let f = ((th / (2 * Math.PI)) % 1 + 1) % 1 * N;
  const i = Math.floor(f) % N;
  f -= Math.floor(f);
  const r = (k: number) => M.hypot(ot.outline[k][0] - ot.centre[0], ot.outline[k][1] - ot.centre[1]);
  return r(i) * (1 - f) + r((i + 1) % N) * f;
}

interface Spoke { th: number; pts: Pt[]; /** Steady lean, so a lane curves rather than running dead straight out. */ bias: number }

/** Lane layout. `add` lays one straight piece of lane (and returns false where it may not go,
 * e.g. over water). Lanes are laid in pieces of about 25 m, each wandering a little. */
export function oldTownLanes(
  ot: OldTown, rng: Rng, add: (a: Pt, b: Pt) => boolean,
  /** Scales the distance between lanes at a distance from the square. */
  spacing: (r: number) => number = () => 1,
): void {
  const [cx, cy] = ot.centre;
  const STEP = 25;
  // Square: lanes all round it.
  for (let i = 0; i < ot.square.length; i++) {
    const a = ot.square[i], b = ot.square[(i + 1) % ot.square.length];
    add({ x: a[0], y: a[1] }, { x: b[0], y: b[1] });
  }
  // Main lanes leave from the square's corners toward the gates.
  const spokes: Spoke[] = ot.square.map((p) => ({ th: M.atan2(p[1] - cy, p[0] - cx), pts: [{ x: p[0], y: p[1] }], bias: rng.range(-0.25, 0.25) }));
  const radiusOf = (p: Pt) => M.hypot(p.x - cx, p.y - cy);
  /** Grows a spoke outward to radius r (or the walls), wandering, stopping at water. */
  const grow = (s: Spoke, r: number) => {
    let last = s.pts[s.pts.length - 1];
    let guard = 0;
    while (radiusOf(last) < r && guard++ < 200) {
      const wall = wallRadius(ot, s.th);
      // Heading wanders round the spoke's own direction, a little more near the square.
      const dir = s.th + s.bias + rng.range(-0.45, 0.45) * (1 - Math.min(1, radiusOf(last) / wall) * 0.4);
      let next = { x: last.x + STEP * M.cos(dir), y: last.y + STEP * M.sin(dir) };
      // Pull back toward the spoke's line so lanes stay distinct.
      const want = { x: cx + radiusOf(next) * M.cos(s.th), y: cy + radiusOf(next) * M.sin(s.th) };
      next = { x: next.x + 0.15 * (want.x - next.x), y: next.y + 0.15 * (want.y - next.y) };
      const rn = radiusOf(next);
      if (rn >= wall) {
        // End at the walls (the ring road): a gate.
        const th = M.atan2(next.y - cy, next.x - cx);
        const w = wallRadius(ot, th);
        next = { x: cx + w * M.cos(th), y: cy + w * M.sin(th) };
        if (add(last, next)) s.pts.push(next);
        s.pts.push({ x: NaN, y: NaN }); // closed
        return;
      }
      if (!add(last, next)) { s.pts.push({ x: NaN, y: NaN }); return; }
      s.pts.push(next);
      last = next;
    }
  };
  const open = (s: Spoke) => !Number.isNaN(s.pts[s.pts.length - 1].x);
  const R = ot.radiusM;
  const RING = 72; // cross lanes every ~72 m outward
  const SPOKE = 100; // and a main lane every ~100 m round
  for (let r = 55 + RING * spacing(55); r < R + RING; r += RING * spacing(r) * rng.range(0.75, 1.25)) {
    for (const s of spokes) if (open(s)) grow(s, Math.min(r, R * 2));
    spokes.sort((a, b) => a.th - b.th);
    // Cross lanes between neighbouring spokes at this radius: crooked arcs, now and then left out.
    const live = spokes.filter((s) => open(s) && radiusOf(s.pts[s.pts.length - 1]) >= r - 5);
    if (r > R - RING / 2) break;
    const mids = new Map<Spoke, Pt>();
    for (let i = 0; i < live.length; i++) {
      const A = live[i], B = live[(i + 1) % live.length];
      if (live.length < 2 || rng.next() < 0.18) continue;
      // Each cross lane leaves its spokes at its own distance out, so they never line up in rings.
      const at = (sp: Spoke, rr: number) => {
        let best = sp.pts[sp.pts.length - 1], bd = Infinity;
        for (const q of sp.pts) if (!Number.isNaN(q.x) && Math.abs(radiusOf(q) - rr) < bd) { bd = Math.abs(radiusOf(q) - rr); best = q; }
        return best;
      };
      const pa = at(A, r - rng.range(0, 0.5) * RING * spacing(r)), pb = at(B, r - rng.range(0, 0.5) * RING * spacing(r));
      let tha = M.atan2(pa.y - cy, pa.x - cx), thb = M.atan2(pb.y - cy, pb.x - cx);
      if (thb <= tha) thb += 2 * Math.PI;
      if (thb - tha > Math.PI) continue;
      const ra = radiusOf(pa), rb = radiusOf(pb);
      const len = ((ra + rb) / 2) * (thb - tha);
      const n = Math.max(2, Math.round(len / STEP));
      let prev = pa;
      const bend = rng.range(-22, 22);
      for (let k = 1; k <= n; k++) {
        const u = k / n;
        const th = tha + u * (thb - tha);
        const rr = ra + u * (rb - ra) + bend * M.sin(Math.PI * u) + (k < n ? rng.range(-6, 6) : 0);
        const p = k === n ? pb : { x: cx + rr * M.cos(th), y: cy + rr * M.sin(th) };
        // Where the walls bend in (along a river bank) the lane would leave the town: stop short.
        if (k < n && rr > wallRadius(ot, th) - 25) break;
        if (!add(prev, p)) break;
        if (k === Math.round(n / 2) && k < n) mids.set(A, p);
        prev = p;
      }
    }
    // New spokes where neighbours have drawn apart, starting from the middle of the gap.
    const want = Math.round((2 * Math.PI * r) / (SPOKE * spacing(r)));
    const born: Spoke[] = [];
    for (let i = 0; i < live.length && live.length + born.length < want; i++) {
      const A = live[i], B = live[(i + 1) % live.length];
      let tha = A.th, thb = B.th;
      if (thb <= tha) thb += 2 * Math.PI;
      if ((thb - tha) * r < 1.6 * SPOKE * spacing(r)) continue;
      // Starts from a node of the cross lane just laid, so it is joined on.
      const p = mids.get(A);
      if (!p) continue;
      born.push({ th: M.atan2(p.y - cy, p.x - cx), pts: [p], bias: rng.range(-0.25, 0.25) });
    }
    spokes.push(...born);
  }
  // Every main lane runs on to the walls.
  for (const s of spokes) if (open(s)) grow(s, R * 2);
}

/** The church on the market square: a 14 × 34 m nave behind the square's longest side, with
 * its tower (8 m square, about 46 m to the tip of the spire) facing the square across the lane.
 * Whatever stood there is cleared. A place a little to one side, a shorter nave, or another side is tried where a lane runs
 * through; with no room the square has no church. */
export function placeChurch(ot: OldTown, roads: RoadNetwork, buildings: Building[], parcels: Parcel[]): Building[] {
  const sq = ot.square, n = sq.length;
  const sides = sq.map((a, i) => ({ a, b: sq[(i + 1) % n] })).sort((x, y) => dist(y.a, y.b) - dist(x.a, x.b));
  const crossesLane = (r: Ring) => roads.edges.some((e) => {
    const A = roads.nodes[e.a], B = roads.nodes[e.b];
    const p: P2 = [A.x, A.y], q: P2 = [B.x, B.y];
    if (pointInRing(p, r) || pointInRing(q, r)) return true;
    const clear = pavedM(e, !!roads.euro) / 2 + 0.5;
    if (r.some((c) => distToSegment(c, p, q) < clear)) return true;
    return r.some((c, k) => segmentsCross(p, q, c, r[(k + 1) % r.length]));
  });
  for (const { a, b } of sides) {
    const L = dist(a, b);
    const u: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let nv: P2 = [-u[1], u[0]];
    if ((m[0] - ot.centre[0]) * nv[0] + (m[1] - ot.centre[1]) * nv[1] < 0) nv = [-nv[0], -nv[1]];
    const rect = (s0: number, s1: number, half: number, along: number): Ring => {
      const at = (s: number, w: number): P2 => [m[0] + nv[0] * s + u[0] * (along + w), m[1] + nv[1] * s + u[1] * (along + w)];
      const r: Ring = [at(s0, -half), at(s1, -half), at(s1, half), at(s0, half)];
      return ringArea(r) < 0 ? r.reverse() : r;
    };
    for (const naveM of [34, 24]) for (const along of [0, 7, -7, 14, -14]) {
      const front = 6; // across the 9 m lane from the square's edge
      const tower = rect(front, front + 8, 4, along), nave = rect(front + 8, front + 8 + naveM, 7, along);
      if (crossesLane(tower) || crossesLane(nave)) continue;
      const box = rect(front - 2, front + 10 + naveM, 9, along);
      const kept = buildings.filter((bd) => !pointInRing(ringCentroid(bd.outer), box) && !bd.outer.some((p) => pointInRing(p, box)));
      const c = ringCentroid(nave);
      let lot = -1, ld = Infinity;
      parcels.forEach((p, i) => { const d = dist(ringCentroid(p.outer), c); if (d < ld) { ld = d; lot = i; } });
      const base = { residents: 0, parcel: lot, zone: parcels[lot]?.zone ?? 0 };
      return [
        ...kept,
        { ...base, outer: nave, kind: "church", roof: "gable", floors: 4, heightM: 15, footprintM2: Math.abs(ringArea(nave)) },
        { ...base, outer: tower, kind: "church", roof: "hip", floors: 9, heightM: 30, footprintM2: 64, pitch: 4 },
      ];
    }
  }
  return buildings;
}

const dist = (p: P2, q: P2) => M.hypot(q[0] - p[0], q[1] - p[1]);
function segmentsCross(p: P2, q: P2, a: P2, b: P2): boolean {
  const o = (x: P2, y: P2, z: P2) => Math.sign((y[0] - x[0]) * (z[1] - x[1]) - (y[1] - x[1]) * (z[0] - x[0]));
  return o(p, q, a) * o(p, q, b) < 0 && o(a, b, p) * o(a, b, q) < 0;
}
