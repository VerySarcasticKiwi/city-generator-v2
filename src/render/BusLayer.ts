/** Bus stops on the map: a pair of kerbside stops (one each way) at each stop, each a blue sign on
 * a pole, and at busier stops a shelter: a glass box 3.6 × 1.5 m under a dark roof, standing on
 * the sidewalk behind the kerb. Flat shapes in 2D; the shelters and poles stand up in 2.5D. */

import * as THREE from "three";
import type { BusStop } from "../gen/special/buses";

/** Stops show from this close in (metres per pixel). */
export const BUS_STOPS_MAX_MPP = 1.2;

const C = { sign: 0x1f5fbf, roof: 0x48525c, glass: 0x9fb8c8, pole: 0x6b7178, pad: 0xc9c4b8 };

export function buildBusLayer(stops: BusStop[]): { group: THREE.Group; flat2d: THREE.Group } {
  const group = new THREE.Group(), flat2d = new THREE.Group();
  group.name = "bus-stops";
  group.add(flat2d);
  if (!stops.length) return { group, flat2d };
  const pads: number[] = [], roofs: number[] = [], signs: number[] = [];
  for (const p of places(stops)) {
    quad(p.kx + p.nx * 0.9, p.ky + p.ny * 0.9, p.ux, p.uy, 6, 1.6, 0.735, pads);
    quad(p.sign[0], p.sign[1], p.ux, p.uy, 0.55, 0.55, 0.79, signs);
    if (p.shelter) quad(p.shelter[0], p.shelter[1], p.ux, p.uy, 3.6, 1.5, 0.78, roofs);
  }
  group.add(mesh(pads, C.pad));
  flat2d.add(mesh(roofs, C.roof), mesh(signs, C.sign));
  return { group, flat2d };
}

interface Place {
  /** The kerb, and the directions along it and away from the road. */
  kx: number; ky: number; ux: number; uy: number; nx: number; ny: number;
  angle: number;
  sign: [number, number];
  shelter: [number, number] | null;
}

/** Where things stand at each stop: one place per side of the street. */
function places(stops: BusStop[]): Place[] {
  const out: Place[] = [];
  for (const s of stops) {
    const ux = Math.cos(s.angle), uy = Math.sin(s.angle);
    for (const side of [1, -1]) {
      // Right-hand traffic: each direction's stop is on its right, so the two face opposite ways.
      const nx = uy * side, ny = -ux * side;
      const kx = s.x + nx * s.offsetM, ky = s.y + ny * s.offsetM;
      // The sign is at the front end of the boarding pad, the shelter behind it.
      out.push({
        kx, ky, ux, uy, nx, ny, angle: s.angle,
        sign: [kx + nx * 0.5 + ux * side * 3.2, ky + ny * 0.5 + uy * side * 3.2],
        shelter: s.shelter ? [kx + nx * 2.4, ky + ny * 2.4] : null,
      });
    }
  }
  return out;
}

/** The 2.5D shelters (a glass box under a roof slab) and sign poles, standing on the ground. */
export function buildBusStops3d(stops: BusStop[], ground: (x: number, y: number) => number = () => 0): THREE.Group {
  const solid3d = new THREE.Group();
  if (!stops.length) return solid3d;
  const at = places(stops);
  const sheltersAt = at.filter((p) => p.shelter).map((p) => ({ x: p.shelter![0], y: p.shelter![1], z: ground(...p.shelter!), a: p.angle }));
  const polesAt = at.map((p) => ({ x: p.sign[0], y: p.sign[1], z: ground(...p.sign) }));
  const lam = (c: number, opacity = 1) => new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(c, THREE.SRGBColorSpace), transparent: opacity < 1, opacity });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const glass = new THREE.InstancedMesh(box, lam(C.glass, 0.55), Math.max(1, sheltersAt.length));
  const roof = new THREE.InstancedMesh(box, lam(C.roof), Math.max(1, sheltersAt.length));
  const pole = new THREE.InstancedMesh(box, lam(C.pole), polesAt.length);
  const plate = new THREE.InstancedMesh(box, lam(C.sign), polesAt.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), z = new THREE.Vector3(0, 0, 1);
  sheltersAt.forEach((s, i) => {
    q.setFromAxisAngle(z, s.a);
    m.compose(new THREE.Vector3(s.x, s.y, s.z + 1.1), q, new THREE.Vector3(3.4, 1.3, 2.2));
    glass.setMatrixAt(i, m);
    m.compose(new THREE.Vector3(s.x, s.y, s.z + 2.3), q, new THREE.Vector3(3.8, 1.7, 0.18));
    roof.setMatrixAt(i, m);
  });
  glass.count = roof.count = sheltersAt.length;
  polesAt.forEach((p, i) => {
    m.compose(new THREE.Vector3(p.x, p.y, p.z + 1.4), q.identity(), new THREE.Vector3(0.08, 0.08, 2.8));
    pole.setMatrixAt(i, m);
    m.compose(new THREE.Vector3(p.x, p.y, p.z + 2.6), q, new THREE.Vector3(0.5, 0.05, 0.5));
    plate.setMatrixAt(i, m);
  });
  for (const im of [glass, roof, pole, plate]) {
    im.castShadow = im !== glass;
    im.instanceMatrix.needsUpdate = true;
  }
  solid3d.add(glass, roof, pole, plate);
  return solid3d;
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
