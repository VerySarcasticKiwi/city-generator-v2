/** 2.5D buildings: footprints extruded to their true height, with gable or hip roofs on houses
 * and flat roofs elsewhere. Each facade type and roof type is one group of a single merged,
 * flat-shaded mesh (a handful of draw calls for the whole city).
 *
 * UVs are in metres divided by each texture's real tile size: walls use distance along the
 * footprint perimeter and height above ground, pitched roofs distance along the eaves and up the
 * slope, flat roofs plan position. So textures are never stretched and storeys line up with the
 * window rows on every building. */

import * as THREE from "three";
import type { Building, BuildingKind } from "../gen/buildings";
import type { P2, Ring } from "../gen/geom";
import { FACADE_OF, TILE } from "./textures";

/** Roof pitch for houses: 6 in 12, the common US pitch (about 27°). */
export const ROOF_PITCH = 0.5;

const WALL: Record<BuildingKind, number[]> = {
  house: [0xeee6d6, 0xe4dccb, 0xf2efe8, 0xd9d4c8, 0xe8dcc4, 0xc9d3d6],
  apartment: [0xd9cbb4, 0xcfc2ae, 0xe1d6c2, 0xc8b9a6],
  office: [0x8fa3b5, 0x9aa9b8, 0x7f93a6, 0xb4bcc4],
  mixed: [0xb7856a, 0xa9765f, 0xc29a80],
  retail: [0xe0d6c4, 0xd6cdbd, 0xe6e1d8],
  industrial: [0xc4c8cc, 0xb9bec4, 0xcfd2d4, 0xa9b4bd],
  farm: [0xb5523b, 0xd8c9a8, 0xe9e4da],
  station: [0x9c5a43, 0xa8644a],
  terminal: [0xa9bccb, 0xb7c6d2],
  hangar: [0xd5d9dc, 0xc3c9ce],
  // Lime-washed plaster in the ochres, creams and pinks of old towns.
  townhouse: [0xe8d3a9, 0xd9a98c, 0xeee5cf, 0xc9d6cf, 0xdcb9a0, 0xf0e4c8, 0xd8c08f, 0xe6c7b6],
  church: [0xcfc6b4, 0xc2b9a6],
  mall: [0xe3d8c6, 0xd8ccb8, 0xe9e1d3],
  garage: [0xc9c6c0, 0xbfbcb5],
  stadium: [0xd6d2ca, 0xcdc8bf],
  arena: [0xc9ced4, 0xd4d0c8],
  theatre: [0xe6dcc8, 0xd9cdb6],
  // Red and buff brick.
  college: [0xb0624a, 0xa55a43, 0xbb7458, 0xc9a27e],
  dorm: [0xc9b49c, 0xb98f74, 0xd2c3ad],
};
const PITCHED_ROOF = [0x6b4a3a, 0x5a5f66, 0x7a3b2e, 0x3f4a56, 0x7c6a5a];
/** Clay tile in old towns; slate on the church. */
const TILE_ROOF = [0xa9563c, 0xb4623f, 0x9c4d36, 0xa85a44, 0xb86a48];
const SLATE_ROOF = [0x4f5963];
const FLAT_ROOF = [0x9da3a8, 0xa8adb1, 0x8f969c];

/** Materials in group order: one per facade type, then the two roof types. */
export const EXTRUSION_MATERIALS: string[] = [...new Set(Object.values(FACADE_OF)), "roof-shingle", "roof-tile", "roof-gravel"];

export interface ExtrusionStats {
  triangles: number;
}

interface Bucket {
  pos: number[];
  col: number[];
  uv: number[];
  seed: number[];
}

