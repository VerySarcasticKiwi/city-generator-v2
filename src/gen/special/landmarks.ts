/** Landmarks: big single-use sites that take a whole block, and special buildings on ordinary lots.
 *
 * Mall: US regional and community malls sit by a freeway exit, on a superblock of their own,
 * ringed by surface parking: a single-loaded concourse of in-line shops (about 80 m deep) with a
 * department-store anchor at each end and a taller entrance court on the front. Its size scales
 * with the town (a 30,000-person town supports a community mall of about 25,000 m², a 100,000
 * one a regional mall of about 50,000 m²), within what the block will hold.
 *
 * Parking garages: downtowns past 25,000 people have multi-storey garages (4 to 7 decks of about
 * 3.1 m) on mid-value lots near the core, about one per 25,000 people. */

import type { CityParams } from "../../params";
import type { Block } from "../blocks";
import type { Building } from "../buildings";
import { insideWithMargin, pointInRing } from "../buildings";
import type { DensityField } from "../density";
import type { Parcel } from "../parcels";
import type { Rng } from "../rng";
import type { Terrain } from "../terrain";
import type { Interchange } from "../roads/interchanges";
import { cellIndex } from "../roads/field";
import { ringArea, ringCentroid, type P2, type Ring } from "../geom";
import { ZONE } from "../zoning";

export type LandmarkKind = "mall";

export interface Landmark {
  kind: LandmarkKind;
  /** The land it occupies (a whole block), held as one lot. */
  site: Ring;
  /** Surface car parks; the renderer stripes them clear of the buildings. */
  parking: Ring[];
  /** Direction the parking aisles and the buildings run (unit vector). */
  dir: P2;
  /** Index of its lot in city.parcels. */
  parcel: number;
  /** Where its label goes. */
  x: number;
  y: number;
}

/** Smallest town with a mall, people. */
export const MALL_MIN_POPULATION = 25_000;
/** A mall stands within this distance of a freeway exit, metres. */
const MALL_EXIT_REACH_M = 1200;
const MALL_BLOCK_MIN_M2 = 50_000;
const MALL_BLOCK_MAX_M2 = 450_000;
/** Depth of the concourse with its in-line shops, and of an anchor store, metres. */
const CONCOURSE_DEPTH_M = 80;
const ANCHOR_W_M = 70, ANCHOR_D_M = 110;
/** Buildings keep this far inside the block (fire lane and perimeter drive), metres. */
const MALL_MARGIN_M = 15;
/** Zones a mall may replace: not downtown, parks, the railway or the airport. */
const MALL_ZONES = new Set<number>([ZONE.commercial, ZONE.suburban, ZONE.resLow, ZONE.resHigh, ZONE.mixed, ZONE.rural, ZONE.industrial]);

export interface MallSite {
  landmark: Landmark;
  parcels: Parcel[];
  buildings: Building[];
}

/** Picks a block by a freeway exit for a mall, replaces its lots with one and lays out the mall.
 * Returns null when the town is too small or no block near an exit will hold one. */
