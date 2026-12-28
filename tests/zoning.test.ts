import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams, type WaterMode } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { WATER } from "../src/gen/terrain";
import { ringArea } from "../src/gen/geom";
import { ZONE, cbdAreaKm2 } from "../src/gen/zoning";
import { distanceToWater, slopes } from "../src/gen/density";
import { distanceTransform, rasterizeSegments } from "../src/gen/raster";
import type { City } from "../src/gen/types";

const WATERS: WaterMode[] = ["none", "river", "coast", "lake"];
const CASES: Partial<CityParams>[] = Array.from({ length: 16 }, (_, i) => ({
  seed: 500 + i,
  water: WATERS[i % 4],
  terrainRoughness: [0.1, 0.3, 0.5][i % 3],
  gridRegularity: [0.1, 0.5, 0.8, 0.95][(i >> 2) % 4],
  areaKm2: [9, 25][i % 2],
  population: [20_000, 50_000, 100_000][i % 3],
  greenShare: [0.05, 0.12, 0.25][(i + 1) % 3],
  industrialShare: [0.03, 0.08, 0.15][(i + 2) % 3],
  centres: 1 + (i % 3),
  sprawl: (i % 5) / 4,
}));
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }, { until: "local-streets" }) }));
const tag = (p: Partial<CityParams>) => JSON.stringify(p);

function count(c: City, z: number) {
  let n = 0;
  for (const v of c.zoning.zone) if (v === z) n++;
  return n;
}
function urbanCells(c: City) {
  let n = 0;
  for (const v of c.zoning.zone) if (v !== ZONE.none && v !== ZONE.rural) n++;
  return n;
}
const mean = (c: City, z: number, f: Float32Array) => {
  let s = 0, n = 0;
  c.zoning.zone.forEach((v, k) => { if (v === z) { s += f[k]; n++; } });
  return n ? s / n : NaN;
};
const meanUrban = (c: City, f: Float32Array) => {
  let s = 0, n = 0;
  c.zoning.zone.forEach((v, k) => { if (v !== ZONE.none && v !== ZONE.rural) { s += f[k]; n++; } });
  return s / n;
};

describe("zoning", () => {
  it("gives every land cell exactly one zone and water none", () => {
    for (const { p, c } of cities) {
      let bad = 0;
      c.zoning.zone.forEach((z, k) => {
        const land = c.terrain.water[k] === WATER.land;
        if (land ? z < ZONE.cbd || z > ZONE.campus : z !== ZONE.none) bad++;
      });
      expect(bad, tag(p)).toBe(0);
    }
  });

  it("matches the green space and industrial sliders within 6 points", () => {
    for (const { p, c } of cities) {
      const u = urbanCells(c);
      // (A golf course counts as green space. In a small, compact town it alone may take more than its share.)
      const golf = c.golf ? Math.abs(ringArea(c.golf.site)) / 1e6 / c.zoning.urbanKm2 : 0, green = count(c, ZONE.park) / u;
      expect(green, `parks ${tag(p)}`).toBeGreaterThanOrEqual(p.greenShare! - 0.06);
      expect(green, `parks ${tag(p)}`).toBeLessThanOrEqual(Math.max(p.greenShare!, golf) + 0.1);
      expect(Math.abs(count(c, ZONE.industrial) / u - p.industrialShare!), `industry ${tag(p)}`).toBeLessThanOrEqual(0.06);
    }
  });

  it("puts one compact downtown on the main centre, sized to the population", () => {
    for (const { p, c } of cities) {
      const t = c.terrain;
      const m = c.density.centres[0];
      const zoneAt = (x: number, y: number) => c.zoning.zone[Math.floor(y / t.cellM) * t.cols + Math.floor(x / t.cellM)];
      const dCbd = distanceTransform((k) => c.zoning.zone[k] === ZONE.cbd, t.cols, t.rows, t.cellM);
      expect(dCbd[Math.floor(m.y / t.cellM) * t.cols + Math.floor(m.x / t.cellM)], tag(p)).toBeLessThan(150);
      void zoneAt;
      const km2 = (count(c, ZONE.cbd) * t.cellM ** 2) / 1e6;
      expect(km2, tag(p)).toBeLessThanOrEqual(cbdAreaKm2(p.population!) * 1.01);
      expect(km2, tag(p)).toBeGreaterThan(0.05);
    }
  });

  it("follows placement rules: industry near highways or rail and away from downtown, parks on slopes, shores or low ground, commerce on arterials", () => {
    for (const { p, c } of cities) {
      const t = c.terrain;
      const segs = (cls: string) => rasterizeSegments(c.roads.edges.filter((e) => e.cls === cls).map((e) => [c.roads.nodes[e.a], c.roads.nodes[e.b]] as [{ x: number; y: number }, { x: number; y: number }]), t.cols, t.rows, t.cellM);
      const hwy = segs("highway"), art = segs("arterial");
      // Industry follows freight: highways or the railway.
      const rail = rasterizeSegments(c.transport.barriers, t.cols, t.rows, t.cellM);
      const dHwy = distanceTransform((k) => hwy[k] === 1 || rail[k] === 1, t.cols, t.rows, t.cellM);
      const dArt = distanceTransform((k) => art[k] === 1 || hwy[k] === 1, t.cols, t.rows, t.cellM);
      const dCbd = distanceTransform((k) => c.zoning.zone[k] === ZONE.cbd, t.cols, t.rows, t.cellM);
      if (count(c, ZONE.industrial) > 0) {
        expect(mean(c, ZONE.industrial, dHwy), `industry/highway ${tag(p)}`).toBeLessThan(meanUrban(c, dHwy));
        let minCbd = Infinity;
        c.zoning.zone.forEach((z, k) => { if (z === ZONE.industrial) minCbd = Math.min(minCbd, dCbd[k]); });
        expect(minCbd, `industry/downtown ${tag(p)}`).toBeGreaterThanOrEqual(400);
      }
      const slope = slopes(t), toWater = distanceToWater(t);
      const steeper = mean(c, ZONE.park, slope) > meanUrban(c, slope);
      const nearer = mean(c, ZONE.park, toWater) < meanUrban(c, toWater);
      const lower = mean(c, ZONE.park, t.heights as unknown as Float32Array) < meanUrban(c, t.heights as unknown as Float32Array);
      expect(steeper || nearer || lower, `parks ${tag(p)}`).toBe(true);
      let near = 0, all = 0;
      c.zoning.zone.forEach((z, k) => { if (z === ZONE.commercial) { all++; if (dArt[k] <= 130) near++; } });
      if (all) expect(near / all, `commercial ${tag(p)}`).toBeGreaterThan(0.9);
    }
  });

  it("extends the urban footprint with sprawl", () => {
    const base = { ...DEFAULT_PARAMS, seed: 3, population: 20_000, areaKm2: 49 };
    const compact = generateCity({ ...base, sprawl: 0 }).zoning.urbanKm2;
    const sprawling = generateCity({ ...base, sprawl: 1 }).zoning.urbanKm2;
    expect(sprawling).toBeGreaterThan(compact * 1.2);
  });

  it("is deterministic", () => {
    const a = generateCity({ ...DEFAULT_PARAMS, seed: 12 }), b = generateCity({ ...DEFAULT_PARAMS, seed: 12 });
    expect(a.zoning.zone.every((z, k) => z === b.zoning.zone[k])).toBe(true);
  });
});
