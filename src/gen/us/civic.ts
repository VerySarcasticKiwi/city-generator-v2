/** The big buildings of an American town: the courthouse on its square, city hall, the library and the
 * post office round the centre, a convention center in a city, and big stores behind their car parks on
 * the main roads. */

import type { CityParams } from "../../params";
import type { Block } from "../blocks";
import type { Building } from "../buildings";
import { insideWithMargin } from "../buildings";
import { ringCentroid, type P2, type Ring } from "../geom";
import type { Parcel } from "../parcels";
import type { Rng } from "../rng";
import { ZONE } from "../zoning";
import { M } from "../dmath";
import { fits, frame, type Plan, type SiteApi } from "../special/landmarks";
import { ccw } from "../special/sitepack";

export interface TownSite {
  centre: P2;
  onArterial: (p: P2) => boolean;
}

const DOWNTOWN = new Set<number>([ZONE.cbd, ZONE.mixed]);
const away = (p: P2, q: P2) => M.hypot(p[0] - q[0], p[1] - q[1]);
const box = (at: (s: number, t: number) => P2, s0: number, s1: number, t0: number, t1: number): Ring => ccw([at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)]);

/** Smallest towns with a courthouse square and with a convention center, people. */
export const COURTHOUSE_MIN_POPULATION = 6_000, CONVENTION_MIN_POPULATION = 60_000;

export function siteCivic(api: SiteApi, parcels: Parcel[], params: CityParams, s: TownSite, rng: Rng): void {
  if (params.population >= COURTHOUSE_MIN_POPULATION) {
    const cands = api.blocksFor(2_600, 16_000, DOWNTOWN, 0.7).map((b) => ({ b, d: away(ringCentroid(b.outer), s.centre) })).filter((q) => q.d < 500).sort((p, q) => p.d - q.d || p.b.id - q.b.id);
    for (const { b } of cands) {
      const plan = layOutCourthouse(b, params.maxFloors);
      if (plan) { api.claim(b, plan); break; }
    }
  }
  if (params.population >= CONVENTION_MIN_POPULATION) {
    const cands = api.blocksFor(14_000, 60_000, new Set([...DOWNTOWN, ZONE.resHigh, ZONE.commercial]), 0.7).map((b) => ({ b, d: away(ringCentroid(b.outer), s.centre) })).filter((q) => q.d > 150 && q.d < 1_400).sort((p, q) => p.d - q.d || p.b.id - q.b.id);
    for (const { b } of cands) {
      const plan = layOutHall(b);
      if (plan) { api.claim(b, plan); break; }
    }
  }
  // Each of the rest on a lot of its own, a street or two from the centre.
  const names = ["City Hall", "Public Library", "Post Office", "Federal Building"].slice(0, params.population < 3_000 ? 1 : params.population < 40_000 ? 3 : 4);
  const lots = parcels.map((p, i) => ({ p, i, d: away(ringCentroid(p.outer), s.centre) }))
    .filter(({ p, d }) => DOWNTOWN.has(p.zone) && p.areaM2 >= 700 && p.areaM2 <= 6_000 && d > 60 && d < 900)
    .map((q) => ({ ...q, score: Math.abs(q.d - 230) + 120 * rng.next() })).sort((a, b) => a.score - b.score);
  const taken: P2[] = [];
  for (const name of names) for (const { p, i } of lots) {
    const c = ringCentroid(p.outer);
    if (!api.lotFree(i) || taken.some((q) => away(q, c) < 90)) continue;
    const plan = layOutOffice(p, name, Math.min(params.maxFloors, name === "Federal Building" ? 4 : 2));
    if (!plan) continue;
    api.claimLot(i, plan);
    taken.push(c);
    break;
  }
}

/** The county courthouse in the middle of its square: three floors of stone, two wings, and a clock
 * tower under a dome. */
function layOutCourthouse(b: Block, maxFloors: number): Plan | null {
  const floors = Math.min(3, maxFloors);
  for (const which of [0, 1]) {
    const f = frame(b, which);
    if (!f) continue;
    for (const k of [1.15, 1, 0.85, 0.7]) {
      const w = 46 * k, d = 26 * k, u0 = (f.s0 + f.s1) / 2, n0 = f.depth / 2;
      const at = (p: number, q: number) => f.at(u0 + p, n0 + q);
      const hall = box(at, -w / 2, w / 2, -d / 2, d / 2);
      if (!fits(b, box(at, -w / 2, w / 2, -d / 2 - 4, d / 2 + 4), 9)) continue;
      const h = floors * 4.6 + 1, r = 4.6 * k, wall = 0xdccfb4;
      const drum: Ring = Array.from({ length: 16 }, (_, i) => at(r * M.cos((i / 8) * Math.PI), r * M.sin((i / 8) * Math.PI)));
      const part = (ring: Ring, heightM: number, extra: Partial<Building> = {}): Plan["parts"][number] => ({ ring, heightM, floors, kind: "civic", extra: { facade: "facade-stone", wallHex: wall, name: "County Courthouse", ...extra } });
      return {
        kind: "civic", zone: ZONE.cbd, dir: f.u, parking: [], label: at(0, 0),
        ground: [{ ring: ccw(b.outer), kind: "lawn" }, { ring: box(at, -9, 9, -d / 2 - 12, -d / 2 - 4), kind: "apron" }],
        parts: [
          part(hall, h),
          part(box(at, -8 * k, 8 * k, -d / 2 - 4, -d / 2), h - 1.5),
          part(box(at, -8 * k, 8 * k, d / 2, d / 2 + 4), h - 1.5),
          part(box(at, -r * 1.25, r * 1.25, -r * 1.25, r * 1.25), h + 8, { baseM: h }),
          { ...part(ccw(drum), h + 13, { baseM: h + 8, roofHex: 0x6f9a8c }), roof: "dome" },
        ],
      };
    }
  }
  return null;
}

