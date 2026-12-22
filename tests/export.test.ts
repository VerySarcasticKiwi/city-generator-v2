import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { WATER } from "../src/gen/terrain";
import { waterPolygons } from "../src/export/water";
import { cityGeoJSON, M_PER_DEG } from "../src/export/geojson";
import { citySVG } from "../src/export/svg";
import type { Ring } from "../src/gen/geom";

const CASES: Partial<CityParams>[] = [{ seed: 1 }, { seed: 4, water: "coast" }, { seed: 3, water: "lake" }, { seed: 3, water: "river", style: "european", population: 40_000, areaKm2: 20 }];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));

const signed = (r: Ring) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
};

describe("water polygons", () => {
  it("cover the water cells, inside the city bounds", () => {
    for (const { p, c } of cities) {
      const t = c.terrain;
      const polys = waterPolygons(t, c.bounds.widthM, c.bounds.heightM);
      for (const kind of ["sea", "lake", "river"] as const) {
        const code = WATER[kind];
        let cells = 0;
        for (let k = 0; k < t.water.length; k++) if (t.water[k] === code) cells++;
        const area = polys.filter((w) => w.kind === kind).reduce((s, w) => s + signed(w.rings[0]) + w.rings.slice(1).reduce((h, r) => h + signed(r), 0), 0);
        const cellArea = cells * t.cellM * t.cellM;
        // Smoothing and clipping to the bounds move the area a little.
        if (cells > 50) expect(Math.abs(area - cellArea) / cellArea, `${JSON.stringify(p)} ${kind}`).toBeLessThan(0.08);
        else expect(area).toBeGreaterThanOrEqual(0);
      }
      for (const w of polys) {
        expect(signed(w.rings[0])).toBeGreaterThan(0); // outer counter-clockwise
        for (const h of w.rings.slice(1)) expect(signed(h)).toBeLessThan(0);
        for (const r of w.rings) for (const [x, y] of r) {
          expect(x).toBeGreaterThanOrEqual(-0.01);
          expect(y).toBeGreaterThanOrEqual(-0.01);
          expect(x).toBeLessThanOrEqual(c.bounds.widthM + 0.01);
          expect(y).toBeLessThanOrEqual(c.bounds.heightM + 0.01);
        }
      }
    }
    // Shorelines are smooth curves, not the 10 m cell staircase: almost no sharp turns.
    for (const { p, c } of cities) {
      let turns = 0, sharp = 0;
      for (const w of waterPolygons(c.terrain, c.bounds.widthM, c.bounds.heightM)) for (const r of w.rings) {
        for (let k = 0; k < r.length; k++) {
          const a = r[(k + r.length - 1) % r.length], b = r[k], d = r[(k + 1) % r.length];
          const u = [b[0] - a[0], b[1] - a[1]], v = [d[0] - b[0], d[1] - b[1]];
          const cos = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]) || 1);
          turns++;
          if (cos < Math.cos(Math.PI / 4)) sharp++;
        }
      }
      if (turns) expect(sharp / turns, JSON.stringify(p)).toBeLessThan(0.02);
    }
    // The coast and lake cases do have water.
    expect(waterPolygons(cities[1].c.terrain).some((w) => w.kind === "sea")).toBe(true);
    expect(waterPolygons(cities[2].c.terrain).some((w) => w.kind === "lake")).toBe(true);
  });
});

