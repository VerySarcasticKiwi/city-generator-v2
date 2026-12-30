import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, EURO_PARAMS, LANDMARK_IDS, MED_PARAMS, NUMERIC_PARAMS, STYLE_OPTIONS, WATER_OPTIONS, defaultsFor, normalizeParams, type CityParams } from "../src/params";
import { SHARE_VERSION, decodePasted, decodeShare, encodeShare } from "../src/share";
import { decodeSettings, encodeSettings } from "../src/shareCode";
import { generateCity } from "../src/gen/pipeline";
import { Rng } from "../src/gen/rng";

/** Random settings of a style; `share` of them moved from the usual value. */
function randomParams(seed: number, share = 1): CityParams {
  const r = Rng.stream(seed, "share-test");
  const pick = <T>(list: readonly T[]) => list[Math.floor(r.next() * list.length)];
  const p = defaultsFor(STYLE_OPTIONS[seed % STYLE_OPTIONS.length].value);
  const move = (defs: readonly { key: string; min: number; max: number }[], into: object) => {
    for (const d of defs) if (r.next() < share) (into as Record<string, number>)[d.key] = d.min + r.next() * (d.max - d.min);
  };
  move(NUMERIC_PARAMS, p);
  if (p.euro) move(EURO_PARAMS, p.euro);
  if (p.med) move(MED_PARAMS, p.med);
  if (r.next() < share) p.water = pick(WATER_OPTIONS).value;
  if (r.next() < share) p.skip = LANDMARK_IDS.filter(() => r.next() < 0.5);
  return normalizeParams({ ...p, seed: Math.floor(r.next() * 2 ** 32) });
}

/** K's link of 28 December 2026, in the long form used until then. */
const LONG_LINK = "?v=3&seed=90632567&pop=40000&area=24&falloff=0.5&centres=2&rough=0.3&water=coast&grid=0.45&sprawl=0.25&green=0.07&ind=0.08&floors=25&style=mediterranean&old=0.5&core=5&belt=0&sq=6&biz=0&mix=0.6&rings=2&round=0.6&trams=0&bikes=0.25&ped=0.7&vill=5&woods=0.2&hill=0.4&white=0.35&flat=0.5&plan=0.5&flats=0.5&resort=0.75&groves=0.6&scat=0.4&no=waterTowers%2Cgolf%2Cgarages&view=3d&at=5725%2C1574&mpp=12.4&tb=45%2C-20";

