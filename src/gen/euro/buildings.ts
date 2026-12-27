/** Lots and buildings of a European city.
 *
 *  - Inside the old walls: narrow plots with terraced town houses, none above the height limit. Behind
 *    most of them a rear wing runs back along one side of the paved yard, and a workshop or stable
 *    closes the end of it.
 *  - Round it: closed blocks. Every house stands wall to wall with the next along the pavement, with
 *    the yard behind, each to its own height: two or three storeys in a small town, three or four in a
 *    city, five only near the centre of a large one. Shops on the ground floor where the district is
 *    mixed.
 *  - Farther out: housing estates of long slabs on open ground, terraced houses with small gardens,
 *    and villas at the edge.
 *  - High-rises only in the business district, and only in the largest cities: a tower or two among
 *    offices of five to eight storeys.
 *
 * Homes are sized by who lives in them: two or three people to a house, FLAT_M2_PER_PERSON to each
 * in a flat. The houses of the closed blocks go up or down until the city has just the room it needs. */

import { type CityParams, type EuroParams, type MedParams } from "../../params";
import { convexOverlap, insideWithMargin, pointInRing, BUILDING_RULES, frontEdges, frontStrip, placeBehind, placeFacing, type Building, type BuildingKind, type RoofKind } from "../buildings";
import type { DensityField } from "../density";
import { difference, intersection } from "../clip";
import { openRing, boundsOf, clipHalfPlane, distToSegment, ringArea, ringCentroid, type P2, type Ring } from "../geom";
import { homeCapacity, RESIDENTIAL_SHARE, shareOut } from "../homes";
import { insideOldTown, type OldTown } from "../oldtown";
import { farmBuildings } from "./farms";
import { OLD_TOWN_LOT, PARCEL_RULES, type Parcel, type ParcelRule } from "../parcels";
import type { Rng } from "../rng";
import { cellIndex } from "../roads/field";
import type { Terrain } from "../terrain";
import { ZONE } from "../zoning";
import { M } from "../dmath";
import { fillYard } from "../med/patios";
import { SHORE, shoreAt } from "../med/seafront";
import { farOut, withinWalls } from "./site";

/** Blocks of flats farther out than this stand on open ground, not in closed blocks (0 = centre,
 * 1 = edge of the city). */
const ESTATES_FROM = 0.6;
/** Within this distance of the walls the height limit is the old town's plus two floors, m. */
export const HEIGHT_ZONE_M = 400;
/** Most floors of a closed block, wherever the city is so full that it needs them. */
const BLOCK_MAX_FLOORS = 7;
/** Smallest city with housing estates, and with tall slabs and towers among them. */
export const ESTATES_MIN_POPULATION = 20_000, TOWERS_MIN_POPULATION = 60_000;
/** Floor area of a block of flats per person, stairs and walls included, m². */
export const FLAT_M2_PER_PERSON = 68;
/** The same in a Mediterranean city, where one flat in four is let to visitors or stands empty. */
const MED_FLAT_M2_PER_PERSON = 74;
/** People in one house, by kind. */
const HOUSEHOLD: Partial<Record<BuildingKind, number>> = { house: 2.6, rowhouse: 2.4, farm: 3.5 };

const LOT = {
  block: { frontageM: 20, maxDepthM: 42, minAreaM2: 220, maxAreaM2: 950 },
  estate: { frontageM: 84, maxDepthM: 80, minAreaM2: 1_900, maxAreaM2: 9_000 },
  /** A small town's main streets. */
  narrow: { frontageM: 11, maxDepthM: 36, minAreaM2: 130, maxAreaM2: 520 },
  terrace: { frontageM: 7.5, maxDepthM: 32, minAreaM2: 120, maxAreaM2: 340 },
  villa: { frontageM: 18, maxDepthM: 40, minAreaM2: 350, maxAreaM2: 950 },
  works: { frontageM: 62, maxDepthM: 125, minAreaM2: 1_800, maxAreaM2: 14_000 },
  tower: { frontageM: 46, maxDepthM: 60, minAreaM2: 900, maxAreaM2: 4_000 },
  /** A Mediterranean block of flats on a plot of its own. */
  palazzina: { frontageM: 25, maxDepthM: 34, minAreaM2: 380, maxAreaM2: 1_250 },
  hotel: { frontageM: 58, maxDepthM: 62, minAreaM2: 1_100, maxAreaM2: 6_000 },
  /** Restaurants and flats between the hotels of the first row behind the beach. */
  eatery: { frontageM: 28, maxDepthM: 42, minAreaM2: 420, maxAreaM2: 1_400 },
  /** One building round a courtyard, where others stand house by house. */
  court: { frontageM: 56, maxDepthM: 50, minAreaM2: 1_150, maxAreaM2: 3_800 },
} satisfies Record<string, ParcelRule>;

type Type = "town" | "block" | "narrow" | "estate" | "terrace" | "villa" | "tower" | "works" | "palazzina" | "hotel" | "eatery" | "other";

