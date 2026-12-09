/** 2.5D buildings: footprints extruded to their true height, with gable or hip roofs on houses
 * and flat roofs elsewhere. Everything goes into one merged, flat-shaded mesh, so even the
 * largest city is a single draw call. */

import * as THREE from "three";
import type { Building, BuildingKind } from "../gen/buildings";
import type { P2, Ring } from "../gen/geom";

/** Roof pitch for houses: 6 in 12, the common US pitch (about 27°). */
export const ROOF_PITCH = 0.5;

const WALL: Record<BuildingKind, number[]> = {
  house: [0xeee6d6, 0xe4dccb, 0xf2efe8, 0xd9d4c8, 0xe8dcc4],
  apartment: [0xd9cbb4, 0xcfc2ae, 0xe1d6c2],
  office: [0x8fa3b5, 0x9aa9b8, 0x7f93a6, 0xb4bcc4],
  mixed: [0xc39a7f, 0xb98c74, 0xd2b49b],
  retail: [0xe0d6c4, 0xd6cdbd],
  industrial: [0xc4c8cc, 0xb9bec4, 0xcfd2d4],
  farm: [0xd8c9a8, 0xc9b28c],
};
const PITCHED_ROOF = [0x6b4a3a, 0x5a5f66, 0x7a3b2e, 0x3f4a56, 0x7c6a5a];
const FLAT_ROOF = [0x9da3a8, 0xa8adb1, 0x8f969c];

export interface ExtrusionStats {
  triangles: number;
}

export function buildExtrusion(buildings: Building[]): { mesh: THREE.Mesh; stats: ExtrusionStats } {
  const pos: number[] = [], col: number[] = [];
  const c = new THREE.Color();
  const tri = (a: number[], b: number[], d: number[], color: THREE.Color) => {
    pos.push(...a, ...b, ...d);
    for (let k = 0; k < 3; k++) col.push(color.r, color.g, color.b);
  };
  const quad = (a: number[], b: number[], d: number[], e: number[], color: THREE.Color) => {
    tri(a, b, d, color);
    tri(a, d, e, color);
  };

  buildings.forEach((b, i) => {
    const wall = pick(WALL[b.kind], i);
    const ring = ccw(b.outer);
    const h = b.heightM;
    c.setHex(wall, THREE.SRGBColorSpace);
    for (let k = 0; k < ring.length; k++) {
      const p = ring[k], q = ring[(k + 1) % ring.length];
      quad([p[0], p[1], 0], [q[0], q[1], 0], [q[0], q[1], h], [p[0], p[1], h], c);
    }
    const pitched = b.roof !== "flat" && ring.length === 4;
    if (!pitched) {
      c.setHex(pick(FLAT_ROOF, i), THREE.SRGBColorSpace);
      const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
      for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
        const [p, q, r] = t.map((k) => ring[k]);
        const up = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) >= 0;
        tri([...p, h], [...(up ? q : r), h], [...(up ? r : q), h], c);
      }
      return;
    }
    // Rectangle: corners 0..3; the ridge runs along the longer pair of sides.
    const side = (k: number) => Math.hypot(ring[(k + 1) % 4][0] - ring[k][0], ring[(k + 1) % 4][1] - ring[k][1]);
    const s = side(0) >= side(1) ? 0 : 1; // ring[s]→ring[s+1] is a long side
    const [A, B, C, D] = [0, 1, 2, 3].map((k) => ring[(s + k) % 4]);
    const short = side((s + 1) % 4);
    const rise = (short / 2) * ROOF_PITCH;
    const mid = (p: P2, q: P2): P2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    let r0 = mid(D, A), r1 = mid(B, C); // ridge ends over the short sides
    if (b.roof === "hip") {
      const len = Math.hypot(r1[0] - r0[0], r1[1] - r0[1]);
      const inset = Math.min(short / 2, len * 0.45) / len;
      const u: P2 = [r1[0] - r0[0], r1[1] - r0[1]];
      r0 = [r0[0] + u[0] * inset, r0[1] + u[1] * inset];
      r1 = [r1[0] - u[0] * inset, r1[1] - u[1] * inset];
    }
    const top = h + rise;
    c.setHex(pick(PITCHED_ROOF, i * 7 + 3), THREE.SRGBColorSpace);
    quad([...A, h], [...B, h], [...r1, top], [...r0, top], c);
    quad([...C, h], [...D, h], [...r0, top], [...r1, top], c);
    if (b.roof === "hip") {
      tri([...B, h], [...C, h], [...r1, top], c);
      tri([...D, h], [...A, h], [...r0, top], c);
    } else {
      c.setHex(wall, THREE.SRGBColorSpace); // gable ends are wall
      tri([...B, h], [...C, h], [...r1, top], c);
      tri([...D, h], [...A, h], [...r0, top], c);
    }
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals(); // non-indexed: each triangle gets its own face normal
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, stats: { triangles: pos.length / 9 } };
}

function ccw(r: Ring): Ring {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[i][1] - r[j][1]);
  return a >= 0 ? r : [...r].reverse();
}

function pick(list: number[], i: number): number {
  const h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return list[h % list.length];
}
