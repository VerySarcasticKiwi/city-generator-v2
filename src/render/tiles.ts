/** Spatial tiling: splits one big merged mesh into square tiles so the renderer's frustum culling
 * can skip what is off screen when zoomed in. Each triangle goes to the tile holding its centroid,
 * so nothing is duplicated; material groups (one per texture) are kept per tile. */

import * as THREE from "three";

/** 1.5 km: small enough that a zoomed-in view draws a few tiles, large enough that the overview of
 * the biggest city stays at a few hundred draw calls. */
export const TILE_M = 1500;

/** Splits a non-indexed geometry into per-tile geometries. Attributes and groups carry over. */
export function splitGeometry(geo: THREE.BufferGeometry, tileM = TILE_M): THREE.BufferGeometry[] {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.getAttribute("position");
  const triCount = pos.count / 3;
  const groups = g.groups.length ? g.groups : [{ start: 0, count: pos.count, materialIndex: 0 }];
  // tile key -> per group list of triangle ids
  const tiles = new Map<string, number[][]>();
  groups.forEach((gr, gi) => {
    for (let t = gr.start / 3; t < (gr.start + gr.count) / 3 && t < triCount; t++) {
      const x = (pos.getX(3 * t) + pos.getX(3 * t + 1) + pos.getX(3 * t + 2)) / 3;
      const y = (pos.getY(3 * t) + pos.getY(3 * t + 1) + pos.getY(3 * t + 2)) / 3;
      const key = `${Math.floor(x / tileM)},${Math.floor(y / tileM)}`;
      let lists = tiles.get(key);
      if (!lists) tiles.set(key, (lists = groups.map(() => [])));
      lists[gi].push(t);
    }
  });
  const names = Object.keys(g.attributes);
  const out: THREE.BufferGeometry[] = [];
  for (const lists of tiles.values()) {
    const n = lists.reduce((s, l) => s + l.length, 0) * 3;
    const part = new THREE.BufferGeometry();
    for (const name of names) {
      const src = g.getAttribute(name) as THREE.BufferAttribute;
      const size = src.itemSize;
      const arr = new Float32Array(n * size);
      let o = 0;
      for (const l of lists) for (const t of l) {
        arr.set((src.array as Float32Array).subarray(3 * t * size, (3 * t + 3) * size), o);
        o += 3 * size;
      }
      part.setAttribute(name, new THREE.BufferAttribute(arr, size, src.normalized));
    }
    let start = 0;
    lists.forEach((l, gi) => {
      if (l.length) part.addGroup(start, l.length * 3, groups[gi].materialIndex ?? 0);
      start += l.length * 3;
    });
    part.computeBoundingSphere();
    out.push(part);
  }
  return out;
}

/** Replaces a mesh by a group of tile meshes sharing its material and shadow settings. */
export function tileMesh(mesh: THREE.Mesh, tileM = TILE_M): THREE.Group {
  const group = new THREE.Group();
  group.name = mesh.name;
  for (const part of splitGeometry(mesh.geometry, tileM)) {
    const m = new THREE.Mesh(part, mesh.material);
    m.castShadow = mesh.castShadow;
    m.receiveShadow = mesh.receiveShadow;
    m.renderOrder = mesh.renderOrder;
    group.add(m);
  }
  mesh.geometry.dispose();
  return group;
}

/** Tiles every plain mesh inside a group, in place (instanced meshes and lines are left alone). */
export function tileGroup(root: THREE.Object3D, minTriangles = 20_000, tileM = TILE_M): void {
  const swaps: [THREE.Object3D, THREE.Mesh][] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (o as THREE.InstancedMesh).isInstancedMesh) return;
    const pos = m.geometry.getAttribute("position");
    if (!pos || pos.count / 3 < minTriangles) return;
    swaps.push([o.parent!, m]);
  });
  for (const [parent, m] of swaps) {
    const tiled = tileMesh(m, tileM);
    tiled.visible = m.visible;
    parent.add(tiled);
    parent.remove(m);
  }
}
