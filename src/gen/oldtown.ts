/** The old town of a city that grew from a walled core (the "European" style): an irregular
 * outline where the walls stood, an irregular market square near the middle, and a web of
 * narrow lanes, with main lanes radiating from the square to the old gates and crooked cross
 * lanes between them. Outside it the town grows as usual, with a ring road on the line of the
 * old walls (Vienna's Ring, Quebec City's and Montreal's old towns, New Orleans' Rampart St). */

import type { CityParams } from "../params";
import type { DensityField } from "./density";
import type { Terrain } from "./terrain";
import type { Bounds } from "./types";
import type { Rng } from "./rng";
import type { P2, Ring } from "./geom";
import { isWater } from "./roads/field";
import { pointInRing } from "./buildings";
import type { Pt } from "./roads/graph";

export interface OldTown {
  centre: P2;
  /** Mean radius of the old walls, m. */
  radiusM: number;
  /** The line of the old walls (closed ring, counter-clockwise, not repeated at the end). */
  outline: Ring;
  /** The market square (closed ring). */
  square: Ring;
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
    const e = 1 / Math.hypot(Math.cos(th - axis), Math.sin(th - axis) / stretch);
    let r = R * e * Math.sqrt(stretch) * (1 + h.reduce((s, q) => s + q.a * Math.sin(q.k * th + q.p), 0));
    while (r > 0.4 * R) {
      const x = c.x + r * Math.cos(th), y = c.y + r * Math.sin(th);
      if (x > 50 && y > 50 && x < bounds.widthM - 50 && y < bounds.heightM - 50 && !isWater(t, x, y) && !isWater(t, x + 30 * Math.cos(th), y + 30 * Math.sin(th))) break;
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
    return [c.x + r * Math.cos(th), c.y + r * Math.sin(th)];
  });
  // Market square: an irregular pentagon or hexagon of 40 to 60 m "radius", on dry land.
  const n = rng.int(5, 6), rot = rng.range(0, 2 * Math.PI), sr = rng.range(38, 55);
  const square: Ring = [];
  for (let i = 0; i < n; i++) {
    const th = rot + ((i + rng.range(-0.2, 0.2)) / n) * 2 * Math.PI;
    const r = sr * rng.range(0.8, 1.2);
    square.push([c.x + r * Math.cos(th), c.y + r * Math.sin(th)]);
  }
  return { centre: [c.x, c.y], radiusM: R, outline, square };
}

export function insideOldTown(ot: OldTown, x: number, y: number): boolean {
  return pointInRing([x, y], ot.outline);
}

/** Distance from the centre to the walls in direction `th`. */
function wallRadius(ot: OldTown, th: number): number {
  const N = ot.outline.length;
  let f = ((th / (2 * Math.PI)) % 1 + 1) % 1 * N;
  const i = Math.floor(f) % N;
  f -= Math.floor(f);
  const r = (k: number) => Math.hypot(ot.outline[k][0] - ot.centre[0], ot.outline[k][1] - ot.centre[1]);
  return r(i) * (1 - f) + r((i + 1) % N) * f;
}

interface Spoke { th: number; pts: Pt[]; /** Steady lean, so a lane curves rather than running dead straight out. */ bias: number }

/** Lane layout. `add` lays one straight piece of lane (and returns false where it may not go,
 * e.g. over water). Lanes are laid in pieces of about 25 m, each wandering a little. */
