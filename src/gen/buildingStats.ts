/** Building statistics used to compare generated cities with real ones (Task 36).
 *
 * Like the street metrics (roads/stats.ts), the same code measures generated buildings and
 * OpenStreetMap footprints. Densities are per km² of built-up area (land within 150 m of a
 * street, from the street statistics), so a half-built 25 km² map compares fairly with a
 * fully built 5 × 5 km downtown extract.
 *
 * Counted: main buildings with a footprint of at least MIN_FOOTPRINT_M2. Left out on the
 * OSM side: sheds, garages and carports, roofs, huts and other outbuildings the generator
 * does not draw. Parcels are not compared: OpenStreetMap has no lot lines. */

export interface BuildingStats {
  /** Buildings counted. */
  count: number;
  /** Buildings per km² of built-up area. */
  buildingsPerKm2: number;
  /** Share of the built-up area under building footprints. */
  coverage: number;
  footprintP25M2: number;
  footprintMedianM2: number;
  footprintP75M2: number;
  footprintP90M2: number;
  /** Share of buildings over LARGE_M2 (shops, offices, factories, apartment blocks). */
  largeShare: number;
}

export type BuildingMetricKey = Exclude<keyof BuildingStats, "count">;

export const BUILDING_METRICS: { key: BuildingMetricKey; label: string; digits: number }[] = [
  { key: "buildingsPerKm2", label: "Buildings / km²", digits: 0 },
  { key: "coverage", label: "Ground coverage", digits: 3 },
  { key: "footprintP25M2", label: "Footprint p25, m²", digits: 0 },
  { key: "footprintMedianM2", label: "Footprint median, m²", digits: 0 },
  { key: "footprintP75M2", label: "Footprint p75, m²", digits: 0 },
  { key: "footprintP90M2", label: "Footprint p90, m²", digits: 0 },
  { key: "largeShare", label: "Share over 1000 m²", digits: 3 },
];

export const MIN_FOOTPRINT_M2 = 30;
export const LARGE_M2 = 1000;
/** OSM building values that are outbuildings or not buildings the generator draws. */
export const OSM_SKIP_BUILDINGS = new Set([
  "garage", "garages", "carport", "shed", "roof", "hut", "cabin", "shelter", "kiosk",
  "construction", "ruins", "greenhouse", "bunker", "tent", "container", "toilets", "no",
  "storage_tank", "silo", "transformer_tower", "service", "boathouse",
]);

/** Planar polygon area (shoelace), m². */
export function ringArea(r: { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const p = r[i], q = r[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

/** Statistics over footprint areas (m²) within a built-up area of builtKm2. */
export function buildingStats(areasM2: number[], builtKm2: number): BuildingStats {
  const a = areasM2.filter((v) => v >= MIN_FOOTPRINT_M2).sort((x, y) => x - y);
  const q = (t: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(t * a.length))] : NaN);
  const total = a.reduce((s, v) => s + v, 0);
  return {
    count: a.length,
    buildingsPerKm2: a.length / builtKm2,
    coverage: total / 1e6 / builtKm2,
    footprintP25M2: q(0.25),
    footprintMedianM2: q(0.5),
    footprintP75M2: q(0.75),
    footprintP90M2: q(0.9),
    largeShare: a.length ? a.filter((v) => v > LARGE_M2).length / a.length : NaN,
  };
}

/** Median of each statistic over several cities. */
export function medianBuildingStats(list: BuildingStats[]): BuildingStats {
  const out = {} as Record<keyof BuildingStats, number>;
  for (const key of Object.keys(list[0]) as (keyof BuildingStats)[]) {
    const v = list.map((s) => s[key]).filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
    out[key] = v.length ? v[v.length >> 1] : NaN;
  }
  return out as BuildingStats;
}

export interface BuildingCheck {
  key: BuildingMetricKey;
  value: number;
  min: number;
  max: number;
  pass: boolean;
}

/** Same rule as the streets: each metric within the range the reference cities span. */
export function compareBuildings(stats: BuildingStats, refs: BuildingStats[]): { pass: boolean; checks: BuildingCheck[] } {
  if (!refs.length) throw new Error("no reference building data");
  const checks = BUILDING_METRICS.map(({ key }) => {
    const vals = refs.map((r) => r[key]);
    const min = Math.min(...vals), max = Math.max(...vals);
    const value = stats[key];
    return { key, value, min, max, pass: value >= min && value <= max };
  });
  return { pass: checks.every((c) => c.pass), checks };
}

/** Generated buildings as footprint areas: one per building, leaving out parts stacked on
 * another (baseM > 0, such as the top of a cooling tower). */
export function generatedFootprints(buildings: { footprintM2: number; baseM?: number }[]): number[] {
  return buildings.filter((b) => !b.baseM).map((b) => b.footprintM2);
}
