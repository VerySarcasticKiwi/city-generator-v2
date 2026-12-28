/** Dead ends that lead nowhere: a street left over inside the ground of a school or a park, or one that
 * no building stands on, is taken back. */

import type { Block } from "../blocks";
import type { Building } from "../buildings";
import * as clip from "../clip";
import { boundsOf, closeRing, disc, distToSegment, openRing, ringArea, strip, type P2, type Ring } from "../geom";
import { pointInRing } from "../buildings";
import { MIN_FRONTAGE_M, type Parcel } from "../parcels";
import { rowOf } from "../roads/classes";
import { filterEdges, type RoadGraph } from "../roads/graph";
import type { Landmark } from "../special/landmarks";
import type { Roundabout } from "../euro/roundabouts";
import { M } from "../dmath";

/** `nodes`: from its end to the junction, one more than the edges. */
interface DeadEnd { nodes: number[]; edges: number[]; lengthM: number }

/** Every dead end of small streets, back to the first junction (or, with `toMain`, to where it runs on
 * as a main road). */
function deadEnds(g: RoadGraph, toMain = false): DeadEnd[] {
  const out: DeadEnd[] = [];
  g.nodes.forEach((_, n) => {
    if (g.adj[n].length !== 1) return;
    const edges: number[] = [], nodes = [n];
    let v = n, lengthM = 0;
    for (let k = g.adj[n][0]; ; ) {
      const e = g.edges[k], w = e.a === v ? e.b : e.a;
      if (e.cls !== "local" || e.bridge) {
        if (toMain && edges.length) out.push({ nodes, edges, lengthM });
        return;
      }
      edges.push(k);
      lengthM += M.hypot(g.nodes[w].x - g.nodes[v].x, g.nodes[w].y - g.nodes[v].y);
      v = w;
      nodes.push(v);
      if (g.adj[v].length !== 2) break;
      k = g.adj[v][0] === k ? g.adj[v][1] : g.adj[v][0];
    }
    if (g.adj[v].length > 2) out.push({ nodes, edges, lengthM });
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
 * on them) close over the gap, but not over `held` ground. With that given, a street that is a lot's
 * only way out stays. */
export function fillStubs(g: RoadGraph, parcels: Parcel[], blocks: Block[], landmarks: Landmark[], held?: Ring[]): Set<number> {
  const drop = new Set<number>(), boxes = parcels.map((p) => boundsOf(p.outer));
  const lotAt = (x: number, y: number) => parcels.findIndex((p, i) => x > boxes[i][0] && y > boxes[i][1] && x < boxes[i][2] && y < boxes[i][3] && pointInRing([x, y], p.outer) && !p.holes.some((h) => pointInRing([x, y], h)));
  const filled = new Map<number, clip.Polygon[]>();
  for (const { edges } of deadEnds(g)) {
    let lot = -1;
    const inside = edges.every((k) => {
      const [a, b] = ends(g, k), l = M.hypot(b[0] - a[0], b[1] - a[1]) || 1, off = rowOf(g, g.edges[k]) / 2 + 3;
      return [1, -1].every((side) => {
        // (By its junction the street still runs between the corners of the lot.)
        const q = lotAt((a[0] + b[0]) / 2 - (side * off * (b[1] - a[1])) / l, (a[1] + b[1]) / 2 + (side * off * (b[0] - a[0])) / l);
        if (q < 0 || (lot >= 0 && q !== lot)) return false;
        lot = q;
        return true;
      });
    });
    if (!inside || lot < 0) continue;
    if (held) {
      const own = (p: P2) => edges.some((k) => { const [a, b] = ends(g, k); return distToSegment(p, a, b) < rowOf(g, g.edges[k]) / 2 + 11; });
      if (!parcels[lot].street.some(([a, b]) => M.hypot(b[0] - a[0], b[1] - a[1]) > 12 && !own([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]))) continue;
    }
    for (const k of edges) {
      drop.add(k);
      const [a, b] = ends(g, k), hw = rowOf(g, g.edges[k]) / 2 + 1;
      filled.set(lot, [...(filled.get(lot) ?? []), [closeRing(strip(a, b, hw))], [closeRing(disc(a, hw + 9.5, 16))], [closeRing(disc(b, hw + 9.5, 16))]]);
    }
  }
  fillIn(g, drop, filled, parcels, blocks, landmarks, held);
  return drop;
}

/** Lots grow over the gaps that streets leave. */
function fillIn(g: RoadGraph, drop: ReadonlySet<number>, filled: Map<number, clip.Polygon[]>, parcels: Parcel[], blocks: Block[], landmarks: Landmark[], held?: Ring[]): void {
  const boxes = parcels.map((p) => boundsOf(p.outer));
  for (const [i, gaps] of filled) {
    const p = parcels[i], was = Math.abs(ringArea(p.outer)), [x0, y0, x1, y1] = boxes[i];
    const roads = g.edgesNear(x0 - 20, y0 - 20, x1 + 20, y1 + 20).filter((k) => !drop.has(k)).flatMap((k): clip.Polygon[] => {
      const [a, b] = ends(g, k), hw = rowOf(g, g.edges[k]) / 2;
      return [[closeRing(strip(a, b, hw))], [closeRing(disc(a, hw, 12))], [closeRing(disc(b, hw, 12))]];
    });
    // Only the ground of the gap itself: nothing of the lots beside it.
    const others = parcels.flatMap((q, j): clip.Polygon[] => (j !== i && boxes[j][0] < x1 + 20 && boxes[j][1] < y1 + 20 && boxes[j][2] > x0 - 20 && boxes[j][3] > y0 - 20 ? [[closeRing(q.outer)]] : []));
    const kept = (held ?? []).flatMap((r): clip.Polygon[] => { const h = boundsOf(r); return h[0] < x1 + 20 && h[1] < y1 + 20 && h[2] > x0 - 20 && h[3] > y0 - 20 ? [[closeRing(r)]] : []; });
    const land = clip.union([closeRing(p.outer)], clip.difference(clip.union(gaps[0], ...gaps.slice(1)), ...roads, ...others, ...kept));
    if (!land.length) continue;
    const ring = openRing(largest(land)), up = ringArea(ring) > 0 ? ring : [...ring].reverse();
    const same = (r: Ring) => Math.abs(Math.abs(ringArea(r)) - was) < 0.5 && Math.abs(r[0][0] - p.outer[0][0]) + Math.abs(r[0][1] - p.outer[0][1]) < x1 - x0 + y1 - y0;
    for (const l of landmarks) if (l.parcel === i) {
      if (same(l.site)) l.site = up;
      for (const q of l.ground) if (same(q.ring)) q.ring = up;
      l.parking = l.parking.map((q) => (same(q) ? up : q));
    }
    const block = blocks.find((b) => b.id === p.block);
    // Water that a lot reached round to its own edge now lies inside it.
    const inner = held ? holesOf(land) : [];
    if (block) {
      const old = block.outer, sides = old.flatMap((a, k): [P2, P2][] => (block.frontage[k] ? [[a, old[(k + 1) % old.length]]] : []));
      const grown = same(old) ? up : openRing(largest(clip.union([closeRing(old)], [closeRing(up)])));
      block.outer = ringArea(grown) > 0 ? grown : [...grown].reverse();
      block.holes.push(...inner);
      block.areaM2 = Math.abs(ringArea(grown)) - block.holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);
      block.frontage = block.outer.map((a, k) => { const b = block.outer[(k + 1) % grown.length], m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; return sides.some(([s, e]) => distToSegment(m, s, e) < 0.6); });
    }
    p.outer = up;
    p.holes.push(...inner);
    p.areaM2 = Math.abs(ringArea(up)) - p.holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);
    p.street = p.street.filter(([s, e]) => !gaps.some((q) => pointInRing([(s[0] + e[0]) / 2, (s[1] + e[1]) / 2], q[0] as Ring)));
    p.frontageM = p.street.reduce((s, [a, b]) => s + M.hypot(b[0] - a[0], b[1] - a[1]), 0);
  }
}

