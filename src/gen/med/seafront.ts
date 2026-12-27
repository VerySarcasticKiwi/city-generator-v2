/** The seafront of a Mediterranean city: the city runs along its shore, with a street and a promenade
 * behind the beach.
 *
 * Measured on the shores of eight towns (Benidorm, Nice, Alicante, Fuengirola, Cagnes, Larnaca, Chania,
 * Rethymno): the first road runs 50 to 75 m from the water, the strip in front of it is nearly empty
 * (5 to 15% built on), and the land behind it is as full as anywhere in the city. */

import { pointInRing, type Building } from "../buildings";
import * as clip from "../clip";
import { boundsOf, disc, nearerThan, openRing, ringArea, strip, type P2, type Ring } from "../geom";
import type { Rng } from "../rng";
import { specsOf } from "../roads/classes";
import { isLimitedAccess } from "../roads/interchanges";
import type { Beach, Promenade } from "../special/waterfront";
import { boxBlur, distanceTransform } from "../raster";
import { addFrontage, type StreetCtx } from "../roads/local";
import type { Pt, RoadGraph } from "../roads/graph";
import { resample } from "../roads/route";
import { WATER, type Terrain } from "../terrain";
import { traceCells } from "../waterOutline";
import { M } from "../dmath";
import { ZONE } from "../zoning";

/** What the land by the shore is for: hotels, the first row behind the beach (hotels, restaurants and
 * flats), or the beach itself, up to the seafront street. */
export const SHORE = { none: 0, hotels: 1, front: 2, beach: 3 } as const;
export interface Shore { on: Uint8Array; cols: number; rows: number; cellM: number }

/** From the water to the middle of the seafront street, m. */
export const BEACH_M = 52;
/** Depth of the first row behind it, m. */
export const FRONT_M = 85;
/** Lakes smaller than this have no seafront, m². */
const LAKE_MIN_M2 = 120_000;
/** The city takes the land this near the shore, and all of a gap to the shore no wider than this, m. */
const SHORE_CITY_M = 330, GAP_M = 850;
/** Too steep to build on by the shore. */
const STEEP = 0.24;

export function shoreAt(s: Shore | undefined, x: number, y: number): number {
  return s ? s.on[Math.min(s.rows - 1, Math.max(0, Math.floor(y / s.cellM))) * s.cols + Math.min(s.cols - 1, Math.max(0, Math.floor(x / s.cellM)))] : SHORE.none;
}

/** Distance to the sea or a lake of some size, m (Infinity without one). */
export function shoreDistance(t: Terrain): Float32Array {
  const { cols, rows, cellM, water } = t, n = cols * rows;
  const open = Uint8Array.from(water, (w) => (w === WATER.sea ? 1 : 0)), seen = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    if (water[s] !== WATER.lake || seen[s]) continue;
    const lake = [s];
    seen[s] = 1;
    for (let q = 0; q < lake.length; q++) {
      const k = lake[q], i = k % cols;
      for (const m of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, k - cols, k + cols]) if (m >= 0 && m < n && !seen[m] && water[m] === WATER.lake) { seen[m] = 1; lake.push(m); }
    }
    if (lake.length * cellM * cellM >= LAKE_MIN_M2) for (const k of lake) open[k] = 1;
  }
  return open.includes(1) ? distanceTransform((k) => open[k] === 1, cols, rows, cellM) : new Float32Array(n).fill(Infinity);
}

/** The city reaches its shore: farmland between it and the beach is built on, and the shore on both sides
 * of it, the farther the more hotels there are. False where there is no shore. */
