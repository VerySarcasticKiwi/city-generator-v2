/** Landmarks: big single-use sites that take a whole block, and special buildings on ordinary lots.
 *
 * Block landmarks are chosen together, each on its own block, and the lot list is rebuilt once:
 * the chosen blocks' lots are replaced by one lot per landmark.
 *
 * Mall: US regional and community malls sit by a freeway exit, on a superblock of their own,
 * ringed by surface parking: a single-loaded concourse of in-line shops (about 80 m deep) with a
 * department-store anchor at each end and a taller entrance court on the front. Its size scales
 * with the town (a 30,000-person town supports a community mall of about 25,000 m², a 100,000
 * one a regional mall of about 50,000 m²), within what the block will hold.
 *
 * Parking garages: downtowns past 25,000 people have multi-storey garages (4 to 7 decks of about
 * 3.1 m) on mid-value lots near the core, about one per 25,000 people. */

import { allows, isEuro, type CityParams } from "../../params";
import type { Block } from "../blocks";
import type { Building } from "../buildings";
import { insideWithMargin, pointInRing } from "../buildings";
import type { DensityField } from "../density";
import type { Parcel } from "../parcels";
import type { Rng } from "../rng";
import type { Terrain } from "../terrain";
import type { Interchange } from "../roads/interchanges";
import { cellIndex } from "../roads/field";
import { distToSegment, ringArea, ringCentroid, type P2, type Ring } from "../geom";
import type { Tree } from "./parks";
import { ZONE } from "../zoning";
import { M } from "../dmath";

export type LandmarkKind = "mall" | "stadium" | "arena" | "theatre" | "plant" | SchoolLevel | "hospital" | "fire" | "watertower" | "cemetery"
  // European cities (euro/landmarks.ts).
  | "supermarket" | "retailpark" | "petrol" | "castle" | "civic" | "ruins";
/** Schools (special/schools.ts). */
export type SchoolLevel = "elementary" | "middle" | "high";

/** Open ground drawn on a landmark's lot: a playing field, or a paved plaza. School grounds add
 * lawn, blacktop, a running track, soccer pitches, ball diamonds and tennis courts. */
export interface LandmarkGround {
  ring: Ring;
  kind: "field" | "plaza" | "yard" | "coal" | "lawn" | "blacktop" | "track" | "pitch" | "diamond" | "courts" | "apron" | "helipad" | "graves";
  /** For a field, pitch or courts, the direction of the long axis; for a diamond, from home plate
   * towards centre field (whose ring starts at home plate) (unit). */
  dir?: P2;
}

export interface Landmark {
  kind: LandmarkKind;
  /** The land it occupies (a whole block), held as one lot. */
  site: Ring;
  /** Surface car parks; the renderer stripes them clear of the buildings. */
  parking: Ring[];
  /** Direction the parking aisles and the buildings run (unit vector). */
  dir: P2;
  /** Fields and plazas. */
  ground: LandmarkGround[];
  /** Index of its lot in city.parcels. */
  parcel: number;
  /** Where its label goes. */
  x: number;
  y: number;
  /** Drives within the site (a cemetery's), as centrelines. */
  paths?: { path: P2[]; widthM: number }[];
}

/** Smallest town with a mall, people. */
export const MALL_MIN_POPULATION = 25_000;
/** A mall stands within this distance of a freeway exit, metres. */
const MALL_EXIT_REACH_M = 1500;
const MALL_BLOCK_MIN_M2 = 50_000;
/** Gross floor area of the smallest (community) mall, m². */
const MALL_MIN_GFA_M2 = 25_000;
const MALL_BLOCK_MAX_M2 = 450_000;
/** Depth of the concourse with its in-line shops, and of an anchor store, metres. */
const CONCOURSE_DEPTH_M = 80;
const ANCHOR_W_M = 70, ANCHOR_D_M = 110;
/** Buildings keep this far inside the block (fire lane and perimeter drive), metres. */
const MALL_MARGIN_M = 15;
/** Zones a mall may replace: not downtown, parks, the railway or the airport. */
const MALL_ZONES = new Set<number>([ZONE.commercial, ZONE.suburban, ZONE.resLow, ZONE.resHigh, ZONE.mixed, ZONE.rural, ZONE.industrial]);

export interface LandmarkSites {
  landmarks: Landmark[];
  parcels: Parcel[];
  buildings: Building[];
}

/** A landmark laid out on a block, before its lot index is known. */
export interface Plan {
  kind: LandmarkKind;
  parts: { ring: Ring; heightM: number; floors: number; kind: Building["kind"]; roof?: Building["roof"]; extra?: Partial<Building> }[];
  parking: Ring[];
  ground: LandmarkGround[];
  dir: P2;
  label: P2;
  zone: number;
  paths?: { path: P2[]; widthM: number }[];
}

interface Candidate { b: Block; score: number }

/** What siteLandmarks offers a later siting pass (see `more`). */
export interface SiteApi {
  /** Free blocks of the size given whose lots are at least `share` of the zones given; `anywhere`
   * takes in the ground kept off otherwise (a European old town). */
  blocksFor: (minM2: number, maxM2: number, zones: Set<number>, share?: number, anywhere?: boolean) => Block[];
  /** The zone holding most of a block's lot area. */
  zoneOf: (b: Block) => number;
  /** Takes a block for a landmark laid out on it. */
  claim: (b: Block, plan: Plan) => void;
  /** Whether lot i is still free for a single-lot landmark. */
  lotFree: (i: number) => boolean;
  /** Takes lot i for a landmark laid out on it (its zone is kept). */
  claimLot: (i: number, plan: Plan) => void;
}

