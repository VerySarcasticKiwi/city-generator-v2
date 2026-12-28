import { describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS, normalizeParams } from "../src/params";
import { AUDIT_CASES, EXTREME_CASES, SWEEP_CASES, auditCity, auditParams, type FindingKind } from "../tools/audit";

/** Layout faults found in K's 5-city review (2026-12-18), checked on those five cities and on
 * extra seeds spread over the sliders. Each kind is enforced once its fix has landed. Run
 * `SEEDS=40 npx tsx tools/audit.ts` for a wider sweep. */
const ENFORCED: FindingKind[] = ["roadThroughStation", "buildingOnRoad", "deadEndNearMiss", "highwayOverSea", "highwayJunction", "downtownTooBig", "downtownLabelOff", "buildingInWater", "missingMall", "emptyPocket", "bareIndustry", "noHomes", "crowdedHouse", "crowdedFlat",
  "towerTooTall", "deadCentre", "centresTooClose", "sameName", "roadUnderHighway", "railOnRoad", "beachOnRoad", "noInterchange", "looseArterials",
  "parkInWater", "roadThroughYard", "portOnLake", "idleStreet", "needleTower", "narrowHouse"];

const cities = [
  ...AUDIT_CASES.map((c) => ({ ...c })),
  ...SWEEP_CASES.map((c) => ({ ...c })),
  ...Array.from({ length: 5 }, (_, i) => auditParams(100 + i)),
  // Highways that only meet each other (a mall all the same), and a town its highways cut into 14 pieces.
  auditParams(119), auditParams(145),
] as Record<string, unknown>[];

/** At the ends of the sliders the usual layout rules bend (a 1 km² city has no room for some of
 * them), but people must still have homes and buildings must stand clear of roads and water. */
const AT_EXTREMES: FindingKind[] = ["noHomes", "crowdedHouse", "crowdedFlat", "buildingOnRoad", "buildingInWater", "roadThroughStation", "deadEndNearMiss", "towerTooTall", "centresTooClose", "sameName"];

describe("cities at the ends of the sliders", () => {
  for (const raw of EXTREME_CASES) {
    it(`seed ${raw.seed}: ${raw.population} people on ${raw.areaKm2} km² (${raw.water}) is a real town`, () => {
      const found = auditCity(generateCity(normalizeParams({ ...DEFAULT_PARAMS, ...raw }))).filter((f) => AT_EXTREMES.includes(f.kind));
      expect(found.map((f) => `${f.kind} @${f.at.join(",")}: ${f.detail}`)).toEqual([]);
    }, 180_000);
  }
});

describe("city audit", () => {
  for (const raw of cities) {
    it(`seed ${raw.seed} (${raw.water}, ${raw.population} people) has no layout faults`, () => {
      const c = generateCity(normalizeParams({ ...DEFAULT_PARAMS, ...raw }));
      const found = auditCity(c).filter((f) => ENFORCED.includes(f.kind));
      expect(found.map((f) => `${f.kind} @${f.at.join(",")}: ${f.detail}`)).toEqual([]);
    }, 180_000);
  }
});
