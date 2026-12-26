import { describe, expect, it } from "vitest";
import { cityFingerprint } from "../src/gen/fingerprint";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS, defaultsFor, normalizeParams, type CityParams, type EuroParams } from "../src/params";

/** Fingerprints of cities taken before the European style was added (2026-12-23). Work on European
 * cities must not change a single bit of these. If a change is meant to alter American cities,
 * bump SHARE_VERSION and take new ones with `npx tsx tools/fingerprint.ts "<share link query>"`. */
const GOLDEN: [Partial<CityParams>, string][] = [
  [{}, "9c9a833f92e79ed8"],
  [{ seed: 7, population: 30_000, areaKm2: 14, water: "coast", centres: 2, gridRegularity: 0.9 }, "48b3b2fc14023e8d"],
  [{ seed: 42, population: 90_000, areaKm2: 30, water: "lake", terrainRoughness: 0.6, centres: 3 }, "2c6f8d23a552a514"],
  [{ seed: 99, population: 12_000, areaKm2: 8, water: "none", gridRegularity: 0.1, sprawl: 0.9 }, "2151445f15ea7841"],
  [{ seed: 5, population: 40_000, areaKm2: 18, style: "european" }, "13b6ff5073e65500"],
  [{ seed: 314, population: 65_000, areaKm2: 25, water: "coast", style: "european", skip: ["buses", "golf"] }, "35b75f67f49cd8a9"],
];

/** The same for European cities, taken before the Mediterranean style was added (2026-12-26), which
 * shares most of their code. */
const EUROPEAN: [Partial<Omit<CityParams, "euro">> & { euro?: Partial<EuroParams> }, string][] = [
  [{}, "bf38d864a5ff421e"],
  [{ seed: 7, population: 30_000, areaKm2: 14, water: "coast", centres: 2 }, "62fdbba11918305d"],
  [{ seed: 42, population: 90_000, areaKm2: 36, water: "lake", terrainRoughness: 0.6 }, "f9f457a4ce22be69"],
  [{ seed: 99, population: 12_000, areaKm2: 9, water: "none", sprawl: 0.8 }, "d20d8a385ee6e7af"],
  [{ seed: 314, population: 65_000, areaKm2: 25, water: "coast", euro: { oldTown: 0.8, rings: 3, trams: 3, villages: 2, woods: 0.5 } }, "b4f325e9b51f6712"],
];

describe("European cities stay as they are", () => {
  const base = defaultsFor("euro-city");
  for (const [raw, fp] of EUROPEAN) {
    it(JSON.stringify(raw), () => {
      expect(cityFingerprint(generateCity(normalizeParams({ ...base, ...raw, euro: { ...base.euro!, ...raw.euro } }))).all).toBe(fp);
    });
  }
});

describe("American cities stay as they are", () => {
  for (const [raw, fp] of GOLDEN) {
    it(JSON.stringify(raw), () => {
      expect(cityFingerprint(generateCity(normalizeParams({ ...DEFAULT_PARAMS, ...raw }))).all).toBe(fp);
    });
  }
});
