import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../src/params";
import { STAGES, boundsForArea, generateCity } from "../src/gen/pipeline";
import type { ProgressEvent } from "../src/gen/types";

describe("generateCity", () => {
  it("is byte-identical for the same seed and params", () => {
    for (const seed of [0, 1, 99, 4_000_000_000]) {
      const p = { ...DEFAULT_PARAMS, seed };
      expect(JSON.stringify(generateCity(p))).toBe(JSON.stringify(generateCity(p)));
    }
  }, 180_000); // eight full default cities

  it("produces bounds in metres matching the area", () => {
    const city = generateCity({ ...DEFAULT_PARAMS, areaKm2: 25 });
    expect(city.bounds).toEqual({ widthM: 5000, heightM: 5000 });
    const b = boundsForArea(70);
    expect((b.widthM * b.heightM) / 1e6).toBeCloseTo(70, 6);
  });

  it("reports each stage then done, with increasing progress", () => {
    const events: ProgressEvent[] = [];
    generateCity(DEFAULT_PARAMS, {}, (e) => events.push(e));
    expect(events.map((e) => e.stageId)).toEqual([...STAGES.map((s) => s.id), "done"]);
    for (let i = 1; i < events.length; i++) expect(events[i].fraction).toBeGreaterThan(events[i - 1].fraction);
    expect(events.at(-1)!.fraction).toBe(1);
  });

  it("normalizes out-of-range input", () => {
    expect(generateCity({ ...DEFAULT_PARAMS, population: 1e9 }).params.population).toBe(100_000);
  });
});
