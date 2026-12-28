/** Shapes the base heightmap for the chosen water option and builds the water mask. */

import type { CityParams } from "../params";
import type { Bounds } from "./types";
import type { Rng } from "./rng";
import { Noise2D } from "./noise";
import { MinHeap } from "./heap";
import { WATER, reliefFor, type River, type Terrain } from "./terrain";
import { M } from "./dmath";

type Grid = { cellM: number; cols: number; rows: number };

/** Elevation of inland towns above sea level, metres. Only matters for display. */
const INLAND_BASE_M = 100;

export function shapeWater(grid: Grid, bounds: Bounds, base: Float32Array, params: CityParams, rng: Rng): Terrain {
  const heights = base.slice();
  const water = new Uint8Array(heights.length);
  const t: Terrain = { ...grid, heights, water, seaLevel: 0, rivers: [] };
  const relief = reliefFor(params.terrainRoughness, Math.max(t.cols, t.rows) * t.cellM, !params.euro);
  switch (params.water) {
    case "coast":
      makeCoast(t, bounds, relief, rng);
      break;
    case "lake":
      makeLake(t, relief, rng);
      raise(t, INLAND_BASE_M);
      break;
    case "river":
      makeRiver(t, bounds, relief, rng);
      raise(t, INLAND_BASE_M);
      break;
    case "none":
      raise(t, INLAND_BASE_M);
      break;
  }
  return t;
}

function raise(t: Terrain, by: number): void {
  for (let k = 0; k < t.heights.length; k++) t.heights[k] += by;
  if (t.lakeLevel !== undefined) t.lakeLevel += by;
  for (const r of t.rivers) r.elevations = r.elevations.map((e) => e + by);
}

const centre = (t: Terrain, i: number, j: number) => ({ x: (i + 0.5) * t.cellM, y: (j + 0.5) * t.cellM });

/* ---------------- Coast ---------------- */

/** Tilts the land down toward one side so 20 to 35% of the map is sea, with an irregular shoreline. */
function makeCoast(t: Terrain, bounds: Bounds, relief: number, rng: Rng): void {
  const { cols, rows, heights, water } = t;
  // Sea lies roughly toward one of the four sides, rotated up to ±30°.
  const angle = rng.int(0, 3) * (Math.PI / 2) + rng.range(-Math.PI / 6, Math.PI / 6);
  const dx = M.cos(angle), dy = M.sin(angle);
  const seaFraction = rng.range(0.2, 0.35);
  const shoreNoise = new Noise2D(rng);
  const W = bounds.widthM, H = bounds.heightM;
  // Projection range of the map's corners onto the sea direction.
  const proj = [0, W * dx, H * dy, W * dx + H * dy];
  const pMin = Math.min(...proj), pMax = Math.max(...proj);
  const tilt = Math.max(30, relief * 1.5);

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const { x, y } = centre(t, i, j);
      const s = (x * dx + y * dy - pMin) / (pMax - pMin); // 0 inland .. 1 seaward
      const wobble = 0.08 * shoreNoise.fbm(x / 2500, y / 2500, 4);
      heights[j * cols + i] += tilt * (1 - (s + wobble));
    }
  }
  // Shift so the chosen share of cells is below sea level 0.
  const sorted = Float32Array.from(heights).sort();
  const level = sorted[Math.floor(seaFraction * sorted.length)];
  for (let k = 0; k < heights.length; k++) heights[k] -= level;

  // Sea = low cells connected to the seaward edge. Inland pockets below 0 are filled in as low land.
  const seaward = (i: number, j: number) => {
    const { x, y } = centre(t, i, j);
    return (x * dx + y * dy - pMin) / (pMax - pMin) > 0.6;
  };
  const queue: number[] = [];
  const pushIf = (i: number, j: number) => {
    const k = j * cols + i;
    if (water[k] === WATER.land && heights[k] < 0) {
      water[k] = WATER.sea;
      queue.push(k);
    }
  };
  for (let i = 0; i < cols; i++) {
    if (seaward(i, 0)) pushIf(i, 0);
    if (seaward(i, rows - 1)) pushIf(i, rows - 1);
  }
  for (let j = 0; j < rows; j++) {
    if (seaward(0, j)) pushIf(0, j);
    if (seaward(cols - 1, j)) pushIf(cols - 1, j);
  }
  floodFrom(queue, cols, rows, pushIf);
  for (let k = 0; k < heights.length; k++) {
    if (water[k] === WATER.land && heights[k] < 0.5) heights[k] = 0.5;
    if (water[k] === WATER.sea) heights[k] = Math.min(heights[k], -1);
  }
}

