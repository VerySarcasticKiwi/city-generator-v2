import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { RoadGraph, checkPlanarity } from "../src/gen/roads/graph";
import { densityAt, segmentWet } from "../src/gen/roads/field";
import { EXIT_SPACING_M } from "../src/gen/roads/interchanges";
import { pointInRing } from "../src/gen/buildings";
import type { City } from "../src/gen/types";
import type { P2 } from "../src/gen/geom";

/** Cities with a highway through built-up land: two highways from 60k people. */
const CASES: Partial<CityParams>[] = [
  { seed: 1 },
  { seed: 2 },
  { seed: 4, water: "coast" },
  { seed: 5, water: "river", terrainRoughness: 0.8 },
  { seed: 6, water: "lake", gridRegularity: 0.2 },
  { seed: 7, population: 60_000, areaKm2: 25 },
  { seed: 2, population: 100_000, areaKm2: 40 },
  { seed: 3, population: 100_000, areaKm2: 49, centres: 3, water: "river" },
  { seed: 9, population: 30_000, areaKm2: 9, terrainRoughness: 1 },
];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }, { until: "local-streets" }) }));

function asGraph(c: City): RoadGraph {
  const g = new RoadGraph();
  for (const n of c.roads.nodes) g.addNode(n);
  for (const e of c.roads.edges) g.addEdge(e.a, e.b, e.cls, e.bridge);
  return g;
}

function adjacency(c: City): number[][] {
  const adj: number[][] = c.roads.nodes.map(() => []);
  c.roads.edges.forEach((e, k) => { adj[e.a].push(k); adj[e.b].push(k); });
  return adj;
}

/** Direction of the highway at an interchange (unit vector, sign arbitrary). */
function highwayDir(c: City, x: number, y: number): P2 {
  let best: P2 = [1, 0], bd = Infinity;
  for (const e of c.roads.edges) {
    if (e.cls !== "highway") continue;
    const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
    const d = Math.hypot((A.x + B.x) / 2 - x, (A.y + B.y) / 2 - y);
    if (d < bd) { bd = d; const L = Math.hypot(B.x - A.x, B.y - A.y); best = [(B.x - A.x) / L, (B.y - A.y) / L]; }
  }
  return best;
}

