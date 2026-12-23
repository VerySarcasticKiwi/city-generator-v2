/** City parameters: one typed object shared by the UI and the worker. */

export type WaterMode = "none" | "river" | "coast" | "lake";
/** "european": the town grew from a walled old town (narrow organic lanes, a market square and a
 * ring road on the line of the old walls), as in Quebec City or Old Montreal; the rest of it is
 * North American. "euro-city": a European city throughout (see src/gen/euro). */
export type CityStyle = "north-american" | "european" | "euro-city";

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
  /** Settings of the "euro-city" style; absent for the others. */
  euro?: EuroParams;
}

/** What only European cities have a slider for. */
export interface EuroParams {
  /** Size of the old town for the population, 0 (small) to 1 (large). */
  oldTown: number;
  /** Height limit in the old town, floors. Round it buildings may stand two floors higher. */
  coreFloors: number;
  /** Size of the business district outside the centre, where the towers stand; 0 = none. */
  business: number;
  /** Ring roads, the one round the old town included. */
  rings: number;
  /** Width of the park belt round the old town, 0 (none) to 1 (about 90 m). */
  greenBelt: number;
  /** How much of the city is blocks with shops below and homes above, 0 to 1. */
  mixedUse: number;
  /** Share of the old town's lanes closed to cars, 0 to 1. */
  pedestrian: number;
  /** Civic squares, the market square included. */
  squares: number;
  /** Tram lines. */
  trams: number;
  /** Share of main roads with protected bike lanes, 0 to 1. */
  bikeLanes: number;
  /** Share of suitable main-road junctions built as roundabouts, 0 to 1. */
  roundabouts: number;
  /** Most villages in the countryside round the city. */
  villages: number;
  /** Share of the countryside that is woodland, 0 to 1; the rest is farmed. */
  woods: number;
}