function floodFrom(queue: number[], cols: number, rows: number, visit: (i: number, j: number) => void): void {
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q];
    const i = k % cols, j = (k / cols) | 0;
    if (i > 0) visit(i - 1, j);
    if (i < cols - 1) visit(i + 1, j);
    if (j > 0) visit(i, j - 1);
    if (j < rows - 1) visit(i, j + 1);
  }
}

/* ---------------- Lake ---------------- */

/** Carves a basin and fills it from its lowest point, priority-flood style, to 3 to 7% of the map. */
function makeLake(t: Terrain, relief: number, rng: Rng): void {
  const { cols, rows, cellM, heights, water } = t;
  const areaFraction = rng.range(0.03, 0.07);
  const targetCells = Math.max(4, Math.round(areaFraction * cols * rows));
  const r = Math.sqrt(targetCells / Math.PI) * cellM;
  const W = cols * cellM, H = rows * cellM;
  const cx = rng.range(0.3, 0.7) * W, cy = rng.range(0.3, 0.7) * H;
  const shape = new Noise2D(rng);
  const depth = relief + 15;

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const { x, y } = centre(t, i, j);
      const a = M.atan2(y - cy, x - cx);
      const rr = r * (1 + 0.35 * shape.noise(M.cos(a) * 1.5 + 5, M.sin(a) * 1.5 + 5));
      const s = M.hypot(x - cx, y - cy) / (rr * 1.6);
      if (s < 1) heights[j * cols + i] -= depth * (1 - s * s) * (1 - s * s);
    }
  }

  // Priority flood from the basin's lowest cell near the centre.
  const ci = Math.min(cols - 1, Math.floor(cx / cellM)), cj = Math.min(rows - 1, Math.floor(cy / cellM));
  const heap = new MinHeap();
  const seen = new Uint8Array(heights.length);
  const start = cj * cols + ci;
  heap.push(start, heights[start]);
  seen[start] = 1;
  let level = -Infinity, count = 0;
  const filled: number[] = [];
  while (heap.size > 0 && count < targetCells) {
    const k = heap.pop()!;
    const i = k % cols, j = (k / cols) | 0;
    // Stop before the lake would spill off the map.
    if (i === 0 || j === 0 || i === cols - 1 || j === rows - 1) break;
    level = Math.max(level, heights[k]);
    filled.push(k);
    count++;
    for (const [ni, nj] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
      const nk = nj * cols + ni;
      if (!seen[nk]) {
        seen[nk] = 1;
        heap.push(nk, heights[nk]);
      }
    }
  }
  const surface = level + 0.5;
  for (const k of filled) water[k] = WATER.lake;
  // Anything connected to the lake and below its surface is part of it (but never a map-edge cell).
  const queue = filled.slice();
  floodFrom(queue, cols, rows, (i, j) => {
    const k = j * cols + i;
    if (water[k] !== WATER.land || heights[k] >= surface) return;
    if (i === 0 || j === 0 || i === cols - 1 || j === rows - 1) return;
    water[k] = WATER.lake;
    queue.push(k);
  });
  // Shore cells that ended up under the surface are raised just above it.
  for (let k = 0; k < heights.length; k++) {
    if (water[k] === WATER.lake) heights[k] = Math.min(heights[k], surface - 1);
    else if (heights[k] < surface + 0.3) heights[k] = surface + 0.3;
  }
  t.lakeLevel = surface;
}

/* ---------------- River ---------------- */

/** Routes a river across the map along valleys with a least-cost path, then carves a channel whose
 * water surface never rises downstream. */
