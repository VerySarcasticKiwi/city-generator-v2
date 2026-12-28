/**
 * Public services: a regional hospital, fire stations and water towers.
 *
 * - Hospital (towns of 20,000 or more): a medical center on a block of its own beside an
 *   arterial, 0.8 to 3.5 km from downtown: a 3-storey podium (diagnostic and treatment), a bed
 *   tower on it (5 to 9 storeys with the town's size; US towns run about 2.5 beds per 1,000
 *   people), an emergency wing with an ambulance canopy, a medical office building, a parking
 *   garage and surface lots, and a helipad by the emergency wing.
 * - Fire stations: enough that every built lot is within about 2.2 km in a straight line of one
 *   (about 2.5 km by road, near the ISO 1.5-mile standard for an engine company), and at least one
 *   per 15,000 people. Stations are added at the farthest uncovered lot, starting downtown, and
 *   each takes a lot on or near an arterial: an apparatus bay of two or three doors with the
 *   crew quarters beside it, behind a concrete apron.
 * - Water towers (towns of 5,000 or more, one more per 40,000 people): on the highest homes'
 *   lots, at least 1.5 km apart: a column carrying a bulb-shaped tank about 40 m up.
 */

import { allows, type CityParams } from "../../params";
import type { Block } from "../blocks";
import type { Parcel } from "../parcels";
import type { Rng } from "../rng";
import { ringCentroid, type P2, type Ring } from "../geom";
import { insideWithMargin, pointInRing } from "../buildings";
import { ZONE } from "../zoning";
import { M } from "../dmath";
import { frame, type Plan, type SiteApi } from "./landmarks";
import { ccw, lot, pack, rect, type Item, type Slot } from "./sitepack";

export const HOSPITAL_MIN_POPULATION = 20_000;
export const WATER_TOWER_MIN_POPULATION = 5_000;
/** Straight-line reach of a fire station, m (about 2.5 km by road). */
export const FIRE_REACH_M = 2_200;
export const PEOPLE_PER_FIRE_STATION = 15_000;
const WATER_TOWER_SPACING_M = 1_500;

const HOSPITAL_ZONES = new Set<number>([ZONE.commercial, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban]);
/** Street front a two-bay station needs: bays, quarters and 2 m either side, m. Narrower
 * lots are not tried, so a suburb of narrow lots does not crowd out the wider ones nearby. */
const FIRE_MIN_FRONT_M = 2 * 5.2 + 1.5 + 13 + 4;
/** Lots a fire station may replace, and the built-up lots it must reach. */
const FIRE_ZONES = new Set<number>([ZONE.cbd, ZONE.commercial, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.industrial]);
const BUILT_ZONES = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.commercial, ZONE.industrial]);
const TOWER_ZONES = new Set<number>([ZONE.resLow, ZONE.suburban, ZONE.resHigh]);

export interface ServiceContext {
  /** Whether a point is on (within a few metres of the right-of-way of) an arterial. */
  onArterial: (p: P2) => boolean;
  /** Ground height, m. */
  heightAt: (p: P2) => number;
  centre: P2;
  bounds: { widthM: number; heightM: number };
}

/* ---------------- Hospital ---------------- */

/** Storeys of the bed tower for a town of this size. */
export function bedTowerFloors(population: number): number {
  return Math.min(9, Math.max(5, Math.round(4 + population / 20_000)));
}

/** Podium of `podium` storeys (14 m at 3) with a bed tower of `floors` storeys on it. */
function medicalCentre(podium: number, floors: number): Item {
  const W = 110, D = 70;
  return {
    w: W, d: D,
    make: (L) => {
      const ph = podium * 4.6;
      const parts: Plan["parts"] = [{ ring: rect(L, 0, 100, 0, 60), heightM: ph, floors: podium, kind: "hospital" }];
      // The bed tower stands on the podium (double-loaded nursing floors, 22 m deep).
      if (floors > 0) parts.push({ ring: rect(L, 20, 85, 19, 41), heightM: ph + floors * 4.2, floors: podium + floors, kind: "hospital", extra: { baseM: ph } });
      return {
        parts: [
          ...parts,
          // Emergency wing with the ambulance canopy on its end.
          { ring: rect(L, 100, 110, 10, 50), heightM: 6, floors: 1, kind: "hospital" },
          { ring: rect(L, 100, 110, 52, 70), heightM: 5, floors: 1, kind: "hospital" },
        ],
        ground: [{ ring: rect(L, 102, 110, 52, 70), kind: "apron" }],
      };
    },
  };
}