/** An exhibition hall with a glazed lobby along the street, cars behind. */
function layOutHall(b: Block): Plan | null {
  for (const which of [0, 1, 2]) {
    const f = frame(b, which);
    if (!f) continue;
    for (const [w, d] of [[150, 90], [130, 80], [110, 70], [92, 62]]) for (const a of [0.5, 0.3, 0.7]) {
      const s0 = f.s0 + 8 + a * (f.s1 - f.s0 - 16 - w);
      const at = (p: number, q: number) => f.at(s0 + p, 8 + q);
      if (s0 < f.s0 + 6 || !fits(b, box(at, 0, w, 0, d + 14), 5)) continue;
      const extra = { name: "Convention Center" };
      return {
        kind: "civic", zone: ZONE.cbd, dir: f.u, parking: [b.outer], ground: [{ ring: box(at, 0, w, -5, 0), kind: "plaza" }], label: at(w / 2, d / 2),
        parts: [
          { ring: box(at, 0, w, 14, d + 14), heightM: 14, floors: 2, kind: "civic", extra: { ...extra, facade: "facade-mall", wallHex: 0xd6d1c6 } },
          { ring: box(at, w * 0.12, w * 0.88, 0, 14), heightM: 11, floors: 2, kind: "civic", extra: { ...extra, facade: "facade-office", wallHex: 0xa9bccb } },
        ],
      };
    }
  }
  return null;
}

/** A public building on a downtown lot: set back a little behind a lawn. */
function layOutOffice(p: Parcel, name: string, floors: number): Plan | null {
  const side = [...p.street].sort((a, b) => away(b[0], b[1]) - away(a[0], a[1]))[0];
  if (!side) return null;
  const len = away(side[0], side[1]), u: P2 = [(side[1][0] - side[0][0]) / len, (side[1][1] - side[0][1]) / len], n: P2 = [-u[1], u[0]];
  const at = (s: number, t: number): P2 => [side[0][0] + u[0] * s + n[0] * t, side[0][1] + u[1] * s + n[1] * t];
  for (const [w, d] of [[44, 28], [36, 24], [28, 20], [22, 16], [17, 14]]) for (const t of [7, 4]) {
    const s0 = (len - w) / 2, ring = box(at, s0, s0 + w, t, t + d);
    if (!insideWithMargin(ring, p.outer, 2)) continue;
    const stone = name === "City Hall" || name === "Federal Building";
    return {
      kind: "civic", zone: p.zone, dir: u, parking: [], ground: [{ ring: ccw(p.outer), kind: "lawn" }], label: ringCentroid(ring),
      parts: [{ ring, heightM: floors * 4.4 + 1, floors, kind: "civic", extra: { name, facade: stone ? "facade-stone" : "facade-college", wallHex: stone ? 0xddd3bd : 0xa9654d } }],
    };
  }
  return null;
}

/* ---------------- Big stores ---------------- */

/** Smallest town with a big store, and people for each one after the first. */
export const BIG_STORE_MIN_POPULATION = 5_000, PEOPLE_PER_BIG_STORE = 8_000;
const STORE_LAND = new Set<number>([ZONE.commercial, ZONE.suburban, ZONE.resLow, ZONE.resHigh, ZONE.industrial, ZONE.rural]);
const APART_M = 450, FROM_CENTRE_M = 700;

type Store = { use: string; names: string[]; w: number; d: number; h: number; wall: number };
const SUPERCENTER: Store = { use: "Supercenter", names: ["ValuMart Supercenter", "Pioneer Supercenter", "Hometown Superstore"], w: 150, d: 118, h: 9, wall: 0xcfc8bb };
const HOME: Store = { use: "Home improvement store", names: ["Hammer & Nail Home Center", "BuildRight Home Improvement", "Timberline Home Center"], w: 138, d: 88, h: 9.5, wall: 0xd8c9b2 };
const CLUB: Store = { use: "Warehouse club", names: ["Bulk Barn Warehouse Club", "Member's Choice Wholesale"], w: 122, d: 100, h: 9.5, wall: 0xd9d4cb };
const DEPARTMENT: Store = { use: "Department store", names: ["Hartwell's", "Dunmore & Co.", "Bullfinch Department Store"], w: 112, d: 92, h: 9, wall: 0xc9a58c };
const GROCERY: Store = { use: "Supermarket", names: ["FreshWay Market", "Harvest Foods", "Corner Basket", "Golden Acre Foods", "Shop & Save Foods", "Meadow Fresh Market"], w: 82, d: 60, h: 8, wall: 0xd9cbb1 };
const ORDER = [SUPERCENTER, GROCERY, HOME, GROCERY, DEPARTMENT, CLUB, GROCERY];