function typeAt(zone: number, x: number, y: number, d: DensityField, walls: OldTown, population: number, med?: MedParams): Type {
  const small = population < ESTATES_MIN_POPULATION;
  if (med) {
    // The middle of a village: houses wall to wall round its church.
    if ((zone === ZONE.mixed || zone === ZONE.resLow) && d.villages?.some((v) => M.hypot(v.x - x, v.y - y) < v.radiusM)) return "narrow";
    const shore = zone === ZONE.resHigh ? shoreAt(d.resort, x, y) : SHORE.none;
    if (shore === SHORE.front) return patchAt(x + 11, y + 5, EATERY_PATCH_M) < EATERY_SHARE ? "eatery" : "hotel";
    if (shore === SHORE.hotels) return "hotel";
    // Flats went up between the houses a street at a time.
    const open = zone === ZONE.resHigh && !small && farOut(d, x, y) >= ESTATES_FROM;
    const share = open ? 0.75 : zone === ZONE.resHigh && small ? med.flats : zone === ZONE.resLow ? 0.1 + 0.8 * med.flats : zone === ZONE.suburban ? 0.3 * med.flats : 0;
    if (patchAt(x, y, FLATS_PATCH_M) < share) return "palazzina";
  }
  switch (zone) {
    case ZONE.mixed: return insideOldTown(walls, x, y) ? "town" : small ? "narrow" : "block";
    case ZONE.resHigh: return small ? "narrow" : farOut(d, x, y) < ESTATES_FROM ? "block" : "estate";
    case ZONE.resLow: return "terrace";
    case ZONE.suburban: return "villa";
    case ZONE.cbd: return "tower";
    case ZONE.industrial: return "works";
    default: return "other";
  }
}

/** Share of the closed blocks put up in one go, with one building round each courtyard, and the size of
 * the patches they stand in, m. */
const COURT_SHARE = 0.22, COURT_PATCH_M = 90, FLATS_PATCH_M = 70;
/** None where the whole map is this crowded, people per km²: every yard is needed for homes. */
const COURT_MAX_PER_KM2 = 12_000;
/** Least plot for one, m². */
const COURT_MIN_M2 = 1_100;

/** Whether the land here was built up by one owner at a time: patches, the same ones in every city. */
const oneOwner = (x: number, y: number): boolean => patchAt(x, y, COURT_PATCH_M) < COURT_SHARE;

