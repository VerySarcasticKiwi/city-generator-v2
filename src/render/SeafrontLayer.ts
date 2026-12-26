/** The Mediterranean seafront: rows of beach umbrellas with their beds, and the decks and parasols of the
 * restaurants. Flat shapes on the 2D map; they stand up in 2.5D. */

import * as THREE from "three";
import type { Seafront, Sunbed } from "../gen/med/seafront";
import type { P2, Ring } from "../gen/geom";
import { flat } from "./SquareLayer";

const DECK = 0xc9a878, BED = 0xfbfaf5, POST = 0xf2efe6;
/** One colour to each hirer. */
export const UMBRELLAS = [0x2f7fb8, 0xf5f1e4, 0xe2a63a, 0xc9473c, 0x3f9a8a, 0xe07b4a];
const PARASOLS = [0xf4efe2, 0xe9d9a8, 0xf7f4ec, 0xc8453b];
/** Above the promenade (0.045), under the furniture of the squares. */
const Z = { deck: 0.055, bed: 0.79, shade: 0.8 };

const circle = (x: number, y: number, r: number, n: number): P2[] => Array.from({ length: n }, (_, k) => [x + r * Math.cos((k / n) * 2 * Math.PI), y + r * Math.sin((k / n) * 2 * Math.PI)]);
/** A bed on one side of its umbrella, with its head under it. */
const bed = (s: Sunbed, side: number): Ring => {
  const c = Math.cos(s.angle), n = Math.sin(s.angle);
  return ([[-0.5, 0.35], [1.45, 0.35], [1.45, 1.05], [-0.5, 1.05]] as P2[]).map(([a, b]) => [s.x + c * a - n * b * side, s.y + n * a + c * b * side]);
};
const tint = (ring: Ring) => PARASOLS[Math.abs(Math.floor(ring[0][0] * 0.31) + Math.floor(ring[0][1] * 0.17)) % PARASOLS.length];

export function buildSeafront2d(sea: Seafront): { ground: THREE.Group; flat2d: THREE.Group } {
  const ground = new THREE.Group(), flat2d = new THREE.Group();
  if (sea.terraces.length) {
    ground.add(flat(sea.terraces.map((t) => ({ ring: t.ring, hex: DECK })), Z.deck));
    flat2d.add(flat(sea.terraces.flatMap((t) => t.parasols.map(([x, y]) => ({ ring: circle(x, y, 1.15, 8), hex: tint(t.ring) }))), Z.shade));
  }
  if (sea.sunbeds.length) {
    flat2d.add(flat(sea.sunbeds.flatMap((s) => [1, -1].map((side) => ({ ring: bed(s, side), hex: BED }))), Z.bed));
    flat2d.add(flat(sea.sunbeds.map((s) => ({ ring: circle(s.x, s.y, 1.05, 8), hex: UMBRELLAS[s.hue] })), Z.shade));
  }
  return { ground, flat2d };
}

export function buildSeafront3d(sea: Seafront, at: (x: number, y: number) => number): THREE.Group {
  const group = new THREE.Group(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 0, 1);
  const many = (geo: THREE.BufferGeometry, items: { x: number; y: number; z: number; s: [number, number, number]; a?: number; hex: number }[]) => {
    if (!items.length) return;
    const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial(), items.length);
    items.forEach((it, i) => {
      m.compose(new THREE.Vector3(it.x, it.y, at(it.x, it.y) + it.z), q.setFromAxisAngle(up, it.a ?? 0), new THREE.Vector3(...it.s));
      im.setMatrixAt(i, m);
      im.setColorAt(i, new THREE.Color().setHex(it.hex, THREE.SRGBColorSpace));
    });
    im.castShadow = im.receiveShadow = true;
    group.add(im);
  };
  const cone = new THREE.ConeGeometry(1, 1, 8).rotateX(Math.PI / 2), box = new THREE.BoxGeometry(1, 1, 1);
  const shades = [
    ...sea.sunbeds.map((s) => ({ x: s.x, y: s.y, r: 1.15, hex: UMBRELLAS[s.hue] })),
    ...sea.terraces.flatMap((t) => t.parasols.map(([x, y]) => ({ x, y, r: 1.3, hex: tint(t.ring) }))),
  ];
  many(cone, shades.map((s) => ({ x: s.x, y: s.y, z: 2.4, s: [s.r, s.r, 0.5], hex: s.hex })));
  many(box, shades.map((s) => ({ x: s.x, y: s.y, z: 1.1, s: [0.07, 0.07, 2.2], hex: POST })));
  many(box, sea.sunbeds.flatMap((s) => [1, -1].map((side) => { const r = bed(s, side); return { x: (r[0][0] + r[2][0]) / 2, y: (r[0][1] + r[2][1]) / 2, z: 0.35, s: [1.95, 0.7, 0.12] as [number, number, number], a: s.angle, hex: BED }; })));
  many(box, sea.terraces.flatMap((t) => t.parasols.map(([x, y]) => ({ x: x + 0.7, y, z: 0.7, s: [0.8, 0.8, 0.06] as [number, number, number], hex: 0x9b7a55 }))));
  return group;
}
