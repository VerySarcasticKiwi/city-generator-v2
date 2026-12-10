/** Preset cities: starting points that show off different kinds of North American towns.
 * Each sets every parameter, seed included, so a preset always gives the same city. */

import { DEFAULT_PARAMS, type CityParams } from "../params";

export interface Preset {
  id: string;
  label: string;
  params: CityParams;
}

const p = (over: Partial<CityParams>): CityParams => ({ ...DEFAULT_PARAMS, ...over });

export const PRESETS: readonly Preset[] = [
  { id: "river-city", label: "River city (50k)", params: p({ seed: 1 }) },
  {
    id: "prairie-town", label: "Prairie grid town (8k)",
    params: p({ seed: 21, population: 8_000, areaKm2: 6, terrainRoughness: 0.05, water: "none", gridRegularity: 0.95, sprawl: 0.3, maxFloors: 6, densityFalloff: 0.6 }),
  },
  {
    id: "lake-town", label: "Lakeside resort town (15k)",
    params: p({ seed: 12, population: 15_000, areaKm2: 12, water: "lake", gridRegularity: 0.35, greenShare: 0.2, industrialShare: 0.04, maxFloors: 8 }),
  },
  {
    id: "hill-suburbs", label: "Hilly suburbs (30k)",
    params: p({ seed: 6, population: 30_000, areaKm2: 30, terrainRoughness: 0.85, gridRegularity: 0.15, sprawl: 0.9, water: "river", maxFloors: 12 }),
  },
  {
    id: "port-city", label: "Coastal port city (80k)",
    params: p({ seed: 4, population: 80_000, areaKm2: 40, water: "coast", centres: 2, industrialShare: 0.12, maxFloors: 40 }),
  },
  {
    id: "old-town", label: "Old town on a river (40k)",
    params: p({ seed: 3, population: 40_000, areaKm2: 20, style: "european", water: "river", terrainRoughness: 0.4, gridRegularity: 0.3, maxFloors: 10 }),
  },
  {
    id: "largest", label: "Largest city (100k, 70 km²)",
    params: p({ seed: 7, population: 100_000, areaKm2: 70, water: "coast", centres: 3, maxFloors: 60, sprawl: 0.7 }),
  },
];

/** Fills a <select> with the presets; picking one calls `apply`. */
export function bindPresets(select: HTMLSelectElement, apply: (p: CityParams) => void): void {
  select.add(new Option("Choose a preset…", ""));
  for (const pr of PRESETS) select.add(new Option(pr.label, pr.id));
  select.addEventListener("change", () => {
    const pr = PRESETS.find((x) => x.id === select.value);
    if (pr) apply(pr.params);
    select.value = "";
  });
}