describe("share links", () => {
  it("round-trips every setting of every style exactly, in one short value", () => {
    for (let k = 0; k < 400; k++) {
      const p = randomParams(k, k < 200 ? 1 : 0.2), link = encodeShare(p);
      expect(link).toMatch(/^seed=\d+(-[0-9A-Za-z]{1,40})?$/);
      expect(decodeShare(link)!.params).toEqual(p);
    }
  });

  it("holds both ends of every slider, and every landmark", () => {
    for (const { value } of STYLE_OPTIONS) {
      const base = defaultsFor(value);
      const same = (raw: CityParams) => { const p = normalizeParams(raw); expect(decodeShare(encodeShare(p))!.params).toEqual(p); };
      for (const d of NUMERIC_PARAMS) for (const v of [d.min, d.max]) same({ ...base, [d.key]: v });
      if (base.euro) for (const d of EURO_PARAMS) for (const v of [d.min, d.max]) same({ ...base, euro: { ...base.euro, [d.key]: v } });
      if (base.med) for (const d of MED_PARAMS) for (const v of [d.min, d.max]) same({ ...base, med: { ...base.med, [d.key]: v } });
      for (const id of LANDMARK_IDS) same({ ...base, skip: [id] });
    }
  });

  it("is the plain seed when nothing else was changed", () => {
    expect(encodeShare({ ...DEFAULT_PARAMS, seed: 42 })).toBe("seed=42");
    expect(decodeShare("?seed=42")!.params).toEqual({ ...DEFAULT_PARAMS, seed: 42 });
  });

  it("still reads the codes that are out there", () => {
    // Never update these: a change here means that links people have saved open another city.
    const p = decodeShare(LONG_LINK)!.params;
    expect(encodeShare(p)).toBe("seed=90632567-PYKGG");
    expect(encodeShare(randomParams(3))).toBe("seed=1198453740-Cahrve2MAPsMZyWuMxHRmGLnZ2mAzAG9I");
    expect(encodeShare(randomParams(2))).toBe("seed=695710798-DoPkamg8HKfVdezEdtVZbwFLiro");
    expect(encodeShare(randomParams(1))).toBe("seed=3684965832-1j3pgPuVjs3juxmFM");
  });

  it("still opens the long links, at their view", () => {
    const out = decodeShare(LONG_LINK)!;
    expect(out.params).toEqual({ ...defaultsFor("mediterranean"), seed: 90632567, population: 40_000, areaKm2: 24, terrainRoughness: 0.3 });
    expect(out.view).toEqual({ mode: "3d", cx: 5725, cy: 1574, mpp: 12.4, tilt: 45, bearing: -20 });
    expect(decodeShare(`${LONG_LINK}&night=1`)!.view?.night).toBe(true);
    expect(decodeShare(encodeShare(out.params))!.params).toEqual(out.params);
  });

  it("opens the seed with the usual settings when the code is damaged", () => {
    for (const bad of ["!!", "a_b", "z".repeat(500)]) expect(decodeShare(`?seed=5-${bad}`)!.params).toEqual({ ...DEFAULT_PARAMS, seed: 5 });
  });

  it("takes a link or a seed value pasted into the Seed box", () => {
    const p = decodeShare(LONG_LINK)!.params, link = encodeShare(p);
    expect(decodePasted(` https://example.com/some/path/?${link}\n`)).toEqual(p);
    expect(decodePasted(`https://example.com/${LONG_LINK}`)).toEqual(p);
    expect(decodePasted(link.slice("seed=".length))).toEqual(p);
    for (const t of ["", "42", "hello", "-5"]) expect(decodePasted(t)).toBeNull();
  });

  it("ignores pages without a city and clamps hand-edited values", () => {
    expect(decodeShare("")).toBeNull();
    expect(decodeShare("?foo=1")).toBeNull();
    const p = decodeShare("?seed=5&pop=9999999&area=-3&water=ocean&floors=abc")!.params;
    expect(p.population).toBe(100_000);
    expect(p.areaKm2).toBe(5);
    expect(p.water).toBe(DEFAULT_PARAMS.water);
    expect(p.maxFloors).toBe(DEFAULT_PARAMS.maxFloors);
  });

  it("knows a link from an earlier version of the generator", () => {
    expect(decodeShare("?v=1&seed=5")!.version).toBe(1);
    expect(decodeShare(encodeShare(DEFAULT_PARAMS))!.version).toBe(SHARE_VERSION);
    expect(SHARE_VERSION).toBeGreaterThan(1);
    const p = randomParams(3);
    expect(decodeSettings(encodeSettings(p, SHARE_VERSION + 1))!.version).toBe(SHARE_VERSION + 1);
    expect(decodeShare(encodeShare(p))!.version).toBe(SHARE_VERSION);
  });

  it("rebuilds the identical city from a link", () => {
    const p = normalizeParams({ ...DEFAULT_PARAMS, seed: 99, population: 12_000, areaKm2: 8, water: "lake" });
    const a = generateCity(p, { until: "local-streets" });
    const b = generateCity(decodeShare(encodeShare(p))!.params, { until: "local-streets" });
    expect(b.roads.edges.length).toBe(a.roads.edges.length);
    expect(b.roads.nodes).toEqual(a.roads.nodes);
    expect(Array.from(b.zoning.zone)).toEqual(Array.from(a.zoning.zone));
  });
});
