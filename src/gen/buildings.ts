/** Buildings: one footprint per lot, set back from the lot lines by zone rules, with a floor count
 * that houses the population the density field puts there.
 *
 * Footprints are aligned to the lot's main street side. Each zone has its own building type,
 * setbacks and size (see BUILDING_RULES). Residents are shared out over the residential lots in
 * proportion to the density field, so all of the population is housed; apartment floors follow
 * from residents × floor area per person. Downtown is rows of one- to four-storey shops with a few
 * offices and hotels on the best lots (us/downtown.ts), none taller than a town of that size builds
 * (naturalMaxFloors) or the Max building height slider allows. Extra city centres get a low core of
 * their own. */

import { naturalMaxFloors, type CityParams } from "../params";
import type { DensityField } from "./density";
import type { Parcel } from "./parcels";
import type { Rng } from "./rng";
import type { Terrain } from "./terrain";
import { ZONE } from "./zoning";
import { homeCapacity, RESIDENTIAL_SHARE, shareOut } from "./homes";
import { cellIndex } from "./roads/field";
import { nearerThan, obb, ringArea, ringCentroid, type P2, type Ring } from "./geom";
import { DUPLEX, houseShape } from "./us/homes";
import { brick, furnish, rowBuilding, setBack, useOf, withWings } from "./us/downtown";
import { M } from "./dmath";

export type BuildingKind =
  | "house" | "apartment" | "office" | "mixed" | "retail" | "industrial" | "farm"
  // Old towns: terraced town houses and the church on the market square.
  | "townhouse" | "church"
  // European cities (euro/buildings.ts): houses of closed blocks, terraces, the town hall,
  // workshops and stables in the yards; the castle and the public buildings (euro/landmarks.ts).
  | "tenement" | "rowhouse" | "townhall" | "barn" | "annex" | "castle" | "civic"
  // Mediterranean cities: hotels and restaurants by the sea; old town walls and Roman ruins (med/).
  | "hotel" | "restaurant" | "wall" | "ruin" | "tomb" | "greenhouse"
  // Landmarks (special/landmarks.ts).
  | "mall" | "garage" | "stadium" | "arena" | "theatre"
  // University campus (special/campus.ts): academic halls, library and tower; residence halls.
  | "college" | "dorm"
  // Schools (special/schools.ts).
  | "school"
  // Public services (special/services.ts): hospital, fire station, water tower.
  | "hospital" | "fire" | "watertower"
  // Cemetery chapel (special/cemetery.ts); golf clubhouse and cart barn (special/golf.ts).
  | "chapel" | "clubhouse"
  // Power plant halls, boilers, tanks and cooling towers; chimneys (plants and factories).
  | "plant" | "chimney"
  // Transport structures (special/structures.ts), not on private lots.
  | "station" | "terminal" | "hangar";
/** "terrace": flat, with a parapet and the head of the stairs that lead up to it; "dome": a half sphere. */
export type RoofKind = "flat" | "gable" | "hip" | "sawtooth" | "terrace" | "dome";

export interface Building {
  outer: Ring;
  kind: BuildingKind;
  roof: RoofKind;
  floors: number;
  heightM: number;
  /** Residents housed here. */
  residents: number;
  parcel: number;
  zone: number;
  footprintM2: number;
  /** Roof rise over half-span, when not the kind's usual pitch (a church spire). */
  pitch?: number;
  /** Height the walls start at, m (a part standing on another, as the top of a cooling tower). */
  baseM?: number;
  /** Size of the top outline relative to the base, about its centroid (tapering stacks). */
  topScale?: number;
  /** Roof colour, when not the usual (sRGB hex). */
  roofHex?: number;
  /** What it is used for, where its kind does not say (a supermarket, a bank). */
  use?: string;
  /** Texture of the walls, where not the kind's usual one (render/textures.ts). */
  facade?: string;
  /** Colour of the walls, where not one of the kind's usual ones, sRGB. */
  wallHex?: number;
  /** What it is called, where it has a name of its own (hotels and restaurants by the sea). */
  name?: string;
  /** Rectangles with roofs of their own that make up the outline, where it is not one rectangle. */
  wings?: Ring[];
  /** Mediterranean cities: a restaurant or cafe on the ground floor. */
  venue?: { kind: "restaurant" | "cafe"; name?: string };
}

