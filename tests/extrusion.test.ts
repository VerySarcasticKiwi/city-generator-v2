import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { buildExtrusion, ROOF_PITCH } from "../src/render/Extrusion";
import type { Building } from "../src/gen/buildings";

const city = generateCity({ ...DEFAULT_PARAMS, seed: 21, population: 100_000, areaKm2: 25, maxFloors: 40 });

describe("2.5D extrusion", () => {
  it("stays within a triangle budget for the largest city", () => {
    const { stats } = buildExtrusion(city.buildings);
    expect(stats.triangles).toBeGreaterThan(city.buildings.length * 10);
    // A mid-range laptop GPU draws a few million flat-shaded triangles at 60 fps.
    expect(stats.triangles).toBeLessThan(1_000_000);
  });

  it("raises buildings to true scale: 10 floors stand 30 to 40 m", () => {
    const ten = city.buildings.filter((b) => b.floors === 10 && b.kind !== "industrial" && b.kind !== "retail");
    expect(ten.length).toBeGreaterThan(0);
    for (const b of ten) {
      expect(b.heightM).toBeGreaterThanOrEqual(30);
      expect(b.heightM).toBeLessThanOrEqual(40);
    }
  });

  it("puts walls from the ground to the eaves and pitched roofs above them", () => {
    const house: Building = {
      outer: [[0, 0], [12, 0], [12, 9], [0, 9]], kind: "house", roof: "gable", floors: 1, heightM: 3, residents: 2, parcel: 0, zone: 4, footprintM2: 108,
    };
    const { mesh } = buildExtrusion([house, { ...house, outer: house.outer.map(([x, y]) => [x + 50, y] as [number, number]), roof: "flat", kind: "apartment" }]);
    const pos = mesh.geometry.getAttribute("position");
    let zMax = 0, zMin = Infinity;
    for (let i = 0; i < pos.count; i++) {
      zMax = Math.max(zMax, pos.getZ(i));
      zMin = Math.min(zMin, pos.getZ(i));
    }
    expect(zMin).toBe(0);
    expect(zMax).toBeCloseTo(3 + 4.5 * ROOF_PITCH, 6); // ridge over the 9 m span
    // Every face normal points out of the building or up, never into the ground.
    const nrm = mesh.geometry.getAttribute("normal");
    for (let i = 0; i < nrm.count; i++) expect(nrm.getZ(i)).toBeGreaterThanOrEqual(-1e-6);
  });
});
