/** Three.js meshes for the road surface geometry: one unlit mesh per material, with lane
 * markings, crosswalks and stop bars in their own group so they only show at close zoom. */

import * as THREE from "three";
import type { RoadNetwork } from "../../gen/types";
import { buildRoadGeometry, type Material } from "./geometry";

export const ROAD_COLORS: Record<Material, number> = {
  "asphalt-local": 0x7b7f84,
  "asphalt-arterial": 0x6f7378,
  "asphalt-highway": 0x63676c,
  "asphalt-lane": 0x9b9184,
  "asphalt-ramp": 0x666a6f,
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

/** Texture per surface (tiles in TILE of ../textures). */
const SURFACE_TEXTURE: Partial<Record<Material, string>> = {
  "asphalt-local": "asphalt",
  "asphalt-arterial": "asphalt",
  "asphalt-highway": "asphalt",
  "asphalt-lane": "setts",
  "asphalt-ramp": "asphalt",
  sidewalk: "concrete",
  verge: "grass",
  median: "grass",
};

/** `texture` (browser only) supplies surface textures; UVs are world metres over the tile size. */
export function buildRoadMesh(
  net: RoadNetwork,
  texture?: (name: string) => THREE.Texture,
  tileSize?: (name: string) => [number, number],
): { group: THREE.Group; markings: THREE.Group } {
  const geo = buildRoadGeometry(net);
  const group = new THREE.Group(), markings = new THREE.Group();
  for (const [mat, pos] of geo.tris) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const color = new THREE.Color().setHex(ROAD_COLORS[mat], THREE.SRGBColorSpace);
    const texName = SURFACE_TEXTURE[mat];
    let map: THREE.Texture | null = null;
    if (texName && texture && tileSize) {
      const [tw, th] = tileSize(texName);
      const uv = new Float32Array((pos.length / 3) * 2);
      for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) {
        uv[j] = pos[i] / tw;
        uv[j + 1] = pos[i + 1] / th;
      }
      g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      map = texture(texName);
    }
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, map }));
    mesh.receiveShadow = true;
    (mat.startsWith("mark") ? markings : group).add(mesh);
  }
  group.add(markings);
  return { group, markings };
}