export interface Rule {
  kind: BuildingKind;
  front: [number, number];
  side: number;
  rear: number;
  /** Footprint width along the street (min, max), m. Infinity = fill the lot. */
  width: [number, number];
  /** Footprint depth (min, max), m. */
  depth: [number, number];
  floors: [number, number];
  floorM: number;
  /** Narrower than this nothing is built, m. */
  minWidthM?: number;
  /** Room for the biggest sheds. */
  big?: true;
}

/** US building types by zone. Setbacks follow typical zoning codes; floor heights are 3 m for
 * homes, 3.5 to 4.5 m for offices and shops, 8 m for single-storey industrial sheds, so a
 * 10-floor building stands 30 to 40 m. */
export const BUILDING_RULES: Partial<Record<number, Rule>> = {
  [ZONE.cbd]: { kind: "office", front: [0.3, 0.6], side: 0.3, rear: 3, width: [8, Infinity], depth: [30, 60], floors: [2, 60], floorM: 3.8 },
  [ZONE.mixed]: { kind: "mixed", front: [0.3, 1], side: 0.3, rear: 6, width: [8, Infinity], depth: [16, 40], floors: [2, 6], floorM: 3.5 },
  [ZONE.resHigh]: { kind: "apartment", front: [5, 8], side: 3, rear: 6, width: [25, 70], depth: [16, 28], floors: [2, 12], floorM: 3 },
  [ZONE.resLow]: { kind: "house", front: [4, 7], side: 1.2, rear: 6, width: [9, 14], depth: [11, 17], floors: [1, 3], floorM: 3 },
  [ZONE.suburban]: { kind: "house", front: [7, 10], side: 2.5, rear: 8, width: [12, 19], depth: [11, 16], floors: [1, 2], floorM: 3 },
  [ZONE.commercial]: { kind: "retail", front: [15, 30], side: 3, rear: 5, width: [25, 90], depth: [20, 50], floors: [1, 2], floorM: 4.5 },
  [ZONE.industrial]: { kind: "industrial", front: [10, 15], side: 5, rear: 8, width: [30, 120], depth: [25, 90], floors: [1, 1], floorM: 8 },
  [ZONE.rural]: { kind: "farm", front: [20, 40], side: 10, rear: 10, width: [10, 14], depth: [9, 12], floors: [1, 2], floorM: 3 },
};
/** The same without houses too narrow to live in. */
const AMERICAN_RULES: typeof BUILDING_RULES = {
  ...BUILDING_RULES,
  [ZONE.resLow]: { ...BUILDING_RULES[ZONE.resLow]!, width: [9.4, 14.9], depth: [11.4, 16.7], minWidthM: 6 },
  [ZONE.suburban]: { ...BUILDING_RULES[ZONE.suburban]!, width: [13, 19], depth: [11.6, 16.6], minWidthM: 7 },
  [ZONE.commercial]: { ...BUILDING_RULES[ZONE.commercial]!, width: [28, 110], depth: [26, 64] },
  [ZONE.industrial]: { ...BUILDING_RULES[ZONE.industrial]!, big: true },
};
/** Old-town houses: built to the street and to both side lot lines (party walls), so the
 * houses join into continuous terraces, 3 to 5 storeys of 3.2 m, with a yard behind. */
export const TOWNHOUSE_RULE: Rule = { kind: "townhouse", front: [0, 0.3], side: 0, rear: 3, width: [4, Infinity], depth: [9, 15], floors: [3, 5], floorM: 3.2 };

/** Houses with a larger footprint than this are built as single-storey ranch houses, m². */
export const TWO_STOREY_MAX_M2 = 170;

/** Gross floor area per resident in apartments and mixed-use buildings, m² (US apartments
 * average about 90 m² for two people). */
export const APARTMENT_M2_PER_PERSON = 45;

/** People in a house. */
const HOUSEHOLD = 2.5;

/** Radius of the built-up core of an extra centre, m. */
const SUB_CORE_M = 260;

