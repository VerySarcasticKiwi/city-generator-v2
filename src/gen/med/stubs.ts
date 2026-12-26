/** Dead ends that lead nowhere: a street left over inside the ground of a school or a park, or one that
 * no building stands on, is taken back. */

import type { Block } from "../blocks";
import type { Building } from "../buildings";
import * as clip from "../clip";
import { boundsOf, closeRing, disc, distToSegment, openRing, ringArea, strip, type P2, type Ring } from "../geom";
import { pointInRing } from "../buildings";
import type { Parcel } from "../parcels";
import { specsOf } from "../roads/classes";
import { filterEdges, type RoadGraph } from "../roads/graph";
import type { Landmark } from "../special/landmarks";
import type { Roundabout } from "../euro/roundabouts";
import { M } from "../dmath";

interface DeadEnd { end: number; edges: number[]; lengthM: number }

/** Every dead end of small streets, back to the first junction. */
function deadEnds(g: RoadGraph): DeadEnd[] {
  const out: DeadEnd[] = [];
  g.nodes.forEach((_, n) => {
    if (g.adj[n].length !== 1) return;
    const edges: number[] = [];
    let v = n, lengthM = 0;
    for (let k = g.adj[n][0]; ; ) {
      const e = g.edges[k], w = e.a === v ? e.b : e.a;
      if (e.cls !== "local" || e.bridge) return;
      edges.push(k);
      lengthM += M.hypot(g.nodes[w].x - g.nodes[v].x, g.nodes[w].y - g.nodes[v].y);
      v = w;
      if (g.adj[v].length !== 2) break;
      k = g.adj[v][0] === k ? g.adj[v][1] : g.adj[v][0];
    }
    if (g.adj[v].length > 2) out.push({ end: n, edges, lengthM });
  });
  return out;
}

const ends = (g: RoadGraph, k: number): [P2, P2] => { const e = g.edges[k], a = g.nodes[e.a], b = g.nodes[e.b]; return [[a.x, a.y], [b.x, b.y]]; };

/** Without some of its streets; the roundabouts follow their nodes. */
export function dropStreets(g: RoadGraph, drop: ReadonlySet<number>, roundabouts: Roundabout[] = []): RoadGraph {
  if (!drop.size) return g;
  const out = filterEdges(g, (k) => !drop.has(k));
  for (const r of roundabouts) r.node = out.nearestNode({ x: r.x, y: r.y }, 1);
  return out;
}

/** Streets that end inside one lot, with the lot on both sides of them. The lots (and what is laid out
 * on them) close over the gap. */
export function fillStubs(g: RoadGraph, parcels: Parcel[], blocks: Block[], landmarks: Landmark[]): Set<number> {
  const drop = new Set<number>(), specs = specsOf(g), boxes = parcels.map((p) => boundsOf(p.outer));
  const lotAt = (x: number, y: number) => parcels.findIndex((p, i) => x > boxes[i][0] && y > boxes[i][1] && x < boxes[i][2] && y < boxes[i][3] && pointInRing([x, y], p.outer) && !p.holes.some((h) => pointInRing([x, y], h)));
  const filled = new Map<number, clip.Polygon[]>();
  for (const { edges } of deadEnds(g)) {
    let lot = -1;
    const inside = edges.every((k) => {
      const [a, b] = ends(g, k), l = M.hypot(b[0] - a[0], b[1] - a[1]) || 1, off = specs[g.edges[k].cls].rightOfWayM / 2 + 3;
      return [1, -1].every((side) => {
        // (By its junction the street still runs between the corners of the lot.)
        const q = lotAt((a[0] + b[0]) / 2 - (side * off * (b[1] - a[1])) / l, (a[1] + b[1]) / 2 + (side * off * (b[0] - a[0])) / l);
        if (q < 0 || (lot >= 0 && q !== lot)) return false;
        lot = q;
        return true;
      });
    });
    if (!inside || lot < 0) continue;
    for (const k of edges) {
      drop.add(k);
      const [a, b] = ends(g, k), hw = specs[g.edges[k].cls].rightOfWayM / 2 + 1;
      filled.set(lot, [...(filled.get(lot) ?? []), [closeRing(strip(a, b, hw))], [closeRing(disc(a, hw + 9.5, 16))], [closeRing(disc(b, hw + 9.5, 16))]]);
    }
  }
  for (const [i, gaps] of filled) {
    const p = parcels[i], was = Math.abs(ringArea(p.outer)), [x0, y0, x1, y1] = boxes[i];
    const roads = g.edgesNear(x0 - 20, y0 - 20, x1 + 20, y1 + 20).filter((k) => !drop.has(k)).flatMap((k): clip.Polygon[] => {
      const [a, b] = ends(g, k), hw = specs[g.edges[k].cls].rightOfWayM / 2;
      return [[closeRing(strip(a, b, hw))], [closeRing(disc(a, hw, 12))], [closeRing(disc(b, hw, 12))]];
    });
    // Only the ground of the gap itself: nothing of the lots beside it.
    const others = parcels.flatMap((q, j): clip.Polygon[] => (j !== i && boxes[j][0] < x1 + 20 && boxes[j][1] < y1 + 20 && boxes[j][2] > x0 - 20 && boxes[j][3] > y0 - 20 ? [[closeRing(q.outer)]] : []));
    const land = clip.union([closeRing(p.outer)], clip.difference(clip.union(gaps[0], ...gaps.slice(1)), ...roads, ...others));
    if (!land.length) continue;
    const ring = openRing(largest(land)), up = ringArea(ring) > 0 ? ring : [...ring].reverse();
    const same = (r: Ring) => Math.abs(Math.abs(ringArea(r)) - was) < 0.5 && Math.abs(r[0][0] - p.outer[0][0]) + Math.abs(r[0][1] - p.outer[0][1]) < x1 - x0 + y1 - y0;
    for (const l of landmarks) if (l.parcel === i) {
      if (same(l.site)) l.site = up;
      for (const q of l.ground) if (same(q.ring)) q.ring = up;
      l.parking = l.parking.map((q) => (same(q) ? up : q));
    }
    const block = blocks.find((b) => b.id === p.block);
    if (block) {
      const old = block.outer, sides = old.flatMap((a, k): [P2, P2][] => (block.frontage[k] ? [[a, old[(k + 1) % old.length]]] : []));
      const grown = same(old) ? up : openRing(largest(clip.union([closeRing(old)], [closeRing(up)])));
      block.outer = ringArea(grown) > 0 ? grown : [...grown].reverse();
      block.areaM2 = Math.abs(ringArea(grown)) - block.holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);
      block.frontage = block.outer.map((a, k) => { const b = block.outer[(k + 1) % grown.length], m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; return sides.some(([s, e]) => distToSegment(m, s, e) < 0.6); });
    }
    p.outer = up;
    p.areaM2 = Math.abs(ringArea(up)) - p.holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);
    p.street = p.street.filter(([s, e]) => !gaps.some((q) => pointInRing([(s[0] + e[0]) / 2, (s[1] + e[1]) / 2], q[0] as Ring)));
    p.frontageM = p.street.reduce((s, [a, b]) => s + M.hypot(b[0] - a[0], b[1] - a[1]), 0);
  }
  return drop;
}

