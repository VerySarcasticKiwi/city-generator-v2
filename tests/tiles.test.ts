import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { splitGeometry } from "../src/render/tiles";

describe("spatial tiles", () => {
  it("puts every triangle in exactly one tile and keeps attributes and material groups", () => {
    const pos: number[] = [], col: number[] = [];
    // 40 triangles across a 3 × 2 km area, in two material groups.
    for (let k = 0; k < 40; k++) {
      const x = (k % 10) * 300 + 10, y = Math.floor(k / 10) * 500 + 10;
      pos.push(x, y, 0, x + 5, y, 0, x, y + 5, 0);
      col.push(k / 40, 0, 0, k / 40, 0, 0, k / 40, 0, 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.addGroup(0, 60, 0);
    g.addGroup(60, 60, 1);
    const parts = splitGeometry(g, 1000);
    expect(parts.length).toBe(6);
    const total = parts.reduce((s, p) => s + p.getAttribute("position").count, 0);
    expect(total).toBe(120);
    for (const p of parts) {
      expect(p.getAttribute("color").count).toBe(p.getAttribute("position").count);
      expect(p.groups.reduce((s, gr) => s + gr.count, 0)).toBe(p.getAttribute("position").count);
      const xs = Array.from({ length: p.getAttribute("position").count }, (_, i) => p.getAttribute("position").getX(i));
      expect(Math.floor(Math.min(...xs) / 1000)).toBe(Math.floor(Math.max(...xs) / 1000));
    }
    const mats = new Set(parts.flatMap((p) => p.groups.map((gr) => gr.materialIndex)));
    expect([...mats].sort()).toEqual([0, 1]);
  });
});
