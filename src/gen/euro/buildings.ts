/** Lots and buildings of a European city.
 *
 *  - Inside the old walls: narrow plots with terraced town houses, none above the height limit.
 *  - Round it: closed blocks. Every house stands wall to wall with the next along the pavement, with
 *    the yard behind, four to six storeys, shops on the ground floor where the district is mixed.
 *  - Farther out: housing estates of long slabs on open ground, terraced houses with small gardens,
 *    and villas at the edge.
 *  - High-rises only in the business district. */

import { naturalMaxFloors, type CityParams, type EuroParams } from "../../params";
import { BUILDING_RULES, frontEdges, frontStrip, placeBehind, placeFacing, type Building, type BuildingKind, type RoofKind } from "../buildings";
import type { DensityField } from "../density";
import { clipHalfPlane, ringArea, ringCentroid, type P2, type Ring } from "../geom";
import { homeCapacity, RESIDENTIAL_SHARE, shareOut } from "../homes";
import { insideOldTown, type OldTown } from "../oldtown";
import { farmBuildings } from "./farms";
import { OLD_TOWN_LOT, PARCEL_RULES, type Parcel, type ParcelRule } from "../parcels";
import type { Rng } from "../rng";
import { cellIndex } from "../roads/field";
import type { Terrain } from "../terrain";
import { ZONE } from "../zoning";
import { M } from "../dmath";
import { farOut, withinWalls } from "./site";

/** Blocks of flats farther out than this stand on open ground, not in closed blocks (0 = centre,
 * 1 = edge of the city). */
const ESTATES_FROM = 0.6;
/** Within this distance of the walls the height limit is the old town's plus two floors, m. */
export const HEIGHT_ZONE_M = 400;
/** Floors a housing estate or a closed block farther out may have. */
const ESTATE_FLOORS: [number, number] = [4, 11], BLOCK_MAX_FLOORS = 7;

const LOT = {
  block: { frontageM: 20, maxDepthM: 42, minAreaM2: 220, maxAreaM2: 950 },
  estate: { frontageM: 58, maxDepthM: 75, minAreaM2: 1_500, maxAreaM2: 6_500 },
  terrace: { frontageM: 7.5, maxDepthM: 32, minAreaM2: 120, maxAreaM2: 340 },
  villa: { frontageM: 18, maxDepthM: 40, minAreaM2: 350, maxAreaM2: 950 },
  works: { frontageM: 48, maxDepthM: 105, minAreaM2: 1_600, maxAreaM2: 8_500 },
  tower: { frontageM: 38, maxDepthM: 60, minAreaM2: 700, maxAreaM2: 3_200 },
} satisfies Record<string, ParcelRule>;

type Type = "town" | "block" | "estate" | "terrace" | "villa" | "tower" | "works" | "other";

function typeAt(zone: number, x: number, y: number, d: DensityField, walls: OldTown): Type {
  switch (zone) {
    case ZONE.mixed: return insideOldTown(walls, x, y) ? "town" : "block";
    case ZONE.resHigh: return farOut(d, x, y) < ESTATES_FROM ? "block" : "estate";
    case ZONE.resLow: return "terrace";
    case ZONE.suburban: return "villa";
    case ZONE.cbd: return "tower";
    case ZONE.industrial: return "works";
    default: return "other";
  }
}

export function euroLotRule(d: DensityField, ot: OldTown): (zone: number, x: number, y: number) => ParcelRule | undefined {
  const walls = withinWalls(ot);
  return (zone, x, y) => {
    const type = typeAt(zone, x, y, d, walls);
    return type === "town" ? OLD_TOWN_LOT : type === "other" ? PARCEL_RULES[zone] : LOT[type];
  };
}

const villaRule = { ...BUILDING_RULES[ZONE.suburban]!, front: [4, 7] as [number, number], side: 2.5, rear: 6, width: [9, 13] as [number, number], depth: [9, 13] as [number, number] };
const estateRule = { ...BUILDING_RULES[ZONE.resHigh]!, front: [6, 14] as [number, number], side: 4, rear: 8, width: [36, 75] as [number, number], depth: [11, 14] as [number, number] };
const towerRule = { ...BUILDING_RULES[ZONE.cbd]!, front: [2, 6] as [number, number], side: 3, width: [22, 42] as [number, number], depth: [20, 34] as [number, number] };

const worksRule = { ...BUILDING_RULES[ZONE.industrial]!, front: [6, 12] as [number, number], side: 4, rear: 5, width: [20, 120] as [number, number], depth: [18, 90] as [number, number] };