/** Sites the town's block landmarks (a mall by a freeway exit; a stadium or an arena; a
 * performing arts centre downtown), each on a block of its own, and replaces those blocks' lots. */
export function siteLandmarks(
  blocks: Block[], parcels: Parcel[], interchanges: Interchange[], params: CityParams, centre: P2, rng: (name: string) => Rng,
  /** For a power plant: how a spot suits one (lower is better: near water or the railway), and
   * what it is near. */
  plantSite: (p: P2) => { score: number; water: boolean; rail: boolean; edgeM: number } = () => ({ score: 0, water: false, rail: false, edgeM: 0 }),
  /** More block landmarks sited after these (schools), given the free blocks. */
  more?: (site: SiteApi) => void,
  /** Ground no landmark takes a block of (a European old town). */
  keepOff?: (p: P2) => boolean,
): LandmarkSites {
  const byBlock = new Map<number, number[]>();
  parcels.forEach((p, i) => {
    if (!byBlock.has(p.block)) byBlock.set(p.block, []);
    byBlock.get(p.block)!.push(i);
  });
  const used = new Set<number>(), euro = isEuro(params);
  /** Blocks of the right size whose lots are mostly in the given zones. */
  const blocksFor = (minM2: number, maxM2: number, zones: Set<number>, share = 0.8, anywhere = false) => blocks.filter((b) => {
    if (!anywhere && keepOff?.(ringCentroid(b.outer))) return false;
    if (b.edge || used.has(b.id) || lotBlocks.has(b.id) || b.areaM2 < minM2 || b.areaM2 > maxM2) return false;
    const lots = byBlock.get(b.id) ?? [];
    if (!lots.length) return false;
    const area = lots.reduce((s, i) => s + parcels[i].areaM2, 0);
    const ok = lots.filter((i) => zones.has(parcels[i].zone)).reduce((s, i) => s + parcels[i].areaM2, 0);
    return ok >= share * area;
  });
  const fromCentre = (b: Block) => { const c = ringCentroid(b.outer); return M.hypot(c[0] - centre[0], c[1] - centre[1]); };
  const plans: { b: Block; plan: Plan }[] = [];
  /** Landmarks on a single existing lot (a fire station), by lot index, and the blocks they are in. */
  const lotPlans: { lot: number; plan: Plan }[] = [];
  const lotBlocks = new Set<number>();
  const place = (cands: Candidate[], lay: (b: Block) => Plan | null) => {
    cands.sort((p, q) => p.score - q.score || p.b.id - q.b.id);
    for (const { b } of cands) {
      const plan = lay(b);
      if (!plan) continue;
      used.add(b.id);
      plans.push({ b, plan });
      return;
    }
  };

  // Mall: by a freeway exit (where traffic comes off: the ramp ends on the cross street).
  const exits: P2[] = interchanges.filter((ic) => ic.kind !== "cloverleaf").flatMap((ic) => ic.ramps.map((r) => r[r.length - 1]));
  // (A town whose highways only meet each other has it near where they do.)
  if (!exits.length && !isEuro(params)) exits.push(...interchanges.map((ic): P2 => [ic.x, ic.y]));
  if (params.population >= MALL_MIN_POPULATION && exits.length && allows(params, "mall") && !isEuro(params)) {
    const target = Math.min(55_000, Math.max(25_000, 0.5 * params.population));
    const r = rng("mall");
    const byExit = (min: number, max: number) => blocksFor(min, max, MALL_ZONES).map((b) => {
      const c = ringCentroid(b.outer);
      return { b, score: Math.min(...exits.map((e) => M.hypot(e[0] - c[0], e[1] - c[1]))) };
    });
    // A town this size has a mall: when no block by an exit holds one at full size, a smaller
    // community mall, then one a little farther from the exit, then on any block big enough
    // nearby, and at last on one anywhere.
    const tries: [number, number, number, number][] = [
      [MALL_BLOCK_MIN_M2, MALL_BLOCK_MAX_M2, MALL_EXIT_REACH_M, target],
      [MALL_BLOCK_MIN_M2, MALL_BLOCK_MAX_M2, MALL_EXIT_REACH_M, MALL_MIN_GFA_M2],
      [MALL_BLOCK_MIN_M2, MALL_BLOCK_MAX_M2, 2 * MALL_EXIT_REACH_M, MALL_MIN_GFA_M2],
      [30_000, 2 * MALL_BLOCK_MAX_M2, 3 * MALL_EXIT_REACH_M, MALL_MIN_GFA_M2],
      [30_000, 2 * MALL_BLOCK_MAX_M2, Infinity, MALL_MIN_GFA_M2],
    ];
    for (const [min, max, reach, size] of tries) {
      if (plans.some((q) => q.plan.kind === "mall")) break;
      place(byExit(min, max).filter((c) => c.score <= reach), (b) => layOutMall(b, size, r));
    }
  }

  // Stadium (60,000+) or arena (25,000+): on the edge of downtown, 0.6 to 3.5 km out.
  if (params.population >= ARENA_MIN_POPULATION && allows(params, "stadium")) {
    const stadium = params.population >= STADIUM_MIN_POPULATION;
    const r = rng("stadium");
    const [min, max] = stadium ? [60_000, 400_000] : [18_000, 200_000];
    // When no block of that kind has room, one of mixed use, and then one farther out.
    const tries: [number, number][] = euro ? [[0.8, 3500]] : [[0.8, 3500], [0.4, 3500], [0, 5000]];
    for (const [share, reach] of tries) {
      if (plans.some((q) => q.plan.kind === "stadium" || q.plan.kind === "arena")) break;
      const cands = blocksFor(min, max, VENUE_ZONES, share).map((b) => ({ b, score: fromCentre(b) }))
        .filter((c) => c.score >= 600 && c.score <= reach)
        .map((c) => ({ ...c, score: Math.abs(c.score - (stadium ? 1800 : 1000)) }));
      place(cands, (b) => (stadium ? layOutStadium(b, r) : layOutArena(b, r)));
    }
  }

  // Performing arts centre: a downtown block near the main centre.
  if (params.population >= THEATRE_MIN_POPULATION && allows(params, "theatre")) {
    const r = rng("theatre");
    const cands = blocksFor(3_500, 25_000, DOWNTOWN_ZONES, 0.6).map((b) => ({ b, score: fromCentre(b) }))
      .filter((c) => c.score >= 80 && c.score <= 900)
      .map((c) => ({ ...c, score: Math.abs(c.score - 350) }));
    place(cands, (b) => layOutTheatre(b, r));
  }

  // Power plant: on industrial land, by water (for cooling) or the railway (for coal).
  // (In a Mediterranean city only a big one has its own, on a plot no larger than it needs.)
  const plantFrom = params.med ? 60_000 : PLANT_MIN_POPULATION, [plantLo, plantHi] = params.med ? [30_000, 95_000] : [40_000, 600_000];
  if (params.population >= plantFrom && allows(params, "powerPlant")) {
    const r = rng("plant");
    const cands = blocksFor(plantLo, plantHi, PLANT_ZONES, 0.6).map((b) => {
      const at = plantSite(ringCentroid(b.outer));
      return { b, score: at.score, at };
    });
    cands.sort((p, q) => p.score - q.score || p.b.id - q.b.id);
    // Most towns make do with a gas plant. Now and then a big one has a coal plant with cooling
    // towers, by the railway at the edge of the map, a long way from the stadium.
    const venue = plans.find((q) => q.plan.kind === "stadium" || q.plan.kind === "arena")?.plan.label;
    const spare = euro ? cands : cands.filter((c) => { const p = ringCentroid(c.b.outer); return !venue || M.hypot(p[0] - venue[0], p[1] - venue[1]) > PLANT_FROM_VENUE_M; });
    const coal = euro ? cands.filter((c) => c.at.rail) : r.next() < COAL_SHARE ? spare.filter((c) => c.at.rail && c.at.edgeM < COAL_EDGE_M && fromCentre(c.b) > COAL_FROM_CENTRE_M) : [];
    const tries: [typeof cands, "coal" | "gas"][] = params.population >= COAL_MIN_POPULATION ? [[coal, "coal"], [spare, "gas"]] : [[spare, "gas"]];
    search: for (const [list, kind] of tries) {
      for (const { b, at } of list) {
        const plan = layOutPlant(b, kind, !at.water, r);
        if (!plan) continue;
        used.add(b.id);
        plans.push({ b, plan });
        break search;
      }
    }
  }

  if (more) {
    const zoneOf = (b: Block) => {
      const area = new Map<number, number>();
      for (const i of byBlock.get(b.id) ?? []) area.set(parcels[i].zone, (area.get(parcels[i].zone) ?? 0) + parcels[i].areaM2);
      return [...area].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0]?.[0] ?? ZONE.resLow;
    };
    const taken = new Set<number>();
    more({
      blocksFor, zoneOf, claim: (b, plan) => { used.add(b.id); plans.push({ b, plan }); },
      lotFree: (i) => !used.has(parcels[i].block) && !taken.has(i),
      claimLot: (i, plan) => { taken.add(i); lotBlocks.add(parcels[i].block); lotPlans.push({ lot: i, plan }); },
    });
  }

  if (!plans.length && !lotPlans.length) return { landmarks: [], parcels, buildings: [] };
  const newIndex = new Map<number, number>();
  const kept: Parcel[] = [];
  parcels.forEach((p, i) => { if (!used.has(p.block)) { newIndex.set(i, kept.length); kept.push(p); } });
  const landmarks: Landmark[] = [];
  const buildings: Building[] = [];
  for (const { b, plan } of plans) {
    const street = b.outer.flatMap((p, i): [P2, P2][] => (b.frontage[i] ? [[p, b.outer[(i + 1) % b.outer.length]]] : []));
    const parcel = kept.length;
    kept.push({
      outer: b.outer, holes: b.holes, zone: plan.zone, areaM2: b.areaM2, block: b.id, street,
      frontageM: street.reduce((s, [p, q]) => s + M.hypot(q[0] - p[0], q[1] - p[1]), 0),
    });
    for (const part of plan.parts) {
      buildings.push({
        outer: part.ring, kind: part.kind, roof: part.roof ?? "flat", floors: part.floors, heightM: part.heightM,
        residents: 0, parcel, zone: plan.zone, footprintM2: Math.abs(ringArea(part.ring)), ...part.extra,
      });
    }
    landmarks.push({ kind: plan.kind, site: b.outer, parking: plan.parking, ground: plan.ground, dir: plan.dir, parcel, x: plan.label[0], y: plan.label[1], ...(plan.paths ? { paths: plan.paths } : {}) });
  }
  for (const { lot, plan } of lotPlans) {
    const parcel = newIndex.get(lot)!;
    for (const part of plan.parts) {
      buildings.push({
        outer: part.ring, kind: part.kind, roof: part.roof ?? "flat", floors: part.floors, heightM: part.heightM,
        residents: 0, parcel, zone: kept[parcel].zone, footprintM2: Math.abs(ringArea(part.ring)), ...part.extra,
      });
    }
    landmarks.push({ kind: plan.kind, site: kept[parcel].outer, parking: plan.parking, ground: plan.ground, dir: plan.dir, parcel, x: plan.label[0], y: plan.label[1], ...(plan.paths ? { paths: plan.paths } : {}) });
  }
  return { landmarks, parcels: kept, buildings };
}

