import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, EURO_PARAMS, MED_PARAMS, NUMERIC_PARAMS, deriveInfo, normalizeParams } from "../src/params";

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
      // (Few people: the least area depends on the population.)
      expect(normalizeParams({ population: 1_000, [def.key]: def.min - 999 }))
        .toHaveProperty(def.key, def.min);
    }
  });

  it("gives a crowded city the land its people need", () => {
    expect(normalizeParams({ population: 100_000, areaKm2: 1 }).areaKm2).toBe(5);
    expect(normalizeParams({ population: 20_000, areaKm2: 1 }).areaKm2).toBe(1);
    expect(normalizeParams({ population: 21_000, areaKm2: 1 }).areaKm2).toBe(2);
    expect(normalizeParams({ population: 20_000, areaKm2: 1, maxFloors: 2 }).areaKm2).toBe(5);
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
    expect(deriveInfo({ ...DEFAULT_PARAMS, population: 100_000, areaKm2: 10 }).warning).toMatch(/dense/);
    expect(deriveInfo({ ...DEFAULT_PARAMS, population: 1_000, areaKm2: 70 }).warning).toMatch(/sparse/);
    expect(deriveInfo(normalizeParams({ population: 100_000, areaKm2: 1 })).warning).toMatch(/least land .* 5 km²/);
  });
});

describe("slider notes", () => {
  it("explains every slider in a sentence or three", () => {
    const notes = [...NUMERIC_PARAMS.flatMap((d) => [d.note, ...(d.euroNote ? [d.euroNote] : [])]), ...EURO_PARAMS.flatMap((d) => [d.note, ...(d.medNote ? [d.medNote] : [])]), ...MED_PARAMS.map((d) => d.note)];
    for (const n of notes) {
      expect(n).toMatch(/^[A-Z0-9].*\.$/);
      expect(n.length).toBeGreaterThan(40);
      expect(n.length).toBeLessThanOrEqual(170);
    }
    expect(new Set(notes).size).toBe(notes.length);
  });
});
