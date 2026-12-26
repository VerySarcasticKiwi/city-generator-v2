/** Railway and airport, drawn flat on the ground for both views.
 *
 * Railway: a grass right-of-way, a ballast bed and, when zoomed in, sleepers and two steel rails at
 * standard gauge. Where an arterial crosses at grade the rails are drawn over the road surface.
 * Airport: runway with FAA markings (threshold stripes, aiming points, centreline 120 ft dashes and
 * 80 ft gaps, edge stripes), taxiways with yellow centrelines, apron and car park. */

import * as THREE from "three";
import type { Transport } from "../gen/special/transport";
import type { Airport } from "../gen/special/airport";
import { RAIL_GAUGE_M } from "../gen/special/rail";
import type { P2, Ring } from "../gen/geom";

/** Rails and sleepers show below this many metres per pixel. */
export const RAIL_DETAIL_MAX_MPP = 0.8;

const C = {
  row: 0xc7c4a8,
  ballast: 0x8c857b,
  bridge: 0x77736e,
  sleeper: 0x5b4a3c,
  rail: 0x3e3f42,
  railFar: 0x55524e,
  platform: 0xd2cdc2,
  plaza: 0xa9a7a2,
  airfield: 0xb8c495, dryField: 0xcdc692,
  runway: 0x3b3d40,
  taxiway: 0x494b4e,
  apron: 0xbcb8af,
  parking: 0x5a5c5f,
  mown: 0x9fc27a,
  paving: 0xcfc6b6,
  white: 0xf4f4f0,
  yellow: 0xe8b923,
};

const Z = { row: 0.07, airfield: 0.07, yard: 0.1, ballast: 0.12, plaza: 0.1, apron: 0.12, platform: 0.15, pave: 0.14, mark: 0.16, sleeper: 0.17, rail: 0.19, crossingRail: 0.47 };

/** `detail` (rails, sleepers, taxiway lines) shows zoomed in; `far` (a single dark track line) out.
 * `off` marks the steps of the main line to leave out because the 2.5D view draws them as bridges. */
export function buildTransportLayer(tr: Transport, off: boolean[] = [], dry = false): { group: THREE.Group; detail: THREE.Group; far: THREE.Group } {
  const group = new THREE.Group(), detail = new THREE.Group(), far = new THREE.Group();
  const buf = new Map<string, { color: number; pos: number[]; detail: boolean | "far" }>();
  const out = (key: string, color: number, isDetail: boolean | "far" = false) => {
    let b = buf.get(key);
    if (!b) buf.set(key, (b = { color, pos: [], detail: isDetail }));
    return b.pos;
  };

  if (tr.rail) {
    const r = tr.rail;
    const main: P2[] = r.main.map((p) => [p.x, p.y]);
    ribbon(main, 12, Z.row, out("row", C.row));
    const onGround = stretches(main, off);
    const bridgeRuns: P2[][] = [];
    let run: P2[] | null = null;
    r.main.forEach((p, k) => {
      if (p.bridge) {
        if (!run) bridgeRuns.push((run = [[p.x, p.y]]));
        const q = r.main[k + 1];
        run.push([q.x, q.y]);
      } else run = null;
    });
    for (const l of onGround) ribbon(l, 2.6, Z.ballast, out("ballast", C.ballast));
    if (!off.length) for (const b of bridgeRuns) ribbon(b, 3.2, Z.ballast + 0.005, out("bridge", C.bridge));
    if (r.yard) polygon(r.yard, Z.yard, out("yard", C.ballast));
    for (const s of r.sidings) ribbon(s, 2.2, Z.ballast, out("ballast", C.ballast));
    if (r.station) {
      polygon(r.station.plaza, Z.plaza, out("plaza", r.station.across ? C.paving : C.plaza));
      for (const p of [r.station.platform, ...(r.station.across ?? [])]) polygon(p, Z.platform, out("platform", C.platform));
    }
    for (const line of [...onGround, ...r.sidings]) {
      ribbon(line, 0.9, Z.rail - 0.01, out("railFar", C.railFar, "far"));
      sleepers(line, out("sleeper", C.sleeper, true));
      const g = RAIL_GAUGE_M / 2 + 0.036;
      for (const side of [g, -g]) ribbon(offset(line, side), 0.036, Z.rail, out("rail", C.rail, true));
    }
    // Level crossings and bridges over a road: rails over the road surface for 30 m either side of
    // the crossing point.
    for (const c of r.crossings) {
      if (c.kind === "overpass" || (off.length && c.kind === "underpass")) continue;
      const near = main.filter((p) => Math.hypot(p[0] - c.x, p[1] - c.y) < 30);
      if (near.length < 2) continue;
      const g = RAIL_GAUGE_M / 2 + 0.036;
      for (const side of [g, -g]) ribbon(offset(near, side), 0.036, Z.crossingRail, out("rail", C.rail, true));
      // Panels between the rails at a level crossing; the whole deck where the line bridges the road.
      if (c.kind === "level") ribbon(near, 1.4, Z.crossingRail - 0.005, out("crossingPanel", C.ballast, true));
      else ribbon(near, 3.2, Z.crossingRail - 0.005, out("bridge", C.bridge));
    }
  }
  if (tr.airport) airportMarks(tr.airport, dry, out);

  for (const { color, pos, detail: isDetail } of buf.values()) {
    if (!pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace) }));
    m.receiveShadow = true;
    (isDetail === "far" ? far : isDetail ? detail : group).add(m);
  }
  group.add(detail, far);
  return { group, detail, far };
}

