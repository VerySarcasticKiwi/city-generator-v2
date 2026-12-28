/** Planar road graph. Every crossing is a node, edges never overlap, and nearby endpoints
 * snap together. Edges are straight segments; curves are chains of short edges. */

import type { RoadClass } from "./classes";
import { M } from "../dmath";

export interface RoadNode {
  x: number;
  y: number;
  /** Road surface elevation, metres. Set after layout. */
  z: number;
  /** Grade-separated crossing: the higher-class road passes at `z`, lower roads at `zMinor`. */
  overpass?: boolean;
  zMinor?: number;
  /** A dead end without a turning circle (Mediterranean cities). */
  plain?: true;
}

/** Elevation of a node as seen by an edge of the given class (differs only at overpasses). */
export function zFor(n: RoadNode, cls: RoadClass): number {
  return n.overpass && cls !== "highway" ? n.zMinor! : n.z;
}

export interface RoadEdge {
  a: number;
  b: number;
  cls: RoadClass;
  bridge: boolean;
  /** How a street is laid out within its class's width (src/gen/euro/transit.ts, src/gen/us/streets.ts). */
  variant?: RoadVariant;
  /** From front to front, m, where it is narrower than its class (src/gen/med/lanes.ts). */
  rowM?: number;
}

/** Tram tracks in the middle, bike lanes along the kerbs, both, closed to cars, or two lanes each way. */
export type EuroVariant = "tram" | "bike" | "tram-bike" | "ped" | "wide";
/** American main roads narrower than five lanes, and residential streets that collect a neighbourhood's traffic. */
export type AmericanVariant = "three" | "two" | "collector";
export type RoadVariant = EuroVariant | AmericanVariant;

export interface Pt {
  x: number;
  y: number;
}

/** Endpoints closer than this merge into one node. */
export const SNAP_M = 12;
/** Edges leaving a node closer than this angle to an existing one are rejected as duplicates. */
export const MIN_ANGLE_RAD = (12 * Math.PI) / 180;
/** Local streets meet other roads at 30° or more: sharper forks leave sliver lots and corners no
 * kerb can be drawn around, and street design manuals ask for close to 90° (at least 60–75°). */
export const LOCAL_MIN_ANGLE_RAD = (30 * Math.PI) / 180;
const HASH_M = 100;

export class RoadGraph {
  /** European streets, with their own widths (`specsOf`). */
  euro?: true;
  /** Streets that climb steeper than their class usually does: a Mediterranean hill town's. */
  steep?: true;
  nodes: RoadNode[] = [];
  edges: RoadEdge[] = [];
  /** Edge ids per node. */
  adj: number[][] = [];
  private nodeHash = new Map<number, number[]>();
  private edgeHash = new Map<number, number[]>();

  addNode(p: Pt): number {
    const id = this.nodes.length;
    this.nodes.push({ x: p.x, y: p.y, z: 0 });
    this.adj.push([]);
    const key = hashKey(Math.floor(p.x / HASH_M), Math.floor(p.y / HASH_M));
    let cell = this.nodeHash.get(key);
    if (!cell) this.nodeHash.set(key, (cell = []));
    cell.push(id);
    return id;
  }

  nearestNode(p: Pt, within: number): number {
    let best = -1, bd = within;
    this.forCells(p.x - within, p.y - within, p.x + within, p.y + within, this.nodeHash, (id) => {
      const n = this.nodes[id];
      const d = M.hypot(n.x - p.x, n.y - p.y);
      if (d < bd) { bd = d; best = id; }
    });
    return best;
  }

  /** Edge ids whose bounding box may touch the given box. */
  edgesNear(x0: number, y0: number, x1: number, y1: number): number[] {
    const out = new Set<number>();
    this.forCells(x0, y0, x1, y1, this.edgeHash, (id) => out.add(id));
    return [...out];
  }

  hasEdge(a: number, b: number): boolean {
    return this.adj[a].some((e) => {
      const ed = this.edges[e];
      return (ed.a === a && ed.b === b) || (ed.a === b && ed.b === a);
    });
  }

  /** Adds a road segment from p to q, snapping ends and splitting at every crossing.
   * Returns the node ids along the new road. */
  addSegment(p: Pt, q: Pt, cls: RoadClass, bridge = false): number[] {
    const ia = this.snapPoint(p);
    const ib = this.snapPoint(q);
    if (ia === ib) return [ia];
    const chain = [ia];
    this.connect(ia, ib, cls, bridge, chain, 0);
    return chain;
  }

