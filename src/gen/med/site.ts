/** Where a Mediterranean city stands: by the sea like most of them, its old town on a hill for
 * safety from pirates and floods, with the lanes climbing to the castle and the cathedral. */

import type { MedParams } from "../../params";
import { distanceToWater } from "../density";
import { Noise2D } from "../noise";
import type { Rng } from "../rng";
import { distanceTransform } from "../raster";
import { WATER, type Terrain } from "../terrain";
import { M } from "../dmath";

/** Height of the hill at the top of the slider, m. */
export const HILL_MAX_M = 90;
/** Its flat top and its foot, in radii of the old town. */
const TOP = 0.2, FOOT = 3.1;
/** Towards the shore the hill comes down this steeply, to level ground this wide, m. */
const TO_SHORE = 0.17, SHELF_M = 60;

/** Raises the land under the old town. Lanes and main roads can still climb it: nowhere is the slope
 * more than about one in eight. */
export function raiseHill(t: Terrain, at: { x: number; y: number }, radiusM: number, med: MedParams, rng: Rng): void {
  const { cols, rows, cellM, heights } = t;
  const foot = FOOT * radiusM, run = (FOOT - TOP) * radiusM;
  const high = Math.min(HILL_MAX_M * med.hill, 0.082 * run);
  if (high < 2) return;
  const toWater = distanceToWater(t), rough = new Noise2D(rng);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * cols + i, x = (i + 0.5) * cellM, y = (j + 0.5) * cellM;
    const r = M.hypot(x - at.x, y - at.y) * (1 + 0.16 * rough.noise(x / 600, y / 600));
    if (r >= foot || !toWater[k]) continue;
    const u = Math.min(1, (foot - r) / run), up = high * u * u * (3 - 2 * u), most = TO_SHORE * Math.max(0, toWater[k] - SHELF_M);
    if (up > 0 && most > 0) heights[k] += (up * most) / M.pow(up * up * up + most * most * most, 1 / 3);
  }
}

/** Height the hills behind a town may reach on the roughest ground, m, and how steeply they rise from its
 * edge at first. (Within the 5.5 km round the middle of 22 real towns the land rises 29 to 1,345 m, about
 * 240 m in the middle one.) */
const BACKDROP_MAX_M = 900, RISE = 0.8, RISE_MAX = 0.46;
/** They keep this far from houses and roads, and come down to the water over this distance, m. */
const CLEAR_M = 70, BANK_M = 420;

/** Raises the hills behind the town: away from the sea if there is one, on about two sides of it, where
 * nobody lives. The town and its shore, the villages and every road and railway (`low`) stay as they are, so
 * that the roads run along the valleys. */
export function raiseBackdrop(t: Terrain, low: (k: number) => boolean, centre: { x: number; y: number }, roughness: number, rng: Rng): void {
  const { cols, rows, cellM, heights, water } = t, high = BACKDROP_MAX_M * roughness, rise = Math.min(RISE_MAX, 0.08 + RISE * roughness);
  if (high < 20) return;
  const out = distanceTransform(low, cols, rows, cellM), toWater = distanceToWater(t), form = new Noise2D(rng);
  // Away from the sea, else to any side.
  let sx = 0, sy = 0, n = 0;
  for (let k = 0; k < water.length; k++) if (water[k] === WATER.sea) { sx += (k % cols) + 0.5; sy += ((k / cols) | 0) + 0.5; n++; }
  const turn = rng.range(0, 2 * Math.PI), way = n ? M.atan2(centre.y - (sy / n) * cellM, centre.x - (sx / n) * cellM) + 0.25 * M.cos(turn) : turn;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * cols + i, d = out[k] - CLEAR_M;
    if (d <= 0 || water[k] !== WATER.land) continue;
    const x = (i + 0.5) * cellM, y = (j + 0.5) * cellM, l = M.hypot(x - centre.x, y - centre.y) || 1;
    const c = ((x - centre.x) * M.cos(way) + (y - centre.y) * M.sin(way)) / l + 0.35 * form.noise(x / 1900 + 7, y / 1900 - 3);
    const side = Math.min(1, Math.max(0, (c + 0.15) / 0.75));
    if (side <= 0) continue;
    // Ridges and side valleys, with a soft foot.
    const ridge = 1 - Math.abs(form.fbm(x / 1500 - 11, y / 1500 + 5, 3)), foot = Math.min(1, d / 180), bank = Math.min(1, toWater[k] / BANK_M);
    const up = high * (1 - M.exp((-rise * d) / high));
    heights[k] += up * side * side * (3 - 2 * side) * (0.35 + 0.65 * ridge * ridge) * foot * bank * bank * (3 - 2 * bank);
  }
}