export function reachShore(people: Float32Array, urban: number, t: Terrain, slope: Float32Array, resort: number): boolean {
  const { cols, rows, cellM, water } = t, toShore = shoreDistance(t);
  if (toShore[0] === Infinity) return false;
  const town = Uint8Array.from(people, (v) => (v >= urban ? 1 : 0));
  const toTown = distanceTransform((k) => town[k] === 1, cols, rows, cellM), along = 250 + 500 * resort;
  const add = Uint8Array.from(town, (v, k) => (!v && water[k] === WATER.land && slope[k] < STEEP && (toShore[k] + toTown[k] < GAP_M || (toShore[k] < SHORE_CITY_M && toTown[k] < along)) ? 1 : 0));
  // Without scraps: what is left between the old edge and the new one is built on too.
  const both = distanceTransform((k) => town[k] === 1 || add[k] === 1, cols, rows, cellM);
  const out = distanceTransform((k) => both[k] > 90, cols, rows, cellM);
  for (let k = 0; k < town.length; k++) if (water[k] === WATER.land && !town[k] && (add[k] || (out[k] > 90 && toShore[k] < GAP_M && slope[k] < STEEP))) people[k] = Math.max(people[k], 1.15 * urban);
  return true;
}

/** The railway keeps away from the shore where it can: what a metre of it costs there. */
export function railByShore(t: Terrain): (x: number, y: number) => number {
  const { cols, rows, cellM } = t, toShore = shoreDistance(t);
  return (x, y) => {
    const d = toShore[Math.min(rows - 1, Math.max(0, Math.floor(y / cellM))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(x / cellM)))];
    return d < SHORE_CITY_M ? 1 + 6 * (1 - d / SHORE_CITY_M) : 1;
  };
}

const BUILT = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.commercial]);

/** Sets the beach apart along the city's shore, and gives the land behind it to hotels a stretch at a
 * time, `wanted` (0 to 1) of the first row and less of the streets behind it. Where a main road runs
 * along the shore the beach ends there, and the first row stands across the road. No beach where it is
 * `closed` (beside a container port). */
export function zoneShore(zone: Uint8Array, t: Terrain, oldTown: Uint8Array, onMainRoad: (k: number) => boolean, wanted: number, patch: (x: number, y: number) => number, hotelsM: number, closed: (k: number) => boolean = () => false): Shore {
  const { cols, rows, cellM, water } = t, toShore = shoreDistance(t), on = new Uint8Array(cols * rows);
  const built = distanceTransform((k) => BUILT.has(zone[k]) && !oldTown[k] && toShore[k] >= BEACH_M && toShore[k] < BEACH_M + FRONT_M, cols, rows, cellM);
  // What can be walked to from the water without crossing a main road.
  const sand = new Uint8Array(on.length), queue: number[] = [];
  for (let k = 0; k < on.length; k++) if (water[k] === WATER.land && toShore[k] < 1.6 * cellM) { sand[k] = 1; queue.push(k); }
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q], i = k % cols;
    if (onMainRoad(k)) continue;
    for (const m of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, k - cols, k + cols]) if (m >= 0 && m < on.length && !sand[m] && water[m] === WATER.land && toShore[m] < BEACH_M) { sand[m] = 1; queue.push(m); }
  }
  for (let k = 0; k < on.length; k++) {
    if (water[k] !== WATER.land || oldTown[k] || closed(k) || toShore[k] > hotelsM || zone[k] === ZONE.transport) continue;
    if (sand[k]) {
      if (built[k] < BEACH_M + 25) { on[k] = SHORE.beach; zone[k] = ZONE.rural; }
      continue;
    }
    if (!BUILT.has(zone[k]) || zone[k] === ZONE.cbd || zone[k] === ZONE.commercial) continue;
    const front = toShore[k] < BEACH_M + FRONT_M;
    if (wanted <= 0 || patch(((k % cols) + 0.5) * cellM, (((k / cols) | 0) + 0.5) * cellM) > wanted - (front ? 0 : 0.25)) continue;
    zone[k] = ZONE.resHigh;
    on[k] = front ? SHORE.front : SHORE.hotels;
  }
  return { on, cols, rows, cellM };
}