/** Closes the gaps of streets that were given up: the lot that lies along most of one takes its ground. */
export function closeGaps(g: RoadGraph, drop: ReadonlySet<number>, parcels: Parcel[], blocks: Block[], landmarks: Landmark[], held: Ring[], water: Ring[][], largestLot: (zone: number) => number): void {
  const boxes = parcels.map((p) => boundsOf(p.outer)), seen = new Set<number>(), filled = new Map<number, clip.Polygon[]>(), grown = new Map<number, number>();
  for (const first of [...drop].sort((a, b) => a - b)) {
    if (seen.has(first)) continue;
    seen.add(first);
    const street = [first];
    for (let q = 0; q < street.length; q++) for (const n of [g.edges[street[q]].a, g.edges[street[q]].b]) for (const k of g.adj[n]) if (drop.has(k) && !seen.has(k)) { seen.add(k); street.push(k); }
    const gaps = street.flatMap((k): clip.Polygon[] => {
      const [a, b] = ends(g, k), hw = rowOf(g, g.edges[k]) / 2 + 1, end = (n: number) => (g.adj[n].length === 1 ? 9.5 : 0);
      return [[closeRing(strip(a, b, hw))], [closeRing(disc(a, hw + end(g.edges[k].a), 16))], [closeRing(disc(b, hw + end(g.edges[k].b), 16))]];
    });
    const all = gaps.map((q) => boundsOf(q[0] as Ring));
    const x0 = Math.min(...all.map((b) => b[0])) - 20, y0 = Math.min(...all.map((b) => b[1])) - 20, x1 = Math.max(...all.map((b) => b[2])) + 20, y1 = Math.max(...all.map((b) => b[3])) + 20;
    const near = parcels.flatMap((_, j) => (boxes[j][0] < x1 && boxes[j][1] < y1 && boxes[j][2] > x0 && boxes[j][3] > y0 ? [j] : []));
    const roads = g.edgesNear(x0, y0, x1, y1).filter((k) => !drop.has(k)).flatMap((k): clip.Polygon[] => {
      const [a, b] = ends(g, k), hw = rowOf(g, g.edges[k]) / 2;
      return [[closeRing(strip(a, b, hw))], [closeRing(disc(a, hw, 12))], [closeRing(disc(b, hw, 12))]];
    });
    const kept = held.flatMap((r): clip.Polygon[] => { const h = boundsOf(r); return h[0] < x1 && h[1] < y1 && h[2] > x0 && h[3] > y0 ? [[closeRing(r)]] : []; });
    const wet = water.flatMap((w): clip.Polygon[] => { const h = boundsOf(w[0]); return h[0] < x1 && h[1] < y1 && h[2] > x0 && h[3] > y0 ? [w.map(closeRing)] : []; });
    const land = clip.difference(clip.union(gaps[0], ...gaps.slice(1)), ...roads, ...kept, ...wet, ...near.map((j): clip.Polygon => [closeRing(parcels[j].outer)]));
    for (const part of land) {
      const ring = openRing(part[0] as Ring), areaM2 = Math.abs(ringArea(ring));
      if (areaM2 < 30) continue;
      // Whose land lies along it.
      const beside = new Map<number, number>();
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length], l = M.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(l / 4);
        for (let s = 0; s < n; s++) for (const side of [1.2, -1.2]) {
          const f = (s + 0.5) / n, q: P2 = [a[0] + (b[0] - a[0]) * f - (side * (b[1] - a[1])) / (l || 1), a[1] + (b[1] - a[1]) * f + (side * (b[0] - a[0])) / (l || 1)];
          const j = near.find((k) => q[0] > boxes[k][0] && q[1] > boxes[k][1] && q[0] < boxes[k][2] && q[1] < boxes[k][3] && pointInRing(q, parcels[k].outer));
          if (j !== undefined) beside.set(j, (beside.get(j) ?? 0) + l / n);
        }
      });
      // Not one that would lose its own street by it, or grow out of its district.
      const fits = (k: number): boolean => {
        const taken = [ring, ...(filled.get(k) ?? []).map((q) => q[0] as Ring)];
        const left = parcels[k].street.filter(([a, b]) => !taken.some((r) => pointInRing([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], r))).reduce((s, [a, b]) => s + M.hypot(b[0] - a[0], b[1] - a[1]), 0);
        return left >= MIN_FRONTAGE_M && parcels[k].areaM2 + (grown.get(k) ?? 0) + areaM2 <= largestLot(parcels[k].zone);
      };
      const lot = [...beside].filter(([k]) => !parcels[k].holes.length && fits(k)).sort((p, q) => q[1] - p[1] || p[0] - q[0])[0]?.[0];
      if (lot !== undefined) grown.set(lot, (grown.get(lot) ?? 0) + areaM2);
      if (lot !== undefined) filled.set(lot, [...(filled.get(lot) ?? []), [closeRing(ring)]]);
    }
  }
  fillIn(g, drop, filled, parcels, blocks, landmarks, held);
}