const largest = (parts: clip.MultiPolygon): Ring => parts.reduce<Ring>((best, q) => (Math.abs(ringArea(q[0] as Ring)) > Math.abs(ringArea(best)) ? (q[0] as Ring) : best), []);

/** How near a building stands to a street it is on, m. */
const NEAR_M = 34;

/** Dead ends no building stands on, but for those that lead to one of `keep`. */
export function idleStreets(g: RoadGraph, buildings: Building[], keep: P2[]): Set<number> {
  const cell = 40, near = new Map<string, P2[]>(), key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  const put = (p: P2) => { const k = key(p[0], p[1]), l = near.get(k); if (l) l.push(p); else near.set(k, [p]); };
  for (const b of buildings) for (const p of b.outer) put(p);
  for (const p of keep) put(p);
  const used = (p: P2) => {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (near.get(key(p[0] + a * cell, p[1] + b * cell))?.some((q) => M.hypot(q[0] - p[0], q[1] - p[1]) < NEAR_M)) return true;
    return false;
  };
  const drop = new Set<number>();
  for (const { edges, lengthM } of deadEnds(g)) {
    // From its end to a little short of the junction, where the houses are those of the other street.
    let left = Math.max(1, lengthM - NEAR_M - 8), idle = true;
    for (const k of edges) {
      if (left <= 0 || !idle) break;
      const [a, b] = ends(g, k), l = M.hypot(b[0] - a[0], b[1] - a[1]);
      const last = edges.indexOf(k), from = last + 1 < edges.length ? shared(k, edges[last + 1]) : junctionSide(k);
      const [p, q] = from ? [a, b] : [b, a];
      for (let s = 0; s <= Math.min(l, left) && idle; s += 10) idle = !used([p[0] + ((q[0] - p[0]) * s) / l, p[1] + ((q[1] - p[1]) * s) / l]);
      left -= l;
    }
    if (idle) for (const k of edges) drop.add(k);
  }
  return drop;
  /** Whether the street runs from a to b on its way to the junction. */
  function shared(k: number, next: number): boolean { const e = g.edges[k], n = g.edges[next]; return e.b === n.a || e.b === n.b; }
  function junctionSide(k: number): boolean { const e = g.edges[k]; return g.adj[e.b].length > 2; }
}

/** Lanes and streets of the old quarters simply stop at the last house: no turning circle there. */
export function plainEnds(g: RoadGraph, round: (x: number, y: number) => boolean): void {
  g.nodes.forEach((n, v) => { if (g.adj[v].length === 1 && !round(n.x, n.y)) n.plain = true; });
}
