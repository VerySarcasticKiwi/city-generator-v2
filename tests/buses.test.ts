import { describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { BUS_STOP_SPACING_M, BUS_WALK_M, BUS_MIN_POPULATION } from "../src/gen/special/buses";
import { distToSegment, ringCentroid, type P2 } from "../src/gen/geom";
import { Inspector } from "../src/render/inspect";
import { landmarkFits, LANDMARKS } from "../src/landmarkList";

const make = (p: Partial<CityParams>) => generateCity({ ...DEFAULT_PARAMS, ...p });
const city = make({});
const { routes, stops } = city.buses;

describe("bus routes and stops", () => {
  it("runs a handful of numbered, named routes on arterials and streets, never highways", () => {
    expect(routes.length).toBeGreaterThanOrEqual(4);
    expect(routes.length).toBeLessThanOrEqual(14);
    const edge = new Map<string, string>();
    const k = (p: P2) => `${p[0]},${p[1]}`;
    for (const e of city.roads.edges) {
      const A = city.roads.nodes[e.a], B = city.roads.nodes[e.b];
      edge.set(`${k([A.x, A.y])}|${k([B.x, B.y])}`, e.cls);
      edge.set(`${k([B.x, B.y])}|${k([A.x, A.y])}`, e.cls);
    }
    routes.forEach((r, i) => {
      expect(r.number).toBe(i + 1);
      expect(r.name.length).toBeGreaterThan(3);
      for (let j = 1; j < r.path.length; j++) expect(["arterial", "local", "lane"]).toContain(edge.get(`${k(r.path[j - 1])}|${k(r.path[j])}`));
    });
  });

  it("puts most homes within a quarter mile of a stop", () => {
    let all = 0, near = 0;
    for (const b of city.buildings) {
      if (!b.residents) continue;
      const c = ringCentroid(b.outer);
      all += b.residents;
      if (stops.some((s) => Math.hypot(s.x - c[0], s.y - c[1]) <= BUS_WALK_M)) near += b.residents;
    }
    expect(near / all).toBeGreaterThan(0.75);
  });

  it("spaces stops about every 350 m along each route, on the route, off bridges", () => {
    const gaps: number[] = [];
    for (const r of routes) {
      for (let j = 1; j < r.stops.length; j++) {
        const a = stops[r.stops[j - 1]], b = stops[r.stops[j]];
        gaps.push(Math.hypot(a.x - b.x, a.y - b.y));
      }
      for (const i of r.stops) {
        const s = stops[i];
        expect(s.routes).toContain(r.number);
        const d = Math.min(...r.path.slice(1).map((q, j) => distToSegment([s.x, s.y], r.path[j], q)));
        // Shared stops sit on whichever route placed them first, within the merge distance.
        expect(d).toBeLessThan(s.routes.length > 1 ? 90 : 1);
      }
    }
    gaps.sort((a, b) => a - b);
    const median = gaps[gaps.length >> 1];
    expect(median).toBeGreaterThan(BUS_STOP_SPACING_M * 0.75);
    expect(median).toBeLessThan(BUS_STOP_SPACING_M * 1.2);
    for (const s of stops) {
      for (const e of city.roads.edges) {
        if (!e.bridge) continue;
        const A = city.roads.nodes[e.a], B = city.roads.nodes[e.b];
        expect(distToSegment([s.x, s.y], [A.x, A.y], [B.x, B.y])).toBeGreaterThan(0.5);
      }
    }
  });

  it("names stops after their street and cross street, with shelters at busy ones", () => {
    expect(stops.filter((s) => s.name.includes(" & ")).length / stops.length).toBeGreaterThan(0.7);
    expect(stops.some((s) => s.shelter)).toBe(true);
    expect(stops.some((s) => !s.shelter)).toBe(true);
    for (const s of stops) if (s.routes.length > 1) expect(s.shelter).toBe(true);
  });

  it("shows a stop's routes when clicked", () => {
    const s = stops.find((q) => q.routes.length === 1)!;
    const nx = Math.sin(s.angle), ny = -Math.cos(s.angle);
    const p: P2 = [s.x + nx * (s.offsetM + 1), s.y + ny * (s.offsetM + 1)];
    const info = new Inspector(city).at([p[0], p[1], 1000], [0, 0, -1]);
    expect(info?.subtitle).toBe("Bus stop");
    expect(info?.title).toBe(s.name);
    expect(info?.rows[0][1]).toContain(String(s.routes[0]));
  });

  it("leaves small towns and unticked buses without a bus network", () => {
    expect(make({ population: BUS_MIN_POPULATION - 1_000 }).buses.routes).toEqual([]);
    const small = make({ population: 8_000 }).buses;
    expect(small.routes.length).toBeGreaterThanOrEqual(1);
    expect(small.routes.length).toBeLessThanOrEqual(3);
    expect(make({ skip: ["buses"] }).buses).toEqual({ routes: [], stops: [] });
    expect(landmarkFits({ ...DEFAULT_PARAMS, population: 3_000 }, LANDMARKS.find((e) => e.id === "buses")!).why).toBe("5k+ people");
  });
});
