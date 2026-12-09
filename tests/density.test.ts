import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { WATER } from "../src/gen/terrain";
import { distanceToWater, slopeSuitability, slopes } from "../src/gen/density";
import { niceCeil, overlayImage } from "../src/render/overlays";

const city = (extra: Partial<CityParams> = {}) => generateCity({ ...DEFAULT_PARAMS, areaKm2: 9, population: 30_000, ...extra }, { until: "density" });
const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
const cellOf = (c: ReturnType<typeof city>, x: number, y: number) =>
  Math.floor(y / c.terrain.cellM) * c.terrain.cols + Math.floor(x / c.terrain.cellM);

describe("density field", () => {
  it("totals the population slider within 1%", () => {
    for (const water of ["none", "river", "coast", "lake"] as const) {
      for (const population of [1_000, 30_000, 100_000]) {
        const c = city({ water, population, seed: 11 });
        expect(Math.abs(sum(c.density.people) - population) / population).toBeLessThan(0.01);
      }
    }
  });

  it("is zero on water and never negative", () => {
    for (const water of ["river", "coast", "lake"] as const) {
      const c = city({ water, seed: 3 });
      for (let k = 0; k < c.density.people.length; k++) {
        expect(c.density.people[k]).toBeGreaterThanOrEqual(0);
        if (c.terrain.water[k] !== WATER.land) {
          expect(c.density.people[k]).toBe(0);
          expect(c.density.landValue[k]).toBe(0);
        }
      }
    }
  });

  it("is reduced on steep slopes", () => {
    expect(slopeSuitability(0.02)).toBe(1);
    expect(slopeSuitability(0.15)).toBeCloseTo(0.3);
    expect(slopeSuitability(0.4)).toBeLessThan(0.1);
    // Hilly city: mean density on steep cells is well below that on flat cells at similar distance.
    const c = city({ terrainRoughness: 1, water: "none", seed: 5, densityFalloff: 0 });
    const s = slopes(c.terrain);
    let flat = 0, nf = 0, steep = 0, ns = 0;
    for (let k = 0; k < s.length; k++) {
      if (s[k] < 0.03) { flat += c.density.people[k]; nf++; }
      else if (s[k] > 0.12) { steep += c.density.people[k]; ns++; }
    }
    expect(ns).toBeGreaterThan(20);
    expect(steep / ns).toBeLessThan(0.7 * (flat / nf));
  });

  it("places the requested number of centres, on land and apart", () => {
    for (const centres of [1, 2, 3, 4]) {
      for (const water of ["none", "coast", "lake"] as const) {
        const c = city({ centres, water, seed: 21, areaKm2: 36 });
        expect(c.density.centres).toHaveLength(centres);
        expect(c.density.centres.filter((x) => x.kind === "main")).toHaveLength(1);
        for (const p of c.density.centres) expect(c.terrain.water[cellOf(c, p.x, p.y)]).toBe(WATER.land);
        for (let a = 0; a < centres; a++)
          for (let b = a + 1; b < centres; b++)
            expect(Math.hypot(c.density.centres[a].x - c.density.centres[b].x, c.density.centres[a].y - c.density.centres[b].y)).toBeGreaterThan(1000);
      }
    }
  });

  it("peaks near the main centre and keeps peak density realistic", () => {
    for (const seed of [1, 2, 3]) {
      const c = city({ seed, population: 100_000, areaKm2: 40, densityFalloff: 1 });
      const perKm2 = 1e6 / (c.terrain.cellM ** 2);
      let peak = 0, at = 0;
      c.density.people.forEach((v, k) => { if (v > peak) { peak = v; at = k; } });
      const main = c.density.centres[0];
      const px = ((at % c.terrain.cols) + 0.5) * c.terrain.cellM, py = (((at / c.terrain.cols) | 0) + 0.5) * c.terrain.cellM;
      expect(Math.hypot(px - main.x, py - main.y)).toBeLessThan(1500);
      expect(peak * perKm2).toBeLessThan(25_000);
    }
  });

  it("is deterministic", () => {
    const a = city({ seed: 9, centres: 3 }), b = city({ seed: 9, centres: 3 });
    expect(a.density.centres).toEqual(b.density.centres);
    expect(a.density.people.every((v, k) => v === b.density.people[k])).toBe(true);
  });

  it("distanceToWater is 0 on water and grows away from it", () => {
    const c = city({ water: "lake", seed: 2 });
    const d = distanceToWater(c.terrain);
    const k = c.terrain.water.indexOf(WATER.lake);
    expect(d[k]).toBe(0);
    expect(Math.max(...d)).toBeGreaterThan(500);
  });
});

describe("overlay", () => {
  it("niceCeil rounds up to readable steps", () => {
    expect(niceCeil(5100)).toBe(6000);
    expect(niceCeil(1000)).toBe(1000);
    expect(niceCeil(1)).toBe(1);
  });

  it("is transparent on zero density and opaque-ish at the peak", () => {
    const c = city({ water: "lake", seed: 4 });
    const img = overlayImage(c, "density");
    const lake = c.terrain.water.indexOf(WATER.lake);
    expect(img.pixels[lake * 4 + 3]).toBe(0);
    expect(Math.max(...img.pixels.filter((_, o) => o % 4 === 3))).toBeGreaterThan(200);
  });
});
