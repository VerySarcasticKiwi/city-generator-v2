import { describe, expect, it } from "vitest";
import { RoadGraph, checkPlanarity, components, SNAP_M } from "../src/gen/roads/graph";
import { Rng } from "../src/gen/rng";

const clean = (g: RoadGraph) => expect(checkPlanarity(g)).toEqual({ crossings: 0, duplicateEdges: 0, zeroLength: 0, nodesOnEdges: 0 });

describe("RoadGraph", () => {
  it("splits two crossing segments into four edges at one node", () => {
    const g = new RoadGraph();
    g.addSegment({ x: 0, y: 0 }, { x: 100, y: 0 }, "arterial");
    g.addSegment({ x: 50, y: -50 }, { x: 50, y: 50 }, "arterial");
    expect(g.edges).toHaveLength(4);
    expect(g.nodes).toHaveLength(5);
    const centre = g.nearestNode({ x: 50, y: 0 }, 0.01);
    expect(g.degree(centre)).toBe(4);
    clean(g);
  });

  it("snaps nearby endpoints and T-junctions onto existing roads", () => {
    const g = new RoadGraph();
    g.addSegment({ x: 0, y: 0 }, { x: 100, y: 0 }, "arterial");
    g.addSegment({ x: 100 + SNAP_M / 2, y: 3 }, { x: 200, y: 0 }, "arterial");
    expect(g.nodes).toHaveLength(3);
    g.addSegment({ x: 40, y: 5 }, { x: 40, y: 100 }, "arterial"); // T onto the first road
    const t = g.nearestNode({ x: 40, y: 0 }, 0.01);
    expect(t).toBeGreaterThanOrEqual(0);
    expect(g.degree(t)).toBe(3);
    clean(g);
  });

  it("does not duplicate an existing road or add one at a sliver angle", () => {
    const g = new RoadGraph();
    g.addSegment({ x: 0, y: 0 }, { x: 100, y: 0 }, "arterial");
    g.addSegment({ x: 0, y: 0 }, { x: 100, y: 0 }, "arterial");
    g.addSegment({ x: 0, y: 0 }, { x: 100, y: 8 + SNAP_M }, "arterial"); // about 11° off
    expect(g.edges).toHaveLength(1);
    clean(g);
  });

  it("stays planar under many random segments", () => {
    const rng = new Rng(5);
    const g = new RoadGraph();
    for (let k = 0; k < 300; k++) {
      const x = rng.range(0, 2000), y = rng.range(0, 2000), a = rng.range(0, Math.PI * 2), l = rng.range(50, 400);
      g.addSegment({ x, y }, { x: x + Math.cos(a) * l, y: y + Math.sin(a) * l }, rng.next() < 0.3 ? "highway" : "arterial");
    }
    clean(g);
    expect(components(g).sizes.length).toBeGreaterThan(0);
  });
});
