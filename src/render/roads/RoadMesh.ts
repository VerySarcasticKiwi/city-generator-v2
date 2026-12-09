/** Three.js meshes for the road surface geometry: one unlit mesh per material, with lane
 * markings, crosswalks and stop bars in their own group so they only show at close zoom. */

import * as THREE from "three";
import type { RoadNetwork } from "../../gen/types";
import { buildRoadGeometry, type Material } from "./geometry";

export const ROAD_COLORS: Record<Material, number> = {
  "asphalt-local": 0x7b7f84,
  "asphalt-arterial": 0x6f7378,
  "asphalt-highway": 0x63676c,
  sidewalk: 0xd9d5cc,
  verge: 0xaec28f,
  median: 0x9fb57f,
  parapet: 0x55595f,
  "mark-white": 0xf5f5f0,
  "mark-yellow": 0xe9b32a,
};
/** Markings show below this many metres per screen pixel (a 0.15 m line is then a fifth of a
 * pixel or more and reads as a line). */
export const MARKINGS_MAX_MPP = 0.6;

export function buildRoadMesh(net: RoadNetwork): { group: THREE.Group; markings: THREE.Group } {
  const geo = buildRoadGeometry(net);
  const group = new THREE.Group(), markings = new THREE.Group();
  for (const [mat, pos] of geo.tris) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const color = new THREE.Color().setHex(ROAD_COLORS[mat], THREE.SRGBColorSpace);
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color }));
    mesh.receiveShadow = true;
    (mat.startsWith("mark") ? markings : group).add(mesh);
  }
  group.add(markings);
  return { group, markings };
}