export function oldTownLanes(ot: OldTown, rng: Rng, add: (a: Pt, b: Pt) => boolean): void {
  const [cx, cy] = ot.centre;
  const STEP = 25;
  // Square: lanes all round it.
  for (let i = 0; i < ot.square.length; i++) {
    const a = ot.square[i], b = ot.square[(i + 1) % ot.square.length];
    add({ x: a[0], y: a[1] }, { x: b[0], y: b[1] });
  }
  // Main lanes leave from the square's corners toward the gates.
  const spokes: Spoke[] = ot.square.map((p) => ({ th: Math.atan2(p[1] - cy, p[0] - cx), pts: [{ x: p[0], y: p[1] }], bias: rng.range(-0.25, 0.25) }));
  const radiusOf = (p: Pt) => Math.hypot(p.x - cx, p.y - cy);
  /** Grows a spoke outward to radius r (or the walls), wandering, stopping at water. */
  const grow = (s: Spoke, r: number) => {
    let last = s.pts[s.pts.length - 1];
    let guard = 0;
    while (radiusOf(last) < r && guard++ < 200) {
      const wall = wallRadius(ot, s.th);
      // Heading wanders round the spoke's own direction, a little more near the square.
      const dir = s.th + s.bias + rng.range(-0.45, 0.45) * (1 - Math.min(1, radiusOf(last) / wall) * 0.4);
      let next = { x: last.x + STEP * Math.cos(dir), y: last.y + STEP * Math.sin(dir) };
      // Pull back toward the spoke's line so lanes stay distinct.
      const want = { x: cx + radiusOf(next) * Math.cos(s.th), y: cy + radiusOf(next) * Math.sin(s.th) };
      next = { x: next.x + 0.15 * (want.x - next.x), y: next.y + 0.15 * (want.y - next.y) };
      const rn = radiusOf(next);
      if (rn >= wall) {
        // End at the walls (the ring road): a gate.
        const th = Math.atan2(next.y - cy, next.x - cx);
        const w = wallRadius(ot, th);
        next = { x: cx + w * Math.cos(th), y: cy + w * Math.sin(th) };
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
  const RING = 80; // cross lanes every ~80 m outward
  const SPOKE = 120; // and a main lane every ~120 m round
  for (let r = 55 + RING; r < R + RING; r += RING * rng.range(0.75, 1.25)) {
    for (const s of spokes) if (open(s)) grow(s, Math.min(r, R * 2));
    spokes.sort((a, b) => a.th - b.th);
    // Cross lanes between neighbouring spokes at this radius: crooked arcs, now and then left out.
    const live = spokes.filter((s) => open(s) && radiusOf(s.pts[s.pts.length - 1]) >= r - 5);
    if (r > R - RING / 2) break;
    const mids = new Map<Spoke, Pt>();
    for (let i = 0; i < live.length; i++) {
      const A = live[i], B = live[(i + 1) % live.length];
      if (live.length < 2 || rng.next() < 0.3) continue;
      // Each cross lane leaves its spokes at its own distance out, so they never line up in rings.
      const at = (sp: Spoke, rr: number) => {
        let best = sp.pts[sp.pts.length - 1], bd = Infinity;
        for (const q of sp.pts) if (!Number.isNaN(q.x) && Math.abs(radiusOf(q) - rr) < bd) { bd = Math.abs(radiusOf(q) - rr); best = q; }
        return best;
      };
      const pa = at(A, r - rng.range(0, 0.5) * RING), pb = at(B, r - rng.range(0, 0.5) * RING);
      let tha = Math.atan2(pa.y - cy, pa.x - cx), thb = Math.atan2(pb.y - cy, pb.x - cx);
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
        const rr = ra + u * (rb - ra) + bend * Math.sin(Math.PI * u) + (k < n ? rng.range(-6, 6) : 0);
        const p = k === n ? pb : { x: cx + rr * Math.cos(th), y: cy + rr * Math.sin(th) };
        // Where the walls bend in (along a river bank) the lane would leave the town: stop short.
        if (k < n && rr > wallRadius(ot, th) - 25) break;
        if (!add(prev, p)) break;
        if (k === Math.round(n / 2) && k < n) mids.set(A, p);
        prev = p;
      }
    }
    // New spokes where neighbours have drawn apart, starting from the middle of the gap.
    const want = Math.round((2 * Math.PI * r) / SPOKE);
    const born: Spoke[] = [];
    for (let i = 0; i < live.length && live.length + born.length < want; i++) {
      const A = live[i], B = live[(i + 1) % live.length];
      let tha = A.th, thb = B.th;
      if (thb <= tha) thb += 2 * Math.PI;
      if ((thb - tha) * r < 1.6 * SPOKE) continue;
      // Starts from a node of the cross lane just laid, so it is joined on.
      const p = mids.get(A);
      if (!p) continue;
      born.push({ th: Math.atan2(p.y - cy, p.x - cx), pts: [p], bias: rng.range(-0.25, 0.25) });
    }
    spokes.push(...born);
  }
  // Every main lane runs on to the walls.
  for (const s of spokes) if (open(s)) grow(s, R * 2);
}
