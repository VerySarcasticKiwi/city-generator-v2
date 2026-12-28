/** District and zoning map: one zone per land cell.
 *
 * Allocation order follows how North American towns actually sort land:
 *  1. Downtown (CBD) grows outward from the main centre over the highest land values, sized to the
 *     population (about 0.2 km² for a small town up to 1 km² at 100,000 people).
 *  2. Mixed use rings downtown (250 m) and forms small main-street nodes at sub-centres.
 *  3. Industry takes flat, cheaper land near highways and working water, away from downtown,
 *     in clusters, up to the Industrial slider share.
 *  4. Parks take slopes too steep to build on, the steepest and lowest-lying land, shorelines, plus scattered
 *     neighbourhood parks, up to the Green space slider share.
 *  5. Commercial strips one lot deep along arterials, favouring busy intersections (shopping centres).
 *  0. Land the railway and airport hold (see special/transport.ts) is fixed first; industry is drawn
 *     to the tracks, as freight sidings were the reason for most US industrial districts.
 *  6. The rest is residential by density: apartments above 3,000 people/km², small-lot homes above
 *     1,200, suburbs below that. Land outside the urban footprint stays rural. */

import type { CityParams } from "../params";
import { urbanThreshold, type DensityField } from "./density";
import { slopes, distanceToWater } from "./density";
import type { Rng } from "./rng";
import { Noise2D } from "./noise";
import { MinHeap } from "./heap";
import { WATER, type Terrain } from "./terrain";
import type { RoadNetwork } from "./types";
import { boxBlur, distanceTransform, rasterizeRings, rasterizeSegments } from "./raster";
import type { Transport } from "./special/transport";
import { M } from "./dmath";

export const ZONE = {
  none: 0,
  cbd: 1,
  mixed: 2,
  resHigh: 3,
  resLow: 4,
  suburban: 5,
  commercial: 6,
  industrial: 7,
  park: 8,
  rural: 9,
  transport: 10,
  campus: 11,
} as const;
export type ZoneId = (typeof ZONE)[keyof typeof ZONE];

export const ZONE_LABELS: Record<ZoneId, string> = {
  0: "Water",
  1: "Downtown",
  2: "Mixed use",
  3: "Apartments",
  4: "Small-lot homes",
  5: "Suburbs",
  6: "Commercial",
  7: "Industrial",
  8: "Parks",
  9: "Rural",
  10: "Rail, port & airport",
  11: "University",
};

/** What the districts of a European city are called, where not the same. */
const EURO_ZONE_LABELS: Partial<Record<ZoneId, string>> = {
  1: "Business district", 2: "Shops below, homes above", 3: "Apartment blocks", 4: "Terraced houses", 5: "Detached houses", 6: "Retail park", 7: "Works & warehouses", 9: "Countryside",
};
export const zoneLabel = (z: ZoneId, euro = false): string => (euro && EURO_ZONE_LABELS[z]) || ZONE_LABELS[z];

export interface Zoning {
  zone: Uint8Array;
  /** Built-up area in km² (every zone except rural and water). */
  urbanKm2: number;
}

/** Least size of the shops-and-flats core of an extra centre, km² (about 250 m across). */
const SUB_CORE_KM2 = 0.06;

/** Within this distance of an extra centre parks are held back, and within 70% of it industry is
 * left out, m. */
const SUB_REACH_M = 400;

/** People housed on a km² of land zoned for homes, at most. */
const HOMES_PER_KM2 = 38_000;

/** Downtown area for a population, km²: a few blocks of Main Street in a town of 5,000 (about
 * 0.09 km²), about 1 km² at 100,000. */
export function cbdAreaKm2(population: number): number {
  return 0.04 + 0.96 * (population / 100_000);
}

export const DENSITY_BANDS = { resHigh: 3000, resLow: 1200 } as const;

/** Land of apartment buildings in an American town, m² for each of its people. */
const FLATS_M2_PER_PERSON = 26;