export const ARENA_MIN_POPULATION = 25_000;
export const STADIUM_MIN_POPULATION = 60_000;
export const THEATRE_MIN_POPULATION = 20_000;
const VENUE_ZONES = new Set<number>([ZONE.commercial, ZONE.mixed, ZONE.industrial, ZONE.resLow, ZONE.resHigh, ZONE.suburban, ZONE.rural]);
const DOWNTOWN_ZONES = new Set<number>([ZONE.cbd, ZONE.mixed]);

/** A frame on a block: u along its longest street side, n inward, with the block's extent. */
export function frame(b: Block, which = 0): { at: (su: number, sn: number) => P2; rect: (u0: number, u1: number, n0: number, n1: number) => Ring; u: P2; s0: number; s1: number; depth: number } | null {
  const sides = b.outer.map((p, i) => ({ a: p, b: b.outer[(i + 1) % b.outer.length], i }))
    .filter((s) => b.frontage[s.i])
    .map((s) => ({ ...s, len: M.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) }))
    .sort((p, q) => q.len - p.len);
  const s = sides[which];
  if (!s) return null;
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
  return { at, rect, u, s0, s1, depth };
}

export const fits = (b: Block, r: Ring, margin: number) => insideWithMargin(r, b.outer, margin) && b.holes.every((h) => r.every((q) => !pointInRing(q, h)));

