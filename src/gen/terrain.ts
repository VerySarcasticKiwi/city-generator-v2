/** Terrain: a heightmap in metres on a regular grid, plus a water mask.
 * Cell (i, j) covers x in [i*cellM, (i+1)*cellM), y in [j*cellM, (j+1)*cellM); j = 0 is the south edge. */

import type { Bounds } from "./types";
import { Noise2D } from "./noise";
import type { Rng } from "./rng";
import { M } from "./dmath";

export const WATER = { land: 0, sea: 1, lake: 2, river: 3 } as const;
export type WaterKind = (typeof WATER)[keyof typeof WATER];

export interface River {
  /** Centreline from source to mouth, world metres. */
  points: { x: number; y: number }[];
  /** Water surface elevation at each point, metres. Never increases downstream. */
  elevations: number[];
  widthM: number;
}

export interface Terrain {
  cellM: number;
  cols: number;
  rows: number;
  /** Ground (or water bed) elevation per cell, metres above sea level. Row-major, j * cols + i. */
  heights: Float32Array;
  /** WATER kind per cell. */
  water: Uint8Array;
  seaLevel: number;
  /** Elevation of the lake surface, when there is a lake. */
  lakeLevel?: number;
  rivers: River[];
}

/** Finest cell size, metres. */
export const MIN_CELL_M = 10;
/** Grid never exceeds this many cells per side (memory and time bound). */
export const MAX_CELLS_PER_SIDE = 600;

export function gridFor(bounds: Bounds): { cellM: number; cols: number; rows: number } {
  const side = Math.max(bounds.widthM, bounds.heightM);
  const cellM = Math.max(MIN_CELL_M, Math.ceil(side / MAX_CELLS_PER_SIDE));
  return { cellM, cols: Math.ceil(bounds.widthM / cellM), rows: Math.ceil(bounds.heightM / cellM) };
}

/** A map this wide shows the full height of its landforms; a smaller one shows only part of a hill. */
const FULL_RELIEF_SIDE_M = 4000;

/** American towns lie on livelier ground: some 78 m from the lowest to the highest place in the middle one
 * of 14 real towns, 5.5 km squares. */
const usRelief = (r: number): number => (r < 0.3 ? 1.4 * r : Math.max(0.42 * M.pow(r / 0.3, 0.45), M.pow(r, 1.5)));
/** Share of American towns with a bluff between the low and the high ground. */
const BLUFF_CHANCE = 0.4;
/** Highest bluff, m: roads still climb it. */
const BLUFF_MAX_M = 20;

/** Total relief across the map for a roughness slider value, metres.
 * 0 = prairie town (about 5 m), 1 = hill city (about 150 m). On a small map the same hills rise
 * less from edge to edge: squeezing them all in would leave a small town nothing but cliffs. */
export function reliefFor(roughness: number, sideM: number, american = false): number {
  return 5 + 145 * (american ? usRelief(roughness) : M.pow(roughness, 1.5)) * M.pow(Math.min(1, sideM / FULL_RELIEF_SIDE_M), 0.75);
}

/** Base land heightmap from fractal noise, before any water shaping. Minimum is 0. */
export function baseHeights(
  grid: { cellM: number; cols: number; rows: number },
  roughness: number,
  rng: Rng,
  /** An American city's ground. */
  us?: Rng,
): Float32Array {
  const { cellM, cols, rows } = grid;
  const noise = new Noise2D(rng);
  const warp = new Noise2D(rng);
  // Largest landforms about 3 km across; roughness adds finer octaves.
  const baseWavelength = 3000;
  // Fine octaves are kept weak: at city scale, ground is smooth below about 150 m.
  const octaves = 4 + Math.round(roughness);
  const h = new Float32Array(cols * rows);
  let min = Infinity, max = -Infinity;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = (i + 0.5) * cellM / baseWavelength;
      const y = (j + 0.5) * cellM / baseWavelength;
      // Light domain warp so ridges are not grid-aligned blobs.
      const wx = x + 0.35 * warp.noise(x * 0.7 + 3.1, y * 0.7);
      const wy = y + 0.35 * warp.noise(x * 0.7, y * 0.7 + 7.7);
      const v = noise.fbm(wx, wy, octaves, 0.4 + 0.05 * roughness);
      h[j * cols + i] = v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const relief = reliefFor(roughness, Math.max(cols, rows) * cellM, !!us);
  const span = max - min || 1;
  for (let k = 0; k < h.length; k++) h[k] = ((h[k] - min) / span) * relief;
  if (us && us.next() < BLUFF_CHANCE) {
    // A step in the land: gentler ground below and above, and a steep bank between.
    const at = us.range(0.42, 0.62) * relief, half = 0.055 * relief, rise = Math.min(BLUFF_MAX_M, us.range(0.16, 0.28) * relief), squeeze = 1 - rise / relief;
    for (let k = 0; k < h.length; k++) {
      const u = Math.max(0, Math.min(1, (h[k] - at + half) / (2 * half)));
      h[k] = h[k] * squeeze + rise * u * u * (3 - 2 * u);
    }
  }
  return h;
}
