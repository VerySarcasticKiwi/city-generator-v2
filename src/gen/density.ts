/** City centres, population density and land value.
 *
 * Density follows the negative-exponential model used in urban economics (Clark 1951):
 * D(r) = D0 · e^(−b·r), summed over centres for polycentric cities, then masked by water
 * and steep ground and scaled so the total equals the population slider exactly. */

import type { CityParams } from "../params";
import type { Rng } from "./rng";
import { Noise2D } from "./noise";
import { WATER, type Terrain } from "./terrain";
import { distanceTransform } from "./raster";
import type { Shore } from "./med/seafront";
import { M } from "./dmath";

export interface Centre {
  x: number;
  y: number;
  /** Relative pull. The main centre is 1. */
  weight: number;
  kind: "main" | "sub";
}

export interface Village {
  x: number;
  y: number;
  /** Half its length along its main street, m. */
  radiusM: number;
  /** Direction of its main street, radians. */
  angle: number;
  people: number;
}

export interface DensityField {
  centres: Centre[];
  /** Residents per cell, same grid as the terrain. Sums to the population. */
  people: Float32Array;
  /** 0..1 relative land value per cell; 0 on water. */
  landValue: Float32Array;
  /** Density gradient b, per km. */
  gradientPerKm: number;
  /** European cities: how far the city reaches from its centre, m, in evenly spaced directions
   * counter-clockwise from east. */
  extent?: number[];
  /** European cities: villages out in the countryside, along the roads out of town. */
  villages?: Village[];
  /** European cities: the middle of the business district. */
  business?: { x: number; y: number };
  /** Mediterranean cities: what the land by the shore is for (med/seafront.ts). */
  resort?: Shore;
}

/** Slider 0..1 to density gradient b (per km). Measured North American values run from about
 * 0.15/km (flat, sprawling) to about 0.8/km (compact small cities). With a 100k cap this keeps
 * peak densities in the real 3,000 to 12,000 people/km² range. */
export function gradientFor(falloff: number): number {
  return 0.15 + 0.65 * falloff;
}

/** Ground slope (rise over run) per cell from central differences. */
export function slopes(t: Terrain): Float32Array {
  const { cols, rows, cellM, heights } = t;
  const out = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const l = heights[j * cols + Math.max(0, i - 1)], r = heights[j * cols + Math.min(cols - 1, i + 1)];
      const d = heights[Math.max(0, j - 1) * cols + i], u = heights[Math.min(rows - 1, j + 1) * cols + i];
      const dx = (r - l) / ((Math.min(cols - 1, i + 1) - Math.max(0, i - 1)) * cellM);
      const dy = (u - d) / ((Math.min(rows - 1, j + 1) - Math.max(0, j - 1)) * cellM);
      out[j * cols + i] = M.hypot(dx, dy);
    }
  }
  return out;
}

/** How buildable a slope is, 0..1. Flat below 5%, mostly avoided above 15%, almost never above 25%. */
export function slopeSuitability(s: number): number {
  if (s <= 0.05) return 1;
  if (s <= 0.15) return 1 - 0.7 * ((s - 0.05) / 0.1);
  if (s <= 0.25) return 0.3 - 0.25 * ((s - 0.15) / 0.1);
  return 0.05;
}

/** Distance in metres from each cell to the nearest water cell. */
export function distanceToWater(t: Terrain): Float32Array {
  return distanceTransform((k) => t.water[k] !== WATER.land, t.cols, t.rows, t.cellM);
}

/** Smooth 0..1 bonus for land near water: peaks 100 to 600 m from the shore. */
function waterfront(dist: number): number {
  if (dist >= 1e8) return 0;
  if (dist < 100) return dist / 100;
  if (dist < 600) return 1;
  return Math.max(0, 1 - (dist - 600) / 1400);
}

/** Least distance between two city centres, m; closer, they would read as one. */
export const MIN_CENTRE_APART_M = 900;
/** Extra centres stand at least this far inside the map, m. */
const EDGE_CLEAR_M = 300;

/** People it takes to support each extra centre. */
const PEOPLE_PER_CENTRE = 5000;

