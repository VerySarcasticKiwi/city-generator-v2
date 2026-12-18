import { describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { insideWithMargin } from "../src/gen/buildings";
import { distToSegment, ringCentroid, type P2 } from "../src/gen/geom";
import { heightAt } from "../src/gen/roads/field";
import { ROAD_SPECS } from "../src/gen/roads/classes";
import { ZONE } from "../src/gen/zoning";
import { bedTowerFloors, fireStations, PEOPLE_PER_FIRE_STATION } from "../src/gen/special/services";

const CASES: Partial<CityParams>[] = [
  {},
  { seed: 4, water: "coast", population: 90_000, areaKm2: 50 },
  { seed: 9, population: 8_000, areaKm2: 6 },
  { seed: 12, population: 30_000, gridRegularity: 0.1, terrainRoughness: 0.7 },
];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));
const tag = (p: object) => JSON.stringify(p);
const BUILT = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.commercial, ZONE.industrial]);

describe("hospital", () => {
  it("towns of 20,000 or more get one medical center on an arterial", () => {
    for (const { p, c } of cities) {
      const hs = c.landmarks.filter((l) => l.kind === "hospital");
      if (c.params.population < 20_000) { expect(hs.length, tag(p)).toBe(0); continue; }
      expect(hs.length, tag(p)).toBe(1);
      const h = hs[0];
      const art = c.roads.edges.filter((e) => e.cls === "arterial");
      const site = c.parcels[h.parcel].outer;
      const onArterial = site.some((q, i) => {
        const m: P2 = [(q[0] + site[(i + 1) % site.length][0]) / 2, (q[1] + site[(i + 1) % site.length][1]) / 2];
        return art.some((e) => distToSegment(m, [c.roads.nodes[e.a].x, c.roads.nodes[e.a].y], [c.roads.nodes[e.b].x, c.roads.nodes[e.b].y]) < ROAD_SPECS.arterial.rightOfWayM / 2 + 3);
      });
      expect(onArterial, tag(p)).toBe(true);
      expect(h.ground.some((g) => g.kind === "helipad"), tag(p)).toBe(true);
      const parts = c.buildings.filter((b) => b.parcel === h.parcel);
      const tower = parts.filter((b) => b.kind === "hospital").sort((a, b) => b.heightM - a.heightM)[0];
      expect(tower.floors - 3, tag(p)).toBe(bedTowerFloors(c.params.population));
      expect(parts.some((b) => b.kind === "garage") || h.parking.length > 0, tag(p)).toBe(true);
      for (const b of parts) expect(insideWithMargin(b.outer, site, 0), tag(p)).toBe(true);
    }
  });
});

describe("fire stations", () => {
  it("cover the built-up lots and number at least one per 15,000 people", () => {
    for (const { p, c } of cities) {
      const st = c.landmarks.filter((l) => l.kind === "fire");
      expect(st.length, tag(p)).toBeGreaterThanOrEqual(Math.max(1, Math.round(c.params.population / PEOPLE_PER_FIRE_STATION)));
      const built = c.parcels.filter((q) => BUILT.has(q.zone)).map((q) => ringCentroid(q.outer));
      const reached = built.filter((q) => st.some((s) => Math.hypot(s.x - q[0], s.y - q[1]) <= 2_600)).length;
      expect(reached / built.length, tag(p)).toBeGreaterThan(0.97);
    }
  });

  it("stand on their own lot behind an apron on the street", () => {
    for (const { p, c } of cities) {
      for (const s of c.landmarks.filter((l) => l.kind === "fire")) {
        const lot = c.parcels[s.parcel];
        const parts = c.buildings.filter((b) => b.parcel === s.parcel);
        expect(parts.length, tag(p)).toBe(2);
        for (const b of parts) {
          expect(b.kind).toBe("fire");
          expect(b.residents).toBe(0);
          expect(insideWithMargin(b.outer, lot.outer, 0.5), tag(p)).toBe(true);
        }
        const apron = s.ground.find((g) => g.kind === "apron")!;
        // The apron's front edge is on the lot's street side.
        const front = Math.min(...apron.ring.map((q) => Math.min(...lot.street.map(([a, b]) => distToSegment(q, a, b)))));
        expect(front, tag(p)).toBeLessThan(1);
      }
    }
  });

  it("picks station points until every built lot is within reach", () => {
    const pts: P2[] = [];
    for (let x = 0; x <= 8000; x += 200) for (let y = 0; y <= 2000; y += 200) pts.push([x, y]);
    const st = fireStations(pts, [4000, 1000], 1000, (q) => q, 2000);
    for (const q of pts) expect(Math.min(...st.map((s) => Math.hypot(s[0] - q[0], s[1] - q[1])))).toBeLessThanOrEqual(2000);
    // Greedy farthest-point placement: a few more than the 3 an optimal plan needs.
    expect(st.length).toBeLessThanOrEqual(8);
    // A lot no station can be built near is skipped rather than looped on.
    expect(fireStations(pts, [4000, 1000], 1000, (q) => (q[0] > 7000 ? null : q), 2000).length).toBeGreaterThan(0);
  });
});