function makeRiver(t: Terrain, bounds: Bounds, relief: number, rng: Rng): void {
  const { cols, rows, cellM, heights } = t;
  const W = bounds.widthM, H = bounds.heightM;
  const horizontal = rng.next() < 0.5;
  const flip = rng.next() < 0.5;
  // Source and mouth on opposite edges, away from the corners.
  const a = rng.range(0.2, 0.8), b = rng.range(0.2, 0.8);
  let src: { x: number; y: number }, mouth: { x: number; y: number };
  if (horizontal) {
    src = { x: 0, y: a * H };
    mouth = { x: W, y: b * H };
  } else {
    src = { x: a * W, y: H };
    mouth = { x: b * W, y: 0 };
  }
  if (flip) [src, mouth] = [{ x: W - mouth.x, y: H - mouth.y }, { x: W - src.x, y: H - src.y }];

  // Valley tilt: about 2 m per km toward the mouth, so the river has somewhere to go.
  const len = M.hypot(mouth.x - src.x, mouth.y - src.y);
  const ux = (mouth.x - src.x) / len, uy = (mouth.y - src.y) / len;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const { x, y } = centre(t, i, j);
      const along = (x - src.x) * ux + (y - src.y) * uy;
      heights[j * cols + i] += 0.002 * (len - along);
    }
  }

  // Coarse least-cost path for the valley the river follows: prefers low ground, and broad noise
  // makes it wander the way real valleys do.
  const route = new Noise2D(rng);
  const coarse = Math.max(cellM, 100);
  const ccols = Math.ceil(W / coarse), crows = Math.ceil(H / coarse);
  const sampleH = (x: number, y: number) =>
    heights[Math.min(rows - 1, Math.floor(y / cellM)) * cols + Math.min(cols - 1, Math.floor(x / cellM))];
  let hMin = Infinity, hMax = -Infinity;
  for (const v of heights) { if (v < hMin) hMin = v; if (v > hMax) hMax = v; }
  const span = hMax - hMin || 1;
  const cost = new Float32Array(ccols * crows);
  for (let j = 0; j < crows; j++) {
    for (let i = 0; i < ccols; i++) {
      const x = Math.min(W - 1, (i + 0.5) * coarse), y = Math.min(H - 1, (j + 0.5) * coarse);
      cost[j * ccols + i] = 1 + 20 * ((sampleH(x, y) - hMin) / span) + 8 * (route.fbm(x / 2500, y / 2500, 2) + 1);
    }
  }
  const toCoarse = (p: { x: number; y: number }) =>
    Math.min(crows - 1, Math.floor(p.y / coarse)) * ccols + Math.min(ccols - 1, Math.floor(p.x / coarse));
  const path = leastCostPath(cost, ccols, crows, toCoarse(src), toCoarse(mouth));
  let valley = [src, ...path.map((k) => ({ x: ((k % ccols) + 0.5) * coarse, y: (((k / ccols) | 0) + 0.5) * coarse })), mouth];
  for (let n = 0; n < 4; n++) valley = chaikin(valley);

  // Meanders: real meander wavelength is about 11x channel width, amplitude a few widths.
  const widthM = rng.range(40, 100) * Math.min(1.3, Math.max(0.7, len / 6000));
  const pts = meander(valley, widthM, rng, W, H);
  const elevations = carveChannel(t, pts, widthM, relief);
  const river: River = { points: pts, elevations, widthM };
  t.rivers.push(river);
}

/** Dijkstra over 8-connected cells. Returns cell indices from start to end. */
function leastCostPath(cost: Float32Array, cols: number, rows: number, start: number, end: number): number[] {
  const dist = new Float64Array(cost.length).fill(Infinity);
  const prev = new Int32Array(cost.length).fill(-1);
  const heap = new MinHeap();
  dist[start] = 0;
  heap.push(start, 0);
  while (heap.size > 0) {
    const k = heap.pop()!;
    if (k === end) break;
    const d = dist[k];
    const i = k % cols, j = (k / cols) | 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const nk = nj * cols + ni;
        const step = (di && dj ? Math.SQRT2 : 1) * 0.5 * (cost[k] + cost[nk]);
        if (d + step < dist[nk]) {
          dist[nk] = d + step;
          prev[nk] = k;
          heap.push(nk, d + step);
        }
      }
    }
  }
  const out: number[] = [];
  for (let k = end; k !== -1; k = prev[k]) out.push(k);
  return out.reverse();
}

/** Resamples a path evenly and offsets it sideways with a sine whose wavelength and amplitude
 * drift slowly, then smooths it. Endpoints stay fixed on the map edge. */
function meander(path: { x: number; y: number }[], widthM: number, rng: Rng, W: number, H: number): { x: number; y: number }[] {
  const step = widthM / 2;
  const even = resample(path, step);
  const wavelength = 11 * widthM * rng.range(0.85, 1.2);
  const amp = widthM * rng.range(1.2, 2.5);
  const drift = new Noise2D(rng);
  const out: { x: number; y: number }[] = [];
  let phase = rng.range(0, Math.PI * 2);
  const n = even.length;
  for (let k = 0; k < n; k++) {
    const a = even[Math.max(0, k - 1)], b = even[Math.min(n - 1, k + 1)];
    const tx = b.x - a.x, ty = b.y - a.y;
    const tl = M.hypot(tx, ty) || 1;
    const s = k * step;
    const local = 1 + 0.6 * drift.noise(s / (wavelength * 2), 0.5);
    phase += ((2 * Math.PI) / wavelength) * step * local;
    // Fade meanders out at both ends so the river meets the edge squarely.
    const fade = Math.min(1, k / 20, (n - 1 - k) / 20);
    const off = amp * fade * (0.6 + 0.4 * drift.noise(s / (wavelength * 1.5), 3.3)) * M.sin(phase);
    const p = { x: even[k].x - (ty / tl) * off, y: even[k].y + (tx / tl) * off };
    out.push({ x: Math.min(W, Math.max(0, p.x)), y: Math.min(H, Math.max(0, p.y)) });
  }
  return chaikin(chaikin(out));
}