interface Part { ring: Ring; heightM: number; floors: number; role: "anchor" | "concourse" | "court" }

/** Mall footprint in a block: the concourse faces the block's longest street side, set back so
 * most of the parking is in front, with an anchor store at each end. Shrinks to fit. */
function layOutMall(b: Block, target: number, rng: Rng): Plan | null {
  const m = layOut(b, target, rng);
  if (!m) return null;
  return {
    kind: "mall", zone: ZONE.commercial, dir: m.dir, parking: [b.outer], ground: [],
    label: ringCentroid(m.parts.find((p) => p.role === "court")!.ring),
    parts: m.parts.map((p) => ({ ring: p.ring, heightM: p.heightM, floors: p.floors, kind: "mall" as const })),
  };
}

function layOut(b: Block, target: number, rng: Rng): { parts: Part[]; dir: P2 } | null {
  const sides = b.outer.map((p, i) => ({ a: p, b: b.outer[(i + 1) % b.outer.length], i }))
    .filter((s) => b.frontage[s.i])
    .map((s) => ({ ...s, len: M.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) }))
    .sort((p, q) => q.len - p.len);
  for (const s of sides.slice(0, 5)) {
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

/* ---------------- Venues ---------------- */

/** US football field with end zones (120 × 53⅓ yd), metres. */
export const FIELD_L_M = 109.7, FIELD_W_M = 48.8;

/** Football stadium: a bowl of stands round the field, deepest along the sidelines (24 m) and
 * lower behind the end zones (12 m), with a press box above one sideline; about 20,000 to
 * 30,000 seats, as at a college or minor-league stadium. The rest of the block is parking. */
function layOutStadium(b: Block, rng: Rng): Plan | null {
  for (const which of [0, 1]) {
    const f = frame(b, which);
    if (!f) continue;
    for (const k of [1, 0.85]) {
      const ai = (FIELD_L_M / 2 + 14) * k, bi = (FIELD_W_M / 2 + 12) * k;
      const ao = ai + 34 * k, bo = bi + 34 * k;
      const cu = (f.s0 + f.s1) / 2 + rng.range(-0.1, 0.1) * (f.s1 - f.s0 - 2 * ao);
      const cn = f.depth / 2;
      if (f.s1 - f.s0 < 2 * ao + 40 || f.depth < 2 * bo + 40) continue;
      // Superellipse (exponent 4): straight sides with rounded corners, as stadium bowls are.
      const N = 32;
      const pt = (a: number, bb: number, t: number): P2 => {
        const c = M.cos(t), sn = M.sin(t);
        return f.at(cu + a * Math.sign(c) * Math.sqrt(Math.abs(c)), cn + bb * Math.sign(sn) * Math.sqrt(Math.abs(sn)));
      };
      const inner = Array.from({ length: N }, (_, i) => pt(ai, bi, (2 * Math.PI * i) / N));
      const outer = Array.from({ length: N }, (_, i) => pt(ao, bo, (2 * Math.PI * i) / N));
      if (!fits(b, outer, 15)) continue;
      const parts: Plan["parts"] = [];
      // Two tiers: a lower bowl rising from the field and an upper deck behind it, so the stands
      // step up away from the field as a raked bowl does.
      const mid = Array.from({ length: N }, (_, i) => pt((ai + ao) / 2 - 3 * k, (bi + bo) / 2 - 3 * k, (2 * Math.PI * i) / N));
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N, t = (2 * Math.PI * (i + 0.5)) / N;
        const h = 12 + 12 * M.pow(Math.abs(M.sin(t)), 1.5);
        const lo = Math.max(7, h * 0.5);
        parts.push({ ring: [inner[i], inner[j], mid[j], mid[i]], heightM: lo, floors: Math.round(lo / 4), kind: "stadium" });
        parts.push({ ring: [mid[i], mid[j], outer[j], outer[i]], heightM: h, floors: Math.round(h / 4), kind: "stadium" });
      }
      // Press box on the far sideline, above the top row.
      const pb = f.rect(cu - 30 * k, cu + 30 * k, cn + bo - 10 * k, cn + bo - 2 * k);
      parts.push({ ring: pb, heightM: 31, floors: 6, kind: "stadium" });
      return { kind: "stadium", zone: ZONE.commercial, dir: f.u, parking: [b.outer], ground: [{ ring: inner, kind: "field", dir: f.u }], label: f.at(cu, cn), parts };
    }
  }
  return null;
}

