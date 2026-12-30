import { describe, expect, it } from "vitest";
import { Rng } from "../src/gen/rng";
import { normalizeParams } from "../src/params";
import { RANDOM_MAX_POPULATION, randomCity } from "../src/randomCity";
import { decodeShare, encodeShare } from "../src/share";
import { generateCity } from "../src/gen/pipeline";
import { auditCity } from "../tools/audit";

describe("the Random city button", () => {
  const stream = new Rng(1), rnd = () => stream.next();
  const cities = Array.from({ length: 300 }, () => randomCity(rnd));

  it("picks settings the sliders can show and a share link can carry", () => {
    for (const p of cities) {
      expect(normalizeParams(p)).toEqual(p);
      expect(decodeShare(encodeShare(p))!.params).toEqual(p);
      expect(p.population).toBeLessThanOrEqual(RANDOM_MAX_POPULATION);
    }
  });

  it("gives every style and every kind of water, and a new seed each time", () => {
    expect(new Set(cities.map((p) => p.style)).size).toBe(4);
    expect(new Set(cities.map((p) => p.water)).size).toBe(4);
    expect(new Set(cities.map((p) => p.seed)).size).toBe(cities.length);
  });

  it("builds a town for each style", () => {
    for (const style of new Set(cities.map((p) => p.style))) {
      const c = generateCity(cities.find((p) => p.style === style && p.population < 20_000)!);
      expect(c.buildings.length).toBeGreaterThan(500);
      expect(auditCity(c).map((f) => `${style} ${f.kind}: ${f.detail}`)).toEqual([]);
    }
  });
});
