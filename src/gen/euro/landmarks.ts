/** Landmarks only European cities have, or have in a form of their own:
 *
 *  - a shopping centre of three or four floors by the station or the ring road, cars on its roof;
 *  - supermarkets among the homes, each with its car park, on a main road;
 *  - retail parks: large shops round shared car parks on the main roads in;
 *  - petrol stations on the way out of town;
 *  - public buildings in and round the old town: a museum, courts, colleges, a covered market;
 *  - a castle over the old town, in about a third of the cities.
 */

import type { Block } from "../blocks";
import type { Parcel } from "../parcels";
import type { CityParams } from "../../params";
import type { Rng } from "../rng";
import type { OldTown } from "../oldtown";
import { allows } from "../../params";
import { insideWithMargin } from "../buildings";
import { distToRing, ringArea, ringCentroid, type P2, type Ring } from "../geom";
import { ZONE } from "../zoning";
import { layOutFort, publicBuilding } from "../med/heritage";
import { M } from "../dmath";
import { fits, frame, MALL_MIN_POPULATION, type Plan, type SiteApi } from "../special/landmarks";
import { catchments } from "../special/schools";
import type { Rail } from "../special/rail";
import type { Tree } from "../special/parks";
import { ccw, lot, pack, rect, type Item, type Slot } from "../special/sitepack";

export interface EuroSites {
  ot: OldTown;
  /** Middle of the station forecourt. */
  station: P2 | null;
  onArterial: (p: P2) => boolean;
  heightAt: (p: P2) => number;
  /** 0 at the main centre, 1 at the edge of the city. */
  far: (p: P2) => number;
  peopleAt: (p: P2) => number;
}

const HOMES = new Set<number>([ZONE.resLow, ZONE.resHigh, ZONE.suburban, ZONE.mixed]);
const SHOP_LAND = new Set<number>([ZONE.commercial, ZONE.suburban, ZONE.resLow, ZONE.resHigh, ZONE.mixed]);
const MALL_LAND = new Set<number>([ZONE.commercial, ZONE.cbd, ZONE.resLow, ZONE.resHigh, ZONE.mixed]);
const EDGE_LAND = new Set<number>([ZONE.commercial, ZONE.industrial]);

/** People to a supermarket and to a petrol station. */
const PEOPLE_PER_SUPERMARKET = 6_500, PEOPLE_PER_PETROL_STATION = 12_000;
/** Smallest town with either. */
const SHOPS_MIN_POPULATION = 2_500;
/** The large shops of a city stand at least this far apart, m. */
const SUPERMARKETS_APART_M = 450, PETROL_APART_M = 900;
/** A shopping centre stands at most this far from the station or the ring road, m. */
const MALL_REACH_M = 650;
/** People to a public building in the middle of town, the least ground one covers, and how far apart
 * they stand. */
const PEOPLE_PER_PUBLIC_BUILDING = 2_600, PUBLIC_MIN_M2 = 1_010, PUBLIC_APART_M = 125;
/** Smallest town that may have a castle, and how many of them do. */
const CASTLE_MIN_POPULATION = 5_000, CASTLE_CHANCE = 0.35;
/** Mediterranean cities: more castles, every other one a fortress, and fewer but more varied public buildings. */
const MED_CASTLE_CHANCE = 0.62, MED_FORT_CHANCE = 0.32, MED_PEOPLE_PER_PUBLIC_BUILDING = 5_000;

const away = (p: P2, q: P2) => M.hypot(p[0] - q[0], p[1] - q[1]);

/** The castle first: it is the oldest. Then the shopping centre, which needs the best block. */
export function siteCastleAndMall(api: SiteApi, params: CityParams, s: EuroSites, rng: Rng): void {
  const chance = rng.next();
  if (params.population >= CASTLE_MIN_POPULATION && chance < (params.med ? MED_CASTLE_CHANCE : CASTLE_CHANCE)) siteCastle(api, params, s, params.med !== undefined && chance < MED_FORT_CHANCE);
  if (params.population >= MALL_MIN_POPULATION && allows(params, "mall")) siteMall(api, params, s);
}