/** Indoor arena (about 8,000 to 10,000 seats): a 110 × 85 m hall with chamfered corners, 22 m
 * high, fronted by an entrance plaza; the rest of the block is parking. */
function layOutArena(b: Block, rng: Rng): Plan | null {
  for (const which of [0, 1]) {
    const f = frame(b, which);
    if (!f) continue;
    for (const k of [1, 0.85, 0.72]) {
      const L = 110 * k, D = 85 * k, c = 22 * k, plaza = 30;
      if (f.s1 - f.s0 < L + 30 || f.depth < D + plaza + 30) continue;
      const cu = (f.s0 + f.s1) / 2 + rng.range(-0.15, 0.15) * (f.s1 - f.s0 - L - 30);
      const n0 = 15 + plaza;
      const hall: Ring = [
        f.at(cu - L / 2 + c, n0), f.at(cu + L / 2 - c, n0), f.at(cu + L / 2, n0 + c), f.at(cu + L / 2, n0 + D - c),
        f.at(cu + L / 2 - c, n0 + D), f.at(cu - L / 2 + c, n0 + D), f.at(cu - L / 2, n0 + D - c), f.at(cu - L / 2, n0 + c),
      ];
      const front = f.rect(cu - L / 2, cu + L / 2, 15, n0);
      if (!fits(b, hall, 12) || !fits(b, front, 3)) continue;
      return {
        kind: "arena", zone: ZONE.commercial, dir: f.u, parking: [b.outer], ground: [{ ring: front, kind: "plaza" }],
        label: f.at(cu, n0 + D / 2), parts: [{ ring: hall, heightM: 22, floors: 4, kind: "arena" }],
      };
    }
  }
  return null;
}

/** Performing arts centre for a 2,000-seat hall: a lobby on the street, the auditorium behind it,
 * then the stage house: a fly tower over the stage (about 34 m, the tallest part, as stage houses
 * are) between lower wing and scene-dock blocks. It stands on a paved plaza. */
function layOutTheatre(b: Block, rng: Rng): Plan | null {
  for (const which of [0, 1, 2]) {
    const f = frame(b, which);
    if (!f) continue;
    for (const k of [1.2, 1, 0.85, 0.72]) {
      const set = 12, lobbyD = 16 * k, audD = 42 * k, stageD = 26 * k;
      const W = 60 * k, audW = 48 * k, stageW = 58 * k, flyW = 30 * k;
      if (f.s1 - f.s0 < W + 10 || f.depth < set + lobbyD + audD + stageD + 4) continue;
      const cu = (f.s0 + f.s1) / 2 + rng.range(-0.1, 0.1) * (f.s1 - f.s0 - W - 10);
      const n1 = set + lobbyD, n2 = n1 + audD, n3 = n2 + stageD;
      const lobby = f.rect(cu - W / 2, cu + W / 2, set, n1);
      const hall = f.rect(cu - audW / 2, cu + audW / 2, n1, n2);
      const fly = f.rect(cu - flyW / 2, cu + flyW / 2, n2, n3);
      const wingL = f.rect(cu - stageW / 2, cu - flyW / 2, n2, n3 - 4 * k);
      const wingR = f.rect(cu + flyW / 2, cu + stageW / 2, n2, n3 - 4 * k);
      if (![lobby, hall, fly, wingL, wingR].every((r) => fits(b, r, 2))) continue;
      return {
        kind: "theatre", zone: ZONE.cbd, dir: f.u, parking: [], ground: [{ ring: b.outer, kind: "plaza" }],
        label: f.at(cu, (set + n1) / 2),
        parts: [
          { ring: lobby, heightM: 12, floors: 2, kind: "theatre" },
          { ring: hall, heightM: 22, floors: 3, kind: "theatre" },
          { ring: fly, heightM: 34, floors: 4, kind: "theatre" },
          { ring: wingL, heightM: 16, floors: 3, kind: "theatre" },
          { ring: wingR, heightM: 16, floors: 3, kind: "theatre" },
        ],
      };
    }
  }
  return null;
}

/* ---------------- Parking garages ---------------- */

export const GARAGE_MIN_POPULATION = 25_000;
const GARAGE_SPACING_M = 180;
const GARAGE_DECK_M = 3.1;

/** Turns a few downtown office lots of garage size into parking garages, near the core but off
 * its highest-value land (where the towers are). Their few residents are housed
 * elsewhere (homes.ts). */
