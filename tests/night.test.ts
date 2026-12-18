import { pointInRing } from "../src/gen/buildings";
import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { nightLights, STREET_LIGHTING } from "../src/render/night";
import { buildExtrusionGeometry } from "../src/render/Extrusion";
import { ZONE } from "../src/gen/zoning";

const CASES: Partial<CityParams>[] = [{ seed: 1 }, { seed: 4, water: "coast" }, { seed: 3, water: "river", style: "european", population: 40_000, areaKm2: 20 }];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));

describe("night lights", () => {
  it("are the same every time", () => {
    const { c } = cities[0];
    expect(JSON.stringify(nightLights(c))).toBe(JSON.stringify(nightLights(c)));
  });

  it("light streets that pass buildings, at real spacings, and leave open country dark", () => {
    for (const { p, c } of cities) {
      const t = c.terrain;
      const zoneAt = (x: number, y: number) => c.zoning.zone[Math.min(t.rows - 1, Math.floor(y / t.cellM)) * t.cols + Math.min(t.cols - 1, Math.floor(x / t.cellM))];
      const lights = nightLights(c);
      // Street lights per km of urban local street: staggered every 40 m, so about 25.
      let urbanLocalKm = 0;
      for (const s of c.names.streets) {
        for (let k = 1; k < s.path.length; k++) {
          const [a, b] = [s.path[k - 1], s.path[k]];
          const z = zoneAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]) / 1000;
          if (s.cls === "local" && z !== ZONE.rural && z !== ZONE.park && z !== ZONE.none) urbanLocalKm += len;
        }
      }
      const localLights = lights.filter((l) => l.r === STREET_LIGHTING.local.r).length;
      expect(localLights / urbanLocalKm, JSON.stringify(p)).toBeGreaterThan(20);
      expect(localLights / urbanLocalKm, JSON.stringify(p)).toBeLessThan(32);
      // Open country (no building within 200 m) has no street lights.
      const CELL = 50, cols = Math.ceil(c.bounds.widthM / CELL) + 1;
      const near = new Map<number, [number, number][]>();
      for (const bd of c.buildings) {
        const x = bd.outer.reduce((s, q) => s + q[0], 0) / bd.outer.length, y = bd.outer.reduce((s, q) => s + q[1], 0) / bd.outer.length;
        const k = Math.floor(y / CELL) * cols + Math.floor(x / CELL);
        near.set(k, [...(near.get(k) ?? []), [x, y]]);
      }
      const remote = (x: number, y: number) => {
        const i = Math.floor(x / CELL), j = Math.floor(y / CELL);
        for (let dj = -4; dj <= 4; dj++) for (let di = -4; di <= 4; di++) {
          for (const [bx, by] of near.get((j + dj) * cols + i + di) ?? []) if (Math.hypot(bx - x, by - y) < 200) return false;
        }
        return true;
      };
      const streetRadii = new Set(Object.values(STREET_LIGHTING).map((s) => s.r));
      // (Car park lights of a big landmark, a stadium's say, can stand far out in its lots.)
      const inParking = (x: number, y: number) => c.landmarks.some((l) => l.parking.some((r) => pointInRing([x, y], r)));
      const stray = lights.filter((l) => streetRadii.has(l.r) && remote(l.x, l.y) && !inParking(l.x, l.y));
      expect(stray.length, JSON.stringify(p)).toBe(0);
      // And some roads are dark: lights cover less than all of the street length.
      const total = c.names.streets.reduce((s, st) => s + st.lengthM, 0);
      const darkKm = c.names.streets.filter((st) => st.path.every(([x, y]) => remote(x, y))).reduce((s, st) => s + st.lengthM, 0);
      expect(darkKm).toBeLessThan(total);
      for (const l of lights) {
        expect(l.r).toBeGreaterThan(0);
        expect(Math.max(...l.color)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("outline the runway with edge lights", () => {
    for (const { c } of cities) {
      const ap = c.transport.airport;
      if (!ap) continue;
      const lights = nightLights(c);
      const [a, b] = ap.axis;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const edge = lights.filter((l) => l.r === 6);
      // Both sides, every 60 m.
      expect(edge.length).toBeGreaterThanOrEqual(2 * Math.floor(len / 60));
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
      for (const l of edge) {
        const off = Math.abs(-(l.x - a[0]) * uy + (l.y - a[1]) * ux);
        expect(off).toBeCloseTo(ap.widthM / 2 + 1.5, 3);
      }
    }
  });
});

describe("lit windows", () => {
  it("give every building one window seed", () => {
    const { c } = cities[0];
    const g = buildExtrusionGeometry(c.buildings.slice(0, 50)).geometry;
    const seed = g.getAttribute("bseed");
    expect(seed.count).toBe(g.getAttribute("position").count);
    const values = new Set(Array.from(seed.array as Float32Array));
    expect(values.size).toBe(50);
    for (const v of values) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThan(1);
  });
});
