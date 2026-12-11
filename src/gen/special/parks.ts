/** Parks and trees.
 *
 * Parks: footpaths lead in from each street side and meet at a hub; big parks (over 2 ha) get a
 * pond at their most interior point with a loop path round it, and the paths end at the loop.
 * Trees stand in loose groves (a noise field thins a jittered grid), clear of paths and water.
 *
 * Trees elsewhere: street trees on the grass verges of residential and downtown streets every
 * 11 m (a typical US planting interval), kept back from junctions; and one to three yard trees
 * on each house lot, clear of the house. */

import type { Rng } from "../rng";
import type { Parcel } from "../parcels";
import type { Building } from "../buildings";
import type { RoadNetwork } from "../types";
import { Noise2D } from "../noise";
import { ZONE } from "../zoning";
import { ROAD_SPECS } from "../roads/classes";
import { distToSegment, type P2, type Ring } from "../geom";
import { pointInRing } from "../buildings";
import { M } from "../dmath";

export interface Tree {
  x: number;
  y: number;
  /** Canopy radius, m. */
  r: number;
  /** Height to the top of the canopy, m. */
  h: number;
  kind: "deciduous" | "conifer";
}

export interface ParkFeatures {
  /** Footpath centrelines. */
  paths: P2[][];
  ponds: Ring[];
}

export const PATH_WIDTH_M = 3;
export const STREET_TREE_SPACING_M = 11;
const POND_MIN_PARK_M2 = 20_000;
const GROVE_SPACING_M = 9;

/** `skip`: lots a landmark took (a cemetery on parkland lays out its own ground). */
export function buildParks(parcels: Parcel[], rng: Rng, skip: Set<number> = new Set()): ParkFeatures & { trees: Tree[] } {
  const paths: P2[][] = [], ponds: Ring[] = [], trees: Tree[] = [];
  const noise = new Noise2D(rng);
  for (const [i, lot] of parcels.entries()) {
    if (lot.zone !== ZONE.park || lot.areaM2 < 3000 || skip.has(i)) continue;
    const ring = lot.outer;
    const inside = (p: P2, margin: number) => pointInRing(p, ring) && edgeDistance(p, ring) >= margin;
    const pole = interiorPoint(ring);
    const lotPaths: P2[][] = [];
    let pond: Ring | null = null;
    let hubR = 0;
    if (lot.areaM2 >= POND_MIN_PARK_M2 && pole.d > 25) {
      const a = Math.min(0.22 * Math.sqrt(lot.areaM2), pole.d - 15), b = a * rng.range(0.5, 0.8), rot = rng.range(0, Math.PI);
      const shape = (ra: number, rb: number, wobble: number): Ring =>
        Array.from({ length: 28 }, (_, k) => {
          const t = (k / 28) * Math.PI * 2;
          const w = 1 + wobble * noise.noise(M.cos(t) * 1.3 + pole.p[0] * 0.01, M.sin(t) * 1.3);
          const x = ra * w * M.cos(t), y = rb * w * M.sin(t);
          return [pole.p[0] + x * M.cos(rot) - y * M.sin(rot), pole.p[1] + x * M.sin(rot) + y * M.cos(rot)] as P2;
        });
      const p = shape(a, b, 0.15);
      if (p.every((q) => inside(q, 6))) {
        pond = p;
        ponds.push(p);
        const loop = shape(a + 6, b + 6, 0.15);
        if (loop.every((q) => inside(q, 3))) {
          lotPaths.push([...loop, loop[0]]);
          hubR = Math.max(a, b) + 6;
        }
      }
    }
    // Paths from each street side to the hub (or to the pond loop).
    for (const [s0, s1] of lot.street) {
      const L = M.hypot(s1[0] - s0[0], s1[1] - s0[1]);
      if (L < 20) continue;
      const m: P2 = [(s0[0] + s1[0]) / 2, (s0[1] + s1[1]) / 2];
      const n: P2 = [-(s1[1] - s0[1]) / L, (s1[0] - s0[0]) / L]; // inward (lot rings are counter-clockwise)
      const start: P2 = [m[0] + n[0] * 1, m[1] + n[1] * 1];
      let end = pole.p;
      if (hubR) {
        const dx = start[0] - pole.p[0], dy = start[1] - pole.p[1], d = M.hypot(dx, dy);
        if (d <= hubR + 5) continue;
        end = [pole.p[0] + (dx / d) * (hubR - 1), pole.p[1] + (dy / d) * (hubR - 1)];
      }
      const bend = rng.range(-0.25, 0.25);
      const ctrl: P2 = [(start[0] + end[0]) / 2 - (end[1] - start[1]) * bend, (start[1] + end[1]) / 2 + (end[0] - start[0]) * bend];
      const curve = Array.from({ length: 13 }, (_, k) => {
        const t = k / 12, u = 1 - t;
        return [u * u * start[0] + 2 * u * t * ctrl[0] + t * t * end[0], u * u * start[1] + 2 * u * t * ctrl[1] + t * t * end[1]] as P2;
      });
      const ok = curve.slice(1).every((q) => inside(q, 2)) && (!pond || curve.every((q) => !pointInRing(q, pond!)));
      if (ok) lotPaths.push(curve);
    }
    paths.push(...lotPaths);

    // Groves on a jittered grid, thinned by noise so trees cluster with open lawns between.
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    for (let y = Math.min(...ys); y < Math.max(...ys); y += GROVE_SPACING_M) {
      for (let x = Math.min(...xs); x < Math.max(...xs); x += GROVE_SPACING_M) {
        const p: P2 = [x + rng.range(-3, 3), y + rng.range(-3, 3)];
        const keep = 0.5 + 0.5 * noise.fbm(p[0] / 120, p[1] / 120, 2);
        if (rng.next() > keep * 0.9) continue;
        if (!inside(p, 3)) continue;
        if (pond && (pointInRing(p, pond) || edgeDistance(p, pond) < 5)) continue;
        if (lotPaths.some((path) => polylineDistance(p, path) < PATH_WIDTH_M / 2 + 3)) continue;
        trees.push(tree(p, rng));
      }
    }
  }
  return { paths, ponds, trees };
}