export function addGarages(buildings: Building[], parcels: Parcel[], t: Terrain, d: DensityField, params: CityParams, rng: Rng): void {
  if (params.population < GARAGE_MIN_POPULATION || !allows(params, "garages")) return;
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
    if (picked.some((q) => { const c = ringCentroid(q.outer); return M.hypot(c[0] - x, c[1] - y) < GARAGE_SPACING_M; })) continue;
    picked.push(b);
  }
  for (const b of picked) {
    b.residents = 0;
    b.kind = "garage";
    b.floors = rng.int(4, 7);
    b.heightM = b.floors * GARAGE_DECK_M + 1.1; // parapet wall on the roof deck
  }
}

/* ---------------- Neighbourhood churches ---------------- */

/** About one church with a steeple per 4,000 people (the US has a congregation per 1,000 or so,
 * but most meet in plain buildings), spread through the neighbourhoods at least 450 m apart. */
const PEOPLE_PER_CHURCH = 4_000;
const CHURCH_SPACING_M = 450;
/** American towns: every congregation with a building of its own, some 1,150 people each, often two or
 * three of them within a few blocks. */
const US_PEOPLE_PER_CHURCH = 1_150, US_CHURCH_SPACING_M = 160;

/** Replaces some houses on roomy residential lots with a church: a gabled nave set end-on to the
 * street behind a square tower with a spire. The house's residents are housed elsewhere (homes.ts). */
export function addChurches(buildings: Building[], parcels: Parcel[], params: CityParams, rng: Rng): Building[] {
  if (!allows(params, "churches")) return buildings;
  const us = !params.euro, spacing = us ? US_CHURCH_SPACING_M : CHURCH_SPACING_M;
  const want = Math.max(1, Math.round(params.population / (us ? US_PEOPLE_PER_CHURCH : PEOPLE_PER_CHURCH)));
  const homes = new Set<number>([ZONE.resLow, ZONE.suburban, ZONE.resHigh]);
  const cand = buildings
    .map((b, i) => ({ b, i, r: rng.next() }))
    .filter(({ b }) => (b.kind === "house" || b.kind === "apartment") && homes.has(b.zone) && parcels[b.parcel].areaM2 >= (us ? 560 : 800))
    .sort((p, q) => p.r - q.r);
  const placed: P2[] = [];
  const drop = new Set<number>();
  const add: Building[] = [];
  for (const { b, i } of cand) {
    if (placed.length >= want) break;
    const lot = parcels[b.parcel];
    const c = ringCentroid(lot.outer);
    if (placed.some((q) => M.hypot(q[0] - c[0], q[1] - c[1]) < spacing)) continue;
    const plan = churchOn(lot) ?? (us ? villageChurchOn(lot) : null);
    if (!plan) continue;
    placed.push(c);
    drop.add(i);
    const base = { residents: 0, parcel: b.parcel, zone: b.zone };
    add.push(
      { ...base, outer: plan.nave, kind: "church", roof: "gable", floors: 3, heightM: 13, footprintM2: Math.abs(ringArea(plan.nave)) },
      { ...base, outer: plan.tower, kind: "church", roof: "hip", floors: 6, heightM: 22, footprintM2: Math.abs(ringArea(plan.tower)), pitch: 4 },
    );
  }
  return [...buildings.filter((_, k) => !drop.has(k)), ...add];
}

/** The church on a village green or in a village street, a good deal smaller: the tower towards the
 * street and the nave behind it, or the nave along the street on a shallow lot. */
export function villageChurchOn(lot: Parcel): { nave: Ring; tower: Ring } | null {
  for (const [s, L, W, T] of [[4, 18, 9, 5.5], [2.5, 14, 8, 5], [1.5, 11, 6.5, 4.5]]) for (const [a, b] of [...lot.street].sort((p, q) => M.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) - M.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]))) {
    const len = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < W + 1) continue;
    const u: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n: P2 = [-u[1], u[0]], m = len / 2;
    const at = (su: number, sn: number): P2 => [a[0] + u[0] * su + n[0] * sn, a[1] + u[1] * su + n[1] * sn];
    const rect = (u0: number, u1: number, n0: number, n1: number): Ring => [at(u0, n0), at(u1, n0), at(u1, n1), at(u0, n1)];
    for (const [tower, nave] of [
      [rect(m - T / 2, m + T / 2, s, s + T), rect(m - W / 2, m + W / 2, s + T, s + T + L)],
      [rect(m + (L - T) / 2, m + (L + T) / 2, s, s + T), rect(m - (L + T) / 2, m + (L - T) / 2, s, s + W)],
    ]) if (insideWithMargin(tower, lot.outer, 0.8) && insideWithMargin(nave, lot.outer, 0.8)) return { nave, tower };
  }
  return null;
}

