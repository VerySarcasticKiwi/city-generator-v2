/** Rocky shores. Beaches take a good half of a Mediterranean coast; between them lie low cliffs and
 * shelves of rock, always so where the ground falls steeply to the sea. */

import { Noise2D } from "../noise";
import type { Rng } from "../rng";

/** From one bay to the next, m. */
const BAY_M = 1_150;
/** Width of the rocks, m: middle, and how far it wanders. */
const WIDE_M = 17, WANDER_M = 13;

export interface RockyShore {
  /** Whether a stretch is sand rather than rock. */
  sandy: (x: number, y: number) => boolean;
  widthM: (x: number, y: number) => number;
}

/** Tells the rocky stretches of a shore from the sandy ones; there are fewer of them along the seafront
 * of the city, `inTown`. */
export function rockyShore(rng: Rng, inTown: (x: number, y: number) => boolean): RockyShore {
  const noise = new Noise2D(rng);
  return {
    sandy: (x, y) => noise.noise(x / BAY_M, y / BAY_M) + 0.35 * noise.noise(x / 310 + 60, y / 310 - 20) < (inTown(x, y) ? 0.17 : 0.02),
    widthM: (x, y) => WIDE_M + WANDER_M * noise.noise(x / 70 - 90, y / 70 + 10),
  };
}
