import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DEFAULT_PARAMS } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { waterPolygons } from "../src/gen/waterOutline";
import { buildWaterLayer } from "../src/render/WaterLayer";

function triArea(pos: ArrayLike<number>): number {
  let a = 0;
  for (let i = 0; i < pos.length; i += 9) {
    a += Math.abs((pos[i + 3] - pos[i]) * (pos[i + 7] - pos[i + 1]) - (pos[i + 6] - pos[i]) * (pos[i + 4] - pos[i + 1])) / 2;
  }
  return a;
}

describe("water layer", () => {
  it("fills the smooth water outline and edges it with a shore line", () => {
    for (const water of ["river", "lake", "coast"] as const) {
      const t = generateCity({ ...DEFAULT_PARAMS, areaKm2: 9, water, seed: 21 }, { until: "water" }).terrain;
      const W = t.cols * t.cellM, H = t.rows * t.cellM;
      const polys = waterPolygons(t, W, H);
      const g = buildWaterLayer(t, polys, W, H);
      const [fill, shore] = g.children as THREE.Mesh[];
      const want = polys.reduce((s, w) => s + w.rings.reduce((h, r, i) => h + (i ? -1 : 1) * Math.abs(THREE.ShapeUtils.area(r.map(([x, y]) => new THREE.Vector2(x, y)))), 0), 0);
      const got = triArea(fill.geometry.getAttribute("position").array);
      expect(Math.abs(got - want) / want, water).toBeLessThan(0.01);
      expect(shore.geometry.getAttribute("position").count, water).toBeGreaterThan(0);
      // The shore band never runs along the map edge, where the water carries on.
      const sp = shore.geometry.getAttribute("position").array;
      for (let i = 0; i < sp.length; i += 9) {
        const xs = [sp[i], sp[i + 3], sp[i + 6]], ys = [sp[i + 1], sp[i + 4], sp[i + 7]];
        expect(xs.every((x) => x < 0.02) || ys.every((y) => y < 0.02), water).toBe(false);
      }
    }
  });
});
