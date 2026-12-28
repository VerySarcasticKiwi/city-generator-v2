/** Parks and trees.
 *
 * Parks: two to six entrances spaced round the street sides, each with a pair of flower beds,
 * lead by gently winding footpaths to a hub: a paved circle with a round flower bed in small and
 * mid-sized parks, or a loop path round a pond in big ones (over 2 ha). Neighbourhood parks get a
 * playground just inside an entrance. Big parks keep patches of longer meadow grass away from the
 * paths. Trees stand in loose groves of one species each (maples, oaks, lindens, birches, pines,
 * spruces), thinner in the meadows, and flowering or coloured specimen trees (cherry, redbud,
 * copper beech, honey locust) line the paths.
 *
 * Trees elsewhere: street trees on the grass verges of residential and downtown streets every
 * 11 m (a typical US planting interval), one species along each street, kept back from junctions;
 * and one to three yard trees on each house lot, clear of the house. */

import type { Rng } from "../rng";
import type { Parcel } from "../parcels";
import type { Building } from "../buildings";
import type { RoadNetwork } from "../types";
import { Noise2D } from "../noise";
import { ZONE } from "../zoning";
import { specsOf, widestM } from "../roads/classes";
import { boundsOf, distToLine, distToRing, distToSegment, nearerThan, type P2, type Ring } from "../geom";
import { pointInRing } from "../buildings";
import { M } from "../dmath";

export type TreeSpecies =
  | "maple" | "oak" | "linden" | "birch" | "pine" | "spruce" | "blue-spruce"
  | "cherry" | "redbud" | "copper-beech" | "honey-locust"
  // Mediterranean cities (med/trees.ts).
  | "olive" | "orange" | "almond" | "holm-oak" | "stone-pine" | "cypress" | "palm" | "plane" | "oleander" | "shrub";

export interface Tree {
  x: number;
  y: number;
  /** Canopy radius, m. */
  r: number;
  /** Height to the top of the canopy, m. */
  h: number;
  kind: "deciduous" | "conifer";
  /** Set for park and street trees; drawn in that species' colour. */
  species?: TreeSpecies;
}

export type BedColor = "red" | "yellow" | "purple" | "pink" | "white" | "orange";
export interface FlowerBed {
  ring: Ring;
  color: BedColor;
}

export type PlayKind = "swings" | "slide" | "climber" | "sandpit";
export interface Playground {
  /** Safety surfacing (wood chips). */
  ring: Ring;
  items: { kind: PlayKind; ring: Ring; h: number }[];
}

export interface ParkFeatures {
  /** Footpath centrelines. */
  paths: P2[][];
  ponds: Ring[];
  /** Paved circles where paths meet. Optional so older city objects still draw. */
  plazas?: Ring[];
  beds?: FlowerBed[];
  playgrounds?: Playground[];
  /** Patches of long meadow grass. */
  meadows?: Ring[];
}

export const PATH_WIDTH_M = 3;
export const STREET_TREE_SPACING_M = 11;
/** Ponds: only parks of 4 ha or more, at most one in 2 km, and about half of those that qualify
 * (biggest parks first), so a town has a few ponds, not one in every park. */
export const POND_MIN_PARK_M2 = 40_000;
export const POND_SPACING_M = 2_000;
const POND_CHANCE = 0.5;
/** Longest pond, m (semi-axis 60 m). */
const POND_MAX_SEMI_AXIS_M = 60;
const MEADOW_MIN_PARK_M2 = 20_000;
const GROVE_SPACING_M = 9;
const ENTRANCE_APART_M = 70;
const PLAYGROUND_MIN_PARK_M2 = 4_000;
const PLAYGROUND_MAX_PARK_M2 = 250_000;

/** Size ranges by species: canopy radius and height, m (typical mature sizes, kept within 2-6 m
 * radius and 6-20 m height). */
