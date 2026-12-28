/** American houses and what stands round them: houses with wings, porches and attached garages, a
 * concrete driveway to the street, a garage or a shed behind the house, fences and hedges round the
 * back garden, and here and there a pool.
 *
 * In 14 real towns 33 to 66% of the houses are plain rectangles, and about one building in seven is
 * a garage or a shed. */

import { frontEdges, insideWithMargin, pointInRing, type Building } from "../buildings";
import { nearerThan, ringArea, ringCentroid, type P2, type Ring } from "../geom";
import type { Parcel } from "../parcels";
import type { Rng } from "../rng";
import { ZONE } from "../zoning";
import { M } from "../dmath";

export interface Yards {
  /** Concrete, from the pavement of the street to the garage; `aprons` is the part on the verge. */
  drives: Ring[];
  aprons: Ring[];
  /** Back lanes through the middle of older blocks (alleys.ts). */
  alleys?: Ring[];
  /** Lines along the back gardens. */
  fences: P2[][];
  hedges: P2[][];
}

/** Share of the houses that are not plain rectangles, where they are wide enough. */
const SHAPED = 0.56;
/** Share of the houses that are two homes side by side. */
export const DUPLEX = 0.07;

/** The outline of a house in the rectangle `r` (its first side faces the street), and the blocks with
 * roofs of their own it is made of. Null for a plain one. */
export function houseShape(r: Ring, rng: Rng): { outer: Ring; wings: Ring[] } | null {
  const pick = rng.next(), a = rng.next(), b = rng.next(), kind = rng.next(), turn = rng.next() < 0.5;
  const W = M.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]), D = M.hypot(r[2][0] - r[1][0], r[2][1] - r[1][1]);
  if (pick > SHAPED || W < 7.5 || D < 7.5) return null;
  // From the street side, left to right or the other way round.
  const at = (s: number, t: number): P2 => {
    const q = turn ? 1 - s : s;
    return [r[0][0] + (r[1][0] - r[0][0]) * q + (r[3][0] - r[0][0]) * t, r[0][1] + (r[1][1] - r[0][1]) * q + (r[3][1] - r[0][1]) * t];
  };
  const turned = (ring: Ring): Ring => (ringArea(ring) < 0 ? [...ring].reverse() : ring);
  const box = (s0: number, s1: number, t0: number, t1: number) => turned([at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)]);
  // The wing keeps 3.6 m of width, and the notch is 1.8 m deep at least.
  const s = Math.max(3.6 / W, Math.min(1 - 2 / W, 0.46 + 0.22 * a));
  const deep = Math.max(1.8 / D, 0.12 + 0.18 * b);
  if (kind < 0.42) {
    // The garage or the front room comes forward.
    return { outer: turned([at(0, 0), at(s, 0), at(s, deep), at(1, deep), at(1, 1), at(0, 1)]), wings: [box(0, 1, deep, 1), box(0, s, 0, 0.5 + deep / 2)] };
  }
  if (kind < 0.82) {
    // A wing at the back.
    return { outer: turned([at(0, 0), at(1, 0), at(1, 1 - deep), at(s, 1 - deep), at(s, 1), at(0, 1)]), wings: [box(0, 1, 0, 1 - deep), box(0, s, 0.5 - deep / 2, 1)] };
  }
  // A porch in the middle of the front.
  const p = Math.max(1.3 / D, 0.1), s0 = 0.5 - s / 2.6, s1 = 0.5 + s / 2.6;
  return { outer: turned([at(0, p), at(s0, p), at(s0, 0), at(s1, 0), at(s1, p), at(1, p), at(1, 1), at(0, 1)]), wings: [box(0, 1, p, 1), box(s0, s1, 0, 0.5)] };
}

/** Lays out the gardens. Adds the garages and sheds to the list it returns. `kerb` gives the metres
 * from the lot to the pavement of the street in front, or null where no driveway may cross. */