/** A number from 0 to 1 for the patch of land a point lies in. */
export function patchAt(x: number, y: number, sizeM: number): number {
  let h = Math.imul(Math.floor(x / sizeM) + 7919, 0x9e3779b1) ^ Math.imul(Math.floor(y / sizeM) + 104_729, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Old-town plots run deep into the block, behind a narrow front. */
const TOWN_LOT: ParcelRule = { ...OLD_TOWN_LOT, maxDepthM: 42, maxAreaM2: 480 };

export function euroLotRule(d: DensityField, ot: OldTown, population: number, areaKm2: number, med?: MedParams): (zone: number, x: number, y: number) => ParcelRule | undefined {
  const walls = withinWalls(ot), roomy = population / areaKm2 < COURT_MAX_PER_KM2;
  return (zone, x, y) => {
    const type = typeAt(zone, x, y, d, walls, population, med);
    return type === "town" ? TOWN_LOT : type === "block" && roomy && oneOwner(x, y) ? LOT.court : type === "other" ? PARCEL_RULES[zone] : LOT[type];
  };
}

const villaRule = { ...BUILDING_RULES[ZONE.suburban]!, front: [4, 7] as [number, number], side: 2.5, rear: 6, width: [9, 13] as [number, number], depth: [9, 13] as [number, number] };
const estateRule = { ...BUILDING_RULES[ZONE.resHigh]!, front: [6, 14] as [number, number], side: 4, rear: 8, width: [48, 108] as [number, number], depth: [12, 15] as [number, number] };
const towerRule = { ...BUILDING_RULES[ZONE.cbd]!, front: [2, 6] as [number, number], side: 3, width: [26, 58] as [number, number], depth: [20, 34] as [number, number] };

const worksRule = { ...BUILDING_RULES[ZONE.industrial]!, front: [6, 12] as [number, number], side: 4, rear: 5, width: [26, 130] as [number, number], depth: [24, 100] as [number, number] };

const palazzinaRule = { ...BUILDING_RULES[ZONE.resHigh]!, front: [2.5, 5] as [number, number], side: 2.5, rear: 3, width: [13, 27] as [number, number], depth: [12, 19] as [number, number] };
const hotelRule = { ...BUILDING_RULES[ZONE.resHigh]!, front: [5, 11] as [number, number], side: 4, rear: 12, width: [34, 92] as [number, number], depth: [16, 21] as [number, number] };
/** A small hotel, and a restaurant with its tables in front. */
const pensionRule = { ...hotelRule, front: [3, 6] as [number, number], side: 3, rear: 5, width: [16, 32] as [number, number], depth: [12, 17] as [number, number] };
const restaurantRule = { ...hotelRule, front: [8, 11] as [number, number], side: 2, rear: 3, width: [13, 24] as [number, number], depth: [10, 15] as [number, number] };
/** Share of the first row that is restaurants and flats, and the patches they stand in, m. */
const EATERY_SHARE = 0.3, EATERY_PATCH_M = 55;

/** Clay tiles on most detached houses, sRGB. */
const HOUSE_TILES = [0xa9563c, 0x9c4d36, 0xb4623f, 0x8d4a3a, 0xa85a44, 0x7d4438, 0xb86a48];
/** Height of a storey, m. */
const STOREY: Partial<Record<BuildingKind, number>> = { townhouse: 3.2, tenement: 3.4, apartment: 2.9, rowhouse: 2.9, house: 3, office: 3.8, retail: 4.5, industrial: 8, farm: 3, barn: 5, annex: 3.4, hotel: 3.1, restaurant: 4 };

/** Houses in a row, whose eaves are never quite level with the next. */
const WALL_TO_WALL = new Set<BuildingKind>(["townhouse", "tenement"]);

/** The kinds people live in, the smallest ground a home stands on in a Mediterranean city, m², and how
 * wide a house is that stays at two floors, m. */
const HOMES = new Set<BuildingKind>(["townhouse", "tenement", "apartment", "rowhouse", "house"]), HOME_MIN_M2 = 38, SLIM_M = 4.6;

/** Whether tile roofs suit the outline: only four-sided houses get a pitched one. */
const roofFor = (r: Ring): RoofKind => (r.length === 4 ? "gable" : "flat");

/** The house on a closed block's plot: along the pavement from wall to wall, and round the corner
 * on a corner plot. Convex pieces, the first one along the main street. */
function alongStreets(lot: Parcel, depth: number, corner: boolean): Ring[] {
  const out: Ring[] = [];
  const done: [P2, P2][] = [];
  for (const front of frontEdges(lot)) {
    const [a, u] = front;
    // A second street only counts when it really is one: longer than the house is deep, and at an angle.
    if (done.length && (!corner || done.length > 1 || done.some(([, v]) => Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.5))) continue;
    let ring = frontStrip(lot.outer, front, depth);
    for (const [b, v] of done) if (ring) {
      const n: P2 = [-v[1], v[0]];
      const cut = clipHalfPlane(ring, [b[0] + n[0] * depth, b[1] + n[1] * depth], n);
      ring = cut.length >= 3 ? cut : null;
    }
    if (!ring || ring.length < 4 || ring.length > 7 || Math.abs(ringArea(ring)) < (done.length ? 45 : 28) || !convex(ring)) continue;
    if (width(ring) < 4) continue;
    out.push(ringArea(ring) < 0 ? [...ring].reverse() : ring);
    done.push([a, u]);
  }
  if (!out.length) { const ring = onBend(lot, depth); if (ring) out.push(ring); }
  return out;
}

/** One building round a courtyard: along the front and both sides (or one, `ell`), open at the back. */
function roundCourt(lot: Parcel, depth: number, ell: boolean): Ring | null {
  const r = ringArea(lot.outer) < 0 ? [...lot.outer].reverse() : lot.outer, front = frontEdges(lot)[0];
  if (!front || lot.holes.length || !convex(r)) return null;
  const [, u] = front;
  const [x0, y0, x1, y1] = boundsOf(r);
  let court: Ring = [[x0 - 50, y0 - 50], [x1 + 50, y0 - 50], [x1 + 50, y1 + 50], [x0 - 50, y1 + 50]];
  r.forEach((a, i) => {
    const b = r[(i + 1) % r.length], l = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.5) return;
    const v: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], along = v[0] * u[0] + v[1] * u[1], across = v[0] * u[1] - v[1] * u[0];
    if (along < -0.7 || (ell && across > 0.7)) return;
    court = clipHalfPlane(court, [a[0] - v[1] * depth, a[1] + v[0] * depth], [-v[1], v[0]]);
  });
  if (court.length < 3) return null;
  const inside = r.reduce<Ring>((c, a, i) => {
    const b = r[(i + 1) % r.length];
    return c.length < 3 ? c : clipHalfPlane(c, a, [-(b[1] - a[1]), b[0] - a[0]]);
  }, court);
  if (inside.length < 3 || Math.abs(ringArea(inside)) < 130 || width(inside) < 9) return null;
  const parts = difference([r], [court]);
  if (parts.length !== 1 || parts[0].length !== 1) return null;
  const ring = parts[0][0];
  return ringArea(ring) < 0 ? [...ring].reverse() : ring;
}

/** An L or U of flats on open ground, `w` along the street with wings `back` metres long. */
function wingedSlab(lot: Parcel, w: number, back: number, deep: number, both: boolean): Ring | null {
  for (const [a, u] of frontEdges(lot)) {
    const n: P2 = [-u[1], u[0]], ss = lot.outer.map((p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]);
    const mid = (Math.min(...ss) + Math.max(...ss)) / 2;
    for (const f of [1, 0.86, 0.74]) for (const off of [0, -8, 8]) {
      const W = w * f, B = back * f, s0 = mid + off - W / 2;
      if (B < deep + 12 || W < 2 * deep + 12) continue;
      const p = (s: number, t: number): P2 => [a[0] + u[0] * (s0 + s) + n[0] * (8 + t), a[1] + u[1] * (s0 + s) + n[1] * (8 + t)];
      const ring: Ring = both ? [p(0, 0), p(W, 0), p(W, B), p(W - deep, B), p(W - deep, deep), p(deep, deep), p(deep, B), p(0, B)] : [p(0, 0), p(W, 0), p(W, deep), p(deep, deep), p(deep, B), p(0, B)];
      if (insideWithMargin(ring, lot.outer, 3)) return ringArea(ring) < 0 ? ring.reverse() : ring;
    }
  }
  return null;
}

