import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { insideWithMargin, pointInRing } from "../src/gen/buildings";
import { ZONE } from "../src/gen/zoning";
import { STALL_D_M, STALL_W_M, stallStripes } from "../src/render/parking";
import { ringCentroid, type P2, type Ring } from "../src/gen/geom";

const CASES: Partial<CityParams>[] = [
  { seed: 1 },
  { seed: 4, water: "coast" },
  { seed: 2, population: 100_000, areaKm2: 40 },
  { seed: 6, population: 30_000, areaKm2: 16 },
  { seed: 3, population: 12_000, areaKm2: 9 },
];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));
const tag = (p: Partial<CityParams>) => JSON.stringify(p);

describe("mall", () => {
  it("stands on its own block by a freeway exit in towns of 25,000 or more", () => {
    for (const { p, c } of cities) {
      const malls = c.landmarks.filter((l) => l.kind === "mall");
      const exits = c.interchanges.filter((ic) => ic.kind !== "cloverleaf").flatMap((ic) => ic.ramps.map((r) => r[r.length - 1]));
      if (c.params.population < 25_000) { expect(malls, tag(p)).toHaveLength(0); continue; }
      if (!exits.length) continue;
      expect(malls, tag(p)).toHaveLength(1);
      const m = malls[0];
      const d = Math.min(...exits.map((e) => Math.hypot(e[0] - m.x, e[1] - m.y)));
      expect(d, tag(p)).toBeLessThan(1700);
      // One lot for the whole block, and only the mall's own buildings on it.
      const lot = c.parcels[m.parcel];
      expect(lot.zone).toBe(ZONE.commercial);
      expect(c.parcels.filter((q) => q.block === lot.block)).toHaveLength(1);
      const on = c.buildings.filter((b) => b.parcel === m.parcel);
      expect(on.length, tag(p)).toBeGreaterThanOrEqual(4);
      expect(on.every((b) => b.kind === "mall")).toBe(true);
      for (const b of on) expect(insideWithMargin(b.outer, lot.outer, 10), tag(p)).toBe(true);
      const area = on.reduce((s, b) => s + b.footprintM2, 0);
      expect(area, tag(p)).toBeGreaterThan(8_000);
      // Named on the map.
      expect(c.names.places.some((q) => q.kind === "landmark" && Math.hypot(q.x - m.x, q.y - m.y) < 1)).toBe(true);
    }
  });
});

describe("stadium and arena", () => {
  it("gives towns of 60,000 or more a football stadium and smaller towns of 25,000 an arena", () => {
    for (const { p, c } of cities) {
      const v = c.landmarks.filter((l) => l.kind === "stadium" || l.kind === "arena");
      if (c.params.population < 25_000) { expect(v, tag(p)).toHaveLength(0); continue; }
      expect(v, tag(p)).toHaveLength(1);
      const l = v[0];
      expect(l.kind, tag(p)).toBe(c.params.population >= 60_000 ? "stadium" : "arena");
      const lot = c.parcels[l.parcel];
      expect(c.parcels.filter((q) => q.block === lot.block), tag(p)).toHaveLength(1);
      const on = c.buildings.filter((b) => b.parcel === l.parcel);
      expect(on.every((b) => b.kind === l.kind), tag(p)).toBe(true);
      for (const b of on) expect(insideWithMargin(b.outer, lot.outer, 8), tag(p)).toBe(true);
      expect(c.names.places.some((q) => q.kind === "landmark" && Math.hypot(q.x - l.x, q.y - l.y) < 1), tag(p)).toBe(true);
      if (l.kind === "stadium") {
        // A full-size field inside the stands, and no stand on it.
        const field = l.ground.find((g) => g.kind === "field")!;
        expect(field, tag(p)).toBeTruthy();
        const xs = field.ring.map(([x, y]) => x * field.dir![0] + y * field.dir![1]);
        expect(Math.max(...xs) - Math.min(...xs), tag(p)).toBeGreaterThan(110);
        for (const b of on) expect(b.outer.some((q) => pointInRing(q, field.ring) && !field.ring.some((r) => Math.hypot(r[0] - q[0], r[1] - q[1]) < 0.01)), tag(p)).toBe(false);
        expect(Math.max(...on.map((b) => b.heightM)), tag(p)).toBeGreaterThan(25);
      }
    }
  });
});

describe("performing arts centre", () => {
  it("stands downtown in towns of 20,000 or more, its fly tower the tallest part", () => {
    for (const { p, c } of cities) {
      const t = c.landmarks.filter((l) => l.kind === "theatre");
      if (c.params.population < 20_000) { expect(t, tag(p)).toHaveLength(0); continue; }
      expect(t, tag(p)).toHaveLength(1);
      const l = t[0];
      const centre = c.density.centres[0];
      expect(Math.hypot(l.x - centre.x, l.y - centre.y), tag(p)).toBeLessThan(1000);
      expect(c.parcels[l.parcel].zone).toBe(ZONE.cbd);
      const on = c.buildings.filter((b) => b.parcel === l.parcel);
      expect(on.length, tag(p)).toBe(5);
      expect(Math.max(...on.map((b) => b.heightM))).toBe(34);
    }
  });
});