export function layOutYards(parcels: Parcel[], buildings: Building[], taken: ReadonlySet<number>, kerb: (p: P2) => number | null, rng: Rng, alleys: Ring[] = []): { yards: Yards; pools: Ring[]; outbuildings: Building[] } {
  const inAlley = nearAny(alleys, 0.3);
  const yards: Yards = { ...(alleys.length ? { alleys } : {}), drives: [], aprons: [], fences: [], hedges: [] }, pools: Ring[] = [], outbuildings: Building[] = [];
  // Hot towns have pools behind many houses, others hardly any.
  const poolShare = 0.01 + 0.07 * rng.next() * rng.next();
  for (const b of buildings) {
    if (b.kind !== "house" || b.parcel < 0 || taken.has(b.parcel)) continue;
    const u = Array.from({ length: 9 }, () => rng.next()), lot = parcels[b.parcel];
    const front = facing(lot, b);
    if (!front) continue;
    const [a, d] = front, n: P2 = [-d[1], d[0]];
    const S = (p: P2) => (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1], T = (p: P2) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1];
    const at = (s: number, t: number): P2 => [a[0] + d[0] * s + n[0] * t, a[1] + d[1] * s + n[1] * t];
    const box = (s0: number, s1: number, t0: number, t1: number): Ring => [at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)];
    const hs = b.outer.map(S), ht = b.outer.map(T);
    let h0 = Math.min(...hs), h1 = Math.max(...hs);
    const t0 = Math.min(...ht), t1 = Math.max(...ht);
    const back = Math.max(...lot.outer.map(T)), suburb = lot.zone === ZONE.suburban;
    /** Stands clear of the fence, and of the house by `gap`. */
    const free = (r: Ring, gap: number, margin = 0.6) => insideWithMargin(r, lot.outer, margin) && ![...r, ringCentroid(r)].some((p) => inAlley(p[0], p[1]))
      && (Math.min(...r.map(T)) > t1 + gap || Math.min(...r.map(S)) > h1 + gap || Math.max(...r.map(S)) < h0 - gap);

    // The garage: part of the house, or behind it with the driveway running past.
    const attached = u[0] < (suburb ? 0.82 : 0.42), sides = u[1] < 0.5 ? [1, -1] : [-1, 1];
    let tries = 0, garage: Ring | null = null, drive: Ring | null = null;
    if (!attached && u[2] < 0.8) {
      const w = u[3] < 0.55 ? 4 : 6.2, long = 6.4;
      for (const side of [...sides, ...sides]) {
        // The house stands to one side of its lot to let the driveway past.
        const beside = side > 0 ? Math.max(...lot.outer.map(S)) - h1 : h0 - Math.min(...lot.outer.map(S)), by = Math.min(3.2 - beside, 2.4) * -side;
        if (!garage && ++tries > 2 && beside < 3.2 && slide(b, [d[0] * by, d[1] * by], lot)) { h0 += by; h1 += by; }
        const edge = side > 0 ? h1 : h0;
        for (const out of [2.9, 2.6]) for (const down of [Math.min(back - long - 1, t1 + 9), ...(alleys.length ? [Math.min(back - long - 4, t1 + 9)] : []), t1 + 2.5]) {
          const lane = box(Math.min(edge + side * 0.2, edge + side * out), Math.max(edge + side * 0.2, edge + side * out), 0, Math.max(t1, down));
          const g1 = edge + side * out, g = box(Math.min(g1, g1 - side * w), Math.max(g1, g1 - side * w), down, down + long);
          if (garage || down < t1 + 2 || !free(g, 2, 0.4) || !lane.slice(2).every((p) => insideWithMargin([p], lot.outer, 0.1))) continue;
          garage = g;
          drive = lane;
        }
      }
    }
    if (!drive && u[4] < 0.93) {
      // Straight at the front of the house, on one side.
      const w = h1 - h0 > 9.5 && u[5] < 0.7 ? 5.2 : 3, side = sides[0];
      const s = side > 0 ? h1 - w - 0.4 : h0 + 0.4;
      drive = box(s, s + w, 0, (t0 + t1) / 2);
    }
    if (drive) {
      const m: P2 = [(drive[0][0] + drive[1][0]) / 2, (drive[0][1] + drive[1][1]) / 2], out = nearStreet(m, lot) ? kerb(m) : null;
      if (out !== null) {
        yards.drives.push(drive);
        yards.aprons.push(box(S(drive[0]), S(drive[1]), -out, 0.05));
      } else garage = null;
    } else garage = null;
    const add = (outer: Ring, use: string, heightM: number) => outbuildings.push({ outer, kind: "annex", use, roof: "gable", floors: 1, heightM, residents: 0, parcel: b.parcel, zone: b.zone, footprintM2: Math.abs(ringArea(outer)), ...(b.roofHex === undefined ? {} : { roofHex: b.roofHex }) });
    if (garage) add(garage, "Garage", 2.6);

    // Behind the house: a pool, or a shed in the corner.
    const mid = (h0 + h1) / 2;
    if (!garage && u[6] < poolShare * (suburb ? 1.6 : 1)) {
      const r = box(mid - 4.2, mid + 4.2, t1 + 4, t1 + 8.2);
      if (free(r, 2, 2)) pools.push(r);
    } else if (!garage && u[6] > 0.84) {
      const w = 2.6 + 1.6 * u[7], l = 3 + 1.6 * u[3];
      for (const side of sides) {
        const s = side > 0 ? Math.max(...lot.outer.map(S)) - 1.6 - w : Math.min(...lot.outer.map(S)) + 1.6;
        const r = box(s, s + w, back - 1.6 - l, back - 1.6);
        if (!free(r, 2)) continue;
        add(r, "Shed", 2.2);
        break;
      }
    }
    // Along the back garden, from beside the house.
    const line = u[8];
    if (line < 0.62) (line < 0.5 ? yards.fences : yards.hedges).push(...behind(lot.outer, T, t0 + 0.55 * (t1 - t0)));
  }
  if (alleys.length) for (const key of ["fences", "hedges"] as const) yards[key] = yards[key].flatMap((l) => cutAt(l, inAlley));
  return { yards, pools, outbuildings };
}

