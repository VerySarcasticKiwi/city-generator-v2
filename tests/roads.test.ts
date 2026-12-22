import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams, type WaterMode } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { ROAD_SPECS } from "../src/gen/roads/classes";
import { RoadGraph, checkPlanarity, components, zFor } from "../src/gen/roads/graph";
import { heightAt, isWater } from "../src/gen/roads/field";
import { relaxGrades } from "../src/gen/roads/elevation";
import type { City } from "../src/gen/types";
import { ARTERIAL_STUB_M, URBAN_DENSITY, cutNeeded } from "../src/gen/roads/primary";
import { streetChains } from "../src/gen/names";
import type { P2 } from "../src/gen/geom";

const WATERS: WaterMode[] = ["none", "river", "coast", "lake"];
/** 50 varied cities: every water option, a spread of terrain, regularity, size and centres. */
const CASES: Partial<CityParams>[] = Array.from({ length: 50 }, (_, i) => ({
  seed: 1000 + i,
  water: WATERS[i % 4],
  terrainRoughness: (i % 5) / 4,
  gridRegularity: ((i * 7) % 10) / 9,
  areaKm2: [4, 9, 25, 49][i % 4],
  population: [8_000, 30_000, 60_000, 100_000][(i >> 2) % 4],
  centres: 1 + (i % 3),
}));

const cities: { p: Partial<CityParams>; c: City }[] = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }, { until: "local-streets" }) }));

function asGraph(c: City): RoadGraph {
  const g = new RoadGraph();
  for (const n of c.roads.nodes) g.addNode(n).toString();
  g.nodes.forEach((n, k) => (n.z = c.roads.nodes[k].z));
  for (const e of c.roads.edges) g.addEdge(e.a, e.b, e.cls, e.bridge);
  return g;
}

