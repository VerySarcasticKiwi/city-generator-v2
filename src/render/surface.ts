/** The ground of the 2.5D view, at true height: the natural terrain with the earthworks a city
 * needs. Roads and railways lie on their own graded profiles, in cuttings and on embankments;
 * large buildings and sports fields stand on levelled pads; the port is a flat quay; water lies
 * at its surface level.
 *
 * Heights sit on a regular grid (no wider than the terrain's cells) and are read back with `at`,
 * which follows the same triangles as the drawn mesh, so whatever stands on the ground touches
 * it. Pure geometry: it can be tested without a GPU. */

import { pointInRing } from "../gen/buildings";
import { distToSegment, ringCentroid, type P2, type Ring } from "../gen/geom";
import type { RoadClass } from "../gen/roads/classes";
import { heightAt, isWater, waterSurfaceAt } from "../gen/roads/field";
import { zFor } from "../gen/roads/graph";
import { WATER } from "../gen/terrain";
import type { City } from "../gen/types";
import { sectionOf } from "./roads/crossSections";

/** Finer than the terrain where the map is small enough to afford it. */
const FINE_BELOW_CELLS = 110_000;
/** An embankment or cutting slopes 1 in 2 back to the natural ground, but within this distance of
 * the road's edge (a retaining wall in tight places), m. Highways have wider land to do it in. */
const SLOPE_MAX_M = 14;
const HIGHWAY_SLOPE_MAX_M = 27;
/** Two claims further apart than this are different levels: the lower one is the ground there and
 * the upper one a bridge. */
const LEVELS_M = 2.5;
/** Highest embankment leading up to a bridge, m. */
const APPROACH_M = 3;
/** Buildings this large get a levelled pad, m². Smaller ones follow the slope on foundations. */
const PAD_MIN_M2 = 400;
/** The quay stands at least this far above the water, m. */
const QUAY_M = 2.5;

export interface Surface {
  /** Vertices per row and column, and their spacing. */
  nx: number;
  ny: number;
  dx: number;
  dy: number;
  /** Height per vertex, row-major from the south-west corner, metres. */
  z: Float32Array;
  min: number;
  max: number;
  /** Ground height at a point (outside the map: at the nearest edge). */
  at(x: number, y: number): number;
  /** Where a ray from above first meets the ground. */
  hit(origin: readonly [number, number, number], dir: readonly [number, number, number]): [number, number, number];
}

export function surfaceFrom(nx: number, ny: number, dx: number, dy: number, z: Float32Array): Surface {
  let min = Infinity, max = -Infinity;
  for (const v of z) { min = Math.min(min, v); max = Math.max(max, v); }
  const at = (x: number, y: number): number => {
    const fx = Math.min(nx - 1, Math.max(0, x / dx)), fy = Math.min(ny - 1, Math.max(0, y / dy));
    const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy));
    const u = fx - i, v = fy - j, k = j * nx + i;
    const a = z[k], b = z[k + 1], c = z[k + nx], d = z[k + nx + 1];
    // Each square is split along the diagonal from its south-west corner.
    return u >= v ? a + u * (b - a) + v * (d - b) : a + v * (c - a) + u * (d - c);
  };
  const hit: Surface["hit"] = (o, d) => {
    const p = (h: number): [number, number, number] => { const s = (h - o[2]) / d[2]; return [o[0] + d[0] * s, o[1] + d[1] * s, h]; };
    // Sideways movement of the ray per metre of height.
    const lean = Math.hypot(d[0], d[1]) / Math.max(1e-9, Math.abs(d[2]));
    const step = Math.max(0.25, Math.min(max - min + 1, Math.min(dx, dy) / 2 / Math.max(lean, 1e-6)));
    let hi = max + 0.01;
    for (let h = hi; ; h -= step) {
      const q = p(h);
      if (h > min && h > at(q[0], q[1])) { hi = h; continue; }
      let lo = h;
      for (let k = 0; k < 24; k++) {
        const m = (lo + hi) / 2, r = p(m);
        if (m > at(r[0], r[1])) hi = m; else lo = m;
      }
      return p(lo);
    }
  };
  return { nx, ny, dx, dy, z, min, max, at, hit };
}