export function siteMall(
  blocks: Block[], parcels: Parcel[], interchanges: Interchange[], params: CityParams, rng: Rng,
): MallSite | null {
  if (params.population < MALL_MIN_POPULATION) return null;
  // Where traffic comes off the freeway: the ramp ends on the cross street.
  const exits: P2[] = interchanges.filter((ic) => ic.kind !== "cloverleaf").flatMap((ic) => ic.ramps.map((r) => r[r.length - 1]));
  if (!exits.length) return null;
  const byBlock = new Map<number, number[]>();
  parcels.forEach((p, i) => {
    if (!byBlock.has(p.block)) byBlock.set(p.block, []);
    byBlock.get(p.block)!.push(i);
  });
  const cand: { b: Block; d: number }[] = [];
  for (const b of blocks) {
    if (b.edge || b.areaM2 < MALL_BLOCK_MIN_M2 || b.areaM2 > MALL_BLOCK_MAX_M2) continue;
    const lots = byBlock.get(b.id) ?? [];
    if (!lots.length) continue;
    const area = lots.reduce((s, i) => s + parcels[i].areaM2, 0);
    const ok = lots.filter((i) => MALL_ZONES.has(parcels[i].zone)).reduce((s, i) => s + parcels[i].areaM2, 0);
    if (ok < 0.8 * area) continue;
    const c = ringCentroid(b.outer);
    const d = Math.min(...exits.map((e) => Math.hypot(e[0] - c[0], e[1] - c[1])));
    if (d <= MALL_EXIT_REACH_M) cand.push({ b, d });
  }
  cand.sort((p, q) => p.d - q.d || p.b.id - q.b.id);
  // Floor area the town supports: 0.5 m² per resident, 25,000 to 55,000 m² of footprint.
  const target = Math.min(55_000, Math.max(25_000, 0.5 * params.population));
  for (const { b } of cand) {
    const plan = layOut(b, target, rng);
    if (!plan) continue;
    const kept = parcels.filter((p) => p.block !== b.id);
    const street = b.outer.flatMap((p, i): [P2, P2][] => (b.frontage[i] ? [[p, b.outer[(i + 1) % b.outer.length]]] : []));
    const lot: Parcel = {
      outer: b.outer, holes: b.holes, zone: ZONE.commercial, areaM2: b.areaM2, block: b.id, street,
      frontageM: street.reduce((s, [p, q]) => s + Math.hypot(q[0] - p[0], q[1] - p[1]), 0),
    };
    const parcel = kept.length;
    const front = plan.parts.find((p) => p.role === "court")!.ring;
    const [x, y] = ringCentroid(front);
    const buildings = plan.parts.map(({ ring, heightM, floors }): Building => ({
      outer: ring, kind: "mall", roof: "flat", floors, heightM, residents: 0, parcel, zone: ZONE.commercial, footprintM2: Math.abs(ringArea(ring)),
    }));
    return {
      landmark: { kind: "mall", site: b.outer, parking: [b.outer], dir: plan.dir, parcel, x, y },
      parcels: [...kept, lot],
      buildings,
    };
  }
  return null;
}

interface Part { ring: Ring; heightM: number; floors: number; role: "anchor" | "concourse" | "court" }

/** Mall footprint in a block: the concourse faces the block's longest street side, set back so
 * most of the parking is in front, with an anchor store at each end. Shrinks to fit. */
function layOut(b: Block, target: number, rng: Rng): { parts: Part[]; dir: P2 } | null {
  const sides = b.outer.map((p, i) => ({ a: p, b: b.outer[(i + 1) % b.outer.length], i }))
    .filter((s) => b.frontage[s.i])
    .map((s) => ({ ...s, len: Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) }))
    .sort((p, q) => q.len - p.len);
  for (const s of sides.slice(0, 3)) {
    const u: P2 = [(s.b[0] - s.a[0]) / s.len, (s.b[1] - s.a[1]) / s.len];
    const n: P2 = [-u[1], u[0]]; // inward: block rings run counter-clockwise
    let s0 = Infinity, s1 = -Infinity, depth = 0;
    for (const p of b.outer) {
      const su = (p[0] - s.a[0]) * u[0] + (p[1] - s.a[1]) * u[1];
      s0 = Math.min(s0, su);
      s1 = Math.max(s1, su);
      depth = Math.max(depth, (p[0] - s.a[0]) * n[0] + (p[1] - s.a[1]) * n[1]);
    }
    const at = (su: number, sn: number): P2 => [s.a[0] + u[0] * su + n[0] * sn, s.a[1] + u[1] * su + n[1] * sn];
    const rect = (u0: number, u1: number, n0: number, n1: number): Ring => [at(u0, n0), at(u1, n0), at(u1, n1), at(u0, n1)];
    for (let f = 1; f >= 0.55; f *= 0.88) {
      // Concourse length from the floor area left after the two anchors.
      const anchors = 2 * ANCHOR_W_M * ANCHOR_D_M * f * f;
      const L = Math.max(80, (target * f * f - anchors) / (CONCOURSE_DEPTH_M * f));
      const aw = ANCHOR_W_M * f, ad = ANCHOR_D_M * f, cd = CONCOURSE_DEPTH_M * f;
      const total = L + 2 * aw;
      if (total > s1 - s0 - 2 * MALL_MARGIN_M || ad > depth - 2 * MALL_MARGIN_M) continue;
      for (const back of [0.62, 0.5, 0.75, 0.4]) {
        // Front of the anchors: most of the spare depth is parking in front of the mall.
        const n0 = MALL_MARGIN_M + (depth - 2 * MALL_MARGIN_M - ad) * back;
        for (const shift of [0, -0.25, 0.25]) {
          const mid = (s0 + s1) / 2 + shift * (s1 - s0 - 2 * MALL_MARGIN_M - total);
          const u0 = mid - total / 2;
          const nc = n0 + (ad - cd) / 2;
          const courtW = Math.min(40, 0.25 * L), courtD = 18 * f;
          const parts: Part[] = [
            { role: "anchor", ring: rect(u0, u0 + aw, n0, n0 + ad), heightM: 14, floors: 2 },
            { role: "concourse", ring: rect(u0 + aw, u0 + aw + L, nc, nc + cd), heightM: 8.5, floors: 1 },
            { role: "anchor", ring: rect(u0 + aw + L, u0 + total, n0, n0 + ad), heightM: 14, floors: 2 },
            { role: "court", ring: rect(mid - courtW / 2, mid + courtW / 2, nc - courtD, nc + 0.5), heightM: 13, floors: 2 },
          ];
          if (parts.every((p) => insideWithMargin(p.ring, b.outer, MALL_MARGIN_M) && b.holes.every((h) => p.ring.every((q) => !pointInRing(q, h))))) {
            // A third anchor behind the middle of a long concourse, as on most regional malls.
            if (L > 220 && rng.next() < 0.7) {
              const a3 = rect(mid - aw / 2, mid + aw / 2, nc + cd - 0.5, nc + cd + ad * 0.8);
              if (insideWithMargin(a3, b.outer, MALL_MARGIN_M)) parts.push({ role: "anchor", ring: a3, heightM: 14, floors: 2 });
            }
            return { parts, dir: u };
          }
        }
      }
    }
  }
  return null;
}

