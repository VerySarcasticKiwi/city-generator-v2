/** Point queries on the terrain and density grids, in world metres. */

import type { DensityField } from "../density";
import { WATER, type Terrain } from "../terrain";
import { M } from "../dmath";

export function cellIndex(t: Terrain, x: number, y: number): number {
  const i = Math.min(t.cols - 1, Math.max(0, Math.floor(x / t.cellM)));
  const j = Math.min(t.rows - 1, Math.max(0, Math.floor(y / t.cellM)));
  return j * t.cols + i;
}

/** Bilinear ground elevation between cell centres. */
export function heightAt(t: Terrain, x: number, y: number): number {
  const fx = Math.min(t.cols - 1, Math.max(0, x / t.cellM - 0.5));
  const fy = Math.min(t.rows - 1, Math.max(0, y / t.cellM - 0.5));
  const i = Math.min(t.cols - 2, Math.floor(fx)), j = Math.min(t.rows - 2, Math.floor(fy));
  const u = fx - i, v = fy - j;
  const h = t.heights, c = t.cols;
  const a = h[j * c + i], b = h[j * c + i + 1], d = h[(j + 1) * c + i], e = h[(j + 1) * c + i + 1];
  return (a * (1 - u) + b * u) * (1 - v) + (d * (1 - u) + e * u) * v;
}

export function isWater(t: Terrain, x: number, y: number): boolean {
  return t.water[cellIndex(t, x, y)] !== WATER.land;
}

/** People per km² at a point. */
export function densityAt(t: Terrain, d: DensityField, x: number, y: number): number {
  return (d.people[cellIndex(t, x, y)] * 1e6) / (t.cellM * t.cellM);
}

/** Water surface elevation near a water point. */
export function waterSurfaceAt(t: Terrain, x: number, y: number): number {
  const kind = t.water[cellIndex(t, x, y)];
  if (kind === WATER.sea) return t.seaLevel;
  if (kind === WATER.lake && t.lakeLevel !== undefined) return t.lakeLevel;
  let best = Infinity, e = 0;
  for (const r of t.rivers) {
    for (let k = 0; k < r.points.length; k++) {
      const d = M.hypot(r.points[k].x - x, r.points[k].y - y);
      if (d < best) { best = d; e = r.elevations[k]; }
    }
  }
  return best < Infinity ? e : heightAt(t, x, y);
}

/** True if the straight segment a→b passes over water anywhere (sampled at half the cell size). */
export function segmentWet(t: Terrain, a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  const len = M.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(len / (t.cellM / 2)));
  for (let k = 0; k <= n; k++) {
    const u = k / n;
    if (isWater(t, a.x + u * (b.x - a.x), a.y + u * (b.y - a.y))) return true;
  }
  return false;
}
