/**
 * Golf course: a superblock between arterials at the edge of town, held out of the street grid
 * like the campus, with homes along the streets round it (a typical North American country club).
 *
 * Towns of 20,000 or more get an 18-hole course on about 65 ha (US 18-hole courses take 50 to
 * 80 ha); towns of 7,000 or more, or a site too small for 18, a 9-hole course on about 33 ha.
 * The clubhouse, cart barn, practice green and car park stand by an arterial; holes are routed as
 * two loops of nine out from the clubhouse and back (holes 9 and 18 finish beside it). Pars follow
 * a par-72 card: par 3s of 125 to 185 m, par 4s of 290 to 390 m and par 5s of 440 to 500 m.
 *
 * Each hole has back and forward tees, a fairway about 30 m wide from some 100 m out to the
 * green, an irregular green of about 500 m² inside a collar, greenside and fairway bunkers, and
 * on some holes a pond (a carry over water on par 3s). Holes keep at least about 50 m apart
 * centre to centre, with trees between them, and cart paths join each green to the next tee.
 * A driving range is added beside the clubhouse where the land allows.
 */

import { allows, type CityParams } from "../../params";
import { insideWithMargin, pointInRing, type Building } from "../buildings";
import type { DensityField } from "../density";
import type { Rng } from "../rng";
import type { Terrain } from "../terrain";
import { WATER } from "../terrain";
import { ZONE, type Zoning } from "../zoning";
import type { RoadGraph } from "../roads/graph";
import { extractFaces } from "../roads/faces";
import { cellIndex, heightAt } from "../roads/field";
import { ROAD_SPECS } from "../roads/classes";
import { distToLine, distToRing, distToSegment, obb, ringArea, ringCentroid, segDist2, type P2, type Ring } from "../geom";
import { Noise2D } from "../noise";
import type { Tree } from "./parks";
import { HOME_ZONES, faceLand, primaryEdgeIndex, trimTo } from "./campus";
import { M } from "../dmath";

export const GOLF_18_MIN_POPULATION = 20_000;
export const GOLF_9_MIN_POPULATION = 7_000;
const AREA_M2 = { 18: 680_000, 9: 340_000 } as const;
/** Hole lengths by par, m (tee to the middle of the green). */
const LENGTHS: Record<3 | 4 | 5, [number, number]> = { 3: [125, 185], 4: [290, 390], 5: [440, 500] };
/** Par-72 cards (front nine, back nine), one is picked per routing attempt. */
const CARDS: (3 | 4 | 5)[][] = [
  [4, 5, 4, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5],
  [4, 4, 3, 5, 4, 3, 4, 5, 4, 5, 4, 3, 4, 4, 5, 3, 4, 4],
  [5, 4, 3, 4, 4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4],
];
/** Clearances in the routing, m: centreline to the site edge along the fairway and at its ends;
 * between holes; from the clubhouse. */
const EDGE_M = 22, EDGE_END_M = 18, APART_M = 50, NEAR_TEE_APART_M = 22, CLUB_CLEAR_M = 66;
/** A finishing green lies this close to the clubhouse, m. */
const HOME_M = 210;
const GRID_M = 8;

export type GolfGroundKind = "rough" | "fairway" | "tee" | "fringe" | "green" | "bunker" | "water" | "range" | "parking";

export interface GolfGround {
  ring: Ring;
  kind: GolfGroundKind;
  /** Aisle direction of the car park (unit). */
  dir?: P2;
}

export interface GolfHole {
  n: number;
  par: 3 | 4 | 5;
  /** From the back tee to the middle of the green, m. */
  lengthM: number;
  /** Centreline from the tee to the green. */
  line: P2[];
}

export interface GolfCourse {
  site: Ring;
  holes: GolfHole[];
  ground: GolfGround[];
  /** Cart paths (2.4 m) and the entrance drive (7 m). */
  paths: { path: P2[]; widthM: number }[];
  /** Flagsticks. */
  pins: P2[];
  buildings: Building[];
  trees: Tree[];
  /** Where the name goes. */
  x: number;
  y: number;
}

/** Picks the course site, at about the edge of town: either a face of the arterial network (cut
 * down to size where it is much larger) or land along one side of an arterial, clear of every
 * other primary road. Farmland and parks are preferred to land zoned for homes, and a dense town
 * gives up none of its housing land. Returns the best few sites, best first, and the number of
 * holes they are sized for. */