export const SPECIES: Record<TreeSpecies, { r: [number, number]; h: [number, number]; conifer?: boolean }> = {
  maple: { r: [3.5, 6], h: [10, 16] },
  oak: { r: [4, 6], h: [10, 17] },
  linden: { r: [3, 5], h: [10, 15] },
  birch: { r: [2.2, 3.5], h: [9, 15] },
  pine: { r: [2.2, 3.5], h: [11, 19], conifer: true },
  spruce: { r: [2, 3.2], h: [10, 18], conifer: true },
  "blue-spruce": { r: [2, 3], h: [8, 14], conifer: true },
  cherry: { r: [2.5, 4], h: [6, 9] },
  redbud: { r: [2.2, 3.5], h: [6, 8.5] },
  "copper-beech": { r: [3.5, 5.5], h: [9, 14] },
  "honey-locust": { r: [3, 5], h: [8, 13] },
  olive: { r: [2, 3], h: [4, 6] },
  orange: { r: [1.7, 2.4], h: [3.6, 5] },
  almond: { r: [1.8, 2.5], h: [4, 5.5] },
  "holm-oak": { r: [3, 5], h: [7, 11] },
  "stone-pine": { r: [3.6, 5.6], h: [10, 16] },
  cypress: { r: [0.9, 1.4], h: [9, 16], conifer: true },
  palm: { r: [2.2, 3], h: [8, 13] },
  plane: { r: [3, 4.8], h: [9, 14] },
  oleander: { r: [1.2, 1.9], h: [2.2, 3.4] },
  shrub: { r: [0.8, 1.6], h: [1.2, 2.4] },
};
/** Grove species and their shares. */
const GROVE_MIX: [TreeSpecies, number][] = [["maple", 0.26], ["oak", 0.2], ["linden", 0.14], ["birch", 0.1], ["pine", 0.14], ["spruce", 0.11], ["blue-spruce", 0.05]];
/** Specimen trees along paths, two kinds per park. */
const SPECIMENS: TreeSpecies[] = ["cherry", "redbud", "copper-beech", "honey-locust"];
/** Street trees: one species per street. */
const STREET_MIX: TreeSpecies[] = ["maple", "linden", "honey-locust", "oak", "maple", "linden", "cherry"];
const BED_COLORS: BedColor[] = ["red", "yellow", "purple", "pink", "white", "orange"];

export function speciesTree(p: P2, species: TreeSpecies, rng: Rng): Tree {
  const s = SPECIES[species];
  return { x: p[0], y: p[1], r: rng.range(s.r[0], s.r[1]), h: rng.range(s.h[0], s.h[1]), kind: s.conifer ? "conifer" : "deciduous", species };
}

