import { M } from "./dmath";
/** Small polygon helpers. Rings are arrays of [x, y] in metres, not closed (last ≠ first),
 * counter-clockwise for outer boundaries. Boolean operations on concave shapes go through the
 * clipper (see clip.ts); everything else is here. */

export type P2 = [number, number];
export type Ring = P2[];

export function ringArea(r: Ring): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[i][1] - r[j][1]);
  return a / 2;
}

export function ringCentroid(r: Ring): P2 {
  let cx = 0, cy = 0, a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    cx += (r[j][0] + r[i][0]) * f;
    cy += (r[j][1] + r[i][1]) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = r.length || 1;
    return [r.reduce((s, p) => s + p[0], 0) / n, r.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function ringPerimeter(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += M.hypot(r[i][0] - r[j][0], r[i][1] - r[j][1]);
  return s;
}

/** Drops the closing duplicate that GeoJSON-style libraries add, and near-duplicate vertices. */
export function openRing(r: Ring, eps = 1e-6): Ring {
  const out: Ring = [];
  for (const p of r) {
    const q = out[out.length - 1];
    if (!q || M.hypot(p[0] - q[0], p[1] - q[1]) > eps) out.push([p[0], p[1]]);
  }
  while (out.length > 1 && M.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
}

export function closeRing(r: Ring): Ring {
  return [...r, r[0]];
}

export function isConvex(r: Ring): boolean {
  let sign = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], c = r[(i + 2) % r.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) < 1e-9) continue;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

export function convexHull(pts: P2[]): P2[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: P2[] = [], hi: P2[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop();
    hi.push(q);
  }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

/** Minimum-area oriented bounding box (rotating calipers over hull edges). `u` is the unit
 * direction of the long side, `long` and `short` the side lengths, `centre` its middle. */
export function obb(r: Ring): { u: P2; long: number; short: number; centre: P2 } {
  const hull = convexHull(r);
  let best = { area: Infinity, u: [1, 0] as P2, w: 0, h: 0, c: [0, 0] as P2 };
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const len = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-9) continue;
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const p of hull) {
      const s = p[0] * ux + p[1] * uy, t = -p[0] * uy + p[1] * ux;
      s0 = Math.min(s0, s); s1 = Math.max(s1, s);
      t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    }
    const area = (s1 - s0) * (t1 - t0);
    if (area < best.area) {
      const sm = (s0 + s1) / 2, tm = (t0 + t1) / 2;
      best = { area, u: [ux, uy], w: s1 - s0, h: t1 - t0, c: [sm * ux - tm * uy, sm * uy + tm * ux] };
    }
  }
  if (best.w >= best.h) return { u: best.u, long: best.w, short: best.h, centre: best.c };
  return { u: [-best.u[1], best.u[0]], long: best.h, short: best.w, centre: best.c };
}

/** Sutherland–Hodgman clip of a convex ring to the half-plane (p − o)·n ≥ 0. */
export function clipHalfPlane(r: Ring, o: P2, n: P2): Ring {
  const out: Ring = [];
  const side = (p: P2) => (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1];
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const sa = side(a), sb = side(b);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) {
      const t = sa / (sa - sb);
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  return openRing(out);
}

export function distToSegment(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
  return M.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** [x0, y0, x1, y1] of some points. */
export function boundsOf(r: P2[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of r) {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
  }
  return [x0, y0, x1, y1];
}

/** Squared distance from (px, py) to the segment (ax, ay)-(bx, by). */
export function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy;
  let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = px - ax - t * dx, ey = py - ay - t * dy;
  return ex * ex + ey * ey;
}

/** Distance from a point to the nearest side of a closed ring. */
export function distToRing(p: P2, r: Ring): number {
  let d = Infinity;
  const px = p[0], py = p[1];
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const d2 = segDist2(px, py, r[j][0], r[j][1], r[i][0], r[i][1]);
    if (d2 < d) d = d2;
  }
  return Math.sqrt(d);
}

/** Whether a point lies nearer than `m` to a ring's sides (stops at the first one that does). */
export function nearerThan(p: P2, r: Ring, m: number): boolean {
  const px = p[0], py = p[1], m2 = m * m;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[j], b = r[i];
    if ((a[0] < px - m && b[0] < px - m) || (a[0] > px + m && b[0] > px + m) || (a[1] < py - m && b[1] < py - m) || (a[1] > py + m && b[1] > py + m)) continue;
    if (segDist2(px, py, a[0], a[1], b[0], b[1]) < m2) return true;
  }
  return false;
}

/** Distance from a point to the nearest part of an open line. */
export function distToLine(p: P2, line: P2[]): number {
  let d = Infinity;
  const px = p[0], py = p[1];
  for (let i = 0; i + 1 < line.length; i++) {
    const d2 = segDist2(px, py, line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]);
    if (d2 < d) d = d2;
  }
  return Math.sqrt(d);
}

/** Regular polygon approximating a circle, counter-clockwise. The vertices sit slightly outside
 * the circle so the polygon contains it. */
export function disc(c: P2, r: number, n = 12): Ring {
  const R = r / M.cos(Math.PI / n);
  return Array.from({ length: n }, (_, k) => {
    const a = ((k + 0.5) / n) * Math.PI * 2;
    return [c[0] + R * M.cos(a), c[1] + R * M.sin(a)] as P2;
  });
}

/** Rectangle around segment ab with half-width hw, counter-clockwise. */
export function strip(a: P2, b: P2, hw: number): Ring {
  const len = M.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = (-(b[1] - a[1]) / len) * hw, ny = ((b[0] - a[0]) / len) * hw;
  return [[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]];
}