export function siteGolf(
  primary: RoadGraph, t: Terrain, z: Zoning, d: DensityField, params: CityParams, rng: Rng,
  avoid: (x: number, y: number) => boolean = () => false,
): { rings: Ring[]; holes: 18 | 9 } | null {
  if (!allows(params, "golf")) return null;
  const sizes: (18 | 9)[] = params.population >= GOLF_18_MIN_POPULATION ? [18, 9] : params.population >= GOLF_9_MIN_POPULATION ? [9] : [];
  const centre: P2 = [d.centres[0].x, d.centres[0].y];
  // Radius of the built-up area: the course sits towards its edge.
  const R = Math.sqrt(z.urbanKm2 / Math.PI) * 1000;
  const dense = params.population / Math.max(1, z.urbanKm2) > 7000;
  const open = new Set<number>([ZONE.rural, ZONE.park]);
  // Commercial strips line the arterials round most superblocks.
  const allowed = new Set<number>(dense ? [ZONE.rural, ZONE.park, ZONE.suburban, ZONE.commercial] : [ZONE.rural, ZONE.park, ...HOME_ZONES]);
  const edgeOf = primaryEdgeIndex(primary);
  const faces = extractFaces(primary);
  /** Score of a site (lower is better), or null where it will not do. */
  const judge = (land: Ring, target: number, holes: 18 | 9): number | null => {
    const [cx, cy] = ringCentroid(land);
    const dist = M.hypot(cx - centre[0], cy - centre[1]);
    if (dist < 0.35 * R || dist > 1.4 * R + 400) return null;
    const o = obb(land);
    if (o.short < (holes === 18 ? 420 : 280)) return null;
    let n = 0, free = 0, hMin = Infinity, hMax = -Infinity;
    const xs = land.map((p) => p[0]), ys = land.map((p) => p[1]);
    for (let y = Math.min(...ys); y < Math.max(...ys); y += 25) {
      for (let x = Math.min(...xs); x < Math.max(...xs); x += 25) {
        if (!pointInRing([x, y], land)) continue;
        n++;
        const k = cellIndex(t, x, y);
        if (t.water[k] !== WATER.land || avoid(x, y) || !allowed.has(z.zone[k])) return null;
        if (open.has(z.zone[k])) free++;
        const h = heightAt(t, x, y);
        hMin = Math.min(hMin, h);
        hMax = Math.max(hMax, h);
      }
    }
    if (!n || hMax - hMin > 45) return null;
    return Math.abs(dist - R) / R + 0.5 * Math.abs(ringArea(land) / target - 1.15) + 0.25 * (o.long / o.short - 1) + 2.5 * (1 - free / n) + rng.range(0, 0.2);
  };
  for (const holes of sizes) {
    const target = AREA_M2[holes];
    const found: { ring: Ring; score: number }[] = [];
    const consider = (ring: Ring) => {
      const score = judge(ring, target, holes);
      if (score !== null) found.push({ ring, score });
    };
    for (const f of faces) {
      if (f.area < target * 0.8 || f.area > target * 25) continue;
      let land = faceLand(primary, f.nodes, edgeOf);
      if (!land || ringArea(land) < target * 0.8) continue;
      if (ringArea(land) > target * 1.45) {
        const trimmed = trimTo(land, target * 1.25, centre);
        if (!trimmed) continue;
        land = trimmed;
      }
      consider(land);
    }
    for (const ring of besideArterial(primary, t, target)) consider(ring);
    // The best few sites that do not overlap one another.
    found.sort((a, b) => a.score - b.score);
    const picks: Ring[] = [];
    for (const f of found) {
      if (picks.length >= 3) break;
      const c = ringCentroid(f.ring);
      if (picks.every((q) => !pointInRing(c, q) && !pointInRing(ringCentroid(q), f.ring))) picks.push(f.ring);
    }
    if (picks.length) return { rings: picks, holes };
  }
  return null;
}

/** Sites along one side of an arterial: about a rectangle of the area wanted, its near side along
 * the road and its far edges loosened, inside the map and clear of every other primary road. */
function besideArterial(primary: RoadGraph, t: Terrain, target: number): Ring[] {
  const W = t.cols * t.cellM, H = t.rows * t.cellM;
  const hw = ROAD_SPECS.arterial.rightOfWayM / 2 + 2;
  const out: Ring[] = [];
  const area = target * 1.15;
  for (let k = 0; k < primary.edges.length; k += 2) { // every other edge is plenty of candidates
    const e = primary.edges[k];
    if (e.cls !== "arterial") continue;
    const A = primary.nodes[e.a], B = primary.nodes[e.b];
    const L = M.hypot(B.x - A.x, B.y - A.y);
    if (L < 20) continue;
    const u: P2 = [(B.x - A.x) / L, (B.y - A.y) / L];
    const mid: P2 = [(A.x + B.x) / 2, (A.y + B.y) / 2];
    for (const side of [1, -1]) {
      const n: P2 = [-u[1] * side, u[0] * side];
      for (const aspect of [0.8, 1.25]) {
        const w = Math.sqrt(area * aspect), d = area / w;
        const at = (s: number, q: number): P2 => [mid[0] + u[0] * s + n[0] * (hw + q), mid[1] + u[1] * s + n[1] * (hw + q)];
        // Near side straight along the road; the other three loosened by up to 30 m.
        const ph = (k * 0.618 + side + aspect) % 6.28;
        const ring: Ring = [];
        for (let i = 0; i <= 8; i++) ring.push(at(-w / 2 + (w * i) / 8, 0));
        for (let i = 1; i <= 8; i++) ring.push(at(w / 2 - 15 * M.sin((i / 8) * Math.PI) * (1 + M.sin(i + ph)), (d * i) / 8));
        for (let i = 1; i <= 8; i++) ring.push(at(w / 2 - (w * i) / 8, d - 15 * (1 + M.sin(i * 1.7 + ph)) * M.sin((i / 8) * Math.PI)));
        for (let i = 7; i >= 1; i--) ring.push(at(-w / 2 + 15 * M.sin((i / 8) * Math.PI) * (1 + M.sin(i * 2.3 + ph)), (d * i) / 8));
        const r = ringArea(ring) < 0 ? [...ring].reverse() : ring;
        const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
        if (Math.min(...xs) < 150 || Math.min(...ys) < 150 || Math.max(...xs) > W - 150 || Math.max(...ys) > H - 150) continue;
        // Clear of every other primary road's right-of-way.
        const hit = primary.edgesNear(Math.min(...xs) - 60, Math.min(...ys) - 60, Math.max(...xs) + 60, Math.max(...ys) + 60).some((j) => {
          const ej = primary.edges[j];
          const P: P2 = [primary.nodes[ej.a].x, primary.nodes[ej.a].y], Q: P2 = [primary.nodes[ej.b].x, primary.nodes[ej.b].y];
          const clear = ROAD_SPECS[ej.cls].rightOfWayM / 2 + 1;
          if (pointInRing(P, r) || pointInRing(Q, r)) return true;
          for (let i = 0; i < r.length; i++) {
            if (segSegDistance(P, Q, r[i], r[(i + 1) % r.length]) < clear - (j === k ? 3 : 0)) return true;
          }
          return false;
        });
        if (!hit) out.push(r);
      }
    }
  }
  return out;
}

function segSegDistance(a: P2, b: P2, c: P2, d: P2): number {
  const cross = (o: P2, p: P2, q: P2) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(distToSegment(a, c, d), distToSegment(b, c, d), distToSegment(c, a, b), distToSegment(d, a, b));
}