/** Public buildings, once the hospital, schools and theatre have theirs. */
function sitePublicBuildings(api: SiteApi, params: CityParams, s: EuroSites): void {
  const { ot } = s, most = Math.min(30, Math.round(params.population / (params.med ? MED_PEOPLE_PER_PUBLIC_BUILDING : PEOPLE_PER_PUBLIC_BUILDING)));
  if (params.population < CASTLE_MIN_POPULATION) return;
  const floors = Math.min(3, params.euro!.coreFloors, params.maxFloors), placed: P2[] = [];
  const cands = api.blocksFor(1_700, 7_000, new Set([ZONE.mixed, ZONE.cbd, ZONE.resHigh]), 0.7, true)
    .map((b) => { const c = ringCentroid(b.outer); return { b, c, d: away(c, ot.centre) }; })
    .filter((q) => q.d > 95 && q.d < ot.radiusM + 450)
    // Small blocks first: one such building fills them. The middle of town has its share.
    .map((q) => ({ ...q, score: q.b.areaM2 / 2_500 + q.d / (ot.radiusM + 450) + ((q.b.id * 0.618034) % 1) }))
    .sort((a, b) => a.score - b.score || a.b.id - b.b.id);
  for (const { b, c } of cands) {
    if (placed.length >= most) return;
    if (placed.some((q) => away(q, c) < PUBLIC_APART_M)) continue;
    const spot = largestIn(b, 74, 34, PUBLIC_MIN_M2, 4);
    if (!spot) continue;
    const own = params.med ? publicBuilding(spot.L, spot.w, spot.d, floors, (b.id * 0.754878 + params.seed * 0.000137) % 1) : null;
    api.claim(b, {
      kind: "civic", zone: api.zoneOf(b), dir: spot.u, parking: [], label: ringCentroid(spot.ring), ground: [{ ring: ccw(b.outer), kind: "plaza" }, ...(own?.yard ? [{ ring: own.yard, kind: "lawn" as const }] : [])],
      parts: own?.parts ?? [{ ring: spot.ring, heightM: 4.4 * floors + 1, floors, kind: "civic", roof: "hip" }],
    });
    placed.push(c);
  }
}

/** The rest, once schools and the hospital have theirs. */
export function siteShops(api: SiteApi, parcels: Parcel[], params: CityParams, s: EuroSites): void {
  sitePublicBuildings(api, params, s);
  if (params.population < SHOPS_MIN_POPULATION) return;
  siteRetailParks(api, params, s);
  sitePetrolStations(api, parcels, params, s);
  siteSupermarkets(api, parcels, params, s);
}

/* ---------------- Castle ---------------- */

function siteCastle(api: SiteApi, params: CityParams, s: EuroSites, fort: boolean): void {
  const { ot } = s, floors = Math.min(3, params.euro!.coreFloors, params.maxFloors);
  const cands = api.blocksFor(2_600, 11_000, new Set([...HOMES, ZONE.cbd, ZONE.park]), 0.6, true)
    .map((b) => { const c = ringCentroid(b.outer); return { b, c, d: away(c, ot.centre) }; })
    // Over the town, not on the market.
    .filter((q) => q.d > 110 && q.d < 1.15 * ot.radiusM)
    .map((q) => ({ ...q, score: s.heightAt(q.c) - 0.01 * q.d }))
    .sort((a, b) => b.score - a.score || a.b.id - b.b.id);
  for (const { b } of cands.slice(0, 25)) {
    const plan = fort ? layOutFort(b, api.zoneOf(b)) : layOutCastle(b, floors, api.zoneOf(b));
    if (plan) { api.claim(b, plan); return; }
  }
}

