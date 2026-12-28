import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { buildExtrusionGeometry, EXTRUSION_MATERIALS, ROOF_PITCH } from "../src/render/Extrusion";
import { FACADE_OF, TILE } from "../src/render/textures";
import type { Building } from "../src/gen/buildings";

const city = generateCity({ ...DEFAULT_PARAMS, seed: 21, population: 100_000, areaKm2: 25, maxFloors: 40 });

describe("2.5D extrusion", () => {
  it("stays within a triangle budget for the largest city", () => {
    const { stats } = buildExtrusionGeometry(city.buildings);
    expect(stats.triangles).toBeGreaterThan(city.buildings.length * 10);
    // A mid-range laptop GPU draws a few million flat-shaded triangles at 60 fps.
    expect(stats.triangles).toBeLessThan(1_000_000);
  });

  it("raises buildings to true scale: 3 to 4 m a floor", () => {
    const ten = city.buildings.filter((b) => b.floors >= 6 && ["apartment", "office", "mixed", "hotel"].includes(b.kind) && !b.baseM);
    expect(ten.length).toBeGreaterThan(0);
    for (const b of ten) {
      expect(b.heightM).toBeGreaterThanOrEqual(3 * b.floors);
      expect(b.heightM).toBeLessThanOrEqual(4 * b.floors + 1);
    }
  });

  it("puts walls from the ground to the eaves and pitched roofs above them", () => {
    const house: Building = {
      outer: [[0, 0], [12, 0], [12, 9], [0, 9]], kind: "house", roof: "gable", floors: 1, heightM: 3, residents: 2, parcel: 0, zone: 4, footprintM2: 108,
    };
    const { geometry } = buildExtrusionGeometry([house, { ...house, outer: house.outer.map(([x, y]) => [x + 50, y] as [number, number]), roof: "flat", kind: "apartment" }]);
    const pos = geometry.getAttribute("position");
    let zMax = 0, zMin = Infinity;
    for (let i = 0; i < pos.count; i++) {
      zMax = Math.max(zMax, pos.getZ(i));
      zMin = Math.min(zMin, pos.getZ(i));
    }
    expect(zMin).toBe(0);
    expect(zMax).toBeCloseTo(3 + 4.5 * ROOF_PITCH, 6); // ridge over the 9 m span
    // Every face normal points out of the building or up, never into the ground.
    const nrm = geometry.getAttribute("normal");
    for (let i = 0; i < nrm.count; i++) expect(nrm.getZ(i)).toBeGreaterThanOrEqual(-1e-6);
  });

  it("keeps textures to scale on every building: one texel density per material", () => {
    const { geometry } = buildExtrusionGeometry(city.buildings.slice(0, 3000));
    const pos = geometry.getAttribute("position"), uv = geometry.getAttribute("uv");
    for (const g of geometry.groups) {
      const name = EXTRUSION_MATERIALS[g.materialIndex!];
      const [tw, th] = TILE[name];
      // For each triangle, the UV distance per metre along its edges matches the tile size.
      for (let t = g.start; t < g.start + g.count; t += 3) {
        for (const [i, j] of [[t, t + 1], [t + 1, t + 2]]) {
          const dx = pos.getX(j) - pos.getX(i), dy = pos.getY(j) - pos.getY(i), dz = pos.getZ(j) - pos.getZ(i);
          const du = (uv.getX(j) - uv.getX(i)) * tw, dv = (uv.getY(j) - uv.getY(i)) * th;
          const world = Math.hypot(dx, dy, dz);
          // Positions are float32 at city coordinates (~0.5 mm steps at 5 km), so edges under 2 m
          // can be off by more than the tolerance through rounding alone.
          if (world < 2) continue;
          expect(Math.hypot(du, dv) / world, name).toBeCloseTo(1, 3);
        }
      }
    }
  });

  it("gives each zone's building type its own facade", () => {
    // Lot building types each have their own facade; transport structures reuse them.
    // Landmark venues (stadium, arena, theatre) borrow the garage, mall and stone facades,
    // residence halls the apartment one and chimneys the power plant's; fire stations are in the
    // town-house brick, water towers in the plant's painted metal, the cemetery chapel in the
    // church's stone and the golf clubhouse in town-house brick. The European tenements and terraces
    // share the town houses' plaster and the town hall the church's stone; Mediterranean
    // restaurants have the shops' windows, and old walls, ruins, tombs and greenhouses the plant's
    // plain courses.
    const lotKinds = Object.keys(FACADE_OF).filter((k) => !["station", "terminal", "hangar", "stadium", "arena", "theatre", "dorm", "chimney", "fire", "watertower", "chapel", "clubhouse", "tenement", "rowhouse", "townhall", "barn", "annex", "castle", "civic", "restaurant", "wall", "ruin", "tomb", "greenhouse"].includes(k)) as (keyof typeof FACADE_OF)[];
    expect(new Set(lotKinds.map((k) => FACADE_OF[k])).size).toBe(lotKinds.length);
    const { geometry } = buildExtrusionGeometry(city.buildings);
    const used = geometry.groups.filter((g) => g.count > 0).map((g) => EXTRUSION_MATERIALS[g.materialIndex!]);
    for (const b of city.buildings) expect(used).toContain(b.facade ?? FACADE_OF[b.kind]);
  });
});