/** What the usual flats of a town this side of crowded come to, floors. */
const USUAL_FLOORS = 4;

/** `oldTown` marks lots inside an old town's walls (built as terraced town houses); `taken` lots
 * a landmark holds, whose buildings are cleared later and house nobody. */
export function buildBuildings(
  parcels: Parcel[], t: Terrain, d: DensityField, params: CityParams, rng: Rng,
  oldTown: (x: number, y: number) => boolean = () => false,
  taken: ReadonlySet<number> = new Set(),
): Building[] {
  const out: Building[] = [];
  const crowded = params.population / params.areaKm2 > CROWDED_PER_KM2;
  const isOld = parcels.map((p) => (p.zone === ZONE.mixed || p.zone === ZONE.cbd) && oldTown(...ringCentroid(p.outer)));
  const ruleOf = (pi: number) => (isOld[pi] ? TOWNHOUSE_RULE : AMERICAN_RULES[parcels[pi].zone]);
  /** The most floors a building's outline allows. */
  const steady: number[] = [];
  const add = (pi: number, rule: Rule, ring: Ring, kind = rule.kind, roof: RoofKind = "flat") => {
    const shape = kind === "house" ? houseShape(ring, rng) : null, duplex = kind === "house" && rng.next() < DUPLEX;
    out.push({ outer: shape?.outer ?? ring, kind, roof, floors: rule.floors[0], heightM: 0, residents: 0, parcel: pi, zone: parcels[pi].zone, footprintM2: Math.abs(ringArea(shape?.outer ?? ring)), ...(shape ? { wings: shape.wings } : {}), ...(duplex ? { use: "Duplex" } : {}) });
    steady.push(rule.kind === "townhouse" ? rule.floors[1] : steadyFloors(ring));
  };
  for (let pi = 0; pi < parcels.length; pi++) {
    const lot = parcels[pi];
    const rule = ruleOf(pi);
    if (!rule) continue;
    if (!isOld[pi] && (lot.zone === ZONE.cbd || lot.zone === ZONE.mixed)) {
      const c = ringCentroid(lot.outer), r = Math.min(...d.centres.map((q, k) => M.hypot(q.x - c[0], q.y - c[1]) + (k ? 150 : 0)));
      const bySub = d.centres.slice(1).some((q) => M.hypot(q.x - c[0], q.y - c[1]) < SUB_CORE_M);
      const use = bySub ? "row" : useOf(lot, lot.zone === ZONE.cbd, r, crowded, params.population, rng);
      if (use === "park" && !taken.has(pi)) continue;
      const house = use === "house" ? place(lot, AMERICAN_RULES[ZONE.resLow]!, rng) : null;
      if (house) { add(pi, AMERICAN_RULES[ZONE.resLow]!, house, "house", rng.next() < 0.7 ? "gable" : "hip"); continue; }
      const ring = (use === "row" ? rowBuilding(lot, rng) : null) ?? place(lot, rule, rng);
      if (ring) add(pi, rule, ring);
      continue;
    }
    const ring = place(lot, rule, rng);
    if (!ring) continue;
    const footprintM2 = Math.abs(ringArea(ring));
    add(pi, rule, ring, rule.kind, rule.kind === "townhouse" ? "gable" : rule.kind === "house" || rule.kind === "farm" ? (rng.next() < 0.7 ? "gable" : "hip") : "flat");
    // A big industrial lot the first building leaves mostly bare gets a second one behind it
    // (a warehouse behind the plant, as industrial parks fill in over time).
    if (rule.kind === "industrial" && lot.areaM2 >= SECOND_SHED_LOT_M2 && footprintM2 < 0.28 * lot.areaM2) {
      const back = placeBehind(lot, ring, rule, rng);
      if (back) add(pi, rule, back);
    }
  }
  // Bigger buildings have wings, courts and stepped fronts.
  out.forEach((b) => {
    const share = WINGS[b.kind];
    if (!share || (b.kind === "office" && b.outer.length !== 4)) return;
    b.outer = withWings(b.outer, rng, share);
    b.footprintM2 = Math.abs(ringArea(b.outer));
  });

  const natural = naturalMaxFloors(params.population, params.maxFloors);
  const downtown = out.map((b, k) => ({ b, value: lvAt(t, d, parcels[b.parcel]), most: steady[k] })).filter(({ b }) => b.zone === ZONE.cbd && !isOld[b.parcel] && !taken.has(b.parcel));
  furnish(downtown, params.population, natural, params.maxFloors, rng);

  // Residents: density at each residential lot × lot area, scaled so everyone is housed.
  const cellM2 = t.cellM * t.cellM;
  const demand = out.map((b) => {
    const share = RESIDENTIAL_SHARE[b.zone] ?? 0;
    if (!share || taken.has(b.parcel) || b.kind === "hotel" || (b.zone === ZONE.cbd && (b.kind === "office" || b.kind === "retail"))) return 0;
    // Two and a half people to a house; the flats take the rest.
    if (b.kind === "house") return (b.use ? 2 : 1) * HOUSEHOLD * share;
    const c = ringCentroid(parcels[b.parcel].outer);
    return (share * d.people[cellIndex(t, c[0], c[1])] * parcels[b.parcel].areaM2) / cellM2;
  });
  // Flats have three or four floors, unless that leaves people without a home.
  let slack = 1;
  const roomFor = (most: number) => out.map((b, k) => {
    const rule = ruleOf(b.parcel)!;
    const floors = b.kind === "house" || b.kind === "farm" ? 2 : b.kind === "townhouse" ? 4 : b.zone === ZONE.cbd ? b.floors : Math.min(most, rule.floors[1]);
    return demand[k] ? homeCapacity(b, Math.min(floors, steady[k] * slack, Math.max(rule.floors[0], params.maxFloors))) : 0;
  });
  let most = USUAL_FLOORS, capacity = roomFor(most);
  while (most < 12 && capacity.reduce((s, v) => s + v, 0) < 1.1 * params.population) capacity = roomFor(++most);
  // Where even that is too little, as in Hong Kong, narrow buildings go up as well.
  while (slack < 4 && capacity.reduce((s, v) => s + v, 0) < params.population) { slack += 0.1; capacity = roomFor(most); }
  // Houses first, a household each, and the flats by how sought after their streets are. In a town
  // without room for the rest, families are bigger.
  const residents = new Array<number>(out.length).fill(0);
  const houses = out.map((b, k) => (b.kind === "house" ? demand[k] : 0)), flats = out.map((b, k) => (b.kind === "house" ? 0 : demand[k]));
  const roomInFlats = 0.9 * flats.reduce((s, v, k) => s + (v ? capacity[k] : 0), 0);
  const inHouses = Math.max(Math.min(params.population, houses.reduce((s, v) => s + v, 0)), params.population - roomInFlats);
  shareOut(inHouses, houses, capacity).forEach((v, k) => { residents[k] += v; });
  shareOut(params.population - inHouses, flats, capacity).forEach((v, k) => { residents[k] += v; });

  // Extra centres: mixed-use blocks up to a third as tall as downtown, tapering off with distance.
  const subs = d.centres.slice(1), subMax = Math.max(4, Math.min(8, Math.round(natural / 2)));
  const coreFloors = (lot: Parcel): number => {
    if (!subs.length) return 0;
    const c = ringCentroid(lot.outer);
    const r = Math.min(...subs.map((s) => M.hypot(s.x - c[0], s.y - c[1])));
    return r < SUB_CORE_M ? 4 + (subMax - 4) * (1 - r / SUB_CORE_M) : 0;
  };

  const towers: Building[] = [];
  out.forEach((b, k) => {
    const rule = ruleOf(b.parcel)!;
    b.residents = residents[k];
    let maxF = Math.min(b.kind === "apartment" || b.kind === "mixed" ? Math.max(most, 2) : rule.floors[1], params.maxFloors);
    let floors = rule.floors[0];
    if (b.zone === ZONE.cbd && b.kind !== "townhouse" && !taken.has(b.parcel)) {
      floors = maxF = Math.min(params.maxFloors, b.floors);
    } else if (b.kind === "house" || b.kind === "farm") {
      // Big footprints are single-storey ranch houses; two storeys go on the smaller ones.
      const two = rng.next() < (b.zone === ZONE.resLow ? 0.55 : 0.4);
      floors = two && (b.kind === "farm" || b.footprintM2 < TWO_STOREY_MAX_M2) ? 2 : 1;
    } else if (b.kind === "apartment" || b.kind === "mixed") {
      const homeFloors = (b.residents * APARTMENT_M2_PER_PERSON) / b.footprintM2;
      floors = Math.round(homeFloors / (RESIDENTIAL_SHARE[b.zone] ?? 1) + rng.range(-0.4, 0.4));
      const core = coreFloors(parcels[b.parcel]) * (b.kind === "mixed" ? 1 : 0.75);
      if (core) {
        floors = Math.max(floors, Math.round(core * rng.range(0.75, 1.1)));
        maxF = Math.min(params.maxFloors, Math.max(maxF, subMax));
      }
      if (b.kind === "mixed") Object.assign(b, { facade: "facade-mixed", wallHex: brick(rng) });
    } else if (b.kind === "townhouse") {
      // Old houses are as tall as they were built, whatever the density says today.
      floors = rng.int(3, 5);
    } else if (b.kind === "retail") {
      floors = rng.next() < 0.15 ? 2 : 1;
    }
    // No needles: a building is at most a little over one and a half times as tall as its narrow side is wide.
    if (b.kind !== "townhouse") maxF = Math.min(maxF, Math.floor(steady[k] * slack));
    b.floors = Math.max(b.zone === ZONE.cbd || b.kind === "house" ? 1 : rule.floors[0], Math.min(maxF, floors));
    b.heightM = b.floors * (b.kind === "house" ? 3 : rule.floorM) + (b.roof === "flat" ? 1 : 0); // parapet
    const tower = setBack(b, rule.floorM);
    if (tower) towers.push(tower);
  });
  return [...out, ...towers];
}