/** Four ranges round a courtyard, a keep in one corner and a round tower in another. */
function layOutCastle(b: Block, floors: number, zone: number): Plan | null {
  for (const which of [0, 1, 2]) {
    const f = frame(b, which);
    if (!f) continue;
    for (const [w, d] of [[66, 54], [56, 46], [48, 40], [40, 34]]) for (const t of [12, 7, 4]) for (const shift of [0.5, 0.3, 0.7]) {
      const s0 = f.s0 + shift * (f.s1 - f.s0 - w), hall = 10.5;
      const L = (a: number, c: number): P2 => f.at(s0 + a, t + c);
      if (!fits(b, rect(L, -3, w + 3, -3, d + 3), 1)) continue;
      const range = (ring: Ring) => ({ ring, heightM: 4 * floors, floors, kind: "castle" as const, roof: "gable" as const });
      const tower: Ring = [];
      for (let k = 0; k < 16; k++) tower.push(L(w - 1 + 5 * M.cos((k / 8) * Math.PI), d - 1 + 5 * M.sin((k / 8) * Math.PI)));
      return {
        kind: "castle", zone, dir: f.u, parking: [], label: L(w / 2, d / 2),
        ground: [{ ring: ccw(b.outer), kind: "lawn" }, { ring: rect(L, hall - 0.5, w - hall + 0.5, hall - 0.5, d - hall + 0.5), kind: "yard" }],
        parts: [
          range(rect(L, hall, w - hall, 0, hall)), range(rect(L, hall, w - hall, d - hall, d)),
          range(rect(L, 0, hall, 0, d)), range(rect(L, w - hall, w, 0, d)),
          { ring: rect(L, -2.5, 9, -2.5, 9), heightM: 4 * floors + 13, floors, kind: "castle", roof: "hip" },
          { ring: ccw(tower), heightM: 4 * floors + 6, floors, kind: "castle" },
        ],
      };
    }
  }
  return null;
}

/* ---------------- Shopping centre ---------------- */

function siteMall(api: SiteApi, params: CityParams, s: EuroSites): void {
  const floors = Math.min(params.population >= 60_000 ? 4 : 3, params.maxFloors);
  const cands = api.blocksFor(5_500, 22_000, MALL_LAND, 0.7).map((b) => {
    const c = ringCentroid(b.outer);
    return { b, d: Math.min(s.station ? away(c, s.station) : Infinity, distToRing(c, s.ot.outline) + 80) + b.areaM2 / 60 };
  }).filter((q) => q.d < MALL_REACH_M + 200).sort((p, q) => p.d - q.d || p.b.id - q.b.id);
  // Three thousand square metres to a floor at the least; the first pass asks for more.
  for (const least of [5_500, 3_600, 2_600]) for (const { b } of cands) {
    const plan = layOutMall(b, floors, least, api.zoneOf(b));
    if (plan) { api.claim(b, plan); return; }
  }
}

interface Spot { ring: Ring; m2: number; L: (a: number, c: number) => P2; w: number; d: number; u: P2 }

/** The largest building of up to `most` by `deep` metres that fits a block, `margin` clear of its edge. */
function largestIn(b: Block, most: number, deep: number, leastM2: number, margin: number): Spot | null {
  let best: Spot | null = null;
  for (const which of [0, 1, 2]) {
    const f = frame(b, which);
    if (!f) continue;
    for (let w = Math.min(most, f.s1 - f.s0 - 2 * margin); w >= 24; w -= 6) for (let d = Math.min(deep, f.depth - 2 * margin); d >= 18; d -= 4) {
      if (w * d < leastM2 || (best && w * d <= best.m2)) break;
      for (const [a, c] of [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.5, 0.3]]) {
        const s0 = f.s0 + margin + a * (f.s1 - f.s0 - 2 * margin - w), t0 = margin + c * (f.depth - 2 * margin - d);
        const L = (p: number, q: number): P2 => f.at(s0 + p, t0 + q), ring = rect(L, 0, w, 0, d);
        if (!fits(b, ring, margin)) continue;
        best = { ring, m2: w * d, L, w, d, u: f.u };
        break;
      }
    }
  }
  return best;
}