/** The front of a plot on a street that bends: straight across, as far back as the bend needs. */
function straightFront(lot: Parcel): [P2, P2] | null {
  const first = frontEdges(lot)[0];
  if (!first) return null;
  const [o, w] = first;
  const run = lot.street.filter(([a, b]) => {
    const l = M.hypot(b[0] - a[0], b[1] - a[1]);
    return l < 1.5 || ((b[0] - a[0]) * w[0] + (b[1] - a[1]) * w[1]) / l > 0.75;
  }).flat();
  const along = (p: P2) => (p[0] - o[0]) * w[0] + (p[1] - o[1]) * w[1];
  let from = run[0], to = run[0];
  for (const p of run) { if (along(p) < along(from)) from = p; if (along(p) > along(to)) to = p; }
  const l = M.hypot(to[0] - from[0], to[1] - from[1]);
  if (l < 4) return null;
  const u: P2 = [(to[0] - from[0]) / l, (to[1] - from[1]) / l], n: P2 = [-u[1], u[0]];
  const back = Math.max(...run.map((p) => (p[0] - from[0]) * n[0] + (p[1] - from[1]) * n[1]));
  return back > 4.5 ? null : [[from[0] + n[0] * back, from[1] + n[1] * back], u];
}

function onBend(lot: Parcel, depth: number): Ring | null {
  const front = straightFront(lot);
  if (!front) return null;
  const plot = clipHalfPlane(lot.outer, front[0], [-front[1][1], front[1][0]]);
  const ring = plot.length >= 3 ? frontStrip(plot, front, depth) : null;
  if (!ring || ring.length < 4 || ring.length > 6 || Math.abs(ringArea(ring)) < 28 || !convex(ring) || width(ring) < 4) return null;
  return ringArea(ring) < 0 ? [...ring].reverse() : ring;
}

/** Whether a building in the yard stands partly inside the house in front of it. */
const runsInto = (r: Ring, house: Ring): boolean => {
  const [x, y] = ringCentroid(r);
  return r.some((p) => pointInRing([x + 0.9 * (p[0] - x), y + 0.9 * (p[1] - y)], house));
};

/** What stands in the yard behind the house: a wing back along one side of the plot, and a workshop or
 * stable across its end. `depth` is that of the house. */
function yardBuildings(lot: Parcel, depth: number, wingW: number, side: boolean, fill: number): { wing: Ring | null; shed: Ring | null } {
  const none = { wing: null, shed: null };
  const front = convex(lot.outer) ? frontEdges(lot)[0] : straightFront(lot);
  if (!front) return none;
  const [a, u] = front, n: P2 = [-u[1], u[0]];
  const tOf = (p: P2) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1], sOf = (p: P2) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
  const back = Math.max(...lot.outer.map(tOf)), left = back - depth;
  if (left < 7) return none;
  const at = (s: number, t: number): P2 => [a[0] + u[0] * s + n[0] * t, a[1] + u[1] * s + n[1] * t];
  const yard = clipHalfPlane(lot.outer, at(0, depth), n);
  if (yard.length < 3 || !convex(yard)) return none;
  const tidy = (r: Ring, m2: number): Ring | null => {
    const ring = r.length >= 3 && ringArea(r) < 0 ? [...r].reverse() : r;
    return ring.length >= 4 && ring.length <= 6 && Math.abs(ringArea(ring)) >= m2 && width(ring) >= 3 ? ring : null;
  };
  const end = depth + left * fill;
  const ss = yard.map(sOf), s0 = Math.min(...ss), s1 = Math.max(...ss), narrow = s1 - s0 < 7;
  const strip = clipHalfPlane(yard, at(0, end), [-n[0], -n[1]]);
  const wing = tidy(side ? clipHalfPlane(strip, at(s0 + (narrow ? 0.62 * (s1 - s0) : wingW), 0), [-u[0], -u[1]]) : clipHalfPlane(strip, at(s1 - (narrow ? 0.62 * (s1 - s0) : wingW), 0), u), 18);
  const shed = back - end > 7.5 ? tidy(clipHalfPlane(yard, at(0, back - 4.6), n), 16) : null;
  return { wing, shed };
}

/** Halls in one or two rows across a works plot. */
function hallRows(lot: Parcel, rng: Rng): Ring[] {
  const front = frontEdges(lot)[0];
  if (!front) return [];
  const [a, u] = front, n: P2 = [-u[1], u[0]];
  const ss = lot.outer.map((p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]), ts = lot.outer.map((p) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]);
  const s0 = Math.min(...ss) + 5, wide = Math.max(...ss) - 5 - s0, deep = Math.max(...ts) - 5 - 9;
  if (wide < 30 || deep < 22) return [];
  const rows = deep > 66 ? 2 : 1, d = (deep - (rows - 1) * 15) / rows;
  const columns = Math.max(1, Math.round(wide / rng.range(46, 72))), w = (wide - (columns - 1) * 9) / columns;
  const out: Ring[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
    const cs = s0 + c * (w + 9) + w / 2, ct = 9 + r * (d + 15) + d / 2, part = rng.range(0.82, 1);
    for (let f = 1; f > 0.42; f *= 0.88) {
      const hw = (w * f) / 2, hd = (d * f * part) / 2;
      const at = (s: number, t: number): P2 => [a[0] + u[0] * (cs + s) + n[0] * (ct + t), a[1] + u[1] * (cs + s) + n[1] * (ct + t)];
      const ring: Ring = [at(-hw, -hd), at(hw, -hd), at(hw, hd), at(-hw, hd)];
      if (4 * hw * hd < 260 || !insideWithMargin(ring, lot.outer, 2)) continue;
      out.push(ringArea(ring) < 0 ? ring.reverse() : ring);
      break;
    }
  }
  return out;
}

