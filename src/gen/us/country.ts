/** The country round an American town. Each region has its own: corn and soybeans in square fields, hay
 * and pasture between woodlots, wheat and open prairie, or forest up to the last houses. */

import type { CountryInput } from "../euro/countryside";
import type { Rng } from "../rng";

type Land = { woods: number } & NonNullable<CountryInput["america"]>;

const CORN: Land = { woods: 0.1, square: true, fieldM2: [70_000, 190_000], treeLines: 0.12, crops: [["maize", 40], ["soy", 34], ["wheat", 8], ["meadow", 8], ["pasture", 10]] };
const DAIRY: Land = { woods: 0.42, square: false, fieldM2: [22_000, 70_000], treeLines: 0.45, crops: [["meadow", 34], ["pasture", 26], ["maize", 24], ["soy", 9], ["orchard", 4], ["ploughed", 3]] };
const PRAIRIE: Land = { woods: 0.05, square: true, fieldM2: [90_000, 260_000], treeLines: 0.04, crops: [["drygrass", 42], ["wheat", 16], ["stubble", 14], ["pasture", 20], ["ploughed", 8]] };
const FOREST: Land = { woods: 0.84, square: false, fieldM2: [26_000, 80_000], treeLines: 0.35, crops: [["meadow", 50], ["pasture", 44], ["maize", 6]] };

/** The land round a town, by chance, with more forest where the ground is hilly. */
export function regionOf(roughness: number, rng: Rng): Land {
  const u = rng.next(), hills = Math.min(1, Math.max(0, roughness)), more = rng.range(0.8, 1.2);
  const share: [Land, number][] = [[CORN, 0.38 * (1 - hills)], [DAIRY, 0.3], [PRAIRIE, 0.24 - 0.1 * hills], [FOREST, 0.12 + 0.4 * hills]];
  let s = u * share.reduce((a, c) => a + c[1], 0);
  const land = share.find((c) => (s -= c[1]) < 0)?.[0] ?? DAIRY;
  return { ...land, woods: Math.min(0.92, land.woods * more) };
}