export function buildExtrusionGeometry(buildings: Building[]): { geometry: THREE.BufferGeometry; stats: ExtrusionStats } {
  const buckets = new Map<string, Bucket>(EXTRUSION_MATERIALS.map((m) => [m, { pos: [], col: [], uv: [], seed: [] }]));
  const c = new THREE.Color();
  // Per-building random number (0..1) for the night window pattern.
  let seed = 0;
  type V = { p: [number, number, number]; uv: [number, number] };
  const tri = (mat: string, a: V, b: V, d: V, color: THREE.Color) => {
    const bk = buckets.get(mat)!;
    for (const v of [a, b, d]) {
      bk.pos.push(v.p[0], v.p[1], v.p[2]);
      bk.col.push(color.r, color.g, color.b);
      bk.uv.push(v.uv[0], v.uv[1]);
      bk.seed.push(seed);
    }
  };
  const quad = (mat: string, a: V, b: V, d: V, e: V, color: THREE.Color) => {
    tri(mat, a, b, d, color);
    tri(mat, a, d, e, color);
  };

  buildings.forEach((b, i) => {
    seed = (Math.imul(i + 1, 0x9e3779b1) >>> 0) / 4294967296;
    const facade = FACADE_OF[b.kind];
    const [fw, fh] = TILE[facade];
    const wallHex = pick(WALL[b.kind], i);
    const ring = ccw(b.outer);
    const h = b.heightM;
    // Walls: u = distance along the perimeter, v = height, both in tiles.
    const perim: number[] = [0];
    for (let k = 0; k < ring.length; k++) perim.push(perim[k] + dist(ring[k], ring[(k + 1) % ring.length]));
    const wv = (p: P2, s: number, z: number): V => ({ p: [p[0], p[1], z], uv: [s / fw, z / fh] });
    c.setHex(wallHex, THREE.SRGBColorSpace);
    for (let k = 0; k < ring.length; k++) {
      const p = ring[k], q = ring[(k + 1) % ring.length];
      quad(facade, wv(p, perim[k], 0), wv(q, perim[k + 1], 0), wv(q, perim[k + 1], h), wv(p, perim[k], h), c);
    }

    const pitched = b.roof !== "flat" && ring.length === 4;
    if (!pitched) {
      const [rw, rh] = TILE["roof-gravel"];
      const rv = (p: P2): V => ({ p: [p[0], p[1], h], uv: [p[0] / rw, p[1] / rh] });
      c.setHex(pick(FLAT_ROOF, i), THREE.SRGBColorSpace);
      const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
      for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
        const [p, q, r] = t.map((k) => ring[k]);
        const up = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) >= 0;
        tri("roof-gravel", rv(p), rv(up ? q : r), rv(up ? r : q), c);
      }
      return;
    }
    // Rectangle: the ridge runs along the longer pair of sides.
    const side = (k: number) => dist(ring[k], ring[(k + 1) % 4]);
    const s = side(0) >= side(1) ? 0 : 1;
    const idx = [0, 1, 2, 3].map((k) => (s + k) % 4);
    const [A, B, C, D] = idx.map((k) => ring[k]);
    const short = side((s + 1) % 4);
    // Old-town roofs are steep (45°, the pitch of clay-tile roofs in northern Europe); a church
    // tower carries a spire.
    const rise = (short / 2) * (b.pitch ?? (b.kind === "townhouse" || b.kind === "church" ? 1 : ROOF_PITCH));
    const roofMat = b.kind === "townhouse" || b.kind === "church" ? "roof-tile" : "roof-shingle";
    const mid = (p: P2, q: P2): P2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    let r0 = mid(D, A), r1 = mid(B, C);
    if (b.roof === "hip") {
      const L = dist(r0, r1);
      const inset = Math.min(short / 2, L * 0.45) / L;
      const u: P2 = [r1[0] - r0[0], r1[1] - r0[1]];
      r0 = [r0[0] + u[0] * inset, r0[1] + u[1] * inset];
      r1 = [r1[0] - u[0] * inset, r1[1] - u[1] * inset];
    }
    const top = h + rise;
    const [sw, sh] = TILE[roofMat];
    // Roof face UVs: u along its eave, v up the slope from the eave (true distance in the plane
    // of the face, so steeper hip ends are not stretched).
    const face = (e0: P2, e1: P2) => {
      const L = dist(e0, e1);
      const ux = (e1[0] - e0[0]) / L, uy = (e1[1] - e0[1]) / L;
      return (p: P2, z: number): V => ({
        p: [p[0], p[1], z],
        uv: [((p[0] - e0[0]) * ux + (p[1] - e0[1]) * uy) / sw, Math.hypot(-(p[0] - e0[0]) * uy + (p[1] - e0[1]) * ux, z - h) / sh],
      });
    };
    c.setHex(pick(b.kind === "church" ? SLATE_ROOF : b.kind === "townhouse" ? TILE_ROOF : PITCHED_ROOF, i * 7 + 3), THREE.SRGBColorSpace);
    const fAB = face(A, B), fCD = face(C, D);
    quad(roofMat, fAB(A, h), fAB(B, h), fAB(r1, top), fAB(r0, top), c);
    quad(roofMat, fCD(C, h), fCD(D, h), fCD(r0, top), fCD(r1, top), c);
    if (b.roof === "hip") {
      const fBC = face(B, C), fDA = face(D, A);
      tri(roofMat, fBC(B, h), fBC(C, h), fBC(r1, top), c);
      tri(roofMat, fDA(D, h), fDA(A, h), fDA(r0, top), c);
    } else {
      // Gable ends are wall, continuing the perimeter UVs.
      c.setHex(wallHex, THREE.SRGBColorSpace);
      const sB = perim[idx[1]], sD = perim[idx[3]];
      tri(facade, wv(B, sB, h), wv(C, sB + short, h), wv(r1, sB + short / 2, top), c);
      tri(facade, wv(D, sD, h), wv(A, sD + short, h), wv(r0, sD + short / 2, top), c);
    }
  });

  let n = 0;
  for (const bk of buckets.values()) n += bk.pos.length;
  const pos = new Float32Array(n), col = new Float32Array(n), uv = new Float32Array((n / 3) * 2), bseed = new Float32Array(n / 3);
  const geometry = new THREE.BufferGeometry();
  let at = 0;
  EXTRUSION_MATERIALS.forEach((m, k) => {
    const bk = buckets.get(m)!;
    geometry.addGroup(at / 3, bk.pos.length / 3, k);
    pos.set(bk.pos, at);
    col.set(bk.col, at);
    uv.set(bk.uv, (at / 3) * 2);
    bseed.set(bk.seed, at / 3);
    at += bk.pos.length;
  });
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("bseed", new THREE.BufferAttribute(bseed, 1));
  geometry.computeVertexNormals(); // non-indexed: each triangle gets its own face normal
  return { geometry, stats: { triangles: n / 9 } };
}

/** The textured mesh. `material` makes the material for a texture name (see EXTRUSION_MATERIALS). */
export function buildExtrusion(buildings: Building[], material: (name: string) => THREE.Material): { mesh: THREE.Mesh; stats: ExtrusionStats } {
  const { geometry, stats } = buildExtrusionGeometry(buildings);
  const mesh = new THREE.Mesh(geometry, EXTRUSION_MATERIALS.map(material));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, stats };
}

function dist(a: P2, b: P2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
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
