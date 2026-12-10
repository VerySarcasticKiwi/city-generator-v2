import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { ROAD_SPECS, type RoadClass } from "../src/gen/roads/classes";
import { buildRoadGeometry, type Junction, type Material } from "../src/render/roads/geometry";
import { CROSS_SECTIONS } from "../src/render/roads/crossSections";
import { buildRoadMesh, MARKINGS_MAX_MPP } from "../src/render/roads/RoadMesh";
import type { RoadNetwork } from "../src/gen/types";
import type { P2 } from "../src/gen/geom";

const node = (x: number, y: number) => ({ x, y, z: 0 });
function net(nodes: [number, number][], edges: [number, number, RoadClass][]): RoadNetwork {
  return { nodes: nodes.map(([x, y]) => node(x, y)), edges: edges.map(([a, b, cls]) => ({ a, b, cls, bridge: false })) };
}
const verts = (tris: number[] | undefined) => {
  const out: [number, number, number][] = [];
  for (let i = 0; tris && i < tris.length; i += 3) out.push([tris[i], tris[i + 1], tris[i + 2]]);
  return out;
};
const extent = (vs: [number, number, number][], k: 0 | 1) => [Math.min(...vs.map((v) => v[k])), Math.max(...vs.map((v) => v[k]))];

function simple(poly: P2[]): boolean {
  const n = poly.length;
  const cross = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const a = poly[i], b = poly[(i + 1) % n], c = poly[j], d = poly[(j + 1) % n];
      const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
      if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))) return false;
    }
  }
  return true;
}
const area = (p: P2[]) => p.reduce((s, a, i) => s + (a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1]), 0) / 2;

/** Arms meet the junction on shared kerb points, and the junction never reaches into an arm. */
function checkJunction(j: Junction, c: P2) {
  expect(simple(j.pavement)).toBe(true);
  expect(area(j.pavement)).toBeGreaterThan(0);
  for (const a of j.arms) {
    const hp = CROSS_SECTIONS[a.cls].halfPavement;
    expect(Math.hypot(a.left[0] - a.right[0], a.left[1] - a.right[1])).toBeCloseTo(2 * hp, 6);
    for (const p of j.pavement) {
      const along = (p[0] - c[0]) * a.dir[0] + (p[1] - c[1]) * a.dir[1];
      const across = -(p[0] - c[0]) * a.dir[1] + (p[1] - c[1]) * a.dir[0];
      if (Math.abs(across) < hp - 1e-6) expect(along).toBeLessThanOrEqual(a.setback + 1e-6);
    }
  }
}

