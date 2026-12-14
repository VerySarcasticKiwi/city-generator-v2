import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { pointInRing } from "../src/gen/buildings";
import { distToSegment, type P2 } from "../src/gen/geom";
import { ROAD_SPECS } from "../src/gen/roads/classes";
import { ZONE } from "../src/gen/zoning";
import { POND_SPACING_M } from "../src/gen/special/parks";

const CASES: Partial<CityParams>[] = [
  { seed: 5000, water: "lake", greenShare: 0.2 },
  { seed: 5001, water: "river", greenShare: 0.12, gridRegularity: 0.2 },
  { seed: 5002, water: "none", greenShare: 0.08, areaKm2: 9 },
];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));
const tag = (p: Partial<CityParams>) => JSON.stringify(p);

describe("parks and trees", () => {
  it("plants trees in parks, along streets and in yards", () => {
    for (const { p, c } of cities) {
      expect(c.trees.length, tag(p)).toBeGreaterThan(5000);
      const parkLots = c.parcels.filter((q) => q.zone === ZONE.park && q.areaM2 > 5000);
      const inParks = c.trees.filter((t) => parkLots.some((q) => pointInRing([t.x, t.y], q.outer))).length;
      expect(inParks, tag(p)).toBeGreaterThan(parkLots.length * 5);
    }
  });

  it("keeps trees out of buildings and off the pavement", () => {
    for (const { p, c } of cities) {
      // Buildings and road edges by 50 m cell.
      const cell = (x: number, y: number) => `${Math.floor(x / 50)},${Math.floor(y / 50)}`;
      const add = (m: Map<string, number[]>, x0: number, y0: number, x1: number, y1: number, k: number) => {
        for (let i = Math.floor(x0 / 50); i <= Math.floor(x1 / 50); i++)
          for (let j = Math.floor(y0 / 50); j <= Math.floor(y1 / 50); j++) {
            const key = `${i},${j}`;
            if (!m.has(key)) m.set(key, []);
            m.get(key)!.push(k);
          }
      };
      const bCells = new Map<string, number[]>(), eCells = new Map<string, number[]>();
      c.buildings.forEach((b, k) => {
        const xs = b.outer.map((v) => v[0]), ys = b.outer.map((v) => v[1]);
        add(bCells, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), k);
      });
      c.roads.edges.forEach((e, k) => {
        const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
        add(eCells, Math.min(A.x, B.x) - 20, Math.min(A.y, B.y) - 20, Math.max(A.x, B.x) + 20, Math.max(A.y, B.y) + 20, k);
      });
      for (const t of c.trees) {
        for (const k of bCells.get(cell(t.x, t.y)) ?? []) expect(pointInRing([t.x, t.y], c.buildings[k].outer), tag(p)).toBe(false);
        for (const k of eCells.get(cell(t.x, t.y)) ?? []) {
          const e = c.roads.edges[k], A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
          expect(distToSegment([t.x, t.y], [A.x, A.y], [B.x, B.y]), tag(p)).toBeGreaterThan(ROAD_SPECS[e.cls].pavementM / 2 + 0.3);
        }
      }
    }
  });

  it("puts paths and ponds inside their parks", () => {
    for (const { p, c } of cities) {
      const parks = c.parcels.filter((q) => q.zone === ZONE.park);
      const inPark = (v: P2) => parks.some((q) => pointInRing(v, q.outer));
      expect(c.parks.paths.length, tag(p)).toBeGreaterThan(0);
      for (const path of c.parks.paths) for (const v of path.slice(1)) expect(inPark(v), tag(p)).toBe(true);
      for (const pond of c.parks.ponds) for (const v of pond) expect(inPark(v), tag(p)).toBe(true);
    }
  });

  it("keeps park ponds few, small and far apart", () => {
    for (const { p, c } of cities) {
      const km2 = (c.bounds.widthM * c.bounds.heightM) / 1e6;
      // At most one pond per 2 km circle: a 25 km² town gets a handful at most, not one per park.
      expect(c.parks.ponds.length, tag(p)).toBeLessThanOrEqual(Math.ceil(km2 / 4));
      const centre = (r: P2[]) => [r.reduce((s, v) => s + v[0], 0) / r.length, r.reduce((s, v) => s + v[1], 0) / r.length];
      const cs = c.parks.ponds.map(centre);
      for (let i = 0; i < cs.length; i++) {
        for (let j = 0; j < i; j++) expect(Math.hypot(cs[i][0] - cs[j][0], cs[i][1] - cs[j][1]), tag(p)).toBeGreaterThan(POND_SPACING_M * 0.9);
        const xs = c.parks.ponds[i].map((v) => v[0]), ys = c.parks.ponds[i].map((v) => v[1]);
        expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), tag(p)).toBeLessThan(150);
      }
    }
  });

  it("gives every tree a realistic size", () => {
    for (const { c } of cities) {
      for (const t of c.trees) {
        expect(t.r).toBeGreaterThanOrEqual(2);
        expect(t.r).toBeLessThanOrEqual(6);
        expect(t.h).toBeGreaterThanOrEqual(6);
        expect(t.h).toBeLessThanOrEqual(20);
      }
    }
  });

  it("mixes tree species in groves, with flowering and coloured trees along the paths", () => {
    for (const { p, c } of cities) {
      const taken = new Set((c.landmarks ?? []).map((l) => l.parcel)); // cemeteries lay out their own trees
      const big = c.parcels.filter((q, i) => q.zone === ZONE.park && q.areaM2 > 20_000 && !taken.has(i));
      for (const q of big) {
        const mine = c.trees.filter((t) => pointInRing([t.x, t.y], q.outer));
        const species = new Set(mine.map((t) => t.species));
        expect(species.size, tag(p)).toBeGreaterThanOrEqual(3);
      }
      const ornamental = c.trees.filter((t) => t.species === "cherry" || t.species === "redbud" || t.species === "copper-beech" || t.species === "honey-locust");
      expect(ornamental.length, tag(p)).toBeGreaterThan(50);
    }
  });

  it("puts plazas, flower beds, playgrounds and meadows inside parks and off the paths", () => {
    for (const { p, c } of cities) {
      const parks = c.parcels.filter((q) => q.zone === ZONE.park);
      const inPark = (v: P2) => parks.some((q) => pointInRing(v, q.outer));
      const pk = c.parks;
      expect(pk.beds!.length, tag(p)).toBeGreaterThan(5);
      expect(pk.playgrounds!.length, tag(p)).toBeGreaterThan(0);
      for (const r of [...pk.plazas!, ...pk.beds!.map((b) => b.ring), ...pk.playgrounds!.map((g) => g.ring), ...pk.meadows!]) for (const v of r) expect(inPark(v), tag(p)).toBe(true);
      const nearPath = (v: P2, d: number) => pk.paths.some((l) => l.some((a, i) => i > 0 && distToSegment(v, l[i - 1], a) < d));
      for (const g of pk.playgrounds!) {
        for (const v of g.ring) expect(nearPath(v, 1.5 + 1.9), tag(p)).toBe(false);
        expect(g.items.map((it) => it.kind).sort()).toEqual(["climber", "sandpit", "slide", "swings"]);
        for (const it of g.items) for (const v of it.ring) expect(pointInRing(v, g.ring), tag(p)).toBe(true);
      }
      for (const b of pk.beds!) for (const v of b.ring) expect(nearPath(v, 1.5 + 0.2), tag(p)).toBe(false);
      for (const t of c.trees) for (const g of pk.playgrounds!) expect(pointInRing([t.x, t.y], g.ring), tag(p)).toBe(false);
    }
  });
});
