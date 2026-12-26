/** Mediterranean ground: gravel tracks in the country, and swimming pools in a pale stone surround. */

import * as THREE from "three";
import type { P2, Ring } from "../gen/geom";

/** Above the lots (0.05) and their lines, below the buildings. */
const Z_EDGE = 0.07, Z_WATER = 0.09;
/** Gravel lies on the fields but under the lots. */
const Z_TRACK = 0.046, GRAVEL = 0xe9dfc4;
const EDGE = 0xeee6d6, WATER = 0x55bfd3;
/** Width of the surround, m. */
const EDGE_M = 1.1;

export function buildPoolLayer(pools: Ring[], tracks: Ring[] = []): THREE.Group {
  const group = new THREE.Group();
  const layer = (rings: Ring[], z: number, hex: number) => {
    if (!rings.length) return;
    const pos: number[] = [];
    for (const r of rings) for (let k = 1; k + 1 < r.length; k++) for (const p of [r[0], r[k], r[k + 1]]) pos.push(p[0], p[1], z);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(hex, THREE.SRGBColorSpace), side: THREE.DoubleSide })));
  };
  layer(tracks, Z_TRACK, GRAVEL);
  layer(pools.map((r) => grown(r, EDGE_M)), Z_EDGE, EDGE);
  layer(pools, Z_WATER, WATER);
  return group;
}

/** A rectangle with every side moved out by m. */
function grown(r: Ring, m: number): Ring {
  const c: P2 = [(r[0][0] + r[2][0]) / 2, (r[0][1] + r[2][1]) / 2];
  const unit = (a: P2, b: P2): P2 => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [((b[0] - a[0]) / l) * m, ((b[1] - a[1]) / l) * m]; };
  const u = unit(r[0], r[1]), v = unit(r[1], r[2]);
  return r.map((p) => {
    const s = Math.sign((p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1]), t = Math.sign((p[0] - c[0]) * v[0] + (p[1] - c[1]) * v[1]);
    return [p[0] + s * u[0] + t * v[0], p[1] + s * u[1] + t * v[1]];
  });
}
