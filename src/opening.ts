/** The city the bare address opens on: Almadora, a Mediterranean harbour town at the head of a bay.
 * Chosen on 2026-12-28 from 180 generated cities of the three styles: no layout faults, streets and
 * buildings within the ranges of the real towns, and the best looking of the finalists.
 *
 * This is separate from DEFAULT_PARAMS, which fills in whatever a share link leaves out and so must
 * not change. If the generator changes, this city changes with it: look at it again, and pick
 * another seed if it has lost its looks. */

import { defaultsFor, type CityParams } from "./params";

export const OPENING_CITY: CityParams = {
  ...defaultsFor("mediterranean"),
  seed: 1685610646,
  population: 40_000,
  areaKm2: 24,
  terrainRoughness: 0.3,
};