/** Big stores behind a car park on the main roads, some with a row of small shops beside them. */
export function siteBigStores(api: SiteApi, params: CityParams, s: TownSite, rng: Rng): void {
  if (params.population < BIG_STORE_MIN_POPULATION) return;
  const want = 1 + Math.floor(params.population / PEOPLE_PER_BIG_STORE), placed: P2[] = [];
  const near = Math.min(FROM_CENTRE_M, 0.18 * Math.sqrt(params.areaKm2) * 1000);
  const cands = api.blocksFor(13_000, 160_000, STORE_LAND, 0.7).map((b) => {
    const c = ringCentroid(b.outer);
    const front = b.outer.reduce((sum, p, i) => {
      const q = b.outer[(i + 1) % b.outer.length];
      return sum + (b.frontage[i] && s.onArterial([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]) ? away(p, q) : 0);
    }, 0);
    return { b, c, front, score: Math.min(front, 260) + (api.zoneOf(b) === ZONE.commercial ? 160 : 0) + 120 * rng.next() };
  }).filter((q) => q.front > 60 && away(q.c, s.centre) > near).sort((p, q) => q.score - p.score || p.b.id - q.b.id);
  const seen = new Map<string, number>(), from = Math.floor(60 * rng.next());
  for (let k = 0; k < want; k++) {
    const store = params.population < 12_000 ? GROCERY : ORDER[k % ORDER.length];
    for (const { b, c } of cands) {
      if (placed.some((q) => away(q, c) < APART_M)) continue;
      const plan = layOutStore(b, store, s.onArterial, rng) ?? (store === GROCERY ? null : layOutStore(b, GROCERY, s.onArterial, rng));
      if (!plan) continue;
      // Each kind of store goes through its chains in turn, so two of a chain stand far apart if at all.
      const { use, names } = ORDER.find((q) => q.use === plan.parts[0].extra!.use)!, n = seen.get(use) ?? 0;
      seen.set(use, n + 1);
      for (const part of plan.parts.slice(0, 2)) part.extra = { ...part.extra, name: names[(from + n) % names.length] };
      api.claim(b, plan);
      placed.push(c);
      break;
    }
  }
}

/** The store at the back of its block, its front to the main road, cars between the two. */
function layOutStore(b: Block, store: Store, onArterial: (p: P2) => boolean, rng: Rng): Plan | null {
  for (const which of [0, 1, 2]) {
    const f = frame(b, which);
    if (!f || !onArterial(f.at((f.s0 + f.s1) / 2, 0)) && which < 2 && b.areaM2 < 40_000) continue;
    for (const k of [1, 0.88]) {
      const w = store.w * k, d = store.d * k, room = f.s1 - f.s0 - 16 - w;
      if (room < 0 || f.depth < d + 42) continue;
      for (const back of [10, 24, 40]) for (const a of [0.5, 0.25, 0.75, 0.05, 0.95]) {
        const s0 = f.s0 + 8 + a * room, t0 = f.depth - back - d;
        if (t0 < 32) continue;
        const at = (p: number, q: number) => f.at(s0 + p, t0 + q), main = box(at, 0, w, 0, d);
        if (!fits(b, main, 8)) continue;
        const extra = { facade: "facade-mall", wallHex: store.wall, use: store.use };
        const parts: Plan["parts"] = [
          { ring: main, heightM: store.h, floors: 1, kind: "retail", extra },
          { ring: box(at, w * 0.38, w * 0.62, -5, 0), heightM: store.h + 2.5, floors: 1, kind: "retail", extra },
        ];
        // A row of small shops carries on from one side of it.
        const strip = Math.min(95, 40 + 60 * rng.next());
        for (const [p0, p1] of rng.next() < 0.5 ? [[w, w + strip], [-strip, 0]] : [[-strip, 0], [w, w + strip]]) {
          const row = box(at, p0, p1, d - 24, d - 3);
          if (!fits(b, row, 8)) continue;
          parts.push({ ring: row, heightM: 6, floors: 1, kind: "retail", extra: { wallHex: store.wall, facade: "facade-retail", use: "Strip mall" } });
          break;
        }
        return { kind: store === GROCERY ? "supermarket" : "retailpark", zone: ZONE.commercial, dir: f.u, parking: [b.outer], ground: [], label: at(w / 2, d / 2), parts };
      }
    }
  }
  return null;
}
