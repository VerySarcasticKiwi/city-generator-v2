import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, NUMERIC_PARAMS, normalizeParams, type CityParams } from "../src/params";
import { decodeShare, encodeShare } from "../src/share";
import { PRESETS } from "../src/ui/Presets";
import { generateCity } from "../src/gen/pipeline";
import { Rng } from "../src/gen/rng";

function randomParams(seed: number): CityParams {
  const r = Rng.stream(seed, "share-test");
  const raw: Record<string, unknown> = { seed: Math.floor(r.next() * 2 ** 32), water: ["none", "river", "coast", "lake"][Math.floor(r.next() * 4)] };
  for (const d of NUMERIC_PARAMS) raw[d.key] = d.min + r.next() * (d.max - d.min);
  return normalizeParams(raw as Partial<CityParams>);
}

describe("share links", () => {
  it("round-trips every parameter exactly", () => {
    for (let k = 0; k < 50; k++) {
      const p = randomParams(k);
      expect(decodeShare(encodeShare(p))!.params).toEqual(p);
    }
  });

  it("round-trips the view", () => {
    const view = { mode: "3d" as const, cx: 1234.4, cy: 987.6, mpp: 0.4567, tilt: 45, bearing: 330 };
    const out = decodeShare(encodeShare(DEFAULT_PARAMS, view))!;
    expect(out.view).toEqual({ mode: "3d", cx: 1234, cy: 988, mpp: 0.457, tilt: 45, bearing: 330 });
    const flat = decodeShare(encodeShare(DEFAULT_PARAMS, { ...view, mode: "2d" }))!;
    expect(flat.view?.tilt).toBe(0);
    const night = decodeShare(encodeShare(DEFAULT_PARAMS, { ...view, night: true }))!;
    expect(night.view?.night).toBe(true);
    expect(encodeShare(DEFAULT_PARAMS, { ...view, night: false })).not.toContain("night");
  });

  it("ignores pages without a city and clamps hand-edited values", () => {
    expect(decodeShare("")).toBeNull();
    expect(decodeShare("?foo=1")).toBeNull();
    const p = decodeShare("?seed=5&pop=9999999&area=-3&water=ocean&floors=abc")!.params;
    expect(p.population).toBe(100_000);
    expect(p.areaKm2).toBe(1);
    expect(p.water).toBe(DEFAULT_PARAMS.water);
    expect(p.maxFloors).toBe(DEFAULT_PARAMS.maxFloors);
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

describe("presets", () => {
  it("are complete, valid parameter sets with unique ids", () => {
    expect(new Set(PRESETS.map((x) => x.id)).size).toBe(PRESETS.length);
    for (const pr of PRESETS) expect(normalizeParams(pr.params)).toEqual(pr.params);
    expect(PRESETS.some((x) => x.params.population === 100_000 && x.params.areaKm2 === 70)).toBe(true);
  });
});