/** What the roads, tracks and pads ask of the vertices. */
class Claims {
  /** Height wanted by the nearest claim that covers a vertex, and how near it is. */
  near: Float32Array;
  nearD: Float32Array;
  /** Lowest height wanted by any claim that covers it well (not just by its outer `margin`). */
  low: Float32Array;
  /** The strongest slope running past it (0 to 1), and the height it runs down from. */
  slopeW: Float32Array;
  slopeZ: Float32Array;

  constructor(private nx: number, private ny: number, private dx: number, private dy: number, private ground: Float32Array, private wet: Uint8Array, private margin: number) {
    const n = nx * ny;
    this.near = new Float32Array(n);
    this.nearD = new Float32Array(n).fill(Infinity);
    this.low = new Float32Array(n).fill(Infinity);
    this.slopeW = new Float32Array(n);
    this.slopeZ = new Float32Array(n);
  }

  /** A graded strip from a to b, `half` wide either side, with slopes up to `slopeMax` beyond. */
  strip(a: P2, b: P2, za: number, zb: number, half: number, slopeMax: number): void {
    const R = half + slopeMax, { nx, ny, dx, dy } = this;
    const i0 = Math.max(0, Math.ceil((Math.min(a[0], b[0]) - R) / dx)), i1 = Math.min(nx - 1, Math.floor((Math.max(a[0], b[0]) + R) / dx));
    const j0 = Math.max(0, Math.ceil((Math.min(a[1], b[1]) - R) / dy)), j1 = Math.min(ny - 1, Math.floor((Math.max(a[1], b[1]) + R) / dy));
    const ex = b[0] - a[0], ey = b[1] - a[1], L2 = ex * ex + ey * ey || 1e-9;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = i * dx, y = j * dy;
      const u = Math.min(1, Math.max(0, ((x - a[0]) * ex + (y - a[1]) * ey) / L2));
      const d = Math.hypot(a[0] + u * ex - x, a[1] + u * ey - y);
      if (d < R) this.claim(j * nx + i, za + u * (zb - za), d, half, slopeMax);
    }
  }

  private claim(k: number, z: number, d: number, half: number, slopeMax: number): void {
    if (d <= half) {
      if (d <= half - this.margin) this.low[k] = Math.min(this.low[k], z);
      if (d / half < this.nearD[k]) { this.nearD[k] = d / half; this.near[k] = z; }
      return;
    }
    // Earth is not tipped into the water beside a road.
    if (this.wet[k]) return;
    const w = 1 - (d - half) / Math.min(slopeMax, Math.max(4, 2 * Math.abs(z - this.ground[k])));
    if (w > this.slopeW[k]) { this.slopeW[k] = w; this.slopeZ[k] = z; }
  }

  covered(k: number): boolean {
    return this.nearD[k] < Infinity;
  }

  apply(z: Float32Array): void {
    for (let k = 0; k < z.length; k++) {
      if (this.covered(k)) z[k] = this.low[k] < this.near[k] - LEVELS_M ? this.low[k] : this.near[k];
      else if (this.slopeW[k] > 0) z[k] += (this.slopeZ[k] - z[k]) * this.slopeW[k];
    }
  }
}

const slopeMax = (cls: RoadClass) => (cls === "highway" || cls === "ramp" ? HIGHWAY_SLOPE_MAX_M : SLOPE_MAX_M);

