import { describe, expect, it } from "vitest";
import { formatDistance, pickScaleBar } from "../src/ui/scaleBar";

describe("pickScaleBar", () => {
  it("picks round 1/2/5 lengths that fit", () => {
    for (const mpp of [0.02, 0.37, 1, 3.3, 10, 47, 200]) {
      const s = pickScaleBar(mpp, 120);
      expect(s.px).toBeLessThanOrEqual(120 + 1e-9);
      expect(s.px).toBeGreaterThan(120 / 5 - 1e-9);
      const mant = s.metres / Math.pow(10, Math.floor(Math.log10(s.metres) + 1e-9));
      expect([1, 2, 5]).toContain(Math.round(mant));
      // Bar length on screen times metres per pixel equals the labelled distance.
      expect(s.px * mpp).toBeCloseTo(s.metres, 9);
    }
  });

  it("labels examples correctly", () => {
    expect(pickScaleBar(10, 120)).toMatchObject({ metres: 1000, px: 100, label: "1 km" });
    expect(pickScaleBar(1, 120)).toMatchObject({ metres: 100, label: "100 m" });
    expect(pickScaleBar(0.02, 120)).toMatchObject({ metres: 2, label: "2 m" });
  });

  it("formats distances", () => {
    expect(formatDistance(2500)).toBe("2.5 km");
    expect(formatDistance(50)).toBe("50 m");
    expect(formatDistance(0.5)).toBe("50 cm");
  });

  it("rejects bad input", () => {
    expect(() => pickScaleBar(0)).toThrow();
  });
});