/** One large building that fills most of its block, with the car park on its roof. */
function layOutMall(b: Block, floors: number, leastM2: number, zone: number): Plan | null {
  const best = largestIn(b, 130, 100, leastM2, 5);
  if (!best) return null;
  const { L, w, d } = best, top = 5 * floors;
  return {
    kind: "mall", zone, dir: best.u, parking: [], label: ringCentroid(best.ring), ground: [{ ring: ccw(b.outer), kind: "plaza" }],
    parts: [
      { ring: best.ring, heightM: top, floors, kind: "mall" },
      { ring: rect(L, 0.12 * w, 0.88 * w, 0.14 * d, 0.86 * d), heightM: top + 1.4, floors, kind: "garage", extra: { baseM: top } },
      { ring: rect(L, 0.42 * w, 0.58 * w, 1, 0.2 * d), heightM: top + 4.5, floors, kind: "mall", extra: { baseM: top } },
    ],
  };
}

/* ---------------- Supermarkets and retail parks ---------------- */

/** A large shop: one storey under a flat roof. */
const shop = (w: number, d: number, heightM = 6.5): Item => ({
  w, d, make: (L) => ({ parts: [{ ring: rect(L, 0, w, 0, d), heightM, floors: 1, kind: "retail" }] }),
});

const SUPERMARKET: Slot[] = [{ required: true, options: [shop(62, 34), shop(54, 30), shop(44, 28), shop(38, 27)], turn: true }];

const RETAIL_PARK: Slot[] = [
  { required: true, options: [shop(110, 66, 9), shop(84, 54, 9), shop(64, 42, 8)], turn: true },
  // Room for cars between the shops; what is left over is car park as well.
  { required: true, options: [lot(90, 50), lot(66, 34), lot(50, 34)], turn: true, near: true },
  { required: false, options: [shop(60, 40, 7.5), shop(44, 30, 7)], turn: true },
  { required: false, options: [lot(66, 34), lot(50, 34)], turn: true, near: true },
  { required: false, options: [shop(60, 40, 7.5), shop(44, 30, 7)], turn: true },
  { required: false, options: [shop(44, 30, 7)], turn: true },
];

function layOut(b: Block, slots: Slot[], kind: Plan["kind"], zone: number): Plan | null {
  for (const which of [0, 1, 2]) {
    const f = frame(b, which), plan = f && pack(b, f, slots, kind, zone);
    // Cars park on whatever the shops leave free.
    if (plan) return { ...plan, ground: [], parking: [b.outer] };
  }
  return null;
}

function siteSupermarkets(api: SiteApi, parcels: Parcel[], params: CityParams, s: EuroSites): void {
  const homes = parcels.filter((p) => HOMES.has(p.zone) && p.areaM2 > 0).map((p) => ({ p, c: ringCentroid(p.outer) }));
  const count = Math.max(1, Math.round(params.population / PEOPLE_PER_SUPERMARKET));
  const placed: P2[] = [];
  for (const c of catchments(homes.map((h) => h.c), homes.map((h) => h.p.areaM2 * Math.max(0, s.peopleAt(h.c))), count)) {
    const cands = api.blocksFor(3_400, 13_000, SHOP_LAND, 0.7)
      .map((b) => ({ b, d: away(ringCentroid(b.outer), c) + b.areaM2 / 20 + (b.outer.some(s.onArterial) ? 0 : 500) }))
      .filter((q) => q.d < 1500).sort((p, q) => p.d - q.d || p.b.id - q.b.id);
    for (const { b } of cands.slice(0, 25)) {
      if (placed.some((q) => away(q, ringCentroid(b.outer)) < SUPERMARKETS_APART_M)) continue;
      const plan = layOut(b, SUPERMARKET, "supermarket", ZONE.commercial);
      if (!plan) continue;
      api.claim(b, plan);
      placed.push(plan.label);
      break;
    }
  }
}

function siteRetailParks(api: SiteApi, params: CityParams, s: EuroSites): void {
  const most = params.population < 12_000 ? 0 : Math.min(6, 1 + Math.round(params.population / 20_000));
  const cands = [...api.blocksFor(8_500, 90_000, EDGE_LAND, 0.6)]
    .map((b) => { const c = ringCentroid(b.outer); return { b, score: (api.zoneOf(b) === ZONE.commercial ? 0 : 2) + (b.outer.some(s.onArterial) ? 0 : 1) - 0.5 * s.far(c) }; })
    .filter((q) => q.score < 2).sort((p, q) => p.score - q.score || p.b.id - q.b.id);
  let n = 0;
  for (const { b } of cands) {
    if (n >= most) return;
    const plan = layOut(b, RETAIL_PARK, "retailpark", ZONE.commercial);
    if (plan) { api.claim(b, plan); n++; }
  }
}

