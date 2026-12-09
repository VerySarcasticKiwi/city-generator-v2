import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { pointInRing } from "../src/gen/buildings";
import { segIntersect } from "../src/gen/roads/graph";
import { heightAt, isWater } from "../src/gen/roads/field";
import { ZONE } from "../src/gen/zoning";
import { RAIL_MAX_GRADE } from "../src/gen/special/rail";
import { RUNWAY_MAX_GRADE, airportLayout } from "../src/gen/special/airport";

const CASES: Partial<CityParams>[] = [
  { seed: 1 },
  { seed: 4, water: "coast" },
  { seed: 6, terrainRoughness: 0.9 },
  { seed: 5, population: 10_000, areaKm2: 10 },
];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }, { until: "buildings" }) }));
const tag = (p: Partial<CityParams>) => JSON.stringify(p);

describe("railway", () => {
  it("runs edge to edge through a station near downtown", () => {
    for (const { p, c } of cities) {
      const r = c.transport.rail!;
      expect(r, tag(p)).toBeTruthy();
      const [a, b] = [r.main[0], r.main[r.main.length - 1]];
      const onEdge = (q: { x: number; y: number }) =>
        Math.min(q.x, q.y, c.bounds.widthM - q.x, c.bounds.heightM - q.y) < 5;
      expect(onEdge(a) && onEdge(b), tag(p)).toBe(true);
      const s = r.station!;
      const centre = c.density.centres[0];
      const d = Math.hypot(s.centre[0] - centre.x, s.centre[1] - centre.y);
      expect(d, tag(p)).toBeGreaterThan(250);
      expect(d, tag(p)).toBeLessThan(750);
    }
  });

  it("never climbs more than 2% between samples", () => {
    for (const { p, c } of cities) {
      const m = c.transport.rail!.main;
      for (let k = 0; k < m.length - 1; k++) {
        const run = Math.hypot(m[k + 1].x - m[k].x, m[k + 1].y - m[k].y);
        expect(Math.abs(m[k + 1].z - m[k].z) / run, tag(p)).toBeLessThanOrEqual(RAIL_MAX_GRADE + 1e-9);
      }
    }
  });

  it("is crossed only by arterials at grade and highways on bridges, never by local streets", () => {
    for (const { p, c } of cities) {
      const m = c.transport.rail!.main;
      const { nodes, edges } = c.roads;
      const crossed = new Set<string>();
      for (const e of edges) {
        const A = nodes[e.a], B = nodes[e.b];
        for (let k = 0; k < m.length - 1; k++) {
          if (Math.max(A.x, B.x) < Math.min(m[k].x, m[k + 1].x) || Math.min(A.x, B.x) > Math.max(m[k].x, m[k + 1].x)) continue;
          if (segIntersect(m[k], m[k + 1], A, B)) crossed.add(e.cls);
        }
      }
      expect(crossed.has("local"), tag(p)).toBe(false);
      for (const x of c.transport.rail!.crossings) expect(x.kind === "level" || x.kind === "overpass").toBe(true);
    }
  });

  it("keeps lots off the tracks", () => {
    for (const { p, c } of cities) {
      const m = c.transport.rail!.main;
      for (const q of c.parcels) {
        for (let k = 0; k < m.length; k += 5) expect(pointInRing([m[k].x, m[k].y], q.outer), tag(p)).toBe(false);
      }
    }
  });

  it("lays a freight yard of 3 to 5 tracks where there is room", () => {
    const withYard = cities.filter(({ c }) => c.transport.rail!.yard);
    expect(withYard.length).toBeGreaterThanOrEqual(2);
    for (const { c } of withYard) {
      const n = c.transport.rail!.sidings.length;
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(5);
    }
  });
});

describe("airport", () => {
  const withAirport = cities.filter(({ c }) => c.transport.airport);

  it("is placed in at least one test city", () => {
    expect(withAirport.length).toBeGreaterThanOrEqual(1);
  });

  it("has a runway to scale for the population", () => {
    for (const { c } of withAirport) {
      const a = c.transport.airport!;
      const lay = airportLayout(c.params.population);
      const [A, B] = a.axis;
      expect(Math.hypot(B[0] - A[0], B[1] - A[1])).toBeCloseTo(lay.L, 6);
      expect(a.widthM).toBe(lay.rw);
    }
  });

  it("sits only on flat, dry land", () => {
    for (const { c } of withAirport) {
      const a = c.transport.airport!;
      const t = c.terrain;
      const [A, B] = a.axis;
      for (let k = 0; k < 20; k++) {
        const p = (u: number) => [A[0] + u * (B[0] - A[0]), A[1] + u * (B[1] - A[1])] as const;
        const [x0, y0] = p(k / 20), [x1, y1] = p((k + 1) / 20);
        const grade = Math.abs(heightAt(t, x1, y1) - heightAt(t, x0, y0)) / Math.hypot(x1 - x0, y1 - y0);
        expect(grade).toBeLessThanOrEqual(RUNWAY_MAX_GRADE * 1.5); // sampled finer than the 100 m siting check
      }
      for (const [x, y] of a.site) expect(isWater(t, x, y)).toBe(false);
    }
  });

  it("keeps roads and the railway off the airfield", () => {
    for (const { c } of withAirport) {
      const a = c.transport.airport!;
      const { nodes, edges } = c.roads;
      for (const e of edges) {
        const A = nodes[e.a], B = nodes[e.b];
        const mid: [number, number] = [(A.x + B.x) / 2, (A.y + B.y) / 2];
        expect(pointInRing(mid, a.runway)).toBe(false);
      }
      for (const q of c.transport.rail!.main) expect(pointInRing([q.x, q.y], a.site)).toBe(false);
    }
  });

  it("adds a depot, terminal and hangars at true size", () => {
    for (const { p, c: full } of cities) {
      const special = full.buildings.filter((b) => b.parcel < 0);
      expect(special.filter((b) => b.kind === "station").length, tag(p)).toBe(full.transport.rail?.station ? 1 : 0);
      if (full.transport.airport) {
        const term = special.find((b) => b.kind === "terminal")!;
        expect(term.footprintM2).toBeGreaterThan(400);
        expect(special.filter((b) => b.kind === "hangar").length).toBeGreaterThanOrEqual(2);
      }
      for (const b of special) expect(b.residents).toBe(0);
    }
  });

  it("zones its land and the railway as a district of its own", () => {
    for (const { p, c } of cities) {
      const z = c.zoning.zone;
      const t = c.terrain;
      const at = (x: number, y: number) => z[Math.floor(y / t.cellM) * t.cols + Math.floor(x / t.cellM)];
      const m = c.transport.rail!.main;
      const mid = m[m.length >> 1];
      if (!isWater(t, mid.x, mid.y)) expect(at(mid.x, mid.y), tag(p)).toBe(ZONE.transport);
      const a = c.transport.airport;
      if (a) {
        const [A, B] = a.axis;
        expect(at((A[0] + B[0]) / 2, (A[1] + B[1]) / 2), tag(p)).toBe(ZONE.transport);
      }
    }
  });
});
