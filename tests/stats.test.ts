import { describe, expect, it } from "vitest";
import { RoadGraph } from "../src/gen/roads/graph";
import { compareToReference, networkStats, type NetworkStats, type ReferenceCity } from "../src/gen/roads/stats";
import { bboxFor, clip, graphFromOverpass, REFERENCE_CITIES, type OverpassWay } from "../tools/osm";
import { DEFAULT_PARAMS } from "../src/params";
import { generateCity } from "../src/gen/pipeline";

/** n × n street grid with the given spacing, in a frame with a 100 m margin. */
function grid(n: number, spacing: number) {
  const g = new RoadGraph();
  const off = 100, len = (n - 1) * spacing;
  for (let k = 0; k < n; k++) {
    g.addSegment({ x: off, y: off + k * spacing }, { x: off + len, y: off + k * spacing }, "local");
    g.addSegment({ x: off + k * spacing, y: off }, { x: off + k * spacing, y: off + len }, "local");
  }
  return { g, frame: { widthM: len + 2 * off, heightM: len + 2 * off } };
}

describe("network statistics", () => {
  it("scores a perfect grid as fully ordered, with square blocks and 4-way junctions", () => {
    const { g, frame } = grid(6, 100);
    const s = networkStats(g, frame);
    expect(s.orientationEntropy).toBeCloseTo(Math.log(4), 6);
    expect(s.orientationOrder).toBeCloseTo(1, 6);
    expect(s.blockMedianM2).toBeCloseTo(10_000, 0);
    // 16 inner crossings, 16 edge T-junctions, 4 corners of degree 2 are not street nodes.
    expect(s.fourWayShare).toBeCloseTo(16 / 32, 6);
    expect(s.threeWayShare).toBeCloseTo(16 / 32, 6);
    expect(s.deadEndShare).toBe(0);
    // Corners have degree 2, so the two edges around each corner form one 200 m segment.
    expect(s.meanSegmentM).toBeCloseTo(6000 / 56, 6);
  });

  it("counts dead ends and rates a star of many bearings as disordered", () => {
    // Two stars of nine rays, 0°, 20°, … and 10°, 30°, …: with reverse bearings every 10° bin is
    // used once, and rays at one node stay 20° apart (above the 12° sliver limit for arterials;
    // local streets need 30°).
    const g = new RoadGraph();
    for (const [cx, off] of [[300, 0], [800, 10]]) {
      for (let k = 0; k < 9; k++) {
        const a = ((off + k * 20) * Math.PI) / 180;
        g.addSegment({ x: cx, y: 500 }, { x: cx + 200 * Math.cos(a), y: 500 + 200 * Math.sin(a) }, "arterial");
      }
    }
    const s = networkStats(g, { widthM: 1100, heightM: 1000 });
    expect(s.deadEndShare).toBeCloseTo(18 / 20, 6);
    expect(s.orientationEntropy).toBeCloseTo(Math.log(36), 2);
    expect(s.orientationOrder).toBeLessThan(0.01);
  });

  it("measures generated cities with finite, plausible values", () => {
    const c = generateCity({ ...DEFAULT_PARAMS, seed: 11 }, { until: "local-streets" });
    const g = new RoadGraph();
    for (const n of c.roads.nodes) g.addNode(n);
    for (const e of c.roads.edges) g.addEdge(e.a, e.b, e.cls, e.bridge);
    const s = networkStats(g, c.bounds);
    for (const [k, v] of Object.entries(s)) expect(Number.isFinite(v), k).toBe(true);
    expect(s.deadEndShare + s.threeWayShare + s.fourWayShare).toBeCloseTo(1, 6);
    expect(s.meanSegmentM).toBeGreaterThan(50);
    expect(s.meanSegmentM).toBeLessThan(400);
  });
});

describe("OpenStreetMap import", () => {
  it("clips segments to the frame", () => {
    expect(clip({ x: -10, y: 5 }, { x: 10, y: 5 }, 100, 100)).toEqual([{ x: 0, y: 5 }, { x: 10, y: 5 }]);
    expect(clip({ x: -10, y: -5 }, { x: -1, y: -1 }, 100, 100)).toBeNull();
  });

  it("builds a planar graph from Overpass ways, keeping only public streets", () => {
    const bbox: [number, number, number, number] = [40, -105, 40.01, -104.99];
    const way = (highway: string, pts: [number, number][]): OverpassWay => ({ type: "way", tags: { highway }, geometry: pts.map(([lat, lon]) => ({ lat, lon })) });
    const { g, widthM, heightM } = graphFromOverpass(
      [
        way("residential", [[40.005, -105.01], [40.005, -104.98]]), // runs past both sides
        way("primary", [[40.001, -104.995], [40.009, -104.995]]),
        way("service", [[40.002, -104.999], [40.002, -104.991]]),
        way("footway", [[40.003, -104.999], [40.003, -104.991]]),
      ],
      bbox,
    );
    expect(widthM).toBeCloseTo(0.01 * 111_320 * Math.cos((40.005 * Math.PI) / 180), 0);
    expect(heightM).toBeCloseTo(1113.2, 0);
    expect(g.edges).toHaveLength(4); // the two streets split at their crossing
    expect(g.nodes.filter((_, k) => g.degree(k) === 4)).toHaveLength(1);
  });

  it("uses a 5 × 5 km extract around each reference downtown", () => {
    expect(REFERENCE_CITIES.map((c) => c.name)).toEqual(["Boulder, CO", "Santa Barbara, CA", "Burlington, VT", "Bend, OR"]);
    const [s, , n] = bboxFor(REFERENCE_CITIES[0]);
    expect((n - s) * 111.32).toBeCloseTo(5, 6);
  });
});

describe("reference comparison", () => {
  const stats = (v: number) => Object.fromEntries(
    ["streetNodes", "deadEndShare", "threeWayShare", "fourWayShare", "meanDegree", "builtKm2", "intersectionDensity", "streetDensity", "meanSegmentM", "blockMedianM2", "blockP25M2", "blockP75M2", "orientationEntropy", "orientationOrder"].map((k) => [k, v]),
  ) as unknown as NetworkStats;
  const ref = (name: string, v: number): ReferenceCity => ({ name, source: { bbox: [0, 0, 0, 0], fetched: "", overpassQuery: "" }, stats: stats(v) });

  it("passes only when every metric lies within the reference range", () => {
    const refs = [ref("a", 1), ref("b", 3)];
    expect(compareToReference(stats(2), refs).pass).toBe(true);
    expect(compareToReference(stats(1), refs).pass).toBe(true);
    const out = compareToReference({ ...stats(2), meanDegree: 3.5 }, refs);
    expect(out.pass).toBe(false);
    expect(out.checks.filter((c) => !c.pass).map((c) => c.key)).toEqual(["meanDegree"]);
  });

  it("refuses to judge without reference data", () => {
    expect(() => compareToReference(stats(2), [])).toThrow(/no reference data/);
  });
});
