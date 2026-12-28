/** American downtowns: Main Street rows of brick shops with homes or offices above, built to the
 * pavement and wall to wall with their neighbours; a few bigger office buildings and hotels on the
 * best lots; and here and there a surface car park where a building once stood.
 *
 * Measured in 14 real towns of 25,000 to 100,000 people: about half the buildings within 300 m of
 * the centre touch a neighbour, only 2 to 44 buildings in town have five floors or more, 0 to 7 have
 * ten or more, and car parks take 5 to 25% of the land within 500 m. */

import type { Building } from "../buildings";
import { frontEdges, frontStrip, pointInRing } from "../buildings";
import type { Parcel, ParcelRule } from "../parcels";
import type { Rng } from "../rng";
import { nearerThan, obb, ringArea, ringCentroid, type P2, type Ring } from "../geom";
import { M } from "../dmath";

/** What stands on a downtown lot: nothing (cars park there), a building in the row, one that
 * stands on its own, or one of the old houses round Main Street. */
export type DowntownLot = "park" | "row" | "free" | "house";

/** Share of the lots left as car parks near the centre and 600 m out, and of the others that are part of a row. */
const PARK_NEAR = 0.07, PARK_FAR = 0.24, ROW_CBD = 0.86, ROW_MIXED = 0.6;

/** A number from 0 to 1 for a spot, the same for the whole square of `cellM` metres it lies in. */
export function spotHash(x: number, y: number, cellM: number, salt: number): number {
  let h = Math.imul(Math.floor(x / cellM), 73856093) ^ Math.imul(Math.floor(y / cellM), 19349663) ^ Math.imul(salt, 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Lots of downtown: narrow Main Street plots, 25 or 50 feet on the street, with bigger ones between
 * them where the hotels and offices went up. */
export const MAIN_STREET_LOT: ParcelRule = { frontageM: 13, maxDepthM: 42, minAreaM2: 190, maxAreaM2: 850, minWidthM: 7 };
const BIG_LOT: ParcelRule = { frontageM: 34, maxDepthM: 62, minAreaM2: 500, maxAreaM2: 3_000 };
const SIDE_LOT: ParcelRule = { frontageM: 18, maxDepthM: 46, minAreaM2: 260, maxAreaM2: 1_300, minWidthM: 9 };

export function downtownLots(cbd: boolean, x: number, y: number, seed: number): ParcelRule {
  const h = spotHash(x, y, 110, seed);
  if (cbd) return h < 0.62 ? MAIN_STREET_LOT : BIG_LOT;
  return h < 0.6 ? SIDE_LOT : BIG_LOT;
}

/** What a downtown lot `r` metres from its centre is used for. A crowded town has no car parks. */
export function useOf(lot: Parcel, cbd: boolean, r: number, crowded: boolean, population: number, rng: Rng): DowntownLot {
  const share = PARK_NEAR + (PARK_FAR - PARK_NEAR) * Math.min(1, r / 600);
  const a = rng.next(), b = rng.next(), c = rng.next();
  if (!crowded && a < share && r > 60 && lot.areaM2 < 3_500) return "park";
  // Main Street of a small town is a few blocks long, with houses right behind it.
  if (!cbd && !crowded && lot.areaM2 < 1_600 && c < Math.max(0.2, 0.75 - population / 60_000)) return "house";
  return b < (cbd ? ROW_CBD : ROW_MIXED) ? "row" : "free";
}

/** A building in the row: the whole width of its lot, from the pavement back. Null where the lot is
 * too odd a shape for one. */
export function rowBuilding(lot: Parcel, rng: Rng): Ring | null {
  const share = rng.range(0.62, 1);
  for (const front of frontEdges(lot).slice(0, 3)) {
    const [a, u] = front;
    let deep = 0;
    for (const p of lot.outer) deep = Math.max(deep, (p[1] - a[1]) * u[0] - (p[0] - a[0]) * u[1]);
    const depth = deep * share < 11 ? deep : Math.min(deep * share, 46);
    const ring = frontStrip(lot.outer, front, depth);
    if (!ring || ring.length < 4 || ring.length > 8) continue;
    const m2 = Math.abs(ringArea(ring)), box = obb(ring);
    if (m2 < 70 || box.short < 6 || m2 < 0.72 * box.short * box.long) continue;
    // Only the lot's own ground: where its edge bends inwards the straight wall would stand outside it.
    const own = (p: P2) => pointInRing(p, lot.outer) || nearerThan(p, lot.outer, 0.12);
    if (lot.outer.some((p) => pointInRing(p, ring) && !nearerThan(p, ring, 0.12))) continue;
    if (!ring.every((p, i) => { const q = ring[(i + 1) % ring.length]; return [0.1, 0.3, 0.5, 0.7, 0.9].every((k) => own([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k])); })) continue;
    return ring;
  }
  return null;
}

/** Cuts a corner, two corners or a court out of a rectangle, as bigger buildings have wings. The ring
 * comes back unchanged where a wing would be too thin. */
export function withWings(r: Ring, rng: Rng, share: number): Ring {
  if (r.length !== 4) return r;
  const pick = rng.next(), a = rng.next(), b = rng.next(), turn = rng.next();
  if (pick > share) return r;
  const W = M.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]), D = M.hypot(r[2][0] - r[1][0], r[2][1] - r[1][1]);
  if (W < 22 || D < 17) return r;
  // (Between the four corners, which need not be square.)
  const mid = (k: 0 | 1, s: number, t: number) => (1 - t) * (r[0][k] + (r[1][k] - r[0][k]) * s) + t * (r[3][k] + (r[2][k] - r[3][k]) * s);
  const at = (s: number, t: number): P2 => [mid(0, s, t), mid(1, s, t)];
  // Every wing at least 9 m across.
  const s = Math.min(1 - 9 / W, 0.42 + 0.3 * a), t = Math.min(1 - 8 / D, 0.4 + 0.3 * b);
  const kind = pick / share;
  if (W >= 34 && kind > 0.62) {
    // A court in the middle of the back or the front.
    const w = Math.min(0.36, 1 - 22 / W), s0 = 0.5 - w / 2 + (a - 0.5) * 0.1, s1 = s0 + w;
    return turn < 0.5
      ? [at(0, 0), at(1, 0), at(1, 1), at(s1, 1), at(s1, t), at(s0, t), at(s0, 1), at(0, 1)]
      : [at(0, 0), at(s0, 0), at(s0, 1 - t), at(s1, 1 - t), at(s1, 0), at(1, 0), at(1, 1), at(0, 1)];
  }
  if (W >= 30 && kind > 0.44) {
    // A lower front corner and a back corner: a stepped outline.
    const p = Math.min(0.3, 1 - 20 / W);
    return [at(0, 0), at(1 - p, 0), at(1 - p, 1 - t), at(1, 1 - t), at(1, 1), at(p, 1), at(p, t), at(0, t)];
  }
  return turn < 0.5
    ? [at(0, 0), at(1, 0), at(1, t), at(s, t), at(s, 1), at(0, 1)]
    : [at(0, 0), at(1, 0), at(1, 1), at(1 - s, 1), at(1 - s, t), at(0, t)];
}

