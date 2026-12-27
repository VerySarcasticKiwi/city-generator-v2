/** Hotels, restaurants and cafes: those in the streets of the town, and the names of all of them, the
 * ones by the sea included. */

import type { City } from "../types";
import type { Building } from "../buildings";
import { distToSegment, ringArea, ringCentroid, type P2 } from "../geom";
import type { PlaceLabel } from "../names";
import type { OldTown } from "../oldtown";
import type { Rng } from "../rng";
import type { RoadNetwork } from "../types";
import type { Square } from "../euro/squares";
import { ZONE } from "../zoning";
import { M } from "../dmath";
import type { Flavour } from "./flavours";

/** Names that suit a hotel anywhere by the sea. */
const HOTELS = ["Bella Vista", "Riviera", "Neptune", "Excelsior", "Astoria", "Continental", "Aurora", "Paradiso", "Panorama", "Oasis", "Flamingo", "Metropol", "Grand Palace", "Sunrise", "Esperia", "Florida", "Windsor", "Ambassador"];

/** People to a place to eat or drink and to a small hotel in town. Real towns have one place to 40 to 90
 * people; the map shows the ones on squares, main streets and in the old town. */
const PEOPLE_PER_TABLE = 210, PEOPLE_PER_INN = 3_500;
/** Between two of them, m. */
const TABLES_APART_M = 13, INNS_APART_M = 60;
/** Houses with a room on the ground floor large enough, m². */
const TABLE_MIN_M2 = 55, INN_MIN_M2 = 105, INN_MAX_M2 = 520;

/** People to an office building, the most a city has, and where they stand, m from the middle of town. */
const PEOPLE_PER_OFFICE = 8_000, OFFICES_MOST = 12, OFFICES_M: [number, number] = [260, 1_500];

/** Turns a few of the larger houses along the main streets into offices: such towns have a dozen at most,
 * and no district of them. */
export function openOffices(buildings: Building[], ot: OldTown, roads: RoadNetwork, population: number, rng: Rng): void {
  const main = roads.edges.filter((e) => e.cls === "arterial" && !e.bridge).map((e): [P2, P2] => [[roads.nodes[e.a].x, roads.nodes[e.a].y], [roads.nodes[e.b].x, roads.nodes[e.b].y]]);
  const most = Math.min(OFFICES_MOST, Math.round(population / PEOPLE_PER_OFFICE)), placed: P2[] = [];
  const cands = buildings.flatMap((b) => {
    if (!(b.kind === "tenement" || b.kind === "apartment") || b.footprintM2 < 220 || b.footprintM2 > 900 || b.floors < 3 || b.venue) return [];
    const c = ringCentroid(b.outer), r = M.hypot(c[0] - ot.centre[0], c[1] - ot.centre[1]), u = rng.next();
    if (r < OFFICES_M[0] || r > OFFICES_M[1] || !main.some(([p, q]) => Math.abs(p[0] - c[0]) < 90 && Math.abs(p[1] - c[1]) < 90 && distToSegment(c, p, q) < 28)) return [];
    return [{ b, c, score: r / OFFICES_M[1] + u }];
  }).sort((a, b) => a.score - b.score);
  for (const { b, c } of cands) {
    if (placed.length >= most) return;
    if (placed.some((q) => M.hypot(q[0] - c[0], q[1] - c[1]) < 45)) continue;
    b.kind = "office";
    b.residents = 0;
    placed.push(c);
  }
}

/** Puts restaurants and cafes on the ground floor of houses in the town, thickest round its squares and in
 * the old town, and turns a few old houses into small hotels. */
