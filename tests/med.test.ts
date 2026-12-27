import { describe, expect, it } from "vitest";
import { defaultsFor, normalizeParams, withStyle, DEFAULT_PARAMS, type CityParams, type MedParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { cityFingerprint } from "../src/gen/fingerprint";
import { convexOverlap, pointInRing } from "../src/gen/buildings";
import { farOut } from "../src/gen/euro/site";
import { BEACH_M, SHORE, shoreAt, shoreDistance } from "../src/gen/med/seafront";
import { cellIndex, heightAt } from "../src/gen/roads/field";
import { distToSegment, ringCentroid, type P2 } from "../src/gen/geom";
import { ZONE } from "../src/gen/zoning";
import { decodeShare, encodeShare } from "../src/share";
import { waterPolygons } from "../src/gen/waterOutline";
import { auditCity } from "../tools/audit";
import type { City } from "../src/gen/types";

const base = defaultsFor("mediterranean");
const med = (raw: Partial<Omit<CityParams, "med">> & { med?: Partial<MedParams> }): CityParams => normalizeParams({ ...base, ...raw, med: { ...base.med!, ...raw.med } });
const share = <T>(xs: T[], f: (x: T) => boolean) => xs.filter(f).length / Math.max(1, xs.length);
const homes = (c: City) => c.buildings.filter((b) => ["house", "townhouse", "tenement", "apartment"].includes(b.kind));
/** Pale and without much colour, like whitewash. */
const isWhite = (hex = 0) => Math.min(hex >> 16, (hex >> 8) & 255, hex & 255) >= 0xe6;

const cities = ([
  { seed: 200, population: 50_000 },
  { seed: 201, population: 20_000, areaKm2: 14, water: "river" },
] as const).map((raw): [string, City] => [`seed ${raw.seed}, ${raw.population} people`, generateCity(med(raw))]);

describe.each(cities)("Mediterranean city: %s", (_, c) => {
  it("has no layout faults", () => {
    expect(auditCity(c).map((f) => `${f.kind} @${f.at.join(",")}: ${f.detail}`)).toEqual([]);
  });

  it("houses everybody", () => {
    const housed = c.buildings.reduce((s, b) => s + b.residents, 0);
    expect(Math.abs(housed - c.params.population) / c.params.population).toBeLessThan(0.05);
  });

  it("grows olives, vines and scrub outside, not wheat and sugar beet", () => {
    const crops = new Set(c.fields!.map((f) => f.crop));
    for (const k of ["olive", "vineyard", "scrub"] as const) expect(crops, k).toContain(k);
    const area = (k: string) => c.fields!.filter((f) => f.crop === k).reduce((s, f) => s + f.areaM2, 0);
    expect(area("olive")).toBeGreaterThan(area("grain"));
  });

  it("keeps the pools off the houses", () => {
    expect(c.pools!.length).toBeGreaterThan(10);
    for (const p of c.pools!) {
      const [x, y] = ringCentroid(p);
      for (const b of c.buildings) {
        if (Math.abs(b.outer[0][0] - x) > 120 || Math.abs(b.outer[0][1] - y) > 120) continue;
        expect(pointInRing([x, y], b.outer)).toBe(false);
        if (b.outer.length === 4) expect(convexOverlap(p, b.outer)).toBe(false);
      }
    }
  });

  it("has terraces and low tiled roofs", () => {
    expect(share(homes(c), (b) => b.roof === "terrace")).toBeGreaterThan(0.2);
    expect(share(homes(c), (b) => b.roof === "terrace")).toBeLessThan(0.9);
    expect(c.buildings.some((b) => b.roof === "dome")).toBe(true);
  });
});

describe("Mediterranean sliders", () => {
  const small = { seed: 210, population: 14_000, areaKm2: 9, water: "coast" } as const;
  const lo = generateCity(med({ ...small, med: { hill: 0, whitewash: 0, flatRoofs: 0, resort: 0, groves: 0 } }));
  const hi = generateCity(med({ ...small, med: { hill: 1, whitewash: 1, flatRoofs: 1, resort: 1, groves: 1 } }));

  it("builds the same city twice", () => {
    expect(cityFingerprint(generateCity(hi.params)).all).toBe(cityFingerprint(hi).all);
  });

  it("raises the old town on its hill", () => {
    const rise = (c: City) => {
      const [x, y] = c.oldTown!.centre, R = 2.2 * c.oldTown!.radiusM, t = c.terrain;
      const round = Array.from({ length: 12 }, (_, k): P2 => [x + R * Math.cos((k * Math.PI) / 6), y + R * Math.sin((k * Math.PI) / 6)]);
      return heightAt(t, x, y) - round.reduce((s, p) => s + heightAt(t, p[0], p[1]), 0) / 12;
    };
    expect(rise(hi)).toBeGreaterThan(rise(lo) + 25);
  });

  it("whitewashes the houses and gives them terraces", () => {
    expect(share(homes(lo), (b) => isWhite(b.wallHex))).toBeLessThan(0.1);
    expect(share(homes(hi), (b) => isWhite(b.wallHex))).toBeGreaterThan(0.6);
    expect(share(homes(hi), (b) => b.roof === "terrace")).toBeGreaterThan(share(homes(lo), (b) => b.roof === "terrace") + 0.4);
  });

  it("builds large hotels along the shore, and only small ones in town", () => {
    const small = (b: City["buildings"][number]) => b.zone === ZONE.mixed || b.footprintM2 <= 520;
    const hotels = hi.buildings.filter((b) => b.kind === "hotel" && !small(b));
    expect(hotels.length).toBeGreaterThan(2);
    const inTown = lo.buildings.filter((b) => b.kind === "hotel");
    expect(inTown.length).toBeGreaterThan(0);
    expect(inTown.length).toBeLessThan(8);
    expect(inTown.every(small)).toBe(true);
    const shore = waterPolygons(hi.terrain, hi.bounds.widthM, hi.bounds.heightM).flatMap((w) => w.rings);
    for (const b of hotels) {
      const p = ringCentroid(b.outer);
      expect(Math.min(...shore.map((r) => Math.min(...r.map((a, i) => distToSegment(p, a, r[(i + 1) % r.length])))))).toBeLessThan(400);
    }
  });

  it("lines the shore with hotels, restaurants and beach bars", () => {
    const toShore = shoreDistance(hi.terrain), s = hi.density.resort!;
    const at = (p: P2) => toShore[cellIndex(hi.terrain, p[0], p[1])];
    // Length of the city's shore, from the cells 25 to 35 m from the water.
    const km = (s.on.filter((v, k) => v === SHORE.beach && toShore[k] >= 25 && toShore[k] < 35).length * s.cellM) / 1100;
    expect(km).toBeGreaterThan(1);
    const near = (kind: string, m: number) => hi.buildings.filter((b) => b.kind === kind && at(ringCentroid(b.outer)) < m);
    expect(near("hotel", 250).length / km).toBeGreaterThan(12);
    const bars = near("restaurant", BEACH_M).filter((b) => b.parcel < 0 && b.zone === ZONE.rural);
    expect(bars.length).toBeGreaterThan(2);
    expect((near("restaurant", 150).length + hi.seafront!.terraces.length) / km).toBeGreaterThan(12);
    expect(hi.seafront!.sunbeds.length).toBeGreaterThan(200);
    for (const b of [...near("hotel", 250), ...bars]) expect(b.name).toBeTruthy();
    // Without hotels the beach and its street stay, but nobody lets umbrellas.
    expect(lo.seafront!.sunbeds.length + lo.seafront!.terraces.length).toBe(0);
    expect(lo.buildings.some((b) => b.kind === "restaurant")).toBe(false);
  });

  it("keeps lots, umbrellas and beach bars off each other's ground", () => {
    const toShore = shoreDistance(hi.terrain), sand = hi.waterfront.beaches, wet = waterPolygons(hi.terrain, hi.bounds.widthM, hi.bounds.heightM);
    const bars = hi.buildings.filter((b) => b.kind === "restaurant" && b.parcel < 0 && b.zone === ZONE.rural);
    for (const u of hi.seafront!.sunbeds) {
      const p: P2 = [u.x, u.y];
      expect(bars.some((b) => pointInRing(p, b.outer))).toBe(false);
      expect(wet.some((w) => pointInRing(p, w.rings[0]) && !w.rings.slice(1).some((h) => pointInRing(p, h)))).toBe(false);
    }
    for (const b of bars) expect(b.outer.every((p) => sand.some((s) => pointInRing(p, s.ring)))).toBe(true);
    // Nobody builds on the beach along the city.
    expect(hi.parcels.filter((p) => shoreAt(hi.density.resort, ...ringCentroid(p.outer)) === SHORE.beach && toShore[cellIndex(hi.terrain, ...ringCentroid(p.outer))] < BEACH_M - 20)).toEqual([]);
  });

  it("plants groves", () => {
    const groves = (c: City) => c.fields!.filter((f) => ["olive", "citrus", "almond", "vineyard"].includes(f.crop)).reduce((s, f) => s + f.areaM2, 0) / c.fields!.reduce((s, f) => s + f.areaM2, 0);
    expect(groves(hi)).toBeGreaterThan(groves(lo) + 0.3);
  });

  it("scatters villas in the country", () => {
    const out = (c: City) => c.buildings.filter((b) => b.kind === "house" && b.zone === ZONE.rural && farOut(c.density, b.outer[0][0], b.outer[0][1]) > 1).length;
    const none = generateCity(med({ ...small, med: { scattered: 0 } })), many = generateCity(med({ ...small, med: { scattered: 1 } }));
    expect(out(many)).toBeGreaterThan(out(none) + 10);
  });
});

describe("Mediterranean style settings", () => {
  it("travels in the share link", () => {
    const p = med({ seed: 77, med: { hill: 0.9, whitewash: 0.8, flatRoofs: 0.1, grid: 0.2, flats: 0.7, resort: 1, groves: 0.3, scattered: 0 } });
    const back = decodeShare(encodeShare(p));
    expect(back!.params).toEqual(p);
  });

  it("comes and goes with the style", () => {
    const m = withStyle(DEFAULT_PARAMS, "mediterranean");
    expect(m.med).toBeTruthy();
    expect(m.euro).toBeTruthy();
    expect(withStyle(m, "euro-city").med).toBeFalsy();
    expect(withStyle(m, "north-american").med).toBeFalsy();
  });
});
