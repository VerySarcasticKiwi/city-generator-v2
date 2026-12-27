/** Waterfronts: paved promenades with a railing along the water, sandy beaches, and the marina's
 * breakwater, floating docks and moored boats. Boats are small solids (hull and cabin, a mast on
 * sailing boats), so they read from above in 2D and stand up in 2.5D. */

import * as THREE from "three";
import { pointInRing } from "../gen/buildings";
import type { Beach, Boat, Waterfront } from "../gen/special/waterfront";
import { boundsOf, type P2, type Ring } from "../gen/geom";

const C = {
  promenade: 0xd8d0c0,
  railing: 0x5b5f66,
  sand: 0xeedfb0,
  rock: 0xb8ad99,
  wetSand: 0xd9c48e,
  breakwater: 0x8f8b84,
  dock: 0xb99c73,
  hull: 0xf6f6f2,
  cabin: 0xc9d3dc,
  deck: 0xb98e5c,
  mast: 0x9aa0a6,
};

/** Ground layers between the water (0.02) and the lots (0.05), 1 cm or more apart. */
const Z = { beach: 0.03, wetSand: 0.04, promenade: 0.045, railing: 0.06, breakwater: 0.06, dock: 0.075 };

export function buildWaterfrontLayer(wf: Waterfront | undefined): THREE.Group {
  const group = new THREE.Group();
  group.name = "waterfront";
  if (!wf) return group;
  if (wf.beaches.length) {
    group.add(mesh(polys(wf.beaches.map((b) => [b.ring, ...b.holes]), Z.beach), C.sand));
  }
  if (wf.rocks?.length) group.add(mesh(polys(wf.rocks.map((b) => [b.ring, ...b.holes]), Z.beach), C.rock));
  if (wf.promenades.length) {
    group.add(mesh(polys(wf.promenades.map((p) => [p.ring]), Z.promenade), C.promenade));
    const rail: number[] = [];
    for (const p of wf.promenades) for (let k = 0; k + 1 < p.shore.length; k++) line(p.shore[k], p.shore[k + 1], 0.35, Z.railing, rail);
    group.add(mesh(rail, C.railing));
  }
  const m = wf.marina;
  if (m) {
    if (m.quay?.length) group.add(mesh(polys(m.quay.map((r) => [r]), Z.promenade), C.promenade));
    group.add(mesh(polys(m.breakwater.map((r) => [r]), Z.breakwater), C.breakwater));
    group.add(mesh(polys(m.docks.map((r) => [r]), Z.dock), C.dock));
    group.add(boats(m.boats));
  }
  return group;
}

/** Boulders on a rocky shore, the bigger the nearer the middle of a jittered 5 m grid cell they lie. */
export function boulders(rocks: Beach[], at: (x: number, y: number) => number): THREE.InstancedMesh | null {
  const CELL = 5.2, SHADES = [0xa79c88, 0x978d7b, 0xbdb39f, 0x8b8272];
  const list: { x: number; y: number; r: number; u: number }[] = [];
  const hash = (i: number, j: number, k: number) => { let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  for (const b of rocks) {
    const [x0, y0, x1, y1] = boundsOf(b.ring);
    for (let j = Math.floor(y0 / CELL); j * CELL < y1; j++) for (let i = Math.floor(x0 / CELL); i * CELL < x1; i++) {
      const u = hash(i, j, 1), x = (i + 0.15 + 0.7 * hash(i, j, 2)) * CELL, y = (j + 0.15 + 0.7 * hash(i, j, 3)) * CELL;
      if (u < 0.24 || !pointInRing([x, y], b.ring) || b.holes.some((h) => pointInRing([x, y], h))) continue;
      list.push({ x, y, r: 0.9 + 2.3 * u * u, u: hash(i, j, 4) });
    }
  }
  if (!list.length) return null;
  const im = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshLambertMaterial(), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), z = new THREE.Vector3(0, 0, 1), c = new THREE.Color();
  list.forEach((s, k) => {
    m.compose(new THREE.Vector3(s.x, s.y, at(s.x, s.y) + 0.12 * s.r), q.setFromAxisAngle(z, 6.28 * s.u), new THREE.Vector3(s.r, s.r * (0.65 + 0.3 * s.u), s.r * 0.6));
    im.setMatrixAt(k, m);
    im.setColorAt(k, c.setHex(SHADES[Math.floor(s.u * 4) % 4], THREE.SRGBColorSpace));
  });
  im.castShadow = im.receiveShadow = true;
  return im;
}