/** More people on a km² of map than this and no lot downtown is spared for cars. */
export const CROWDED_PER_KM2 = 6_000;
/** Share of the bigger buildings that are not plain rectangles, by kind. */
const WINGS: Partial<Record<BuildingKind, number>> = { apartment: 0.7, retail: 0.45, industrial: 0.4, office: 0.35, mixed: 0.25 };

/** Metres of width a building needs for each floor. */
const WIDTH_PER_FLOOR_M = 2.3;
/** The most floors a building of this outline can have without looking like a needle. */
function steadyFloors(r: Ring): number {
  let wide = obb(r).short;
  if (r.length === 4) for (let k = 0; k < 4; k++) wide = Math.min(wide, M.hypot(r[(k + 1) % 4][0] - r[k][0], r[(k + 1) % 4][1] - r[k][1]));
  return Math.max(3, Math.floor(wide / WIDTH_PER_FLOOR_M));
}

function lvAt(t: Terrain, d: DensityField, p: Parcel): number {
  const c = ringCentroid(p.outer);
  return d.landValue[cellIndex(t, c[0], c[1])];
}

/** Largest single industrial building, metres (a big distribution warehouse). */
const INDUSTRIAL_MAX_W_M = 180, INDUSTRIAL_MAX_D_M = 130;
/** The same on the great lots of American distribution centers, by the lot's width and depth. */
const BIG_SHED_W_M = 260, BIG_SHED_D_M = 150;