export function churchOn(lot: Parcel): { nave: Ring; tower: Ring } | null {
  const fronts = lot.street.map(([a, b]) => ({ a, b, len: M.hypot(b[0] - a[0], b[1] - a[1]) })).filter((e) => e.len >= 16).sort((p, q) => q.len - p.len);
  for (const e of fronts) {
    const u: P2 = [(e.b[0] - e.a[0]) / e.len, (e.b[1] - e.a[1]) / e.len];
    const n: P2 = [-u[1], u[0]];
    const m = e.len / 2;
    const at = (su: number, sn: number): P2 => [e.a[0] + u[0] * su + n[0] * sn, e.a[1] + u[1] * su + n[1] * sn];
    const rect = (u0: number, u1: number, n0: number, n1: number): Ring => [at(u0, n0), at(u1, n0), at(u1, n1), at(u0, n1)];
    for (const L of [26, 20]) {
      const tower = rect(m - 3.5, m + 3.5, 6, 13), nave = rect(m - 7, m + 7, 13, 13 + L);
      if (insideWithMargin(tower, lot.outer, 1) && insideWithMargin(nave, lot.outer, 1)) return { nave, tower };
    }
  }
  // On a shallow lot the nave runs along the street, the tower at one end of its front.
  for (const e of fronts) {
    const u: P2 = [(e.b[0] - e.a[0]) / e.len, (e.b[1] - e.a[1]) / e.len];
    const n: P2 = [-u[1], u[0]];
    const m = e.len / 2;
    const at = (su: number, sn: number): P2 => [e.a[0] + u[0] * su + n[0] * sn, e.a[1] + u[1] * su + n[1] * sn];
    const rect = (u0: number, u1: number, n0: number, n1: number): Ring => [at(u0, n0), at(u1, n0), at(u1, n1), at(u0, n1)];
    for (const L of [24, 18]) {
      const nave = rect(m - L / 2, m + L / 2, 13, 25), tower = rect(m + L / 2 - 7, m + L / 2, 6, 13);
      if (insideWithMargin(tower, lot.outer, 1) && insideWithMargin(nave, lot.outer, 1)) return { nave, tower };
    }
  }
  return null;
}

/* ---------------- Plaza trees ---------------- */

/** A row of trees round each landmark plaza, set in from its edge and clear of the buildings. */
export function plazaTrees(landmarks: Landmark[], buildings: Building[], rng: Rng): Tree[] {
  const trees: Tree[] = [];
  const INSET = 6, STEP = 9, CLEAR = 7;
  for (const l of landmarks) {
    const parts = buildings.filter((b) => b.parcel === l.parcel);
    for (const g of l.ground) {
      if (g.kind !== "plaza") continue;
      const sign = ringArea(g.ring) > 0 ? 1 : -1;
      for (let i = 0; i < g.ring.length; i++) {
        const a = g.ring[i], b = g.ring[(i + 1) % g.ring.length];
        const len = M.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 2 * INSET + 1) continue;
        const u: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n: P2 = [-u[1] * sign, u[0] * sign];
        const count = Math.floor((len - 2 * INSET) / STEP);
        const s0 = (len - count * STEP) / 2;
        for (let k = 0; k <= count; k++) {
          const s = s0 + k * STEP;
          const p: P2 = [a[0] + u[0] * s + n[0] * INSET, a[1] + u[1] * s + n[1] * INSET];
          if (!pointInRing(p, g.ring)) continue;
          if (parts.some((q) => pointInRing(p, q.outer) || q.outer.some((c, j) => distToSegment(p, c, q.outer[(j + 1) % q.outer.length]) < CLEAR))) continue;
          if (trees.some((t) => M.hypot(t.x - p[0], t.y - p[1]) < STEP * 0.7)) continue;
          trees.push({ x: p[0], y: p[1], r: rng.range(2.4, 3.4), h: rng.range(7, 10), kind: "deciduous" });
        }
      }
    }
  }
  return trees;
}

/* ---------------- Power plant ---------------- */

export const PLANT_MIN_POPULATION = 30_000;
const COAL_MIN_POPULATION = 60_000;
/** Share of the bigger American cities with a coal plant, how near the edge of the map and how far from
 * the centre it stands, and how far any plant keeps from the stadium, m. */
const COAL_SHARE = 0.25, COAL_EDGE_M = 900, COAL_FROM_CENTRE_M = 2200, PLANT_FROM_VENUE_M = 700;
const PLANT_ZONES = new Set<number>([ZONE.industrial, ZONE.rural]);

/** A power station laid out along the block's longest street side. Gas: a combined-cycle plant
 * (turbine hall, two heat-recovery boilers with 60 m stacks, tanks, and a bank of mechanical-draft
 * cooling cells unless it draws cooling water from a river or lake). Coal: a 60 m boiler house
 * behind the turbine hall, a 150 m tapering chimney, the coal pile by the tracks, and two
 * hyperbolic cooling towers about 110 m high. Both have a substation yard on the street. */
