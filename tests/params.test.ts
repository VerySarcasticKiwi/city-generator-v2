import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, NUMERIC_PARAMS, deriveInfo, normalizeParams } from "../src/params";

describe("normalizeParams", () => {
  it("keeps valid defaults unchanged", () => {
    expect(normalizeParams(DEFAULT_PARAMS)).toEqual(DEFAULT_PARAMS);
  });

  it("caps population at 100,000", () => {
    expect(normalizeParams({ population: 5_000_000 }).population).toBe(100_000);
  });

  it("clamps every numeric param to its range", () => {
    for (const def of NUMERIC_PARAMS) {
      expect(normalizeParams({ [def.key]: def.max * 10 + 999 }))
        .toHaveProperty(def.key, def.max);
      expect(normalizeParams({ [def.key]: def.min - 999 }))
        .toHaveProperty(def.key, def.min);
    }
  });

  it("snaps to step and replaces NaN with defaults", () => {
    expect(normalizeParams({ population: 12_345 }).population).toBe(12_000);
    expect(normalizeParams({ areaKm2: Number.NaN }).areaKm2).toBe(DEFAULT_PARAMS.areaKm2);
  });

  it("rejects unknown water modes and bad seeds", () => {
    expect(normalizeParams({ water: "lava" as never }).water).toBe(DEFAULT_PARAMS.water);
    expect(normalizeParams({ seed: -5 }).seed).toBe(0);
    expect(normalizeParams({ seed: 3.9 }).seed).toBe(3);
  });
});

describe("deriveInfo", () => {
  it("computes density and warns outside the real-world range", () => {
    expect(deriveInfo({ ...DEFAULT_PARAMS, population: 50_000, areaKm2: 25 })).toEqual({ densityPerKm2: 2000, warning: undefined });
    expect(deriveInfo({ ...DEFAULT_PARAMS, population: 100_000, areaKm2: 1 }).warning).toMatch(/dense/);
    expect(deriveInfo({ ...DEFAULT_PARAMS, population: 1_000, areaKm2: 70 }).warning).toMatch(/sparse/);
  });
});