export function buildSurface(city: Pick<City, "terrain" | "bounds" | "roads" | "transport"> & Partial<Pick<City, "buildings" | "landmarks" | "campus">>): Surface {
  const t = city.terrain, { widthM: W, heightM: H } = city.bounds;
  const cell = t.cols * t.rows <= FINE_BELOW_CELLS ? t.cellM / 2 : t.cellM;
  const nx = Math.max(2, Math.round(W / cell)) + 1, ny = Math.max(2, Math.round(H / cell)) + 1;
  const dx = W / (nx - 1), dy = H / (ny - 1);
  const n = nx * ny;
  const z = new Float32Array(n), wet = new Uint8Array(n);
  const river = riverLevels(city);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = Math.min(W - 0.01, i * dx), y = Math.min(H - 0.01, j * dy), k = j * nx + i;
    if (!isWater(t, x, y)) { z[k] = heightAt(t, x, y); continue; }
    wet[k] = 1;
    z[k] = river(x, y) ?? waterSurfaceAt(t, x, y);
  }
  // Beside the water the interpolated ground dips towards the river bed; the bank does not.
  const level = new Float32Array(z);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (wet[k]) continue;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const a = i + di, b = j + dj, q = b * nx + a;
      if (a >= 0 && b >= 0 && a < nx && b < ny && wet[q]) z[k] = Math.max(z[k], level[q] + 0.3);
    }
  }

  // Roads and tracks on their graded profiles. Bridges leave the ground under them alone.
  const spare = 0.75 * Math.max(dx, dy);
  const claims = new Claims(nx, ny, dx, dy, z, wet, 0.4 * spare);
  const { nodes, edges } = city.roads;
  for (const e of edges) {
    const A = nodes[e.a], B = nodes[e.b], za = zFor(A, e.cls), zb = zFor(B, e.cls);
    const half = sectionOf(e, !!city.roads.euro).halfOuter + spare;
    if (!e.bridge) { claims.strip([A.x, A.y], [B.x, B.y], za, zb, half, slopeMax(e.cls)); continue; }
    // A bridge's edges reach on over land: where the road is near the ground there, it lies on it.
    const n = Math.max(1, Math.ceil(Math.hypot(B.x - A.x, B.y - A.y) / 10));
    const at = (u: number): P2 => [A.x + u * (B.x - A.x), A.y + u * (B.y - A.y)];
    const low = (u: number) => { const p = at(u); return !isWater(t, ...p) && za + u * (zb - za) - heightAt(t, ...p) < APPROACH_M; };
    for (let k = 0; k < n; k++) {
      const u = k / n, v = (k + 1) / n;
      if (low(u) && low(v) && low(Math.max(0, u - half / 100)) && low(Math.min(1, v + half / 100))) claims.strip(at(u), at(v), za + u * (zb - za), za + v * (zb - za), half, slopeMax(e.cls));
    }
  }
  const rail = city.transport.rail;
  if (rail) {
    const m = rail.main;
    for (let k = 0; k + 1 < m.length; k++) {
      if (!m[k].bridge) claims.strip([m[k].x, m[k].y], [m[k + 1].x, m[k + 1].y], m[k].z, m[k + 1].z, 4 + spare, SLOPE_MAX_M);
    }
    // Sidings, the yard and the platform lie level with the main line beside them.
    const railZ = (x: number, y: number) => {
      let best = Infinity, h = 0;
      for (const p of m) { const d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d < best) { best = d; h = p.z; } }
      return h;
    };
    const level = (line: P2[], half: number) => {
      for (let k = 0; k + 1 < line.length; k++) claims.strip(line[k], line[k + 1], railZ(...line[k]), railZ(...line[k + 1]), half + spare, SLOPE_MAX_M);
    };
    for (const s of rail.sidings) level(s, 3);
    if (rail.station) for (const r of [rail.station.platform, rail.station.plaza, ...(rail.station.across ?? [])]) level([...r, r[0]], 2);
  }
  claims.apply(z);

  // Pads: flat ground at the mean height, easing out over a few metres where no road is near.
  const inside = (ring: Ring, grow: number, fn: (k: number, d: number) => void) => {
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    for (let j = Math.max(0, Math.ceil((Math.min(...ys) - grow) / dy)); j <= Math.min(ny - 1, Math.floor((Math.max(...ys) + grow) / dy)); j++) {
      for (let i = Math.max(0, Math.ceil((Math.min(...xs) - grow) / dx)); i <= Math.min(nx - 1, Math.floor((Math.max(...xs) + grow) / dx)); i++) {
        const p: P2 = [i * dx, j * dy];
        let d = 0;
        if (!pointInRing(p, ring)) {
          d = Infinity;
          for (let q = 0; q < ring.length; q++) d = Math.min(d, distToSegment(p, ring[q], ring[(q + 1) % ring.length]));
        }
        if (d <= grow) fn(j * nx + i, d);
      }
    }
  };
  const pad = (ring: Ring, at?: number, overWater = false) => {
    let h = at;
    if (h === undefined) {
      let sum = 0, c = 0;
      inside(ring, 0, (k) => { if (!wet[k]) { sum += z[k]; c++; } });
      if (!c) return;
      h = sum / c;
    }
    const flat = spare + 1, ease = 10;
    inside(ring, flat + ease, (k, d) => {
      if (claims.covered(k) || (wet[k] && !(overWater && d <= flat))) return;
      z[k] += (h! - z[k]) * (d <= flat ? 1 : 1 - (d - flat) / ease);
    });
  };
  const sports = new Set(["pitch", "track", "diamond", "courts", "blacktop", "field"]);
  for (const l of city.landmarks ?? []) for (const g of l.ground) if (sports.has(g.kind)) pad(g.ring);
  for (const b of city.buildings ?? []) if (!b.baseM && b.footprintM2 >= PAD_MIN_M2) pad(b.outer);
  const port = city.transport.port;
  if (port) {
    const c = ringCentroid(port.site);
    let water = t.seaLevel, bd = Infinity;
    for (let k = 0; k < n; k++) {
      if (!wet[k]) continue;
      const d = ((k % nx) * dx - c[0]) ** 2 + (Math.floor(k / nx) * dy - c[1]) ** 2;
      if (d < bd) { bd = d; water = level[k]; }
    }
    let sum = 0, m = 0;
    inside(port.site, 0, (k) => { if (!wet[k]) { sum += z[k]; m++; } });
    const h = Math.max(water + QUAY_M, m ? Math.min(sum / m, water + 6) : 0);
    for (const r of [port.site, port.wharf, ...port.piers]) pad(r, h, true);
  }
  return surfaceFrom(nx, ny, dx, dy, z);
}