/** The street behind the beach. */
export function laySeafront(ctx: StreetCtx, s: Shore | undefined): void {
  const { t, z } = ctx;
  if (!s || !s.on.includes(SHORE.beach)) return;
  const toShore = boxBlur(shoreDistance(t), t.cols, t.rows, 1);
  const cell = (x: number, y: number) => Math.min(t.rows - 1, Math.max(0, Math.floor(y / t.cellM))) * t.cols + Math.min(t.cols - 1, Math.max(0, Math.floor(x / t.cellM)));
  for (const ring of traceCells((k) => toShore[k] < BEACH_M, t.cols, t.rows, t.cellM, ctx.W, ctx.H).flat()) {
    const line = resample([...ring, ring[0]].map(([x, y]) => ({ x, y })), 25);
    if (line.length < 5) continue;
    // Water on the left, the city on the right.
    const inland = line.map((p, i): Pt => {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = M.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: p.x + (26 * (b.y - a.y)) / l, y: p.y - (26 * (b.x - a.x)) / l };
    });
    addFrontage(ctx, line, (k) => BUILT.has(z.zone[cell(inland[k].x, inland[k].y)]));
  }
}

/** The beach along the city, which no lot may reach into. */
export function beachGround(t: Terrain, s: Shore, w: number, h: number): P2[][] {
  const near = distanceTransform((k) => s.on[k] === SHORE.beach, t.cols, t.rows, t.cellM);
  return traceCells((k) => s.on[k] === SHORE.beach || (t.water[k] !== WATER.land && near[k] < 25), t.cols, t.rows, t.cellM, w, h).map((r) => r[0]);
}

/* ---------------- Between the street and the water ---------------- */

/** Width of the promenade on the sea side of the seafront street, m. */
export const WALK_M = 9;
/** Beach umbrellas: from one to the next along the shore and towards it, m, and how near the water. */
const ALONG_M = 4.4, ROW_M = 4.6, WATERLINE_M = 7;

/** The two beds under a beach umbrella; `hue` tells one hirer's from the next. */
export interface Sunbed { x: number; y: number; angle: number; hue: number }
/** Tables under parasols on a deck. */
export interface Terrace { ring: Ring; parasols: P2[]; name?: string }
export interface Seafront { sunbeds: Sunbed[]; terraces: Terrace[] }

/** Seaside promenades: along every street with the beach on one side. The shore line of each runs along
 * the sand, with the sea on its left. */
export function seafrontWalks(g: RoadGraph, s: Shore, water: clip.Polygon[]): Promenade[] {
  const specs = specsOf(g), at = (v: number): P2 => [g.nodes[v].x, g.nodes[v].y];
  const next = new Map<number, { to: number; hw: number }>(), into = new Set<number>();
  for (const e of g.edges) {
    if (e.bridge || isLimitedAccess(e.cls)) continue;
    const a = at(e.a), b = at(e.b), l = M.hypot(b[0] - a[0], b[1] - a[1]), hw = specs[e.cls].rightOfWayM / 2;
    if (l < 1) continue;
    const n: P2 = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    const beach = (side: number) => [0.15, 0.5, 0.85].filter((f) => shoreAt(s, a[0] + (b[0] - a[0]) * f + side * n[0] * (hw + 12), a[1] + (b[1] - a[1]) * f + side * n[1] * (hw + 12)) === SHORE.beach).length;
    const left = beach(1), right = beach(-1);
    if (Math.max(left, right) < 2 || Math.min(left, right) > 0) continue;
    const [from, to] = left ? [e.a, e.b] : [e.b, e.a];
    if (next.has(from) || into.has(to)) continue;
    next.set(from, { to, hw });
    into.add(to);
  }
  const strips = (x0: number, y0: number, x1: number, y1: number): clip.Polygon[] => g.edgesNear(x0, y0, x1, y1).flatMap((k) => {
    const e = g.edges[k], hw = specs[e.cls].rightOfWayM / 2;
    return [strip(at(e.a), at(e.b), hw), disc(at(e.a), hw, 8), disc(at(e.b), hw, 8)].map((r): clip.Polygon => [[...r, r[0]]]);
  });
  const out: Promenade[] = [], done = new Set<number>();
  const starts = [...next.keys()].filter((v) => !into.has(v));
  for (const start of [...starts, ...next.keys()]) {
    if (done.has(start)) continue;
    const chain = [start];
    let hw = 0;
    for (let v = start, e = next.get(v); e && !done.has(v); v = e.to, e = next.get(v)) { done.add(v); chain.push(e.to); hw = Math.max(hw, e.hw); }
    const line = chain.map(at);
    if (line.slice(1).reduce((sum, p, i) => sum + M.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0) < 60) continue;
    const shore = beside(line, hw + WALK_M), ring = [...line, ...[...shore].reverse()];
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    const near = strips(Math.min(...xs) - 5, Math.min(...ys) - 5, Math.max(...xs) + 5, Math.max(...ys) + 5);
    const paved = clip.difference(clip.union([[...ring, ring[0]]]), ...near, ...water);
    let first = true;
    for (const poly of paved) {
      const r = openRing(poly[0] as Ring), areaM2 = Math.abs(ringArea(r));
      if (r.length < 3 || areaM2 < 150 || poly.length > 1) continue;
      out.push({ ring: r, areaM2, shore: first ? shore : [], seaside: true });
      first = false;
    }
  }
  return out;
}

