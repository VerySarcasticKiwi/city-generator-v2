/** Bus stops on the map: a pair of kerbside stops (one each way) at each stop, each a blue sign on
 * a pole, and at busier stops a shelter: a glass box 3.6 × 1.5 m under a dark roof, standing on
 * the sidewalk behind the kerb. Flat shapes in 2D; the shelters and poles stand up in 2.5D. */

import * as THREE from "three";
import type { BusStop } from "../gen/special/buses";

/** Stops show from this close in (metres per pixel). */
export const BUS_STOPS_MAX_MPP = 1.2;

const C = { sign: 0x1f5fbf, roof: 0x48525c, glass: 0x9fb8c8, pole: 0x6b7178, pad: 0xc9c4b8 };

export function buildBusLayer(stops: BusStop[]): { group: THREE.Group; flat2d: THREE.Group; solid3d: THREE.Group } {
  const group = new THREE.Group(), flat2d = new THREE.Group(), solid3d = new THREE.Group();
  group.name = "bus-stops";
  group.add(flat2d, solid3d);
  if (!stops.length) return { group, flat2d, solid3d };
  const pads: number[] = [], roofs: number[] = [], signs: number[] = [];
  const sheltersAt: { x: number; y: number; a: number }[] = [];
  const polesAt: { x: number; y: number }[] = [];
  for (const s of stops) {
    const ux = Math.cos(s.angle), uy = Math.sin(s.angle);
    for (const side of [1, -1]) {
      // Right-hand traffic: each direction's stop is on its right, so the two face opposite ways.
      const nx = uy * side, ny = -ux * side;
      const kx = s.x + nx * s.offsetM, ky = s.y + ny * s.offsetM;
      // Boarding pad along the kerb, and the sign at its front end.
      quad(kx + nx * 0.9, ky + ny * 0.9, ux, uy, 6, 1.6, 0.735, pads);
      const sx = kx + nx * 0.5 + ux * side * 3.2, sy = ky + ny * 0.5 + uy * side * 3.2;
      quad(sx, sy, ux, uy, 0.55, 0.55, 0.79, signs);
      polesAt.push({ x: sx, y: sy });
      if (s.shelter) {
        const cx = kx + nx * 2.4, cy = ky + ny * 2.4;
        quad(cx, cy, ux, uy, 3.6, 1.5, 0.78, roofs);
        sheltersAt.push({ x: cx, y: cy, a: s.angle });
      }
    }
  }
  group.add(mesh(pads, C.pad));
  flat2d.add(mesh(roofs, C.roof), mesh(signs, C.sign));

  // 2.5D: shelters (glass box under a roof slab) and sign poles.
  const lam = (c: number, opacity = 1) => new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(c, THREE.SRGBColorSpace), transparent: opacity < 1, opacity });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const glass = new THREE.InstancedMesh(box, lam(C.glass, 0.55), Math.max(1, sheltersAt.length));
  const roof = new THREE.InstancedMesh(box, lam(C.roof), Math.max(1, sheltersAt.length));
  const pole = new THREE.InstancedMesh(box, lam(C.pole), polesAt.length);
  const plate = new THREE.InstancedMesh(box, lam(C.sign), polesAt.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), z = new THREE.Vector3(0, 0, 1);
  sheltersAt.forEach((s, i) => {
    q.setFromAxisAngle(z, s.a);
    m.compose(new THREE.Vector3(s.x, s.y, 0.75 + 1.1), q, new THREE.Vector3(3.4, 1.3, 2.2));
    glass.setMatrixAt(i, m);
    m.compose(new THREE.Vector3(s.x, s.y, 0.75 + 2.3), q, new THREE.Vector3(3.8, 1.7, 0.18));
    roof.setMatrixAt(i, m);
  });
  glass.count = roof.count = sheltersAt.length;
  polesAt.forEach((p, i) => {
    m.compose(new THREE.Vector3(p.x, p.y, 0.75 + 1.4), q.identity(), new THREE.Vector3(0.08, 0.08, 2.8));
    pole.setMatrixAt(i, m);
    m.compose(new THREE.Vector3(p.x, p.y, 0.75 + 2.6), q, new THREE.Vector3(0.5, 0.05, 0.5));
    plate.setMatrixAt(i, m);
  });
  for (const im of [glass, roof, pole, plate]) {
    im.castShadow = im !== glass;
    im.instanceMatrix.needsUpdate = true;
  }
  solid3d.add(glass, roof, pole, plate);
  return { group, flat2d, solid3d };
}

function quad(cx: number, cy: number, ux: number, uy: number, len: number, wid: number, z: number, out: number[]): void {
  const hx = ux * len / 2, hy = uy * len / 2, wx = -uy * wid / 2, wy = ux * wid / 2;
  const p = [[cx - hx - wx, cy - hy - wy], [cx + hx - wx, cy + hy - wy], [cx + hx + wx, cy + hy + wy], [cx - hx + wx, cy - hy + wy]];
  for (const k of [0, 1, 2, 0, 2, 3]) out.push(p[k][0], p[k][1], z);
}

function mesh(pos: number[], color: number): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace) }));
}
