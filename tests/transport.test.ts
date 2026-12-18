import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { pointInRing } from "../src/gen/buildings";
import { segIntersect, zFor } from "../src/gen/roads/graph";
import { ROAD_SPECS } from "../src/gen/roads/classes";
import { heightAt, isWater } from "../src/gen/roads/field";
import { ZONE } from "../src/gen/zoning";
import { FRONTAGE_OFFSET_M, RAIL_MAX_GRADE, RAIL_MIN_RADIUS_M, STATION_PLAZA_DEPTH_M, radius3 } from "../src/gen/special/rail";
import { CLEARANCE_M } from "../src/gen/roads/local";
import { AIRPORT_MIN_POPULATION, RUNWAY_MAX_GRADE, airportLayout } from "../src/gen/special/airport";
import { WATER } from "../src/gen/terrain";

const CASES: Partial<CityParams>[] = [
  { seed: 1 },
  { seed: 4, water: "coast" },
  { seed: 6, terrainRoughness: 0.9 },
  { seed: 5, population: 10_000, areaKm2: 10 },
  { seed: 12, water: "lake" },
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

  it("has no curve tighter than the minimum radius, even in rough hills", () => {
    const rough = [{ seed: 3, terrainRoughness: 1 }, { seed: 11, terrainRoughness: 0.7 }, { seed: 1, terrainRoughness: 1 }]
      .map((p) => ({ p, m: generateCity({ ...DEFAULT_PARAMS, ...p }, { until: "transport" }).transport.rail!.main }));
    for (const { p, m } of [...cities.map(({ p, c }) => ({ p, m: c.transport.rail!.main })), ...rough]) {
      for (let k = 1; k + 1 < m.length; k++) {
        expect(radius3(m[k - 1], m[k], m[k + 1]), `${tag(p)} at ${k}`).toBeGreaterThanOrEqual(RAIL_MIN_RADIUS_M - 5);
      }
    }
  });

  it("runs straight along the platform", () => {
    for (const { p, c } of cities) {
      const r = c.transport.rail!;
      const s = r.station!;
      const [ox, oy] = s.centre, [ux, uy] = s.dir;
      for (const q of r.main) {
        const along = (q.x - ox) * ux + (q.y - oy) * uy;
        if (Math.abs(along) > 100) continue;
        expect(Math.abs(-(q.x - ox) * uy + (q.y - oy) * ux), tag(p)).toBeLessThan(0.5);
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

  it("keeps cul-de-sacs clear of the tracks, with streets meeting the line at a street alongside it", () => {
    for (const { p, c } of cities) {
      const m = c.transport.rail!.main;
      const { nodes, edges } = c.roads;
      const deg = new Map<number, string[]>();
      for (const e of edges) for (const v of [e.a, e.b]) deg.set(v, [...(deg.get(v) ?? []), e.cls]);
      const toTrack = (q: { x: number; y: number }) => {
        let best = Infinity;
        for (let k = 0; k < m.length - 1; k++) best = Math.min(best, distToSeg(q, m[k], m[k + 1]));
        return best;
      };
      let alongside = 0;
      for (const [v, cls] of deg) {
        if (cls.length === 1 && cls[0] === "local") expect(toTrack(nodes[v]), tag(p)).toBeGreaterThanOrEqual(CLEARANCE_M);
      }
      for (const e of edges) {
        if (e.cls !== "local") continue;
        const d = toTrack({ x: (nodes[e.a].x + nodes[e.b].x) / 2, y: (nodes[e.a].y + nodes[e.b].y) / 2 });
        if (Math.abs(d - FRONTAGE_OFFSET_M) < 3) alongside++;
      }
      expect(alongside, tag(p)).toBeGreaterThan(0);
    }
  });

  it("fronts the station forecourt on a street", () => {
    for (const { p, c } of cities) {
      const st = c.transport.rail!.station;
      if (!st) continue;
      const v = [-st.dir[1], st.dir[0]];
      const { nodes, edges } = c.roads;
      let front = 0;
      for (const e of edges) {
        const a = nodes[e.a], b = nodes[e.b];
        const q = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const s = (q.x - st.centre[0]) * st.dir[0] + (q.y - st.centre[1]) * st.dir[1];
        const t = (q.x - st.centre[0]) * v[0] + (q.y - st.centre[1]) * v[1];
        if (Math.abs(s) < 110 && Math.abs(Math.abs(t) - (STATION_PLAZA_DEPTH_M + 9)) < 4) front++;
      }
      expect(front, tag(p)).toBeGreaterThan(0);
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

  it("is only built for towns of 35,000 or more", () => {
    for (const { p, c } of cities) if (c.params.population < AIRPORT_MIN_POPULATION) expect(c.transport.airport, tag(p)).toBeNull();
    expect(AIRPORT_MIN_POPULATION).toBe(35_000);
  });

  it("has a runway to scale for the population", () => {
    for (const { c } of withAirport) {
      const a = c.transport.airport!;
      // The regional field for the town's size, or the general-aviation field where that does not fit.
      const lay = [airportLayout(c.params.population), airportLayout(c.params.population, true)].find((l) => l.L === a.lengthM)!;
      expect(lay).toBeDefined();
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
      const special = full.buildings.filter((b) => b.parcel < 0 && b.zone === ZONE.transport);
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

describe("airport in hilly country", () => {
  // K's report: 70k people, 60% roughness, 34 km², no flat land for a 2 km runway, so no airport.
  const p = { ...DEFAULT_PARAMS, seed: 3183638741, population: 70_000, areaKm2: 34, densityFalloff: 0.5, centres: 2, terrainRoughness: 0.6, gridRegularity: 0.8, sprawl: 0.55, greenShare: 0.15, industrialShare: 0.1, maxFloors: 52, water: "none" as const };
  const c = generateCity(p, { until: "buildings" });

  it("grades a field when no land is naturally flat", () => {
    const a = c.transport.airport;
    expect(a).not.toBeNull();
    const [A, B] = a!.axis;
    let prev = heightAt(c.terrain, A[0], A[1]);
    for (let k = 1; k <= 40; k++) {
      const x = A[0] + (k / 40) * (B[0] - A[0]), y = A[1] + (k / 40) * (B[1] - A[1]);
      const h = heightAt(c.terrain, x, y);
      expect(Math.abs(h - prev) / (a!.lengthM / 40)).toBeLessThanOrEqual(RUNWAY_MAX_GRADE);
      prev = h;
    }
    for (const [x, y] of a!.site) expect(isWater(c.terrain, x, y)).toBe(false);
  });

  it("keeps the roads around the graded field within their grade limits", () => {
    for (const e of c.roads.edges) {
      const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
      const grade = Math.abs(zFor(B, e.cls) - zFor(A, e.cls)) / Math.hypot(B.x - A.x, B.y - A.y);
      expect(grade).toBeLessThanOrEqual(ROAD_SPECS[e.cls].maxGrade + 1e-6);
    }
  });
});

describe("port", () => {
  const open = (c: (typeof cities)[0]["c"], x: number, y: number) => {
    const t = c.terrain;
    const w = t.water[Math.floor(y / t.cellM) * t.cols + Math.floor(x / t.cellM)];
    return w === WATER.sea || w === WATER.lake;
  };

  it("is built on the coast and big lakes, not on rivers or inland", () => {
    for (const { p, c } of cities) {
      const shore = p.water === "coast" || p.water === "lake";
      if (!shore) expect(c.transport.port, tag(p)).toBeNull();
    }
    expect(cities.filter(({ c }) => c.transport.port).length).toBeGreaterThanOrEqual(2);
  });

  it("faces open water with its cranes and piers, on mostly dry land, away from downtown", () => {
    for (const { p, c } of cities) {
      const port = c.transport.port;
      if (!port) continue;
      for (const k of port.cranes) expect(open(c, k.tip[0], k.tip[1]), tag(p)).toBe(true);
      for (const pier of port.piers) {
        const mid: [number, number] = [(pier[0][0] + pier[1][0] + pier[2][0] + pier[3][0]) / 4, (pier[0][1] + pier[1][1] + pier[2][1] + pier[3][1]) / 4];
        expect(open(c, mid[0], mid[1]), tag(p)).toBe(true);
      }
      const cx = port.site.reduce((s, q) => s + q[0], 0) / 4, cy = port.site.reduce((s, q) => s + q[1], 0) / 4;
      expect(open(c, cx, cy), tag(p)).toBe(false);
      const centre = c.density.centres[0];
      expect(Math.hypot(cx - centre.x, cy - centre.y), tag(p)).toBeGreaterThan(1000);
      for (const s of port.stacks) expect(pointInRing([s.x, s.y], port.site), tag(p)).toBe(true);
    }
  });

  it("keeps local streets, lots and other districts out", () => {
    for (const { p, c } of cities) {
      const port = c.transport.port;
      if (!port) continue;
      const { nodes, edges } = c.roads;
      for (const e of edges) {
        if (e.cls !== "local") continue;
        const A = nodes[e.a], B = nodes[e.b];
        expect(pointInRing([(A.x + B.x) / 2, (A.y + B.y) / 2], port.site), tag(p)).toBe(false);
      }
      for (const q of c.parcels.slice(0, 4000)) expect(q.outer.every((v) => pointInRing(v, port.site)), tag(p)).toBe(false);
      if (c.transport.airport) for (const v of c.transport.airport.site) expect(pointInRing(v, port.site), tag(p)).toBe(false);
    }
  });
});

function distToSeg(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const u = l2 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(a.x + u * dx - p.x, a.y + u * dy - p.y);
}