/** The line `off` metres to the left of a line. */
function beside(line: P2[], off: number): P2[] {
  const n = line.slice(1).map((b, i): P2 => { const a = line[i], l = M.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; });
  return line.map((p, i): P2 => {
    const a = n[Math.max(0, i - 1)], b = n[Math.min(n.length - 1, i)], l = M.hypot(a[0] + b[0], a[1] + b[1]) || 1;
    const m: P2 = [(a[0] + b[0]) / l, (a[1] + b[1]) / l], k = off / Math.max(0.6, m[0] * a[0] + m[1] * a[1]);
    return [p[0] + m[0] * k, p[1] + m[1] * k];
  });
}

/** Beach bars, rows of umbrellas and the tables of the restaurants across the street, the more the more
 * hotels there are. */
export function dressSeafront(walks: Promenade[], beaches: Beach[], built: (x: number, y: number) => boolean, resort: number, rng: Rng): Seafront & { bars: Building[] } {
  const sunbeds: Sunbed[] = [], terraces: Terrace[] = [], bars: Building[] = [];
  const boxes = beaches.map((b) => boundsOf(b.ring));
  const onSand = (p: P2) => beaches.some((b, i) => p[0] > boxes[i][0] && p[1] > boxes[i][1] && p[0] < boxes[i][2] && p[1] < boxes[i][3] && pointInRing(p, b.ring) && !b.holes.some((h) => pointInRing(p, h)));
  // (Where the shore bends inwards the rows would run into each other.)
  const near = new Map<string, P2[]>(), key = (p: P2, a = 0, b = 0) => `${Math.floor(p[0] / 4) + a},${Math.floor(p[1] / 4) + b}`;
  const free = (p: P2) => {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (near.get(key(p, a, b))?.some((q) => M.hypot(p[0] - q[0], p[1] - q[1]) < 3.4)) return false;
    return true;
  };
  for (const w of walks) {
    const line = w.shore;
    if (line.length < 2 || resort <= 0) continue;
    const from = [0];
    for (let k = 1; k < line.length; k++) from.push(from[k - 1] + M.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
    const long = from[from.length - 1];
    /** A point `s` along the walk and `t` out to sea from it, and the direction of the walk there. */
    const place = (s: number, t: number): { p: P2; u: P2 } => {
      let k = 1;
      while (k < line.length - 1 && from[k] < s) k++;
      const a = line[k - 1], l = from[k] - from[k - 1] || 1, u: P2 = [(line[k][0] - a[0]) / l, (line[k][1] - a[1]) / l], d = s - from[k - 1];
      return { p: [a[0] + u[0] * d - u[1] * t, a[1] + u[1] * d + u[0] * t], u };
    };
    /** A box round s, from t0 to t1, square to the walk. */
    const box = (s: number, half: number, t0: number, t1: number): Ring => {
      const { p, u } = place(s, 0);
      return ([[-half, t0], [half, t0], [half, t1], [-half, t1]] as P2[]).map(([a, t]): P2 => [p[0] + u[0] * a - u[1] * t, p[1] + u[1] * a + u[0] * t]);
    };
    const tables = (s: number, half: number, t0: number, rows: number): P2[] => {
      const { p, u } = place(s, 0), n = Math.floor((2 * half - 1) / 2.7), all: P2[] = [];
      for (let r = 0; r < rows; r++) for (let k = 0; k < n; k++) { const a = (k - (n - 1) / 2) * 2.7, t = t0 + r * 2.4; all.push([p[0] + u[0] * a - u[1] * t, p[1] + u[1] * a + u[0] * t]); }
      return all;
    };
    // Restaurants set out their tables on the promenade.
    for (let s = rng.range(12, 40); s < long - 10; s += rng.range(26, 52)) {
      const half = rng.range(5, 9), u = rng.next(), deck = box(s, half, -0.5, -5), back = place(s, -38).p;
      if (u > 0.25 + 0.7 * resort || !built(back[0], back[1]) || !deck.every((q) => pointInRing(q, w.ring))) continue;
      terraces.push({ ring: deck.reverse(), parasols: tables(s, half, -3.9, 2) });
    }
    if (!w.seaside) continue;
    // Beach bars, a few minutes' walk from one to the next.
    const at: number[] = [], every = 330 - 200 * resort;
    for (let s = rng.range(25, 0.6 * every); s < long - 20;) {
      const half = rng.range(5.5, 8.5), deep = rng.range(6.5, 8.5), ring = box(s, half, 3, 3 + deep), deck = box(s, half + 1, 3.2 + deep, 9 + deep), hue = rng.next();
      if (![...ring, ...deck, ...box(s, half, 0, 15 + deep)].every(onSand)) { s += 14; continue; }
      at.push(s);
      const roof = hue < 0.6 ? "hip" as const : "flat" as const;
      bars.push({ outer: ring, kind: "restaurant", roof, floors: 1, heightM: 3.4, residents: 0, parcel: -1, zone: ZONE.rural, footprintM2: 2 * half * deep, wallHex: hue < 0.3 ? 0xf4f1e8 : hue < 0.75 ? 0xc79d6c : 0x7fb0b8, roofHex: roof === "hip" ? 0xcbb07a : 0xe9e2d2, ...(roof === "hip" ? { pitch: 0.55 } : {}) });
      terraces.push({ ring: deck, parasols: tables(s, half, 4.7 + deep, 2) });
      s += every * rng.range(0.7, 1.3);
    }
    // Umbrellas for hire, with open sand between one hirer and the next.
    for (let s = rng.range(5, 30); s < long - 8;) {
      const end = Math.min(long - 4, s + rng.range(35, 100)), hue = rng.int(0, 5), go = rng.next() < 0.35 + 0.6 * resort;
      for (; go && s < end; s += ALONG_M) for (let t = 12; t < 60; t += ROW_M) {
        const { p, u } = place(s, t);
        if (at.some((b) => Math.abs(b - s) < 13) && t < 24) continue;
        const q = place(s, t + WATERLINE_M).p;
        if (!onSand(p) || !onSand(q) || !free(p)) continue;
        near.set(key(p), [...(near.get(key(p)) ?? []), p]);
        sunbeds.push({ x: p[0], y: p[1], angle: M.atan2(u[0], -u[1]), hue });
      }
      s = Math.max(s, end) + rng.range(18, 70) * (1.35 - 0.7 * resort);
    }
  }
  // (Another walk's bar may stand among them, where two meet at a bend.)
  const clear = (u: Sunbed) => !bars.some((b) => Math.abs(b.outer[0][0] - u.x) < 30 && Math.abs(b.outer[0][1] - u.y) < 30 && (pointInRing([u.x, u.y], b.outer) || nearerThan([u.x, u.y], b.outer, 1.2)));
  return { sunbeds: sunbeds.filter(clear), terraces, bars };
}

/** Tables on a deck of four corners, a pair of rows along its longer side. */
export function tablesOn(deck: Ring): P2[] {
  const [a, b, , d] = deck, l = M.hypot(b[0] - a[0], b[1] - a[1]) || 1, m = M.hypot(d[0] - a[0], d[1] - a[1]) || 1, out: P2[] = [];
  const nx = Math.floor((l - 1) / 2.7), ny = Math.floor((m - 1) / 2.6);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const s = (i + 0.5) / nx, t = (j + 0.5) / ny;
    out.push([a[0] + (b[0] - a[0]) * s + (d[0] - a[0]) * t, a[1] + (b[1] - a[1]) * s + (d[1] - a[1]) * t]);
  }
  return out;
}