/** Distance fields over the site on an 8 m grid: to the site edge (negative outside) and to the
 * nearest hole routed so far. Read at the nearest cell (within 5.7 m). */
class Field {
  x0: number; y0: number; cols: number; rows: number;
  edge: Float32Array;
  hole: Float32Array;
  constructor(public site: Ring) {
    const xs = site.map((p) => p[0]), ys = site.map((p) => p[1]);
    this.x0 = Math.min(...xs); this.y0 = Math.min(...ys);
    this.cols = Math.ceil((Math.max(...xs) - this.x0) / GRID_M) + 1;
    this.rows = Math.ceil((Math.max(...ys) - this.y0) / GRID_M) + 1;
    this.edge = new Float32Array(this.cols * this.rows);
    this.hole = new Float32Array(this.cols * this.rows).fill(1e9);
    for (let j = 0; j < this.rows; j++) for (let i = 0; i < this.cols; i++) {
      const p: P2 = [this.x0 + i * GRID_M, this.y0 + j * GRID_M];
      this.edge[j * this.cols + i] = pointInRing(p, site) ? distToRing(p, site) : -1;
    }
  }
  private k(p: P2): number {
    const i = Math.round((p[0] - this.x0) / GRID_M), j = Math.round((p[1] - this.y0) / GRID_M);
    return i < 0 || j < 0 || i >= this.cols || j >= this.rows ? -1 : j * this.cols + i;
  }
  edgeAt(p: P2): number { const k = this.k(p); return k < 0 ? -1 : this.edge[k]; }
  holeAt(p: P2): number { const k = this.k(p); return k < 0 ? 0 : this.hole[k]; }
  /** Room for a green in the cell at p, or in one beside it when p is near a cell border. */
  roomNear(p: P2, edge: number, apart: number): boolean {
    for (const dx of [-0.01, 0.01]) for (const dy of [-0.01, 0.01]) {
      const k = this.k([p[0] + dx, p[1] + dy]);
      if (k >= 0 && this.edge[k] >= edge && this.hole[k] >= apart) return true;
    }
    return false;
  }
  addLine(line: P2[], into = this.hole): void {
    const pad = 70;
    const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]);
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - pad - this.x0) / GRID_M)), i1 = Math.min(this.cols - 1, Math.ceil((Math.max(...xs) + pad - this.x0) / GRID_M));
    const j0 = Math.max(0, Math.floor((Math.min(...ys) - pad - this.y0) / GRID_M)), j1 = Math.min(this.rows - 1, Math.ceil((Math.max(...ys) + pad - this.y0) / GRID_M));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = this.x0 + i * GRID_M, py = this.y0 + j * GRID_M, k = j * this.cols + i;
      if (this.edge[k] < 0) continue; // outside the site: never read
      let d2 = Infinity;
      for (let q = 0; q + 1 < line.length; q++) {
        const e = segDist2(px, py, line[q][0], line[q][1], line[q + 1][0], line[q + 1][1]);
        if (e < d2) d2 = e;
      }
      const d = Math.sqrt(d2);
      if (d < into[k]) into[k] = d;
    }
  }
}

/** The clubhouse corner: car park on an arterial, clubhouse and cart barn behind it, a practice
 * green beside. K is the point the loops of nine start from and return to. */
interface Club { K: P2; u: P2; n: P2; at: (s: number, t: number) => P2; rects: Record<"parking" | "house" | "barn" | "drive", Ring> }

function placeClub(site: Ring, centre: P2, onRoad: (p: P2) => boolean, field: Field): Club | null {
  // Points every 40 m round the edge, each with the edge's direction over 100 m.
  const cands: { o: P2; u: P2; d: number }[] = [];
  const perim = arcLength([...site, site[0]]);
  const closedSite = [...site, site[0]];
  for (let s = 0; s < perim; s += 40) {
    const o = alongLine(closedSite, s).p;
    const a = alongLine(closedSite, (s - 50 + perim) % perim).p, b = alongLine(closedSite, (s + 50) % perim).p;
    const L = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 60 || !onRoad(o)) continue;
    const u: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    // Prefer the middle of a side, where the land opens out in front of the clubhouse, then the side nearer town.
    const deep = field.edgeAt([o[0] - u[1] * 170, o[1] + u[0] * 170]);
    cands.push({ o, u, d: M.hypot(o[0] - centre[0], o[1] - centre[1]) / 1000 - deep / 60 });
  }
  cands.sort((p, q) => p.d - q.d);
  for (const { o, u } of cands) {
    const n: P2 = [-u[1], u[0]]; // inward: the site runs counter-clockwise
    const at = (s: number, t: number): P2 => [o[0] + u[0] * s + n[0] * t, o[1] + u[1] * s + n[1] * t];
    const rect = (s0: number, s1: number, t0: number, t1: number): Ring => [at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)];
    const rects = { parking: rect(-35, 35, 4, 48), house: rect(-22, 18, 56, 76), barn: rect(26, 46, 58, 72), drive: rect(-3.5, 3.5, -10, 4) };
    if (![rects.parking, rects.house, rects.barn, rect(-66, -36, 56, 80)].every((r) => insideWithMargin(r, site, 3))) continue;
    return { K: at(0, 72), u, n, at, rects };
  }
  return null;
}

interface Routed { par: 3 | 4 | 5; line: P2[]; len: number }

/** Routes the course. An 18-hole course is split through the clubhouse into two halves of about
 * equal area, the front nine looping out and back on one, the back nine on the other (as most
 * courses are). Each nine is routed by beam search (see routeNine); a few cards are tried. */
