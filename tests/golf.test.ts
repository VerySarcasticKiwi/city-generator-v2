import { describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { insideWithMargin, pointInRing } from "../src/gen/buildings";
import { distToSegment, ringArea, ringCentroid, type P2, type Ring } from "../src/gen/geom";
import { cemeteryAreaM2 } from "../src/gen/special/cemetery";
import * as clip from "../src/gen/clip";

const CASES: Partial<CityParams>[] = [
  {},
  { seed: 31, population: 25_000 },
  { seed: 4, population: 12_000 },
  { seed: 9, population: 5_000, areaKm2: 6 },
];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));
const tag = (p: object) => JSON.stringify(p);
const LENGTHS = { 3: [125, 185], 4: [290, 390], 5: [440, 500] } as const;

const lineDist = (p: P2, l: P2[]) => Math.min(...l.slice(1).map((q, i) => distToSegment(p, l[i], q)));
const ringDist = (p: P2, r: Ring) => Math.min(...r.map((q, i) => distToSegment(p, q, r[(i + 1) % r.length])));
const arc = (l: P2[]) => l.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - l[i][0], q[1] - l[i][1]), 0);

describe("golf course", () => {
  it("18 holes in towns of 20,000 or more, 9 from 7,000, none below", () => {
    const want = [18, 18, 9, 0];
    cities.forEach(({ p, c }, k) => expect(c.golf?.holes.length ?? 0, tag(p)).toBe(want[k]));
  });

  it("plays to its card: par 3s, 4s and 5s of the right lengths", () => {
    for (const { p, c } of cities) {
      for (const h of c.golf?.holes ?? []) {
        const [lo, hi] = LENGTHS[h.par];
        expect(h.lengthM, `${tag(p)} hole ${h.n}`).toBeGreaterThanOrEqual(0.85 * lo + 20);
        expect(h.lengthM, `${tag(p)} hole ${h.n}`).toBeLessThanOrEqual(hi + 21);
      }
      const holes = c.golf?.holes ?? [];
      if (holes.length === 18) {
        const par = holes.reduce((s, h) => s + h.par, 0);
        expect(par, tag(p)).toBeGreaterThanOrEqual(62);
        expect(par, tag(p)).toBeLessThanOrEqual(72);
      }
    }
  });

  it("keeps the holes inside the course and apart from each other", () => {
    for (const { p, c } of cities) {
      const g = c.golf;
      if (!g) continue;
      for (const h of g.holes) for (const q of h.line) {
        expect(pointInRing(q, g.site), tag(p)).toBe(true);
        expect(ringDist(q, g.site), tag(p)).toBeGreaterThan(12);
      }
      for (let j = 0; j < g.holes.length; j++) {
        const lj = g.holes[j].line;
        let s = 0;
        lj.forEach((q, k) => {
          if (k) s += Math.hypot(q[0] - lj[k - 1][0], q[1] - lj[k - 1][1]);
          if (s < 45) return;
          for (let i = 0; i < j; i++) expect(lineDist(q, g.holes[i].line), `${tag(p)} holes ${i + 1} and ${j + 1}`).toBeGreaterThan(43);
        });
      }
    }
  });

  it("each nine starts and finishes at the clubhouse", () => {
    for (const { p, c } of cities) {
      const g = c.golf;
      if (!g) continue;
      const house = ringCentroid(g.buildings[0].outer);
      for (const k of g.holes.length === 18 ? [0, 8, 9, 17] : [0, 8]) {
        const l = g.holes[k].line;
        const end = k % 9 === 0 ? l[0] : l[l.length - 1];
        expect(Math.hypot(end[0] - house[0], end[1] - house[1]), `${tag(p)} hole ${k + 1}`).toBeLessThan(k % 9 === 0 ? 190 : 230);
      }
    }
  });

  it("has greens, tees, fairways and bunkers, trees off the playing surfaces, and a name", () => {
    for (const { p, c } of cities) {
      const g = c.golf;
      if (!g) continue;
      const n = (k: string) => g.ground.filter((q) => q.kind === k).length;
      expect(n("fringe"), tag(p)).toBe(g.holes.length);
      expect(n("tee"), tag(p)).toBeGreaterThanOrEqual(g.holes.length);
      expect(n("fairway"), tag(p)).toBeGreaterThanOrEqual(g.holes.filter((h) => h.par > 3).length - 1);
      expect(n("bunker"), tag(p)).toBeGreaterThanOrEqual(g.holes.length);
      expect(g.pins.length, tag(p)).toBe(g.holes.length);
      const play = g.ground.filter((q) => ["fairway", "green", "fringe", "bunker", "water", "tee"].includes(q.kind)).map((q) => q.ring);
      for (const t of c.trees) if (pointInRing([t.x, t.y], g.site)) expect(play.some((r) => pointInRing([t.x, t.y], r)), tag(p)).toBe(false);
      expect(c.names.places.some((q) => /Golf|Country Club/.test(q.name)), tag(p)).toBe(true);
    }
  });

  it("holds its land: no streets, lots or other buildings inside", () => {
    for (const { p, c } of cities) {
      const g = c.golf;
      if (!g) continue;
      for (const e of c.roads.edges) {
        const a = c.roads.nodes[e.a], b = c.roads.nodes[e.b];
        expect(pointInRing([(a.x + b.x) / 2, (a.y + b.y) / 2], g.site), tag(p)).toBe(false);
      }
      // Lots may wrap round the course but not reach into it.
      const site = [...g.site, g.site[0]];
      for (const lot of c.parcels) {
        if (!lot.outer.some((q) => Math.abs(q[0] - g.x) < 1500 && Math.abs(q[1] - g.y) < 1500)) continue;
        const overlap = clip.intersection([[...lot.outer, lot.outer[0]]], [site]).reduce((s, poly) => s + Math.abs(ringArea(poly[0] as Ring)), 0);
        expect(overlap, tag(p)).toBeLessThan(5);
      }
      for (const b of c.buildings) {
        if (!pointInRing(ringCentroid(b.outer), g.site)) continue;
        expect(b.kind, tag(p)).toBe("clubhouse");
        expect(insideWithMargin(b.outer, g.site, 0), tag(p)).toBe(true);
      }
    }
  });
});

