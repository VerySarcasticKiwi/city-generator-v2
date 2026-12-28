import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { insideWithMargin, pointInRing } from "../src/gen/buildings";
import { ringCentroid } from "../src/gen/geom";
import { ZONE } from "../src/gen/zoning";
import { buildExtrusionGeometry } from "../src/render/Extrusion";

const CASES: Partial<CityParams>[] = [
  { seed: 1 },
  { seed: 1, population: 80_000 },
  { seed: 2, population: 80_000 },
  // One of the few with a coal plant: at the edge of the map, by the railway.
  { seed: 3, population: 120_000, areaKm2: 50, industrialShare: 0.2 },
  { seed: 3, population: 12_000, areaKm2: 9 },
];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));
const tag = (p: Partial<CityParams>) => JSON.stringify(p);

describe("power plant", () => {
  it("stands on an industrial block of its own in towns of 30,000 or more, and is named", () => {
    for (const { p, c } of cities) {
      const pl = c.landmarks.filter((l) => l.kind === "plant");
      if (c.params.population < 30_000) { expect(pl, tag(p)).toHaveLength(0); continue; }
      expect(pl, tag(p)).toHaveLength(1);
      const l = pl[0];
      const lot = c.parcels[l.parcel];
      expect(lot.zone).toBe(ZONE.industrial);
      expect(c.parcels.filter((q) => q.block === lot.block)).toHaveLength(1);
      const on = c.buildings.filter((b) => b.parcel === l.parcel);
      for (const b of on) expect(insideWithMargin(b.outer, lot.outer, 6), tag(p)).toBe(true);
      // Parts standing on the ground do not overlap (tower sections stack on each other).
      const ground = on.filter((b) => !b.baseM);
      for (const a of ground) for (const b of ground) if (a !== b) expect(pointInRing(ringCentroid(a.outer), b.outer), tag(p)).toBe(false);
      // Stacks: 60 m on a gas plant, 150 m on a coal plant.
      const stacks = on.filter((b) => b.kind === "chimney");
      expect(stacks.length, tag(p)).toBeGreaterThanOrEqual(1);
      expect(Math.max(...stacks.map((b) => b.heightM)), tag(p)).toBeGreaterThanOrEqual(60);
      expect(c.names.places.some((q) => q.kind === "landmark" && /Power|Generating|Energy/.test(q.name)), tag(p)).toBe(true);
    }
  });

  it("burns coal in a big town by the railway, with hyperbolic cooling towers", () => {
    const coal = cities.filter(({ c }) => c.buildings.some((b) => b.kind === "chimney" && b.heightM >= 150));
    expect(coal.length).toBeGreaterThanOrEqual(1);
    for (const { p, c } of coal) {
      expect(c.params.population, tag(p)).toBeGreaterThanOrEqual(60_000);
      const l = c.landmarks.find((q) => q.kind === "plant")!;
      expect(l.ground.some((g) => g.kind === "coal"), tag(p)).toBe(true);
      // Each tower: sections stacked from the ground to about 108 m, narrowing to a waist and
      // flaring at the lip.
      const sections = c.buildings.filter((b) => b.parcel === l.parcel && b.kind === "plant" && b.topScale !== undefined);
      const lips = sections.filter((b) => (b.topScale ?? 1) > 1);
      expect(lips.length, tag(p)).toBe(2);
      for (const s of lips) expect(s.heightM, tag(p)).toBeCloseTo(108, 0);
      for (const s of sections) {
        const below = sections.find((q) => q !== s && Math.abs(q.heightM - (s.baseM ?? 0)) < 1e-6 && Math.hypot(ringCentroid(q.outer)[0] - ringCentroid(s.outer)[0], ringCentroid(q.outer)[1] - ringCentroid(s.outer)[1]) < 1);
        if (s.baseM) expect(below, tag(p)).toBeTruthy();
      }
    }
  });
});

describe("factories", () => {
  it("gives some industrial sheds sawtooth roofs and puts chimneys beside some, inside their lots", () => {
    for (const { p, c } of cities) {
      const ind = c.buildings.filter((b) => b.kind === "industrial");
      const saw = ind.filter((b) => b.roof === "sawtooth");
      if (ind.length >= 20) expect(saw.length, tag(p)).toBeGreaterThanOrEqual(3);
      for (const b of saw) expect(b.outer.length).toBe(4);
      const plant = new Set(c.landmarks.filter((l) => l.kind === "plant").map((l) => l.parcel));
      for (const ch of c.buildings.filter((b) => b.kind === "chimney" && !plant.has(b.parcel))) {
        expect(insideWithMargin(ch.outer, c.parcels[ch.parcel].outer, 1), tag(p)).toBe(true);
        for (const o of c.buildings.filter((q) => q.parcel === ch.parcel && q !== ch)) expect(ch.outer.some((q) => pointInRing(q, o.outer)), tag(p)).toBe(false);
        expect(ch.heightM).toBeGreaterThanOrEqual(25);
        expect(ch.heightM).toBeLessThanOrEqual(45);
      }
    }
  });

  it("builds sawtooth roofs as glazing and slopes above the walls", () => {
    const shed = { outer: [[0, 0], [60, 0], [60, 30], [0, 30]] as [number, number][], kind: "industrial" as const, roof: "sawtooth" as const, floors: 1, heightM: 8, residents: 0, parcel: 0, zone: ZONE.industrial, footprintM2: 1800 };
    const { geometry } = buildExtrusionGeometry([shed]);
    const pos = geometry.getAttribute("position");
    let top = 0;
    for (let i = 0; i < pos.count; i++) top = Math.max(top, pos.getZ(i));
    expect(top).toBeCloseTo(8 + 3.5, 5);
    // 6 teeth of 10 m: each a glazed band, a slope and two end triangles, as 2 + 2 + 1 + 1 triangles.
    expect(pos.count / 3).toBe(4 * 2 + 6 * 6);
  });
});