/** Moves a house, if it stays clear of the edges of its lot. */
function slide(b: Building, by: P2, lot: Parcel): boolean {
  const moved = (r: Ring): Ring => r.map((p): P2 => [p[0] + by[0], p[1] + by[1]]);
  const outer = moved(b.outer);
  if (!insideWithMargin(outer, lot.outer, 0.9)) return false;
  b.outer = outer;
  if (b.wings) b.wings = b.wings.map(moved);
  return true;
}

/** The street side the house faces. */
function facing(lot: Parcel, b: Building): [P2, P2] | null {
  const [p, q] = [b.outer[0], b.outer[1]], l = M.hypot(q[0] - p[0], q[1] - p[1]) || 1, u: P2 = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
  let best: [P2, P2] | null = null, near = Infinity;
  for (const f of frontEdges(lot)) {
    const [a, d] = f, along = Math.abs(d[0] * u[0] + d[1] * u[1]);
    if (along > 0.02 && along < 0.9998) continue;
    const t = Math.min(...b.outer.map((v) => (v[0] - a[0]) * -d[1] + (v[1] - a[1]) * d[0]));
    if (t > 0 && t < near) { near = t; best = f; }
  }
  return best;
}

const nearStreet = (p: P2, lot: Parcel) => lot.street.some((e) => nearerThan(p, [e[0], e[1]], 0.6));

/** The parts of a lot's edge more than `from` away from the street, a little inside the line. */
function behind(r: Ring, T: (p: P2) => number, from: number): P2[][] {
  const out: P2[][] = [];
  let run: P2[] = [];
  const n = r.length, start = r.findIndex((p) => T(p) < from);
  if (start < 0) return out;
  for (let k = 0; k < n; k++) {
    const p = r[(start + k) % n], q = r[(start + k + 1) % n], a = T(p), b = T(q);
    const cut = (): P2 => { const f = (from - a) / (b - a); return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; };
    if (a < from && b >= from) run = [cut(), q];
    else if (a >= from && b >= from) run.push(q);
    else if (a >= from && b < from) { run.push(cut()); if (run.length > 1) out.push(run); run = []; }
  }
  return out;
}

/** Tells whether a point is within `by` metres of the box round any of the rings (small ones). */
export function nearAny(rings: Ring[], by: number): (x: number, y: number) => boolean {
  const CELL = 24, cells = new Map<string, Ring[]>();
  for (const r of rings) {
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    for (let i = Math.floor((Math.min(...xs) - by) / CELL); i <= Math.floor((Math.max(...xs) + by) / CELL); i++)
      for (let j = Math.floor((Math.min(...ys) - by) / CELL); j <= Math.floor((Math.max(...ys) + by) / CELL); j++) {
        const k = `${i},${j}`, l = cells.get(k);
        if (l) l.push(r);
        else cells.set(k, [r]);
      }
  }
  return (x, y) => (cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []).some((r) => pointInRing([x, y], r) || nearerThan([x, y], r, by));
}

/** What is left of a line without the pieces inside `gone`. */
function cutAt(line: P2[], gone: (x: number, y: number) => boolean): P2[][] {
  const out: P2[][] = [];
  let run: P2[] = [];
  const end = () => { if (run.length > 1) out.push(run); run = []; };
  for (let k = 0; k + 1 < line.length; k++) {
    const [a, b] = [line[k], line[k + 1]], n = Math.max(1, Math.ceil(M.hypot(b[0] - a[0], b[1] - a[1]) / 0.8));
    for (let i = 0; i <= n; i++) {
      const p: P2 = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
      if (gone(p[0], p[1])) { end(); continue; }
      // Only corners and ends are kept.
      if (run.length > 1 && i > 1) run[run.length - 1] = p;
      else if (i > 0 || !run.length) run.push(p);
    }
  }
  end();
  return out;
}
