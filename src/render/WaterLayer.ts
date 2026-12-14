/** Rivers, lakes and the sea as smooth shapes over the terrain, from the traced water outline
 * (src/gen/waterOutline.ts), with a darker line along the shore. Colours come from a per-cell
 * water texture, so the sea still deepens offshore. */

import * as THREE from "three";
import type { Terrain } from "../gen/terrain";
import type { WaterPolygon } from "../gen/waterOutline";
import { shadeWater } from "./terrainShading";

/** Heights above the terrain plane: under the lots (0.05), 1.5 cm apart for the 2.5D depth buffer. */
const Z_WATER = 0.02;
const Z_SHORE = 0.035;
/** The shore line: a band this wide just inside the water's edge, m. */
export const SHORE_LINE_M = 2;
const SHORE_COLOR = 0x4f80b0;

/** `w` and `h` are the city bounds, where the outline is clipped. */
export function buildWaterLayer(t: Terrain, polys: WaterPolygon[], w: number, h: number): THREE.Group {
  const group = new THREE.Group();
  group.name = "water";
  if (!polys.length) return group;
  const gw = t.cols * t.cellM, gh = t.rows * t.cellM;
  const tex = new THREE.DataTexture(shadeWater(t), t.cols, t.rows, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;

  const pos: number[] = [], uv: number[] = [];
  const shore: number[] = [];
  for (const wp of polys) {
    const [outer, ...holes] = wp.rings;
    const contour = outer.map(([x, y]) => new THREE.Vector2(x, y));
    const hs = holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
    const all = [outer, ...holes].flat();
    for (const tri of THREE.ShapeUtils.triangulateShape(contour, hs)) {
      for (const k of tri) {
        const [x, y] = all[k];
        pos.push(x, y, Z_WATER);
        uv.push(x / gw, y / gh);
      }
    }
    for (const r of wp.rings) shoreBand(r, w, h, shore);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex })));
  if (shore.length) {
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.Float32BufferAttribute(shore, 3));
    group.add(new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: SHORE_COLOR })));
  }
  return group;
}

/** Triangles of a band SHORE_LINE_M wide on the water side of each ring edge. Edges along the map
 * border are skipped: the water carries on beyond the map. Outer rings run counter-clockwise and
 * islands clockwise, so the water is always on the left. */
function shoreBand(r: [number, number][], w: number, h: number, out: number[]): void {
  const n = r.length;
  const e = 0.01;
  const onBorder = (p: [number, number], q: [number, number]) =>
    (p[0] <= e && q[0] <= e) || (p[1] <= e && q[1] <= e) || (p[0] >= w - e && q[0] >= w - e) || (p[1] >= h - e && q[1] >= h - e);
  // Inward offset at each vertex: the mitre of its two edges' normals, limited at sharp corners.
  const off: [number, number][] = r.map((p, k) => {
    const a = r[(k + n - 1) % n], b = r[(k + 1) % n];
    const n1 = leftNormal(a, p), n2 = leftNormal(p, b);
    let mx = n1[0] + n2[0], my = n1[1] + n2[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) return [n1[0] * SHORE_LINE_M, n1[1] * SHORE_LINE_M];
    mx /= ml; my /= ml;
    const s = SHORE_LINE_M / Math.max(0.5, mx * n1[0] + my * n1[1]);
    return [mx * s, my * s];
  });
  for (let k = 0; k < n; k++) {
    const a = r[k], b = r[(k + 1) % n];
    if (onBorder(a, b)) continue;
    const ai: [number, number] = [a[0] + off[k][0], a[1] + off[k][1]];
    const bi: [number, number] = [b[0] + off[(k + 1) % n][0], b[1] + off[(k + 1) % n][1]];
    out.push(a[0], a[1], Z_SHORE, b[0], b[1], Z_SHORE, bi[0], bi[1], Z_SHORE);
    out.push(a[0], a[1], Z_SHORE, bi[0], bi[1], Z_SHORE, ai[0], ai[1], Z_SHORE);
  }
}

function leftNormal(a: [number, number], b: [number, number]): [number, number] {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return [-dy / l, dx / l];
}
