import { describe, expect, it } from "vitest";
import { cityFingerprint } from "../src/gen/fingerprint";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS, defaultsFor, normalizeParams, type CityParams, type EuroParams, type MedParams } from "../src/params";

/** Fingerprints of cities taken before the European style was added (2026-12-23). Work on European
 * cities must not change a single bit of these. If a change is meant to alter American cities,
 * bump SHARE_VERSION and take new ones with `npx tsx tools/fingerprint.ts "<share link query>"`. */
const GOLDEN: [Partial<CityParams>, string][] = [
  [{}, "0fd87b2631c54b04"],
  [{ seed: 7, population: 30_000, areaKm2: 14, water: "coast", centres: 2, gridRegularity: 0.9 }, "874106957ae214da"],
  [{ seed: 42, population: 90_000, areaKm2: 30, water: "lake", terrainRoughness: 0.6, centres: 3 }, "2a4aa57c4745650b"],
  [{ seed: 99, population: 12_000, areaKm2: 8, water: "none", gridRegularity: 0.1, sprawl: 0.9 }, "7c2df9aec57d7c78"],
  [{ seed: 5, population: 40_000, areaKm2: 18, style: "european" }, "22933757132fcd11"],
  [{ seed: 314, population: 65_000, areaKm2: 25, water: "coast", style: "european", skip: ["buses", "golf"] }, "f4390b40373db0e2"],
];

/** The same for European cities, which share most of their code with Mediterranean ones. Taken on
 * 2026-12-26, when their missing cross streets were put in, and K asked for that change. */
const EUROPEAN: [Partial<Omit<CityParams, "euro">> & { euro?: Partial<EuroParams> }, string][] = [
  [{}, "6b3f429bdd7eb588"],
  [{ seed: 7, population: 30_000, areaKm2: 14, water: "coast", centres: 2 }, "20b8be6f4d298472"],
  [{ seed: 42, population: 90_000, areaKm2: 36, water: "lake", terrainRoughness: 0.6 }, "39831da4eecc26c3"],
  [{ seed: 99, population: 12_000, areaKm2: 9, water: "none", sprawl: 0.8 }, "d4afc566ee5d0fed"],
  [{ seed: 314, population: 65_000, areaKm2: 25, water: "coast", euro: { oldTown: 0.8, rings: 3, trams: 3, villages: 2, woods: 0.5 } }, "f835cfa7149bf5f5"],
];

describe("European cities stay as they are", () => {
  const base = defaultsFor("euro-city");
  for (const [raw, fp] of EUROPEAN) {
    it(JSON.stringify(raw), () => {
      expect(cityFingerprint(generateCity(normalizeParams({ ...base, ...raw, euro: { ...base.euro!, ...raw.euro } }))).all).toBe(fp);
    });
  }
});

/** And for Mediterranean cities, taken on 2026-12-26, when their seafronts were built, which K asked for. */
const MEDITERRANEAN: [Partial<Omit<CityParams, "med">> & { med?: Partial<MedParams> }, string][] = [
  [{}, "0e88285559953c55"],
  [{ seed: 7, population: 30_000, areaKm2: 14, water: "river", centres: 3 }, "d8fff8624f51796e"],
  [{ seed: 42, population: 90_000, areaKm2: 36, terrainRoughness: 0.7, med: { grid: 1, resort: 1, scattered: 1 } }, "ff4594f0692c909a"],
  [{ seed: 99, population: 12_000, areaKm2: 9, water: "none", med: { grid: 0, flats: 1, hill: 1 } }, "81f12c238b4dfc25"],
];

describe("Mediterranean cities stay as they are", () => {
  const base = defaultsFor("mediterranean");
  for (const [raw, fp] of MEDITERRANEAN) {
    it(JSON.stringify(raw), () => {
      expect(cityFingerprint(generateCity(normalizeParams({ ...base, ...raw, med: { ...base.med!, ...raw.med } }))).all).toBe(fp);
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