/** Works plots with less of their land built on than this get more halls wherever they fit. */
const WORKS_MIN_COVER = 0.16;

/** Halls on a plot of odd shape: the largest that fit anywhere on it, clear of those already there. */
function fillWorks(lot: Parcel, there: Ring[]): Ring[] {
  const front = frontEdges(lot)[0], out: Ring[] = [];
  if (!front) return out;
  const [a, u] = front, n: P2 = [-u[1], u[0]];
  const ss = lot.outer.map((p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]), ts = lot.outer.map((p) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]);
  const s0 = Math.min(...ss), s1 = Math.max(...ss), t0 = Math.min(...ts), t1 = Math.max(...ts);
  let built = there.reduce((s, r) => s + Math.abs(ringArea(r)), 0);
  for (const [w, d] of [[72, 44], [44, 66], [50, 32], [30, 44], [32, 22], [20, 28]]) {
    for (let t = t0 + d / 2 + 4; t < t1 - d / 2; t += 9) for (let s = s0 + w / 2 + 4; s < s1 - w / 2; s += 9) {
      if (built > WORKS_MIN_COVER * lot.areaM2 || out.length > 5) return out;
      const box = (g: number): Ring => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as P2[]).map(([i, k]) => {
        const p = s + i * (w / 2 + g), q = t + k * (d / 2 + g);
        return [a[0] + u[0] * p + n[0] * q, a[1] + u[1] * p + n[1] * q];
      });
      const ring = box(0), room = box(8);
      if (!insideWithMargin(ring, lot.outer, 3) || [...there, ...out].some((r) => convexOverlap(room, r)) || lot.holes.some((h) => convexOverlap(room, h))) continue;
      out.push(ringArea(ring) < 0 ? ring.reverse() : ring);
      built += w * d;
    }
  }
  return out;
}

/** Whether the walls of a building keep to its lot. On the long thin lots along a railway, which bend so
 * little that they pass for straight, they may not. */
function staysOn(lot: Ring, r: Ring, off = 1.5): boolean {
  return r.every((a, i) => {
    const b = r[(i + 1) % r.length], n = Math.ceil(M.hypot(b[0] - a[0], b[1] - a[1]) / (off < 1 ? 3 : 8));
    for (let k = 1; k < n; k++) {
      const p: P2 = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      if (!pointInRing(p, lot) && lot.every((c, j) => distToSegment(p, c, lot[(j + 1) % lot.length]) > off)) return false;
    }
    return true;
  });
}

function convex(r: Ring): boolean {
  let sign = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], c = r[(i + 2) % r.length];
    const l = M.hypot(b[0] - a[0], b[1] - a[1]) * M.hypot(c[0] - b[0], c[1] - b[1]) || 1;
    const s = ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) / l;
    if (Math.abs(s) < 0.02) continue;
    if (sign && Math.sign(s) !== sign) return false;
    sign = Math.sign(s);
  }
  return true;
}

/** Narrowest extent of a convex ring over its sides' directions, m. */
function width(r: Ring): number {
  let best = Infinity;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], l = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1) continue;
    best = Math.min(best, Math.max(...r.map((p) => Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / l)));
  }
  return best;
}

