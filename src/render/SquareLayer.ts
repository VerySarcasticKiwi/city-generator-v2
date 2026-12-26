/** European squares: stone paving over the whole square and the streets that cross it, a fountain,
 * market stalls under striped awnings and cafe tables under parasols. Flat shapes on the 2D map;
 * they stand up in 2.5D. Tram stop platforms are drawn here too. */

import * as THREE from "three";
import type { Square } from "../gen/euro/squares";
import type { P2 } from "../gen/geom";
import type { BusStop } from "../gen/special/buses";

const C = {
  paving: 0xd6c9b3, joint: 0xc4b59b, stone: 0xb7ac9b, water: 0x7fb4d6, platform: 0xcfcac0, edge: 0xf2efe6, roof: 0x3f4a52, post: 0x6b7178,
  parasols: [0xf4efe2, 0xc8453b, 0xe9d9a8, 0x3f7a5a], awnings: [0xc8453b, 0x2f6f9f, 0xe0a63a, 0x4b8a57],
};
/** Furniture shows from this close in (metres per pixel). */
export const SQUARES_MAX_MPP = 1.6;
const Z = { paving: 0.452, detail: 0.456, item: 0.8 };
const PLATFORM_L = 30, PLATFORM_W = 2.6;
const circle = (x: number, y: number, r: number, n = 16): P2[] => Array.from({ length: n }, (_, k) => [x + r * Math.cos((k / n) * 2 * Math.PI), y + r * Math.sin((k / n) * 2 * Math.PI)]);

const color = (hex: number) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);

/** Convex polygons of one height and colour, as one mesh. */
export function flat(items: { ring: P2[]; hex: number }[], z: number, map?: THREE.Texture, tile = 1): THREE.Mesh {
  const pos: number[] = [], col: number[] = [], uv: number[] = [];
  for (const { ring, hex } of items) {
    const c = color(hex);
    let a = 0;
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; });
    const r = a < 0 ? [...ring].reverse() : ring;
    for (let k = 1; k + 1 < r.length; k++) for (const p of [r[0], r[k], r[k + 1]]) { pos.push(p[0], p[1], z); col.push(c.r, c.g, c.b); uv.push(p[0] / tile, p[1] / tile); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  if (map) g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, map: map ?? null }));
}

const hue = (list: number[], p: P2) => list[Math.abs(Math.floor(p[0] * 0.05) + Math.floor(p[1] * 0.05)) % list.length];

/** `ground`: paving and tram platforms, for both views. `flat2d`: the furniture seen from above. */
export function buildSquareLayer(squares: Square[], tramStops: BusStop[], setts: THREE.Texture, tile: number): { ground: THREE.Group; flat2d: THREE.Group } {
  const ground = new THREE.Group(), flat2d = new THREE.Group();
  if (squares.length) {
    // The market square lies inside the lanes round it, the others over the streets that meet there.
    ground.add(flat(squares.map((s) => ({ ring: s.ring, hex: C.paving })), Z.paving, setts, tile));
    ground.add(flat(squares.flatMap((s) => (s.fountain ? [{ ring: circle(s.fountain.x, s.fountain.y, s.fountain.r * 1.9, 24), hex: C.joint }] : [])), Z.detail));
    flat2d.add(flat([
      ...squares.flatMap((s) => (s.fountain ? [{ ring: circle(s.fountain.x, s.fountain.y, s.fountain.r, 20), hex: C.stone }] : [])),
      ...squares.flatMap((s) => s.stalls.map((ring) => ({ ring, hex: hue(C.awnings, ring[0]) }))),
      ...squares.flatMap((s) => s.parasols.map((p) => ({ ring: circle(p[0], p[1], 1.5, 8), hex: hue(C.parasols, p) }))),
    ], Z.item));
    flat2d.add(flat(squares.flatMap((s) => (s.fountain ? [{ ring: circle(s.fountain.x, s.fountain.y, s.fountain.r * 0.82, 20), hex: C.water }] : [])), Z.item + 0.01));
  }
  if (tramStops.length) {
    const box = (s: BusStop, side: number, off: number, l: number, w: number): P2[] => {
      const u: P2 = [Math.cos(s.angle), Math.sin(s.angle)], n: P2 = [-u[1] * side, u[0] * side];
      const p = (a: number, b: number): P2 => [s.x + u[0] * a + n[0] * b, s.y + u[1] * a + n[1] * b];
      return [p(-l / 2, off), p(l / 2, off), p(l / 2, off + w), p(-l / 2, off + w)];
    };
    const sides = tramStops.flatMap((s) => [1, -1].map((k) => ({ s, k })));
    ground.add(flat(sides.map(({ s, k }) => ({ ring: box(s, k, s.offsetM, PLATFORM_L, PLATFORM_W), hex: C.platform })), Z.detail));
    ground.add(flat(sides.map(({ s, k }) => ({ ring: box(s, k, s.offsetM, PLATFORM_L, 0.3), hex: C.edge })), Z.detail + 0.003));
    flat2d.add(flat(sides.map(({ s, k }) => ({ ring: box(s, k, s.offsetM + 0.9, 8, 1.3), hex: C.roof })), Z.item));
  }
  return { ground, flat2d };
}