/** The main centre and the extra ones. On a small or very wet map there may be fewer than the
 * slider asks for: centres never crowd each other, and each needs people round it. */
export function placeCentres(t: Terrain, params: CityParams, rng: Rng, slope: Float32Array, toWater: Float32Array): Centre[] {
  const { cols, rows, cellM, water } = t;
  const W = cols * cellM, H = rows * cellM;
  const hasWater = params.water !== "none";
  // Buildable flat ground within 1 km, averaged on a coarse lattice, so centres sit on broad flats.
  const score = (i: number, j: number) => {
    const k = j * cols + i;
    if (water[k] !== WATER.land) return -Infinity;
    let flat = 0, n = 0;
    const r = Math.max(1, Math.round(400 / cellM));
    for (let dj = -r; dj <= r; dj += Math.max(1, r >> 2)) {
      for (let di = -r; di <= r; di += Math.max(1, r >> 2)) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const nk = nj * cols + ni;
        flat += water[nk] === WATER.land ? slopeSuitability(slope[nk]) : 0;
        n++;
      }
    }
    const x = (i + 0.5) * cellM, y = (j + 0.5) * cellM;
    // Prefer the middle of the map so the city fills its limits.
    const off = M.hypot((x - W / 2) / (W / 2), (y - H / 2) / (H / 2));
    return 1.0 * (flat / n) + (hasWater ? 0.8 * waterfront(toWater[k]) : 0) - 0.9 * off * off;
  };

  /** The best of some random spots; null if `accept` turned every one down (-Infinity). */
  const pickBest = (candidates: number, accept: (x: number, y: number) => number) => {
    let best = { score: -Infinity, i: cols >> 1, j: rows >> 1 };
    for (let c = 0; c < candidates; c++) {
      const i = rng.int(0, cols - 1), j = rng.int(0, rows - 1);
      const s = score(i, j) + accept((i + 0.5) * cellM, (j + 0.5) * cellM) + 0.05 * rng.next();
      if (s > best.score) best = { score: s, i, j };
    }
    return best.score > -Infinity ? { x: (best.i + 0.5) * cellM, y: (best.j + 0.5) * cellM } : null;
  };

  const main = pickBest(600, () => 0) ?? { x: W / 2, y: H / 2 };
  const centres: Centre[] = [{ ...main, weight: 1, kind: "main" }];
  // Sub-centres sit a few km out (scaled to the city), spaced apart from every other centre.
  const side = Math.sqrt(W * H);
  const minSep = Math.max(MIN_CENTRE_APART_M, Math.min(1200, side * 0.28), side * 0.2);
  const ideal = Math.max(1500, side * 0.35);
  // A small town does not have the shops for several centres.
  const most = Math.min(params.centres, 1 + Math.floor(params.population / PEOPLE_PER_CENTRE));
  for (let s = 1; s < most; s++) {
    const p = pickBest(600, (x, y) => {
      const nearest = Math.min(...centres.map((c) => M.hypot(c.x - x, c.y - y)));
      // Not on top of another centre, nor cut in half by the edge of the map.
      if (nearest < minSep || Math.min(x, y, W - x, H - y) < EDGE_CLEAR_M) return -Infinity;
      const dMain = M.hypot(main.x - x, main.y - y);
      return -0.6 * Math.abs(dMain - ideal) / ideal;
    });
    if (!p) break; // no room for another: the town has fewer centres than asked for
    centres.push({ ...p, weight: rng.range(0.3, 0.5), kind: "sub" });
  }
  return centres;
}

/** Population density from which land is built up, people/km²: from 450 in a compact city down to
 * 120 in a sprawling one. (The US census uses about 200 for urban blocks.) */
export function urbanThreshold(sprawl: number): number {
  return 450 - 330 * sprawl;
}

/** Least share of the people who live in built-up land before the town is drawn together. */
const TOWN_SHARE = 0.6;
/** Density of the farmland round a small town, people/km². */
const FARM_PEOPLE_PER_KM2 = 12;

/** People per km² of the built-up land of a town, from a compact one to a sprawling one: with
 * more land than they need, the rest of the map stays countryside. */
export function townDensity(sprawl: number): number {
  return 3000 * M.pow(0.25, sprawl);
}

