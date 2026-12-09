/** City blocks: the land between streets.
 *
 * Each bounded face of the planar road graph is a block before the streets are taken out. The
 * street right-of-way (pavement plus sidewalk and verge, half on each side of the centreline) is
 * cut away with round corners at junctions and a turning circle at cul-de-sacs, leaving the
 * private land that parcels are drawn on. A block side that faces a highway is not street
 * frontage: lots are not reached from freeways. Land held by the railway or the airport is cut out
 * too, and block sides along it are not frontage either. */

import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import { extractFaces } from "./roads/faces";
import { CUL_DE_SAC_PAVED_RADIUS_M, ROAD_SPECS } from "./roads/classes";
import type { RoadGraph } from "./roads/graph";
import { disc, distToSegment, openRing, ringArea, strip, type P2, type Ring } from "./geom";

export interface Block {
  id: number;
  /** Outer boundary, counter-clockwise. */
  outer: Ring;
  holes: Ring[];
  areaM2: number;
  /** Per outer edge i (from outer[i] to outer[i+1]): true where it faces a street lots can use. */
  frontage: boolean[];
}

/** Land left over smaller than this is a traffic-island sliver, not a block. */
export const MIN_BLOCK_M2 = 150;
/** Verge between pavement edge and right-of-way line at a cul-de-sac. */
const BULB_VERGE_M = 3;
/** Consecutive sides within 1° of the run's direction are treated as one straight street. */
const COLLINEAR_COS = Math.cos(Math.PI / 180);

export function buildBlocks(g: RoadGraph, reserved: Ring[] = []): Block[] {
  const held = reserved.map((r) => {
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    return { ring: closed(r), x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
  const deg = new Uint16Array(g.nodes.length);
  for (const e of g.edges) { deg[e.a]++; deg[e.b]++; }
  const hw = (k: number) => ROAD_SPECS[g.edges[k].cls].rightOfWayM / 2;
  const nodeR = new Float64Array(g.nodes.length);
  g.edges.forEach((e, k) => {
    nodeR[e.a] = Math.max(nodeR[e.a], hw(k));
    nodeR[e.b] = Math.max(nodeR[e.b], hw(k));
  });
  g.nodes.forEach((_, n) => {
    if (deg[n] === 1) nodeR[n] = Math.max(nodeR[n], CUL_DE_SAC_PAVED_RADIUS_M + BULB_VERGE_M);
  });

  // Edge lookup: a face walk gives node sequences; map node pairs to edge ids.
  const edgeOf = new Map<string, number>();
  g.edges.forEach((e, k) => edgeOf.set(e.a < e.b ? `${e.a},${e.b}` : `${e.b},${e.a}`, k));
  const P = (n: number): P2 => [g.nodes[n].x, g.nodes[n].y];

  const blocks: Block[] = [];
  for (const f of extractFaces(g)) {
    if (f.area <= MIN_BLOCK_M2) continue;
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
      const len = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
      const dir: P2 = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
      const r: { a: number; b: number; k: number; dir: P2 } | null = run;
      if (r && deg[st.a] === 2 && g.edges[r.k].cls === g.edges[st.k].cls && dir[0] * r.dir[0] + dir[1] * r.dir[1] > COLLINEAR_COS) {
        r.b = st.b;
        continue;
      }
      flush();
      run = { a: st.a, b: st.b, k: st.k, dir };
    }
    flush();
    for (const n of corners) cut.push([closed(disc(P(n), nodeR[n], deg[n] === 2 ? 8 : 12))]);
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    const fx0 = Math.min(...xs), fy0 = Math.min(...ys), fx1 = Math.max(...xs), fy1 = Math.max(...ys);
    const heldHere = held.filter((h) => h.x1 > fx0 && h.x0 < fx1 && h.y1 > fy0 && h.y0 < fy1).map((h) => h.ring);
    for (const h of heldHere) cut.push([h]);

    let land: MultiPolygon;
    try {
      land = polygonClipping.difference([closed(dedupe(ring))], ...cut);
    } catch {
      continue; // degenerate face (numerical trouble in the clipper); leave it unbuilt
    }
    const highwayEdges = [...edges].filter((k) => g.edges[k].cls === "highway");
    for (const poly of land) {
      const outer = openRing(poly[0] as Ring);
      const areaM2 = ringArea(outer) - poly.slice(1).reduce((s, h) => s + Math.abs(ringArea(openRing(h as Ring))), 0);
      if (outer.length < 3 || areaM2 < MIN_BLOCK_M2) continue;
      const frontage = outer.map((p, i) => {
        const q = outer[(i + 1) % outer.length];
        const mid: P2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        if (heldHere.some((h) => nearRing(mid, h, 0.5))) return false;
        if (!highwayEdges.length) return true;
        // A side faces a highway when its middle lies on the highway's right-of-way line.
        return !highwayEdges.some((k) => distToSegment(mid, P(g.edges[k].a), P(g.edges[k].b)) < hw(k) + 1);
      });
      blocks.push({ id: blocks.length, outer, holes: poly.slice(1).map((h) => openRing(h as Ring)), areaM2, frontage });
    }
  }
  return blocks;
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
