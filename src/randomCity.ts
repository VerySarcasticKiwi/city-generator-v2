/** The Random city button: a new style, size, landscape and seed in one press. Everything else
 * starts from the style's usual settings, so the result looks like a town of its kind. */

import { defaultsFor, MAX_SEED, normalizeParams, type CityParams, type CityStyle, type WaterMode } from "./params";

/** Largest random city, people. Bigger ones take longer to build and strain phones; the sliders
 * still go to 100,000. */
export const RANDOM_MAX_POPULATION = 60_000;
const RANDOM_MIN_POPULATION = 8_000;

/** `rnd` gives numbers from 0 up to 1, like Math.random. */
export function randomCity(rnd: () => number = Math.random): CityParams {
  const between = (lo: number, hi: number) => lo + (hi - lo) * rnd();
  const pick = <T>(options: readonly T[]): T => options[Math.floor(rnd() * options.length)];

  // The three kinds of city come up equally often; one American town in three has an old town.
  const kind = pick(["american", "euro-city", "mediterranean"] as const);
  const style: CityStyle = kind === "american" ? pick(["north-american", "north-american", "european"] as const) : kind;
  const usual = defaultsFor(style);
  // As many small towns as large ones: even steps on a logarithmic scale.
  const population = RANDOM_MIN_POPULATION * (RANDOM_MAX_POPULATION / RANDOM_MIN_POPULATION) ** rnd();
  return normalizeParams({
    ...usual,
    seed: Math.floor(rnd() * MAX_SEED),
    population,
    areaKm2: Math.max(5, population / between(1_300, 2_200)),
    centres: Math.min(usual.centres + (rnd() < 0.3 ? 1 : 0), Math.max(1, Math.floor(population / 10_000))),
    // Mediterranean towns are mostly by the sea.
    water: pick<WaterMode>(style === "mediterranean" ? ["coast", "coast", "coast", "lake", "river"] : ["river", "river", "coast", "lake", "none"]),
    terrainRoughness: between(0.1, 0.6),
    gridRegularity: kind === "american" ? between(0.2, 0.9) : usual.gridRegularity,
  });
}