describe("road surface geometry", () => {
  it("draws each class at its scale-table widths", () => {
    for (const cls of ["local", "arterial", "highway"] as RoadClass[]) {
      const g = buildRoadGeometry(net([[0, 0], [50, 0], [100, 0], [150, 0], [200, 0]], [[0, 1, cls], [1, 2, cls], [2, 3, cls], [3, 4, cls]]));
      // Away from the ends (local dead ends get turning circles).
      const asphalt = verts(g.tris.get(`asphalt-${cls}` as Material)).filter((v) => v[0] > 40 && v[0] < 160);
      const [y0, y1] = extent(asphalt, 1);
      expect(y1 - y0, cls).toBeCloseTo(ROAD_SPECS[cls].pavementM, 6);
      const xs = CROSS_SECTIONS[cls];
      expect(2 * xs.halfOuter, cls).toBeLessThanOrEqual(ROAD_SPECS[cls].rightOfWayM);
      const outer = Math.max(...xs.bands.map((b) => b.to));
      expect(outer, cls).toBeCloseTo(xs.halfOuter, 6);
      if (cls !== "highway") {
        const sw = verts(g.tris.get("sidewalk")).filter((v) => v[0] > 40 && v[0] < 160);
        expect(extent(sw, 1)[1], cls).toBeCloseTo(xs.halfOuter, 6);
      }
    }
  });

  it("joins a crossroads and a T-junction without gaps or overlaps", () => {
    const cross = buildRoadGeometry(net([[0, 0], [-150, 0], [150, 0], [0, -150], [0, 150]], [[0, 1, "arterial"], [0, 2, "arterial"], [0, 3, "local"], [0, 4, "local"]]));
    expect(cross.junctions).toHaveLength(1);
    checkJunction(cross.junctions[0], [0, 0]);
    const tee = buildRoadGeometry(net([[0, 0], [-150, 0], [150, 0], [40, 150]], [[0, 1, "local"], [0, 2, "local"], [0, 3, "local"]]));
    checkJunction(tee.junctions[0], [0, 0]);
    // Each arm's ribbon starts exactly on the junction's kerb points.
    const asphalt = verts(tee.tris.get("asphalt-local"));
    for (const a of tee.junctions[0].arms) {
      for (const p of [a.left, a.right]) expect(asphalt.some((v) => Math.hypot(v[0] - p[0], v[1] - p[1]) < 1e-9)).toBe(true);
    }
  });

  it("runs ways straight through highway overpasses", () => {
    const g = buildRoadGeometry({
      nodes: [{ ...node(0, 0), overpass: true, zMinor: 0 }, node(-300, 0), node(300, 0), node(0, -300), node(0, 300)],
      edges: [{ a: 0, b: 1, cls: "highway", bridge: false }, { a: 0, b: 2, cls: "highway", bridge: false }, { a: 0, b: 3, cls: "arterial", bridge: false }, { a: 0, b: 4, cls: "arterial", bridge: false }],
    });
    expect(g.junctions).toHaveLength(0);
    expect(g.ways).toHaveLength(2);
  });

  it("carries two crossing highways straight through, one bridging the other", () => {
    const g = buildRoadGeometry({
      nodes: [{ ...node(0, 0), overpass: true, zMinor: 0 }, node(-300, 10), node(300, -10), node(10, -300), node(-10, 300)],
      edges: [{ a: 0, b: 1, cls: "highway", bridge: false }, { a: 0, b: 3, cls: "highway", bridge: false }, { a: 0, b: 2, cls: "highway", bridge: false }, { a: 0, b: 4, cls: "highway", bridge: false }],
    });
    expect(g.junctions).toHaveLength(0);
    expect(g.ways).toHaveLength(2);
    for (const w of g.ways) expect(w.nodes.length).toBe(3);
    expect(g.ways.filter((w) => (w.lift ?? 0) > 0)).toHaveLength(1);
  });

  it("ends ramps under the highway they leave, with no junction pavement", () => {
    const g = buildRoadGeometry(net([[0, 0], [-300, 0], [300, 0], [200, 30], [-200, -30]], [[1, 0, "highway"], [0, 2, "highway"], [0, 3, "ramp"], [0, 4, "ramp"]]));
    expect(g.junctions).toHaveLength(0);
    expect(g.ways.filter((w) => w.cls === "highway")).toHaveLength(1);
  });

  it("builds clean junctions across a whole city", () => {
    const c = generateCity({ ...DEFAULT_PARAMS, seed: 31 }, { until: "local-streets" });
    const g = buildRoadGeometry(c.roads);
    expect(g.junctions.length).toBeGreaterThan(200);
    let bad = 0;
    for (const j of g.junctions) {
      const n = c.roads.nodes[j.node];
      try {
        checkJunction(j, [n.x, n.y]);
      } catch {
        bad++;
      }
    }
    expect(bad / g.junctions.length).toBeLessThan(0.01);
  });

  it("keeps markings in their own group for close zoom only", () => {
    const c = generateCity({ ...DEFAULT_PARAMS, seed: 32, areaKm2: 9 }, { until: "local-streets" });
    const { group, markings } = buildRoadMesh(c.roads);
    expect(markings.children.length).toBeGreaterThan(0);
    expect(group.children).toContain(markings);
    expect(MARKINGS_MAX_MPP).toBeLessThan(1);
  });
});