/** Clay tiles on most detached houses, sRGB. */
const HOUSE_TILES = [0xa9563c, 0x9c4d36, 0xb4623f, 0x8d4a3a, 0xa85a44, 0x7d4438, 0xb86a48];
/** Height of a storey, m. */
const STOREY: Partial<Record<BuildingKind, number>> = { townhouse: 3.2, tenement: 3.4, apartment: 2.9, rowhouse: 2.9, house: 3, office: 3.8, retail: 4.5, industrial: 8, farm: 3, barn: 5 };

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
  return out;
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
  const walls = withinWalls(ot);
  const out: (Building & { most: number; type: Type; want: number })[] = [];
  const limit = Math.min(euro.coreFloors, params.maxFloors);
  // Two to four floors in a small town, three to five in a city. A limit above the usual five lets
  // every house go up with it.
  const low = params.population < 15_000 ? 2 : 3, extra = Math.max(0, euro.coreFloors - 5);
  const towers = Math.max(6, Math.round(Math.min(params.maxFloors, 0.75 * naturalMaxFloors(params.population))));
  const values = parcels.filter((p) => p.zone === ZONE.cbd).map((p) => valueAt(p)).sort((a, b) => a - b);
  function valueAt(p: Parcel): number { const c = ringCentroid(p.outer); return d.landValue[cellIndex(t, c[0], c[1])]; }

  parcels.forEach((lot, pi) => {
    if (lot.zone === ZONE.park || !lot.street.length) return;
    const [x, y] = ringCentroid(lot.outer);
    const type = typeAt(lot.zone, x, y, d, walls);
    const near = nearWalls(ot, x, y) < HEIGHT_ZONE_M;
    const cap = Math.min(params.maxFloors, near ? limit + 2 : Infinity);
    const put = (ring: Ring, kind: BuildingKind, roof: RoofKind, floors: number, most: number) => {
      const f = Math.max(1, Math.min(floors, most));
      out.push({ outer: ring, kind, roof, floors: f, heightM: 0, residents: 0, parcel: pi, zone: lot.zone, footprintM2: Math.abs(ringArea(ring)), most, type, want: f });
    };
    const loose = (rule: typeof villaRule): Ring | null => {
      for (const front of frontEdges(lot)) { const r = placeFacing(lot.outer, front, rule, rng); if (r) return r; }
      return null;
    };
    const f = rng.next(), u = rng.next();
    if (type === "town") {
      const floors = Math.min(limit, low + Math.floor(f * 3) + extra);
      for (const ring of alongStreets(lot, rng.range(9, 13), lot.areaM2 > 190)) put(ring, "townhouse", roofFor(ring), floors, limit);
    } else if (type === "block") {
      const most = Math.min(cap, BLOCK_MAX_FLOORS);
      const small = params.population < 20_000 ? 1 : 0;
      const wings = alongStreets(lot, rng.range(11.5, 14), true);
      for (const ring of wings) put(ring, "tenement", u < 0.12 ? "flat" : roofFor(ring), 4 - small + Math.floor(f * 2.4), most);
      if (!wings.length) { const r = loose(villaRule); if (r) put(r, "house", "hip", 2, 3); }
    } else if (type === "estate") {
      // Slabs one behind the other, all the same way round, with lawns between them.
      const floors = f < 0.6 ? 4 : f < 0.88 ? 5 : ESTATE_FLOORS[1], gap = f < 0.88 ? 30 : 42;
      const front = frontEdges(lot).find((e) => placeFacing(lot.outer, e, { ...estateRule, front: [8, 8] }, rng));
      for (let row = 0; front && row < 4; row++) {
        const ring = placeFacing(lot.outer, front, { ...estateRule, front: [8 + row * gap, 8 + row * gap] }, rng);
        if (!ring) break;
        put(ring, "apartment", "flat", floors, Math.min(cap, ESTATE_FLOORS[1]));
      }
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
        const floors = Math.round(5 + 3 * rank + Math.max(0, towers - 8) * M.pow(rank, 5) * rng.range(0.55, 1));
        put(ring, "office", "flat", floors, Math.min(cap, towers));
      }
    } else if (type === "works") {
      // Halls side by side with yards between them: a second one wherever the first leaves room.
      const first = loose(worksRule);
      if (!first) return;
      put(first, "industrial", "flat", 1, 2);
      const second = placeBehind(lot, first, worksRule, rng);
      if (second) put(second, "industrial", "flat", 1, 2);
    } else {
      const rule = BUILDING_RULES[lot.zone];
      if (rule?.kind === "farm") {
        farmBuildings(lot.street[0], rng).forEach((r, i) => put(r, i ? "barn" : "farm", "gable", i ? 1 : 2, i ? 1 : 2));
        return;
      }
      const ring = rule ? loose(rule) : null;
      if (rule && ring) put(ring, rule.kind, "flat", rule.kind === "retail" && f > 0.85 ? 2 : 1, 2);
    }
  });

  // Everyone gets a home. Where the city is fuller than its usual houses hold, they are built a
  // floor or more higher, up to each street's limit.
  const homes = (floors: (b: (typeof out)[number]) => number) => out.map((b) => (taken.has(b.parcel) ? 0 : homeCapacity(b, floors(b))));
  const total = (c: number[]) => c.reduce((s, v) => s + v, 0);
  let cap = homes((b) => b.floors);
  for (let k = 0; k < 6 && total(cap) < 1.15 * params.population; k++) {
    for (const b of out) if (b.kind !== "office" && b.kind !== "townhouse" && b.kind !== "house" && b.floors < b.most) b.floors++;
    cap = homes((b) => b.floors);
  }
  const cellM2 = t.cellM * t.cellM;
  const demand = out.map((b, k) => {
    if (!cap[k]) return 0;
    const [x, y] = ringCentroid(b.outer);
    // As the density field says, evened out by how much house there is.
    return cap[k] * (0.4 + Math.sqrt(d.people[cellIndex(t, x, y)] / cellM2 / 0.006)) * (RESIDENTIAL_SHARE[b.zone] ? 1 : 0);
  });
  const people = shareOut(params.population, demand, cap);
  return out.map(({ most: _m, type: _t, want: _w, ...b }, k) => ({
    ...b, ...((b.kind === "house" || b.kind === "farm") && k % 5 ? { roofHex: HOUSE_TILES[k % HOUSE_TILES.length] } : {}), residents: people[k], heightM: b.floors * (STOREY[b.kind] ?? 3) + (b.roof === "flat" ? 1 : 0) + (b.kind === "tenement" ? 0.8 : 0),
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