describe("GeoJSON export", () => {
  it("holds every road, lot and building as valid RFC 7946 features", () => {
    for (const { c } of cities) {
      const gj = JSON.parse(cityGeoJSON(c));
      expect(gj.type).toBe("FeatureCollection");
      const by = (l: string) => gj.features.filter((f: { properties: { layer: string } }) => f.properties.layer === l);
      expect(by("building").length).toBe(c.buildings.length);
      expect(by("lot").length).toBe(c.parcels.length);
      expect(by("road").length).toBe(c.names!.streets.length);
      expect(by("place").length).toBe(c.names!.places.length);
      expect(by("railway").length).toBeGreaterThan(0);
      expect(by("road").every((f: { properties: { name: string } }) => f.properties.name.length > 0)).toBe(true);
      const [, , e, n] = gj.bbox;
      expect(e * M_PER_DEG).toBeCloseTo(c.bounds.widthM, 0);
      expect(n * M_PER_DEG).toBeCloseTo(c.bounds.heightM, 0);
      for (const f of gj.features) {
        const g = f.geometry;
        if (g.type === "Polygon") {
          g.coordinates.forEach((ring: number[][], i: number) => {
            expect(ring.length).toBeGreaterThanOrEqual(4);
            expect(ring[0]).toEqual(ring[ring.length - 1]);
            const a = signed(ring.slice(0, -1) as Ring);
            if (i === 0) expect(a).toBeGreaterThanOrEqual(0);
            else expect(a).toBeLessThanOrEqual(0);
          });
        } else if (g.type === "LineString") {
          expect(g.coordinates.length).toBeGreaterThanOrEqual(2);
        } else expect(g.type).toBe("Point");
      }
    }
  });

  it("holds the waterfront, park paths, trees and bus stops", () => {
    for (const { c } of cities) {
      const gj = JSON.parse(cityGeoJSON(c));
      const count = (l: string, kind?: string) => gj.features.filter((f: { properties: { layer: string; kind?: string } }) => f.properties.layer === l && (!kind || f.properties.kind === kind)).length;
      expect(count("tree")).toBe(c.trees.length);
      expect(count("path")).toBe(c.parks.paths.length);
      expect(count("bus stop")).toBe(c.buses.stops.length);
      expect(count("waterfront", "beach")).toBe(c.waterfront.beaches.length);
      const svg = citySVG(c);
      expect(svg.match(/h0/g)?.length ?? 0).toBe(c.trees.length);
      expect(svg.includes('id="bus-stops"')).toBe(c.buses.stops.length > 0);
      expect(svg.includes('id="waterfront"')).toBe(c.waterfront.beaches.length + c.waterfront.promenades.length > 0 || !!c.waterfront.marina);
      // Every kind of building has a colour of its own in the SVG, never the fallback grey.
      expect(svg).not.toContain('fill="#a0a0a0"');
    }
  });

  it("keeps buildings to scale", () => {
    const { c } = cities[0];
    const gj = JSON.parse(cityGeoJSON(c));
    const b = gj.features.find((f: { properties: { layer: string } }) => f.properties.layer === "building");
    const ring = b.geometry.coordinates[0].slice(0, -1).map(([x, y]: number[]) => [x * M_PER_DEG, y * M_PER_DEG]);
    expect(signed(ring)).toBeCloseTo(b.properties.footprint_m2, -1);
  });
});

describe("SVG export", () => {
  it("is a balanced, metre-scaled document with every layer", () => {
    for (const { c } of cities) {
      const svg = citySVG(c);
      expect(svg.startsWith("<?xml")).toBe(true);
      const vb = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!;
      expect(Number(vb[1])).toBeCloseTo(c.bounds.widthM, 1);
      expect(Number(vb[2])).toBeCloseTo(c.bounds.heightM, 1);
      for (const id of ["land", "water", "lots", "roads", "railway", "buildings", "labels"]) expect(svg).toContain(`id="${id}"`);
      expect((svg.match(/<g[ >]/g) ?? []).length).toBe((svg.match(/<\/g>/g) ?? []).length);
      expect((svg.match(/<text[ >]/g) ?? []).length).toBe((svg.match(/<\/text>/g) ?? []).length);
      expect(svg).not.toMatch(/NaN|undefined/);
      // Every street name in the file is escaped text.
      expect(svg).not.toMatch(/>[^<]*&(?!amp;|lt;|gt;|quot;)[^<]*</);
      expect(citySVG(c, { labels: false })).not.toContain(`id="labels"`);
    }
  });
});
