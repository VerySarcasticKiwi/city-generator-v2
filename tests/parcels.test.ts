import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams, type WaterMode } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { ROAD_SPECS } from "../src/gen/roads/classes";
import { MAIN_STREET_LOT } from "../src/gen/us/downtown";
import { americanLots, BIG_INDUSTRIAL_LOT, MIN_FRONTAGE_M, PARCEL_RULES, VACANT_FACTOR } from "../src/gen/parcels";
import { distToSegment, ringArea, type P2 } from "../src/gen/geom";
import { ZONE } from "../src/gen/zoning";
import type { City } from "../src/gen/types";
import { WATER } from "../src/gen/terrain";
import { pointInRing } from "../src/gen/buildings";
import { cellIndex } from "../src/gen/roads/field";

const WATERS: WaterMode[] = ["none", "river", "coast", "lake"];
const CASES: Partial<CityParams>[] = Array.from({ length: 8 }, (_, i) => ({
  seed: 3000 + i,
  water: WATERS[i % 4],
  terrainRoughness: [0.1, 0.4][i % 2],
  gridRegularity: [0.1, 0.5, 0.8, 0.95][(i >> 1) % 4],
  areaKm2: [9, 16][i % 2],
  population: [20_000, 60_000][(i >> 1) % 2],
  centres: 1 + (i % 2),
}));
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));
const tag = (p: Partial<CityParams>) => JSON.stringify(p);

/** Distance from a point to the nearest road centreline minus that road's paved half-width:
 * negative means the point is on the road surface. */
function clearance(c: City) {
  const cell = 100;
  const grid = new Map<string, number[]>();
  c.roads.edges.forEach((e, k) => {
    const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
    for (let i = Math.floor((Math.min(A.x, B.x) - 50) / cell); i <= Math.floor((Math.max(A.x, B.x) + 50) / cell); i++)
      for (let j = Math.floor((Math.min(A.y, B.y) - 50) / cell); j <= Math.floor((Math.max(A.y, B.y) + 50) / cell); j++) {
        const key = `${i},${j}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key)!.push(k);
      }
  });
  return (p: P2) => {
    let best = Infinity;
    for (const k of grid.get(`${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`) ?? []) {
      const e = c.roads.edges[k], A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
      best = Math.min(best, distToSegment(p, [A.x, A.y], [B.x, B.y]) - ROAD_SPECS[e.cls].pavementM / 2);
    }
    return best;
  };
}

describe("blocks and parcels", () => {
  it("produces blocks and lots for every city", () => {
    for (const { p, c } of cities) {
      expect(c.blocks.length, tag(p)).toBeGreaterThan(30);
      expect(c.parcels.length, tag(p)).toBeGreaterThan(800); // (fewest: 60,000 people in flats on 9 km² of coast)
    }
  });

  it("keeps blocks and lots off the road surface", () => {
    for (const { p, c } of cities) {
      const clear = clearance(c);
      let worst = Infinity;
      for (const b of c.blocks) for (const v of b.outer) worst = Math.min(worst, clear(v));
      for (const q of c.parcels) for (const v of q.outer) worst = Math.min(worst, clear(v));
      // Right-of-way half-widths exceed pavement half-widths by 3.8 m or more; allow for the
      // polygonal corner rounding.
      expect(worst, tag(p)).toBeGreaterThan(1);
    }
  });

  it("gives every lot street frontage", () => {
    for (const { p, c } of cities) {
      const without = c.parcels.filter((q) => q.frontageM < MIN_FRONTAGE_M);
      expect(without, tag(p)).toHaveLength(0);
    }
  });

  it("sizes lots within each zone's range", () => {
    for (const { p, c } of cities) {
      for (const [zone, usual] of Object.entries(PARCEL_RULES)) {
        // Distribution centers have the larger industrial lots, Main Street the smaller ones downtown.
        const rule = Number(zone) === ZONE.industrial ? { minAreaM2: usual!.minAreaM2, maxAreaM2: BIG_INDUSTRIAL_LOT.maxAreaM2 } : Number(zone) === ZONE.cbd || Number(zone) === ZONE.mixed ? { minAreaM2: MAIN_STREET_LOT.minAreaM2, maxAreaM2: 3_000 } : americanLots(c.params.sprawl)[Number(zone)]!;
        // A landmark (a mall) holds its whole block as one lot.
        const held = new Set(c.landmarks.map((l) => l.parcel));
        const lots = c.parcels.filter((q, i) => q.zone === Number(zone) && !held.has(i));
        if (lots.length < 20) continue;
        const ok = lots.filter((q) => q.areaM2 >= rule!.minAreaM2 * 0.5 && q.areaM2 <= rule!.maxAreaM2).length;
        expect(ok / lots.length, `${tag(p)} zone ${zone}`).toBeGreaterThan(0.85);
        expect(Math.max(...lots.map((q) => q.areaM2)), `${tag(p)} zone ${zone}`).toBeLessThanOrEqual(VACANT_FACTOR * rule!.maxAreaM2);
      }
    }
  });

  it("tiles each block without overlap", () => {
    for (const { p, c } of cities) {
      const sum = new Float64Array(c.blocks.length);
      for (const q of c.parcels) {
        expect(ringArea(q.outer), tag(p)).toBeGreaterThan(0);
        sum[q.block] += q.areaM2;
      }
      c.blocks.forEach((b, k) => expect(sum[k], tag(p)).toBeLessThanOrEqual(b.areaM2 * 1.0001 + 0.01));
    }
  });

  it("gives downtown narrower lots than industry and puts no lots on water", () => {
    for (const { p, c } of cities) {
      const med = (z: number) => {
        const a = c.parcels.filter((q) => q.zone === z).map((q) => q.areaM2).sort((x, y) => x - y);
        return a.length ? a[a.length >> 1] : NaN;
      };
      if (Number.isFinite(med(ZONE.industrial))) expect(med(ZONE.industrial), tag(p)).toBeGreaterThan(3 * med(ZONE.cbd));
      expect(c.parcels.some((q) => q.zone === ZONE.none), tag(p)).toBe(false);
    }
  });

  it("stops lots at the water's edge, so no park or yard covers a river", () => {
    for (const { p, c } of cities) {
      const t = c.terrain;
      let lotM2 = 0, wetM2 = 0, worst = 0;
      for (const q of c.parcels) {
        const xs = q.outer.map((v) => v[0]), ys = q.outer.map((v) => v[1]);
        let n = 0, w = 0;
        for (let x = Math.min(...xs) + 1; x < Math.max(...xs); x += 2) for (let y = Math.min(...ys) + 1; y < Math.max(...ys); y += 2) {
          // (A park may lie all round a lake: the lake is a hole in it.)
          if (!pointInRing([x, y], q.outer) || q.holes.some((h) => pointInRing([x, y], h))) continue;
          n++;
          if (t.water[cellIndex(t, x, y)] !== WATER.land) w++;
        }
        lotM2 += n * 4;
        wetM2 += w * 4;
        // The water outline is smoothed to within half a terrain cell, so a lot may graze it.
        if (q.areaM2 > 2_000 && n) worst = Math.max(worst, w / n);
      }
      expect(wetM2 / lotM2, tag(p)).toBeLessThan(0.002);
      expect(worst, tag(p)).toBeLessThan(0.12);
    }
  });
});
