import { describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { pointInRing } from "../src/gen/buildings";
import { distToSegment, ringCentroid, type P2 } from "../src/gen/geom";
import { catchments, schoolCounts } from "../src/gen/special/schools";
import type { Landmark } from "../src/gen/special/landmarks";

const CASES: Partial<CityParams>[] = [
  {},
  { seed: 4, water: "coast", population: 90_000, areaKm2: 50 },
  { seed: 9, population: 8_000, areaKm2: 6 },
  { seed: 12, population: 30_000, gridRegularity: 0.1 },
];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));
const LEVELS = ["elementary", "middle", "high"] as const;
const schoolsOf = (ls: Landmark[]) => ls.filter((l) => (LEVELS as readonly string[]).includes(l.kind));
const tag = (p: object) => JSON.stringify(p);

/** Inside the ring, or within `tol` metres of its edge. */
const near = (q: P2, ring: P2[], tol: number) => pointInRing(q, ring) || ring.some((a, i) => distToSegment(q, a, ring[(i + 1) % ring.length]) < tol);

describe("schools", () => {
  it("counts schools by population: one elementary per 5,000, middle per 15,000, high per 25,000", () => {
    expect(schoolCounts(8_000)).toEqual({ elementary: 2, middle: 0, high: 1 });
    expect(schoolCounts(50_000)).toEqual({ elementary: 10, middle: 3, high: 2 });
    expect(schoolCounts(100_000)).toEqual({ elementary: 20, middle: 7, high: 4 });
    expect(schoolCounts(2_000)).toEqual({ elementary: 1, middle: 0, high: 0 });
  });

  it("builds the schools the town needs", () => {
    for (const { p, c } of cities) {
      const want = schoolCounts(c.params.population);
      for (const level of LEVELS) {
        const got = c.landmarks.filter((l) => l.kind === level).length;
        expect(got, `${tag(p)} ${level}`).toBeGreaterThanOrEqual(Math.floor(want[level] * 0.9));
        expect(got, `${tag(p)} ${level}`).toBeLessThanOrEqual(want[level]);
      }
    }
  });

  it("spreads each level over the town (catchments, not clusters)", () => {
    for (const { p, c } of cities) {
      for (const level of LEVELS) {
        const s = c.landmarks.filter((l) => l.kind === level);
        for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) {
          expect(Math.hypot(s[i].x - s[j].x, s[i].y - s[j].y), `${tag(p)} ${level}`).toBeGreaterThan(450);
        }
      }
    }
  });

  it("keeps every building, field and car park on the school's own lot", () => {
    for (const { p, c } of cities) {
      for (const l of schoolsOf(c.landmarks)) {
        const lot = c.parcels[l.parcel].outer;
        const rings = [...c.buildings.filter((b) => b.parcel === l.parcel).map((b) => b.outer), ...l.ground.map((g) => g.ring), ...l.parking];
        for (const r of rings) for (const q of r) expect(near(q, lot, 0.05), `${tag(p)} ${l.kind}`).toBe(true);
      }
    }
  });

  it("does not put fields or car parks under the buildings", () => {
    for (const { p, c } of cities) {
      for (const l of schoolsOf(c.landmarks)) {
        const parts = c.buildings.filter((b) => b.parcel === l.parcel);
        for (const g of [...l.ground.filter((g) => g.kind !== "lawn" && g.kind !== "track").map((g) => g.ring), ...l.parking]) {
          const m = ringCentroid(g);
          for (const b of parts) expect(pointInRing(m, b.outer), `${tag(p)} ${l.kind}`).toBe(false);
        }
      }
    }
  });

  it("gives each level its grounds", () => {
    for (const { p, c } of cities) {
      const all = schoolsOf(c.landmarks);
      for (const l of all) {
        const kinds = new Set(l.ground.map((g) => g.kind));
        expect(l.parking.length, `${tag(p)} ${l.kind} parking`).toBeGreaterThan(0);
        expect(c.buildings.some((b) => b.parcel === l.parcel && b.kind === "school"), `${tag(p)} ${l.kind} building`).toBe(true);
        if (l.kind === "high") expect(kinds.has("field"), `${tag(p)} football field`).toBe(true);
        if (l.kind === "middle") expect(kinds.has("field") || kinds.has("pitch"), `${tag(p)} middle field`).toBe(true);
        if (l.kind === "elementary") expect(kinds.has("blacktop"), `${tag(p)} playground`).toBe(true);
      }
      // Nearly every elementary school also has a ball diamond or a playing field.
      const elem = all.filter((l) => l.kind === "elementary");
      const withField = elem.filter((l) => l.ground.some((g) => g.kind === "pitch" || g.kind === "diamond"));
      expect(withField.length, tag(p)).toBeGreaterThanOrEqual(Math.ceil(elem.length * 0.8));
    }
  });

  it("puts only school buildings and bleachers on school lots, and no homes", () => {
    for (const { p, c } of cities) {
      const lots = new Set(schoolsOf(c.landmarks).map((l) => l.parcel));
      for (const b of c.buildings) if (lots.has(b.parcel)) {
        expect(["school", "stadium"], tag(p)).toContain(b.kind);
        expect(b.residents).toBe(0);
      }
    }
  });

  it("names every school once", () => {
    for (const { p, c } of cities) {
      const names = c.names.places.filter((q) => / (Elementary|Middle School|High School)/.test(q.name)).map((q) => q.name);
      expect(names.length, tag(p)).toBe(schoolsOf(c.landmarks).length);
      expect(new Set(names.map((n) => n.replace(/ School$/, ""))).size, tag(p)).toBe(names.length);
    }
  });

  it("finds catchment centres where the people are", () => {
    // Two clusters of homes: one centre in each.
    const pts: P2[] = [], w: number[] = [];
    for (let i = 0; i < 50; i++) { pts.push([i % 7, Math.floor(i / 7)]); w.push(1); pts.push([1000 + (i % 7), Math.floor(i / 7)]); w.push(1); }
    const cs = catchments(pts, w, 2).sort((a, b) => a[0] - b[0]);
    expect(cs[0][0]).toBeLessThan(10);
    expect(cs[1][0]).toBeGreaterThan(990);
  });
});