/** A whole-number hash of a grid cell, the same in every engine. */
function cellHash(i: number, j: number, salt: number): number {
  let h = Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(salt, 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

function pickWeighted<T>(mix: [T, number][], u: number): T {
  let acc = 0;
  for (const [v, w] of mix) if (u < (acc += w)) return v;
  return mix[mix.length - 1][0];
}

/** An ellipse of semi-axes a, b centred at c, turned by rot, with a little noise on the radius. */
function blob(c: P2, a: number, b: number, rot: number, n: number, wobble = 0, noise?: Noise2D): Ring {
  return Array.from({ length: n }, (_, k) => {
    const t = (k / n) * Math.PI * 2;
    const w = noise ? 1 + wobble * noise.noise(M.cos(t) * 1.3 + c[0] * 0.01, M.sin(t) * 1.3 + c[1] * 0.01) : 1;
    const x = a * w * M.cos(t), y = b * w * M.sin(t);
    return [c[0] + x * M.cos(rot) - y * M.sin(rot), c[1] + x * M.sin(rot) + y * M.cos(rot)] as P2;
  });
}

function rect(c: P2, u: P2, hl: number, hw: number): Ring {
  const v: P2 = [-u[1], u[0]];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [c[0] + u[0] * hl * i + v[0] * hw * j, c[1] + u[1] * hl * i + v[1] * hw * j] as P2);
}

/** `skip`: lots a landmark took (a cemetery on parkland lays out its own ground). */
export interface ParkOptions {
  playgrounds: boolean;
  ponds: boolean;
  beds: boolean;
  /** True on rivers, lakes and sea: parks on the water get a footpath along the bank. */
  shore?: (x: number, y: number) => boolean;
  /** Keeps everything off the water a park lies round (a lake is a hole in its lot). */
  lakes?: boolean;
}
const ALL_FEATURES: ParkOptions = { playgrounds: true, ponds: true, beds: true };

export function buildParks(parcels: Parcel[], rng: Rng, skip: Set<number> = new Set(), opts: ParkOptions = ALL_FEATURES): Required<ParkFeatures> & { trees: Tree[] } {
  const out: Required<ParkFeatures> & { trees: Tree[] } = { paths: [], ponds: [], plazas: [], beds: [], playgrounds: [], meadows: [], trees: [] };
  const noise = new Noise2D(rng);
  const pondParks = opts.ponds ? choosePondParks(parcels, skip, rng) : new Set<number>();
  for (const [i, lot] of parcels.entries()) {
    if (lot.zone !== ZONE.park || skip.has(i)) continue;
    if (lot.areaM2 < 3000) {
      if (!lot.street.length) plantCourtyard(lot, rng, out.trees);
      continue;
    }
    layOutPark(lot, i, rng, noise, out, { ...opts, ponds: pondParks.has(i) });
  }
  return out;
}

/** A few garden trees in a courtyard, about one per 90 m². */
function plantCourtyard(lot: Parcel, rng: Rng, trees: Tree[]): void {
  const want = Math.min(14, Math.round(lot.areaM2 / 90));
  const mine: P2[] = [];
  for (let k = 0; k < want * 6 && mine.length < want; k++) {
    const p = randomPointIn(lot.outer, rng);
    if (!p || nearerThan(p, lot.outer, 2.5) || lot.holes.some((h) => pointInRing(p, h)) || mine.some((q) => M.hypot(q[0] - p[0], q[1] - p[1]) < 5)) continue;
    mine.push(p);
    trees.push(speciesTree(p, rng.pick(["linden", "cherry", "birch", "maple"] as const), rng));
  }
}

/** The parks that get a pond: biggest first, each at least POND_SPACING_M from the last ones,
 * and only about half of those (a coin toss per park), so ponds stay a rare feature. */
function choosePondParks(parcels: Parcel[], skip: Set<number>, rng: Rng): Set<number> {
  const pick = new Set<number>();
  const at: P2[] = [];
  const cands = parcels
    .map((lot, i) => ({ lot, i }))
    .filter(({ lot, i }) => lot.zone === ZONE.park && lot.areaM2 >= POND_MIN_PARK_M2 && !skip.has(i))
    .sort((a, b) => b.lot.areaM2 - a.lot.areaM2 || a.i - b.i);
  for (const { lot, i } of cands) {
    if (rng.next() >= POND_CHANCE) continue;
    const c = interiorPoint(lot.outer).p;
    if (at.some((q) => M.hypot(q[0] - c[0], q[1] - c[1]) < POND_SPACING_M)) continue;
    pick.add(i);
    at.push(c);
  }
  return pick;
}

function layOutPark(lot: Parcel, salt: number, rng: Rng, noise: Noise2D, out: Required<ParkFeatures> & { trees: Tree[] }, opts: ParkOptions): void {
  const ring = lot.outer;
  const lakes = opts.lakes ? lot.holes : [];
  const inside = (p: P2, margin: number) => pointInRing(p, ring) && !nearerThan(p, ring, margin) && lakes.every((h) => !pointInRing(p, h) && !nearerThan(p, h, margin));
  const pole = interiorPoint(ring, lakes);
  const lotPaths: P2[][] = [];
  const beds: FlowerBed[] = [];
  const palette = [BED_COLORS[Math.floor(rng.next() * BED_COLORS.length)], BED_COLORS[Math.floor(rng.next() * BED_COLORS.length)]];
  let pond: Ring | null = null;
  let plaza: Ring | null = null;
  let hubR = 0;
  if (opts.ponds && lot.areaM2 >= POND_MIN_PARK_M2 && pole.d > 25) {
    const a = Math.min(0.12 * Math.sqrt(lot.areaM2), POND_MAX_SEMI_AXIS_M, pole.d - 15), b = a * rng.range(0.5, 0.8), rot = rng.range(0, Math.PI);
    const p = blob(pole.p, a, b, rot, 28, 0.15, noise);
    if (p.every((q) => inside(q, 6))) {
      pond = p;
      out.ponds.push(p);
      const loop = blob(pole.p, a + 6, b + 6, rot, 28, 0.15, noise);
      if (loop.every((q) => inside(q, 3))) {
        lotPaths.push([...loop, loop[0]]);
        hubR = Math.max(a, b) + 6;
        // Flower beds round the outside of the loop, along it.
        const n = 2 + Math.floor(rng.next() * 3);
        for (let k = 0; k < n; k++) {
          const j = Math.floor(((k + rng.next() * 0.5) / n) * loop.length) % loop.length;
          const q = loop[j], nx = loop[(j + 1) % loop.length];
          const tx = nx[0] - q[0], ty = nx[1] - q[1], tl = M.hypot(tx, ty) || 1;
          const ox = q[0] - pole.p[0], oy = q[1] - pole.p[1], ol = M.hypot(ox, oy) || 1;
          const c: P2 = [q[0] + (ox / ol) * (PATH_WIDTH_M / 2 + 3), q[1] + (oy / ol) * (PATH_WIDTH_M / 2 + 3)];
          const bed = blob(c, rng.range(4, 6.5), rng.range(1.6, 2.2), M.atan2(ty / tl, tx / tl), 14);
          if (bed.every((v) => inside(v, 2))) beds.push({ ring: bed, color: palette[k % 2] });
        }
      }
    }
  }
  if (!pond) {
    // A paved hub where the paths meet, with a round bed in the middle.
    const pr = Math.min(12, Math.max(6, Math.sqrt(lot.areaM2) / 14));
    if (pole.d > pr + 8) {
      plaza = blob(pole.p, pr, pr, 0, 24);
      out.plazas.push(plaza);
      hubR = pr;
      beds.push({ ring: blob(pole.p, pr * 0.4, pr * 0.4, 0, 18), color: palette[0] });
    }
  }

  // Entrances: midpoints of the longest street sides first, at least 70 m apart.
  const maxEntrances = Math.max(2, Math.min(6, Math.round(Math.sqrt(lot.areaM2) / 60)));
  const sides = lot.street
    .map(([s0, s1]) => ({ s0, s1, L: M.hypot(s1[0] - s0[0], s1[1] - s0[1]) }))
    .filter((e) => e.L >= 20)
    .sort((a, b) => b.L - a.L);
  const entrances: { start: P2; inward: P2; along: P2 }[] = [];
  for (const { s0, s1, L } of sides) {
    if (entrances.length >= maxEntrances) break;
    const m: P2 = [(s0[0] + s1[0]) / 2, (s0[1] + s1[1]) / 2];
    if (entrances.some((e) => M.hypot(e.start[0] - m[0], e.start[1] - m[1]) < ENTRANCE_APART_M)) continue;
    const along: P2 = [(s1[0] - s0[0]) / L, (s1[1] - s0[1]) / L];
    const inward: P2 = [-along[1], along[0]]; // lot rings are counter-clockwise
    entrances.push({ start: [m[0] + inward[0], m[1] + inward[1]], inward, along });
  }

  // Winding footpaths from each entrance to the hub (or to the pond loop).
  const used: typeof entrances = [];
  for (const en of entrances) {
    const { start } = en;
    let end = pole.p;
    const dx = start[0] - pole.p[0], dy = start[1] - pole.p[1], d = M.hypot(dx, dy);
    if (hubR) {
      if (d <= hubR + 5) continue;
      end = [pole.p[0] + (dx / d) * (hubR - 1), pole.p[1] + (dy / d) * (hubR - 1)];
    }
    const ex = end[0] - start[0], ey = end[1] - start[1];
    // An S or a C: two control points pushed sideways by different amounts.
    const b1 = rng.range(-0.3, 0.3), b2 = rng.range(-0.3, 0.3);
    // Leave the street square on, then wander.
    const c1: P2 = [start[0] + en.inward[0] * d * 0.3 - ey * b1 * 0.5, start[1] + en.inward[1] * d * 0.3 + ex * b1 * 0.5];
    const c2: P2 = [start[0] + ex * 0.66 - ey * b2, start[1] + ey * 0.66 + ex * b2];
    const curve = Array.from({ length: 17 }, (_, k) => {
      const t = k / 16, u = 1 - t;
      return [
        u * u * u * start[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * end[0],
        u * u * u * start[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * end[1],
      ] as P2;
    });
    const ok = curve.slice(1).every((q) => inside(q, 2)) && (!pond || curve.every((q) => !pointInRing(q, pond!)));
    if (!ok) continue;
    lotPaths.push(curve);
    used.push(en);
    // A pair of beds flanking the entrance.
    for (const side of [1, -1]) {
      const c: P2 = [start[0] + en.inward[0] * 7 + en.along[0] * side * (PATH_WIDTH_M / 2 + 2.6), start[1] + en.inward[1] * 7 + en.along[1] * side * (PATH_WIDTH_M / 2 + 2.6)];
      const bed = blob(c, 2, 4, M.atan2(en.along[1], en.along[0]), 14);
      if (bed.every((v) => inside(v, 1.5))) beds.push({ ring: bed, color: palette[1] });
    }
  }
  if (opts.shore) lotPaths.push(...bankPaths(lot, opts.shore, inside, pond, hubR ? pole.p : null, lotPaths));
  out.paths.push(...lotPaths);
  const pathBoxes = lotPaths.map(boundsOf);
  const nearPath = (p: P2, clear: number) => lotPaths.some((path, k) => {
    const m = PATH_WIDTH_M / 2 + clear, b = pathBoxes[k];
    return p[0] > b[0] - m && p[1] > b[1] - m && p[0] < b[2] + m && p[1] < b[3] + m && polylineDistance(p, path) < m;
  });
  const ringClear = (r: Ring, clear: number) => r.every((v) => !nearPath(v, clear)) && !lotPaths.some((path) => path.some((v) => pointInRing(v, r)));
  const goodBeds = opts.beds ? beds.filter((b) => ringClear(b.ring, 0.3)) : [];
  out.beds.push(...goodBeds);

  // A playground just inside an entrance, beside its path.
  let play: Playground | null = null;
  if (opts.playgrounds && lot.areaM2 >= PLAYGROUND_MIN_PARK_M2 && lot.areaM2 <= PLAYGROUND_MAX_PARK_M2) {
    search: for (const en of used.length ? used : entrances) {
      for (const side of [1, -1]) for (const depth of [20, 30]) {
        const c: P2 = [en.start[0] + en.inward[0] * depth + en.along[0] * side * 17, en.start[1] + en.inward[1] * depth + en.along[1] * side * 17];
        const surface = rect(c, en.along, 11, 8);
        if (!surface.every((v) => inside(v, 3)) || !inside(c, 8) || !ringClear(surface, 2)) continue;
        if (pond && surface.some((v) => pointInRing(v, pond!) || edgeDistance(v, pond!) < 4)) continue;
        if (goodBeds.some((b) => b.ring.some((v) => pointInRing(v, surface)))) continue;
        const at = (x: number, y: number): P2 => [c[0] + en.along[0] * x - en.along[1] * y, c[1] + en.along[1] * x + en.along[0] * y];
        const u = en.along;
        play = {
          ring: surface,
          items: [
            { kind: "swings", ring: rect(at(-5, 4.5), u, 3.5, 0.6), h: 2.4 },
            { kind: "slide", ring: rect(at(5, 4), u, 0.6, 2.8), h: 2.2 },
            { kind: "climber", ring: rect(at(4.5, -3.5), u, 2.2, 2.2), h: 2.6 },
            { kind: "sandpit", ring: rect(at(-5, -3.5), u, 2.5, 2), h: 0.3 },
          ],
        };
        out.playgrounds.push(play);
        break search;
      }
    }
  }

  // Meadows: patches of long grass in big parks, well away from the paths.
  const meadows: Ring[] = [];
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  if (lot.areaM2 >= MEADOW_MIN_PARK_M2) {
    for (let y = Math.min(...ys) + 18; y < Math.max(...ys); y += 34) {
      for (let x = Math.min(...xs) + 18; x < Math.max(...xs); x += 34) {
        const c: P2 = [x + rng.range(-8, 8), y + rng.range(-8, 8)];
        if (noise.fbm(c[0] / 160 + 7.3, c[1] / 160 - 2.1, 2) < 0.05) continue;
        if (!inside(c, 14) || nearPath(c, 14)) continue;
        if (pond && (pointInRing(c, pond) || edgeDistance(c, pond) < 14)) continue;
        if (play && edgeDistance(c, play.ring) < 20) continue;
        const m = blob(c, rng.range(13, 20), rng.range(10, 16), rng.range(0, Math.PI), 16, 0.2, noise);
        if (m.every((v) => inside(v, 3) && !nearPath(v, 3) && (!pond || !pointInRing(v, pond)))) meadows.push(m);
      }
    }
    out.meadows.push(...meadows);
  }

  // Trees: groves of one species each, thinner in the meadows.
  const t0 = out.trees.length;
  const keepOut = (p: P2, clear: number) =>
    (pond && (pointInRing(p, pond) || edgeDistance(p, pond) < 5)) ||
    (plaza && (pointInRing(p, plaza) || edgeDistance(p, plaza) < clear)) ||
    (play && (pointInRing(p, play.ring) || edgeDistance(p, play.ring) < clear + 1)) ||
    goodBeds.some((b) => pointInRing(p, b.ring) || nearerThan(p, b.ring, 1.5));
  for (let y = Math.min(...ys); y < Math.max(...ys); y += GROVE_SPACING_M) {
    for (let x = Math.min(...xs); x < Math.max(...xs); x += GROVE_SPACING_M) {
      const p: P2 = [x + rng.range(-3, 3), y + rng.range(-3, 3)];
      const keep = 0.5 + 0.5 * noise.fbm(p[0] / 120, p[1] / 120, 2);
      if (rng.next() > keep * 0.9) continue;
      if (!inside(p, 3) || keepOut(p, 3) || nearPath(p, 3)) continue;
      if (meadows.some((m) => pointInRing(p, m)) && rng.next() < 0.75) continue;
      const species = pickWeighted(GROVE_MIX, cellHash(Math.floor(p[0] / 55), Math.floor(p[1] / 55), salt));
      out.trees.push(speciesTree(p, species, rng));
    }
  }
  // Trees so far by 8 m cell, so a specimen tree is only compared with its neighbours.
  const cells = new Map<number, Tree[]>();
  const cellOf = (x: number, y: number) => Math.floor(x / 8) * 100_003 + Math.floor(y / 8);
  let filed = t0;
  const crowded = (p: P2): boolean => {
    for (; filed < out.trees.length; filed++) {
      const t = out.trees[filed], k = cellOf(t.x, t.y);
      const list = cells.get(k);
      if (list) list.push(t); else cells.set(k, [t]);
    }
    for (let i = -8; i <= 8; i += 8) for (let j = -8; j <= 8; j += 8) {
      if (cells.get(cellOf(p[0] + i, p[1] + j))?.some((t) => M.hypot(t.x - p[0], t.y - p[1]) < 4)) return true;
    }
    return false;
  };
  // Specimen trees along the paths: flowering cherries and redbuds, copper beeches, golden locusts.
  const specimens = [SPECIMENS[salt % SPECIMENS.length], SPECIMENS[(salt + 1 + (salt >> 2)) % SPECIMENS.length]];
  lotPaths.forEach((path, pi) => {
    const species = specimens[pi % 2];
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k], b = path[k + 1];
      const L = M.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) continue;
      for (let s = rng.range(0, 14); s < L; s += 14) {
        for (const side of [1, -1]) {
          if (rng.next() < 0.5) continue;
          const off = PATH_WIDTH_M / 2 + 4;
          const p: P2 = [a[0] + ((b[0] - a[0]) / L) * s - ((b[1] - a[1]) / L) * off * side, a[1] + ((b[1] - a[1]) / L) * s + ((b[0] - a[0]) / L) * off * side];
          if (!inside(p, 3) || keepOut(p, 3) || nearPath(p, 2.5)) continue;
          if (crowded(p)) continue;
          out.trees.push(speciesTree(p, species, rng));
        }
      }
    }
  });
}