export function openVenues(buildings: Building[], ot: OldTown, squares: Square[], roads: RoadNetwork, population: number, rng: Rng): void {
  const main = roads.edges.filter((e) => e.cls === "arterial" && !e.bridge).map((e): [P2, P2] => [[roads.nodes[e.a].x, roads.nodes[e.a].y], [roads.nodes[e.b].x, roads.nodes[e.b].y]]);
  const cands = buildings.flatMap((b, i) => {
    if (!(b.kind === "townhouse" || b.kind === "tenement" || (b.kind === "apartment" && b.zone === ZONE.mixed)) || b.footprintM2 < TABLE_MIN_M2 || b.residents <= 0) return [];
    const c = ringCentroid(b.outer), r = M.hypot(c[0] - ot.centre[0], c[1] - ot.centre[1]);
    const inOld = r < ot.radiusM ? 1 : 0, u = rng.next(), v = rng.next();
    let square = 0;
    for (const s of squares) square = Math.max(square, M.exp(-Math.max(0, M.hypot(c[0] - s.centre[0], c[1] - s.centre[1]) - 0.56 * Math.sqrt(Math.abs(ringArea(s.ring)))) / 28));
    const street = b.zone === ZONE.mixed && main.some(([p, q]) => Math.abs(p[0] - c[0]) < 90 && Math.abs(p[1] - c[1]) < 90 && distToSegment(c, p, q) < 26) ? 1 : 0;
    const pull = 0.05 + 2.4 * square + 0.7 * inOld * M.exp(-r / 260) + 0.45 * street;
    // (The weighted draw of Efraimidis and Spirakis.)
    return [{ b, i, c, inOld, table: M.pow(Math.max(1e-9, u), 1 / pull), inn: v + 0.5 * square + 0.6 * inOld + 0.25 * street }];
  });
  const pick = (list: typeof cands, count: number, apart: number, take: (q: (typeof cands)[number]) => void) => {
    const near = new Map<string, P2[]>(), g = (p: P2, a = 0, b = 0) => `${Math.floor(p[0] / apart) + a},${Math.floor(p[1] / apart) + b}`;
    let n = 0;
    for (const q of list) {
      if (n >= count) return;
      let clear = true;
      for (let a = -1; a <= 1 && clear; a++) for (let b = -1; b <= 1 && clear; b++) clear = !near.get(g(q.c, a, b))?.some((o) => M.hypot(o[0] - q.c[0], o[1] - q.c[1]) < apart);
      if (!clear) continue;
      near.set(g(q.c), [...(near.get(g(q.c)) ?? []), q.c]);
      take(q);
      n++;
    }
  };
  const inns = cands.filter((q) => q.b.footprintM2 >= INN_MIN_M2 && q.b.footprintM2 <= INN_MAX_M2 && q.b.floors >= 2 && q.b.outer.length <= 8).sort((a, b) => b.inn - a.inn || a.i - b.i);
  pick(inns, Math.max(population > 2_500 ? 1 : 0, Math.round(population / PEOPLE_PER_INN)), INNS_APART_M, (q) => { q.b.kind = "hotel"; q.b.residents = 0; });
  pick(cands.filter((q) => q.b.kind !== "hotel").sort((a, b) => b.table - a.table || a.i - b.i), Math.max(3, Math.round(population / PEOPLE_PER_TABLE)), TABLES_APART_M, (q) => {
    q.b.venue = { kind: rng.next() < 0.62 ? "restaurant" : "cafe" };
  });
}

export function nameVenues(city: City, own: Flavour, rng: Rng): PlaceLabel[] {
  const used = new Set<string>(), out: PlaceLabel[] = [], hotels = [...own.hotels, ...own.hotels, ...HOTELS];
  /** A name nobody else has: first the plain ones, then those that `more` makes of two words. */
  const take = (make: () => string, more: () => string): string => {
    for (let k = 0; k < 90; k++) { const n = k < 45 ? make() : more(); if (!used.has(n)) { used.add(n); return n; } }
    return more();
  };
  const pick = rng.pick.bind(rng) as <T>(xs: readonly T[]) => T;
  const two = (xs: readonly string[]) => { const a = pick(xs), b = pick(xs); return a === b ? a : `${a} & ${b}`; };
  const diner = () => take(() => `${pick(own.diners)} ${pick(own.tables)}`, () => `${pick(own.diners)} ${two(own.tables)}`);
  const cafe = () => take(() => `${pick(own.cafes)} ${pick([...own.tables, ...own.cities])}`, () => `${pick(own.cafes)} ${pick(own.people)}`);
  const bar = () => take(() => own.bar.join(pick(own.bars)), () => own.bar.join(`${pick(own.bars)} ${pick(["Sur", "Azul", "Sol", "Luna", "Mar"])}`));
  const label = (name: string, at: P2, sizeM: number) => out.push({ name, kind: "venue", x: at[0], y: at[1], sizeM });
  for (const b of city.buildings) {
    if (b.kind === "hotel") {
      const u = rng.next(), of = (n: string) => (isResort(b) && b.floors > 1 && b.zone !== ZONE.mixed ? `${n} Resort` : b.footprintM2 < 420 ? `${u < 0.4 ? "Pension" : u < 0.55 ? "Guesthouse" : "Hotel"} ${n}` : u < 0.12 ? `Grand Hotel ${n}` : u < 0.28 ? `${n} Apartments` : `Hotel ${n}`);
      b.name = take(() => of(pick(hotels)), () => of(pick([...own.cities, ...own.people])));
      label(b.name, ringCentroid(b.outer), 60);
    } else if (b.kind === "restaurant") {
      b.name = b.parcel < 0 && b.zone === ZONE.rural ? bar() : diner();
      label(b.name, ringCentroid(b.outer), b.parcel < 0 ? 34 : 26);
    } else if (b.venue) {
      b.venue.name = b.venue.kind === "cafe" ? cafe() : diner();
      label(b.venue.name, ringCentroid(b.outer), 22);
    }
  }
  const bars = city.buildings.filter((b) => b.kind === "restaurant" && b.parcel < 0);
  for (const t of city.seafront?.terraces ?? []) {
    const c = ringCentroid(t.ring), near = bars.find((b) => { const q = ringCentroid(b.outer); return Math.abs(q[0] - c[0]) < 12 && Math.abs(q[1] - c[1]) < 12; });
    t.name = near?.name ?? diner();
    if (!near) label(t.name, c, 22);
  }
  return out;
}

/** Hotels with wings round their garden. */
export const isResort = (b: Building): boolean => b.kind === "hotel" && b.outer.length > 4;