function route(field: Field, club: Club, holes: 18 | 9, rng: Rng): Routed[] {
  const K = club.K;
  const base = field.hole.slice();
  let best: Routed[] = [];
  const keep = (out: Routed[]) => {
    field.hole = base.slice();
    for (const r of out) field.addLine(r.line);
    return out;
  };
  if (holes === 9) {
    for (let a = 0; a < 3; a++) {
      const nine = routeNine(field, K, base, CARDS[(a + Math.floor(rng.next() * 3)) % 3].slice(0, 9), () => Infinity, rng, a % 2 ? -1 : 1);
      if (nine.length === 9) return keep(nine);
    }
    return keep([]);
  }
  // The split: through the clubhouse, at the angle that halves the site.
  let m: P2 = club.u, bestDiff = Infinity;
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI;
    const v: P2 = [M.cos(a), M.sin(a)];
    let pos = 0, all = 0;
    for (let j = 0; j < field.rows; j++) for (let i = 0; i < field.cols; i++) {
      if (field.edge[j * field.cols + i] < EDGE_M) continue;
      all++;
      if ((field.x0 + i * GRID_M - K[0]) * v[0] + (field.y0 + j * GRID_M - K[1]) * v[1] > 0) pos++;
    }
    const diff = Math.abs(pos / Math.max(1, all) - 0.5);
    if (diff < bestDiff) { bestDiff = diff; m = v; }
  }
  const half = APART_M / 2;
  const sideA = (p: P2) => (p[0] - K[0]) * m[0] + (p[1] - K[1]) * m[1] - half;
  const sideB = (p: P2) => -((p[0] - K[0]) * m[0] + (p[1] - K[1]) * m[1]) - half;
  // Either half may take the front nine; each nine may loop either way round.
  for (let a = 0; a < 8; a++) {
    const card = CARDS[(a + Math.floor(rng.next() * 3)) % 3];
    const [s1, s2] = a % 4 < 2 ? [sideA, sideB] : [sideB, sideA];
    const front = routeNine(field, K, base, card.slice(0, 9), s1, rng, a % 2 ? -1 : 1);
    if (front.length < 9) continue;
    const hole = base.slice();
    for (const r of front) field.addLine(r.line, hole);
    for (const turn of [1, -1, 1] as const) {
      const back = routeNine(field, K, hole, card.slice(9), s2, rng, turn);
      if (back.length === 9) return keep([...front, ...back]);
    }
    if (!best.length) best = front;
  }
  return keep(best);
}

/** Routes one nine out from the clubhouse and back by beam search: each partial routing is
 * extended by its most promising next holes, and the routings that leave the most open land
 * (credited for the length they used) go on. A hole is tried at its par on the card first, then
 * a par shorter; the ninth may take any par. `side(p)` ≥ 0 keeps the nine on its half. */
function routeNine(field: Field, K: P2, start: Float32Array, card: (3 | 4 | 5)[], side: (p: P2) => number, rng: Rng, turn: 1 | -1): Routed[] {
  // The nine loops round the middle of its land: each green a ninth of the way further round.
  let cx = 0, cy = 0, cn = 0;
  for (let j = 0; j < field.rows; j++) for (let i = 0; i < field.cols; i++) {
    const p: P2 = [field.x0 + i * GRID_M, field.y0 + j * GRID_M];
    if (field.edge[j * field.cols + i] < EDGE_M || side(p) < 0) continue;
    cx += p[0]; cy += p[1]; cn++;
  }
  if (!cn) return [];
  const C: P2 = [cx / cn, cy / cn];
  const ang = (p: P2) => M.atan2(p[1] - C[1], p[0] - C[0]);
  const theta0 = ang(K);
  const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
  interface State { out: Routed[]; hole: Float32Array; rank: number; phi: number }
  let beam: State[] = [{ out: [], hole: start.slice(), rank: 0, phi: theta0 }];
  const cells = usableCells(field, K, side);
  const BEAM = 10, CHILDREN = 5;
  for (let h = 0; h < 9; h++) {
    const home = h === 8;
    const next: State[] = [];
    for (const st of beam) {
      field.hole = st.hole;
      const prev = st.out[h - 1];
      const cands: { r: Routed; score: number; G: P2; phi: number; off: number }[] = [];
      for (const par of parsToTry(card[h], home)) {
        if (cands.length) break;
        const [lo, hi] = LENGTHS[par];
        const spin = rng.range(0, Math.PI * 2);
        // The tee: a short walk from the clubhouse, or on from the last green.
        const tees: { heading: number; T: P2 }[] = [];
        for (let di = 0; di < 24; di++) {
          const heading = spin + (di / 24) * Math.PI * 2;
          if (h === 0) {
            for (const r of [88, 125, 165]) for (const off of [-0.5, 0, 0.5]) tees.push({ heading, T: [K[0] + M.cos(heading + off) * r, K[1] + M.sin(heading + off) * r] });
          } else {
            const g = prev.line[prev.line.length - 1], w = heading + rng.range(-1.2, 1.2);
            tees.push({ heading, T: [g[0] + M.cos(w) * 32, g[1] + M.sin(w) * 32] });
          }
        }
        for (const { heading, T } of tees) {
          const back: P2 = [T[0] - M.cos(heading) * 24, T[1] - M.sin(heading) * 24];
          if (field.edgeAt(back) < 8 || side(T) < -25) continue;
          for (const f of [0.1, 0.5, 0.9]) {
            const L = lo + (hi - lo) * f;
            for (const bend of par === 3 ? [-0.06, 0.06] : [-0.55, -0.3, 0, 0.3, 0.55]) {
              const turned = bend + rng.range(-0.05, 0.05);
              // The green first: most candidates fail there, which saves drawing the whole hole.
              if (!clearOf(field, holeEnd(T, heading, L, turned), K, side)) continue;
              const line = holeLine(T, heading, L, turned);
              const tight = fits(field, line, K, L, side);
              if (tight < 0) continue;
              const G = line[line.length - 1];
              const dK = M.hypot(G[0] - K[0], G[1] - K[1]);
              if (home && dK > HOME_M) continue;
              // The holes before the last end within reach of the clubhouse.
              if (h === 7 && dK > 470) continue;
              if (h === 6 && dK > 900) continue;
              // Snug against the edge or earlier holes, with room to go on from the green, and
              // on round the loop.
              const phi = st.phi + wrap(ang(G) - (h ? ang(prev.line[prev.line.length - 1]) : theta0));
              const off = Math.abs(phi - (theta0 + turn * ((h + 1) / 9) * 2 * Math.PI));
              const score = home ? 400 - dK : -tight + 0.5 * Math.min(field.edgeAt(G), field.holeAt(G), 120) + 0.1 * L - 60 * off + rng.range(0, 10);
              cands.push({ r: { par, line, len: L }, score, G, phi, off });
            }
          }
        }
      }
      cands.sort((p, q) => q.score - p.score);
      // A few distinct choices: greens at least 40 m apart.
      const chosen: typeof cands = [];
      for (const c of cands) {
        if (chosen.length >= CHILDREN) break;
        if (chosen.every((o) => M.hypot(o.G[0] - c.G[0], o.G[1] - c.G[1]) > 40)) chosen.push(c);
      }
      for (const c of chosen) {
        const hole = st.hole.slice();
        field.addLine(c.r.line, hole);
        const out = [...st.out, c.r];
        next.push({ out, hole, phi: c.phi, rank: freeArea(hole, cells) + 70 * out.reduce((s, r) => s + r.len, 0) - 20_000 * (home ? 0 : c.off) + rng.range(0, 500) });
      }
    }
    if (!next.length) return beam[0].out;
    next.sort((p, q) => q.rank - p.rank);
    beam = next.slice(0, BEAM);
  }
  return beam[0].out;
}

