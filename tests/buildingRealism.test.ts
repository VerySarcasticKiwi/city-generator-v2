import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { generateCity } from "../src/gen/pipeline";
import { RoadGraph } from "../src/gen/roads/graph";
import { networkStats, type ReferenceCity } from "../src/gen/roads/stats";
import { DEFAULT_PARAMS } from "../src/params";
import {
  BUILDING_METRICS, LARGE_M2, MIN_FOOTPRINT_M2, buildingStats, compareBuildings, generatedFootprints, medianBuildingStats, ringArea,
} from "../src/gen/buildingStats";
import { footprintsFromOverpass } from "../tools/osmBuildings";
import type { OverpassWay } from "../tools/osm";

describe("building statistics", () => {
  it("measures footprints per km² of built-up area", () => {
    // 10 buildings in 0.5 km²: four small, five houses, one big shop; a shed below the minimum.
    const s = buildingStats([20, 100, 100, 100, 100, 150, 150, 150, 200, 200, 2000], 0.5);
    expect(s.count).toBe(10);
    expect(s.buildingsPerKm2).toBeCloseTo(20);
    expect(s.coverage).toBeCloseTo(3250 / 1e6 / 0.5);
    expect(s.footprintMedianM2).toBe(150);
    expect(s.footprintP90M2).toBe(2000);
    expect(s.largeShare).toBeCloseTo(0.1);
    expect(MIN_FOOTPRINT_M2).toBeGreaterThan(20);
    expect(LARGE_M2).toBe(1000);
  });

  it("reads OSM footprints in metres and skips outbuildings and buildings outside the frame", () => {
    // A 0.01° box near 40° N; a 20 × 10 m house (closed way), a garage, an open way, one outside.
    const bbox: [number, number, number, number] = [40, -105, 40.01, -104.99];
    const kx = 111_320 * Math.cos((40.005 * Math.PI) / 180), ky = 111_320;
    const rect = (x0: number, y0: number, w: number, h: number) => {
      const p = [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h], [x0, y0]];
      return p.map(([x, y]) => ({ lat: 40 + y / ky, lon: -105 + x / kx }));
    };
    const ways: OverpassWay[] = [
      { type: "way", tags: { building: "house" }, geometry: rect(100, 100, 20, 10) },
      { type: "way", tags: { building: "garage" }, geometry: rect(200, 100, 6, 6) },
      { type: "way", tags: { building: "yes" }, geometry: rect(300, 100, 20, 10).slice(0, 4) },
      { type: "way", tags: { building: "yes" }, geometry: rect(-500, 100, 20, 10) },
    ];
    const a = footprintsFromOverpass(ways, bbox);
    expect(a.length).toBe(1);
    expect(a[0]).toBeCloseTo(200, 0);
    expect(ringArea([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }])).toBe(12);
  });
});

// Task 36: with default settings, the median of 10 seeds falls inside the range of the four
// OpenStreetMap reference towns on every building metric (same rule as the street metrics).
describe("building realism against OpenStreetMap reference towns", () => {
  it("default settings pass all building metrics", () => {
    const dir = join(__dirname, "../tools/reference");
    const refs = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as ReferenceCity);
    expect(refs.filter((r) => r.buildings).length).toBe(4);
    const list = [];
    for (let s = 0; s < 10; s++) {
      const c = generateCity({ ...DEFAULT_PARAMS, seed: 7000 + s }, { until: "buildings" });
      const g = new RoadGraph();
      for (const n of c.roads.nodes) g.addNode(n);
      for (const e of c.roads.edges) g.addEdge(e.a, e.b, e.cls, e.bridge);
      list.push(buildingStats(generatedFootprints(c.buildings), networkStats(g, c.bounds).builtKm2));
    }
    const { checks } = compareBuildings(medianBuildingStats(list), refs.map((r) => r.buildings!));
    expect(checks.length).toBe(BUILDING_METRICS.length);
    const failed = checks.filter((c) => !c.pass).map((c) => `${c.key} ${c.value.toFixed(3)} not in ${c.min.toFixed(3)}–${c.max.toFixed(3)}`);
    expect(failed).toEqual([]);
  }, 300_000);
});
