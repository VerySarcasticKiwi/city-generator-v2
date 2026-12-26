/** Where a Mediterranean city stands: by the sea like most of them, its old town on a hill for
 * safety from pirates and floods, with the lanes climbing to the castle and the cathedral. */

import type { MedParams } from "../../params";
import { distanceToWater } from "../density";
import { Noise2D } from "../noise";
import type { Rng } from "../rng";
import type { Terrain } from "../terrain";
import { M } from "../dmath";

/** Height of the hill at the top of the slider, m. */
export const HILL_MAX_M = 60;
/** Its flat top and its foot, in radii of the old town. */
const TOP = 0.3, FOOT = 1.75;
/** The hill comes down to the shore over this distance, m. */
const SHORE_M = 260;

/** Raises the land under the old town. Lanes and main roads can still climb it: nowhere is the slope
 * more than about one in eight. */
export function raiseHill(t: Terrain, at: { x: number; y: number }, radiusM: number, med: MedParams, rng: Rng): void {
  const { cols, rows, cellM, heights } = t;
  const foot = FOOT * radiusM, run = (FOOT - TOP) * radiusM;
  const high = Math.min(HILL_MAX_M * med.hill, 0.085 * run);
  if (high < 2) return;
  const toWater = distanceToWater(t), rough = new Noise2D(rng);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * cols + i, x = (i + 0.5) * cellM, y = (j + 0.5) * cellM;
    const r = M.hypot(x - at.x, y - at.y) * (1 + 0.16 * rough.noise(x / 600, y / 600));
    if (r >= foot || !toWater[k]) continue;
    const u = Math.min(1, (foot - r) / run), w = Math.min(1, toWater[k] / SHORE_M);
    heights[k] += high * u * u * (3 - 2 * u) * w * w * (3 - 2 * w);
  }
}