/** Water level along the rivers, read quickly: the elevation of the nearest centreline point, found
 * in a coarse hash (searching every river point for every cell takes seconds on a big map). */
function riverLevels(city: Pick<City, "terrain">): (x: number, y: number) => number | null {
  const t = city.terrain, C = 200;
  const cells = new Map<string, { x: number; y: number; e: number }[]>();
  for (const r of t.rivers) r.points.forEach((p, k) => {
    const key = `${Math.floor(p.x / C)},${Math.floor(p.y / C)}`;
    let l = cells.get(key);
    if (!l) cells.set(key, (l = []));
    l.push({ x: p.x, y: p.y, e: r.elevations[k] });
  });
  return (x, y) => {
    if (t.water[Math.min(t.rows - 1, Math.floor(y / t.cellM)) * t.cols + Math.min(t.cols - 1, Math.floor(x / t.cellM))] !== WATER.river) return null;
    const ci = Math.floor(x / C), cj = Math.floor(y / C);
    let best = Infinity, e: number | null = null;
    for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
      for (const p of cells.get(`${i},${j}`) ?? []) {
        const d = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (d < best) { best = d; e = p.e; }
      }
    }
    return e;
  };
}

/** Ground height for each building's floor, and the lowest ground along its walls (the walls carry
 * on down to it). A part standing on another building takes that building's height. */
export function buildingBases(city: Pick<City, "buildings">, s: Surface): { z: Float32Array; low: Float32Array } {
  const bs = city.buildings;
  const z = new Float32Array(bs.length), low = new Float32Array(bs.length);
  const byParcel = new Map<number, number[]>();
  bs.forEach((b, k) => {
    const c = ringCentroid(b.outer);
    let sum = s.at(c[0], c[1]), min = sum;
    for (const p of b.outer) { const h = s.at(p[0], p[1]); sum += h; min = Math.min(min, h); }
    z[k] = sum / (b.outer.length + 1);
    low[k] = min;
    if (b.parcel >= 0) byParcel.set(b.parcel, [...(byParcel.get(b.parcel) ?? []), k]);
  });
  bs.forEach((b, k) => {
    if (!b.baseM) return;
    const c = ringCentroid(b.outer);
    const under = (byParcel.get(b.parcel) ?? []).find((q) => q !== k && !bs[q].baseM && pointInRing(c, bs[q].outer));
    if (under !== undefined) z[k] = z[under];
    low[k] = z[k];
  });
  return { z, low };
}