  /** Joins u to v. Splits at the first crossing (or an existing node lying on the way) and recurses,
   * so every piece that is finally inserted crosses nothing. */
  private connect(u: number, v: number, cls: RoadClass, bridge: boolean, chain: number[], depth: number): void {
    if (u === v) return;
    if (depth > 400) return;
    const A = this.nodes[u], B = this.nodes[v];
    const dx = B.x - A.x, dy = B.y - A.y;
    let first: { t: number; e: number } | null = null;
    const pad = 1;
    for (const e of this.edgesNear(Math.min(A.x, B.x) - pad, Math.min(A.y, B.y) - pad, Math.max(A.x, B.x) + pad, Math.max(A.y, B.y) + pad)) {
      const ed = this.edges[e];
      if (ed.a === u || ed.b === u || ed.a === v || ed.b === v) continue;
      const r = segIntersect(A, B, this.nodes[ed.a], this.nodes[ed.b]);
      if (r && r.t > 1e-9 && r.t < 1 - 1e-9 && (!first || r.t < first.t)) first = { t: r.t, e };
    }
    // An existing node lying (within 1 m) on the way counts as a junction.
    let onWay: { t: number; n: number } | null = null;
    this.forCells(Math.min(A.x, B.x) - 1, Math.min(A.y, B.y) - 1, Math.max(A.x, B.x) + 1, Math.max(A.y, B.y) + 1, this.nodeHash, (id) => {
      if (id === u || id === v) return;
      const n = this.nodes[id];
      const t = projT(A, B, n);
      if (t <= 1e-9 || t >= 1 - 1e-9) return;
      if (M.hypot(A.x + t * dx - n.x, A.y + t * dy - n.y) < 1 && (!onWay || t < onWay.t)) onWay = { t, n: id };
    });
    const ow = onWay as { t: number; n: number } | null;
    if (ow && (!first || ow.t <= first.t)) {
      this.connect(u, ow.n, cls, bridge, chain, depth + 1);
      this.connect(ow.n, v, cls, bridge, chain, depth + 1);
      return;
    }
    if (first) {
      const c = { x: A.x + first.t * dx, y: A.y + first.t * dy };
      let n = this.nearestNode(c, SNAP_M);
      if (n === u || n === v || n < 0 || !this.touchesEdgeEnd(first.e, n)) n = this.splitEdge(first.e, c);
      this.connect(u, n, cls, bridge, chain, depth + 1);
      this.connect(n, v, cls, bridge, chain, depth + 1);
      return;
    }
    if (this.hasEdge(u, v)) {
      chain.push(v);
      return;
    }
    if (this.tooCloseInAngle(u, v, cls) || this.tooCloseInAngle(v, u, cls)) return;
    this.insertEdge(u, v, cls, bridge);
    chain.push(v);
  }

  /** True if node n is an endpoint of edge e (so snapping the crossing to n keeps the crossed road intact). */
  private touchesEdgeEnd(e: number, n: number): boolean {
    const ed = this.edges[e];
    return ed.a === n || ed.b === n;
  }

  /** Moves edge e's end at node `from` onto node `to` (leaving `from` behind, unconnected by e). */
  reattach(e: number, from: number, to: number): void {
    const ed = this.edges[e];
    if (ed.a === from) ed.a = to; else if (ed.b === from) ed.b = to; else return;
    this.adj[from] = this.adj[from].filter((x) => x !== e);
    this.adj[to].push(e);
    this.indexEdge(e);
  }

  /** Splits edge e at point p (assumed on it). Returns the new node id. */
  splitEdge(e: number, p: Pt): number {
    const ed = this.edges[e];
    const id = this.addNode(p);
    const oldB = ed.b;
    // Shrink e to (a, id), add (id, oldB).
    this.adj[oldB] = this.adj[oldB].filter((x) => x !== e);
    ed.b = id;
    this.adj[id].push(e);
    this.indexEdge(e);
    this.insertEdge(id, oldB, ed.cls, ed.bridge);
    return id;
  }

  /** Number of edges at each node. */
  degree(n: number): number {
    return this.adj[n].length;
  }

  /** Adds an edge between existing nodes as-is, with no planarity checks. For copying a valid graph. */
  addEdge(a: number, b: number, cls: RoadClass, bridge: boolean): number {
    return this.insertEdge(a, b, cls, bridge);
  }

  private insertEdge(a: number, b: number, cls: RoadClass, bridge: boolean): number {
    const id = this.edges.length;
    this.edges.push({ a, b, cls, bridge });
    this.adj[a].push(id);
    this.adj[b].push(id);
    this.indexEdge(id);
    return id;
  }

