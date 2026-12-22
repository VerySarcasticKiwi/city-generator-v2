/** City parameters: one typed object shared by the UI and the worker. */

export type WaterMode = "none" | "river" | "coast" | "lake";
/** "european": the town grew from a walled old town (narrow organic lanes, a market square and a
 * ring road on the line of the old walls), as in Quebec City or Old Montreal. */
export type CityStyle = "north-american" | "european";

/** Landmarks and park features the user can leave out (the landmark checklist). */
export const LANDMARK_IDS = [
  "airport", "buses", "port",
  "schools", "hospital", "fireStations", "waterTowers", "cemeteries", "churches",
  "campus", "stadium", "theatre", "golf",
  "mall", "garages", "powerPlant", "factories",
  "playgrounds", "ponds", "flowerBeds",
  "riversidePaths", "promenade", "beaches", "marina",
] as const;
export type LandmarkId = (typeof LANDMARK_IDS)[number];

export interface CityParams {
  seed: number;
  /** Residents. Capped at 100,000. */
  population: number;
  /** Land area of the city in km². */
  areaKm2: number;
  /** How fast density drops away from the centre, 0 (flat) to 1 (steep). */
  densityFalloff: number;
  /** Number of centres; 1 = monocentric. */
  centres: number;
  /** 0 = flat plain, 1 = hilly. */
  terrainRoughness: number;
  water: WaterMode;
  /** 0 = organic streets, 1 = strict grid. */
  gridRegularity: number;
  /** 0 = compact, 1 = sprawling suburbs. */
  sprawl: number;
  /** Share of land for parks and green space, 0 to 1. */
  greenShare: number;
  /** Share of land for industry, 0 to 1. */
  industrialShare: number;
  /** Tallest building allowed, in floors. */
  maxFloors: number;
  style: CityStyle;
  /** Landmarks left out by the user; everything else is built where the town is big enough and
   * there is room. */
  skip: LandmarkId[];
}

/** Whether the user left this landmark in. */
export function allows(p: Pick<CityParams, "skip">, id: LandmarkId): boolean {
  return !p.skip?.includes(id);
}

