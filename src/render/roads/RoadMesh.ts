/** Three.js meshes for the road surface geometry: one unlit mesh per material, with lane
 * markings, crosswalks and stop bars in their own group so they only show at close zoom. */

import * as THREE from "three";
import type { RoadNetwork } from "../../gen/types";
import { buildRoadGeometry, type Material, type RoadOptions, type Way } from "./geometry";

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
  bike: 0xb5574a,
  tram: 0x9db981,
  rail: 0x55585c,
  paving: 0xd3c5ae,
  "mark-white": 0xf5f5f0,
  "mark-yellow": 0xe9b32a,
};
/** Bridge parapets, beams and piers. */
export const CONCRETE = new THREE.Color().setHex(0xc4c0b6, THREE.SRGBColorSpace);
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
  bike: "asphalt",
  tram: "grass",
  paving: "setts",
};

/** `texture` (browser only) supplies surface textures; UVs are world metres over the tile size.
 * With `opts.spans` the bridges come back apart from the flat map: `decks` at their true height
 * (their lane markings in `deckMarkings`, inside it). */
export function buildRoadMesh(
  net: RoadNetwork,
  texture?: (name: string) => THREE.Texture,
  tileSize?: (name: string) => [number, number],
  opts: RoadOptions = {},
): { group: THREE.Group; markings: THREE.Group; decks: THREE.Group; deckMarkings: THREE.Group; ways: Way[] } {
  const geo = buildRoadGeometry(net, opts);
  const group = new THREE.Group(), markings = new THREE.Group(), decks = new THREE.Group(), deckMarkings = new THREE.Group();
  const add = (mat: Material, pos: number[], deck: boolean) => {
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
    const mark = mat.startsWith("mark");
    // Parapets and beams stand upright: they are lit, like the buildings.
    const solid = deck && mat === "parapet";
    if (solid) g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, solid ? new THREE.MeshLambertMaterial({ color: CONCRETE, side: THREE.DoubleSide }) : new THREE.MeshBasicMaterial({ color, map }));
    mesh.receiveShadow = true;
    mesh.castShadow = deck && !mark;
    (mark ? (deck ? deckMarkings : markings) : deck ? decks : group).add(mesh);
  };
  for (const [mat, pos] of geo.tris) add(mat, pos, false);
  for (const [mat, pos] of geo.decks) add(mat, pos, true);
  group.add(markings);
  decks.add(deckMarkings);
  return { group, markings, decks, deckMarkings, ways: geo.ways };
}