  private indexEdge(id: number): void {
    const ed = this.edges[id];
    const A = this.nodes[ed.a], B = this.nodes[ed.b];
    this.forCellKeys(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.max(A.x, B.x), Math.max(A.y, B.y), (key) => {
      let cell = this.edgeHash.get(key);
      if (!cell) this.edgeHash.set(key, (cell = []));
      if (!cell.includes(id)) cell.push(id);
    });
  }

  /** Snaps to a node, else onto an edge (splitting it), else makes a new node. */
  /** Where `addSegment` would put an end given at p (an existing node, a point on an edge, or p). */
  snapTarget(p: Pt): Pt {
    const n = this.nearestNode(p, SNAP_M);
    if (n >= 0) return { x: this.nodes[n].x, y: this.nodes[n].y };
    let bd = SNAP_M, bp: Pt = p;
    for (const e of this.edgesNear(p.x - SNAP_M, p.y - SNAP_M, p.x + SNAP_M, p.y + SNAP_M)) {
      const ed = this.edges[e];
      const C = this.nodes[ed.a], D = this.nodes[ed.b];
      const t = projT(C, D, p);
      if (t <= 0 || t >= 1) continue;
      const x = C.x + t * (D.x - C.x), y = C.y + t * (D.y - C.y);
      const d = M.hypot(x - p.x, y - p.y);
      if (d < bd) { bd = d; bp = { x, y }; }
    }
    return bp;
  }

  private snapPoint(p: Pt): number {
    const n = this.nearestNode(p, SNAP_M);
    if (n >= 0) return n;
    let best = -1, bd = SNAP_M, bp: Pt | null = null;
    for (const e of this.edgesNear(p.x - SNAP_M, p.y - SNAP_M, p.x + SNAP_M, p.y + SNAP_M)) {
      const ed = this.edges[e];
      const C = this.nodes[ed.a], D = this.nodes[ed.b];
      const t = projT(C, D, p);
      if (t <= 0 || t >= 1) continue;
      const x = C.x + t * (D.x - C.x), y = C.y + t * (D.y - C.y);
      const d = M.hypot(x - p.x, y - p.y);
      if (d < bd) { bd = d; best = e; bp = { x, y }; }
    }
    if (best >= 0 && bp) return this.splitEdge(best, bp);
    return this.addNode(p);
  }

  private tooCloseInAngle(u: number, v: number, cls: RoadClass): boolean {
    const U = this.nodes[u], V = this.nodes[v];
    const min = cls === "local" ? LOCAL_MIN_ANGLE_RAD : MIN_ANGLE_RAD;
    const ang = M.atan2(V.y - U.y, V.x - U.x);
    for (const e of this.adj[u]) {
      const ed = this.edges[e];
      const w = ed.a === u ? ed.b : ed.a;
      const W = this.nodes[w];
      let d = Math.abs(M.atan2(W.y - U.y, W.x - U.x) - ang);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d < (this.edges[e].cls === "local" ? min : MIN_ANGLE_RAD)) return true;
    }
    return false;
  }

  private forCellKeys(x0: number, y0: number, x1: number, y1: number, fn: (key: number) => void): void {
    const i0 = Math.floor(x0 / HASH_M), i1 = Math.floor(x1 / HASH_M);
    const j0 = Math.floor(y0 / HASH_M), j1 = Math.floor(y1 / HASH_M);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(hashKey(i, j));
  }

  private forCells(x0: number, y0: number, x1: number, y1: number, hash: Map<number, number[]>, fn: (id: number) => void): void {
    this.forCellKeys(x0, y0, x1, y1, (key) => {
      const cell = hash.get(key);
      if (cell) for (const id of cell) fn(id);
    });
  }
}

const hashKey = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);

/** Parameter of the projection of p onto line AB (0 at A, 1 at B). */
export function projT(A: Pt, B: Pt, p: Pt): number {
  const dx = B.x - A.x, dy = B.y - A.y;
  const l2 = dx * dx + dy * dy || 1;
  return ((p.x - A.x) * dx + (p.y - A.y) * dy) / l2;
}

/** Proper intersection of segments AB and CD. Returns t along AB, u along CD, or null. */
export function segIntersect(A: Pt, B: Pt, C: Pt, D: Pt): { t: number; u: number } | null {
  const rx = B.x - A.x, ry = B.y - A.y, sx = D.x - C.x, sy = D.y - C.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = C.x - A.x, qy = C.y - A.y;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, u };
}

/* ---------------- Validation helpers (used by tests and the generator) ---------------- */

export interface PlanarityReport {
  crossings: number;
  duplicateEdges: number;
  zeroLength: number;
  nodesOnEdges: number;
}