describe("churches", () => {
  it("about one steepled church per 4,000 people, 450 m apart, on residential lots", () => {
    for (const { p, c } of cities) {
      const naves = c.buildings.filter((b) => b.kind === "church" && b.roof === "gable");
      const towers = c.buildings.filter((b) => b.kind === "church" && b.roof === "hip");
      expect(naves.length, tag(p)).toBe(towers.length);
      expect(naves.length, tag(p)).toBeGreaterThanOrEqual(Math.max(1, Math.round(c.params.population / 4000 * 0.6)));
      expect(naves.length, tag(p)).toBeLessThanOrEqual(Math.max(1, Math.round(c.params.population / 4000)));
      // Spacing is between the lots' centroids, as the generator measures it.
      const cs = naves.map((b) => ringCentroid(c.parcels[b.parcel].outer));
      for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) expect(Math.hypot(cs[i][0] - cs[j][0], cs[i][1] - cs[j][1]), tag(p)).toBeGreaterThanOrEqual(449.9);
      for (const b of [...naves, ...towers]) {
        expect([ZONE.resLow, ZONE.suburban, ZONE.resHigh], tag(p)).toContain(c.parcels[b.parcel].zone);
        expect(b.residents).toBe(0);
        // Nothing else on a church's lot.
        expect(c.buildings.filter((o) => o.parcel === b.parcel).every((o) => o.kind === "church")).toBe(true);
      }
      expect(c.buildings.reduce((s, b) => s + b.residents, 0), tag(p)).toBeCloseTo(c.params.population, 0);
    }
  });
});

describe("parking garages", () => {
  it("stand downtown in towns of 25,000 or more, 4 to 7 decks, and everyone is still housed", () => {
    for (const { p, c } of cities) {
      // Downtown garages (the hospital's own parking structure is on its campus).
      const sites = new Set(c.landmarks.map((l) => l.parcel));
      const g = c.buildings.filter((b) => b.kind === "garage" && !sites.has(b.parcel));
      if (c.params.population < 25_000) { expect(g, tag(p)).toHaveLength(0); continue; }
      expect(g.length, tag(p)).toBeGreaterThanOrEqual(1);
      expect(g.length, tag(p)).toBeLessThanOrEqual(Math.round(c.params.population / 25_000));
      for (const b of g) {
        expect(b.zone).toBe(ZONE.cbd);
        expect(b.floors).toBeGreaterThanOrEqual(4);
        expect(b.floors).toBeLessThanOrEqual(7);
        expect(b.residents).toBe(0);
      }
      expect(c.buildings.reduce((s, b) => s + b.residents, 0), tag(p)).toBeCloseTo(c.params.population, 0);
    }
  });
});

describe("parking stall markings", () => {
  const rect = (x0: number, y0: number, x1: number, y1: number): Ring => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

  it("fills a car park with double-loaded rows of 2.75 × 5.5 m stalls", () => {
    const s = stallStripes({ ring: rect(0, 0, 100, 60), dir: [1, 0], avoid: [] });
    // 3 modules of 18.3 m fit in 57 m of depth (6 rows); about 35 stripes a row.
    const rows = new Set(s.map(([a]) => Math.round(a[1] * 10)));
    expect(rows.size).toBe(6);
    expect(s.length).toBeGreaterThan(6 * 33);
    for (const [a, b] of s) {
      expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(STALL_D_M, 6);
      for (const q of [a, b]) expect(q[0] >= 1.5 && q[0] <= 98.5 && q[1] >= 1.5 && q[1] <= 58.5).toBe(true);
    }
    const xs = [...new Set(s.map(([a]) => a[0]))].sort((x, y) => x - y);
    expect(xs[1] - xs[0]).toBeCloseTo(STALL_W_M, 6);
  });

  it("keeps stripes clear of buildings and out of irregular corners", () => {
    const building = rect(30, 20, 70, 40);
    const tri: Ring = [[0, 0], [120, 0], [0, 90]];
    const s = stallStripes({ ring: tri, dir: [1, 0], avoid: [{ ring: building, clear: 3 }] });
    expect(s.length).toBeGreaterThan(50);
    for (const [a, b] of s) {
      for (const q of [a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as P2]) {
        expect(pointInRing(q, tri)).toBe(true);
        expect(q[0] > 27 && q[0] < 73 && q[1] > 17 && q[1] < 43).toBe(false);
      }
    }
  });
});