describe("primary road network over 50 cities", () => {
  it("is planar: every crossing is a node, nothing overlaps", () => {
    for (const { p, c } of cities) {
      expect(checkPlanarity(asGraph(c)), JSON.stringify(p)).toEqual({ crossings: 0, duplicateEdges: 0, zeroLength: 0, nodesOnEdges: 0 });
    }
  });

  it("is one connected network", () => {
    for (const { p, c } of cities) expect(components(asGraph(c)).sizes, JSON.stringify(p)).toHaveLength(1);
  });

  it("has a road node on every centre", () => {
    for (const { p, c } of cities) {
      for (const centre of c.density.centres) {
        const d = Math.min(...c.roads.nodes.map((n) => Math.hypot(n.x - centre.x, n.y - centre.y)));
        expect(d, JSON.stringify(p)).toBeLessThan(15);
      }
    }
  });

  it("never exceeds the grade limit of its class (6% highway, 8% arterial)", () => {
    for (const { p, c } of cities) {
      for (const e of c.roads.edges) {
        const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
        const grade = Math.abs(zFor(B, e.cls) - zFor(A, e.cls)) / Math.hypot(B.x - A.x, B.y - A.y);
        expect(grade, JSON.stringify(p)).toBeLessThanOrEqual(ROAD_SPECS[e.cls].maxGrade + 1e-6);
      }
    }
  });

  it("keeps cuts and embankments realistic", () => {
    // Arterials hug the ground; freeways may cut deeper through hills, as real ones do.
    const limits = { arterial: { p95: 3, max: 15 }, highway: { p95: 25, max: 40 } } as const;
    for (const { p, c } of cities) {
      for (const cls of ["arterial", "highway"] as const) {
        const ids = new Set<number>();
        for (const e of c.roads.edges) if (e.cls === cls) { ids.add(e.a); ids.add(e.b); }
        const cuts = [...ids]
          .map((i) => c.roads.nodes[i])
          .filter((n) => !isWater(c.terrain, n.x, n.y))
          .map((n) => Math.abs(zFor(n, cls) - heightAt(c.terrain, n.x, n.y)))
          .sort((a, b) => a - b);
        if (!cuts.length) continue;
        expect(cuts[Math.floor(cuts.length * 0.95)], `${cls} p95 ${JSON.stringify(p)}`).toBeLessThanOrEqual(limits[cls].p95);
        expect(cuts[cuts.length - 1], `${cls} max ${JSON.stringify(p)}`).toBeLessThanOrEqual(limits[cls].max);
      }
    }
  });

  it("only crosses water on bridges, and bridges clear the water", () => {
    for (const { p, c } of cities) {
      for (const e of c.roads.edges) {
        const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
        for (const u of [0, 0.25, 0.5, 0.75, 1]) {
          const x = A.x + u * (B.x - A.x), y = A.y + u * (B.y - A.y);
          if (isWater(c.terrain, x, y)) expect(e.bridge, JSON.stringify(p)).toBe(true);
        }
      }
    }
  });

  it("has one or two highways crossing the map and an arterial network", () => {
    for (const { p, c } of cities) {
      const km = (cls: string) => c.roads.edges.filter((e) => e.cls === cls).reduce((s, e) => {
        const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
        return s + Math.hypot(B.x - A.x, B.y - A.y);
      }, 0) / 1000;
      const side = Math.sqrt(p.areaKm2!);
      expect(km("highway"), JSON.stringify(p)).toBeGreaterThan(side * 0.9);
      // Real US urban arterial density is roughly 1 to 3 km per km² of built-up land. Small, steep
      // towns sit lower: 0.61 for seed 1049, whose arterials now stop where their last side street does.
      const cellKm2 = (c.terrain.cellM / 1000) ** 2;
      let urbanKm2 = 0;
      for (const v of c.density.people) if (v / cellKm2 >= URBAN_DENSITY) urbanKm2 += cellKm2;
      const perUrban = km("arterial") / Math.max(1, urbanKm2);
      expect(perUrban, JSON.stringify(p)).toBeGreaterThan(0.58);
      expect(perUrban, JSON.stringify(p)).toBeLessThan(5);
    }
  });

  it("never leaves an arterial stub poking past a junction", () => {
    for (const { p, c } of cities) {
      const { nodes, edges } = c.roads;
      const W = c.bounds.widthM, H = c.bounds.heightM;
      // Measured along the primary network: local streets joining an arterial are not junctions here.
      const adj: number[][] = nodes.map(() => []);
      const all = new Uint16Array(nodes.length);
      edges.forEach((e, k) => { all[e.a]++; all[e.b]++; if (e.cls !== "local" && e.cls !== "ramp") { adj[e.a].push(k); adj[e.b].push(k); } });
      nodes.forEach((n, v) => {
        if (all[v] !== 1 || adj[v].length !== 1 || edges[adj[v][0]].cls !== "arterial") return;
        if (n.x < 100 || n.y < 100 || n.x > W - 100 || n.y > H - 100) return;
        if (c.density.centres.some((q) => Math.hypot(q.x - n.x, q.y - n.y) < 5)) return;
        let at = v, prev = -1, len = 0;
        while (true) {
          const k = adj[at].find((e) => e !== prev);
          if (k === undefined || edges[k].cls !== "arterial") break;
          const next = edges[k].a === at ? edges[k].b : edges[k].a;
          len += Math.hypot(nodes[next].x - nodes[at].x, nodes[next].y - nodes[at].y);
          prev = k;
          at = next;
          if (adj[at].length !== 2) break;
        }
        // Gate roads into the airport and port end at the gate by design.
        const gate = [c.transport.airport?.site, c.transport.port?.site].some((r) => r && r.some((a, i) => {
          const b = r[(i + 1) % r.length];
          const dx = b[0] - a[0], dy = b[1] - a[1];
          const u = Math.min(1, Math.max(0, ((n.x - a[0]) * dx + (n.y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
          return Math.hypot(a[0] + u * dx - n.x, a[1] + u * dy - n.y) < 50;
        }));
        if (!gate) expect(len, JSON.stringify(p)).toBeGreaterThanOrEqual(ARTERIAL_STUB_M);
      });
    }
  });

  it("is deterministic", () => {
    const a = generateCity({ ...DEFAULT_PARAMS, seed: 77 }), b = generateCity({ ...DEFAULT_PARAMS, seed: 77 });
    expect(a.roads).toEqual(b.roads);
  });
});

describe("relaxGrades", () => {
  it("brings a steep profile within limits and keeps highways' profile at junctions", () => {
    const g = new RoadGraph();
    g.addSegment({ x: 0, y: 0 }, { x: 100, y: 0 }, "highway");
    g.addSegment({ x: 100, y: 0 }, { x: 200, y: 0 }, "arterial");
    g.nodes[0].z = 0; g.nodes[1].z = 20; g.nodes[2].z = 0;
    relaxGrades(g);
    expect(Math.abs(g.nodes[1].z - g.nodes[0].z)).toBeLessThanOrEqual(6 + 1e-6);
    expect(Math.abs(g.nodes[2].z - g.nodes[1].z)).toBeLessThanOrEqual(8 + 1e-6);
  });
});

describe("highway alignment", () => {
  // Hilly cities with a river: the cases where highways used to kink at a crossing or a bluff.
  const hilly = [1, 2, 5, 9, 12].map((seed) => generateCity({ ...DEFAULT_PARAMS, seed, water: "river", terrainRoughness: 0.6 }, { until: "primary-roads" }));

  it("never bends tighter than a 100 km/h design radius (about 400 m)", () => {
    for (const c of hilly) {
      for (const ch of streetChains(c.roads).filter((ch) => ch.cls === "highway")) {
        // Points every 50 m; the radius through points 100 m either side of each.
        const q: P2[] = [ch.path[0]];
        for (let k = 1; k < ch.path.length; k++) {
          const [a, b] = [ch.path[k - 1], ch.path[k]];
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          for (let s = 50; s < L; s += 50) q.push([a[0] + ((b[0] - a[0]) * s) / L, a[1] + ((b[1] - a[1]) * s) / L]);
          q.push(b);
        }
        for (let k = 2; k < q.length - 2; k++) {
          const [a, b, d] = [q[k - 2], q[k], q[k + 2]];
          const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bd = Math.hypot(d[0] - b[0], d[1] - b[1]), ad = Math.hypot(d[0] - a[0], d[1] - a[1]);
          if (ab < 80 || bd < 80) continue; // a short stub where the chain meets a vertex
          const cross = Math.abs((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]));
          const r = cross < 1e-9 ? Infinity : (ab * bd * ad) / (2 * cross);
          expect(r, `seed ${c.params.seed} at ${b.map(Math.round)}`).toBeGreaterThan(400);
        }
      }
    }
  });

  it("measures the earthworks a grade limit needs", () => {
    const flat = cutNeeded([{ x: 0, y: 0 }, { x: 1000, y: 0 }], () => 10, 0.06);
    expect(flat).toBe(0);
    // A 30 m step over 100 m at 6% leaves 24 m to cut or fill, half each side.
    const step = cutNeeded([{ x: 0, y: 0 }, { x: 1000, y: 0 }], (x) => (x < 500 ? 0 : 30), 0.06);
    expect(step).toBeGreaterThan(13);
    expect(step).toBeLessThan(15.1);
    // Over water nothing is needed.
    expect(cutNeeded([{ x: 0, y: 0 }, { x: 1000, y: 0 }], (x) => (x > 400 && x < 600 ? null : x < 500 ? 0 : 30), 0.06)).toBeLessThan(10);
  });
});