function resample(path: { x: number; y: number }[], step: number): { x: number; y: number }[] {
  const out = [path[0]];
  let carry = 0;
  for (let k = 0; k < path.length - 1; k++) {
    const a = path[k], b = path[k + 1];
    const seg = M.hypot(b.x - a.x, b.y - a.y);
    let d = step - carry;
    while (d <= seg) {
      const u = d / seg;
      out.push({ x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y) });
      d += step;
    }
    carry = seg - (d - step);
  }
  const last = path[path.length - 1];
  const tail = out[out.length - 1];
  if (tail.x !== last.x || tail.y !== last.y) out.push(last);
  return out;
}

/** Corner-cutting smoothing, keeping both endpoints. */
export function chaikin(p: { x: number; y: number }[]): { x: number; y: number }[] {
  if (p.length < 3) return p;
  const out = [p[0]];
  for (let k = 0; k < p.length - 1; k++) {
    const a = p[k], b = p[k + 1];
    out.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
    out.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
  }
  out.push(p[p.length - 1]);
  return out;
}

/** A river valley's sides run this many metres back for every metre they climb. */
const VALLEY_RUN = 15;

/** Sets the water surface along the river as the running minimum of the ground, then lowers
 * the channel and grades the banks down to it. Returns surface elevations per point. */
function carveChannel(t: Terrain, pts: { x: number; y: number }[], widthM: number, relief: number): number[] {
  const { cols, rows, cellM, heights, water } = t;
  const sample = (p: { x: number; y: number }) => {
    const i = Math.min(cols - 1, Math.max(0, Math.floor(p.x / cellM)));
    const j = Math.min(rows - 1, Math.max(0, Math.floor(p.y / cellM)));
    return heights[j * cols + i];
  };
  const elevations: number[] = [];
  let cur = Infinity;
  for (const p of pts) {
    cur = Math.min(cur, sample(p) - 1.5);
    elevations.push(cur);
  }

  const half = widthM / 2;
  const reach = half + Math.max(60, relief * VALLEY_RUN);
  const best = new Float32Array(heights.length).fill(Infinity);
  const surf = new Float32Array(heights.length);
  for (let s = 0; s < pts.length - 1; s++) {
    const a = pts[s], b = pts[s + 1];
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach) / cellM));
    const i1 = Math.min(cols - 1, Math.floor((Math.max(a.x, b.x) + reach) / cellM));
    const j0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - reach) / cellM));
    const j1 = Math.min(rows - 1, Math.floor((Math.max(a.y, b.y) + reach) / cellM));
    const vx = b.x - a.x, vy = b.y - a.y;
    const vv = vx * vx + vy * vy || 1;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * cellM, y = (j + 0.5) * cellM;
        const u = Math.min(1, Math.max(0, ((x - a.x) * vx + (y - a.y) * vy) / vv));
        const d = M.hypot(x - (a.x + u * vx), y - (a.y + u * vy));
        const k = j * cols + i;
        if (d < best[k]) {
          best[k] = d;
          surf[k] = elevations[s] + u * (elevations[s + 1] - elevations[s]);
        }
      }
    }
  }
  for (let k = 0; k < heights.length; k++) {
    const d = best[k];
    if (d > reach) continue;
    const e = surf[k];
    if (d <= half) {
      water[k] = WATER.river;
      heights[k] = e - 2 - 2 * (1 - d / half); // 2 to 4 m deep
    } else {
      // Bank rises smoothly from just above the water to the original ground: the higher the
      // ground, the wider the valley, so a river through hills never runs in a gorge.
      const s = (d - half) / Math.max(60, (heights[k] - e) * VALLEY_RUN);
      if (s >= 1) continue;
      const target = e + 0.8 + (heights[k] - e) * s * s * (3 - 2 * s);
      heights[k] = Math.min(heights[k], Math.max(target, e + 0.8));
    }
  }
  return elevations;
}