/** The pieces of a line left when the steps marked in `off` are taken out. */
function stretches(line: P2[], off: boolean[]): P2[][] {
  const out: P2[][] = [[]];
  line.forEach((p, k) => {
    out[out.length - 1].push(p);
    if (off[k] && k + 1 < line.length) out.push([]);
  });
  return out.filter((l) => l.length > 1);
}

function airportMarks(a: Airport, dry: boolean, out: (key: string, color: number, isDetail?: boolean | "far") => number[]): void {
  polygon(a.site, Z.airfield, out("airfield", dry ? C.dryField : C.airfield));
  polygon(a.apron, Z.apron, out("apron", C.apron));
  polygon(a.parking, Z.apron, out("parking", C.parking));
  if (a.grass) { grassStrip(a, out); return; }
  polygon(a.runway, Z.pave, out("runway", C.runway));
  polygon(a.taxiway, Z.pave, out("taxiway", C.taxiway));
  for (const l of a.links) polygon(l, Z.pave, out("taxiway", C.taxiway));

  const [A, B] = a.axis;
  const L = a.lengthM, hw = a.widthM / 2;
  const u: P2 = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], v: P2 = [-u[1], u[0]];
  const at = (s: number, t: number): P2 => [A[0] + u[0] * s + v[0] * t, A[1] + u[1] * s + v[1] * t];
  const box = (s0: number, s1: number, t0: number, t1: number) => polygon([at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)], Z.mark, out("white", C.white));
  // Edge stripes, 0.9 m.
  box(0, L, hw - 1.2, hw - 0.3);
  box(0, L, -hw + 0.3, -hw + 1.2);
  for (const [s0, dir] of [[0, 1], [L, -1]] as const) {
    // Threshold: 1.75 m stripes, 45 m long, 6 m in from the end; 12 for a 45 m runway, 8 for 30 m.
    const n = a.widthM >= 45 ? 12 : 8;
    const pitch = (a.widthM - 6) / n;
    for (let k = 0; k < n; k++) {
      const t0 = -hw + 3 + k * pitch + (pitch - 1.75) / 2;
      box(s0 + dir * 6, s0 + dir * 51, t0, t0 + 1.75);
    }
    // Aiming point markings: 9 m wide bars, 45 m long, about 310 m from the threshold.
    const ap = a.lengthM >= 2000 ? 310 : 250;
    for (const side of [1, -1]) {
      const t0 = side * 5.5, t1 = side * (5.5 + (a.widthM >= 45 ? 9 : 6));
      box(s0 + dir * ap, s0 + dir * (ap + 45), Math.min(t0, t1), Math.max(t0, t1));
    }
  }
  // Centreline: 36 m stripes with 24 m gaps between the thresholds' ends.
  for (let s = 70; s + 36 < L - 70; s += 60) box(s, s + 36, -0.45, 0.45);

  // Taxiway centrelines (yellow, 0.15 m), shown only when zoomed in.
  const yellow = out("yellow", C.yellow, true);
  for (const ring of [a.taxiway, ...a.links]) {
    const e0 = Math.hypot(ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]);
    const e1 = Math.hypot(ring[2][0] - ring[1][0], ring[2][1] - ring[1][1]);
    const mid = (p: P2, q: P2): P2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const line = e0 >= e1 ? [mid(ring[0], ring[3]), mid(ring[1], ring[2])] : [mid(ring[0], ring[1]), mid(ring[2], ring[3])];
    ribbon(line, 0.08, Z.mark, yellow);
  }
}