/** The same furniture standing up. */
export function buildSquares3d(squares: Square[], tramStops: BusStop[], at: (x: number, y: number) => number): THREE.Group {
  const group = new THREE.Group();
  const lam = () => new THREE.MeshLambertMaterial();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 0, 1);
  const many = (geo: THREE.BufferGeometry, items: { x: number; y: number; z: number; sx: number; sy: number; sz: number; a?: number; hex: number }[]) => {
    if (!items.length) return;
    const im = new THREE.InstancedMesh(geo, lam(), items.length);
    items.forEach((it, i) => {
      q.setFromAxisAngle(up, it.a ?? 0);
      m.compose(new THREE.Vector3(it.x, it.y, at(it.x, it.y) + it.z), q, new THREE.Vector3(it.sx, it.sy, it.sz));
      im.setMatrixAt(i, m);
      im.setColorAt(i, color(it.hex));
    });
    im.castShadow = im.receiveShadow = true;
    group.add(im);
  };
  const cone = new THREE.ConeGeometry(1, 1, 8).rotateX(Math.PI / 2), tube = new THREE.CylinderGeometry(1, 1, 1, 20).rotateX(Math.PI / 2), box = new THREE.BoxGeometry(1, 1, 1);
  const shades = squares.flatMap((s) => s.parasols);
  many(cone, shades.map(([x, y]) => ({ x, y, z: 2.55, sx: 1.6, sy: 1.6, sz: 0.7, hex: hue(C.parasols, [x, y]) })));
  many(box, shades.map(([x, y]) => ({ x, y, z: 1.1, sx: 0.09, sy: 0.09, sz: 2.2, hex: C.post })));
  many(tube, shades.map(([x, y]) => ({ x: x + 0.55, y, z: 0.7, sx: 0.45, sy: 0.45, sz: 0.06, hex: 0x8a6b4a })));
  const stalls = squares.flatMap((s) => s.stalls).map((r) => ({ x: (r[0][0] + r[2][0]) / 2, y: (r[0][1] + r[2][1]) / 2, a: Math.atan2(r[1][1] - r[0][1], r[1][0] - r[0][0]), hex: hue(C.awnings, r[0]) }));
  many(box, stalls.map((s) => ({ ...s, z: 0.5, sx: 3.6, sy: 1.6, sz: 1, hex: 0x9b7a55 })));
  many(box, stalls.map((s) => ({ ...s, z: 2.4, sx: 4, sy: 2.8, sz: 0.16 })));
  many(box, stalls.flatMap((s) => [[-1.8, -1.2], [1.8, -1.2], [1.8, 1.2], [-1.8, 1.2]].map(([a, b]) => ({ x: s.x + a * Math.cos(s.a) - b * Math.sin(s.a), y: s.y + a * Math.sin(s.a) + b * Math.cos(s.a), z: 1.2, sx: 0.09, sy: 0.09, sz: 2.4, hex: C.post }))));
  const fountains = squares.flatMap((s) => (s.fountain ? [s.fountain] : []));
  many(tube, fountains.map((f) => ({ x: f.x, y: f.y, z: 0.35, sx: f.r, sy: f.r, sz: 0.7, hex: C.stone })));
  many(tube, fountains.map((f) => ({ x: f.x, y: f.y, z: 0.38, sx: f.r * 0.84, sy: f.r * 0.84, sz: 0.7, hex: C.water })));
  many(tube, fountains.map((f) => ({ x: f.x, y: f.y, z: 1.4, sx: f.r * 0.14, sy: f.r * 0.14, sz: 2.2, hex: C.stone })));
  many(tube, fountains.map((f) => ({ x: f.x, y: f.y, z: 2.4, sx: f.r * 0.4, sy: f.r * 0.4, sz: 0.25, hex: C.stone })));
  // Shelters on the tram platforms.
  const halts = tramStops.flatMap((s) => [1, -1].map((k) => { const o = s.offsetM + 1.7; return { x: s.x - Math.sin(s.angle) * k * o, y: s.y + Math.cos(s.angle) * k * o, a: s.angle, hex: C.roof }; }));
  many(box, halts.map((h) => ({ ...h, z: 2.5, sx: 8, sy: 1.5, sz: 0.15 })));
  many(box, halts.flatMap((h) => [-3.6, 0, 3.6].map((d) => ({ x: h.x + d * Math.cos(h.a), y: h.y + d * Math.sin(h.a), z: 1.25, sx: 0.12, sy: 0.12, sz: 2.5, hex: C.post }))));
  return group;
}