export function buildZoning(
  t: Terrain, d: DensityField, roads: RoadNetwork, params: CityParams, rng: Rng,
  transport: Pick<Transport, "reserved" | "barriers"> = { reserved: [], barriers: [] },
): Zoning {
  const { cols, rows, cellM, water } = t;
  const n = cols * rows;
  const cellKm2 = (cellM / 1000) ** 2;
  const perKm2 = 1 / cellKm2;
  const dens = new Float32Array(n);
  for (let k = 0; k < n; k++) dens[k] = d.people[k] * perKm2;
  const slope = slopes(t);
  const toWater = distanceToWater(t);
  const seg = (cls: string) =>
    rasterizeSegments(
      roads.edges.filter((e) => e.cls === cls).map((e) => [roads.nodes[e.a], roads.nodes[e.b]] as [typeof roads.nodes[0], typeof roads.nodes[0]]),
      cols, rows, cellM,
    );
  const hwy = seg("highway"), art = seg("arterial");
  const dHwy = distanceTransform((k) => hwy[k] === 1, cols, rows, cellM);
  const dArt = distanceTransform((k) => art[k] === 1 || hwy[k] === 1, cols, rows, cellM);
  // Arterial intersections: nodes where three or more arterial edges meet.
  const degree = new Map<number, number>();
  for (const e of roads.edges) if (e.cls === "arterial") for (const v of [e.a, e.b]) degree.set(v, (degree.get(v) ?? 0) + 1);
  const junction = new Uint8Array(n);
  for (const [v, deg] of degree) {
    if (deg < 3) continue;
    const p = roads.nodes[v];
    const i = Math.floor(p.x / cellM), j = Math.floor(p.y / cellM);
    if (i >= 0 && j >= 0 && i < cols && j < rows) junction[j * cols + i] = 1;
  }
  const dJunction = distanceTransform((k) => junction[k] === 1, cols, rows, cellM);

  const zone = new Uint8Array(n);
  const threshold = urbanThreshold(params.sprawl);
  const urban = (k: number) => water[k] === WATER.land && dens[k] >= threshold;
  let urbanCells = 0;
  for (let k = 0; k < n; k++) {
    if (water[k] !== WATER.land) zone[k] = ZONE.none;
    else if (!urban(k)) zone[k] = ZONE.rural;
    else urbanCells++;
  }
  const held = rasterizeRings(transport.reserved, cols, rows, cellM);
  for (let k = 0; k < n; k++) {
    if (!held[k] || water[k] !== WATER.land) continue;
    if (zone[k] === 0) urbanCells--;
    zone[k] = ZONE.transport;
  }
  const track = rasterizeSegments(transport.barriers, cols, rows, cellM);
  const dRail = distanceTransform((k) => track[k] === 1, cols, rows, cellM);
  const sample = (f: (k: number, x: number, y: number) => number) => {
    const out = new Float32Array(n);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      out[k] = f(k, (i + 0.5) * cellM, (j + 0.5) * cellM);
    }
    return out;
  };
  const free = (k: number) => urban(k) && zone[k] === 0;
  const cellAt = (x: number, y: number) => Math.min(rows - 1, Math.max(0, Math.floor(y / cellM))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(x / cellM)));

  // A crowded city needs its land for homes: the park and industry shares give way until what is
  // left can house everyone (HOMES_PER_KM2 people on a km² of flats, plus shops and downtown).
  const wanted = params.greenShare + params.industrialShare;
  const spare = Math.max(0.05, 0.86 - params.population / (HOMES_PER_KM2 * Math.max(1e-6, urbanCells * cellKm2)));
  const give = wanted > spare ? spare / wanted : 1;

  // 1. Downtown: contiguous flood over the best land value from the main centre.
  const cbdCells = Math.min(Math.round(cbdAreaKm2(params.population) / cellKm2), Math.round(urbanCells * 0.08));
  const main = cellAt(d.centres[0].x, d.centres[0].y);
  floodClaim(main, cbdCells, ZONE.cbd, (k) => -(d.landValue[k] - 0.5 * Math.min(1, slope[k] / 0.15)));

  // 2. Mixed use: a band around downtown, small cores at sub-centres, and very dense cells.
  const dCbd = distanceTransform((k) => zone[k] === ZONE.cbd, cols, rows, cellM);
  for (let k = 0; k < n; k++) if (free(k) && dCbd[k] < 250 && dens[k] >= DENSITY_BANDS.resLow) zone[k] = ZONE.mixed;
  for (const c of d.centres.slice(1)) floodClaim(cellAt(c.x, c.y), Math.max(Math.round(cbdCells * 0.3), Math.round(SUB_CORE_KM2 / cellKm2)), ZONE.mixed,
    (k) => M.hypot(((k % cols) + 0.5) * cellM - c.x, (((k / cols) | 0) + 0.5) * cellM - c.y));

  // Homes and shops gather round an extra centre: the big parks and the works keep their distance.
  const nearSub = sample((_, x, y) => {
    let s = 0;
    for (const c of d.centres.slice(1)) s = Math.max(s, 1 - M.hypot(x - c.x, y - c.y) / SUB_REACH_M);
    return s;
  });

  // 3 to 5: forced parks on unbuildable slopes, then industry, parks, commercial by score and quota.
  let forcedParks = 0;
  for (let k = 0; k < n; k++) if (free(k) && slope[k] > 0.25) { zone[k] = ZONE.park; forcedParks++; }

  const noise = new Noise2D(rng);
  const workingWater = params.water === "river" || params.water === "coast";
  // Industry never sits within 500 m of downtown (hard rule); the rest is preference.
  const indRaw = boxBlur(sample((k, x, y) =>
    Math.max(0, 1 - slope[k] / 0.05) +
    1.4 * M.exp(-dHwy[k] / 800) +
    (workingWater ? 0.6 * M.exp(-toWater[k] / 500) : 0) +
    0.8 * (1 - d.landValue[k]) +
    (transport.barriers.length ? 1.2 * M.exp(-dRail[k] / 400) : 0) -
    (dCbd[k] < 700 ? 2 : 0) +
    0.7 * noise.fbm(x / 1500, y / 1500, 2)), cols, rows, Math.max(1, Math.round(200 / cellM)));
  const indScore = indRaw.map((v, k) => (dCbd[k] < 500 || nearSub[k] > 0.3 ? -Infinity : v));
  claimTop(Math.round(params.industrialShare * give * urbanCells), ZONE.industrial, indScore);

  // Slope relative to this city's own terrain (its steepest 10%), so flat towns still put parks
  // on their bluffs; plus low-lying land (creek bottoms and floodplains are parks in most US towns).
  const landSlopes: number[] = [], landH: number[] = [];
  for (let k = 0; k < n; k++) if (urban(k)) { landSlopes.push(slope[k]); landH.push(t.heights[k]); }
  landSlopes.sort((a, b) => a - b);
  landH.sort((a, b) => a - b);
  const steep = Math.max(0.01, landSlopes[Math.floor(landSlopes.length * 0.9)] ?? 0.1);
  const hLo = landH[Math.floor(landH.length * 0.05)] ?? 0, hHi = landH[Math.floor(landH.length * 0.95)] ?? 1;
  const parkScore = boxBlur(sample((k, x, y) =>
    2 * Math.min(1, slope[k] / steep) +
    1.0 * Math.max(0, 1 - (t.heights[k] - hLo) / Math.max(1, hHi - hLo)) +
    1.5 * M.exp(-toWater[k] / 120) +
    1.2 * Math.max(0, noise.fbm(x / 500 + 50, y / 500 - 30, 3)) -
    4 * nearSub[k] - (zone[k] === ZONE.cbd ? 1 : 0)), cols, rows, Math.max(1, Math.round(60 / cellM)));
  claimTop(Math.max(0, Math.round(params.greenShare * give * urbanCells) - forcedParks), ZONE.park, parkScore);

  // Commercial is a frontage use: only the first 90 m off an arterial (one lot deep). Within that
  // strip it favours busy intersections and valuable land, varying along the road so strips break
  // up into realistic runs instead of lining every block.
  const comScore = sample((k, x, y) =>
    dArt[k] > 90 ? -Infinity :
    1.2 * M.exp(-dJunction[k] / 400) + 0.8 * d.landValue[k] + 0.9 * noise.fbm(x / 900 - 20, y / 900 + 40, 2));
  claimTop(Math.round(0.06 * urbanCells), ZONE.commercial, comScore);

  // 6. Residential by density. About half of an American town lives in flats: round downtown, along the
  // main roads and in patches further out.
  if (!params.euro) {
    const score = sample((k, x, y) => dens[k] / DENSITY_BANDS.resHigh + 0.45 * M.exp(-dArt[k] / 130) + 1.1 * noise.fbm(x / 420 + 11, y / 420 + 70, 2));
    claimTop(Math.min(Math.round((FLATS_M2_PER_PERSON * params.population) / (cellM * cellM)), Math.round(0.14 * urbanCells)), ZONE.resHigh, score);
  }
  for (let k = 0; k < n; k++) {
    if (!free(k)) continue;
    zone[k] = dens[k] >= DENSITY_BANDS.resHigh ? ZONE.resHigh : dens[k] >= DENSITY_BANDS.resLow ? ZONE.resLow : ZONE.suburban;
  }

  // Cleanup: majority filter removes speckles so districts read as coherent areas.
  // Downtown, water and rural edges are left alone so quotas and the footprint stay exact.
  const fixed = (z: number) => z === ZONE.none || z === ZONE.rural || z === ZONE.cbd || z === ZONE.transport;
  for (let pass = 0; pass < 2; pass++) majorityFilter(zone, cols, rows, 2, fixed);

  let urbanKm2 = 0;
  for (let k = 0; k < n; k++) if (zone[k] !== ZONE.none && zone[k] !== ZONE.rural) urbanKm2 += cellKm2;
  return { zone, urbanKm2 };

  function floodClaim(start: number, target: number, z: ZoneId, key: (k: number) => number): void {
    if (target <= 0) return;
    const heap = new MinHeap();
    const seen = new Uint8Array(n);
    // Start from the nearest free urban cell to the seed.
    let s = start;
    if (!free(s)) {
      let best = Infinity;
      for (let k = 0; k < n; k++) if (free(k)) {
        const di = (k % cols) - (start % cols), dj = ((k / cols) | 0) - ((start / cols) | 0);
        const dd = di * di + dj * dj;
        if (dd < best) { best = dd; s = k; }
      }
      if (!free(s)) return;
    }
    heap.push(s, key(s));
    seen[s] = 1;
    let count = 0;
    while (heap.size && count < target) {
      const k = heap.pop()!;
      if (!free(k)) continue;
      zone[k] = z;
      count++;
      const i = k % cols, j = (k / cols) | 0;
      for (const [ni, nj] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const nk = nj * cols + ni;
        if (!seen[nk] && free(nk)) { seen[nk] = 1; heap.push(nk, key(nk)); }
      }
    }
  }

  function claimTop(count: number, z: ZoneId, score: Float32Array): void {
    if (count <= 0) return;
    const cand: number[] = [];
    for (let k = 0; k < n; k++) if (free(k)) cand.push(k);
    cand.sort((a, b) => score[b] - score[a] || a - b);
    for (let c = 0; c < Math.min(count, cand.length); c++) {
      if (score[cand[c]] === -Infinity) break;
      zone[cand[c]] = z;
    }
  }
}

/** Replaces each changeable cell by the most common changeable zone in its (2r+1)² window. */
export function majorityFilter(zone: Uint8Array, cols: number, rows: number, r: number, fixed: (z: number) => boolean): void {
  const src = zone.slice();
  const counts = new Uint16Array(16);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (fixed(src[k])) continue;
      counts.fill(0);
      for (let dj = -r; dj <= r; dj++) {
        const nj = j + dj;
        if (nj < 0 || nj >= rows) continue;
        for (let di = -r; di <= r; di++) {
          const ni = i + di;
          if (ni < 0 || ni >= cols) continue;
          const z = src[nj * cols + ni];
          if (!fixed(z)) counts[z]++;
        }
      }
      let best = src[k], bc = counts[best];
      for (let z = 0; z < counts.length; z++) if (counts[z] > bc) { bc = counts[z]; best = z; }
      zone[k] = best;
    }
  }
}