/** Pars to try for a hole: the card's, then shorter; the last hole of a nine may take any. */
function parsToTry(par: 3 | 4 | 5, home: boolean): (3 | 4 | 5)[] {
  const down = ([5, 4, 3] as const).filter((p) => p <= par);
  return home ? [...down, ...([5, 4, 3] as const).filter((p) => p > par)] : [...down];
}

/** Open land a further hole could use: usable cells clear of the holes so far, m². */
function freeArea(hole: Float32Array, cells: Int32Array): number {
  let n = 0;
  for (const k of cells) if (hole[k] >= APART_M) n++;
  return n * GRID_M * GRID_M;
}

/** The cells a nine may use at all: clear of the site edge and the clubhouse, on its own half. */
function usableCells(field: Field, K: P2, side: (p: P2) => number): Int32Array {
  const out: number[] = [];
  for (let j = 0; j < field.rows; j++) for (let i = 0; i < field.cols; i++) {
    const k = j * field.cols + i;
    if (field.edge[k] < EDGE_M) continue;
    const x = field.x0 + i * GRID_M - K[0], y = field.y0 + j * GRID_M - K[1];
    if (x * x + y * y < CLUB_CLEAR_M * CLUB_CLEAR_M || side([x + K[0], y + K[1]]) < 0) continue;
    out.push(k);
  }
  return Int32Array.from(out);
}

/** A hole's centreline: a quadratic curve from the tee bending through `bend` (radians) at 58% of
 * its length, sampled every 12 m or so. */
function holeLine(T: P2, heading: number, L: number, bend: number): P2[] {
  const a = 0.58 * L;
  const B: P2 = [T[0] + M.cos(heading) * a, T[1] + M.sin(heading) * a];
  const G: P2 = [B[0] + M.cos(heading + bend) * (L - a), B[1] + M.sin(heading + bend) * (L - a)];
  const n = Math.max(6, Math.ceil(L / 12));
  return Array.from({ length: n + 1 }, (_, k) => {
    const t = k / n, u = 1 - t;
    return [u * u * T[0] + 2 * u * t * B[0] + t * t * G[0], u * u * T[1] + 2 * u * t * B[1] + t * t * G[1]] as P2;
  });
}

/** The last point of holeLine: the middle of the green. */
function holeEnd(T: P2, heading: number, L: number, bend: number): P2 {
  const a = 0.58 * L;
  return [T[0] + M.cos(heading) * a + M.cos(heading + bend) * (L - a), T[1] + M.sin(heading) * a + M.sin(heading + bend) * (L - a)];
}

/** Whether a green at p has room (a quick test, slightly loose; `fits` decides). */
function clearOf(field: Field, p: P2, K: P2, side: (p: P2) => number): boolean {
  const kx = p[0] - K[0], ky = p[1] - K[1];
  return kx * kx + ky * ky > (CLUB_CLEAR_M - 1) * (CLUB_CLEAR_M - 1) && side(p) > -1
    && field.roomNear(p, EDGE_END_M, APART_M);
}

/** Whether a hole's centreline keeps its clearances; if so, how much room it leaves on average
 * (smaller is snugger), else -1. */
function fits(field: Field, line: P2[], K: P2, L: number, side: (p: P2) => number): number {
  let s = 0, slack = 0;
  for (let i = 0; i < line.length; i++) {
    const p = line[i];
    if (i) s += Math.sqrt((p[0] - line[i - 1][0]) ** 2 + (p[1] - line[i - 1][1]) ** 2);
    const end = s < 30 || s > L - 30;
    const e = field.edgeAt(p) - (end ? EDGE_END_M : EDGE_M);
    const o = field.holeAt(p) - (s < 45 ? NEAR_TEE_APART_M : APART_M);
    if (e < 0 || o < 0) return -1;
    const kx = p[0] - K[0], ky = p[1] - K[1];
    if (kx * kx + ky * ky < CLUB_CLEAR_M * CLUB_CLEAR_M || side(p) < 0) return -1;
    slack += Math.min(e, o, 80);
  }
  return slack / line.length;
}