/** A mown strip with white corner and side markers, and a mown way to the apron. */
function grassStrip(a: Airport, out: (key: string, color: number) => number[]): void {
  for (const r of [a.taxiway, ...a.links, a.runway]) polygon(r, Z.pave, out("mown", C.mown));
  const [A, B] = a.axis, L = a.lengthM, hw = a.widthM / 2;
  const u: P2 = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], v: P2 = [-u[1], u[0]];
  const box = (s0: number, s1: number, t0: number, t1: number) => polygon([[s0, t0], [s1, t0], [s1, t1], [s0, t1]].map(([s, t]): P2 => [A[0] + u[0] * s + v[0] * t, A[1] + u[1] * s + v[1] * t]), Z.mark, out("white", C.white));
  for (let s = 0; s <= L; s += 90) for (const side of [-hw, hw - 1]) box(Math.min(s, L - 6), Math.min(s, L - 6) + 6, side, side + 1);
  for (const s of [0, L - 1]) box(s, s + 1, -hw, hw);
}

/** Ties every 0.6 m (about 3,250 per mile, standard North American spacing), 2.6 m long. */
function sleepers(line: P2[], out: number[]): void {
  let carry = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const u: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n: P2 = [-u[1], u[0]];
    let s = carry;
    for (; s < L; s += 0.6) {
      const c: P2 = [a[0] + u[0] * s, a[1] + u[1] * s];
      quad(out, Z.sleeper, [
        [c[0] - u[0] * 0.12 - n[0] * 1.3, c[1] - u[1] * 0.12 - n[1] * 1.3],
        [c[0] + u[0] * 0.12 - n[0] * 1.3, c[1] + u[1] * 0.12 - n[1] * 1.3],
        [c[0] + u[0] * 0.12 + n[0] * 1.3, c[1] + u[1] * 0.12 + n[1] * 1.3],
        [c[0] - u[0] * 0.12 + n[0] * 1.3, c[1] - u[1] * 0.12 + n[1] * 1.3],
      ]);
    }
    carry = s - L;
  }
}

function offset(line: P2[], d: number): P2[] {
  return line.map((p, k) => {
    const a = line[Math.max(0, k - 1)], b = line[Math.min(line.length - 1, k + 1)];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] - ((b[1] - a[1]) / L) * d, p[1] + ((b[0] - a[0]) / L) * d] as P2;
  });
}

function quad(out: number[], z: number, r: P2[]): void {
  const [a, b, c, d] = r;
  out.push(a[0], a[1], z, b[0], b[1], z, c[0], c[1], z, a[0], a[1], z, c[0], c[1], z, d[0], d[1], z);
}

function polygon(ring: Ring, z: number, out: number[]): void {
  const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
  for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) for (const k of t) out.push(ring[k][0], ring[k][1], z);
}

/** Strip of half-width hw along a polyline with mitred joints (lines here bend gently). */
function ribbon(line: P2[], hw: number, z: number, out: number[]): void {
  if (line.length < 2) return;
  const l = offset(line, hw), r = offset(line, -hw);
  for (let i = 0; i + 1 < line.length; i++) quad(out, z, [r[i], r[i + 1], l[i + 1], l[i]]);
}
