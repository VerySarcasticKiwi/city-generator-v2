import { beforeAll, describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { normalizeParams } from "../src/params";
import { RoadGraph } from "../src/gen/roads/graph";
import { runArterialsOut } from "../src/gen/roads/primary";
import { ROAD_SPECS } from "../src/gen/roads/classes";
import { FOREST_MAX_TREES } from "../src/gen/special/forest";
import { pointInRing } from "../src/gen/buildings";
import { boundsOf, distToSegment, type P2, type Ring } from "../src/gen/geom";
import { isWater } from "../src/gen/roads/field";
import { ForestLayer, FOREST_FULL_MAX } from "../src/render/ForestLayer";
import { citySVG } from "../src/export/svg";
import { cityGeoJSON } from "../src/export/geojson";
import { ZONE } from "../src/gen/zoning";
import type { City } from "../src/gen/types";

/** Growing a city takes a few seconds here and several times that on a busy CI machine. */
const BUILD_MS = 120_000;

/** Looks up which of many rings hold a point, through a coarse grid. */
function finder(rings: Ring[]): (x: number, y: number) => boolean {
  const cell = 100, grid = new Map<string, Ring[]>();
  for (const r of rings) {
    const [x0, y0, x1, y1] = boundsOf(r);
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(y0 / cell); j <= Math.floor(y1 / cell); j++) {
      const k = `${i},${j}`, l = grid.get(k);
      if (l) l.push(r); else grid.set(k, [r]);
    }
  }
  return (x, y) => (grid.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`) ?? []).some((r) => pointInRing([x, y], r));
}

/** Distance to the nearest road's right-of-way line (negative inside), up to 60 m. */
function roadGap(city: City): (x: number, y: number) => number {
  const cell = 150, grid = new Map<string, number[]>();
  const { nodes, edges } = city.roads;
  edges.forEach((e, k) => {
    const A = nodes[e.a], B = nodes[e.b];
    for (let i = Math.floor((Math.min(A.x, B.x) - 110) / cell); i <= Math.floor((Math.max(A.x, B.x) + 110) / cell); i++) for (let j = Math.floor((Math.min(A.y, B.y) - 110) / cell); j <= Math.floor((Math.max(A.y, B.y) + 110) / cell); j++) {
      const key = `${i},${j}`, l = grid.get(key);
      if (l) l.push(k); else grid.set(key, [k]);
    }
  });
  return (x, y) => {
    let d = 60;
    for (const k of grid.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`) ?? []) {
      const e = edges[k], A = nodes[e.a], B = nodes[e.b];
      d = Math.min(d, distToSegment([x, y], [A.x, A.y], [B.x, B.y]) - ROAD_SPECS[e.cls].rightOfWayM / 2);
    }
    return d;
  };
}