/** Footprint rectangle aligned to the lot's main street side, inside the setbacks. Shrinks
 * towards the middle of the buildable area until it fits irregular lots; null if it never does. */
function place(lot: Parcel, rule: Rule, rng: Rng): Ring | null {
  // Town houses fill their plot's whole street front, wall to wall with the neighbours, so the
  // houses read as one terrace; the plot's back is the yard.
  if (rule.kind === "townhouse") {
    const depth = rng.range(rule.depth[0], rule.depth[1]);
    for (const front of frontEdges(lot)) {
      const ring = frontStrip(lot.outer, front, depth);
      if (ring && ring.length === 4 && Math.abs(ringArea(ring)) >= 30) return ring;
    }
  }
  // Try the street sides longest first: a corner lot faces whichever street leaves room.
  let best: Ring | null = null;
  for (const front of frontEdges(lot).slice(0, rule.big ? 5 : undefined)) {
    const ring = placeFacing(lot.outer, front, rule, rng);
    if (ring && !rule.big) return ring;
    // (A plant on a great lot of odd shape faces whichever street gives it the most room.)
    if (ring && (!best || Math.abs(ringArea(ring)) > Math.abs(ringArea(best)))) best = ring;
  }
  return best;
}

/** Industrial lots this big may hold a second building, m². */
const SECOND_SHED_LOT_M2 = 5_000;