describe("highway interchanges", () => {
  it("gives every city with a highway through town at least one exit, about one per 3 km of built-up highway", () => {
    let km = 0, n = 0;
    for (const { p, c } of cities) {
      let built = 0;
      for (const e of c.roads.edges) {
        if (e.cls !== "highway") continue;
        const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
        if (densityAt(c.terrain, c.density, (A.x + B.x) / 2, (A.y + B.y) / 2) >= 150) built += Math.hypot(B.x - A.x, B.y - A.y);
      }
      if (built >= 2000) expect(c.interchanges.length, JSON.stringify(p)).toBeGreaterThanOrEqual(1);
      km += built / 1000;
      n += c.interchanges.length;
    }
    expect(km / n).toBeLessThan(3.5);
  });

  it("builds each ramp as a chain from a highway gore to a cross-street terminal", () => {
    for (const { p, c } of cities) {
      const adj = adjacency(c);
      const cls = (v: number) => adj[v].map((k) => c.roads.edges[k].cls);
      let rampEdges = 0;
      for (const ic of c.interchanges) {
        if (ic.kind === "cloverleaf") {
          expect(ic.ramps.length, JSON.stringify(p)).toBeGreaterThanOrEqual(1);
          expect(ic.ramps.length, JSON.stringify(p)).toBeLessThanOrEqual(8);
        } else {
          expect(ic.ramps.length, JSON.stringify(p)).toBe(ic.kind === "diamond" ? 4 : 2);
          expect(ic.gores.length).toBe(ic.kind === "diamond" ? 2 : 1);
        }
        rampEdges += ic.ramps.reduce((s, r) => s + r.length - 1, 0);
      }
      expect(c.roads.edges.filter((e) => e.cls === "ramp").length, JSON.stringify(p)).toBe(rampEdges);
      c.roads.nodes.forEach((_, v) => {
        const cs = cls(v);
        const ramps = cs.filter((q) => q === "ramp").length;
        if (!ramps) return;
        const others = cs.filter((q) => q !== "ramp");
        if (!others.length) {
          // Inside a ramp: a plain continuation.
          expect(ramps, JSON.stringify(p)).toBe(2);
          return;
        }
        // An end: on the highway (a gore) or on the cross street (a terminal), never a local street.
        expect(others.every((q) => q === "highway") || others.every((q) => q === "arterial"), `${JSON.stringify(p)} ${cs}`).toBe(true);
      });
    }
  });

  it("keeps ramps off water and the network planar", () => {
    for (const { p, c } of cities) {
      for (const e of c.roads.edges) {
        if (e.cls !== "ramp") continue;
        expect(segmentWet(c.terrain, c.roads.nodes[e.a], c.roads.nodes[e.b]), JSON.stringify(p)).toBe(false);
      }
      expect(checkPlanarity(asGraph(c)), JSON.stringify(p)).toEqual({ crossings: 0, duplicateEdges: 0, zeroLength: 0, nodesOnEdges: 0 });
    }
  });

  it("spaces exits along a highway and numbers them uniquely", () => {
    for (const { p, c } of cities) {
      const ics = c.interchanges;
      for (let i = 0; i < ics.length; i++) {
        expect(Number.isInteger(ics[i].exit) && ics[i].exit > 0).toBe(true);
        for (let j = i + 1; j < ics.length; j++) {
          const d = Math.hypot(ics[i].x - ics[j].x, ics[i].y - ics[j].y);
          const a = highwayDir(c, ics[i].x, ics[i].y), b = highwayDir(c, ics[j].x, ics[j].y);
          const sameWay = Math.abs(a[0] * b[0] + a[1] * b[1]) > 0.8;
          // Closer than the spacing only on two different highways (which run different ways).
          if (d < EXIT_SPACING_M) expect(sameWay, JSON.stringify(p)).toBe(false);
          if (sameWay && d < 4000) expect(ics[i].exit, JSON.stringify(p)).not.toBe(ics[j].exit);
        }
      }
    }
  });

  it("connects the highway to the streets: from every exit the whole street network is reachable", () => {
    for (const { p, c } of cities) {
      if (!c.interchanges.some((ic) => ic.kind !== "cloverleaf")) continue;
      const adj = adjacency(c);
      // Walk the network without using the highway itself.
      const ic0 = c.interchanges.find((ic) => ic.kind !== "cloverleaf")!;
      const t0 = ic0.ramps[0][ic0.ramps[0].length - 1];
      const start = c.roads.nodes.findIndex((q) => Math.hypot(q.x - t0[0], q.y - t0[1]) < 0.01);
      const seen = new Uint8Array(c.roads.nodes.length);
      const stack = [start];
      seen[start] = 1;
      while (stack.length) {
        const v = stack.pop()!;
        for (const k of adj[v]) {
          const e = c.roads.edges[k];
          if (e.cls === "highway") continue;
          const o = e.a === v ? e.b : e.a;
          if (!seen[o]) { seen[o] = 1; stack.push(o); }
        }
      }
      for (const ic of c.interchanges) {
        if (ic.kind === "cloverleaf") continue; // highway to highway
        for (const r of ic.ramps) {
          const end = r[r.length - 1];
          const n = c.roads.nodes.findIndex((q) => Math.hypot(q.x - end[0], q.y - end[1]) < 0.01);
          expect(seen[n], JSON.stringify(p)).toBe(1);
        }
      }
      const streets = c.roads.nodes.filter((_, v) => adj[v].some((k) => c.roads.edges[k].cls === "local"));
      const reached = streets.filter((q) => seen[c.roads.nodes.indexOf(q)]).length;
      expect(reached / streets.length, JSON.stringify(p)).toBeGreaterThan(0.95);
    }
  });

  it("separates two crossing highways, with a cloverleaf of loops and outer connectors where it fits", () => {
    let clovers = 0, loops = 0;
    for (const { p, c } of cities) {
      const adj = adjacency(c);
      c.roads.nodes.forEach((n, v) => {
        if (adj[v].filter((k) => c.roads.edges[k].cls === "highway").length === 4) expect(n.overpass, JSON.stringify(p)).toBe(true);
      });
      for (const ic of c.interchanges) {
        if (ic.kind !== "cloverleaf") continue;
        clovers++;

        for (const r of ic.ramps) {
          // Total turning: 180° to 300° for a loop, under 180° for an outer connector.
          let turn = 0;
          for (let k = 1; k + 1 < r.length; k++) {
            const a = Math.atan2(r[k][1] - r[k - 1][1], r[k][0] - r[k - 1][0]), b = Math.atan2(r[k + 1][1] - r[k][1], r[k + 1][0] - r[k][0]);
            let d = b - a;
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            turn += d;
          }
          const deg = Math.abs((turn * 180) / Math.PI);
          if (deg > 180) loops++;
          expect(deg, `${JSON.stringify(p)} turn`).toBeLessThan(330);
        }
      }
    }
    expect(clovers).toBeGreaterThanOrEqual(1);
    expect(loops).toBeGreaterThanOrEqual(1);
  });

  it("leaves the infields as grass: no lots or buildings between the ramps and the highway", () => {
    for (const p of [CASES[0], CASES[6]]) {
      const c = generateCity({ ...DEFAULT_PARAMS, ...p });
      expect(c.interchanges.length).toBeGreaterThan(0);
      for (const ic of c.interchanges) {
        expect(ic.infields.length, JSON.stringify(p)).toBeGreaterThanOrEqual(ic.kind === "diamond" ? 4 : ic.kind === "half-diamond" ? 2 : 1);
        for (const f of ic.infields) {
          for (const lot of c.parcels) {
            const xs = lot.outer.map((q) => q[0]), ys = lot.outer.map((q) => q[1]);
            const centre: P2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
            expect(pointInRing(centre, f) && pointInRing(lot.outer[0], f), JSON.stringify(p)).toBe(false);
          }
          for (const b of c.buildings) expect(pointInRing(b.outer[0], f), JSON.stringify(p)).toBe(false);
        }
      }
    }
  });
});