/** Whether a city is European throughout. */
export function isEuro(p: Pick<CityParams, "euro">): p is { euro: EuroParams } {
  return !!p.euro;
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
  /** What the slider does, for its info button. */
  note: string;
  /** The same for a European city, where it works differently. */
  euroNote?: string;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export const NUMERIC_PARAMS: readonly NumericParamDef[] = [
  { key: "population", label: "Population", min: 1_000, max: 100_000, step: 1_000, format: (v) => v.toLocaleString("en-US"),
    note: "How many people live in the city. More people bring more homes, taller buildings and more landmarks." },
  { key: "areaKm2", label: "Area", min: 1, max: 70, step: 1, format: (v) => `${v} km²`,
    note: "The size of the map. More land for the same people gives a looser town with more countryside round it. It never gets smaller than the people need." },
  { key: "densityFalloff", label: "Density falloff", min: 0, max: 1, step: 0.05, format: pct,
    note: "How quickly the town thins out away from its centre. Low spreads people evenly, high packs them in the middle.",
    euroNote: "How much denser the centre is than the rest. At 0 the city is even all the way out. High values crowd people into flats in the middle, with houses round them." },
  { key: "centres", label: "City centres", min: 1, max: 4, step: 1, format: String,
    note: "Extra centres are small downtowns of their own, with shops and taller blocks. The town needs 5,000 people for each extra one.",
    euroNote: "The first is the old town. The others are former villages the city has grown over, with their own shops. The city needs 5,000 people for each extra one." },
  { key: "terrainRoughness", label: "Terrain roughness", min: 0, max: 1, step: 0.05, format: pct,
    note: "How hilly the land is. 0% is almost flat, 100% has hills of up to about 150 m. Fewer homes are built on steep ground." },
  { key: "gridRegularity", label: "Grid regularity", min: 0, max: 1, step: 0.05, format: pct,
    note: "Low gives winding streets, high gives straight ones at right angles. Below 35% the main roads fan out from the centre instead of forming a grid." },
  { key: "sprawl", label: "Suburban sprawl", min: 0, max: 1, step: 0.05, format: pct,
    note: "How far thinly built suburbs reach. Low keeps the town compact, high turns more of the land round it into housing.",
    euroNote: "Low gives a compact city with many apartment blocks. High spreads it over more land, with more houses and gardens." },
  { key: "greenShare", label: "Green space", min: 0, max: 0.4, step: 0.01, format: pct,
    note: "Share of the built-up area kept for parks, mostly by water and on slopes. In a crowded town homes come first.",
    euroNote: "Share of the city kept for parks, the green belt round the old town included." },
  { key: "industrialShare", label: "Industrial", min: 0, max: 0.3, step: 0.01, format: pct,
    note: "Share of the built-up area for factories and warehouses. They keep away from downtown and prefer highways and railways.",
    euroNote: "Share of the city for factories and warehouses, at the edge of town and mostly near the railway or motorway." },
  { key: "maxFloors", label: "Max building height", min: 2, max: 60, step: 1, format: (v) => `${v} floors`,
    note: "The tallest building allowed. Small towns stay lower on their own: about 6 floors at 5,000 people and 31 at 50,000.",
    euroNote: "The tallest building allowed anywhere. The towers stand in the business district, and the old town has a lower limit of its own." },
];

export interface EuroParamDef extends Omit<NumericParamDef, "key" | "euroNote"> {
  key: keyof EuroParams;
}

export const EURO_PARAMS: readonly EuroParamDef[] = [
  { key: "oldTown", label: "Old town size", min: 0, max: 1, step: 0.05, format: pct,
    note: "How large the historic core is, compared with what is usual for a city of this population." },
  { key: "coreFloors", label: "Old town height limit", min: 3, max: 8, step: 1, format: (v) => `${v} floors`,
    note: "The tallest a building in the old town may be, church and town hall towers aside. Above 5, all its houses grow with it. Streets nearby may go two floors higher." },
  { key: "greenBelt", label: "Green belt", min: 0, max: 1, step: 0.05, format: pct,
    note: "Width of the ring of park on the line of the old town walls, as in Kraków or Vienna. 0% leaves it out, 100% makes it about 90 m wide." },
  { key: "squares", label: "Civic squares", min: 1, max: 8, step: 1, format: String,
    note: "Paved squares with cafe tables, trees and stalls. First the market square, then one for each extra centre, then small ones in the old town where they fit." },
  { key: "business", label: "Business district", min: 0, max: 1, step: 0.05, format: (v) => (v === 0 ? "None" : pct(v)),
    note: "Size of the modern district with the high-rises, outside the historic centre. The city needs 15,000 people to have one." },
  { key: "mixedUse", label: "Shops below, homes above", min: 0, max: 1, step: 0.05, format: pct,
    note: "How much of the city has shops and cafes at street level with homes above. Higher values spread them out from the centre along the main streets." },
  { key: "rings", label: "Ring roads", min: 1, max: 3, step: 1, format: String,
    note: "Roads that circle the city. The first runs round the old town, the others farther out." },
  { key: "roundabouts", label: "Roundabouts", min: 0, max: 1, step: 0.05, format: pct,
    note: "Share of the main-road junctions with room for a roundabout that get one. A few small ones appear on side streets too." },
  { key: "trams", label: "Tram lines", min: 0, max: 6, step: 1, format: String,
    note: "The most tram lines the city may have, running along main roads. It needs about 12,000 people for each line." },
  { key: "bikeLanes", label: "Protected bike lanes", min: 0, max: 1, step: 0.05, format: pct,
    note: "Share of the main roads that get bike lanes separated from traffic, starting near the centre." },
  { key: "pedestrian", label: "Pedestrian streets", min: 0, max: 1, step: 0.05, format: pct,
    note: "Share of the old town's lanes that are closed to cars, starting at the market square." },
  { key: "villages", label: "Villages around", min: 0, max: 10, step: 1, format: String,
    note: "Villages along the roads out of town, each with a church. Round a small town they are hamlets, and there are fewer where the map has no room for them." },
  { key: "woods", label: "Woodland", min: 0, max: 1, step: 0.05, format: pct,
    note: "Share of the countryside covered by woods. The rest is fields, meadows and orchards." },
];

export const DEFAULT_EURO: EuroParams = {
  oldTown: 0.5, coreFloors: 5, greenBelt: 0.5, squares: 5, business: 0.5, mixedUse: 0.5,
  rings: 2, roundabouts: 0.6, trams: 3, bikeLanes: 0.6, pedestrian: 0.6, villages: 6, woods: 0.25,
};

export const WATER_OPTIONS: readonly { value: WaterMode; label: string }[] = [
  { value: "none", label: "None" },
  { value: "river", label: "River" },
  { value: "coast", label: "Coast" },
  { value: "lake", label: "Lake" },
];

export const STYLE_OPTIONS: readonly { value: CityStyle; label: string }[] = [
  { value: "north-american", label: "North American" },
  { value: "european", label: "North American with old town" },
  { value: "euro-city", label: "European" },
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

/** What a city of a style starts from: European ones are compact, with several centres (the old
 * villages they grew over), countryside close by, and none of the most American landmarks. */
export function defaultsFor(style: CityStyle): CityParams {
  if (style !== "euro-city") return { ...DEFAULT_PARAMS, style };
  return {
    ...DEFAULT_PARAMS, style, areaKm2: 30, centres: 3, densityFalloff: 0.5, sprawl: 0.3, greenShare: 0.14, industrialShare: 0.12, maxFloors: 25,
    skip: ["waterTowers", "golf", "garages"], euro: { ...DEFAULT_EURO },
  };
}

/** Settings for another style: whatever still stood at the old style's defaults takes the new
 * one's; what the user changed is kept. */
export function withStyle(p: CityParams, style: CityStyle): CityParams {
  const from = defaultsFor(p.style), to = defaultsFor(style);
  const out = { ...p, style } as CityParams;
  for (const k of Object.keys(DEFAULT_PARAMS) as (keyof CityParams)[]) {
    if (k !== "seed" && k !== "style" && JSON.stringify(p[k]) === JSON.stringify(from[k])) (out as unknown as Record<string, unknown>)[k] = to[k];
  }
  return normalizeParams(out);
}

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
  const base = input.style === "euro-city" ? defaultsFor("euro-city") : DEFAULT_PARAMS;
  const p: CityParams = { ...base, ...input };
  for (const def of NUMERIC_PARAMS) {
    const raw = Number(p[def.key]);
    const v = Number.isFinite(raw) ? raw : (DEFAULT_PARAMS[def.key] as number);
    const snapped = def.min + Math.round((clamp(v, def.min, def.max) - def.min) / def.step) * def.step;
    (p[def.key] as number) = Number(clamp(snapped, def.min, def.max).toFixed(6));
  }
  if (p.style === "euro-city") {
    const e = { ...DEFAULT_EURO, ...input.euro };
    for (const def of EURO_PARAMS) {
      const raw = Number(e[def.key]);
      const v = Number.isFinite(raw) ? raw : DEFAULT_EURO[def.key];
      e[def.key] = Number(clamp(def.min + Math.round((clamp(v, def.min, def.max) - def.min) / def.step) * def.step, def.min, def.max).toFixed(6));
    }
    p.euro = e;
  } else delete p.euro;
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
    warning = `Very sparse: expect a compact town with forest round it.`;
  } else if (densityPerKm2 > (isEuro(p) ? 8_000 : DENSITY_RANGE.max)) {
    warning = isEuro(p)
      ? `Very dense, even for Europe: Paris has about 20,000 people/km², most cities under 6,000.`
      : `Very dense: real North American cities rarely exceed ${DENSITY_RANGE.max.toLocaleString("en-US")} people/km².`;
  }
  return { densityPerKm2, warning };
}
