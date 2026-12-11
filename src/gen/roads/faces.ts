/** Faces of a planar road graph: the areas enclosed by roads.
 *
 * Standard half-edge walk: outgoing half-edges at each node are sorted by angle, and from u→v the
 * walk continues with the edge next clockwise from v→u. Bounded faces come out counter-clockwise
 * (positive area); the unbounded outside of each connected network comes out clockwise. */

import type { RoadGraph, Pt } from "./graph";
import { M } from "../dmath";

export interface Face {
  /** Node ids around the face (not repeated at the end). */
  nodes: number[];
  /** Signed area, m². Positive = bounded face. */
  area: number;
}

export function extractFaces(g: RoadGraph, include: (edge: number) => boolean = () => true): Face[] {
  const out: number[][] = g.nodes.map(() => []);
  const from = (h: number) => (h & 1 ? g.edges[h >> 1].b : g.edges[h >> 1].a);
  const to = (h: number) => (h & 1 ? g.edges[h >> 1].a : g.edges[h >> 1].b);
  g.edges.forEach((_, e) => {
    if (!include(e)) return;
    out[from(2 * e)].push(2 * e);
    out[from(2 * e + 1)].push(2 * e + 1);
  });
  const angle = (h: number) => {
    const A = g.nodes[from(h)], B = g.nodes[to(h)];
    return M.atan2(B.y - A.y, B.x - A.x);
  };
  const pos = new Map<number, number>();
  out.forEach((list) => {
    list.sort((a, b) => angle(a) - angle(b));
    list.forEach((h, i) => pos.set(h, i));
  });
  const used = new Set<number>();
  const faces: Face[] = [];
  for (const list of out) {
    for (const start of list) {
      if (used.has(start)) continue;
      const nodes: number[] = [];
      let h = start, guard = 0;
      do {
        used.add(h);
        nodes.push(from(h));
        const v = to(h);
        const twin = h ^ 1;
        const lv = out[v];
        h = lv[(pos.get(twin)! - 1 + lv.length) % lv.length];
      } while (h !== start && ++guard < 1_000_000);
      faces.push({ nodes, area: signedArea(nodes.map((n) => g.nodes[n])) });
    }
  }
  return faces;
}

export function signedArea(p: Pt[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j].x + p[i].x) * (p[i].y - p[j].y);
  return a / 2;
}

/** Parameters t (0..1 along a→b) where the segment crosses any ring edge, sorted. With even-odd
 * filling, consecutive pairs bound the inside stretches. */
export function ringCrossings(a: Pt, b: Pt, rings: Pt[][]): number[] {
  const ts: number[] = [];
  const rx = b.x - a.x, ry = b.y - a.y;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const C = ring[j], D = ring[i];
      const sx = D.x - C.x, sy = D.y - C.y;
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-12) continue;
      const qx = C.x - a.x, qy = C.y - a.y;
      const t = (qx * sy - qy * sx) / den;
      const u = (qx * ry - qy * rx) / den;
      // Half-open on u so a line through a ring vertex counts once.
      if (t >= 0 && t <= 1 && u >= 0 && u < 1) ts.push(t);
    }
  }
  return ts.sort((x, y) => x - y);
}

/** Even-odd point in polygon over several rings. */
export function insideRings(p: Pt, rings: Pt[][]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const A = ring[i], B = ring[j];
      if (A.y > p.y !== B.y > p.y && p.x < ((B.x - A.x) * (p.y - A.y)) / (B.y - A.y) + A.x) inside = !inside;
    }
  }
  return inside;
}

/** Dominant street direction of a set of rings, from length-weighted edge angles folded to 90°
 * (averaging 4θ, so a rectangle's sides all vote for the same direction). */
export function dominantAngle(rings: Pt[][]): number {
  let sx = 0, sy = 0;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const dx = ring[i].x - ring[j].x, dy = ring[i].y - ring[j].y;
      const len = M.hypot(dx, dy);
      const a = M.atan2(dy, dx) * 4;
      sx += M.cos(a) * len;
      sy += M.sin(a) * len;
    }
  }
  return M.atan2(sy, sx) / 4;
}
