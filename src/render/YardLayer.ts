/** Gardens of American houses: concrete driveways, board fences and hedges. */

import * as THREE from "three";
import type { P2, Ring } from "../gen/geom";
import type { Yards } from "../gen/us/homes";

/** Driveways lie on the lots (0.05), and where they cross the verge just above it (roads/geometry.ts). */
const Z_DRIVE = 0.068, Z_APRON = 0.401, Z_LINE = 0.075;
const CONCRETE = 0xd3d0c8, ALLEY = 0xb9b6ae, FENCE = 0xb39b7b, HEDGE = 0x5f8a45;
const FENCE_M = 1.7, HEDGE_M = 1.3, HEDGE_WIDE_M = 0.9;

function mesh(pos: number[], hex: number, lit = false): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const color = new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
  if (lit) g.computeVertexNormals();
  return new THREE.Mesh(g, lit ? new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }) : new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
}

/** The two edges of a strip `half` metres either side of the line. */
function sides(p: P2, q: P2, half: number): [P2, P2, P2, P2] {
  const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, x = (-(q[1] - p[1]) / l) * half, y = ((q[0] - p[0]) / l) * half;
  return [[p[0] + x, p[1] + y], [q[0] + x, q[1] + y], [q[0] - x, q[1] - y], [p[0] - x, p[1] - y]];
}

export function buildYardLayer(y: Yards): THREE.Group {
  const group = new THREE.Group();
  const fan = (rings: Ring[], z: number) => {
    const pos: number[] = [];
    for (const r of rings) for (let k = 1; k + 1 < r.length; k++) for (const p of [r[0], r[k], r[k + 1]]) pos.push(p[0], p[1], z);
    return pos;
  };
  const strips = (lines: P2[][], half: number) => lines.flatMap((l) => l.slice(1).map((q, k): Ring => sides(l[k], q, half)));
  group.add(
    mesh(fan(y.alleys ?? [], Z_APRON - 0.0005), ALLEY),
    mesh(fan(y.drives, Z_DRIVE), CONCRETE), mesh(fan(y.aprons, Z_APRON), CONCRETE),
    mesh(fan(strips(y.fences, 0.1), Z_LINE), FENCE), mesh(fan(strips(y.hedges, HEDGE_WIDE_M / 2), Z_LINE), HEDGE),
  );
  return group;
}

/** Fences and hedges standing on the ground of the 2.5D view. */
export function buildFences(y: Yards, at: (x: number, y: number) => number): THREE.Group {
  const wall = (pos: number[], p: P2, q: P2, h: number) => {
    const a = at(p[0], p[1]), b = at(q[0], q[1]);
    pos.push(p[0], p[1], a - 0.2, q[0], q[1], b - 0.2, q[0], q[1], b + h, p[0], p[1], a - 0.2, q[0], q[1], b + h, p[0], p[1], a + h);
  };
  const fence: number[] = [], hedge: number[] = [];
  for (const l of y.fences) for (let k = 1; k < l.length; k++) wall(fence, l[k - 1], l[k], FENCE_M);
  for (const l of y.hedges) for (let k = 1; k < l.length; k++) {
    const [a, b, c, d] = sides(l[k - 1], l[k], HEDGE_WIDE_M / 2);
    wall(hedge, a, b, HEDGE_M);
    wall(hedge, c, d, HEDGE_M);
    for (const p of [a, b, c, a, c, d]) hedge.push(p[0], p[1], at(p[0], p[1]) + HEDGE_M);
  }
  const group = new THREE.Group();
  group.add(mesh(fence, FENCE, true), mesh(hedge, HEDGE, true));
  return group;
}