/** A second building on the lot, behind the first (from the same street side), with a 15 m
 * truck court between them; null if there is no room. */
export function placeBehind(lot: Parcel, first: Ring, rule: Rule, rng: Rng): Ring | null {
  for (const front of frontEdges(lot)) {
    const [a, u] = front;
    const n: P2 = [-u[1], u[0]];
    const reach = Math.max(...first.map((p) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]));
    const ring = placeFacing(lot.outer, front, rule, rng, reach + 15);
    if (ring && !convexOverlap(ring, first)) return ring;
  }
  return null;
}

/** True if two convex rings overlap (separating axis test). */
export function convexOverlap(p: Ring, q: Ring): boolean {
  for (const r of [p, q]) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const ax: P2 = [-(b[1] - a[1]), b[0] - a[0]];
    const proj = (s: Ring) => s.map((v) => v[0] * ax[0] + v[1] * ax[1]);
    const pp = proj(p), qq = proj(q);
    if (Math.max(...pp) <= Math.min(...qq) + 1e-6 || Math.max(...qq) <= Math.min(...pp) + 1e-6) return false;
  }
  return true;
}

export function placeFacing(r: Ring, front: [P2, P2], rule: Rule, rng: Rng, minFront = 0): Ring | null {
  const [a, u] = front;
  const n: P2 = [-u[1], u[0]]; // inward for counter-clockwise rings
  let s0 = Infinity, s1 = -Infinity, depth = 0;
  for (const p of r) {
    const s = (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
    s0 = Math.min(s0, s);
    s1 = Math.max(s1, s);
    depth = Math.max(depth, (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]);
  }
  const frontSetback = Math.max(minFront, rng.range(rule.front[0], rule.front[1]));
  const availW = s1 - s0 - 2 * rule.side;
  const availD = depth - frontSetback - rule.rear;
  // Narrow lots still get a (narrower) building: 45% of the typical minimum width.
  if (availW < rule.width[0] * 0.45 || availD < rule.depth[0] * 0.6) return null;
  // House sizes are right-skewed, as in real towns: most are near the typical size, a few are
  // large homes or duplexes (up to twice as wide and deep, as far as the lot allows).
  const k = rule.kind === "house" ? rng.next() : 0;
  const big = 1 + k * k * k; // not k ** 3: pow differs between JS engines
  let w = Math.min(availW, Number.isFinite(rule.width[1]) ? rng.range(rule.width[0], rule.width[1]) * big : availW);
  let dd = Math.min(availD, rng.range(rule.depth[0], rule.depth[1]) * big);
  // Industrial buildings are sized to their lot, as warehouses and plants are: most of the width,
  // with a truck court and yard left in front and behind (about 35-45% of the lot built over).
  if (rule.kind === "industrial") {
    w = Math.min(availW, rule.big ? BIG_SHED_W_M : INDUSTRIAL_MAX_W_M, Math.max(rule.width[0], availW * (0.6 + 0.3 * (w - rule.width[0]) / (rule.width[1] - rule.width[0]))));
    dd = Math.min(availD, rule.big ? BIG_SHED_D_M : INDUSTRIAL_MAX_D_M, Math.max(rule.depth[0], availD * (0.5 + 0.3 * (dd - rule.depth[0]) / Math.max(1, Math.min(availD, rule.depth[1]) - rule.depth[0]))));
  }
  const sc = (s0 + s1) / 2 + (availW - w) * rng.range(-0.2, 0.2) * 0.5;
  const snug = rule.kind === "house" && rule.minWidthM ? 0.93 : 0.85;
  for (let k = 0, f = 1; k < 12 && Math.min(w, dd) * f >= (rule.minWidthM ?? 0); k++, f *= snug) {
    const hw = (w * f) / 2, d0 = frontSetback, d1 = frontSetback + dd * f;
    const corner = (s: number, tt: number): P2 => [a[0] + u[0] * s + n[0] * tt, a[1] + u[1] * s + n[1] * tt];
    // On an American lot that narrows or leans over, to one side of the middle or further back too.
    const spare = rule.kind === "house" && rule.minWidthM ? Math.max(0, (s1 - s0) / 2 - hw) : 0, deeper = Math.max(0, availD - dd * f);
    for (const back of spare ? [0, 0.35 * deeper] : [0]) for (const by of spare ? [0, 0.3, -0.3, 0.6, -0.6, 0.85, -0.85] : [0]) {
      const m = by ? (s0 + s1) / 2 + by * spare : sc;
      const rect: Ring = [corner(m - hw, d0 + back), corner(m + hw, d0 + back), corner(m + hw, d1 + back), corner(m - hw, d1 + back)];
      if (insideWithMargin(rect, r, Math.min(rule.side, spare ? 0.9 : 0.3))) return ringArea(rect) < 0 ? rect.reverse() : rect;
    }
  }
  return null;
}

/** The part of a lot within `depth` of its street side, with near-straight corners removed. */
export function frontStrip(r: Ring, front: [P2, P2], depth: number): Ring | null {
  const [a, u] = front;
  const n: P2 = [-u[1], u[0]];
  const t = (p: P2) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1] - depth;
  const out: P2[] = [];
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    const tp = t(p), tq = t(q);
    if (tp <= 0) out.push(p);
    if ((tp < 0 && tq > 0) || (tp > 0 && tq < 0)) {
      const s = tp / (tp - tq);
      out.push([p[0] + s * (q[0] - p[0]), p[1] + s * (q[1] - p[1])]);
    }
  }
  // Drop corners that barely turn (curved lane fronts are cut into many short pieces).
  let ring = out;
  for (let changed = true; changed && ring.length > 3; ) {
    changed = false;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[(i + ring.length - 1) % ring.length], c = ring[i], q = ring[(i + 1) % ring.length];
      const a1 = M.atan2(c[1] - p[1], c[0] - p[0]), a2 = M.atan2(q[1] - c[1], q[0] - c[0]);
      let d = Math.abs(a2 - a1) % (2 * Math.PI);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d < (10 * Math.PI) / 180 || M.hypot(c[0] - p[0], c[1] - p[1]) < 0.5) {
        ring = ring.filter((_, k) => k !== i);
        changed = true;
        break;
      }
    }
  }
  if (ring.length < 3) return null;
  return ringArea(ring) < 0 ? ring.reverse() : ring;
}