export function checkPlanarity(g: RoadGraph): PlanarityReport {
  const r: PlanarityReport = { crossings: 0, duplicateEdges: 0, zeroLength: 0, nodesOnEdges: 0 };
  const seen = new Set<string>();
  g.edges.forEach((ed, e) => {
    const A = g.nodes[ed.a], B = g.nodes[ed.b];
    if (M.hypot(B.x - A.x, B.y - A.y) < 1e-6 || ed.a === ed.b) r.zeroLength++;
    const key = ed.a < ed.b ? `${ed.a}-${ed.b}` : `${ed.b}-${ed.a}`;
    if (seen.has(key)) r.duplicateEdges++;
    seen.add(key);
    for (const f of g.edgesNear(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.max(A.x, B.x), Math.max(A.y, B.y))) {
      if (f <= e) continue;
      const fd = g.edges[f];
      if (fd.a === ed.a || fd.a === ed.b || fd.b === ed.a || fd.b === ed.b) continue;
      const hit = segIntersect(A, B, g.nodes[fd.a], g.nodes[fd.b]);
      if (hit && hit.t > 1e-6 && hit.t < 1 - 1e-6 && hit.u > 1e-6 && hit.u < 1 - 1e-6) r.crossings++;
    }
    for (const n of nodesNear(g, A, B)) {
      if (n === ed.a || n === ed.b) continue;
      const P = g.nodes[n];
      const t = projT(A, B, P);
      if (t > 1e-6 && t < 1 - 1e-6 && M.hypot(A.x + t * (B.x - A.x) - P.x, A.y + t * (B.y - A.y) - P.y) < 0.5) r.nodesOnEdges++;
    }
  });
  return r;
}

function nodesNear(g: RoadGraph, A: Pt, B: Pt): number[] {
  const out: number[] = [];
  const x0 = Math.min(A.x, B.x) - 1, x1 = Math.max(A.x, B.x) + 1, y0 = Math.min(A.y, B.y) - 1, y1 = Math.max(A.y, B.y) + 1;
  g.nodes.forEach((n, id) => {
    if (n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1) out.push(id);
  });
  return out;
}

/** Connected components over nodes that have at least one edge. Returns a component id per node (-1 if isolated). */
export function components(g: RoadGraph): { comp: Int32Array; sizes: number[] } {
  const comp = new Int32Array(g.nodes.length).fill(-1);
  const sizes: number[] = [];
  for (let s = 0; s < g.nodes.length; s++) {
    if (comp[s] >= 0 || g.adj[s].length === 0) continue;
    const id = sizes.length;
    let size = 0;
    const stack = [s];
    comp[s] = id;
    while (stack.length) {
      const n = stack.pop()!;
      size++;
      for (const e of g.adj[n]) {
        const ed = g.edges[e];
        const m = ed.a === n ? ed.b : ed.a;
        if (comp[m] < 0) { comp[m] = id; stack.push(m); }
      }
    }
    sizes.push(size);
  }
  return { comp, sizes };
}

/** A copy of the graph holding only the connected component nearest to p (the main network). */
/** A copy of the graph with only the edges that pass `keep`, and only the nodes they use. */
export function filterEdges(g: RoadGraph, keep: (edge: number) => boolean): RoadGraph {
  const out = new RoadGraph();
  if (g.euro) out.euro = true;
  if (g.steep) out.steep = true;
  const map = new Map<number, number>();
  const nodeFor = (n: number) => {
    let id = map.get(n);
    if (id === undefined) {
      id = out.addNode(g.nodes[n]);
      Object.assign(out.nodes[id], g.nodes[n]);
      map.set(n, id);
    }
    return id;
  };
  g.edges.forEach((ed, k) => {
    if (!keep(k)) return;
    const id = out.addEdge(nodeFor(ed.a), nodeFor(ed.b), ed.cls, ed.bridge);
    if (ed.rowM && id >= 0) { out.edges[id].rowM = ed.rowM; if (ed.variant) out.edges[id].variant = ed.variant; }
  });
  return out;
}

export function keepComponentNear(g: RoadGraph, p: Pt): RoadGraph {
  const { comp, sizes } = components(g);
  if (sizes.length <= 1) return g;
  let near = -1, bd = Infinity;
  g.nodes.forEach((n, id) => {
    if (comp[id] < 0) return;
    const d = M.hypot(n.x - p.x, n.y - p.y);
    if (d < bd) { bd = d; near = id; }
  });
  const keep = near >= 0 ? comp[near] : sizes.indexOf(Math.max(...sizes));
  return filterEdges(g, (k) => comp[g.edges[k].a] === keep);
}