describe.each([
  ["the town with bare fields to the north", { seed: 407217316, population: 70_000, areaKm2: 34, densityFalloff: 0.5, centres: 4, terrainRoughness: 0.6, water: "none", gridRegularity: 0.8, sprawl: 0.55, greenShare: 0.15, industrialShare: 0.1 }],
  ["an old town by the sea", { seed: 21, population: 30_000, areaKm2: 20, water: "coast", style: "european" }],
] as const)("forest: %s", (_name, params) => {
  let city: City, taken: (x: number, y: number) => boolean, gap: (x: number, y: number) => number;
  beforeAll(() => {
    city = generateCity(normalizeParams(params as Parameters<typeof normalizeParams>[0]));
    taken = finder([
      ...city.parcels.map((p) => p.outer), ...city.transport.reserved, ...city.interchanges.flatMap((i) => i.infields as Ring[]),
      ...(city.campus ? [city.campus.site] : []), ...(city.golf ? [city.golf.site] : []), ...(city.oldTown ? [city.oldTown.outline] : []),
      ...city.waterfront.beaches.map((b) => b.ring), ...city.waterfront.promenades.map((p) => p.ring), ...city.buildings.map((b) => b.outer),
    ]);
    gap = roadGap(city);
  }, BUILD_MS);

  it("covers the land that nothing else uses, with the fields and meadows", () => {
    const { widthM: W, heightM: H } = city.bounds;
    let open = 0, wooded = 0;
    const farmed = finder((city.fields ?? []).map((f) => f.rings[0]));
    for (let y = 20; y < H - 20; y += 40) for (let x = 20; x < W - 20; x += 40) {
      // Only ground well clear of everything: verges and garden edges stay grass.
      const clear = [[0, 0], [15, 0], [-15, 0], [0, 15], [0, -15]].every(([dx, dy]) => !taken(x + dx, y + dy) && !isWater(city.terrain, x + dx, y + dy));
      if (!clear || gap(x, y) < 15) continue;
      open++;
      if (city.forest.patches.some((p) => pointInRing([x, y], p.rings[0]) && !p.rings.slice(1).some((h) => pointInRing([x, y], h))) || farmed(x, y)) wooded++;
    }
    expect(open).toBeGreaterThan(100);
    expect(wooded / open).toBeGreaterThan(0.97);
  });

  it("keeps trees off lots, streets, tracks, the airfield and water", () => {
    const { x, y, r } = city.forest.trees;
    expect(x.length).toBeGreaterThan(3_000);
    const { widthM: W, heightM: H } = city.bounds;
    let bad = 0;
    for (let k = 0; k < x.length; k++) {
      expect(x[k] > 0 && y[k] > 0 && x[k] < W && y[k] < H && r[k] > 1).toBe(true);
      if (taken(x[k], y[k]) || gap(x[k], y[k]) < 0 || isWater(city.terrain, x[k], y[k])) bad++;
    }
    // (The smooth shore cuts across water cells, and lot corners across the 5 m grid.)
    expect(bad / x.length).toBeLessThan(0.004);
  });

  it("stands thick enough to read as woodland, in mixed stands", () => {
    const { trees, areaM2 } = city.forest;
    expect(trees.x.length / (areaM2 / 10_000)).toBeGreaterThan(70); // trees per hectare
    const conifers = trees.species.filter((s) => s >= 4).length / trees.x.length;
    expect(conifers).toBeGreaterThan(0.15);
    expect(conifers).toBeLessThan(0.7);
  });

  it("is in both vector exports as areas", () => {
    const svg = citySVG(city), geo = JSON.parse(cityGeoJSON(city)) as { features: { properties: { layer: string; area_m2: number } }[] };
    expect(svg).toContain('<g id="forest">');
    const woods = geo.features.filter((f) => f.properties.layer === "forest");
    expect(woods.length).toBe(city.forest.patches.length);
    expect(Math.abs(woods.reduce((a, f) => a + f.properties.area_m2, 0) - city.forest.areaM2)).toBeLessThan(woods.length);
  });
});

describe("a tiny town on the largest map, in forest country", () => {
  let city: City;
  beforeAll(() => { city = generateCity(normalizeParams({ seed: 28, population: 1_000, areaKm2: 70 })); }, BUILD_MS);

  it("is mostly forest, within the tree limit", () => {
    expect(city.forest.areaM2 / 1e6).toBeGreaterThan(50);
    expect(city.forest.trees.x.length).toBeGreaterThan(FOREST_MAX_TREES * 0.9);
    expect(city.forest.trees.x.length).toBeLessThan(FOREST_MAX_TREES * 1.05);
    expect(city.zoning.zone.some((z) => z === ZONE.rural)).toBe(true);
  });

  it("never draws more trees at once than a graphics card likes", () => {
    const layer = new ForestLayer(city.forest);
    const c = city.bounds.widthM / 2, flat = () => 0;
    for (const [radius, mpp] of [[7000, 8], [7000, 0.5], [2500, 2.5], [900, 1], [400, 0.5]]) for (const mode of ["2d", "3d"] as const) {
      layer.update({ x: c, y: c, radius }, mpp, mode, flat);
      expect(layer.drawn).toBeGreaterThan(1_000);
      expect(layer.drawn).toBeLessThanOrEqual(Math.max(FOREST_FULL_MAX, FOREST_MAX_TREES / 3));
    }
    layer.dispose();
  });
});

describe("arterials that stop just inside the map", () => {
  const terrain = { cols: 50, rows: 50, cellM: 20, heights: new Float32Array(2500).map((_, k) => (k % 50) * 4), water: new Uint8Array(2500) } as unknown as City["terrain"];
  const road = (from: P2, to: P2) => {
    const g = new RoadGraph();
    g.addSegment({ x: from[0], y: from[1] }, { x: to[0], y: to[1] }, "arterial");
    return g;
  };

  it("run on across its edge, within the grade limit", () => {
    const g = road([700, 500], [900, 500]);
    g.nodes.forEach((n) => { n.z = n.x / 5; });
    runArterialsOut(g, terrain, 1000, 1000, () => true);
    const end = g.nodes[g.nodes.length - 1];
    expect(end.x).toBeCloseTo(1000, 6);
    expect(Math.abs(end.z - 180)).toBeLessThanOrEqual(100 * ROAD_SPECS.arterial.maxGrade);
  });

  it("stay where they are when far from the edge, or when the ground is in use", () => {
    const far = road([300, 500], [500, 500]);
    runArterialsOut(far, terrain, 1000, 1000, () => true);
    expect(far.edges.length).toBe(1);
    const built = road([700, 500], [900, 500]);
    runArterialsOut(built, terrain, 1000, 1000, () => false);
    expect(built.edges.length).toBe(1);
  });
});
