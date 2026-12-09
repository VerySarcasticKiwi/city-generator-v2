/** Draws roads at their real paved width: a darker casing under a lighter fill, with round
 * joints at nodes so curves and junctions close up. */

import * as THREE from "three";
import { ROAD_SPECS, type RoadClass } from "../gen/roads/classes";
import type { RoadNetwork } from "../gen/types";

const STYLE: Record<RoadClass, { fill: number; casing: number; z: number }> = {
  highway: { fill: 0xf6c56f, casing: 0x9a6a2a, z: 0.6 },
  arterial: { fill: 0xffffff, casing: 0x8d939b, z: 0.5 },
};
const BRIDGE_CASING = 0x30343a;
/** Extra width each side for the casing, metres (kerb and verge). */
const CASING_M = 2.5;
const JOINT_SEGMENTS = 10;

export function buildRoadLayer(roads: RoadNetwork): THREE.Group {
  const group = new THREE.Group();
  const order: RoadClass[] = ["arterial", "highway"];
  for (const cls of order) {
    const half = ROAD_SPECS[cls].pavementM / 2;
    const edges = roads.edges.filter((e) => e.cls === cls);
    if (!edges.length) continue;
    const { z, fill, casing } = STYLE[cls];
    const plain = edges.filter((e) => !e.bridge), bridges = edges.filter((e) => e.bridge);
    group.add(mesh(roads, plain, half + CASING_M, casing, z));
    if (bridges.length) group.add(mesh(roads, bridges, half + CASING_M, BRIDGE_CASING, z + 0.01));
    group.add(mesh(roads, edges, half, fill, z + 0.05));
  }
  return group;
}

function mesh(roads: RoadNetwork, edges: RoadNetwork["edges"], half: number, color: number, z: number): THREE.Mesh {
  const pos: number[] = [];
  const joints = new Set<number>();
  for (const e of edges) {
    const A = roads.nodes[e.a], B = roads.nodes[e.b];
    const dx = B.x - A.x, dy = B.y - A.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * half, ny = (dx / len) * half;
    pos.push(
      A.x + nx, A.y + ny, z, A.x - nx, A.y - ny, z, B.x - nx, B.y - ny, z,
      A.x + nx, A.y + ny, z, B.x - nx, B.y - ny, z, B.x + nx, B.y + ny, z,
    );
    joints.add(e.a);
    joints.add(e.b);
  }
  for (const n of joints) {
    const P = roads.nodes[n];
    for (let s = 0; s < JOINT_SEGMENTS; s++) {
      const a0 = (s / JOINT_SEGMENTS) * Math.PI * 2, a1 = ((s + 1) / JOINT_SEGMENTS) * Math.PI * 2;
      pos.push(P.x, P.y, z, P.x + Math.cos(a0) * half, P.y + Math.sin(a0) * half, z, P.x + Math.cos(a1) * half, P.y + Math.sin(a1) * half, z);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
}
