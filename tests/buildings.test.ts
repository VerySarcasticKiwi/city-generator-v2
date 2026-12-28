import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams, type WaterMode } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { BUILDING_RULES, insideWithMargin, pointInRing } from "../src/gen/buildings";
import { nearerThan } from "../src/gen/geom";
import { ZONE } from "../src/gen/zoning";
import { landValueAt } from "./helpers";

const WATERS: WaterMode[] = ["none", "river", "coast", "lake"];
const CASES: Partial<CityParams>[] = Array.from({ length: 6 }, (_, i) => ({
  seed: 4000 + i,
  water: WATERS[i % 4],
  gridRegularity: [0.2, 0.6, 0.9][i % 3],
  areaKm2: [9, 16][i % 2],
  population: [15_000, 50_000, 100_000][i % 3],
  maxFloors: [8, 25, 50][(i + 1) % 3],
  centres: 1 + (i % 2),
}));
// Lot buildings only; the depot, terminal and hangars (parcel -1) are covered in transport.test.ts,
// the campus buildings in campus.test.ts.
const cities = CASES.map((p) => {
  const c = generateCity({ ...DEFAULT_PARAMS, ...p });
  return { p, c: { ...c, buildings: c.buildings.filter((b) => b.parcel >= 0) } };
});
const tag = (p: Partial<CityParams>) => JSON.stringify(p);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

describe("buildings", () => {
  it("puts a building on nearly every buildable lot", () => {
    for (const { p, c } of cities) {
      const buildable = c.parcels.filter((q) => BUILDING_RULES[q.zone]).length;
      expect(c.buildings.length / buildable, tag(p)).toBeGreaterThan(0.9);
      // One building per lot, except a landmark's (a mall is several), a church (nave + steeple), a garage
      // or shed behind a house, the upper floors of a tower on its podium,
      // a factory's chimney and big industrial lots (up to two sheds).
      const held = new Set(c.landmarks.map((l) => l.parcel));
      const own = c.buildings.filter((b) => !held.has(b.parcel) && b.kind !== "church" && b.kind !== "chimney" && b.kind !== "industrial" && b.kind !== "annex" && !b.baseM);
      expect(new Set(own.map((b) => b.parcel)).size, tag(p)).toBe(own.length);
      const sheds = new Map<number, number>();
      for (const b of c.buildings) if (b.kind === "industrial" && !held.has(b.parcel)) sheds.set(b.parcel, (sheds.get(b.parcel) ?? 0) + 1);
      expect(Math.max(0, ...sheds.values()), tag(p)).toBeLessThanOrEqual(2);
    }
  });

  it("keeps every footprint inside its own lot, so none overlap", () => {
    for (const { p, c } of cities) {
      const bad = c.buildings.filter((b) => {
        const lot = c.parcels[b.parcel].outer;
        // Main Street rows stand on the line itself.
        return !insideWithMargin(b.outer, lot, 0) && !b.outer.every((q) => pointInRing(q, lot) || nearerThan(q, lot, 0.15));
      });
      expect(bad.length, tag(p)).toBe(0);
    }
  });

  it("houses exactly the population at a realistic floor area per person", () => {
    for (const { p, c } of cities) {
      const residents = c.buildings.reduce((s, b) => s + b.residents, 0);
      // Students in the campus residence halls (not on lots) make up the rest.
      expect(residents + (c.campus?.beds ?? 0), tag(p)).toBeCloseTo(c.params.population, 0);
      const homes = c.buildings.filter((b) => b.residents > 0);
      const gfa = homes.reduce((s, b) => s + b.footprintM2 * b.floors, 0);
      // US homes: about 60 to 80 m² of living space per person; apartments about 40 to 50. House
      // footprints include the attached garage (as OSM outlines do), and a sparse town of 15,000
      // has only about 2 people per house, so allow up to 140.
      expect(gfa / residents, tag(p)).toBeGreaterThan(30);
      expect(gfa / residents, tag(p)).toBeLessThan(140);
    }
  });

  it("obeys the height slider and puts the tallest buildings downtown", () => {
    for (const { p, c } of cities) {
      const max = Math.max(...c.buildings.map((b) => b.floors));
      expect(max, tag(p)).toBeLessThanOrEqual(c.params.maxFloors);
      const tallest = c.buildings.filter((b) => ["office", "hotel", "mixed", "apartment", "house"].includes(b.kind) && b.floors > 4).sort((a, b) => b.floors - a.floors).slice(0, 10);
      expect(tallest.filter((b) => b.zone === ZONE.cbd || b.zone === ZONE.mixed || b.zone === ZONE.resHigh).length, tag(p)).toBeGreaterThanOrEqual(0.8 * tallest.length);
      const cbd = c.buildings.filter((b) => b.zone === ZONE.cbd);
      const houses = c.buildings.filter((b) => b.kind === "house");
      if (cbd.length > 10 && houses.length > 10) expect(median(cbd.map((b) => b.heightM)), tag(p)).toBeGreaterThan(median(houses.map((b) => b.heightM)));
      // The tallest building stands well inside downtown. (Not on its very best land: that is Main
      // Street, whose rows are two or three floors.)
      if (cbd.length > 10) {
        const lv = cbd.map((b) => landValueAt(c, b)).sort((a, b) => a - b);
        const top = cbd.reduce((a, b) => (b.floors > a.floors ? b : a));
        expect(landValueAt(c, top), tag(p)).toBeGreaterThanOrEqual(lv[Math.floor(lv.length * 0.25)]);
      }
    }
  });

  it("builds to scale", () => {
    for (const { p, c } of cities) {
      // Chimneys, stacks, cooling towers and water towers have no storeys.
      for (const b of c.buildings.filter((q) => q.kind !== "chimney" && q.kind !== "plant" && q.kind !== "watertower" && q.kind !== "civic" && q.kind !== "annex" && q.kind !== "retail" && !q.baseM)) {
        const per = b.heightM / b.floors;
        expect(per, tag(p)).toBeGreaterThanOrEqual(3);
        expect(per, tag(p)).toBeLessThanOrEqual(9);
      }
      const houses = c.buildings.filter((b) => b.kind === "house").map((b) => b.footprintM2);
      if (houses.length > 50) {
        expect(median(houses), tag(p)).toBeGreaterThan(60);
        expect(median(houses), tag(p)).toBeLessThan(250);
      }
    }
  });
});