function officeBuilding(floors: number): Item {
  return { w: 45, d: 30, make: (L) => ({ parts: [{ ring: rect(L, 0, 45, 0, 30), heightM: floors * 4, floors, kind: "office" }] }) };
}

function garage(decks: number): Item {
  return { w: 64, d: 38, make: (L) => ({ parts: [{ ring: rect(L, 0, 64, 0, 38), heightM: decks * 3.1, floors: decks, kind: "garage" }] }) };
}

/** A 20 m helipad (touchdown circle and H) on a 30 m square of lawn kept clear. */
function helipad(): Item {
  return {
    w: 30, d: 30,
    make: (L) => {
      const c: Ring = [];
      for (let k = 0; k < 24; k++) c.push(L(15 + 10 * M.cos((k / 24) * Math.PI * 2), 15 + 10 * M.sin((k / 24) * Math.PI * 2)));
      const a = L(0, 0), b = L(1, 0);
      return { ground: [{ ring: ccw(c), kind: "helipad", dir: [b[0] - a[0], b[1] - a[1]] }] };
    },
  };
}

/** The medical center within the height slider's limit: the podium takes up to 3 storeys and
 * the bed tower what is left. */
function layOutHospital(b: Block, zone: number, floors: number, maxFloors: number): Plan | null {
  const podium = Math.min(3, maxFloors), tower = Math.min(floors, maxFloors - podium);
  const slots: Slot[] = [
    { required: true, options: [medicalCentre(podium, tower)] },
    { required: true, options: [helipad()], near: true },
    { required: true, options: maxFloors >= 4 ? [garage(4), lot(70, 50)] : [lot(70, 50)], turn: true, near: true },
    { required: false, options: [officeBuilding(Math.min(4, maxFloors))], turn: true, near: true },
    { required: false, options: [lot(80, 50), lot(50, 40)], turn: true, near: true },
    { required: false, options: [lot(80, 50), lot(50, 40)], turn: true, near: true },
  ];
  for (const which of [0, 1, 2]) {
    const f = frame(b, which);
    if (!f) continue;
    const plan = pack(b, f, slots, "hospital", zone);
    if (plan) return plan;
  }
  return null;
}

/* ---------------- Fire stations ---------------- */

/** Fire stations, added one at a time at the built lot farthest from every station so far
 * (starting downtown), until every lot is within reach and there is one per 15,000 people.
 * `place` builds a station near a point and says where it ended up (null if it could not). */
const FIRST_STATION_M = 420;

export function fireStations(built: P2[], centre: P2, population: number, place: (p: P2) => P2 | null, reach = FIRE_REACH_M, want = Math.max(1, Math.round(population / PEOPLE_PER_FIRE_STATION))): P2[] {
  const out: P2[] = [];
  const d = built.map(() => Infinity);
  const add = (q: P2) => {
    out.push(q);
    for (let i = 0; i < built.length; i++) d[i] = Math.min(d[i], M.hypot(built[i][0] - q[0], built[i][1] - q[1]));
  };
  const first = place(centre);
  if (first) add(first);
  for (let k = 0; k < 400 && out.length < 40; k++) {
    let far = -1;
    for (let i = 0; i < built.length; i++) if (d[i] > 0 && (far < 0 || d[i] > d[far])) far = i;
    if (far < 0 || (d[far] <= reach && out.length >= want)) break;
    const p = built[far];
    const q = place(p);
    if (q) { add(q); continue; }
    // No lot near it takes a station: that pocket is left to the nearest station.
    for (let i = 0; i < built.length; i++) if (M.hypot(built[i][0] - p[0], built[i][1] - p[1]) < 600) d[i] = 0;
  }
  return out;
}

/** The lot's longest street side: start, unit direction along it, and the inward normal. */
function streetFrame(p: Parcel): { a: P2; u: P2; n: P2; len: number } | null {
  let best: [P2, P2] | null = null, bl = 0;
  for (const [a, b] of p.street) {
    const l = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > bl) { bl = l; best = [a, b]; }
  }
  if (!best) return null;
  const u: P2 = [(best[1][0] - best[0][0]) / bl, (best[1][1] - best[0][1]) / bl];
  let n: P2 = [-u[1], u[0]];
  const m: P2 = [(best[0][0] + best[1][0]) / 2 + n[0] * 2, (best[0][1] + best[1][1]) / 2 + n[1] * 2];
  if (!pointInRing(m, p.outer)) n = [-n[0], -n[1]];
  return { a: best[0], u, n, len: bl };
}

