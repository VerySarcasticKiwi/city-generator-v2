/** Bridges of the 2.5D view: where a road or the railway leaves the ground (over water, a valley,
 * another road or the tracks) it is carried on a deck at its true height, with parapets, edge
 * beams and piers. Everywhere else roads and tracks lie on the ground itself. */

import * as THREE from "three";
import type { P2 } from "../gen/geom";
import { zFor } from "../gen/roads/graph";
import { RAIL_GAUGE_M, type Rail } from "../gen/special/rail";
import { OVERPASS_M } from "../gen/roads/elevation";
import type { RoadNetwork } from "../gen/types";
import { sectionOf } from "./roads/crossSections";
import type { RoadOptions, Span, Way } from "./roads/geometry";
import type { Surface } from "./surface";

/** A road this far above the ground is on a bridge, m. */
const OFF_GROUND_M = 1.2;
/** A deck runs on past that until it is this close to the ground, or for this long, m. */
const ABUTMENT_M = 0.3, ABUTMENT_REACH_M = 15;
/** A deck reaches this much farther, m, where the road below passes under it at an angle. */
const SKEW_REACH_M = 60;
/** Until neither side of the road above sags more than this, m. */
const SAG_M = 0.5;
const SAMPLE_M = 5;
/** Where across a road its height above the ground is taken, in half widths from the middle. */
const ACROSS = [-0.95, -0.6, -0.3, 0, 0.3, 0.6, 0.95];
/** Bridges closer together than this are one, m. */
const JOIN_M = 12;
/** Pier spacing, and the height from which piers show, m. */
const PIER_EVERY_M = 30, PIER_FROM_M = 3.5;
const BEAM_M = 1.5;
const HASH_M = 40;
/** Where one highway bridges another it climbs over this distance either side, m. */
const CLIMB_M = 130;

/** The stretches where `height` (above the ground, at distance s) shows a bridge is needed. `edge` is the
 * height at whichever side of the road is highest above the ground: a bridge ends only where both are down. */
export function bridgeSpans(length: number, height: (s: number) => number, bridge: (s: number) => boolean, edge = height): Span[] {
  const n = Math.max(1, Math.ceil(length / SAMPLE_M)), at = (k: number) => (k / n) * length;
  const out: Span[] = [];
  for (let k = 0; k <= n; k++) {
    if (!bridge(at(k)) && height(at(k)) < OFF_GROUND_M) continue;
    let a = k;
    while (k < n && (bridge(at(k + 1)) || height(at(k + 1)) >= OFF_GROUND_M)) k++;
    let b = k;
    const reach = Math.ceil(ABUTMENT_REACH_M / SAMPLE_M), skew = Math.ceil(SKEW_REACH_M / SAMPLE_M);
    for (let q = 0; q < skew && a > 0 && edge(at(a)) > SAG_M; q++) a--;
    for (let q = 0; q < skew && b < n && edge(at(b)) > SAG_M; q++) b++;
    for (let q = 0; q < reach && a > 0 && edge(at(a)) > ABUTMENT_M; q++) a--;
    for (let q = 0; q < reach && b < n && edge(at(b)) > ABUTMENT_M; q++) b++;
    if (a === b) { a = Math.max(0, a - 1); b = Math.min(n, b + 1); }
    const last = out[out.length - 1];
    if (last && at(a) - last.to < JOIN_M) last.to = Math.max(last.to, at(b));
    else out.push({ from: at(a), to: at(b) });
  }
  return out;
}

interface Profile {
  s: number[];
  z: number[];
  spans: Span[];
}

/** What the road geometry needs to put bridges in the air (see RoadOptions). */
export class RoadLevels {
  private profiles = new Map<Way, Profile>();
  private decks: Map<string, { x: number; y: number; z: number; half: number }[]> | null = null;

  /** `wet` tells where a road needs a bridge however low it runs. */
  constructor(private net: RoadNetwork, private ground: Surface, private wet: (x: number, y: number) => boolean) {}

  readonly options: RoadOptions = {
    spans: (w) => this.profile(w).spans,
    deckZ: (w, s, p) => Math.max(this.height(w, s), this.ground.at(p[0], p[1])) + 0.12,
  };

  /** Height of the roadway at a distance along a way. */
  height(w: Way, s: number): number {
    const p = this.profile(w);
    let k = 0;
    while (k + 2 < p.s.length && p.s[k + 1] < s) k++;
    const u = Math.min(1, Math.max(0, (s - p.s[k]) / (p.s[k + 1] - p.s[k] || 1)));
    return p.z[k] + u * (p.z[k + 1] - p.z[k]);
  }