export interface NumericParamDef {
  key: keyof CityParams;
  label: string;
  min: number;
  max: number;
  step: number;
  /** Formats the value for display. */
  format: (v: number) => string;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export const NUMERIC_PARAMS: readonly NumericParamDef[] = [
  { key: "population", label: "Population", min: 1_000, max: 100_000, step: 1_000, format: (v) => v.toLocaleString("en-US") },
  { key: "areaKm2", label: "Area", min: 1, max: 70, step: 1, format: (v) => `${v} km²` },
  { key: "densityFalloff", label: "Density falloff", min: 0, max: 1, step: 0.05, format: pct },
  { key: "centres", label: "City centres", min: 1, max: 4, step: 1, format: String },
  { key: "terrainRoughness", label: "Terrain roughness", min: 0, max: 1, step: 0.05, format: pct },
  { key: "gridRegularity", label: "Grid regularity", min: 0, max: 1, step: 0.05, format: pct },
  { key: "sprawl", label: "Suburban sprawl", min: 0, max: 1, step: 0.05, format: pct },
  { key: "greenShare", label: "Green space", min: 0, max: 0.4, step: 0.01, format: pct },
  { key: "industrialShare", label: "Industrial", min: 0, max: 0.3, step: 0.01, format: pct },
  { key: "maxFloors", label: "Max building height", min: 2, max: 60, step: 1, format: (v) => `${v} floors` },
];

export const WATER_OPTIONS: readonly { value: WaterMode; label: string }[] = [
  { value: "none", label: "None" },
  { value: "river", label: "River" },
  { value: "coast", label: "Coast" },
  { value: "lake", label: "Lake" },
];

export const STYLE_OPTIONS: readonly { value: CityStyle; label: string }[] = [
  { value: "north-american", label: "North American" },
  { value: "european", label: "Old town (European core)" },
];

export const MAX_SEED = 2 ** 32 - 1;

export const DEFAULT_PARAMS: CityParams = {
  seed: 1,
  population: 50_000,
  areaKm2: 25,
  densityFalloff: 0.5,
  centres: 1,
  terrainRoughness: 0.3,
  water: "river",
  gridRegularity: 0.45,
  sprawl: 0.5,
  greenShare: 0.12,
  industrialShare: 0.08,
  maxFloors: 25,
  style: "north-american",
  skip: [],
};

/** Typical range for North American municipal densities, people per km². */
export const DENSITY_RANGE = { min: 300, max: 5_000 } as const;

/** Most people per km² the generator can house in flats of up to 12 floors with streets, shops and
 * a park or two (Union City, New Jersey, the densest US city, has about 21,000). */
export const MAX_DENSITY = 20_000;

/** The same per storey, where the Max building height slider keeps flats low. */
const MAX_DENSITY_PER_FLOOR = 2_400;

/** Least area for a population housed in buildings of up to `maxFloors`, km². */
export function minAreaFor(population: number, maxFloors: number): number {
  return Math.ceil(population / Math.min(MAX_DENSITY, MAX_DENSITY_PER_FLOOR * maxFloors));
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** Returns a copy with every value clamped to its allowed range and snapped to its step. */
export function normalizeParams(input: Partial<CityParams>): CityParams {
  const p: CityParams = { ...DEFAULT_PARAMS, ...input };
  for (const def of NUMERIC_PARAMS) {
    const raw = Number(p[def.key]);
    const v = Number.isFinite(raw) ? raw : (DEFAULT_PARAMS[def.key] as number);
    const snapped = def.min + Math.round((clamp(v, def.min, def.max) - def.min) / def.step) * def.step;
    (p[def.key] as number) = Number(clamp(snapped, def.min, def.max).toFixed(6));
  }
  // More people than the land can hold: the city takes the land it needs.
  p.areaKm2 = Math.max(p.areaKm2, minAreaFor(p.population, p.maxFloors));
  const seed = Number(p.seed);
  p.seed = Number.isFinite(seed) ? clamp(Math.floor(seed), 0, MAX_SEED) : DEFAULT_PARAMS.seed;
  if (!WATER_OPTIONS.some((o) => o.value === p.water)) p.water = DEFAULT_PARAMS.water;
  if (!STYLE_OPTIONS.some((o) => o.value === p.style)) p.style = DEFAULT_PARAMS.style;
  // Known ids only, once each, in checklist order.
  const skip = new Set(Array.isArray(p.skip) ? p.skip : []);
  p.skip = LANDMARK_IDS.filter((id) => skip.has(id));
  return p;
}

/** Tallest tower a town of this size builds of its own accord, floors: about 6 at 5,000 people, 12
 * at 15,000, 31 at 50,000 and 60 at 100,000. The Max building height slider can only lower it. */
export function naturalMaxFloors(population: number): number {
  return Math.round(3 + (57 * population) / 100_000);
}

export interface DerivedInfo {
  densityPerKm2: number;
  /** Set when the density is outside the typical real-world range. */
  warning?: string;
}

export function deriveInfo(p: CityParams): DerivedInfo {
  const densityPerKm2 = p.population / p.areaKm2;
  let warning: string | undefined;
  if (p.areaKm2 > 1 && p.areaKm2 === minAreaFor(p.population, p.maxFloors)) {
    warning = `The least land ${p.population.toLocaleString("en-US")} people fit on is ${p.areaKm2} km²${p.maxFloors < MAX_DENSITY / MAX_DENSITY_PER_FLOOR ? ` in buildings of up to ${p.maxFloors} floors` : ""}.`;
  } else if (densityPerKm2 < DENSITY_RANGE.min) {
    warning = `Very sparse: expect a compact town with open country round it.`;
  } else if (densityPerKm2 > DENSITY_RANGE.max) {
    warning = `Very dense: real North American cities rarely exceed ${DENSITY_RANGE.max.toLocaleString("en-US")} people/km².`;
  }
  return { densityPerKm2, warning };
}
