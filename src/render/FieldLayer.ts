/** Fields of the European countryside: flat colours by crop, with rows along the way each field is
 * ploughed. They lie under everything else on the ground. */

import * as THREE from "three";
import type { Crop, Field } from "../gen/euro/countryside";

/** Above the terrain and water, below the woods (0.043) and the lots. */
const Z = 0.0415;
export const CROP_FILL: Record<Crop, number[]> = {
  wheat: [0xdcc987, 0xd6c07a, 0xe1d198], barley: [0xc9c98a, 0xd3cf98], rapeseed: [0xe3d558, 0xdccb4b], maize: [0x86a552, 0x7c9c4b], beet: [0x7fa65a, 0x8bb064], soy: [0x9cb866, 0x93b05e],
  ploughed: [0xb0946f, 0xa68b69, 0xb99f7c], meadow: [0xb1cb84, 0xa8c57b, 0xbbd08f], pasture: [0xa3bf77, 0x9cba72], orchard: [0xb5cd8a, 0xadc782],
  allotment: [0xa9c57e, 0xb9a57c, 0x93b568, 0xc7c78e, 0x9fbf7a, 0xb8cf90],
  olive: [0xc5b588, 0xbeae80, 0xccb98f], vineyard: [0xa9b06c, 0xb3b276, 0xa0a865], citrus: [0xb7b67d, 0xb0b177], almond: [0xcfbb90, 0xc7b388],
  stubble: [0xe0cf9b, 0xdac78f, 0xe5d6a8], drygrass: [0xd0c795, 0xc8c08c, 0xd6cd9f], scrub: [0xb7ae7e, 0xaea676, 0xbeb487], greenhouse: [0xcfc6ae, 0xc8bfa6],
};
/** Width covered by one repeat of the row texture, m. */
const ROWS_M = 24;
const ROWS: Partial<Record<Crop, number>> = { wheat: 0.5, barley: 0.5, rapeseed: 0.4, maize: 1, beet: 1, soy: 0.8, ploughed: 1, allotment: 0.8, vineyard: 1, olive: 0.25, citrus: 0.25, almond: 0.2, stubble: 0.5 };

export function buildFieldLayer(fields: Field[]): THREE.Mesh {
  const pos: number[] = [], col: number[] = [], uv: number[] = [];
  const c = new THREE.Color();
  fields.forEach((f, i) => {
    const list = CROP_FILL[f.crop];
    c.setHex(list[(Math.imul(i, 2654435761) >>> 8) % list.length], THREE.SRGBColorSpace);
    const shade = 0.97 + ((Math.imul(i, 1597334677) >>> 9) % 7) / 100;
    const nx = -Math.sin(f.angle), ny = Math.cos(f.angle), strength = ROWS[f.crop] ?? 0;
    const [outer, ...holes] = f.rings.map((r) => r.map(([x, y]) => new THREE.Vector2(x, y)));
    const all = f.rings.flat();
    for (const tri of THREE.ShapeUtils.triangulateShape(outer, holes)) for (const k of tri) {
      const [x, y] = all[k];
      pos.push(x, y, Z);
      col.push(c.r * shade, c.g * shade, c.b * shade);
      // The texture fades from plain (v = 0) to full rows (v = 1).
      uv.push((x * nx + y * ny) / ROWS_M, 0.05 + 0.9 * strength);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, map: rowTexture(), side: THREE.DoubleSide }));
}

function rowTexture(): THREE.DataTexture {
  const W = 128, H = 16, data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    // Eight rows to a repeat, and a wheel track.
    const row = 0.5 + 0.5 * Math.cos((i / W) * 16 * Math.PI), track = i % W < 5 ? 0.5 : 0;
    const v = Math.round(255 * (1 - (j / (H - 1)) * (0.13 * row + 0.16 * track)));
    data.set([v, v, v, 255], (j * W + i) * 4);
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