/** Street trees on residential and downtown verges, and yard trees on house lots. */
export function buildCityTrees(
  roads: RoadNetwork, parcels: Parcel[], buildings: Building[], zoneAt: (x: number, y: number) => number, rng: Rng,
): Tree[] {
  const trees: Tree[] = [];
  const deg = new Uint16Array(roads.nodes.length);
  for (const e of roads.edges) { deg[e.a]++; deg[e.b]++; }
  const junctions = new Map<string, P2[]>();
  const key = (x: number, y: number) => `${Math.floor(x / 50)},${Math.floor(y / 50)}`;
  roads.nodes.forEach((n, k) => {
    if (deg[k] === 2) return;
    const kk = key(n.x, n.y);
    if (!junctions.has(kk)) junctions.set(kk, []);
    junctions.get(kk)!.push([n.x, n.y]);
  });
  const nearJunction = (p: P2, r: number) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const q of junctions.get(`${Math.floor(p[0] / 50) + i},${Math.floor(p[1] / 50) + j}`) ?? []) if (M.hypot(p[0] - q[0], p[1] - q[1]) < r) return true;
    }
    return false;
  };
  // Road edges by 50 m cell, to keep every trunk off the pavement of any road, not just its own.
  const edgeCells = new Map<string, number[]>();
  roads.edges.forEach((e, k) => {
    const A = roads.nodes[e.a], B = roads.nodes[e.b];
    for (let i = Math.floor((Math.min(A.x, B.x) - 20) / 50); i <= Math.floor((Math.max(A.x, B.x) + 20) / 50); i++)
      for (let j = Math.floor((Math.min(A.y, B.y) - 20) / 50); j <= Math.floor((Math.max(A.y, B.y) + 20) / 50); j++) {
        const kk = `${i},${j}`;
        if (!edgeCells.has(kk)) edgeCells.set(kk, []);
        edgeCells.get(kk)!.push(k);
      }
  });
  const onPavement = (p: P2) => {
    for (const k of edgeCells.get(key(p[0], p[1])) ?? []) {
      const e = roads.edges[k], A = roads.nodes[e.a], B = roads.nodes[e.b];
      if (distToSegment(p, [A.x, A.y], [B.x, B.y]) < widestM(e.cls, !!roads.euro) / 2 + 0.5) return true;
    }
    return false;
  };
  const leafy = new Set<number>([ZONE.resLow, ZONE.suburban, ZONE.resHigh, ZONE.mixed, ZONE.cbd]);
  const offset = specsOf(roads).local.pavementM / 2 + (roads.euro ? 0.6 : 0.75); // middle of the verge
  for (const e of roads.edges) {
    if (e.cls !== "local" || e.bridge) continue;
    const A = roads.nodes[e.a], B = roads.nodes[e.b];
    const L = M.hypot(B.x - A.x, B.y - A.y);
    if (L < 8) continue;
    const ux = (B.x - A.x) / L, uy = (B.y - A.y) / L;
    // Phase along the edge so trees continue evenly through plain nodes.
    for (let s = (STREET_TREE_SPACING_M - ((A.x * ux + A.y * uy) % STREET_TREE_SPACING_M) + STREET_TREE_SPACING_M) % STREET_TREE_SPACING_M; s < L; s += STREET_TREE_SPACING_M) {
      for (const side of [1, -1]) {
        const p: P2 = [A.x + ux * s - uy * offset * side, A.y + uy * s + ux * offset * side];
        if (!leafy.has(zoneAt(p[0], p[1])) || nearJunction(p, 16) || rng.next() < 0.15 || onPavement(p)) continue;
        const species = STREET_MIX[Math.floor(cellHash(e.a, e.b, 7) * STREET_MIX.length)];
        trees.push({ ...tree(p, rng), kind: "deciduous", r: rng.range(2, 3.2), h: rng.range(6, 10), species });
      }
    }
  }
  for (const b of buildings) {
    if (b.kind !== "house" && b.kind !== "farm") continue;
    const lot = parcels[b.parcel].outer;
    const n = 1 + Math.floor(rng.next() * 3);
    for (let k = 0, placed = 0; k < 8 && placed < n; k++) {
      const p = randomPointIn(lot, rng);
      if (!p || edgeDistance(p, lot) < 2 || pointInRing(p, b.outer) || edgeDistance(p, b.outer) < 3.5) continue;
      trees.push(tree(p, rng));
      placed++;
    }
  }
  return trees;
}