function layOutPlant(b: Block, kind: "gas" | "coal", cooling: boolean, rng: Rng): Plan | null {
  const GREY = 0x8e9399;
  for (const which of [0, 1, 2]) {
    const f = frame(b, which);
    if (!f) continue;
    const span = f.s1 - f.s0;
    const need = kind === "coal" ? 330 : cooling ? 260 : 190;
    if (span < need + 30) continue;
    for (const k of [0.5, 0.3, 0.7, 0.15, 0.85]) {
      const s0 = f.s0 + 15 + k * (span - need - 30);
      const box = (a0: number, a1: number, n0: number, n1: number) => f.rect(s0 + a0, s0 + a1, n0, n1);
      const round = (sa: number, nb: number, r: number, n = 20): Ring => Array.from({ length: n }, (_, i) => {
        const t = (2 * Math.PI * i) / n;
        return f.at(s0 + sa + r * M.cos(t), nb + r * M.sin(t));
      });
      const parts: Plan["parts"] = [];
      const ground: LandmarkGround[] = [];
      // Substation on the street, transformers in a row.
      const yard = box(0, 55, 15, 60);
      ground.push({ ring: yard, kind: "yard" });
      for (let j = 0; j < 3; j++) parts.push({ ring: box(8 + j * 16, 16 + j * 16, 32, 38), heightM: 6, floors: 1, kind: "plant" });
      if (kind === "gas") {
        parts.push({ ring: box(70, 150, 20, 52), heightM: 24, floors: 3, kind: "plant", extra: { roofHex: GREY } });
        parts.push({ ring: box(75, 105, 62, 76), heightM: 30, floors: 1, kind: "plant" }, { ring: box(115, 145, 62, 76), heightM: 30, floors: 1, kind: "plant" });
        parts.push({ ring: round(90, 86, 3.5), heightM: 60, floors: 1, kind: "chimney", extra: { topScale: 0.85 } });
        parts.push({ ring: round(130, 86, 3.5), heightM: 60, floors: 1, kind: "chimney", extra: { topScale: 0.85 } });
        parts.push({ ring: round(170, 30, 9), heightM: 13, floors: 1, kind: "plant", extra: { roofHex: 0xd9dadb } });
        parts.push({ ring: round(170, 56, 9), heightM: 13, floors: 1, kind: "plant", extra: { roofHex: 0xd9dadb } });
        if (cooling) parts.push({ ring: box(195, 255, 20, 42), heightM: 15, floors: 1, kind: "plant", extra: { roofHex: 0x5d646b } });
      } else {
        parts.push({ ring: box(70, 170, 15, 45), heightM: 30, floors: 4, kind: "plant", extra: { roofHex: GREY } });
        parts.push({ ring: box(80, 140, 45, 95), heightM: 62, floors: 6, kind: "plant" });
        parts.push({ ring: round(165, 80, 9, 24), heightM: 150, floors: 1, kind: "chimney", extra: { topScale: 0.55 } });
        ground.push({ ring: box(70, 175, 110, 165), kind: "coal" });
        // Hyperbolic towers: a waist two-thirds of the way up, flaring a little to the lip.
        // Radius against height (fractions of the base radius): a hyperboloid, its throat at 80%.
        const PROFILE: [number, number][] = [[0, 1], [0.28, 0.8], [0.55, 0.67], [0.8, 0.6], [1, 0.64]];
        for (const sa of [235, 310]) {
          const R = 36, H = 108;
          for (let j = 0; j + 1 < PROFILE.length; j++) {
            const [z0, r0] = PROFILE[j], [z1, r1] = PROFILE[j + 1];
            const lip = j + 2 === PROFILE.length ? { roofHex: 0x3b3f42 } : {}; // looking down into the open top
            parts.push({ ring: round(sa, 70, R * r0, 28), heightM: H * z1, floors: 1, kind: "plant", extra: { baseM: H * z0, topScale: r1 / r0, ...lip } });
          }
        }
      }
      // Every part on the block, clear of the edge; the stacked tower tops sit on their bases.
      if (!parts.every((p) => fits(b, p.ring, 8)) || !ground.every((g) => fits(b, g.ring, 4))) continue;
      void rng;
      const hall = parts[3];
      return { kind: "plant", zone: ZONE.industrial, dir: f.u, parking: [], ground, label: ringCentroid(hall.ring), parts };
    }
  }
  return null;
}

/* ---------------- Factories ---------------- */

/** Gives some of the industrial sheds a sawtooth (north-light) roof, as on older factories and
 * workshops, and puts a chimney beside some of the bigger ones, `most` at the most. */
export function addFactories(buildings: Building[], parcels: Parcel[], rng: Rng, most = Infinity): Building[] {
  const out: Building[] = [];
  let chimneys = 0;
  for (const b of buildings) {
    out.push(b);
    if (b.kind !== "industrial" || b.outer.length !== 4 || b.footprintM2 < 1200) continue;
    const sides = [0, 1].map((k) => M.hypot(b.outer[k + 1][0] - b.outer[k][0], b.outer[k + 1][1] - b.outer[k][1]));
    if (Math.min(...sides) < 20) continue;
    const r = rng.next();
    if (r < 0.4) b.roof = "sawtooth";
    if (b.footprintM2 < 2000 || rng.next() > 0.3 || chimneys >= most) continue;
    // A round chimney a few metres off one corner, inside the lot.
    const lot = parcels[b.parcel];
    const c = ringCentroid(b.outer);
    const rad = rng.range(1.6, 2.4);
    for (const k of [0, 1, 2, 3]) {
      const p = b.outer[k];
      const dx = p[0] - c[0], dy = p[1] - c[1], L = M.hypot(dx, dy) || 1;
      const at: P2 = [p[0] + (dx / L) * (rad + 4), p[1] + (dy / L) * (rad + 4)];
      const ring: Ring = Array.from({ length: 14 }, (_, i) => {
        const t = (2 * Math.PI * i) / 14;
        return [at[0] + rad * M.cos(t), at[1] + rad * M.sin(t)] as P2;
      });
      if (!insideWithMargin(ring, lot.outer, 1.5) || ring.some((q) => pointInRing(q, b.outer))) continue;
      const h = rng.range(25, 45);
      chimneys++;
      out.push({ outer: ring, kind: "chimney", roof: "flat", floors: 1, heightM: h, residents: 0, parcel: b.parcel, zone: b.zone, footprintM2: Math.abs(ringArea(ring)), topScale: 0.7 });
      break;
    }
  }
  return out;
}
