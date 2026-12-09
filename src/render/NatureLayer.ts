/** Parks and trees: gravel footpaths, ponds, and trees drawn as canopy discs from above (2D) or
 * as trunks with round or conical crowns at true height (2.5D). Trees are instanced: one draw
 * call per shape however many there are. */

import * as THREE from "three";
import type { ParkFeatures, Tree } from "../gen/special/parks";
import { PATH_WIDTH_M } from "../gen/special/parks";
import type { P2 } from "../gen/geom";

const PATH = 0xd9ccb0, POND = 0x7fb2d9, SHORE = 0x5f8fb5;
const CANOPY = [0x4f7a3a, 0x5d8a44, 0x46703a, 0x6a9450];
const CONIFER = [0x2f5a3a, 0x37633f];
const TRUNK = 0x6b5440;

export function buildParkLayer(parks: ParkFeatures): THREE.Group {
  const group = new THREE.Group();
  const path: number[] = [];
  for (const line of parks.paths) ribbon(line, PATH_WIDTH_M / 2, 0.09, path);
  group.add(mesh(path, PATH));
  const pond: number[] = [], shore: number[] = [];
  for (const ring of parks.ponds) {
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) for (const k of t) pond.push(ring[k][0], ring[k][1], 0.1);
    ribbon([...ring, ring[0]], 0.6, 0.095, shore);
  }
  group.add(mesh(pond, POND), mesh(shore, SHORE));
  return group;
}

/** Canopy discs for the top-down map. */
export function buildTreeLayer2d(trees: Tree[]): THREE.InstancedMesh {
  const geo = new THREE.CircleGeometry(1, 12);
  const m = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85 }), trees.length);
  const mat = new THREE.Matrix4(), c = new THREE.Color();
  trees.forEach((t, i) => {
    mat.makeScale(t.r, t.r, 1).setPosition(t.x, t.y, 0.65);
    m.setMatrixAt(i, mat);
    m.setColorAt(i, c.setHex(pickColor(t, i), THREE.SRGBColorSpace));
  });
  return m;
}

/** Trunks and crowns for the 2.5D view. */
export function buildTreeLayer3d(trees: Tree[]): THREE.Group {
  const group = new THREE.Group();
  const lambert = () => new THREE.MeshLambertMaterial();
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.22, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5), lambert(), trees.length);
  const round = trees.filter((t) => t.kind === "deciduous"), cone = trees.filter((t) => t.kind === "conifer");
  const crownR = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), lambert(), round.length);
  const crownC = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 8).rotateX(Math.PI / 2).translate(0, 0, 0.5), lambert(), cone.length);
  const mat = new THREE.Matrix4(), c = new THREE.Color();
  trees.forEach((t, i) => {
    const trunkH = t.kind === "conifer" ? t.h * 0.2 : t.h - 1.6 * t.r;
    mat.makeScale(1, 1, Math.max(1.5, trunkH)).setPosition(t.x, t.y, 0);
    trunk.setMatrixAt(i, mat);
    trunk.setColorAt(i, c.setHex(TRUNK, THREE.SRGBColorSpace));
  });
  round.forEach((t, i) => {
    mat.makeScale(t.r, t.r, t.r * 0.85).setPosition(t.x, t.y, t.h - t.r * 0.85);
    crownR.setMatrixAt(i, mat);
    crownR.setColorAt(i, c.setHex(pickColor(t, i), THREE.SRGBColorSpace));
  });
  cone.forEach((t, i) => {
    mat.makeScale(t.r, t.r, t.h * 0.85).setPosition(t.x, t.y, t.h * 0.15);
    crownC.setMatrixAt(i, mat);
    crownC.setColorAt(i, c.setHex(pickColor(t, i), THREE.SRGBColorSpace));
  });
  for (const m of [trunk, crownR, crownC]) {
    m.castShadow = true;
    group.add(m);
  }
  return group;
}

function pickColor(t: Tree, i: number): number {
  const list = t.kind === "conifer" ? CONIFER : CANOPY;
  return list[(Math.imul(i, 2654435761) >>> 0) % list.length];
}

function mesh(pos: number[], color: number): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace) }));
  m.receiveShadow = true;
  return m;
}

/** Triangles of a strip of half-width hw along a polyline, at height z. */
function ribbon(line: P2[], hw: number, z: number, out: number[]): void {
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const nx = (-(b[1] - a[1]) / L) * hw, ny = ((b[0] - a[0]) / L) * hw;
    out.push(a[0] + nx, a[1] + ny, z, a[0] - nx, a[1] - ny, z, b[0] - nx, b[1] - ny, z);
    out.push(a[0] + nx, a[1] + ny, z, b[0] - nx, b[1] - ny, z, b[0] + nx, b[1] + ny, z);
    // Round joint so bends close up.
    for (let k = 0; k < 8; k++) {
      const t0 = (k / 8) * Math.PI * 2, t1 = ((k + 1) / 8) * Math.PI * 2;
      out.push(b[0], b[1], z, b[0] + Math.cos(t0) * hw, b[1] + Math.sin(t0) * hw, z, b[0] + Math.cos(t1) * hw, b[1] + Math.sin(t1) * hw, z);
    }
  }
}