function tree(p: P2, rng: Rng): Tree {
  const conifer = rng.next() < 0.2;
  return conifer
    ? { x: p[0], y: p[1], r: rng.range(2, 3.5), h: rng.range(10, 20), kind: "conifer" }
    : { x: p[0], y: p[1], r: rng.range(3, 6), h: rng.range(8, 16), kind: "deciduous" };
}

export function edgeDistance(p: P2, r: Ring): number {
  return distToRing(p, r);
}

export function polylineDistance(p: P2, line: P2[]): number {
  return distToLine(p, line);
}

/** Footpath along the bank, 8 m in from the water, where a park meets a river, lake or the sea
 * for 60 m or more, joined to the park's other paths (or its hub) by a short curving link. */
export const BANK_PATH_SETBACK_M = 8;
function bankPaths(
  lot: Parcel, wet: (x: number, y: number) => boolean, inside: (p: P2, margin: number) => boolean,
  pond: Ring | null, hub: P2 | null, others: P2[][],
): P2[][] {
  const r = lot.outer, n = r.length;
  // Edges with water just outside them (lot rings run counter-clockwise: outside is on the right).
  const onBank = r.map((a, k) => {
    const b = r[(k + 1) % n], len = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) return false;
    return wet((a[0] + b[0]) / 2 + ((b[1] - a[1]) / len) * 4, (a[1] + b[1]) / 2 - ((b[0] - a[0]) / len) * 4);
  });
  const start = onBank.indexOf(false);
  if (start < 0) return [];
  const runs: number[][] = [];
  let cur: number[] = [];
  for (let i = 1; i <= n; i++) {
    const k = (start + i) % n;
    if (onBank[k]) cur.push(k);
    else if (cur.length) { runs.push(cur); cur = []; }
  }
  if (cur.length) runs.push(cur);
  const out: P2[][] = [];
  for (const run of runs) {
    // Vertices of the run, each moved inland along the mean of its edges' inward normals.
    const idx = [...run, (run[run.length - 1] + 1) % n];
    const raw: P2[] = idx.map((k, j) => {
      const p = r[k];
      const ns: P2[] = [];
      for (const e of [run[Math.max(0, j - 1)], run[Math.min(run.length - 1, j)]]) {
        const a = r[e], b = r[(e + 1) % n], len = M.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        ns.push([-(b[1] - a[1]) / len, (b[0] - a[0]) / len]);
      }
      const nx = ns[0][0] + ns[1][0], ny = ns[0][1] + ns[1][1], l = M.hypot(nx, ny) || 1;
      return [p[0] + (nx / l) * BANK_PATH_SETBACK_M, p[1] + (ny / l) * BANK_PATH_SETBACK_M];
    });
    // Resample every 6 m and soften, then keep the stretches that stay well inside the park.
    const pts = smoothLine(resample(raw, 6));
    let piece: P2[] = [];
    const flush = () => {
      if (lineLength(piece) >= 50) out.push(piece);
      piece = [];
    };
    for (const p of pts) {
      if (inside(p, 3) && (!pond || (!pointInRing(p, pond) && edgeDistance(p, pond) > 6))) piece.push(p);
      else flush();
    }
    flush();
  }
  // Link each bank path to the nearest point of the other paths, or to the hub.
  const targets: P2[] = [...others.flat(), ...(hub ? [hub] : [])];
  for (const path of [...out]) {
    if (!targets.length) break;
    let best: { d: number; from: P2; to: P2 } | null = null;
    for (const from of path) for (const to of targets) {
      const d = M.hypot(to[0] - from[0], to[1] - from[1]);
      if (!best || d < best.d) best = { d, from, to };
    }
    if (!best || best.d < 4 || best.d > 160) continue;
    const { from, to } = best;
    const dx = to[0] - from[0], dy = to[1] - from[1];
    const c1: P2 = [from[0] + dx * 0.33 - dy * 0.15, from[1] + dy * 0.33 + dx * 0.15];
    const c2: P2 = [from[0] + dx * 0.66 + dy * 0.1, from[1] + dy * 0.66 - dx * 0.1];
    const link = Array.from({ length: 13 }, (_, k) => {
      const t = k / 12, u = 1 - t;
      return [
        u * u * u * from[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * to[0],
        u * u * u * from[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * to[1],
      ] as P2;
    });
    if (link.every((q) => inside(q, 2) && (!pond || !pointInRing(q, pond)))) out.push(link);
  }
  return out;
}

function resample(line: P2[], step: number): P2[] {
  const out: P2[] = [line[0]];
  let carry = 0;
  for (let k = 0; k + 1 < line.length; k++) {
    const a = line[k], b = line[k + 1], len = M.hypot(b[0] - a[0], b[1] - a[1]);
    let d = step - carry;
    while (d < len) {
      out.push([a[0] + ((b[0] - a[0]) * d) / len, a[1] + ((b[1] - a[1]) * d) / len]);
      d += step;
    }
    carry = len - (d - step);
  }
  out.push(line[line.length - 1]);
  return out;
}

function smoothLine(line: P2[]): P2[] {
  let cur = line;
  for (let it = 0; it < 3; it++) {
    cur = cur.map((p, k) => (k === 0 || k === cur.length - 1 ? p : [(cur[k - 1][0] + 2 * p[0] + cur[k + 1][0]) / 4, (cur[k - 1][1] + 2 * p[1] + cur[k + 1][1]) / 4] as P2));
  }
  return cur;
}

function lineLength(line: P2[]): number {
  let s = 0;
  for (let k = 0; k + 1 < line.length; k++) s += M.hypot(line[k + 1][0] - line[k][0], line[k + 1][1] - line[k][1]);
  return s;
}

/** Approximate pole of inaccessibility: the grid sample farthest from the boundary. */
function interiorPoint(r: Ring, holes: Ring[] = []): { p: P2; d: number } {
  const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const step = Math.max(2, Math.min(x1 - x0, y1 - y0) / 20);
  let best = { p: [(x0 + x1) / 2, (y0 + y1) / 2] as P2, d: -1 };
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) {
      const p: P2 = [x, y];
      if (!pointInRing(p, r) || holes.some((h) => pointInRing(p, h))) continue;
      const d = Math.min(edgeDistance(p, r), ...holes.map((h) => edgeDistance(p, h)));
      if (d > best.d) best = { p, d };
    }
  }
  return best;
}

function randomPointIn(r: Ring, rng: Rng): P2 | null {
  const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
  for (let k = 0; k < 6; k++) {
    const p: P2 = [rng.range(Math.min(...xs), Math.max(...xs)), rng.range(Math.min(...ys), Math.max(...ys))];
    if (pointInRing(p, r)) return p;
  }
  return null;
}

