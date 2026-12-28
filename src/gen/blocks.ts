/** City blocks: the land between streets.
 *
 * Each bounded face of the planar road graph is a block before the streets are taken out. The
 * street right-of-way (pavement plus sidewalk and verge, half on each side of the centreline) is
 * cut away with round corners at junctions and a turning circle at cul-de-sacs, leaving the
 * private land that parcels are drawn on. A block side that faces a highway is not street
 * frontage: lots are not reached from freeways. Land held by the railway or the airport is cut out
 * too, and block sides along it are not frontage either.
 *
 * Streets that run out from the edge of town into open country have no enclosed block beside
 * them, yet real ones are lined with houses. For those, the land within a lot depth of the street
 * (EDGE_LOT_DEPTH_M beyond the right-of-way) becomes a block of its own, so the town edge has
 * houses along its last streets instead of empty cul-de-sacs. */

import { isInfield, isLimitedAccess } from "./roads/interchanges";
import * as clip from "./clip";
import type { MultiPolygon, Polygon } from "./clip";
import { extractFaces } from "./roads/faces";
import { CUL_DE_SAC_PAVED_RADIUS_M, EURO_TURNING_RADIUS_M, rowOf } from "./roads/classes";
import type { RoadGraph } from "./roads/graph";
import { disc, distToSegment, segDist2, openRing, ringArea, strip, type P2, type Ring } from "./geom";
import { M } from "./dmath";

export interface Block {
  id: number;
  /** Outer boundary, counter-clockwise. */
  outer: Ring;
  holes: Ring[];
  areaM2: number;
  /** Per outer edge i (from outer[i] to outer[i+1]): true where it faces a street lots can use. */
  frontage: boolean[];
  /** A band of lots along a street at the edge of town, not an enclosed block. */
  edge?: true;
}

/** Depth of the band of lots laid along a street that has open country on both sides, m. */
export const EDGE_LOT_DEPTH_M = 45;
/** Land left over smaller than this is a traffic-island sliver, not a block. */
export const MIN_BLOCK_M2 = 150;
/** Verge between pavement edge and right-of-way line at a cul-de-sac. */
const BULB_VERGE_M = 3;
/** Consecutive sides within 1° of the run's direction are treated as one straight street. */
const COLLINEAR_COS = M.cos(Math.PI / 180);