/** Street trees on residential and downtown verges, and yard trees on house lots. */
export function buildCityTrees(
  roads: RoadNetwork, parcels: Parcel[], buildings: Building[], zoneAt: (x: number, y: number) => number, rng: Rng,
): Tree[] {
  const trees: Tree[] = [];
  const deg = new Uint16Array(roads.nodes.length);
  for (const e of roads.edges) { deg[e.a]++; deg[e.b]++; }
  const junctions = new Map<string, P2[]>();
  const key = (x: number, y: number) => `${Math.floor(x / 50)},${Math.floor(y / 50)}`;
  roads.nodes.forEach((n, k) => {
    if (deg[k] === 2) return;
    const kk = key(n.x, n.y);
    if (!junctions.has(kk)) junctions.set(kk, []);
    junctions.get(kk)!.push([n.x, n.y]);
  });
  const nearJunction = (p: P2, r: number) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const q of junctions.get(`${Math.floor(p[0] / 50) + i},${Math.floor(p[1] / 50) + j}`) ?? []) if (M.hypot(p[0] - q[0], p[1] - q[1]) < r) return true;
    }
    return false;
  };
  // Road edges by 50 m cell, to keep every trunk off the pavement of any road, not just its own.
  const edgeCells = new Map<string, number[]>();
  roads.edges.forEach((e, k) => {
    const A = roads.nodes[e.a], B = roads.nodes[e.b];
    for (let i = Math.floor((Math.min(A.x, B.x) - 20) / 50); i <= Math.floor((Math.max(A.x, B.x) + 20) / 50); i++)
      for (let j = Math.floor((Math.min(A.y, B.y) - 20) / 50); j <= Math.floor((Math.max(A.y, B.y) + 20) / 50); j++) {
        const kk = `${i},${j}`;
        if (!edgeCells.has(kk)) edgeCells.set(kk, []);
        edgeCells.get(kk)!.push(k);
      }
  });
  const onPavement = (p: P2) => {
    for (const k of edgeCells.get(key(p[0], p[1])) ?? []) {
      const e = roads.edges[k], A = roads.nodes[e.a], B = roads.nodes[e.b];
      if (distToSegment(p, [A.x, A.y], [B.x, B.y]) < ROAD_SPECS[e.cls].pavementM / 2 + 0.5) return true;
    }
    return false;
  };
  const leafy = new Set<number>([ZONE.resLow, ZONE.suburban, ZONE.resHigh, ZONE.mixed, ZONE.cbd]);
  const offset = ROAD_SPECS.local.pavementM / 2 + 0.75; // middle of the 1.5 m verge
  for (const e of roads.edges) {
    if (e.cls !== "local" || e.bridge) continue;
    const A = roads.nodes[e.a], B = roads.nodes[e.b];
    const L = M.hypot(B.x - A.x, B.y - A.y);
    if (L < 8) continue;
    const ux = (B.x - A.x) / L, uy = (B.y - A.y) / L;
    // Phase along the edge so trees continue evenly through plain nodes.
    for (let s = (STREET_TREE_SPACING_M - ((A.x * ux + A.y * uy) % STREET_TREE_SPACING_M) + STREET_TREE_SPACING_M) % STREET_TREE_SPACING_M; s < L; s += STREET_TREE_SPACING_M) {
      for (const side of [1, -1]) {
        const p: P2 = [A.x + ux * s - uy * offset * side, A.y + uy * s + ux * offset * side];
        if (!leafy.has(zoneAt(p[0], p[1])) || nearJunction(p, 16) || rng.next() < 0.15 || onPavement(p)) continue;
        trees.push({ ...tree(p, rng), kind: "deciduous", r: rng.range(2, 3.2), h: rng.range(6, 10) });
      }
    }
  }
  for (const b of buildings) {
    if (b.kind !== "house" && b.kind !== "farm") continue;
    const lot = parcels[b.parcel].outer;
    const n = 1 + Math.floor(rng.next() * 3);
    for (let k = 0, placed = 0; k < 8 && placed < n; k++) {
      const p = randomPointIn(lot, rng);
      if (!p || edgeDistance(p, lot) < 2 || pointInRing(p, b.outer) || edgeDistance(p, b.outer) < 3.5) continue;
      trees.push(tree(p, rng));
      placed++;
    }
  }
  return trees;
}

