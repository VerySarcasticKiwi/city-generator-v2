/** Port: paved terminal, wharf and piers over the water, crane rails, container stacks and
 * ship-to-shore gantry cranes. Flat shapes for the map; stacks and cranes stand up in 2.5D. */

import * as THREE from "three";
import { CONTAINER, CRANE_GAUGE_M, type Crane, type Port } from "../gen/special/port";
import type { P2, Ring } from "../gen/geom";
import type { Boat } from "../gen/special/waterfront";
import { boats } from "./WaterfrontLayer";

const C = {
  ground: 0x9d9b96,
  wharf: 0xb9b5ab,
  pier: 0xb1ab9f,
  fender: 0x3a3632,
  rail: 0x4a4744,
  crane: 0xc0432f,
  craneWhite: 0xeeeeea,
  cobbles: 0xb5aa98,
  stone: 0xc9c0ae,
  slipway: 0x8d8a83,
  dock: 0xb99c73,
  hull: 0x24466b,
  decks: 0xf7f7f4,
  funnel: 0xc0432f,
  light: 0xf4f1e8,
};

/** `flat2d` holds the top-down container and crane shapes, hidden in 2.5D. */
export function buildPortLayer(port: Port): { group: THREE.Group; flat2d: THREE.Group } {
  const group = new THREE.Group(), flat2d = new THREE.Group();
  const small = port.harbour;
  group.add(mesh(polys([port.site], 0.11), small ? C.cobbles : C.ground));
  group.add(mesh(polys([port.wharf], 0.13), small ? C.stone : C.wharf));
  group.add(mesh(polys(port.piers, 0.13), small ? C.stone : C.pier));
  if (small) group.add(mesh(polys([small.slipway], 0.137), C.slipway), boats(small.boats));
  if (small?.docks?.length) group.add(mesh(polys(small.docks, 0.075), C.dock));
  if (small?.ferry) group.add(ferry(small.ferry));
  if (small?.light) group.add(lighthouse(small.light));
  // Fender line along the berth face and pier edges.
  const fender: number[] = [];
  strip(port.quay[0], port.quay[1], 0.6, 0.135, fender);
  for (const p of port.piers) for (let k = 0; k < 4; k++) strip(p[k], p[(k + 1) % 4], 0.5, 0.135, fender);
  group.add(mesh(fender, C.fender));
  const rails: number[] = [];
  for (const [a, b] of port.craneRails) strip(a, b, 0.4, 0.14, rails);
  group.add(mesh(rails, C.rail));

  // Containers from above.
  const boxes = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial(), Math.max(1, port.stacks.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  port.stacks.forEach((s, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), s.angle);
    m.compose(new THREE.Vector3(s.x, s.y, 0.2), q, new THREE.Vector3(CONTAINER.length, CONTAINER.width, 1));
    boxes.setMatrixAt(i, m);
    boxes.setColorAt(i, c.setHex(s.color, THREE.SRGBColorSpace).multiplyScalar(0.75 + 0.08 * s.tiers));
  });
  boxes.count = port.stacks.length;
  flat2d.add(boxes);
  // Cranes from above: the boom and the four leg feet.
  const boom: number[] = [], legs: number[] = [];
  for (const k of port.cranes) {
    strip(k.back, k.tip, 2, 0.62, boom);
    for (const f of feet(k)) rect(f, 1, 1, 0.62, legs);
  }
  flat2d.add(mesh(boom, C.crane, 0.9), mesh(legs, C.crane));
  group.add(flat2d);
  return { group, flat2d };
}

/** A car ferry: hull, two decks of cabins set back from the bow, and the funnel. */
function ferry(f: Boat): THREE.Group {
  const g = new THREE.Group(), L = f.lengthM, B = f.beamM;
  const hull = new THREE.Shape(([[0.5, 0], [0.4, 0.34], [0.26, 0.5], [-0.5, 0.5], [-0.5, -0.5], [0.26, -0.5], [0.4, -0.34]] as P2[]).map(([x, y]) => new THREE.Vector2(x * L, y * B)));
  const add = (geo: THREE.BufferGeometry, color: number) => {
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace) }));
    m.castShadow = true;
    g.add(m);
  };
  const box = (x: number, lx: number, ly: number, z0: number, lz: number) => new THREE.BoxGeometry(lx * L, ly * B, lz).translate(x * L, 0, z0 + lz / 2);
  add(new THREE.ExtrudeGeometry(hull, { depth: 5, bevelEnabled: false }).translate(0, 0, 0.1), C.hull);
  add(box(-0.06, 0.74, 0.94, 5.1, 3), C.decks);
  add(box(-0.08, 0.62, 0.8, 8.1, 3), C.decks);
  add(box(0.2, 0.06, 0.9, 11.1, 2.6), C.decks);
  add(box(-0.26, 0.07, 0.3, 11.1, 4.5), C.funnel);
  g.position.set(f.x, f.y, 0);
  g.rotation.z = f.heading;
  return g;
}

/** The light at the end of the mole: a white tower with a gallery and a red lantern. */
function lighthouse(p: P2): THREE.Group {
  const g = new THREE.Group();
  for (const [r0, r1, z0, z1, color] of [[2.6, 2.6, 0.1, 1.4, C.stone], [1.9, 1.3, 1.4, 9.5, C.light], [1.9, 1.9, 9.5, 10, C.light], [0.9, 0.9, 10, 11.6, C.funnel], [1.1, 0.1, 11.6, 12.6, C.funnel]] as const) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, z1 - z0, 14).rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2), new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace) }));
    m.castShadow = true;
    g.add(m);
  }
  g.position.set(p[0], p[1], 0);
  return g;
}