export function buildEuroBuildings(
  parcels: Parcel[], t: Terrain, d: DensityField, params: CityParams, rng: Rng, ot: OldTown, taken: ReadonlySet<number>,
): Building[] {
  const euro = params.euro as EuroParams;
  const walls = withinWalls(ot), med = params.med, perPerson = med ? MED_FLAT_M2_PER_PERSON : FLAT_M2_PER_PERSON;
  const out: (Building & { most: number; type: Type })[] = [];
  const limit = Math.min(euro.coreFloors, params.maxFloors);
  const people = params.population, roomy = people / params.areaKm2 < COURT_MAX_PER_KM2;
  // Shares of the old-town houses with up to two, three and four floors; the rest have five. A limit
  // above the usual five lets every house go up with it.
  const core = people < 20_000 ? [0.5, 0.96, 1] : people < TOWERS_MIN_POPULATION ? [0.22, 0.8, 0.97] : [0.12, 0.65, 0.94];
  const extra = Math.max(0, euro.coreFloors - 5);
  const coreFloorsAt = (u: number) => { const i = core.findIndex((c) => u < c); return 2 + (i < 0 ? 3 : i); };
  // Offices of five to eight floors, with a tower or two only in the largest cities.
  const towers = people < TOWERS_MIN_POPULATION ? 0 : people < 80_000 ? 1 : 2;
  const towerFloors = Math.min(params.maxFloors, Math.round(12 + Math.max(0, people - TOWERS_MIN_POPULATION) / 7000));
  const values = parcels.filter((p) => p.zone === ZONE.cbd).map((p) => valueAt(p)).sort((a, b) => a - b);
  function valueAt(p: Parcel): number { const c = ringCentroid(p.outer); return d.landValue[cellIndex(t, c[0], c[1])]; }

  parcels.forEach((lot, pi) => {
    if (lot.zone === ZONE.park || !lot.street.length) return;
    const [x, y] = ringCentroid(lot.outer);
    const type = typeAt(lot.zone, x, y, d, walls, params.population, med);
    const near = nearWalls(ot, x, y) < HEIGHT_ZONE_M;
    const cap = Math.min(params.maxFloors, near ? limit + 2 : Infinity);
    const put = (ring: Ring, kind: BuildingKind, roof: RoofKind, floors: number, most: number) => {
      if (type !== "town" && !staysOn(lot.outer, ring)) return;
      // Along a narrow lane that bends, the front follows the bend.
      if (med && type === "town" && !staysOn(lot.outer, ring, 0.35)) {
        const kept = intersection([ring], [lot.outer]);
        if (kept.length !== 1 || kept[0].length !== 1) return;
        const r = openRing(kept[0][0] as Ring);
        if (r.length < 4 || Math.abs(ringArea(r)) < 28) return;
        ring = ringArea(r) < 0 ? r.reverse() : r;
        if (ring.length > 4 && roof === "gable") roof = "flat";
      }
      // Too small to live in, it is a store or a garage; and a very slim house does not go high.
      if (med && HOMES.has(kind)) {
        if (Math.abs(ringArea(ring)) < HOME_MIN_M2) { kind = "annex"; most = 1; }
        else if (ring.length <= 6 && convex(ring) && width(ring) < SLIM_M) most = Math.min(most, 2);
      }
      const f = Math.max(1, Math.min(floors, most));
      out.push({ outer: ring, kind, roof, floors: f, heightM: 0, residents: 0, parcel: pi, zone: lot.zone, footprintM2: Math.abs(ringArea(ring)), most, type });
    };
    const loose = (rule: typeof villaRule): Ring | null => {
      for (const front of frontEdges(lot)) { const r = placeFacing(lot.outer, front, rule, rng); if (r) return r; }
      return null;
    };
    const f = rng.next(), u = rng.next();
    if (type === "town") {
      const floors = Math.min(limit, coreFloorsAt(f) + extra);
      const depth = med ? rng.range(10, 15) : rng.range(9, 13), wings = alongStreets(lot, depth, lot.areaM2 > 190), side = pi % 2 === 0, w = med ? rng.range(5, 7.5) : rng.range(4, 5.4), fill = rng.range(med ? 0.7 : 0.55, 1), v = rng.next();
      for (const ring of wings) put(ring, "townhouse", roofFor(ring), floors, limit);
      if (wings.length === 1 && v < (med ? 0.96 : 0.86)) {
        const yard = yardBuildings(lot, depth, w, side, fill > 0.88 ? 1 : fill);
        const wing = med && yard.wing && runsInto(yard.wing, wings[0]) ? null : yard.wing, shed = med && yard.shed && runsInto(yard.shed, wings[0]) ? null : yard.shed;
        if (wing) put(wing, "townhouse", roofFor(wing), Math.max(1, floors - 1), Math.max(1, floors - 1));
        if (shed) put(shed, "annex", roofFor(shed), 1, 1);
        // On a broad plot a second wing closes the patio on its other side.
        const across = med && wing && lot.frontageM > 13 + w ? yardBuildings(lot, depth, 0.8 * w, !side, 0.75 * fill).wing : null;
        if (across && convex(across) && convex(wing!) && !convexOverlap(across, wing!) && !(shed && convexOverlap(across, shed))) put(across, "townhouse", roofFor(across), Math.max(1, floors - 1), Math.max(1, floors - 1));
      }
      if (med) {
        const front = straightFront(lot) ?? frontEdges(lot)[0], there: Ring[] = [];
        for (let k = out.length - 1; k >= 0 && out[k].parcel === pi; k--) there.push(out[k].outer);
        // Back houses, a floor lower the farther they stand from the street, and stores.
        if (front) fillYard(lot, front, there, side).forEach((r, k) => {
          const high = Math.max(1, floors - (there.length || k ? 1 + (k % 2) : 0));
          put(r, "townhouse", roofFor(r), high, high);
        });
      }
    } else if (type === "block") {
      const most = Math.min(cap, BLOCK_MAX_FLOORS + (roomy ? 0 : 1));
      // Each house was built on its own: a floor more or less than its neighbours.
      const usual = med ? Math.floor((people < ESTATES_MIN_POPULATION ? 1.7 : 2.3) + 2.2 * med.flats + patchAt(x + 31, y + 17, FLATS_PATCH_M)) : people < TOWERS_MIN_POPULATION || farOut(d, x, y) > 0.38 ? 3 : 4;
      const deep = rng.range(11.5, 14), court = roomy && lot.areaM2 >= COURT_MIN_M2 ? roundCourt(lot, deep, u > 0.75) : null;
      if (court) { put(court, "tenement", "flat", usual + (f < 0.7 ? 0 : 1), most); return; }
      const wings = alongStreets(lot, deep, true);
      for (const ring of wings) put(ring, "tenement", u < 0.12 ? "flat" : roofFor(ring), usual + (f < 0.24 ? -1 : f < 0.78 ? 0 : 1), most);
      if (!wings.length) { const r = loose(villaRule); if (r) put(r, "house", "hip", 2, 3); }
      // Near the old town the yards have filled up too.
      if (wings.length === 1 && u < (near ? 0.6 : med ? 0.8 : 0.2)) {
        const { wing, shed } = yardBuildings(lot, 14, 5.5, pi % 2 === 0, u < 0.3 ? 0.5 : 0.75);
        // (Garages and stores across the back of a yard need no wing in front of them.)
        if (wing && (near || u < 0.2)) put(wing, "tenement", roofFor(wing), Math.max(1, usual - 1), Math.max(1, usual - 1));
        if (shed) put(shed, "annex", "flat", 1, 1);
      }
    } else if (type === "narrow") {
      const wings = alongStreets(lot, rng.range(9.5, 12), lot.areaM2 > 260);
      for (const ring of wings) put(ring, "townhouse", u < 0.06 ? "flat" : roofFor(ring), f < 0.62 ? 2 : 3, Math.min(cap, 4));
      if (!wings.length) { const r = loose(villaRule); if (r) put(r, "house", "hip", 2, 3); }
    } else if (type === "estate") {
      // Slabs one behind the other, all the same way round, with lawns between them.
      const tall = people < TOWERS_MIN_POPULATION ? 6 : 10, high = f >= 0.94;
      const floors = f < 0.4 ? 3 : f < 0.8 ? 4 : high ? tall : 5, gap = high ? 42 : 30;
      const winged = !high && roomy && u < 0.6 ? wingedSlab(lot, 46 + 40 * (u / 0.6), 34 + 14 * f, 13, u < 0.3) : null;
      if (winged) { put(winged, "apartment", "flat", floors, Math.min(cap, 8)); return; }
      const front = frontEdges(lot).find((e) => placeFacing(lot.outer, e, { ...estateRule, front: [8, 8] }, rng));
      for (let row = 0; front && row < 4; row++) {
        const ring = placeFacing(lot.outer, front, { ...estateRule, front: [8 + row * gap, 8 + row * gap] }, rng);
        if (!ring) break;
        put(ring, "apartment", "flat", floors, Math.min(cap, Math.max(floors, roomy ? 8 : 14)));
      }
    } else if (type === "palazzina") {
      const ring = loose(palazzinaRule);
      const floors = Math.round(2.1 + 2.6 * med!.flats - (people < ESTATES_MIN_POPULATION ? 0.6 : 0)) + (f < 0.28 ? -1 : f < 0.74 ? 0 : 1);
      if (ring) put(ring, "apartment", "flat", Math.max(2, floors), Math.min(cap, BLOCK_MAX_FLOORS + 1));
      else { const r = loose(villaRule); if (r) put(r, "house", "hip", 2, 3); }
    } else if (type === "hotel") {
      // Slabs, resorts with wings round their garden, and small hotels where there is less room.
      const usual = people < ESTATES_MIN_POPULATION ? 2.6 : 3.8, winged = lot.areaM2 > 2_200 && u < 0.5 ? wingedSlab(lot, 54 + 60 * u, 34 + 20 * f, 16, u < 0.3) : null;
      if (winged) { put(winged, "hotel", "flat", Math.round(usual + 2.5 * f), Math.min(cap, 10)); return; }
      const ring = loose(hotelRule);
      if (ring) { put(ring, "hotel", "flat", Math.round(usual + 5 * f * u + f), Math.min(cap, 10)); return; }
      const small = loose(pensionRule) ?? loose(palazzinaRule);
      if (small) put(small, "hotel", "flat", Math.min(Math.abs(ringArea(small)) < 230 ? 3 : 6, Math.round(usual - 0.6 + 1.6 * f)), Math.min(cap, 6));
    } else if (type === "eatery") {
      const ring = u < 0.62 ? loose(restaurantRule) : null;
      if (ring && Math.abs(ringArea(ring)) >= 70) { put(ring, "restaurant", roofFor(ring), f < 0.8 ? 1 : 2, 2); return; }
      const flats = loose(palazzinaRule);
      if (flats) put(flats, "apartment", "flat", Math.round(2.4 + 2.6 * med!.flats + 1.4 * f), Math.min(cap, BLOCK_MAX_FLOORS + 1));
    } else if (type === "terrace") {
      const rows = alongStreets(lot, 9.5, false);
      for (const ring of rows) put(ring, "rowhouse", roofFor(ring), f < 0.75 ? 2 : 3, 3);
      if (!rows.length) { const r = loose(villaRule); if (r) put(r, "house", "gable", 2, 2); }
    } else if (type === "villa") {
      const ring = loose(villaRule);
      if (ring) put(ring, "house", f < 0.5 ? "hip" : "gable", u < 0.65 ? 2 : 1, 2);
    } else if (type === "tower") {
      const ring = loose(towerRule);
      if (ring) {
        const rank = values.length ? upTo(values, valueAt(lot)) / values.length : 0;
        const place = values.length - upTo(values, valueAt(lot));
        const floors = place < towers ? towerFloors - 2 * place : Math.round(4.6 + 3 * rank + rng.range(-0.6, 0.6));
        put(ring, "office", "flat", floors, Math.min(cap, Math.max(8, floors)));
      }
    } else if (type === "works") {
      // One large hall, with a second wherever it leaves room, or rows of halls with yards between.
      const rows = u < 0.62 ? hallRows(lot, rng) : [];
      const halls = rows.length > 1 ? rows : [], first = halls.length ? null : loose(worksRule);
      if (first) {
        halls.push(first);
        const second = placeBehind(lot, first, worksRule, rng);
        if (second) halls.push(second);
      }
      for (const r of [...halls, ...fillWorks(lot, halls)]) put(r, "industrial", "flat", 1, 2);
    } else {
      const rule = BUILDING_RULES[lot.zone];
      if (rule?.kind === "farm" && lot.frontageM < 40) { // a villa in the country
        const ring = loose({ ...villaRule, front: [7, 13], width: [10, 15] });
        if (ring) put(ring, "house", "hip", f < 0.6 ? 1 : 2, 2);
        return;
      }
      if (rule?.kind === "farm") {
        farmBuildings(lot.street[0], rng).forEach((r, i) => put(r, i ? "barn" : "farm", "gable", i ? 1 : 2, i ? 1 : 2));
        return;
      }
      const ring = rule ? loose(rule) : null;
      if (rule && ring) put(ring, rule.kind, "flat", rule.kind === "retail" && f > 0.85 ? 2 : 1, 2);
    }
  });

  // Everyone gets a home: the houses of the blocks go up, or down from the edge of the city inwards, a
  // floor at a time until the city has the room it needs. No home takes more than it can hold.
  const usual = (b: (typeof out)[number]) => (taken.has(b.parcel) || !RESIDENTIAL_SHARE[b.zone] ? 0
    : HOUSEHOLD[b.kind] ?? (b.kind === "townhouse" || b.kind === "tenement" || b.kind === "apartment" || b.kind === "office" ? (b.footprintM2 * b.floors * (RESIDENTIAL_SHARE[b.zone] ?? 0)) / perPerson : 0));
  const flats = out.map((b, k) => ({ b, order: farOut(d, b.outer[0][0], b.outer[0][1]) + 0.5 * ((k * 0.618034) % 1) }))
    .filter(({ b }) => (b.kind === "tenement" || b.kind === "apartment" || (b.kind === "townhouse" && b.type === "narrow")) && !taken.has(b.parcel)).sort((a, b) => a.order - b.order);
  let housed = out.reduce((s, b) => s + usual(b), 0);
  const step = (b: (typeof out)[number], by: number) => { const was = usual(b); b.floors += by; housed += usual(b) - was; };
  for (let k = 0; k < 11 && housed < people; k++) for (const { b } of flats) if (housed < people && b.floors < b.most) step(b, 1);
  // (In a Mediterranean city flats that nobody needs all year are let to visitors.)
  for (let k = 0; k < (med ? 1 : 2); k++) for (let i = flats.length - 1; i >= 0 && housed > 1.05 * people; i--) if (flats[i].b.floors > (med ? 4 : k ? 2 : 3)) step(flats[i].b, -1);
  const cap = out.map((b) => (taken.has(b.parcel) ? 0 : homeCapacity(b, b.floors)));
  const cellM2 = t.cellM * t.cellM;
  const demand = out.map((b, k) => {
    if (!cap[k]) return 0;
    const [x, y] = ringCentroid(b.outer);
    // A little fuller where the density field says so.
    return usual(b) * (0.8 + 0.2 * Math.min(2, Math.sqrt(d.people[cellIndex(t, x, y)] / cellM2 / 0.006)));
  });
  const residents = shareOut(people, demand, cap);
  return out.map(({ most: _m, type: _t, ...b }, k) => ({
    ...b, ...((b.kind === "house" || b.kind === "farm") && k % 5 ? { roofHex: HOUSE_TILES[k % HOUSE_TILES.length] } : {}), residents: residents[k], heightM: b.floors * (STOREY[b.kind] ?? 3) + (b.roof === "flat" ? 1 : 0) + (b.kind === "tenement" ? 0.8 : 0) + (WALL_TO_WALL.has(b.kind) ? 1.6 * ((k * 0.754878) % 1) - 0.6 : 0),
  }));
}

/** Distance outside the ring road (0 inside), m; measured to the outline's corners and sides. */
export function nearWalls(ot: OldTown, x: number, y: number): number {
  if (insideOldTown(ot, x, y)) return 0;
  let best = Infinity;
  for (let i = 0; i < ot.outline.length; i++) {
    const a = ot.outline[i], b = ot.outline[(i + 1) % ot.outline.length];
    const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1;
    const s = Math.min(1, Math.max(0, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / l2));
    best = Math.min(best, M.hypot(a[0] + s * (b[0] - a[0]) - x, a[1] + s * (b[1] - a[1]) - y));
  }
  return best;
}

function upTo(sorted: number[], v: number): number {
  let n = 0;
  while (n < sorted.length && sorted[n] <= v) n++;
  return n;
}
