/** Draws building footprints from above, shaded by height: low houses in warm light grey,
 * towers in dark slate, with outlines once zoomed in. */

import * as THREE from "three";
import type { Building } from "../gen/buildings";

const LOW = new THREE.Color().setHex(0xd8cfc0, THREE.SRGBColorSpace);
const HIGH = new THREE.Color().setHex(0x4d5566, THREE.SRGBColorSpace);
const OUTLINE = 0x8c8475;
/** Heights mapped across the ramp, m (log scale). */
const H0 = 4, H1 = 150;

export function heightColor(h: number, out = new THREE.Color()): THREE.Color {
  const t = Math.max(0, Math.min(1, Math.log(h / H0) / Math.log(H1 / H0)));
  return out.copy(LOW).lerp(HIGH, t);
}

export function buildBuildingLayer(buildings: Building[]): { group: THREE.Group; outlines: THREE.LineSegments } {
  const pos: number[] = [], col: number[] = [], line: number[] = [];
  const c = new THREE.Color(), roof = new THREE.Color();
  for (const b of buildings) {
    heightColor(b.heightM, c);
    // Mediterranean roofs show their own colour: tiles, clay paving and whitewash.
    if (b.wallHex !== undefined && b.roofHex !== undefined) c.lerp(roof.setHex(b.roofHex, THREE.SRGBColorSpace), 0.55);
    const contour = b.outer.map(([x, y]) => new THREE.Vector2(x, y));
    for (const tri of THREE.ShapeUtils.triangulateShape(contour, [])) {
      for (const k of tri) {
        pos.push(contour[k].x, contour[k].y, 0.25);
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < b.outer.length; i++) {
      const p = b.outer[i], q = b.outer[(i + 1) % b.outer.length];
      line.push(p[0], p[1], 0.26, q[0], q[1], 0.26);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true }));
  const lgeo = new THREE.BufferGeometry();
  lgeo.setAttribute("position", new THREE.Float32BufferAttribute(line, 3));
  const outlines = new THREE.LineSegments(lgeo, new THREE.LineBasicMaterial({ color: OUTLINE }));
  const group = new THREE.Group();
  group.add(fill, outlines);
  return { group, outlines };
}
