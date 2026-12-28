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
import { isConvex, type P2, type Ring } from "../gen/geom";
import { FACADE_OF, SOUTHERN_FACADE, TILE } from "./textures";

/** Roof pitch for houses: 6 in 12, the common US pitch (about 27°). */
export const ROOF_PITCH = 0.5;

const WALL: Record<BuildingKind, number[]> = {
  house: [0xeee6d6, 0xe4dccb, 0xf2efe8, 0xd9d4c8, 0xe8dcc4, 0xc9d3d6],
  apartment: [0xd9cbb4, 0xcfc2ae, 0xe1d6c2, 0xc8b9a6],
  office: [0x8fa3b5, 0x9aa9b8, 0x7f93a6, 0xb4bcc4],
  mixed: [0xb7856a, 0xa9765f, 0xc29a80],
  retail: [0xe0d6c4, 0xd6cdbd, 0xe6e1d8],
  industrial: [0xc4c8cc, 0xb9bec4, 0xcfd2d4, 0xa9b4bd],
  barn: [0x8a5a44, 0x9c6b50, 0xb98a68, 0x7d6656],
  farm: [0xb5523b, 0xd8c9a8, 0xe9e4da],
  station: [0x9c5a43, 0xa8644a],
  terminal: [0xa9bccb, 0xb7c6d2],
  hangar: [0xd5d9dc, 0xc3c9ce],
  // Lime-washed plaster in the ochres, creams and pinks of old towns.
  townhouse: [0xe8d3a9, 0xd9a98c, 0xeee5cf, 0xc9d6cf, 0xdcb9a0, 0xf0e4c8, 0xd8c08f, 0xe6c7b6],
  // Closed blocks of the 19th century: stucco and brick; terraces a shade lighter.
  tenement: [0xe6d6b8, 0xd9bf98, 0xc98f74, 0xe9e1cd, 0xcdb79a, 0xb9785f, 0xdcd3c0, 0xe3c7a4],
  hotel: [0xf4f1ea, 0xefe6d6, 0xe9eef0, 0xf5ead8],
  restaurant: [0xf4f1ea, 0xf0e2c8, 0xe9c58a],
  rowhouse: [0xefe8d8, 0xe6dcc6, 0xc99a80, 0xf2eee4, 0xd8c7ab],
  townhall: [0xc98f6c, 0xb97a5a],
  annex: [0xc9b79a, 0xb59a7c, 0xa8806a, 0xd6c8ae],
  castle: [0xcbbfa6, 0xbdb096, 0xd5cab3],
  civic: [0xe0cfa0, 0xd9c6a8, 0xe6dcc6, 0xc9b28c, 0xd8b79a],
  wall: [0xcdbd98, 0xc4b28c],
  tomb: [0xefe9dc, 0xe2dac8, 0xd8cfbb],
  greenhouse: [0xe6ecec, 0xdfe7e6],
  ruin: [0xd8ccb0, 0xcdbfa0, 0xe0d6be],
  church: [0xcfc6b4, 0xc2b9a6],
  mall: [0xe3d8c6, 0xd8ccb8, 0xe9e1d3],
  garage: [0xc9c6c0, 0xbfbcb5],
  stadium: [0xd6d2ca, 0xcdc8bf],
  arena: [0xc9ced4, 0xd4d0c8],
  theatre: [0xe6dcc8, 0xd9cdb6],
  // Red and buff brick.
  college: [0xb0624a, 0xa55a43, 0xbb7458, 0xc9a27e],
  dorm: [0xc9b49c, 0xb98f74, 0xd2c3ad],
  plant: [0xd2d0cb, 0xc5c4c0, 0xdad6cc],
  // Brick and concrete stacks.
  chimney: [0xa65a44, 0xc7c3bb, 0x9b5240],
  // Schools: tan and red brick.
  school: [0xd2b48c, 0xc9a27e, 0xb87a5c, 0xd9c4a3],
  // Hospital: white and pale stone panels; fire stations: red brick; water towers: painted steel.
  hospital: [0xeef0ee, 0xe6e4dc, 0xdfe5e8],
  fire: [0xa8473a, 0x9c4034, 0xb35a44],
  watertower: [0xdfe8ee, 0xe9eef0, 0xcfdde6],
  // Cemetery chapel: grey and buff stone; golf clubhouse: white and cream siding.
  chapel: [0xb9b3a6, 0xc8bfae, 0xa9a59c],
  clubhouse: [0xf0ece2, 0xe8e0cc, 0xdcd6c8],
};
const PITCHED_ROOF = [0x6b4a3a, 0x5a5f66, 0x7a3b2e, 0x3f4a56, 0x7c6a5a];
/** Clay tile in old towns; slate on the church. */
const TILE_ROOF = [0xa9563c, 0xb4623f, 0x9c4d36, 0xa85a44, 0xb86a48];
const SLATE_ROOF = [0x4f5963];
/** Kinds with the steep roofs of old towns. */
const OLD_ROOF = new Set<BuildingKind>(["townhouse", "church", "townhall", "castle", "civic"]);
const MANSARD = new Set<BuildingKind>(["townhouse", "tenement", "rowhouse"]);
const FLAT_ROOF = [0x9da3a8, 0xa8adb1, 0x8f969c];
const METAL_ROOF = [0x8d959c, 0x7f8a92, 0x9aa1a6];
/** Height of the glazed band of each sawtooth, m. */
export const SAWTOOTH_RISE_M = 3.5;