/** Lays out the course on its site. Null when no clubhouse spot or not even nine holes fit. */
export function layOutGolf(site: Ring, holes: 18 | 9, centre: P2, onRoad: (p: P2) => boolean, rng: Rng): GolfCourse | null {
  const field = new Field(site);
  const club = placeClub(site, centre, onRoad, field);
  if (!club) return null;
  const routed = route(field, club, holes, rng);
  if (routed.length < 9) return null;
  const noise = new Noise2D(rng);
  const ground: GolfGround[] = [{ ring: site, kind: "rough" }];
  const paths: GolfCourse["paths"] = [];
  const pins: P2[] = [];
  const lines = routed.map((r) => r.line);
  const otherDist = (p: P2, own: number) => {
    let d = Infinity;
    lines.forEach((l, k) => { if (k !== own) d = Math.min(d, distToLine(p, l)); });
    return d;
  };
  // Hole geometry.
  interface HoleShape { tee: P2[]; green: { c: P2; a: number; b: number; dir: P2 }; width: (s: number) => number; s0: number; s1: number; L: number }
  const shapes: HoleShape[] = routed.map((r) => {
    const L = arcLength(r.line);
    const G = r.line[r.line.length - 1];
    const dir = unit(sub(G, r.line[r.line.length - 2]));
    const a = rng.range(15, 18.5), b = rng.range(11, 14);
    const phase = rng.range(0, 6.28);
    const width = (s: number) => 15 + 2.5 * M.sin(s / 45 + phase) + (Math.abs(s - 230) < 50 ? 2.5 * (1 - Math.abs(s - 230) / 50) : 0);
    const s0 = r.par === 3 ? L : r.par === 4 ? rng.range(95, 125) : rng.range(105, 135);
    return { tee: [], green: { c: G, a, b, dir }, width, s0, s1: L - a - 1, L };
  });
  // Ponds first (bunkers and trees keep clear of them): a carry on par 3s, beside the fairway on longer holes.
  const ponds: { c: P2; r: number; ring: Ring }[] = [];
  const wantPonds = holes === 18 ? 3 + Math.floor(rng.next() * 3) : 1 + Math.floor(rng.next() * 3);
  // Par 3s first, the rest in a shuffled order (keys drawn up front: a random comparator would
  // sort differently in each JavaScript engine).
  const key = routed.map((r) => (r.par === 3 ? 0 : 1) + rng.next() * 0.5);
  const order = routed.map((_, k) => k).sort((p, q) => key[p] - key[q] || p - q);
  for (const k of order) {
    if (ponds.length >= wantPonds) break;
    const r = routed[k], sh = shapes[k];
    for (let tryNo = 0; tryNo < 6; tryNo++) {
      let c: P2, ra: number, rb: number, rot: number, ownClear: number;
      if (r.par === 3) {
        const s = sh.L * rng.range(0.4, 0.55);
        const { p, d } = alongLine(r.line, s);
        ra = Math.min(0.2 * sh.L, 34); rb = rng.range(24, 32);
        c = p; rot = M.atan2(d[1], d[0]); ownClear = -1;
        if (M.hypot(c[0] - sh.green.c[0], c[1] - sh.green.c[1]) - ra - sh.green.a - 3 < 6) continue;
      } else {
        const s = rng.range(0.45 * sh.L, sh.L - 60);
        const { p, d } = alongLine(r.line, s);
        const side = rng.next() < 0.5 ? 1 : -1;
        ra = rng.range(25, 45); rb = rng.range(15, 24);
        const off = sh.width(s) + 6 + rb;
        c = [p[0] - d[1] * off * side, p[1] + d[0] * off * side];
        rot = M.atan2(d[1], d[0]); ownClear = 16;
      }
      const ring = blob(c, ra, rb, rot, 0.12, rng);
      const ok = ring.every((q) => field.edgeAt(q) >= 10 && otherDist(q, k) >= 28 && (ownClear < 0 || distToLine(q, r.line) >= ownClear) && M.hypot(q[0] - club.K[0], q[1] - club.K[1]) > 90)
        && ponds.every((o) => M.hypot(o.c[0] - c[0], o.c[1] - c[1]) > o.r + Math.max(ra, rb) + 12);
      if (!ok) continue;
      ponds.push({ c, r: Math.max(ra, rb), ring });
      break;
    }
  }
  const inPond = (p: P2, clear: number) => ponds.some((o) => M.hypot(p[0] - o.c[0], p[1] - o.c[1]) < o.r * 1.2 + clear && (pointInRing(p, o.ring) || distToRing(p, o.ring) < clear));
  const bunkers: Ring[] = [];
  routed.forEach((r, k) => {
    const sh = shapes[k];
    const T = r.line[0], d0 = unit(sub(r.line[1], T));
    // Tees: a back and a forward box (one long box on par 3s).
    const teeBox = (b0: number, b1: number, hw: number): Ring => {
      const n: P2 = [-d0[1], d0[0]];
      const at = (s: number, t: number): P2 => [T[0] + d0[0] * s + n[0] * t, T[1] + d0[1] * s + n[1] * t];
      return [at(b0, -hw), at(b1, -hw), at(b1, hw), at(b0, hw)];
    };
    if (r.par === 3) ground.push({ ring: teeBox(-20, 2, 4), kind: "tee" });
    else ground.push({ ring: teeBox(-26, -13, 4.5), kind: "tee" }, { ring: teeBox(-9, 3, 4), kind: "tee" });
    // Fairway.
    if (sh.s0 < sh.s1 - 30) ground.push({ ring: fairway(r.line, sh.s0, sh.s1, sh.width), kind: "fairway" });
    // Green inside its collar.
    const g = sh.green, rot = M.atan2(g.dir[1], g.dir[0]);
    const wob = rng.range(0, 6.28);
    ground.push({ ring: blob(g.c, g.a + 2.5, g.b + 2.5, rot, 0.08, rng, wob), kind: "fringe" });
    ground.push({ ring: blob(g.c, g.a, g.b, rot, 0.08, rng, wob), kind: "green" });
    pins.push([g.c[0] + g.dir[0] * rng.range(-6, 6) + g.dir[1] * rng.range(-4, 4), g.c[1] + g.dir[1] * rng.range(-6, 6) - g.dir[0] * rng.range(-4, 4)]);
    const tryBunker = (c: P2, ra: number, rb: number, brot: number) => {
      const ring = blob(c, ra, rb, brot, 0.18, rng);
      if (ring.some((q) => field.edgeAt(q) < 5 || otherDist(q, k) < 28 || inPond(q, 3))) return;
      bunkers.push(ring);
      ground.push({ ring, kind: "bunker" });
    };
    // Greenside: front-left, front-right and sometimes beside or behind.
    const count = 1 + Math.floor(rng.next() * 3) + (r.par === 3 ? 1 : 0);
    const angles = [rng.range(0.6, 1.3), -rng.range(0.6, 1.3), rng.range(1.6, 2.4) * (rng.next() < 0.5 ? 1 : -1)].slice(0, Math.min(3, count));
    for (const ang of angles) {
      // Angle measured from the line of play back towards the tee.
      const back = Math.PI + rot + ang;
      const R = (g.a + g.b) / 2 + 2.5 + 4 + 4;
      const c: P2 = [g.c[0] + M.cos(back) * R, g.c[1] + M.sin(back) * R];
      tryBunker(c, rng.range(6, 9), rng.range(3.5, 5), back + Math.PI / 2);
    }
    // Fairway bunkers in the landing zone of longer holes.
    if (r.par !== 3 && rng.next() < 0.7) {
      const s = rng.range(205, 245);
      if (s < sh.s1 - 40) {
        const { p, d } = alongLine(r.line, s);
        const side = rng.next() < 0.5 ? 1 : -1, hw = rng.range(3.5, 5);
        const off = sh.width(s) + 1 + hw;
        tryBunker([p[0] - d[1] * off * side, p[1] + d[0] * off * side], rng.range(10, 16), hw, M.atan2(d[1], d[0]));
      }
    }
  });
  for (const o of ponds) ground.push({ ring: o.ring, kind: "water" });
  // The clubhouse corner.
  const K = club.K;
  ground.push({ ring: club.rects.parking, kind: "parking", dir: club.u });
  ground.push({ ring: blob(club.at(-51, 68), 13, 9, M.atan2(club.u[1], club.u[0]), 0.1, rng), kind: "green" });
  paths.push({ path: [club.at(0, 5), club.at(0, -10)], widthM: 7 });
  const buildings: Building[] = [];
  const base = { residents: 0, parcel: -1, zone: ZONE.park };
  buildings.push({ ...base, outer: club.rects.house, kind: "clubhouse", roof: "hip", floors: 2, heightM: 9, footprintM2: Math.abs(ringArea(club.rects.house)) });
  buildings.push({ ...base, outer: club.rects.barn, kind: "clubhouse", roof: "gable", floors: 1, heightM: 5, footprintM2: Math.abs(ringArea(club.rects.barn)) });
  // Driving range: a 250 m strip off the clubhouse corner where it misses every hole.
  let range: Ring | null = null;
  search: for (const r0 of [95, 125, 160]) {
    for (let ai = 0; ai < 16; ai++) {
      const a0 = (ai / 16) * Math.PI * 2;
      const o: P2 = [K[0] + M.cos(a0) * r0, K[1] + M.sin(a0) * r0];
      for (let hi = 0; hi < 16; hi++) {
        const h = (hi / 16) * Math.PI * 2;
        const u: P2 = [M.cos(h), M.sin(h)], n: P2 = [-u[1], u[0]];
        const at = (s: number, t: number): P2 => [o[0] + u[0] * s + n[0] * t, o[1] + u[1] * s + n[1] * t];
        let ok = true;
        for (let s = 0; s <= 250 && ok; s += 25) for (let t = -35; t <= 35 && ok; t += 17.5) {
          const p = at(s, t);
          ok = field.edgeAt(p) >= 6 && field.holeAt(p) >= 34 && M.hypot(p[0] - K[0], p[1] - K[1]) >= 50 && !inPond(p, 6);
        }
        if (!ok) continue;
        range = [at(0, -35), at(250, -35), at(250, 35), at(0, 35)];
        ground.push({ ring: range, kind: "range" }, { ring: [at(0, -33), at(9, -33), at(9, 33), at(0, 33)], kind: "tee" });
        for (const s of [90, 140, 190, 230]) ground.push({ ring: blob(at(s, rng.range(-12, 12)), 6, 5, h, 0.05, rng), kind: "green" });
        paths.push({ path: [K, at(-4, 0)], widthM: 2.4 });
        break search;
      }
    }
  }
  // Cart paths: clubhouse to the first tee of each nine, each green to the next tee, and home.
  const backTee = (r: Routed): P2 => { const T = r.line[0], d = unit(sub(r.line[1], T)); return [T[0] - d[0] * 28, T[1] - d[1] * 28]; };
  const legs: [P2, P2][] = [];
  routed.forEach((r, k) => {
    const from = k === 0 || k === 9 ? K : (() => { const g = shapes[k - 1].green; return [g.c[0] + g.dir[0] * (g.a + 4), g.c[1] + g.dir[1] * (g.a + 4)] as P2; })();
    legs.push([from, backTee(r)]);
  });
  for (const k of [8, 17]) if (routed[k]) { const g = shapes[k].green; legs.push([[g.c[0] + g.dir[0] * (g.a + 4), g.c[1] + g.dir[1] * (g.a + 4)], K]); }
  // Paths keep off the greens, tees and bunkers (they may cross a fairway, as cart paths do).
  const keepOff = ground.filter((g) => g.kind === "fringe" || g.kind === "tee" || g.kind === "bunker").map((g) => g.ring);
  for (const [a, b] of legs) {
    for (const bow of [0.15, -0.15, 0.35, -0.35, 0]) {
      const ctrl: P2 = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * bow, (a[1] + b[1]) / 2 + (b[0] - a[0]) * bow];
      const curve = Array.from({ length: 13 }, (_, k) => {
        const t = k / 12, u = 1 - t;
        return [u * u * a[0] + 2 * u * t * ctrl[0] + t * t * b[0], u * u * a[1] + 2 * u * t * ctrl[1] + t * t * b[1]] as P2;
      });
      if (curve.some((q) => inPond(q, 4) || field.edgeAt(q) < 3 || keepOff.some((r) => pointInRing(q, r)))) continue;
      paths.push({ path: curve, widthM: 2.4 });
      break;
    }
  }
  // Trees between the holes, in clumps, clear of play, water, paths and the clubhouse corner.
  const trees: Tree[] = [];
  const xs = site.map((p) => p[0]), ys = site.map((p) => p[1]);
  const built = [club.rects.parking, club.rects.house, club.rects.barn];
  for (let y = Math.min(...ys); y < Math.max(...ys); y += 10) {
    for (let x = Math.min(...xs); x < Math.max(...xs); x += 10) {
      const p: P2 = [x + rng.range(-3.5, 3.5), y + rng.range(-3.5, 3.5)];
      const keep = 0.55 + 0.45 * noise.fbm(p[0] / 140, p[1] / 140, 2);
      if (rng.next() > keep) continue;
      if (field.edgeAt(p) < 4 || field.holeAt(p) < 31 || inPond(p, 6)) continue;
      if (M.hypot(p[0] - K[0], p[1] - K[1]) < 60 || built.some((r) => pointInRing(p, r) || distToRing(p, r) < 6)) continue;
      if (range && (pointInRing(p, range) || distToRing(p, range) < 4)) continue;
      if (paths.some((q) => distToLine(p, q.path) < q.widthM / 2 + 3.5)) continue;
      if (bunkers.some((b) => distToRing(p, b) < 5 || pointInRing(p, b))) continue;
      const conifer = rng.next() < 0.3;
      trees.push(conifer
        ? { x: p[0], y: p[1], r: rng.range(2.5, 3.8), h: rng.range(12, 20), kind: "conifer" }
        : { x: p[0], y: p[1], r: rng.range(3.5, 6), h: rng.range(10, 18), kind: "deciduous" });
    }
  }
  const holesOut: GolfHole[] = routed.map((r, k) => ({ n: k + 1, par: r.par, lengthM: Math.round(arcLength(r.line) + 20), line: r.line }));
  const lc = ringCentroid(site);
  return { site, holes: holesOut, ground, paths, pins, buildings, trees, x: lc[0], y: lc[1] };
}

