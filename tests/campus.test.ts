import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { insideWithMargin, pointInRing } from "../src/gen/buildings";
import { distToSegment, ringArea, ringCentroid } from "../src/gen/geom";
import { ZONE } from "../src/gen/zoning";
import { campusAreaM2 } from "../src/gen/special/campus";

const CASES: Partial<CityParams>[] = [
  { seed: 1 },
  { seed: 2, population: 100_000, areaKm2: 40 },
  { seed: 6, population: 30_000, areaKm2: 16 },
  { seed: 3, population: 12_000, areaKm2: 9 },
];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));
const tag = (p: Partial<CityParams>) => JSON.stringify(p);

describe("university campus", () => {
  it("takes a superblock of about the right size 0.7 to 2.8 km from downtown in towns of 25,000 or more", () => {
    for (const { p, c } of cities) {
      if (c.params.population < 25_000) { expect(c.campus, tag(p)).toBeNull(); continue; }
      const cp = c.campus!;
      expect(cp, tag(p)).toBeTruthy();
      const area = Math.abs(ringArea(cp.site)), target = campusAreaM2(c.params.population);
      expect(area / target, tag(p)).toBeGreaterThan(0.7);
      expect(area / target, tag(p)).toBeLessThan(1.6);
      const centre = c.density.centres[0], [x, y] = ringCentroid(cp.site);
      const d = Math.hypot(x - centre.x, y - centre.y);
      expect(d, tag(p)).toBeGreaterThan(700);
      expect(d, tag(p)).toBeLessThan(2800);
      // Zoned as a district of its own, with no private lots on it.
      const t = c.terrain;
      const [cx, cy] = [cp.x, cp.y];
      expect(c.zoning.zone[Math.floor(cy / t.cellM) * t.cols + Math.floor(cx / t.cellM)], tag(p)).toBe(ZONE.campus);
      for (const q of c.parcels) expect(pointInRing(ringCentroid(q.outer), cp.site), tag(p)).toBe(false);
      // Named on the map.
      expect(c.names.places.some((q) => q.kind === "landmark" && /University|College/.test(q.name)), tag(p)).toBe(true);
    }
  });

  it("keeps the town's streets out, except the campus drive", () => {
    for (const { p, c } of cities) {
      const cp = c.campus;
      if (!cp) continue;
      for (const e of c.roads.edges) {
        const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
        const m: [number, number] = [(A.x + B.x) / 2, (A.y + B.y) / 2];
        if (!pointInRing(m, cp.site)) continue;
        expect(e.cls, tag(p)).toBe("local");
        // Its ends snap to the nearest node of the street they join (within 12 m).
        const onDrive = cp.drive.slice(0, -1).some((a, i) => distToSegment(m, a, cp.drive[i + 1]) < 12);
        expect(onDrive, tag(p)).toBe(true);
      }
    }
  });

  it("has a quad with halls, a library, residence halls and athletics, none overlapping", () => {
    for (const { p, c } of cities) {
      const cp = c.campus;
      if (!cp) continue;
      const kinds = (k: string) => cp.ground.filter((g) => g.kind === k);
      expect(kinds("quad"), tag(p)).toHaveLength(1);
      expect(kinds("parking").length, tag(p)).toBeGreaterThanOrEqual(1);
      expect(kinds("track").length + kinds("pitch").length, tag(p)).toBeGreaterThanOrEqual(1);
      const halls = cp.buildings.filter((b) => b.kind === "college"), dorms = cp.buildings.filter((b) => b.kind === "dorm");
      expect(halls.length, tag(p)).toBeGreaterThanOrEqual(8);
      expect(dorms.length, tag(p)).toBeGreaterThanOrEqual(3);
      // Halls of 3 to 5 floors at 4.2 m; the tallest is the bell tower.
      expect(Math.max(...halls.map((b) => b.heightM)), tag(p)).toBeGreaterThan(30);
      for (const b of cp.buildings) {
        expect(insideWithMargin(b.outer, cp.site, 2), tag(p)).toBe(true);
        expect(b.parcel).toBe(-1);
        expect(b.zone).toBe(ZONE.campus);
        for (const o of cp.buildings) {
          if (o === b) continue;
          expect(o.outer.some((q) => pointInRing(q, b.outer)), tag(p)).toBe(false);
        }
        for (const g of cp.ground) if (g.kind !== "lawn") expect(pointInRing(ringCentroid(b.outer), g.ring), tag(p)).toBe(false);
      }
      // A 400 m track round a full football field.
      for (const tr of kinds("track")) {
        const per = tr.ring.reduce((s, q, i) => s + Math.hypot(tr.ring[(i + 1) % tr.ring.length][0] - q[0], tr.ring[(i + 1) % tr.ring.length][1] - q[1]), 0);
        expect(per, tag(p)).toBeGreaterThan(430);
        expect(per, tag(p)).toBeLessThan(470);
      }
    }
  });

  it("houses students in the residence halls and everyone else in town", () => {
    for (const { p, c } of cities) {
      const cp = c.campus;
      if (!cp) continue;
      const beds = cp.buildings.reduce((s, b) => s + b.residents, 0);
      expect(beds, tag(p)).toBe(cp.beds);
      expect(beds / c.params.population, tag(p)).toBeGreaterThan(0.02);
      expect(beds / c.params.population, tag(p)).toBeLessThan(0.1);
      expect(c.buildings.reduce((s, b) => s + b.residents, 0), tag(p)).toBeCloseTo(c.params.population, 0);
    }
  });
});