describe("cemeteries", () => {
  it("one in a small town, two from 25,000 people, each on a block of its own", () => {
    for (const { p, c } of cities) {
      const cs = c.landmarks.filter((l) => l.kind === "cemetery");
      expect(cs.length, tag(p)).toBe(c.params.population >= 25_000 ? 2 : 1);
      const target = cemeteryAreaM2(c.params.population);
      for (const l of cs) {
        const area = Math.abs(ringArea(l.site));
        expect(area, tag(p)).toBeGreaterThanOrEqual(target * 0.6 - 1);
        expect(area, tag(p)).toBeLessThanOrEqual(target * 2.2 + 1);
        // Only the chapel stands on it.
        const parts = c.buildings.filter((b) => b.parcel === l.parcel);
        expect(parts.map((b) => b.kind), tag(p)).toEqual(["chapel"]);
        for (const b of parts) expect(insideWithMargin(b.outer, l.site, 0), tag(p)).toBe(true);
      }
    }
  });

  it("has burial sections and drives, the main drive from the street", () => {
    for (const { p, c } of cities) {
      for (const l of c.landmarks.filter((q) => q.kind === "cemetery")) {
        const sections = l.ground.filter((g) => g.kind === "graves");
        expect(sections.length, tag(p)).toBeGreaterThan(0);
        for (const s of sections) for (const q of s.ring) expect(ringDist(q, l.site) < 0.5 || pointInRing(q, l.site), tag(p)).toBe(true);
        const drives = l.paths ?? [];
        expect(drives.length, tag(p)).toBeGreaterThan(1);
        // Drives stay off the graves.
        for (const d of drives) for (const q of d.path) for (const s of sections) expect(pointInRing(q, s.ring), tag(p)).toBe(false);
        expect(drives.some((d) => ringDist(d.path[0], l.site) < 2 || !pointInRing(d.path[0], l.site)), tag(p)).toBe(true);
        expect(drives.reduce((s, d) => s + arc(d.path), 0), tag(p)).toBeGreaterThan(200);
      }
    }
  });

  it("are named", () => {
    for (const { p, c } of cities) {
      const n = c.landmarks.filter((l) => l.kind === "cemetery").length;
      expect(c.names.places.filter((q) => /Cemetery|Memorial (Park|Gardens)/.test(q.name)).length, tag(p)).toBe(n);
    }
  });
});