/** Fairway outline: offsets of the centreline between s0 and s1 by width(s), with round ends. */
function fairway(line: P2[], s0: number, s1: number, width: (s: number) => number): Ring {
  const left: P2[] = [], right: P2[] = [];
  const step = 8;
  for (let s = s0; s <= s1 + 1e-6; s += Math.min(step, Math.max(1, s1 - s))) {
    const { p, d } = alongLine(line, s);
    const w = width(s);
    left.push([p[0] - d[1] * w, p[1] + d[0] * w]);
    right.push([p[0] + d[1] * w, p[1] - d[0] * w]);
    if (s >= s1) break;
  }
  const cap = (s: number, from: number, to: number): P2[] => {
    const { p, d } = alongLine(line, s);
    const w = width(s), base = M.atan2(d[1], d[0]);
    return Array.from({ length: 7 }, (_, k) => {
      const a = base + from + ((to - from) * (k + 1)) / 8;
      return [p[0] + M.cos(a) * w, p[1] + M.sin(a) * w] as P2;
    });
  };
  // Left side out, round the far end, right side back, round the near end (counter-clockwise).
  const ring: Ring = [...right, ...cap(s1, -Math.PI / 2, Math.PI / 2), ...left.reverse(), ...cap(s0, Math.PI / 2, (3 * Math.PI) / 2)];
  return ringArea(ring) < 0 ? ring.reverse() : ring;
}