export function buildBlocks(
  g: RoadGraph, reserved: Ring[] = [], bounds?: { widthM: number; heightM: number },
  /** Lot depth for a band along a town-edge street at (x, y); EDGE_LOT_DEPTH_M if not given. */
  edgeDepth: (x: number, y: number) => number = () => EDGE_LOT_DEPTH_M,
  /** Rivers, lakes and sea (outer ring then islands): no block takes land under water. */
  water: Polygon[] = [],
  /** Squares and roundabouts: taken out of the blocks, whose sides along them are frontage. */
  open: Ring[] = [],
): Block[] {
  const plazas = open.map((r) => ({ ring: closed(r), x0: Math.min(...r.map((p) => p[0])), y0: Math.min(...r.map((p) => p[1])), x1: Math.max(...r.map((p) => p[0])), y1: Math.max(...r.map((p) => p[1])) }));
  const wet = water.map((rings) => {
    const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]);
    return { rings: rings.map(closed), x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
  const held = reserved.map((r) => {
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    return { ring: closed(r), x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
  const deg = new Uint16Array(g.nodes.length);
  for (const e of g.edges) { deg[e.a]++; deg[e.b]++; }
  const hw = (k: number) => rowOf(g, g.edges[k]) / 2;
  const nodeR = new Float64Array(g.nodes.length);
  g.edges.forEach((e, k) => {
    nodeR[e.a] = Math.max(nodeR[e.a], hw(k));
    nodeR[e.b] = Math.max(nodeR[e.b], hw(k));
  });
  g.nodes.forEach((node, n) => {
    if (deg[n] === 1 && !node.plain) nodeR[n] = Math.max(nodeR[n], (g.euro ? EURO_TURNING_RADIUS_M : CUL_DE_SAC_PAVED_RADIUS_M) + BULB_VERGE_M);
  });

  // Edge lookup: a face walk gives node sequences; map node pairs to edge ids.
  const edgeOf = new Map<string, number>();
  g.edges.forEach((e, k) => edgeOf.set(e.a < e.b ? `${e.a},${e.b}` : `${e.b},${e.a}`, k));
  const P = (n: number): P2 => [g.nodes[n].x, g.nodes[n].y];

  const blocks: Block[] = [];
  for (const f of extractFaces(g)) {
    if (f.area <= MIN_BLOCK_M2) continue;
    if (isInfield(g, f.nodes)) continue; // interchange infield: grass
    const ring: Ring = f.nodes.map(P);
    // Group the face's sides into straight runs (lattice streets are chains of short edges), so
    // the clipper gets one strip per run and a rounded corner only where direction changes.
    const m = f.nodes.length;
    const steps: { a: number; b: number; k: number }[] = [];
    for (let i = 0; i < m; i++) {
      const a = f.nodes[i], b = f.nodes[(i + 1) % m];
      const k = edgeOf.get(a < b ? `${a},${b}` : `${b},${a}`);
      if (k !== undefined) steps.push({ a, b, k });
    }
    if (!steps.length) continue;
    let s0 = steps.findIndex((st) => deg[st.a] !== 2);
    if (s0 < 0) s0 = 0;
    const edges = new Set<number>();
    const cut: Polygon[] = [];
    const corners = new Set<number>();
    let run: { a: number; b: number; k: number; dir: P2 } | null = null;
    const flush = () => {
      if (!run) return;
      cut.push([closed(strip(P(run.a), P(run.b), hw(run.k)))]);
      corners.add(run.a);
      corners.add(run.b);
      run = null;
    };
    for (let j = 0; j < steps.length; j++) {
      const st = steps[(s0 + j) % steps.length];
      edges.add(st.k);
      const A = P(st.a), B = P(st.b);
      const len = M.hypot(B[0] - A[0], B[1] - A[1]) || 1;
      const dir: P2 = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
      const r: { a: number; b: number; k: number; dir: P2 } | null = run;
      if (r && deg[st.a] === 2 && g.edges[r.k].cls === g.edges[st.k].cls && g.edges[r.k].rowM === g.edges[st.k].rowM && dir[0] * r.dir[0] + dir[1] * r.dir[1] > COLLINEAR_COS) {
        r.b = st.b;
        continue;
      }
      flush();
      run = { a: st.a, b: st.b, k: st.k, dir };
    }
    flush();
    for (const n of corners) cut.push([closed(disc(P(n), nodeR[n], deg[n] === 2 ? 8 : 12))]);
    // A broad lane that meets a narrow one at a slant reaches across it.
    if (g.steep) for (const n of corners) for (const k of g.adj[n]) if (!edges.has(k) && g.edges[k].rowM) cut.push([closed(strip(P(g.edges[k].a), P(g.edges[k].b), hw(k)))]);
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    const fx0 = Math.min(...xs), fy0 = Math.min(...ys), fx1 = Math.max(...xs), fy1 = Math.max(...ys);
    const heldHere = held.filter((h) => h.x1 > fx0 && h.x0 < fx1 && h.y1 > fy0 && h.y0 < fy1).map((h) => h.ring);
    for (const h of heldHere) cut.push([h]);
    for (const h of plazas) if (h.x1 > fx0 && h.x0 < fx1 && h.y1 > fy0 && h.y0 < fy1) cut.push([h.ring]);
    // A highway the face does not touch can still pass close by: where a ramp leaves it, the land
    // beyond the ramp starts inside the highway's right-of-way.
    const passing = g.edgesNear(fx0 - 50, fy0 - 50, fx1 + 50, fy1 + 50).filter((k) => g.edges[k].cls === "highway" && !edges.has(k));
    for (const k of passing) cut.push([closed(strip(P(g.edges[k].a), P(g.edges[k].b), hw(k)))]);

    let land: MultiPolygon;
    let pools: MultiPolygon;
    try {
      land = clip.difference([closed(dedupe(ring))], ...cut);
      // A river under the street grid (between two bridges, say) takes its share of the block.
      pools = waterIn(wet, fx0, fy0, fx1, fy1);
      if (pools.length && land.length) land = clip.difference(land, pools);
    } catch {
      continue; // degenerate face (numerical trouble in the clipper); leave it unbuilt
    }
    const shore = pools.flat().map((r) => closed(openRing(r as Ring)));
    const highwayEdges = [...edges, ...passing].filter((k) => isLimitedAccess(g.edges[k].cls));
    for (const poly of land) {
      const outer = openRing(poly[0] as Ring);
      const areaM2 = ringArea(outer) - poly.slice(1).reduce((s, h) => s + Math.abs(ringArea(openRing(h as Ring))), 0);
      if (outer.length < 3 || areaM2 < MIN_BLOCK_M2) continue;
      const frontage = outer.map((p, i) => {
        const q = outer[(i + 1) % outer.length];
        const mid: P2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        if (heldHere.some((h) => nearRing(mid, h, 0.5))) return false;
        if (onShore(p, q, shore)) return false; // the riverbank is not a street
        if (!highwayEdges.length) return true;
        // A side faces a highway when its middle lies on the highway's right-of-way line.
        return !highwayEdges.some((k) => distToSegment(mid, P(g.edges[k].a), P(g.edges[k].b)) < hw(k) + 1);
      });
      blocks.push({ id: blocks.length, outer, holes: poly.slice(1).map((h) => openRing(h as Ring)), areaM2, frontage });
    }
  }
  blocks.push(...edgeBlocks(g, hw, nodeR, deg, held, blocks.length, bounds, edgeDepth, wet, plazas.map((p) => p.ring)));
  return blocks;
}

/** Blocks along local streets that lie in the unbounded face of the network (see the header). */
function edgeBlocks(
  g: RoadGraph, hw: (k: number) => number, nodeR: Float64Array, deg: Uint16Array,
  held: { ring: Ring; x0: number; y0: number; x1: number; y1: number }[], firstId: number,
  bounds?: { widthM: number; heightM: number },
  edgeDepth: (x: number, y: number) => number = () => EDGE_LOT_DEPTH_M,
  wet: Wet[] = [],
  plazas: Ring[] = [],
): Block[] {
  const faces = extractFaces(g);
  const P = (n: number): P2 => [g.nodes[n].x, g.nodes[n].y];
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const edgeOf = new Map<string, number>();
  g.edges.forEach((e, k) => edgeOf.set(key(e.a, e.b), k));
  // Local edges with the open country on at least one side.
  const open = new Set<number>();
  const bounded: { ring: Ring; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const f of faces) {
    if (f.area > 1) {
      const ring = f.nodes.map(P);
      const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
      bounded.push({ ring: closed(ring), x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
      continue;
    }
    if (f.area >= -1) continue;
    for (let i = 0; i < f.nodes.length; i++) {
      const k = edgeOf.get(key(f.nodes[i], f.nodes[(i + 1) % f.nodes.length]));
      if (k !== undefined && g.edges[k].cls === "local") open.add(k);
    }
  }
  if (!open.size) return [];
  // Group the open edges into connected pieces and lay a band of lots along each.
  const byNode = new Map<number, number[]>();
  for (const k of open) for (const n of [g.edges[k].a, g.edges[k].b]) byNode.set(n, [...(byNode.get(n) ?? []), k]);
  const seen = new Set<number>();
  const out: Block[] = [];
  const reach = (k: number) => {
    const a = g.nodes[g.edges[k].a], b = g.nodes[g.edges[k].b];
    return hw(k) + edgeDepth((a.x + b.x) / 2, (a.y + b.y) / 2);
  };
  const W = bounds?.widthM ?? Infinity, H = bounds?.heightM ?? Infinity;
  const done: { land: Polygon[]; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const start of open) {
    if (seen.has(start)) continue;
    const group: number[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const k = stack.pop()!;
      group.push(k);
      for (const n of [g.edges[k].a, g.edges[k].b]) for (const k2 of byNode.get(n) ?? []) if (!seen.has(k2)) { seen.add(k2); stack.push(k2); }
    }
    const band: Polygon[] = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const k of group) {
      const e = g.edges[k], a = P(e.a), b = P(e.b), r = reach(k);
      band.push([closed(strip(a, b, r))]);
      // Round the joints and ends; a straight pass-through needs no disc.
      for (const n of [e.a, e.b]) if (deg[n] !== 2) band.push([closed(disc(P(n), r, 12))]);
        // In a bend, the strips of its short pieces leave wedges between them.
        else if (!g.euro && bends(g, n)) band.push([closed(disc(P(n), r, 24))]);
      x0 = Math.min(x0, a[0] - r, b[0] - r); y0 = Math.min(y0, a[1] - r, b[1] - r);
      x1 = Math.max(x1, a[0] + r, b[0] + r); y1 = Math.max(y1, a[1] + r, b[1] + r);
    }
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1);
    if (x1 <= x0 || y1 <= y0) continue;
    const rect: Polygon = [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
    // Take out every road's right-of-way, enclosed blocks and held land nearby.
    const cut: Polygon[] = [];
    const near = g.edgesNear(x0 - 50, y0 - 50, x1 + 50, y1 + 50);
    for (const k of near) cut.push([closed(strip(P(g.edges[k].a), P(g.edges[k].b), hw(k)))]);
    const nodes = new Set<number>();
    for (const k of near) { nodes.add(g.edges[k].a); nodes.add(g.edges[k].b); }
    for (const n of nodes) cut.push([closed(disc(P(n), nodeR[n], deg[n] === 2 ? 8 : 12))]);
    for (const b of bounded) if (b.x1 > x0 && b.x0 < x1 && b.y1 > y0 && b.y0 < y1) cut.push([b.ring]);
    const heldHere = held.filter((h) => h.x1 > x0 && h.x0 < x1 && h.y1 > y0 && h.y0 < y1).map((h) => h.ring);
    for (const h of heldHere) cut.push([h]);
    for (const h of plazas) if (h.some(([x, y]) => x > x0 && x < x1 && y > y0 && y < y1)) cut.push([h]);
    // Bands of separate streets can meet; land already given to one is not given again.
    for (const d of done) if (d.x1 > x0 && d.x0 < x1 && d.y1 > y0 && d.y0 < y1) cut.push(...d.land);
    let land: MultiPolygon;
    let pools: MultiPolygon;
    try {
      const union = clip.intersection(clip.union(band[0], ...band.slice(1)), rect);
      land = clip.difference(union, ...cut);
      pools = waterIn(wet, x0, y0, x1, y1);
      if (pools.length && land.length) land = clip.difference(land, pools);
    } catch {
      continue;
    }
    const shore = pools.flat().map((r) => closed(openRing(r as Ring)));
    if (land.length) done.push({ land: land as Polygon[], x0, y0, x1, y1 });
    const roads = near.filter((k) => !isLimitedAccess(g.edges[k].cls));
    for (const poly of land) {
      const outer = openRing(poly[0] as Ring);
      const areaM2 = ringArea(outer) - poly.slice(1).reduce((s, h) => s + Math.abs(ringArea(openRing(h as Ring))), 0);
      if (outer.length < 3 || areaM2 < MIN_BLOCK_M2) continue;
      // Only the sides on a street's right-of-way line are frontage; the back line is not.
      const frontage = outer.map((p, i) => {
        const q = outer[(i + 1) % outer.length];
        const mid: P2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        if (heldHere.some((h) => nearRing(mid, h, 0.5))) return false;
        if (onShore(p, q, shore)) return false;
        return roads.some((k) => {
          const A = g.nodes[g.edges[k].a], B = g.nodes[g.edges[k].b], m = hw(k) + 1.5, x = mid[0], y = mid[1];
          if (Math.min(A.x, B.x) > x + m || Math.max(A.x, B.x) < x - m || Math.min(A.y, B.y) > y + m || Math.max(A.y, B.y) < y - m) return false;
          return segDist2(x, y, A.x, A.y, B.x, B.y) < m * m;
        });
      });
      if (!frontage.some(Boolean)) continue;
      out.push({ id: firstId + out.length, outer, holes: poly.slice(1).map((h) => openRing(h as Ring)), areaM2, frontage, edge: true });
    }
  }
  return out;
}

/** Whether a street turns at a node it runs through. */
function bends(g: RoadGraph, n: number): boolean {
  const [p, q] = g.adj[n].map((k) => g.nodes[g.edges[k].a === n ? g.edges[k].b : g.edges[k].a]), c = g.nodes[n];
  const ux = c.x - p.x, uy = c.y - p.y, vx = q.x - c.x, vy = q.y - c.y;
  return Math.abs(ux * vy - uy * vx) > 0.03 * M.hypot(ux, uy) * M.hypot(vx, vy);
}

interface Wet { rings: Ring[]; x0: number; y0: number; x1: number; y1: number }

/** The water inside a box (1 m larger all round), cut out of the big outlines so later
 * clipping and shore tests stay local. */
function waterIn(wet: Wet[], x0: number, y0: number, x1: number, y1: number): MultiPolygon {
  const near = wet.filter((w) => w.x1 > x0 && w.x0 < x1 && w.y1 > y0 && w.y0 < y1);
  if (!near.length) return [];
  const box: Polygon = [[[x0 - 1, y0 - 1], [x1 + 1, y0 - 1], [x1 + 1, y1 + 1], [x0 - 1, y1 + 1], [x0 - 1, y0 - 1]]];
  return near.flatMap((w) => clip.intersection(w.rings, box));
}

function onShore(p: P2, q: P2, shore: Ring[]): boolean {
  const mid: P2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  return shore.some((h) => nearRing(mid, h, 0.5));
}

function nearRing(p: P2, r: Ring, eps: number): boolean {
  for (let i = 0; i < r.length - 1; i++) if (distToSegment(p, r[i], r[i + 1]) < eps) return true;
  return false;
}

function closed(r: Ring): Ring {
  return [...r, r[0]];
}

/** Face walks repeat nodes where a dead-end street pokes into the block; drop zero-length steps. */
function dedupe(r: Ring): Ring {
  return openRing(r, 1e-3);
}
