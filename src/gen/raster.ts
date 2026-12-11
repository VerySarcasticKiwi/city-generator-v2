import { M } from "./dmath";
/** Grid helpers shared by generation stages. Grids are row-major, j * cols + i, j = 0 at the south. */

/** Distance in metres from each cell to the nearest seed cell (two-pass chamfer transform). */
export function distanceTransform(seed: (k: number) => boolean, cols: number, rows: number, cellM: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(cols * rows);
  for (let k = 0; k < d.length; k++) d[k] = seed(k) ? 0 : INF;
  const a = cellM, b = cellM * Math.SQRT2;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      let v = d[k];
      if (i > 0) v = Math.min(v, d[k - 1] + a);
      if (j > 0) {
        v = Math.min(v, d[k - cols] + a);
        if (i > 0) v = Math.min(v, d[k - cols - 1] + b);
        if (i < cols - 1) v = Math.min(v, d[k - cols + 1] + b);
      }
      d[k] = v;
    }
  }
  for (let j = rows - 1; j >= 0; j--) {
    for (let i = cols - 1; i >= 0; i--) {
      const k = j * cols + i;
      let v = d[k];
      if (i < cols - 1) v = Math.min(v, d[k + 1] + a);
      if (j < rows - 1) {
        v = Math.min(v, d[k + cols] + a);
        if (i < cols - 1) v = Math.min(v, d[k + cols + 1] + b);
        if (i > 0) v = Math.min(v, d[k + cols - 1] + b);
      }
      d[k] = v;
    }
  }
  return d;
}

/** Box blur with a (2r+1)² window, edges clamped. O(n) via running sums. */
export function boxBlur(src: Float32Array, cols: number, rows: number, r: number): Float32Array {
  if (r <= 0) return src.slice();
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let j = 0; j < rows; j++) {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[j * cols + Math.min(cols - 1, Math.max(0, i))];
    for (let i = 0; i < cols; i++) {
      tmp[j * cols + i] = sum / (2 * r + 1);
      sum += src[j * cols + Math.min(cols - 1, i + r + 1)] - src[j * cols + Math.max(0, i - r)];
    }
  }
  for (let i = 0; i < cols; i++) {
    let sum = 0;
    for (let j = -r; j <= r; j++) sum += tmp[Math.min(rows - 1, Math.max(0, j)) * cols + i];
    for (let j = 0; j < rows; j++) {
      out[j * cols + i] = sum / (2 * r + 1);
      sum += tmp[Math.min(rows - 1, j + r + 1) * cols + i] - tmp[Math.max(0, j - r) * cols + i];
    }
  }
  return out;
}

/** Marks every cell a segment passes through (sampled at half-cell steps). */
export function rasterizeSegments(
  segs: Iterable<[{ x: number; y: number }, { x: number; y: number }]>,
  cols: number,
  rows: number,
  cellM: number,
): Uint8Array {
  const mask = new Uint8Array(cols * rows);
  for (const [a, b] of segs) {
    const n = Math.max(1, Math.ceil(M.hypot(b.x - a.x, b.y - a.y) / (cellM / 2)));
    for (let s = 0; s <= n; s++) {
      const x = a.x + ((b.x - a.x) * s) / n, y = a.y + ((b.y - a.y) * s) / n;
      const i = Math.floor(x / cellM), j = Math.floor(y / cellM);
      if (i >= 0 && j >= 0 && i < cols && j < rows) mask[j * cols + i] = 1;
    }
  }
  return mask;
}

/** Marks every cell whose centre lies inside any of the rings. */
export function rasterizeRings(rings: Iterable<[number, number][]>, cols: number, rows: number, cellM: number): Uint8Array {
  const mask = new Uint8Array(cols * rows);
  for (const r of rings) {
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    const i0 = Math.max(0, Math.floor(Math.min(...xs) / cellM)), i1 = Math.min(cols - 1, Math.floor(Math.max(...xs) / cellM));
    const j0 = Math.max(0, Math.floor(Math.min(...ys) / cellM)), j1 = Math.min(rows - 1, Math.floor(Math.max(...ys) / cellM));
    for (let j = j0; j <= j1; j++) {
      const y = (j + 0.5) * cellM;
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * cellM;
        let inside = false;
        for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
          const p = r[a], q = r[b];
          if (p[1] > y !== q[1] > y && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) inside = !inside;
        }
        if (inside) mask[j * cols + i] = 1;
      }
    }
  }
  return mask;
}