/** An irregular oval about c: semi-axes a (along rot) and b, radius varied by up to `wobble`. */
function blob(c: P2, a: number, b: number, rot: number, wobble: number, rng: Rng, phase = rng.range(0, 6.28)): Ring {
  const p2 = rng.range(0, 6.28);
  return Array.from({ length: 24 }, (_, k) => {
    const t = (k / 24) * Math.PI * 2;
    const w = 1 + wobble * (0.6 * M.sin(2 * t + phase) + 0.4 * M.sin(3 * t + p2));
    const x = a * w * M.cos(t), y = b * w * M.sin(t);
    return [c[0] + x * M.cos(rot) - y * M.sin(rot), c[1] + x * M.sin(rot) + y * M.cos(rot)] as P2;
  });
}

function alongLine(line: P2[], s: number): { p: P2; d: P2 } {
  let acc = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    const L = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + L >= s || i + 2 === line.length) {
      const f = L > 0 ? Math.max(0, Math.min(1, (s - acc) / L)) : 0;
      return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], d: L > 0 ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : [1, 0] };
    }
    acc += L;
  }
  return { p: line[0], d: [1, 0] };
}

function arcLength(line: P2[]): number {
  let s = 0;
  for (let i = 0; i + 1 < line.length; i++) s += M.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  return s;
}

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
function unit(v: P2): P2 {
  const L = M.hypot(v[0], v[1]) || 1;
  return [v[0] / L, v[1] / L];
}

/** The site's edges, as barriers the local streets do not cross. */
export function golfBarriers(golf: GolfCourse | null): [{ x: number; y: number }, { x: number; y: number }][] {
  if (!golf) return [];
  return golf.site.map((p, i) => {
    const q = golf.site[(i + 1) % golf.site.length];
    return [{ x: p[0], y: p[1] }, { x: q[0], y: q[1] }];
  });
}

/** The trees of a course that stand clear of tees, fairways and greens. */
export function golfTrees(g: GolfCourse | null): GolfCourse["trees"] {
  if (!g) return [];
  const play = g.ground.filter((q) => PLAYED.has(q.kind)).map((q) => q.ring);
  return g.trees.filter((t) => !play.some((r) => pointInRing([t.x, t.y], r)));
}
const PLAYED = new Set<string>(["fairway", "green", "fringe", "bunker", "water", "tee"]);