function tree(p: P2, rng: Rng): Tree {
  const conifer = rng.next() < 0.2;
  return conifer
    ? { x: p[0], y: p[1], r: rng.range(2, 3.5), h: rng.range(10, 20), kind: "conifer" }
    : { x: p[0], y: p[1], r: rng.range(3, 6), h: rng.range(8, 16), kind: "deciduous" };
}

export function edgeDistance(p: P2, r: Ring): number {
  let d = Infinity;
  for (let i = 0; i < r.length; i++) d = Math.min(d, distToSegment(p, r[i], r[(i + 1) % r.length]));
  return d;
}

export function polylineDistance(p: P2, line: P2[]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < line.length; i++) d = Math.min(d, distToSegment(p, line[i], line[i + 1]));
  return d;
}

/** Approximate pole of inaccessibility: the grid sample farthest from the boundary. */
function interiorPoint(r: Ring): { p: P2; d: number } {
  const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const step = Math.max(2, Math.min(x1 - x0, y1 - y0) / 20);
  let best = { p: [(x0 + x1) / 2, (y0 + y1) / 2] as P2, d: -1 };
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) {
      const p: P2 = [x, y];
      if (!pointInRing(p, r)) continue;
      const d = edgeDistance(p, r);
      if (d > best.d) best = { p, d };
    }
  }
  return best;
}

function randomPointIn(r: Ring, rng: Rng): P2 | null {
  const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
  for (let k = 0; k < 6; k++) {
    const p: P2 = [rng.range(Math.min(...xs), Math.max(...xs)), rng.range(Math.min(...ys), Math.max(...ys))];
    if (pointInRing(p, r)) return p;
  }
  return null;
}