/** The lot's street sides, longest first, as start point and unit direction. */
export function frontEdges(lot: Parcel): [P2, P2][] {
  return lot.street
    .map(([a, b]) => ({ a, b, len: M.hypot(b[0] - a[0], b[1] - a[1]) }))
    .filter((e) => e.len > 1)
    .sort((x, y) => y.len - x.len)
    .map(({ a, b, len }) => [a, [(b[0] - a[0]) / len, (b[1] - a[1]) / len]] as [P2, P2]);
}

/** True when every corner of `inner` is inside `outer` at least `margin` from its edges and no
 * edges cross. */
export function insideWithMargin(inner: Ring, outer: Ring, margin: number): boolean {
  for (const p of inner) if (!pointInRing(p, outer)) return false;
  for (const p of inner) if (nearerThan(p, outer, margin)) return false;
  for (let i = 0; i < inner.length; i++) {
    const a = inner[i], b = inner[(i + 1) % inner.length];
    for (let j = 0; j < outer.length; j++) if (segmentsCross(a, b, outer[j], outer[(j + 1) % outer.length])) return false;
  }
  return true;
}

export function pointInRing(p: P2, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function segmentsCross(a: P2, b: P2, c: P2, d: P2): boolean {
  const o = (p: P2, q: P2, r: P2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