/* ---------------- Parking garages ---------------- */

export const GARAGE_MIN_POPULATION = 25_000;
const GARAGE_SPACING_M = 180;
const GARAGE_DECK_M = 3.1;

/** Turns a few downtown office lots of garage size into parking garages, near the core but off
 * its highest-value land (where the towers are). Their few residents move to the nearest
 * downtown building that houses people, so the population still adds up. */
export function addGarages(buildings: Building[], parcels: Parcel[], t: Terrain, d: DensityField, params: CityParams, rng: Rng): void {
  if (params.population < GARAGE_MIN_POPULATION) return;
  const want = Math.round(params.population / 25_000);
  const lv = (b: Building) => {
    const c = ringCentroid(parcels[b.parcel].outer);
    return d.landValue[cellIndex(t, c[0], c[1])];
  };
  const cbd = buildings.filter((b) => b.zone === ZONE.cbd && b.kind === "office");
  if (cbd.length < 10) return;
  const values = cbd.map(lv).sort((a, b) => a - b);
  const top = values[Math.floor(values.length * 0.9)];
  const cand = cbd.filter((b) => b.footprintM2 >= 900 && b.footprintM2 <= 5000 && lv(b) < top)
    .map((b) => ({ b, v: lv(b) + rng.range(0, 0.05) }))
    .sort((p, q) => q.v - p.v);
  const picked: Building[] = [];
  for (const { b } of cand) {
    if (picked.length >= want) break;
    const [x, y] = ringCentroid(b.outer);
    if (picked.some((q) => { const c = ringCentroid(q.outer); return Math.hypot(c[0] - x, c[1] - y) < GARAGE_SPACING_M; })) continue;
    picked.push(b);
  }
  for (const b of picked) {
    if (b.residents > 0) {
      const [x, y] = ringCentroid(b.outer);
      let best: Building | null = null, bd = Infinity;
      for (const o of buildings) {
        if (o === b || o.residents <= 0 || picked.includes(o)) continue;
        const c = ringCentroid(o.outer);
        const dd = Math.hypot(c[0] - x, c[1] - y);
        if (dd < bd) { bd = dd; best = o; }
      }
      if (best) { best.residents += b.residents; b.residents = 0; }
    }
    b.kind = "garage";
    b.floors = rng.int(4, 7);
    b.heightM = b.floors * GARAGE_DECK_M + 1.1; // parapet wall on the roof deck
  }
}
