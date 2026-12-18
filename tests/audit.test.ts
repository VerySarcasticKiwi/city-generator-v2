import { describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS, normalizeParams } from "../src/params";
import { AUDIT_CASES, auditCity, auditParams, type FindingKind } from "../tools/audit";

/** Layout faults found in K's 5-city review (2026-12-18), checked on those five cities and on
 * extra seeds spread over the sliders. Each kind is enforced once its fix has landed. Run
 * `SEEDS=40 npx tsx tools/audit.ts` for a wider sweep. */
const ENFORCED: FindingKind[] = ["roadThroughStation", "buildingOnRoad", "deadEndNearMiss", "highwayOverSea", "highwayJunction", "downtownTooBig", "downtownLabelOff", "buildingInWater", "missingMall", "emptyPocket", "bareIndustry"];

const cities = [
  ...AUDIT_CASES.map((c) => ({ ...c })),
  ...Array.from({ length: 5 }, (_, i) => auditParams(100 + i)),
] as Record<string, unknown>[];

describe("city audit", () => {
  for (const raw of cities) {
    it(`seed ${raw.seed} (${raw.water}, ${raw.population} people) has no layout faults`, () => {
      const c = generateCity(normalizeParams({ ...DEFAULT_PARAMS, ...raw }));
      const found = auditCity(c).filter((f) => ENFORCED.includes(f.kind));
      expect(found.map((f) => `${f.kind} @${f.at.join(",")}: ${f.detail}`)).toEqual([]);
    }, 180_000);
  }
});