  /** Height of the roadway above the ground, m: the most over the points `across` its width (in half
   * widths). A road that passes under at an angle cuts the ground away under one side first. */
  private clearance(w: Way, d: number, across: number[]): number {
    const { s } = this.profile(w);
    let k = 0;
    while (k + 2 < s.length && s[k + 1] < d) k++;
    const L = s[k + 1] - s[k] || 1, u = (d - s[k]) / L, a = w.pts[k], b = w.pts[k + 1];
    const c: P2 = [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])], n: P2 = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
    const half = sectionOf(w, !!this.net.euro).halfOuter, z = this.height(w, d);
    let most = -Infinity;
    for (const f of across) most = Math.max(most, z - this.ground.at(c[0] + n[0] * half * f, c[1] + n[1] * half * f));
    return most;
  }

  private profile(w: Way): Profile {
    let p = this.profiles.get(w);
    if (p) return p;
    const { nodes, edges } = this.net;
    const s = [0], z = w.nodes.map((n) => zFor(nodes[n], w.cls));
    for (let k = 1; k < w.pts.length; k++) s.push(s[k - 1] + Math.hypot(w.pts[k][0] - w.pts[k - 1][0], w.pts[k][1] - w.pts[k - 1][1]));
    if (w.lift) {
      // The upper of two crossing highways climbs over the lower one.
      const over = new Set<number>();
      const highways = new Map<number, number>();
      for (const e of edges) if (e.cls === "highway") for (const n of [e.a, e.b]) highways.set(n, (highways.get(n) ?? 0) + 1);
      w.nodes.forEach((n, k) => { if (nodes[n].overpass && highways.get(n) === 4) over.add(k); });
      const base = [...z];
      for (const c of over) z.forEach((_, k) => { z[k] = Math.max(z[k], base[k] + OVERPASS_M * Math.max(0, 1 - Math.max(0, Math.abs(s[k] - s[c]) - 25) / CLIMB_M)); });
    }
    p = { s, z, spans: [] };
    this.profiles.set(w, p);
    const seg = (d: number) => { let k = 0; while (k + 2 < s.length && s[k + 1] < d) k++; return k; };
    const point = (d: number): P2 => {
      const k = seg(d), u = (d - s[k]) / (s[k + 1] - s[k] || 1), a = w.pts[k], b = w.pts[k + 1];
      return [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])];
    };
    // (Beside a hill street the ground often drops away towards the next street. That is no bridge.)
    const edge = (d: number) => this.clearance(w, d, ACROSS), middle = (d: number) => this.clearance(w, d, [0]);
    p.spans = bridgeSpans(w.lengthM, w.cls === "highway" ? edge : middle, (d) => w.bridge[seg(d)] && this.wet(...point(d)), edge);
    return p;
  }

  /** The bridge deck over a point: its height there and half its width, or null. */
  deckAt(x: number, y: number): { z: number; half: number } | null {
    if (!this.decks) {
      this.decks = new Map();
      for (const [w, p] of this.profiles) for (const span of p.spans) {
        const half = sectionOf(w, !!this.net.euro).halfOuter;
        for (let s = span.from; s <= span.to; s += SAMPLE_M) {
          let k = 0;
          while (k + 2 < p.s.length && p.s[k + 1] < s) k++;
          const u = (s - p.s[k]) / (p.s[k + 1] - p.s[k] || 1), a = w.pts[k], b = w.pts[k + 1];
          const c = { x: a[0] + u * (b[0] - a[0]), y: a[1] + u * (b[1] - a[1]), z: this.height(w, s), half };
          const key = `${Math.floor(c.x / HASH_M)},${Math.floor(c.y / HASH_M)}`;
          this.decks.set(key, [...(this.decks.get(key) ?? []), c]);
        }
      }
    }
    const i = Math.floor(x / HASH_M), j = Math.floor(y / HASH_M);
    let best = null, bd = Infinity;
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) for (const c of this.decks.get(`${a},${b}`) ?? []) {
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bd && d < c.half + 2) { bd = d; best = c; }
    }
    return best;
  }

  /** Piers under every bridge, clear of whatever passes below. */
  piers(ways: Way[], rail: Rail | null, out: number[]): void {
    const below: P2[] = this.net.nodes.filter((n) => n.overpass).map((n) => [n.x, n.y]);
    for (const c of rail?.crossings ?? []) below.push([c.x, c.y]);
    for (const w of ways) {
      const p = this.profile(w), half = sectionOf(w, !!this.net.euro).halfOuter;
      for (const span of p.spans) {
        const n = Math.round((span.to - span.from) / PIER_EVERY_M);
        for (let i = 1; i < n; i++) {
          const s = span.from + ((span.to - span.from) * i) / n;
          let k = 0;
          while (k + 2 < p.s.length && p.s[k + 1] < s) k++;
          const a = w.pts[k], b = w.pts[k + 1], L = p.s[k + 1] - p.s[k] || 1, u = (s - p.s[k]) / L;
          const c: P2 = [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])];
          if (below.some((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 24)) continue;
          pier(c, [(b[0] - a[0]) / L, (b[1] - a[1]) / L], half * 0.65, this.height(w, s) - BEAM_M, this.ground.at(c[0], c[1]), out);
        }
      }
    }
  }
}

