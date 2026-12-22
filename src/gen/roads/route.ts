/** Least-cost routing on a raster for roads that must respect a grade limit. */

import type { DensityField } from "../density";
import type { Terrain } from "../terrain";
import { MinHeap } from "../heap";
import { densityAt, heightAt, isWater } from "./field";
import type { Pt } from "./graph";
import { M } from "../dmath";

/** 16 move directions: 8 neighbours plus knight moves, so routes are not limited to 45° steps. */
const MOVES: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2],
];

export interface RouteOptions {
  /** Raster cell size, metres. */
  cellM: number;
  /** Grade above which cost rises steeply. */
  maxGrade: number;
  /** Multiplier on crossing water (bridges are expensive). */
  waterCost: number;
  /** How strongly to avoid dense areas (0 = ignore). */
  densityAvoid: number;
  /** Ground to keep off (e.g. an old town), at `avoidCost` times the normal cost. */
  avoid?: (x: number, y: number) => boolean;
  avoidCost?: number;
  /** Multiplier on the cost of ground at a point (1 = none). */
  cost?: (x: number, y: number) => number;
}

export function route(t: Terrain, d: DensityField, from: Pt, to: Pt, W: number, H: number, o: RouteOptions): Pt[] {
  const cols = Math.ceil(W / o.cellM), rows = Math.ceil(H / o.cellM);
  const n = cols * rows;
  const h = new Float32Array(n), wet = new Uint8Array(n), pen = new Float32Array(n);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = Math.min(W - 0.01, (i + 0.5) * o.cellM), y = Math.min(H - 0.01, (j + 0.5) * o.cellM);
      const k = j * cols + i;
      h[k] = heightAt(t, x, y);
      wet[k] = isWater(t, x, y) ? 1 : 0;
      pen[k] = 1 + o.densityAvoid * Math.min(1, densityAt(t, d, x, y) / 4000);
      if (o.avoid?.(x, y)) pen[k] *= o.avoidCost ?? 20;
      if (o.cost) pen[k] *= o.cost(x, y);
    }
  }
  const cell = (p: Pt) =>
    Math.min(rows - 1, Math.max(0, Math.floor(p.y / o.cellM))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(p.x / o.cellM)));
  const start = cell(from), end = cell(to);
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap = new MinHeap();
  dist[start] = 0;
  heap.push(start, 0);
  while (heap.size) {
    const k = heap.pop()!;
    if (k === end) break;
    const i = k % cols, j = (k / cols) | 0;
    for (const [di, dj] of MOVES) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
      const nk = nj * cols + ni;
      const len = M.hypot(di, dj) * o.cellM;
      let c = len * 0.5 * (pen[k] + pen[nk]);
      if (wet[k] || wet[nk]) {
        c *= o.waterCost;
      } else {
        const g = Math.abs(h[nk] - h[k]) / len;
        if (g > o.maxGrade) c *= 1 + 60 * (g - o.maxGrade) / o.maxGrade;
        else c *= 1 + 2 * (g / o.maxGrade) ** 2;
      }
      const nd = dist[k] + c;
      if (nd < dist[nk]) {
        dist[nk] = nd;
        prev[nk] = k;
        heap.push(nk, nd);
      }
    }
  }
  const cells: number[] = [];
  for (let k = end; k !== -1; k = prev[k]) cells.push(k);
  cells.reverse();
  const pts = cells.map((k) => ({ x: ((k % cols) + 0.5) * o.cellM, y: (((k / cols) | 0) + 0.5) * o.cellM }));
  pts[0] = from;
  pts[pts.length - 1] = to;
  return pts;
}

/** Corner-cutting smoothing that keeps both endpoints. */
export function smooth(p: Pt[], iterations: number): Pt[] {
  let out = p;
  for (let n = 0; n < iterations; n++) {
    if (out.length < 3) return out;
    const next = [out[0]];
    for (let k = 0; k < out.length - 1; k++) {
      const a = out[k], b = out[k + 1];
      next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

/** Points every `step` metres along a polyline, keeping both ends. */
export function resample(path: Pt[], step: number): Pt[] {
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
  const last = path[path.length - 1], tail = out[out.length - 1];
  if (M.hypot(tail.x - last.x, tail.y - last.y) > step * 0.3) out.push(last);
  else out[out.length - 1] = last;
  return out;
}
