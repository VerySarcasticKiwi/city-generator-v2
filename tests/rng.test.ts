import { describe, expect, it } from "vitest";
import { Rng, hashString } from "../src/gen/rng";

describe("Rng", () => {
  it("gives the same sequence for the same seed", () => {
    const a = new Rng(42), b = new Rng(42);
    for (let i = 0; i < 1000; i++) expect(a.next()).toBe(b.next());
  });

  it("gives different sequences for different seeds", () => {
    const a = new Rng(1), b = new Rng(2);
    const same = Array.from({ length: 100 }, () => a.next() === b.next()).filter(Boolean).length;
    expect(same).toBeLessThan(3);
  });

  it("keeps named streams independent", () => {
    const roads1 = Rng.stream(7, "roads");
    const terrain = Rng.stream(7, "terrain");
    terrain.next(); terrain.next();
    const roads2 = Rng.stream(7, "roads");
    expect(roads1.next()).toBe(roads2.next());
    expect(Rng.stream(7, "roads").next()).not.toBe(Rng.stream(7, "terrain").next());
  });

  it("stays in [0, 1) and is roughly uniform", () => {
    const r = new Rng(123);
    const buckets = new Array(10).fill(0);
    for (let i = 0; i < 100_000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      buckets[Math.floor(v * 10)]++;
    }
    for (const b of buckets) expect(Math.abs(b - 10_000)).toBeLessThan(500);
  });

  it("int() is inclusive and in range", () => {
    const r = new Rng(9);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) seen.add(r.int(1, 4));
    expect([...seen].sort()).toEqual([1, 2, 3, 4]);
  });

  it("hashString is stable", () => {
    expect(hashString("city")).toBe(hashString("city"));
    expect(hashString("city")).not.toBe(hashString("citx"));
  });
});
