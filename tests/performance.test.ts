import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../src/params";
import { MEMORY_BUDGET_MB, estimateMemoryMB, friendlyError, memoryWarning } from "../src/gen/budget";
import { treeLodFor, treeTriangles } from "../src/render/NatureLayer";

describe("performance budget", () => {
  it("keeps the largest allowed city inside the memory budget", () => {
    expect(estimateMemoryMB({ areaKm2: 70, population: 100_000 })).toBeLessThanOrEqual(MEMORY_BUDGET_MB);
    expect(estimateMemoryMB({ areaKm2: 1, population: 1_000 })).toBeLessThan(estimateMemoryMB({ areaKm2: 70, population: 100_000 }));
  });

  it("warns only on low-memory devices and explains allocation failures", () => {
    const big = { ...DEFAULT_PARAMS, areaKm2: 70, population: 100_000 };
    expect(memoryWarning(big, undefined)).toBeNull();
    expect(memoryWarning(big, 8)).toBeNull();
    expect(memoryWarning(big, 0.5)).toMatch(/smaller area/);
    expect(friendlyError("Array buffer allocation failed")).toMatch(/out of memory/);
    expect(friendlyError("")).toMatch(/out of memory/);
    expect(friendlyError("No route")).toBe("No route");
  });

  it("draws far-away trees with a tenth of the triangles of close ones", () => {
    expect(treeLodFor(0.3)).toBe("near");
    expect(treeLodFor(1.5)).toBe("mid");
    expect(treeLodFor(8)).toBe("far");
    for (const kind of ["deciduous", "conifer"] as const) {
      expect(treeTriangles(kind, "far")).toBeLessThanOrEqual(8);
      expect(treeTriangles(kind, "mid")).toBeLessThan(treeTriangles(kind, "near"));
    }
    // 110,000 trees (the largest city) at the overview zoom: under a million triangles.
    expect(110_000 * treeTriangles("deciduous", "far")).toBeLessThan(1_000_000);
    expect(treeTriangles("deciduous", "near")).toBeGreaterThanOrEqual(80);
  });
});
