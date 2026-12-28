import { describe, expect, it } from "vitest";
import { OPENING_CITY } from "../src/opening";
import { DEFAULT_PARAMS, normalizeParams } from "../src/params";
import { decodeShare, encodeShare } from "../src/share";
import { generateCity } from "../src/gen/pipeline";
import { auditCity } from "../tools/audit";

describe("the city the bare address opens on", () => {
  it("has settings the sliders can show and a share link can carry", () => {
    expect(normalizeParams(OPENING_CITY)).toEqual(OPENING_CITY);
    expect(decodeShare(encodeShare(OPENING_CITY))!.params).toEqual(OPENING_CITY);
  });

  it("leaves links that omit settings as they were", () => {
    expect(decodeShare("?seed=1")!.params).toEqual(DEFAULT_PARAMS);
    expect(DEFAULT_PARAMS).toMatchObject({ seed: 1, population: 50_000, areaKm2: 25, water: "river", style: "north-american" });
  });

  it("is Almadora, without layout faults", () => {
    const c = generateCity(OPENING_CITY);
    // If the generator changed and this fails, look at the opening city again (see src/opening.ts).
    expect(c.names.city).toBe("Almadora");
    expect(auditCity(c).map((f) => `${f.kind} @${f.at.join(",")}: ${f.detail}`)).toEqual([]);
  }, 180_000);
});