/** Apparatus bay (2 or 3 doors of 4.3 m, 24 m deep) with 2-storey quarters beside it, set back
 * 14 m behind a concrete apron on the street (8 m and 18 m deep bays on a shallow lot). */
function layOutFireStation(p: Parcel, bays: number): Plan | null {
  const f = streetFrame(p);
  if (!f) return null;
  const at = (s: number, t: number): P2 => [f.a[0] + f.u[0] * s + f.n[0] * t, f.a[1] + f.u[1] * s + f.n[1] * t];
  const L = (s: number, t: number) => at(s, t);
  // The full plan first; on a shallow suburban lot, a compact one (18 m bays, an 8 m apron).
  for (const [nb, setback, D] of [...(bays === 3 ? [[3, 14, 24]] : []), [2, 14, 24], [2, 8, 18]]) {
    const bayW = nb * 5.2 + 1.5, quartersW = 13, W = bayW + quartersW;
    for (let s0 = 2; s0 + W <= f.len - 2; s0 += 3) {
      const bay = rect(L, s0, s0 + bayW, setback, setback + D);
      const quarters = rect(L, s0 + bayW, s0 + W, setback - 2, setback + D);
      const apron = rect(L, s0, s0 + bayW, 0.5, setback);
      if (![bay, quarters].every((r) => insideWithMargin(r, p.outer, 1)) || !insideWithMargin(apron, p.outer, 0.2)) continue;
      return {
        kind: "fire", zone: p.zone, dir: f.u, parking: [], ground: [{ ring: apron, kind: "apron" }], label: ringCentroid(bay),
        parts: [
          { ring: bay, heightM: 7.5, floors: 1, kind: "fire" },
          { ring: quarters, heightM: 8, floors: 2, kind: "fire" },
        ],
      };
    }
  }
  return null;
}

/* ---------------- Water towers ---------------- */

/** Radius against height of a "pedesphere" tower: a column carrying a bulb-shaped tank. */
const TOWER_PROFILE: [number, number][] = [[0, 2.2], [27, 2.2], [31, 6.5], [34, 8], [37, 7.6], [40, 5], [41.5, 1.2]];

function circle(c: P2, r: number, n = 20): Ring {
  return Array.from({ length: n }, (_, k): P2 => [c[0] + r * M.cos((k / n) * Math.PI * 2), c[1] + r * M.sin((k / n) * Math.PI * 2)]);
}

function layOutWaterTower(p: Parcel): Plan | null {
  const c = ringCentroid(p.outer);
  if (!insideWithMargin(circle(c, 8.5), p.outer, 0.5)) return null;
  const parts: Plan["parts"] = [];
  for (let j = 0; j + 1 < TOWER_PROFILE.length; j++) {
    const [z0, r0] = TOWER_PROFILE[j], [z1, r1] = TOWER_PROFILE[j + 1];
    const top = j + 2 === TOWER_PROFILE.length;
    parts.push({
      // A structure, not storeys: one "floor" so the height slider does not count it.
      ring: circle(c, r0), heightM: z1, floors: 1, kind: "watertower",
      extra: { baseM: z0, topScale: r1 / r0, ...(top ? { roofHex: 0xc9d4dc } : {}) },
    });
  }
  return { kind: "watertower", zone: p.zone, dir: [1, 0], parking: [], ground: [{ ring: ccw(p.outer), kind: "yard" }], label: c, parts };
}

/* ---------------- Siting ---------------- */