/** A wall pier across the bridge: 1.4 m thick, from just under the ground to the beams. */
function pier(c: P2, dir: P2, half: number, top: number, ground: number, out: number[]): void {
  if (top + BEAM_M - ground < PIER_FROM_M) return;
  const n: P2 = [-dir[1], dir[0]], t = 0.7, z0 = ground - 1;
  const q = ([[-t, -half], [t, -half], [t, half], [-t, half]] as P2[]).map(([a, b]): P2 => [c[0] + dir[0] * a + n[0] * b, c[1] + dir[1] * a + n[1] * b]);
  for (let k = 0; k < 4; k++) {
    const a = q[k], b = q[(k + 1) % 4];
    out.push(a[0], a[1], z0, b[0], b[1], z0, b[0], b[1], top, a[0], a[1], z0, b[0], b[1], top, a[0], a[1], top);
  }
}

/** Per step of the main line: carried on a bridge. */
export function railOffGround(rail: Rail, ground: Surface): boolean[] {
  const m = rail.main;
  const off = m.map((p, k) => {
    const q = m[k + 1];
    if (!q) return false;
    if (p.bridge) return true;
    for (const u of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      if (p.z + u * (q.z - p.z) - ground.at(p.x + u * (q.x - p.x), p.y + u * (q.y - p.y)) > OFF_GROUND_M) return true;
    }
    return false;
  });
  return off;
}

const C = { ballast: 0x8c857b, sleeper: 0x5b4a3c, rail: 0x3e3f42 };

/** The railway's bridges: a ballasted deck between low side beams, on piers. */
export function buildRailDecks(rail: Rail, off: boolean[], ground: Surface): { track: THREE.Group; concrete: number[] } {
  const track = new THREE.Group(), concrete: number[] = [];
  const pos: Record<keyof typeof C, number[]> = { ballast: [], sleeper: [], rail: [] };
  const m = rail.main, HALF = 2.9;
  const normal = (k: number): P2 => {
    const a = m[Math.max(0, k - 1)], b = m[Math.min(m.length - 1, k + 1)], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return [-(b.y - a.y) / L, (b.x - a.x) / L];
  };
  let run = 0;
  for (let k = 0; k + 1 < m.length; k++) {
    if (!off[k]) { run = 0; continue; }
    const p = m[k], q = m[k + 1], n0 = normal(k), n1 = normal(k + 1);
    const v = (end: 0 | 1, o: number, up: number): [number, number, number] => (end ? [q.x + n1[0] * o, q.y + n1[1] * o, q.z + up] : [p.x + n0[0] * o, p.y + n0[1] * o, p.z + up]);
    const face = (to: number[], a: number[], b: number[], c: number[], d: number[]) => to.push(...a, ...b, ...c, ...a, ...c, ...d);
    const flat = (to: number[], o1: number, o2: number, up: number) => face(to, v(0, o1, up), v(1, o1, up), v(1, o2, up), v(0, o2, up));
    flat(pos.ballast, -HALF, HALF, 0);
    for (const s of [1, -1]) {
      const g = s * (RAIL_GAUGE_M / 2 + 0.036);
      flat(pos.rail, g - 0.036, g + 0.036, 0.16);
      const e = s * (HALF + 0.4);
      face(concrete, v(0, e, -1.8), v(1, e, -1.8), v(1, e, 0.5), v(0, e, 0.5));
      flat(concrete, Math.min(s * HALF, e), Math.max(s * HALF, e), 0.5);
      face(concrete, v(0, s * HALF, 0), v(1, s * HALF, 0), v(1, s * HALF, 0.5), v(0, s * HALF, 0.5));
    }
    const L = Math.hypot(q.x - p.x, q.y - p.y) || 1, d: P2 = [(q.x - p.x) / L, (q.y - p.y) / L], n: P2 = [-d[1], d[0]];
    for (let s = 0; s < L; s += 0.6) {
      const c: P2 = [p.x + d[0] * s, p.y + d[1] * s], z = p.z + ((q.z - p.z) * s) / L + 0.08;
      const at = (a: number, b: number) => [c[0] + d[0] * a + n[0] * b, c[1] + d[1] * a + n[1] * b, z];
      face(pos.sleeper, at(-0.12, -1.3), at(0.12, -1.3), at(0.12, 1.3), at(-0.12, 1.3));
    }
    // A pier at every other step, unless something passes under it.
    if (run++ % 2 === 1 && !rail.crossings.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 20)) pier([p.x, p.y], d, 2.2, p.z - 1.8, ground.at(p.x, p.y), concrete);
  }
  for (const key of Object.keys(pos) as (keyof typeof C)[]) {
    if (!pos[key].length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos[key], 3));
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(C[key], THREE.SRGBColorSpace) }));
    mesh.castShadow = key === "ballast";
    mesh.name = key;
    track.add(mesh);
  }
  return { track, concrete };
}