/** Stacks as boxes and cranes as steel frames, for the 2.5D view. */
export function buildPortLayer3d(port: Port): THREE.Group {
  const group = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  const stacks = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial(), Math.max(1, port.stacks.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  port.stacks.forEach((s, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), s.angle);
    m.compose(new THREE.Vector3(s.x, s.y, 0), q, new THREE.Vector3(CONTAINER.length, CONTAINER.width, CONTAINER.height * s.tiers));
    stacks.setMatrixAt(i, m);
    stacks.setColorAt(i, c.setHex(s.color, THREE.SRGBColorSpace));
  });
  stacks.count = port.stacks.length;
  stacks.castShadow = true;
  group.add(stacks);

  const red: THREE.BufferGeometry[] = [], white: THREE.BufferGeometry[] = [];
  for (const k of port.cranes) craneFrame(k, red, white);
  for (const [parts, color] of [[red, C.crane], [white, C.craneWhite]] as const) {
    if (!parts.length) continue;
    const merged = merge(parts);
    const mm = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace) }));
    mm.castShadow = true;
    group.add(mm);
  }
  return group;
}

/** Leg feet: two on each rail, 16 m apart along the quay. */
function feet(k: Crane): P2[] {
  const a = k.along;
  return [k.land, k.water].flatMap((p) => [[p[0] - a[0] * 8, p[1] - a[1] * 8], [p[0] + a[0] * 8, p[1] + a[1] * 8]] as P2[]);
}

/** A ship-to-shore gantry: four legs, sill and portal beams, a boom from the backreach out over
 * the water, an A-frame above the legs, and a machinery house on the backreach. */
function craneFrame(k: Crane, red: THREE.BufferGeometry[], white: THREE.BufferGeometry[]): void {
  const a = k.along, v: P2 = [k.tip[0] - k.water[0], k.tip[1] - k.water[1]];
  const vl = Math.hypot(v[0], v[1]) || 1;
  const n: P2 = [v[0] / vl, v[1] / vl];
  const angle = Math.atan2(a[1], a[0]);
  const H = k.heightM;
  const box = (out: THREE.BufferGeometry[], cx: number, cy: number, z0: number, lu: number, lv: number, lz: number) => {
    const g = new THREE.BoxGeometry(lu, lv, lz).translate(0, 0, lz / 2);
    g.applyMatrix4(new THREE.Matrix4().makeRotationZ(angle));
    g.translate(cx, cy, z0);
    out.push(g);
  };
  const at = (p: P2, s: number, t: number): [number, number] => [p[0] + a[0] * s + n[0] * t, p[1] + a[1] * s + n[1] * t];
  for (const f of feet(k)) box(red, f[0], f[1], 0, 1.6, 1.6, H - 2);
  for (const side of [-8, 8]) {
    const [x, y] = at(k.land, side, CRANE_GAUGE_M / 2);
    box(red, x, y, 12, 1.2, CRANE_GAUGE_M, 1.6); // sill beam
    box(red, x, y, H - 3, 1.4, CRANE_GAUGE_M + 2, 2.2); // portal beam
  }
  for (const p of [k.land, k.water]) box(red, p[0], p[1], H - 3, 17.6, 1.4, 2.2);
  // Boom: from the backreach over the legs out to the tip.
  const back = Math.hypot(k.back[0] - k.water[0], k.back[1] - k.water[1]);
  const len = back + vl;
  const [bx, by] = at(k.water, 0, (vl - back) / 2);
  box(red, bx, by, H, 4, len, 3);
  // A-frame above the landside legs.
  const [fx, fy] = at(k.land, 0, 3);
  for (const side of [-6, 6]) {
    const [x, y] = [fx + a[0] * side, fy + a[1] * side];
    box(red, x, y, H + 3, 1.2, 1.2, 18);
  }
  box(red, fx, fy, H + 20, 13, 1.4, 1.4);
  // Machinery house on the backreach, trolley on the boom.
  const [hx, hy] = at(k.back, 0, 6);
  box(white, hx, hy, H + 3, 10, 11, 5);
  const [tx, ty] = at(k.water, 0, 18);
  box(white, tx, ty, H - 2.5, 5, 6, 2.5);
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [];
  for (const p of parts) {
    const g = p.toNonIndexed();
    pos.push(...(g.getAttribute("position").array as Float32Array));
    nor.push(...(g.getAttribute("normal").array as Float32Array));
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  return out;
}

function mesh(pos: number[], color: number, opacity = 1): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace), transparent: opacity < 1, opacity });
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

function polys(rings: Ring[], z: number): number[] {
  const out: number[] = [];
  for (const ring of rings) {
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) for (const k of t) out.push(ring[k][0], ring[k][1], z);
  }
  return out;
}

function strip(a: P2, b: P2, hw: number, z: number, out: number[]): void {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = (-(b[1] - a[1]) / L) * hw, ny = ((b[0] - a[0]) / L) * hw;
  out.push(a[0] - nx, a[1] - ny, z, b[0] - nx, b[1] - ny, z, b[0] + nx, b[1] + ny, z);
  out.push(a[0] - nx, a[1] - ny, z, b[0] + nx, b[1] + ny, z, a[0] + nx, a[1] + ny, z);
}

function rect(c: P2, hx: number, hy: number, z: number, out: number[]): void {
  out.push(c[0] - hx, c[1] - hy, z, c[0] + hx, c[1] - hy, z, c[0] + hx, c[1] + hy, z);
  out.push(c[0] - hx, c[1] - hy, z, c[0] + hx, c[1] + hy, z, c[0] - hx, c[1] + hy, z);
}