/** Materials in group order: one per facade type, then the two roof types. */
export const EXTRUSION_MATERIALS: string[] = [...new Set([...Object.values(FACADE_OF), ...Object.values(SOUTHERN_FACADE)]), "roof-shingle", "roof-tile", "roof-gravel", "roof-terrace"];

export interface ExtrusionStats {
  triangles: number;
}

interface Bucket {
  pos: number[];
  col: number[];
  uv: number[];
  seed: number[];
}

/** `bases` puts each building on the ground: its floor at `z`, with the walls carried on down to
 * `low` where the ground falls away under it. */
export function buildExtrusionGeometry(buildings: Building[], bases?: { z: Float32Array; low: Float32Array }): { geometry: THREE.BufferGeometry; stats: ExtrusionStats } {
  const buckets = new Map<string, Bucket>(EXTRUSION_MATERIALS.map((m) => [m, { pos: [], col: [], uv: [], seed: [] }]));
  const c = new THREE.Color();
  // Per-building random number (0..1) for the night window pattern.
  let seed = 0;
  /** Height of the ground floor of the building being drawn. */
  let floor = 0;
  type V = { p: [number, number, number]; uv: [number, number] };
  const tri = (mat: string, a: V, b: V, d: V, color: THREE.Color) => {
    const bk = buckets.get(mat)!;
    for (const v of [a, b, d]) {
      bk.pos.push(v.p[0], v.p[1], v.p[2] + floor);
      bk.col.push(color.r, color.g, color.b);
      bk.uv.push(v.uv[0], v.uv[1]);
      bk.seed.push(seed);
    }
  };
  const quad = (mat: string, a: V, b: V, d: V, e: V, color: THREE.Color) => {
    tri(mat, a, b, d, color);
    tri(mat, a, d, e, color);
  };

  /** A triangle facing `out` (flipped if its winding faces the other way). */
  const faced = (mat: string, a: V, b: V, d: V, out: [number, number, number], color: THREE.Color) => {
    const e1 = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]], e2 = [d.p[0] - a.p[0], d.p[1] - a.p[1], d.p[2] - a.p[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    if (nx * out[0] + ny * out[1] + nz * out[2] >= 0) tri(mat, a, b, d, color);
    else tri(mat, a, d, b, color);
  };
  /** Sawtooth (north-light) roof over a rectangle: teeth about 10 m wide across the long axis,
   * each a vertical band of glazing and a slope of metal roofing down to the next. */
  const sawtooth = (ring: Ring, perim: number[], h: number, i: number, facade: string, wallHex: number) => {
    const side = (k: number) => dist(ring[k], ring[(k + 1) % 4]);
    const s = side(0) >= side(1) ? 0 : 1;
    const idx = [0, 1, 2, 3].map((k) => (s + k) % 4);
    const [A, B, , D] = idx.map((k) => ring[k]);
    const L = dist(A, B), W = dist(A, D);
    const u: P2 = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], w: P2 = [(D[0] - A[0]) / W, (D[1] - A[1]) / W];
    const outAB: [number, number, number] = [-w[0], -w[1], 0], outDC: [number, number, number] = [w[0], w[1], 0];
    const n = Math.max(2, Math.round(L / 10)), step = L / n, rise = SAWTOOTH_RISE_M;
    const [gw, gh] = TILE["facade-office"], [mw, mh] = TILE["roof-shingle"];
    const slope = Math.hypot(step, rise);
    const glass = new THREE.Color().setHex(0x9fb2c2, THREE.SRGBColorSpace);
    const metal = new THREE.Color().setHex(pick(METAL_ROOF, i), THREE.SRGBColorSpace);
    const wall = new THREE.Color().setHex(wallHex, THREE.SRGBColorSpace);
    const [fw, fh] = TILE[facade];
    const pAB = perim[idx[0]], pCD = perim[idx[2]];
    for (let j = 0; j < n; j++) {
      const s0 = j * step, s1 = s0 + step;
      const a0: P2 = [A[0] + u[0] * s0, A[1] + u[1] * s0], a1: P2 = [A[0] + u[0] * s1, A[1] + u[1] * s1];
      const d0: P2 = [D[0] + u[0] * s0, D[1] + u[1] * s0], d1: P2 = [D[0] + u[0] * s1, D[1] + u[1] * s1];
      // Glazing, facing back along the axis.
      const gv = (p: P2, across: number, z: number): V => ({ p: [p[0], p[1], z], uv: [across / gw, (z - h) / gh] });
      const back: [number, number, number] = [-u[0], -u[1], 0];
      faced("facade-office", gv(a0, 0, h), gv(d0, W, h), gv(d0, W, h + rise), back, glass);
      faced("facade-office", gv(a0, 0, h), gv(d0, W, h + rise), gv(a0, 0, h + rise), back, glass);
      // The slope down to the next tooth.
      const mv = (p: P2, across: number, along: number, z: number): V => ({ p: [p[0], p[1], z], uv: [across / mw, along / mh] });
      const up: [number, number, number] = [u[0] * rise, u[1] * rise, step];
      faced("roof-shingle", mv(a0, 0, 0, h + rise), mv(d0, W, 0, h + rise), mv(d1, W, slope, h), up, metal);
      faced("roof-shingle", mv(a0, 0, 0, h + rise), mv(d1, W, slope, h), mv(a1, 0, slope, h), up, metal);
      // Triangular wall ends on the long sides, continuing the facade.
      faced(facade, { p: [a0[0], a0[1], h], uv: [(pAB + s0) / fw, h / fh] }, { p: [a1[0], a1[1], h], uv: [(pAB + s1) / fw, h / fh] }, { p: [a0[0], a0[1], h + rise], uv: [(pAB + s0) / fw, (h + rise) / fh] }, outAB, wall);
      faced(facade, { p: [d0[0], d0[1], h], uv: [(pCD + L - s0) / fw, h / fh] }, { p: [d1[0], d1[1], h], uv: [(pCD + L - s1) / fw, h / fh] }, { p: [d0[0], d0[1], h + rise], uv: [(pCD + L - s0) / fw, (h + rise) / fh] }, outDC, wall);
    }
  };

  /** The parapet of a roof terrace, and the little house over the stairs where there is room for it. */
  const terrace = (ring: Ring, h: number, facade: string, wallHex: number) => {
    const [fw, fh] = TILE[facade], up = 0.85, inner = insetRing(ring, 0.3);
    const wall = new THREE.Color().setHex(wallHex, THREE.SRGBColorSpace);
    // (The band just above each floor line is plain wall in every facade.)
    const v = (p: P2, s: number, z: number): V => ({ p: [p[0], p[1], h + z], uv: [s / fw, (0.02 * z) / fh] });
    ring.forEach((p, k) => {
      const m = (k + 1) % ring.length, q = ring[m], P = inner[k], Q = inner[m], L = dist(p, q);
      quad(facade, v(p, 0, 0), v(q, L, 0), v(q, L, up), v(p, 0, up), wall);
      quad(facade, v(p, 0, up), v(q, L, up), v(Q, L, up), v(P, 0, up), wall);
      quad(facade, v(Q, L, 0), v(P, 0, 0), v(P, 0, up), v(Q, L, up), wall);
    });
    let a = 0;
    for (let k = 1; k < ring.length; k++) if (dist(ring[k], ring[(k + 1) % ring.length]) > dist(ring[a], ring[(a + 1) % ring.length])) a = k;
    const A = ring[a], B = ring[(a + 1) % ring.length], L = dist(A, B), u: P2 = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], n: P2 = [-u[1], u[0]];
    const deep = Math.max(...ring.map((p) => (p[0] - A[0]) * n[0] + (p[1] - A[1]) * n[1]));
    if (L < 7 || deep < 7.5 || !isConvex(ring)) return;
    const s = L * (0.3 + 0.35 * seed) - 1.5, d = Math.min(deep - 4, deep * 0.45), at = (x: number, y: number): P2 => [A[0] + u[0] * (s + x) + n[0] * (d + y), A[1] + u[1] * (s + x) + n[1] * (d + y)];
    const hut: Ring = [at(0, 0), at(3, 0), at(3, 3.4), at(0, 3.4)];
    hut.forEach((p, k) => { const q = hut[(k + 1) % 4]; quad(facade, v(p, 0, 0), v(q, 3, 0), v(q, 3, 2.5), v(p, 0, 2.5), wall); });
    quad(facade, v(hut[0], 0, 2.5), v(hut[1], 3, 2.5), v(hut[2], 3, 2.5), v(hut[3], 0, 2.5), wall);
  };
  /** Half a sphere on a round drum. */
  const dome = (ring: Ring, h: number, hex: number) => {
    const m = centroidOf(ring), R = dist(m, ring[0]), [sw, sh] = TILE["roof-tile"], n = ring.length, steps = 4;
    c.setHex(hex, THREE.SRGBColorSpace);
    const v = (k: number, j: number): V => {
      const t = (j / steps) * (Math.PI / 2), p = ring[k % n], f = Math.cos(t);
      return { p: [m[0] + (p[0] - m[0]) * f, m[1] + (p[1] - m[1]) * f, h + R * Math.sin(t)], uv: [(k * 2 * Math.PI * R) / n / sw, (R * t) / sh] };
    };
    for (let j = 0; j < steps; j++) for (let k = 0; k < n; k++) {
      if (j + 1 === steps) tri("roof-tile", v(k, j), v(k + 1, j), v(k, steps), c);
      else quad("roof-tile", v(k, j), v(k + 1, j), v(k + 1, j + 1), v(k, j + 1), c);
    }
  };

  const body = (b: Building, i: number) => {
    seed = (Math.imul(i + 1, 0x9e3779b1) >>> 0) / 4294967296;
    floor = bases ? bases.z[i] : 0;
    const facade = b.facade ?? ((b.wallHex !== undefined && SOUTHERN_FACADE[b.kind]) || FACADE_OF[b.kind]);
    const [fw, fh] = TILE[facade];
    const wallHex = b.wallHex ?? pick(WALL[b.kind], i);
    const ring = ccw(b.outer);
    const h = b.heightM;
    // Walls: u = distance along the perimeter, v = height, both in tiles.
    const perim: number[] = [0];
    for (let k = 0; k < ring.length; k++) perim.push(perim[k] + dist(ring[k], ring[(k + 1) % ring.length]));
    const wv = (p: P2, s: number, z: number): V => ({ p: [p[0], p[1], z], uv: [s / fw, z / fh] });
    c.setHex(wallHex, THREE.SRGBColorSpace);
    const base = b.baseM || (bases ? Math.min(0, bases.low[i] - bases.z[i] - 0.3) : 0), ts = b.topScale ?? 1;
    // Tapered walls (stacks, cooling towers) lean in towards the centroid; each face is unrolled
    // flat for its UVs, so the texture keeps its scale on the slope.
    const cen = ts === 1 ? ([0, 0] as P2) : centroidOf(ring);
    const topRing = ts === 1 ? ring : ring.map((p): P2 => [cen[0] + (p[0] - cen[0]) * ts, cen[1] + (p[1] - cen[1]) * ts]);
    for (let k = 0; k < ring.length; k++) {
      const p = ring[k], q = ring[(k + 1) % ring.length];
      if (ts === 1) {
        quad(facade, wv(p, perim[k], base), wv(q, perim[k + 1], base), wv(q, perim[k + 1], h), wv(p, perim[k], h), c);
        continue;
      }
      const P = topRing[k], Q = topRing[(k + 1) % ring.length];
      const L = dist(p, q) || 1, ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L;
      const unroll = (T: P2): V => {
        const along = (T[0] - p[0]) * ux + (T[1] - p[1]) * uy, across = -(T[0] - p[0]) * uy + (T[1] - p[1]) * ux;
        return { p: [T[0], T[1], h], uv: [(perim[k] + along) / fw, (base + Math.hypot(across, h - base)) / fh] };
      };
      quad(facade, wv(p, perim[k], base), wv(q, perim[k + 1], base), unroll(Q), unroll(P), c);
    }
    if (b.roof === "sawtooth" && ring.length === 4 && ts === 1) {
      sawtooth(ring, perim, h, i, facade, wallHex);
      return;
    }

    if (b.roof === "dome") {
      dome(ring, h, b.roofHex ?? TILE_ROOF[0]);
      return;
    }
    const pitched = b.roof !== "flat" && b.roof !== "terrace" && ring.length === 4 && ts === 1;
    if (b.roof === "flat" && ts === 1 && MANSARD.has(b.kind) && ring.length > 4) {
      // Corner houses and others of odd outline: a steep tiled roof on every side, flat on top.
      const m = centroidOf(ring), rise = 3.2, [sw, sh] = TILE["roof-tile"];
      const round = isConvex(ring);
      const top = !round ? insetRing(ring, 2.6) : ring.map((p): P2 => { const l = dist(p, m) || 1, k = Math.min(0.5, 3 / l); return [p[0] + (m[0] - p[0]) * k, p[1] + (m[1] - p[1]) * k]; });
      c.setHex(pick(TILE_ROOF, i * 7 + 3), THREE.SRGBColorSpace);
      ring.forEach((p, k) => {
        const q = ring[(k + 1) % ring.length], a = top[k], z = top[(k + 1) % ring.length], L = dist(p, q);
        const v = (r: P2, s: number, up: number): V => ({ p: [r[0], r[1], h + up], uv: [s / sw, up / sh] });
        quad("roof-tile", v(p, 0, 0), v(q, L, 0), v(z, L, rise), v(a, 0, rise), c);
      });
      const tv = (p: P2): V => ({ p: [p[0], p[1], h + rise], uv: [p[0] / sw, p[1] / sh] });
      if (!round) {
        for (const t of THREE.ShapeUtils.triangulateShape(top.map(([x, y]) => new THREE.Vector2(x, y)), [])) {
          const [p, q, r] = t.map((k) => top[k]), up = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) >= 0;
          tri("roof-tile", tv(p), tv(up ? q : r), tv(up ? r : q), c);
        }
        return;
      }
      for (let k = 1; k + 1 < top.length; k++) tri("roof-tile", tv(top[0]), tv(top[k]), tv(top[k + 1]), c);
      return;
    }
    if (!pitched) {
      const deck = b.roof === "terrace" ? "roof-terrace" : "roof-gravel", [rw, rh] = TILE[deck];
      const rv = (p: P2): V => ({ p: [p[0], p[1], h], uv: [p[0] / rw, p[1] / rh] });
      c.setHex(b.roofHex ?? pick(FLAT_ROOF, i), THREE.SRGBColorSpace);
      const contour = topRing.map(([x, y]) => new THREE.Vector2(x, y));
      for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
        const [p, q, r] = t.map((k) => topRing[k]);
        const up = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) >= 0;
        tri(deck, rv(p), rv(up ? q : r), rv(up ? r : q), c);
      }
      if (b.roof === "terrace") terrace(ring, h, facade, wallHex);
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
    const rise = (short / 2) * (b.pitch ?? (OLD_ROOF.has(b.kind) ? 1 : b.kind === "tenement" || b.kind === "rowhouse" ? 0.75 : ROOF_PITCH));
    const roofMat = b.wallHex !== undefined || OLD_ROOF.has(b.kind) || b.kind === "tenement" || b.kind === "rowhouse" ? "roof-tile" : "roof-shingle";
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
    c.setHex(((b.kind === "house" || b.kind === "farm" || b.wallHex !== undefined) && b.roofHex) || pick(b.kind === "church" ? SLATE_ROOF : b.kind === "townhouse" || b.kind === "tenement" || b.kind === "rowhouse" || b.kind === "townhall" || b.kind === "barn" || (b.kind === "annex" && !b.use) || b.kind === "castle" || b.kind === "civic" ? TILE_ROOF : PITCHED_ROOF, i * 7 + 3), THREE.SRGBColorSpace);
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
  };
  buildings.forEach((b, i) => {
    if (!b.wings) return body(b, i);
    // Each block of the house under its own roof, the lesser ones a little lower.
    b.wings.forEach((outer, k) => body({ ...b, outer, heightM: b.heightM - 0.35 * k, wings: undefined }, i));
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
export function buildExtrusion(buildings: Building[], material: (name: string) => THREE.Material, bases?: { z: Float32Array; low: Float32Array }): { mesh: THREE.Mesh; stats: ExtrusionStats } {
  const { geometry, stats } = buildExtrusionGeometry(buildings, bases);
  const mesh = new THREE.Mesh(geometry, EXTRUSION_MATERIALS.map(material));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, stats };
}

/** An anticlockwise ring with every side moved `m` inwards. */
function insetRing(r: Ring, m: number): Ring {
  return r.map((p, i) => {
    const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length], la = dist(a, p) || 1, lb = dist(p, b) || 1;
    const na: P2 = [-(p[1] - a[1]) / la, (p[0] - a[0]) / la], nb: P2 = [-(b[1] - p[1]) / lb, (b[0] - p[0]) / lb];
    const k = m / Math.max(0.35, 1 + na[0] * nb[0] + na[1] * nb[1]);
    return [p[0] + (na[0] + nb[0]) * k, p[1] + (na[1] + nb[1]) * k];
  });
}

function centroidOf(r: Ring): P2 {
  let x = 0, y = 0;
  for (const p of r) { x += p[0]; y += p[1]; }
  return [x / r.length, y / r.length];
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