/** Hull outline in boat coordinates (bow towards +x), unit length and beam. */
const HULL: [number, number][] = [[0.5, 0], [0.36, 0.38], [0.15, 0.5], [-0.45, 0.48], [-0.5, 0.36], [-0.5, -0.36], [-0.45, -0.48], [0.15, -0.5], [0.36, -0.38]];

export function boats(list: Boat[]): THREE.Group {
  const g = new THREE.Group();
  if (!list.length) return g;
  const hullShape = new THREE.Shape(HULL.map(([x, y]) => new THREE.Vector2(x, y)));
  const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 1, bevelEnabled: false });
  const cabinGeo = new THREE.BoxGeometry(1, 1, 1);
  const mastGeo = new THREE.CylinderGeometry(0.06, 0.08, 1, 6).rotateX(Math.PI / 2);
  const hulls = new THREE.InstancedMesh(hullGeo, lambert(C.hull), list.length);
  const cabins = new THREE.InstancedMesh(cabinGeo, lambert(C.cabin), list.length);
  const sails = list.filter((b) => b.sail);
  const masts = new THREE.InstancedMesh(mastGeo, lambert(C.mast), Math.max(1, sails.length));
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), z = new THREE.Vector3(0, 0, 1);
  list.forEach((b, i) => {
    q.setFromAxisAngle(z, b.heading);
    // Hull: 1.1 m freeboard from just above the water.
    mat.compose(new THREE.Vector3(b.x, b.y, 0.08), q, new THREE.Vector3(b.lengthM, b.beamM, 1.1));
    hulls.setMatrixAt(i, mat);
    // Cabin a little aft of amidships.
    const ox = -0.08 * b.lengthM * Math.cos(b.heading), oy = -0.08 * b.lengthM * Math.sin(b.heading);
    const ch = b.sail ? 0.7 : 1.5;
    mat.compose(new THREE.Vector3(b.x + ox, b.y + oy, 1.18 + ch / 2), q, new THREE.Vector3(b.lengthM * 0.36, b.beamM * 0.62, ch));
    cabins.setMatrixAt(i, mat);
  });
  sails.forEach((b, i) => {
    const h = b.lengthM * 1.3;
    mat.compose(new THREE.Vector3(b.x, b.y, 1.18 + h / 2), q.identity(), new THREE.Vector3(1, 1, h));
    masts.setMatrixAt(i, mat);
  });
  for (const im of [hulls, cabins, masts]) {
    im.castShadow = true;
    im.instanceMatrix.needsUpdate = true;
  }
  masts.count = sails.length;
  g.add(hulls, cabins, masts);
  return g;
}

function lambert(color: number): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace) });
}

function mesh(pos: number[], color: number): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace) }));
  m.receiveShadow = true;
  return m;
}

function polys(list: Ring[][], z: number): number[] {
  const out: number[] = [];
  for (const [ring, ...holes] of list) {
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    const hs = holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
    const all = [ring, ...holes].flat();
    for (const t of THREE.ShapeUtils.triangulateShape(contour, hs)) for (const k of t) out.push(all[k][0], all[k][1], z);
  }
  return out;
}

function line(a: P2, b: P2, hw: number, z: number, out: number[]): void {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = (-(b[1] - a[1]) / L) * hw, ny = ((b[0] - a[0]) / L) * hw;
  out.push(a[0] - nx, a[1] - ny, z, b[0] - nx, b[1] - ny, z, b[0] + nx, b[1] + ny, z);
  out.push(a[0] - nx, a[1] - ny, z, b[0] + nx, b[1] + ny, z, a[0] + nx, a[1] + ny, z);
}