export function siteServices(api: SiteApi, parcels: Parcel[], params: CityParams, ctx: ServiceContext, rng: Rng): void {
  void rng;
  const centroids = parcels.map((p) => ringCentroid(p.outer));

  // Hospital: a block on an arterial, nearest about 1.5 km from downtown.
  if (params.population >= HOSPITAL_MIN_POPULATION && allows(params, "hospital")) {
    const floors = bedTowerFloors(params.population);
    const cands = api.blocksFor(24_000, 160_000, HOSPITAL_ZONES, 0.6)
      .filter((b) => b.outer.some((q, i) => b.frontage[i] && ctx.onArterial([(q[0] + b.outer[(i + 1) % b.outer.length][0]) / 2, (q[1] + b.outer[(i + 1) % b.outer.length][1]) / 2])))
      .map((b) => { const q = ringCentroid(b.outer); return { b, d: Math.abs(M.hypot(q[0] - ctx.centre[0], q[1] - ctx.centre[1]) - 1500) }; })
      .filter((x) => x.d <= 2000)
      .sort((p, q) => p.d - q.d || p.b.id - q.b.id)
      .slice(0, 40);
    for (const { b } of cands) {
      const plan = layOutHospital(b, ZONE.commercial, floors, params.maxFloors);
      if (!plan) continue;
      api.claim(b, plan);
      break;
    }
  }

  // Fire stations: coverage of the built lots.
  const built = parcels.map((p, i) => (BUILT_ZONES.has(p.zone) ? centroids[i] : null)).filter((p): p is P2 => !!p);
  const lots = parcels.map((_, i) => i).filter((i) => FIRE_ZONES.has(parcels[i].zone) && parcels[i].areaM2 >= 900 && parcels[i].areaM2 <= 9_000 && (streetFrame(parcels[i])?.len ?? 0) >= FIRE_MIN_FRONT_M);
  const arterialLot = new Map<number, boolean>();
  const onArt = (i: number) => {
    if (!arterialLot.has(i)) arterialLot.set(i, parcels[i].street.some(([a, b]) => ctx.onArterial([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])));
    return arterialLot.get(i)!;
  };
  // The first American station stands on a main road a few blocks from Main Street.
  let first = !params.euro;
  const place = (pt: P2): P2 | null => {
    const ring = first ? FIRST_STATION_M : 0, road = first ? 900 : 300;
    first = false;
    // Within 600 m of the point if a lot there takes a station, else up to 1.2 km.
    for (const reach of [600, 1200]) {
      const near = lots
        .map((i) => ({ i, d: M.hypot(centroids[i][0] - pt[0], centroids[i][1] - pt[1]) }))
        .filter((x) => x.d <= reach && api.lotFree(x.i))
        .sort((p, q) => p.d - q.d || p.i - q.i)
        .slice(0, ring ? 1200 : 150)
        .map((x) => ({ ...x, score: (ring ? Math.abs(x.d - ring) : x.d) + (onArt(x.i) ? 0 : road) }))
        .sort((p, q) => p.score - q.score || p.i - q.i);
      for (const { i } of near) {
        const plan = layOutFireStation(parcels[i], params.population >= 30_000 ? 3 : 2);
        if (!plan) continue;
        api.claimLot(i, plan);
        return plan.label;
      }
    }
    return null;
  };
  if (allows(params, "fireStations")) {
    // One serves a whole Mediterranean city, two the largest.
    if (params.med) fireStations(built, ctx.centre, params.population, place, Infinity, params.population >= 70_000 ? 2 : 1);
    else fireStations(built, ctx.centre, params.population, place);
  }

  // Water towers: the highest home lots, spread apart.
  if (params.population >= WATER_TOWER_MIN_POPULATION && allows(params, "waterTowers")) {
    const want = 1 + Math.floor(params.population / 40_000);
    const cands = parcels.map((_, i) => i)
      .filter((i) => TOWER_ZONES.has(parcels[i].zone) && parcels[i].areaM2 >= 500)
      // Not on the very edge of the map, where the high ground may be a slope running off it.
      .filter((i) => Math.min(centroids[i][0], centroids[i][1], ctx.bounds.widthM - centroids[i][0], ctx.bounds.heightM - centroids[i][1]) >= 300)
      .map((i) => ({ i, h: ctx.heightAt(centroids[i]) }))
      .sort((p, q) => q.h - p.h || p.i - q.i);
    const placed: P2[] = [];
    for (const { i } of cands) {
      if (placed.length >= want) break;
      if (!api.lotFree(i) || placed.some((q) => M.hypot(q[0] - centroids[i][0], q[1] - centroids[i][1]) < WATER_TOWER_SPACING_M)) continue;
      const plan = layOutWaterTower(parcels[i]);
      if (!plan) continue;
      api.claimLot(i, plan);
      placed.push(centroids[i]);
    }
  }
}