/** Thins out the land round a drawn-together town to farmland and moves those people into town. */
function gather(people: Float32Array, urban: number, inTown: number, population: number, farm: number): void {
  let farms = 0;
  for (let k = 0; k < people.length; k++) {
    if (people[k] >= urban) continue;
    people[k] = Math.min(people[k], farm);
    farms += people[k];
  }
  if (inTown <= 0) return;
  const f = (population - farms) / inTown;
  for (let k = 0; k < people.length; k++) if (people[k] >= urban) people[k] *= f;
}

export function buildDensity(t: Terrain, params: CityParams, rng: Rng): DensityField {
  const { cols, rows, cellM, water } = t;
  const slope = slopes(t);
  const toWater = distanceToWater(t);
  const centres = placeCentres(t, params, rng, slope, toWater);
  const texture = new Noise2D(rng);
  const cellKm2 = (cellM / 1000) ** 2;
  const urban = urbanThreshold(params.sprawl) * cellKm2;

  const people = new Float32Array(cols * rows);
  const landValue = new Float32Array(cols * rows);
  /** Fills both fields for a gradient b (per metre). Returns how many people live in built-up land. */
  const fill = (b: number): number => {
    let total = 0, peak = 0;
    people.fill(0);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        if (water[k] !== WATER.land) continue;
        const x = (i + 0.5) * cellM, y = (j + 0.5) * cellM;
        let d = 0;
        for (const c of centres) d += c.weight * M.exp(-b * M.hypot(x - c.x, y - c.y));
        // Neighbourhood-scale variation (about 800 m) of ±15%, like real census tracts.
        const v = d * slopeSuitability(slope[k]) * (1 + 0.15 * texture.fbm(x / 800, y / 800, 2));
        people[k] = v;
        total += v;
        const lv = d * (0.8 + 0.2 * slopeSuitability(slope[k])) + (params.water !== "none" ? 0.25 * d * waterfront(toWater[k]) : 0);
        landValue[k] = lv;
        if (lv > peak) peak = lv;
      }
    }
    const scale = total > 0 ? params.population / total : 0;
    let inTown = 0;
    for (let k = 0; k < people.length; k++) {
      people[k] *= scale;
      if (people[k] >= urban) inTown += people[k];
      landValue[k] = peak > 0 ? landValue[k] / peak : 0;
    }
    return inTown;
  };

  // A few people on a lot of land do not spread out evenly: they live in a town with countryside
  // round it. Where the slider's gradient would leave too few of them in built-up streets, the
  // town is drawn together until most of them are.
  let b = gradientFor(params.densityFalloff) / 1000; // per metre
  let inTown = fill(b);
  if (inTown < TOWN_SHARE * params.population) {
    for (let k = 0; k < 14 && inTown < TOWN_SHARE * params.population; k++) inTown = fill((b *= 1.3));
    gather(people, urban, inTown, params.population, FARM_PEOPLE_PER_KM2 * cellKm2);
  }
  // How much land the town takes is the sprawl slider's to say.
  const room = townCells(params, cellKm2), inUse = people.filter((v) => v >= urban).sort();
  if (inUse.length > room) {
    const edge = inUse[inUse.length - room];
    // The quarters round the extra centres are town, wherever it ends.
    for (const c of centres.slice(1)) for (let k = 0; k < people.length; k++) {
      if (people[k] >= urban && people[k] < edge && M.hypot(((k % cols) + 0.5) * cellM - c.x, (((k / cols) | 0) + 0.5) * cellM - c.y) < SUB_QUARTER_M) people[k] = edge;
    }
    let within = 0;
    for (const v of people) if (v >= edge) within += v;
    gather(people, edge, within, params.population, FARM_PEOPLE_PER_KM2 * cellKm2);
  }
  return { centres, people, landValue, gradientPerKm: b * 1000 };
}

/** Reach of the quarter round an extra centre, m. */
const SUB_QUARTER_M = 450;

/** Cells of land a town of this many people takes. */
const townCells = (p: CityParams, cellKm2: number) => Math.max(1, Math.round(p.population / townDensity(p.sprawl) / cellKm2));