describe("water towers", () => {
  it("stand on the high ground, spread apart, one plus one per 40,000 people", () => {
    for (const { p, c } of cities) {
      const ws = c.landmarks.filter((l) => l.kind === "watertower");
      expect(ws.length, tag(p)).toBe(1 + Math.floor(c.params.population / 40_000));
      // Home lots towers may use: not within 300 m of the map edge, where high ground may be a
      // slope running off the map.
      const W = c.bounds.widthM, H = c.bounds.heightM;
      const homes = c.parcels.filter((q) => q.zone === ZONE.resLow || q.zone === ZONE.suburban || q.zone === ZONE.resHigh)
        .map((q) => ringCentroid(q.outer)).filter((m) => Math.min(m[0], m[1], W - m[0], H - m[1]) >= 300)
        .map((m) => heightAt(c.terrain, m[0], m[1])).sort((a, b) => a - b);
      // The first tower on the town's highest homes; any others still above most of them.
      const q = (f: number) => homes[Math.floor(homes.length * f)];
      expect(Math.max(...ws.map((w) => heightAt(c.terrain, w.x, w.y))), tag(p)).toBeGreaterThanOrEqual(q(0.95));
      for (const w of ws) expect(heightAt(c.terrain, w.x, w.y), tag(p)).toBeGreaterThanOrEqual(q(0.6));
      for (let i = 0; i < ws.length; i++) for (let j = i + 1; j < ws.length; j++) expect(Math.hypot(ws[i].x - ws[j].x, ws[i].y - ws[j].y)).toBeGreaterThanOrEqual(1500);
      for (const w of ws) {
        const parts = c.buildings.filter((b) => b.parcel === w.parcel);
        expect(Math.max(...parts.map((b) => b.heightM)), tag(p)).toBeGreaterThan(38);
        expect(parts.every((b) => b.kind === "watertower" && b.residents === 0)).toBe(true);
      }
    }
  });
});

describe("names", () => {
  it("names the hospital, numbers the fire stations and labels the water towers", () => {
    for (const { p, c } of cities) {
      const names = c.names.places.map((q) => q.name);
      const n = (k: string) => c.landmarks.filter((l) => l.kind === k).length;
      expect(names.filter((q) => /Hospital|Medical Center/.test(q)).length, tag(p)).toBe(n("hospital"));
      expect(names.filter((q) => /^Fire Station \d+$/.test(q)).length, tag(p)).toBe(n("fire"));
      expect(names.filter((q) => /Water Tower( \d+)?$/.test(q)).length, tag(p)).toBe(n("watertower"));
    }
  });

  it("keeps the population whole", () => {
    for (const { p, c } of cities) expect(c.buildings.reduce((s, b) => s + b.residents, 0), tag(p)).toBeCloseTo(c.params.population, 0);
  });
});