const largest = (parts: clip.MultiPolygon): Ring => parts.reduce<Ring>((best, q) => (Math.abs(ringArea(q[0] as Ring)) > Math.abs(ringArea(best)) ? (q[0] as Ring) : best), []);

/** Holes of the largest piece, slivers aside. */
const holesOf = (land: clip.MultiPolygon): Ring[] => {
  const ring = largest(land);
  return (land.find((q) => q[0] === ring)?.slice(1) ?? []).map((h) => openRing(h as Ring)).filter((h) => Math.abs(ringArea(h)) > 1);
};

/** How near a building stands to a street it is on, m. */
const NEAR_M = 34;

/** Dead ends no building stands on, but for those that lead to one of `keep`. With `trim`, a street
 * that runs on past its last building is cut back too. */
export function idleStreets(g: RoadGraph, buildings: Building[], keep: P2[], nearM = NEAR_M, trim = false): Set<number> {
  const cell = Math.max(40, nearM), near = new Map<string, P2[]>(), key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  const put = (p: P2) => { const k = key(p[0], p[1]), l = near.get(k); if (l) l.push(p); else near.set(k, [p]); };
  for (const b of buildings) b.outer.forEach((p, i) => {
    put(p);
    if (!trim) return;
    // (A big shed's corners are far apart.)
    const q = b.outer[(i + 1) % b.outer.length], n = Math.floor(M.hypot(q[0] - p[0], q[1] - p[1]) / 20);
    for (let k = 1; k < n; k++) put([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  });
  for (const p of keep) put(p);
  const used = (p: P2) => {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (near.get(key(p[0] + a * cell, p[1] + b * cell))?.some((q) => M.hypot(q[0] - p[0], q[1] - p[1]) < nearM)) return true;
    return false;
  };
  const drop = new Set<number>();
  const at = (v: number): P2 => [g.nodes[v].x, g.nodes[v].y];
  for (const { nodes, edges, lengthM } of deadEnds(g, trim)) {
    // From its end to a little short of the junction, where the houses are those of the other street.
    let left = Math.max(1, lengthM - nearM - 8), idle = true;
    for (let i = 0; i < edges.length && left > 0 && idle; i++) {
      const p = at(nodes[i]), q = at(nodes[i + 1]), l = M.hypot(q[0] - p[0], q[1] - p[1]);
      for (let s = 0; s <= Math.min(l, left) && idle; s += 10) idle = !used([p[0] + ((q[0] - p[0]) * s) / l, p[1] + ((q[1] - p[1]) * s) / l]);
      left -= l;
    }
    if (idle) for (const k of edges) drop.add(k);
    else if (trim) {
      // Cut back to where the last building stands.
      for (let i = 0; i < edges.length; i++) {
        const p = at(nodes[i]), q = at(nodes[i + 1]), l = M.hypot(q[0] - p[0], q[1] - p[1]);
        let s = 0;
        while (s <= l && !used([p[0] + ((q[0] - p[0]) * s) / l, p[1] + ((q[1] - p[1]) * s) / l])) s += 5;
        if (s > (i === edges.length - 1 ? l - 25 : l)) { drop.add(edges[i]); continue; }
        const cut = Math.min(s, l - 12), end = g.nodes[nodes[i]], next = g.nodes[nodes[i + 1]];
        if (cut >= 10) for (const c of ["x", "y", "z"] as const) end[c] += ((next[c] - end[c]) * cut) / l;
        break;
      }
    }
  }
  return drop;
}

/** Lanes and streets of the old quarters simply stop at the last house: no turning circle there. */
export function plainEnds(g: RoadGraph, round: (x: number, y: number) => boolean): void {
  g.nodes.forEach((n, v) => { if (g.adj[v].length === 1 && !round(n.x, n.y)) n.plain = true; });
}