/** Brick and stone of Main Street. */
const BRICK = [0xa65f48, 0xb8725a, 0x94503e, 0xc49a78, 0xd2b893, 0xb0887a, 0x8c6253, 0xcfc3ae, 0xdccfb8];

export const brick = (rng: Rng): number => BRICK[Math.floor(rng.next() * BRICK.length)];

/** How many of a town's downtown buildings are modern offices, older office buildings and hotels. */
export function downtownMix(population: number): { modern: number; offices: number; hotels: number } {
  return { modern: Math.round(population / 5_500), offices: Math.round(population / 1_800), hotels: population < 6_000 ? 0 : Math.max(1, Math.round(population / 16_000)) };
}

/** Floors of the k-th tallest building of a town whose tallest has `top`. */
const tallest = (top: number, k: number): number => Math.round(top * M.pow(0.88, k));

/** Gives the buildings of downtown (`list`, with how much their land is worth) their use, look and
 * height. `most` is the most floors a building of its outline can have; `top` that of the town's
 * tallest building. */
export function furnish(list: { b: Building; value: number; most: number }[], population: number, top: number, limit: number, rng: Rng): void {
  const mix = downtownMix(population);
  const size = (q: { b: Building; value: number }) => q.value * Math.min(1, 0.35 + q.b.footprintM2 / 1_600) + rng.next() * 0.12;
  const ranked = list.map((q) => ({ ...q, score: size(q) })).sort((p, q) => q.score - p.score);
  // How tall the plain buildings of the rows are: mostly one or two floors in a village.
  const third = Math.min(0.24, 0.04 + population / 300_000), one = Math.max(0.2, 0.5 - population / 200_000);
  let towers = 0, modern = 0, offices = 0, hotels = 0;
  ranked.forEach((q) => {
    const { b } = q, roomy = q.most >= 5 && b.footprintM2 >= 420;
    const cap = Math.max(1, Math.min(limit, q.most));
    if (roomy && towers < mix.modern + mix.hotels) {
      const hotel = hotels < mix.hotels && (towers % 3 === 1 || modern >= mix.modern);
      const f = Math.max(hotel ? 4 : 2, tallest(top, towers));
      towers++;
      if (hotel) { hotels++; b.kind = "hotel"; b.facade = "facade-hospital"; b.wallHex = BRICK[(towers * 5) % BRICK.length]; } else { modern++; b.kind = "office"; }
      b.floors = Math.min(cap, f);
      return;
    }
    const u = rng.next(), storeys = u < one ? 1 : u < 1 - third ? 2 : u < 1 - third / 4 ? 3 : 4;
    b.wallHex = brick(rng);
    const floors = Math.min(cap, storeys);
    if (floors >= 2 && offices < mix.offices && rng.next() < 0.3) {
      offices++;
      b.kind = "office";
      b.facade = "facade-mixed";
      b.floors = Math.min(cap, floors + (rng.next() < 0.4 ? 1 : 0));
      return;
    }
    b.facade = floors === 1 ? "facade-retail" : "facade-mixed";
    b.kind = floors === 1 ? "retail" : "mixed";
    b.floors = floors;
  });
}

/** The podium and the narrower tower on it of a tall building (null for one that rises straight up). */
export function setBack(b: Building, floorM: number): Building | null {
  if (b.kind !== "office" || b.floors < 8 || b.outer.length !== 4) return null;
  const c = ringCentroid(b.outer), low = b.floors >= 14 ? 5 : 3, k = 0.78;
  const top: Building = { ...b, outer: b.outer.map((p): P2 => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k]), baseM: low * floorM + 0.8, residents: 0 };
  top.footprintM2 = b.footprintM2 * k * k;
  b.floors = low;
  b.heightM = low * floorM + 1;
  return top;
}