/* ---------------- Petrol stations ---------------- */

/** On plots along the main roads near the edge of the city. */
function sitePetrolStations(api: SiteApi, parcels: Parcel[], params: CityParams, s: EuroSites): void {
  const count = Math.max(1, Math.round(params.population / PEOPLE_PER_PETROL_STATION));
  const cands = parcels.map((p, i) => ({ p, i })).filter(({ p }) => p.areaM2 >= 650 && p.areaM2 < 9_000 && p.zone !== ZONE.park && p.zone !== ZONE.transport && p.street.length > 0)
    .map(({ p, i }) => { const c = ringCentroid(p.outer), f = s.far(c); return { p, i, c, score: Math.abs(f - 0.85) + (EDGE_LAND.has(p.zone) ? 0 : 0.12) }; })
    .filter((q) => q.score < 0.4).sort((a, b) => a.score - b.score || a.i - b.i);
  const placed: P2[] = [];
  for (const { p, i, c } of cands) {
    if (placed.length >= count) return;
    if (!api.lotFree(i) || placed.some((q) => away(q, c) < PETROL_APART_M)) continue;
    const plan = layOutPetrolStation(p, s.onArterial);
    if (plan) { api.claimLot(i, plan); placed.push(c); }
  }
}

/** Pumps under a canopy by the road, and a small shop behind them. */
function layOutPetrolStation(p: Parcel, onArterial: (q: P2) => boolean): Plan | null {
  for (const [a, b] of p.street) {
    const l = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 24 || !onArterial([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) continue;
    const u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], turn = ringArea(p.outer) > 0 ? 1 : -1, n: P2 = [-u[1] * turn, u[0] * turn];
    for (const [cw, cd, sw, sd] of [[24, 11, 18, 10], [17, 9, 13, 8]]) for (let s0 = 3; s0 + cw <= l - 3; s0 += 4) {
      const L = (s: number, t: number): P2 => [a[0] + u[0] * (s0 + s) + n[0] * t, a[1] + u[1] * (s0 + s) + n[1] * t];
      const canopy = rect(L, 0, cw, 5, 5 + cd), kiosk = rect(L, (cw - sw) / 2, (cw + sw) / 2, 5 + cd + 5, 5 + cd + 5 + sd);
      if (![canopy, kiosk].every((r) => insideWithMargin(r, p.outer, 1.5))) continue;
      return {
        kind: "petrol", zone: p.zone, dir: u, parking: [], ground: [{ ring: ccw(p.outer), kind: "apron" }], label: ringCentroid(canopy),
        parts: [
          { ring: canopy, heightM: 5.6, floors: 1, kind: "retail", extra: { baseM: 4.7 } },
          { ring: kiosk, heightM: 4, floors: 1, kind: "retail" },
        ],
      };
    }
  }
  return null;
}

/* ---------------- The station square ---------------- */

/** A row of trees along the street side of the square, open in front of the hall. */
export function stationTrees(st: Rail["station"]): Tree[] {
  if (!st) return [];
  const c = ringCentroid(st.building), u = st.dir, l = away(c, st.centre), n: P2 = [(c[0] - st.centre[0]) / l, (c[1] - st.centre[1]) / l];
  const out: Tree[] = [];
  for (let s = 18; s <= 104; s += 9) for (const side of [-1, 1]) for (const t of s > 50 ? [16, 33] : [33]) {
    out.push({ x: st.centre[0] + u[0] * s * side + n[0] * t, y: st.centre[1] + u[1] * s * side + n[1] * t, r: 2.8 + 0.5 * ((s % 4) / 4), h: 8 + (s % 3), kind: "deciduous" });
  }
  return out;
}
