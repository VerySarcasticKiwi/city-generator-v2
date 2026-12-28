/** Local streets, filled into the areas between arterials in each district's own pattern.
 *
 *  - Grid districts get a street lattice clipped to each arterial-bounded area: about 100 m square
 *    blocks downtown, 100 × 200 m for housing and mixed use, 300 × 400 m for industry. All share one
 *    module and origin and follow the surrounding arterials, so in regular cities local streets
 *    line up across arterials and district edges as they do in US grid towns.
 *  - Suburbs (and organic low-density areas) grow from a few arterial entrances, at least 120 m
 *    from arterial junctions (access management). Streets curve gently, branch every 70 to 100 m,
 *    and end in cul-de-sacs or loop back to an existing street when they come within 45 m of it.
 *  - Streets never cross highways or water, skip parks and rural land, and stay under 12% grade.
 *    Ends left dangling near another street are joined to it as T-junctions.
 *  - Streets never cross the railway. Where the town is built up on either side, a street runs
 *    alongside the tracks (the usual "Railroad Avenue"), so the streets that meet the line end at a
 *    T-junction with it instead of in a cul-de-sac against the fence, and the station forecourt
 *    has a street in front. Cul-de-sacs keep their turning circles clear of the tracks, fences,
 *    station forecourt and yard. */

import type { CityParams } from "../../params";
import type { DensityField } from "../density";
import type { Terrain } from "../terrain";
import type { Bounds } from "../types";
import type { Rng } from "../rng";
import { Noise2D } from "../noise";
import { ZONE, type Zoning } from "../zoning";
import { ROAD_SPECS, specsOf, type RoadClass } from "./classes";
import { cellIndex, heightAt, isWater, segmentWet } from "./field";
import { RoadGraph, filterEdges, keepComponentNear, projT, segIntersect, type Pt } from "./graph";
import { dominantAngle, extractFaces, ringCrossings } from "./faces";
import { assignElevations } from "./elevation";
import { isInfield, isLimitedAccess } from "./interchanges";
import { LATTICE_M, dropAlongHighways, trimLooseArterials } from "./primary";
import { oldTownLanes, type OldTown } from "../oldtown";
import { pointInRing } from "../buildings";
import { roundCorners, winding } from "../us/streets";
import { rasterizeRings } from "../raster";
import { M } from "../dmath";

/** How far the grid of the older quarters reaches from downtown, m per unit of regularity and root of the population. */
const GRID_REACH = 12;
/** All grid districts share one lattice module, an eighth of the arterial spacing (about 100 m),
 * so streets line up across district boundaries and with the arterial grid. Each zone keeps every
 * n-th line of each family: downtown every line (about 100 × 100 m blocks), housing and mixed use
 * every other line one way (100 × 200 m), industry 300 × 400 m. */
export const MODULE_M = LATTICE_M / 8;
export const GRID_EVERY: Partial<Record<number, [number, number]>> = {
  [ZONE.cbd]: [1, 1],
  [ZONE.mixed]: [2, 1],
  [ZONE.resHigh]: [2, 1],
  [ZONE.commercial]: [2, 1],
  [ZONE.resLow]: [2, 1],
  [ZONE.suburban]: [2, 1],
  [ZONE.industrial]: [4, 3],
};

/** Local streets never run closer than this to a parallel road. */
export const MIN_GAP_M = 45;
/** A cul-de-sac's turning circle (12 m paved, 3 m verge) stays clear of the rail right-of-way. */
export const CLEARANCE_M = 30;
/** Dead-end local streets shorter than this are dropped: real cul-de-sacs serve a few lots on
 * each side, so they run at least this far from the junction to the turning bulb. */
export const MIN_STUB_M = 80;
/** Suburban streets branch every 70 to 100 m (about two to four lots), which brings junction
 * density and segment length into the range of the OpenStreetMap reference towns. */
const BRANCH_MIN_M = 70;
const BRANCH_MAX_M = 100;
const SAMPLE_M = 25;
const STEP_M = 40;
const MAX_GRADE = ROAD_SPECS.local.maxGrade;

export interface StreetCtx {
  t: Terrain;
  z: Zoning;
  g: RoadGraph;
  W: number;
  H: number;
  rng: Rng;
  params: CityParams;
  origin: Pt;
  centres: Pt[];
  /** Railway and airfield lines that streets may not cross. */
  blocked: (a: Pt, b: Pt) => boolean;
  /** True well inside an old town's walls (more than 15 m in), where only lanes go. */
  inOld: (p: Pt) => boolean;
  noJoin: (p: Pt) => boolean;
}

/** What the railway, airport and port ask of the street layout. */
export interface StreetLimits {
  /** True if segment ab crosses the tracks or a fence. */
  blocked?: (a: Pt, b: Pt) => boolean;
  /** True if p lies within r of the tracks, a fence, the station forecourt or the yard. */
  near?: (p: Pt, r: number) => boolean;
  /** Candidate centrelines for streets alongside the tracks. */
  frontage?: Pt[][];
  /** Arterial ends that lead to a gate (airport, port): never trimmed. */
  gates?: Pt[];
  /** An old town: laid out in its own lanes, and no ordinary street goes inside its walls. */
  oldTown?: OldTown | null;
  /** Where no street may start or end: on the railway's own bridges over the main roads. */
  noJoin?: (p: Pt) => boolean;
  /** Another street pattern than the North American one. */
  pattern?: StreetPattern;
  /** Streets of the town's own, added once the layout is done and before elevations (the
   * campus drive). */
  finish?: (g: RoadGraph) => void;
}

export interface StreetPattern {
  /** Streets that come before the rest, along the parks. */
  edges: (ctx: StreetCtx) => void;
  /** Fills a quarter's part of an area between main roads. */
  fill: (ctx: StreetCtx, rings: Pt[][], quarter: Quarter) => void;
  /** Dead ends of the town's own, added once the rest is tidied up. `near`: too close to the tracks. */
  closes: (ctx: StreetCtx, near: (p: Pt, r: number) => boolean) => void;
  /** How readily a street that comes near another joins it rather than ending in a cul-de-sac. */
  connect: number;
  /** Size of a quarter, m: the city was built out a quarter at a time, each with a street pattern
   * turned its own way, and the seams between them are streets too. */
  quarterM: number;
  /** Lays the old town's lanes. */
  lanes: (ot: OldTown, rng: Rng, add: (a: Pt, b: Pt) => boolean) => void;
}

export function buildLocalStreets(
  primary: RoadGraph, t: Terrain, d: DensityField, zoning: Zoning, bounds: Bounds, params: CityParams, rng: Rng,
  limits: StreetLimits = {},
): RoadGraph {
  const blocked = limits.blocked ?? (() => false);
  const ot = limits.oldTown ?? null;
  // The walls pulled in 15 m toward the centre, so streets from outside can still meet the ring road.
  const core = ot ? ot.outline.map(([x, y]): [number, number] => {
    const dx = x - ot.centre[0], dy = y - ot.centre[1], l = M.hypot(dx, dy) || 1;
    return [x - (15 * dx) / l, y - (15 * dy) / l];
  }) : null;
  const inOld = (p: Pt) => !!core && pointInRing([p.x, p.y], core);
  const ctx: StreetCtx = { t, z: zoning, g: primary, W: bounds.widthM, H: bounds.heightM, rng, params, origin: d.centres[0], centres: d.centres, blocked, inOld, noJoin: limits.noJoin ?? (() => false) };
  const r = params.gridRegularity;
  const regions = primaryRegions(primary, bounds);

  const gridZones = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.commercial, ZONE.industrial]);
  if (r >= 0.5) gridZones.add(ZONE.resLow);
  if (r >= 0.85) gridZones.add(ZONE.suburban);
  const wobble = new Noise2D(rng);
  // The old town's lanes go in first: they are the oldest streets.
  if (ot) {
    (limits.pattern?.lanes ?? oldTownLanes)(ot, rng, (a, b) => {
      if (segmentWet(t, a, b) || blocked(a, b)) return false;
      ctx.g.addSegment(a, b, "lane");
      return true;
    });
  }
  // The streets along the tracks go in first, so the grid gives way to them rather than the
  // other way round.
  for (const line of limits.frontage ?? []) addFrontage(ctx, line);
  limits.pattern?.edges(ctx);
  const quarters = limits.pattern ? layQuarters(ctx, limits.pattern, gridZones) : null;
  // An American town's older houses stand on the grid that spreads out from downtown: the superblocks
  // within its reach. Farther out the streets wind.
  const reach = params.euro || r >= 0.5 || r < 0.1 ? 0 : GRID_REACH * r * Math.sqrt(params.population), olderZones = new Set([...gridZones, ZONE.resLow]);
  const older = reach ? regions.filter((q) => q.length === 1 && M.hypot(q[0].reduce((s, p) => s + p.x, 0) / q[0].length - ctx.origin.x, q[0].reduce((s, p) => s + p.y, 0) / q[0].length - ctx.origin.y) < reach) : [];
  const gridded = older.length ? rasterizeRings(older.map(([q]) => q.map((p): [number, number] => [p.x, p.y])), t.cols, t.rows, t.cellM) : null;
  for (const rings of regions) {
    if (gridded && older.includes(rings)) addLattice(ctx, rings, olderZones, wobble);
    else if (quarters) for (const q of quarters) limits.pattern!.fill(ctx, rings, q);
    else addLattice(ctx, rings, gridZones, wobble);
  }

  const connect = limits.pattern?.connect ?? 0.33 * r;
  const organicZones: number[] = [ZONE.suburban];
  if (r < 0.85) {
    if (r < 0.5) organicZones.push(ZONE.resLow);
    growSuburbs(ctx, organicZones, connect, gridded);
  }
  growPockets(ctx, connect);
  joinDangles(ctx);
  if (limits.pattern) linkEnds(ctx);
  let g = dropAlongHighways(ctx.g);
  if (limits.near) g = trimNear(g, limits.near);
  g = keepComponentNear(pruneOpenCountry(pruneStubs(g, ctx.W, ctx.H), ctx), ctx.origin);
  ctx.g = g;
  g = dropAlongHighways(settleNearMisses(ctx));
  if (limits.near) g = trimNear(g, limits.near);
  g = trimLooseArterials(g, ctx.W, ctx.H, [...d.centres, ...(limits.gates ?? [])]);
  if (limits.pattern) limits.pattern.closes({ ...ctx, g }, limits.near ?? (() => false));
  if (!params.euro) {
    ctx.g = roundCorners(g, t, zoning, (a, b) => !segmentWet(t, a, b) && !blocked(a, b));
    g = settleNearMisses(ctx);
  }
  limits.finish?.(g);
  assignElevations(g, t);
  return g;
}

/* ---------------- Regions between primary roads ---------------- */

/** Areas enclosed by arterials and highways, as ring lists (even-odd). The outside of the network
 * is the map frame plus the network's outer boundary. */
function primaryRegions(g: RoadGraph, bounds: Bounds): Pt[][][] {
  const faces = extractFaces(g);
  const pts = (ids: number[]) => ids.map((n) => ({ x: g.nodes[n].x, y: g.nodes[n].y }));
  const out: Pt[][][] = [];
  const outer: Pt[][] = [[{ x: 0, y: 0 }, { x: bounds.widthM, y: 0 }, { x: bounds.widthM, y: bounds.heightM }, { x: 0, y: bounds.heightM }]];
  for (const f of faces) {
    if (f.area > 1 && !isInfield(g, f.nodes)) out.push([pts(f.nodes)]);
    else if (f.area < -1) outer.push(pts(f.nodes));
  }
  out.push(outer);
  return out;
}

/* ---------------- Grid lattice ---------------- */

export interface Quarter { x: number; y: number; theta: number; reach: number; holds: (p: Pt) => boolean }

/** Splits the map into quarters round jittered points, each lined up with the main road nearest its
 * middle, and lays a street along the seams between them. */
function layQuarters(ctx: StreetCtx, pattern: StreetPattern, zones: Set<number>): Quarter[] {
  const { g, rng, W, H, t, z } = ctx;
  const S = pattern.quarterM, nx = Math.ceil(W / S), ny = Math.ceil(H / S);
  const pts: { x: number; y: number; theta: number }[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = { x: (i + 0.5 + rng.range(-0.32, 0.32)) * S, y: (j + 0.5 + rng.range(-0.32, 0.32)) * S };
    // Square to the way out of town where no main road is near.
    let theta = M.atan2(p.y - ctx.origin.y, p.x - ctx.origin.x) + rng.range(-0.3, 0.3), best = 0.6 * S;
    for (const k of g.edgesNear(p.x - best, p.y - best, p.x + best, p.y + best)) {
      const e = g.edges[k], A = g.nodes[e.a], B = g.nodes[e.b];
      if (e.cls !== "arterial") continue;
      const d = distToSeg(p, A, B);
      if (d < best) { best = d; theta = M.atan2(B.y - A.y, B.x - A.x); }
    }
    pts.push({ ...p, theta });
  }
  const nearest = (p: Pt): number => {
    const i0 = Math.floor(p.x / S), j0 = Math.floor(p.y / S);
    let at = -1, bd = Infinity;
    for (let j = Math.max(0, j0 - 2); j <= Math.min(ny - 1, j0 + 2); j++) for (let i = Math.max(0, i0 - 2); i <= Math.min(nx - 1, i0 + 2); i++) {
      const q = pts[j * nx + i], d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
      if (d < bd) { bd = d; at = j * nx + i; }
    }
    return at;
  };
  const wander = new Noise2D(rng);
  for (let a = 0; a < pts.length; a++) for (const [di, dj] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
    const i = (a % nx) + di, j = Math.floor(a / nx) + dj;
    if (i < 0 || i >= nx || j >= ny) continue;
    const b = j * nx + i, A = pts[a], B = pts[b];
    const l = M.hypot(B.x - A.x, B.y - A.y), dir = { x: -(B.y - A.y) / l, y: (B.x - A.x) / l };
    const run: Pt[] = [];
    for (let s = -S; s <= S; s += SAMPLE_M) {
      const w = 14 * wander.noise(s / 160, a * 1.7 + b * 0.3);
      run.push({ x: (A.x + B.x) / 2 + dir.x * s + dir.y * w, y: (A.y + B.y) / 2 + dir.y * s - dir.x * w });
    }
    addStretches(ctx, run, dir, (p) => {
      if (!zones.has(z.zone[cellIndex(t, p.x, p.y)])) return false;
      const n = nearest(p);
      if (n !== a && n !== b) return false;
      const o = n === a ? B : A, q = pts[n];
      return Math.abs(M.hypot(o.x - p.x, o.y - p.y) - M.hypot(q.x - p.x, q.y - p.y)) < 40;
    });
  }
  return pts.map((p, k) => ({ ...p, reach: 1.15 * S, holds: (q) => nearest(q) === k }));
}

function addLattice(ctx: StreetCtx, rings: Pt[][], gridZones: Set<number>, wobble: Noise2D): void {
  const { t, z, params } = ctx;
  const origin = ctx.origin;
  const xs = rings.flat().map((p) => p.x), ys = rings.flat().map((p) => p.y);
  const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(ctx.W, Math.max(...xs));
  const y0 = Math.max(0, Math.min(...ys)), y1 = Math.min(ctx.H, Math.max(...ys));
  if (x1 <= x0 || y1 <= y0) return;
  if (!regionHasZone(ctx, rings, gridZones, x0, y0, x1, y1)) return;

  const theta = dominantAngle(rings.length > 1 ? rings.slice(1) : rings);
  const organic = Math.max(0, 0.6 - params.gridRegularity) / 0.6;
  for (let fam = 0; fam < 2; fam++) {
    const a = theta + fam * (Math.PI / 2);
    const dir = { x: M.cos(a), y: M.sin(a) };
    const nrm = { x: -dir.y, y: dir.x };
    const corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x0, y: y1 }, { x: x1, y: y1 }];
    const ns = corners.map((c) => (c.x - origin.x) * nrm.x + (c.y - origin.y) * nrm.y);
    const ss = corners.map((c) => (c.x - origin.x) * dir.x + (c.y - origin.y) * dir.y);
    const sMin = Math.min(...ss) - 50, sMax = Math.max(...ss) + 50;
    for (let k = Math.ceil(Math.min(...ns) / MODULE_M); k * MODULE_M <= Math.max(...ns); k++) {
      if (k % 8 === 0) continue; // an arterial runs here
      const off = k * MODULE_M;
      const A = { x: origin.x + nrm.x * off + dir.x * sMin, y: origin.y + nrm.y * off + dir.y * sMin };
      const B = { x: origin.x + nrm.x * off + dir.x * sMax, y: origin.y + nrm.y * off + dir.y * sMax };
      const ts = ringCrossings(A, B, rings);
      for (let i = 0; i + 1 < ts.length; i += 2) {
        const len = (ts[i + 1] - ts[i]) * (sMax - sMin);
        const n = Math.max(1, Math.ceil(len / SAMPLE_M));
        const pts: Pt[] = [];
        for (let s = 0; s <= n; s++) {
          const u = ts[i] + ((ts[i + 1] - ts[i]) * s) / n;
          const along = sMin + u * (sMax - sMin);
          const w = organic * 45 * wobble.noise(along / 600, k * 3.7 + fam * 11.1);
          pts.push({ x: A.x + (B.x - A.x) * u + nrm.x * w, y: A.y + (B.y - A.y) * u + nrm.y * w });
        }
        addStretches(ctx, pts, dir, (p) => {
          const zone = z.zone[cellIndex(t, p.x, p.y)];
          const every = gridZones.has(zone) ? GRID_EVERY[zone] : undefined;
          return !!every && ((k % every[fam]) + every[fam]) % every[fam] === 0;
        });
      }
    }
  }
}

function regionHasZone(ctx: StreetCtx, rings: Pt[][], zones: Set<number>, x0: number, y0: number, x1: number, y1: number): boolean {
  const step = 60;
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) {
      if (zones.has(ctx.z.zone[cellIndex(ctx.t, x, y)]) && ringCrossings({ x, y }, { x: x1 + 1, y }, rings).length % 2 === 1) return true;
    }
  }
  return false;
}

/** Keeps runs of sample points that are allowed (zone, land, near no parallel road, gentle) and
 * adds them as streets in steps of about 50 m. Crossing another road is fine; running alongside
 * one closer than the minimum gap is not. */
export function addStretches(ctx: StreetCtx, pts: Pt[], dir: Pt, zoneOk: (p: Pt) => boolean): void {
  let run: Pt[] = [];
  const flush = () => {
    if (run.length >= 3) {
      for (let k = 0; k + 2 < run.length; k += 2) addLocal(ctx, run[k], run[k + 2]);
      if (run.length % 2 === 0) addLocal(ctx, run[run.length - 2], run[run.length - 1]);
    }
    run = [];
  };
  for (const p of pts) {
    const ok = p.x > 0 && p.y > 0 && p.x < ctx.W && p.y < ctx.H && zoneOk(p) && !isWater(ctx.t, p.x, p.y) && !nearParallelRoad(ctx.g, p, dir, MIN_GAP_M * 0.8);
    if (!ok) { flush(); continue; }
    if (run.length) {
      const q = run[run.length - 1];
      const grade = Math.abs(heightAt(ctx.t, p.x, p.y) - heightAt(ctx.t, q.x, q.y)) / M.hypot(p.x - q.x, p.y - q.y);
      if (grade > MAX_GRADE) { flush(); continue; }
    }
    run.push(p);
  }
  flush();
}

/** Adds a local street segment unless it would cross a highway, water, the railway or an airfield. */
export function addLocal(ctx: StreetCtx, a: Pt, b: Pt, cls: RoadClass = "local"): number[] | null {
  if (ctx.inOld(a) || ctx.inOld(b) || ctx.inOld({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })) return null;
  if (segmentWet(ctx.t, a, b) || crossesHighway(ctx.g, a, b) || ctx.blocked(a, b)) return null;
  // Ends snap onto nearby nodes, which can move them across the tracks where the line bends.
  const sa = ctx.g.snapTarget(a), sb = ctx.g.snapTarget(b);
  if (ctx.blocked(sa, sb) || ctx.noJoin(sa) || ctx.noJoin(sb)) return null;
  // Nor may it join a highway or a ramp: they have no driveways or side streets.
  if (onLimitedAccess(ctx.g, sa) || onLimitedAccess(ctx.g, sb)) return null;
  return ctx.g.addSegment(a, b, cls);
}

function onLimitedAccess(g: RoadGraph, p: Pt): boolean {
  for (const e of g.edgesNear(p.x - 1, p.y - 1, p.x + 1, p.y + 1)) {
    const ed = g.edges[e];
    if (isLimitedAccess(ed.cls) && distToSeg(p, g.nodes[ed.a], g.nodes[ed.b]) < 0.5) return true;
  }
  return false;
}

function crossesHighway(g: RoadGraph, a: Pt, b: Pt): boolean {
  for (const e of g.edgesNear(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)) {
    const ed = g.edges[e];
    if (!isLimitedAccess(ed.cls)) continue;
    if (segIntersect(a, b, g.nodes[ed.a], g.nodes[ed.b])) return true;
  }
  return false;
}

/** True if a road running within 45° of `dir` (or as set by `cos`) passes within `within` of p. */
export function nearParallelRoad(g: RoadGraph, p: Pt, dir: Pt, within: number, cos = Math.SQRT1_2): boolean {
  for (const e of g.edgesNear(p.x - within, p.y - within, p.x + within, p.y + within)) {
    const ed = g.edges[e];
    const A = g.nodes[ed.a], B = g.nodes[ed.b];
    if (distToSeg(p, A, B) >= within) continue;
    const len = M.hypot(B.x - A.x, B.y - A.y) || 1;
    if (Math.abs(((B.x - A.x) * dir.x + (B.y - A.y) * dir.y) / len) > cos) return true;
  }
  return false;
}

function closestOnRoad(g: RoadGraph, p: Pt, within: number, skipNode: number): { q: Pt; d: number; cls: RoadClass } | null {
  let best: { q: Pt; d: number; cls: RoadClass } | null = null;
  for (const e of g.edgesNear(p.x - within, p.y - within, p.x + within, p.y + within)) {
    const ed = g.edges[e];
    if (ed.a === skipNode || ed.b === skipNode) continue;
    const A = g.nodes[ed.a], B = g.nodes[ed.b];
    const u = Math.min(1, Math.max(0, projT(A, B, p)));
    const q = { x: A.x + u * (B.x - A.x), y: A.y + u * (B.y - A.y) };
    const d = M.hypot(q.x - p.x, q.y - p.y);
    if (d < within && (!best || d < best.d)) best = { q, d, cls: ed.cls };
  }
  return best;
}

function distToSeg(p: Pt, A: Pt, B: Pt): number {
  const u = Math.min(1, Math.max(0, projT(A, B, p)));
  return M.hypot(A.x + u * (B.x - A.x) - p.x, A.y + u * (B.y - A.y) - p.y);
}

/* ---------------- Suburban growth ---------------- */

interface Agent {
  node: number;
  heading: number;
  depth: number;
}

function growSuburbs(ctx: StreetCtx, zones: number[], pConnect: number, gridded: Uint8Array | null): void {
  const { g, t, z, rng } = ctx;
  const drift = new Noise2D(rng);
  const zoneOk = (p: Pt) => p.x > 0 && p.y > 0 && p.x < ctx.W && p.y < ctx.H && zones.includes(z.zone[cellIndex(t, p.x, p.y)]) && !(gridded && gridded[cellIndex(t, p.x, p.y)] && z.zone[cellIndex(t, p.x, p.y)] === ZONE.resLow) && !isWater(t, p.x, p.y);

  // Entrances: points along arterials, spaced 250 to 400 m, away from junctions.
  const queue: Agent[] = [];
  const primaryEdges = g.edges.map((e, i) => ({ e, i })).filter(({ e }) => e.cls === "arterial");
  let carry = rng.range(0, 300);
  for (const { e } of primaryEdges) {
    const A = g.nodes[e.a], B = g.nodes[e.b];
    const len = M.hypot(B.x - A.x, B.y - A.y);
    let s = carry;
    while (s < len) {
      const p = { x: A.x + ((B.x - A.x) * s) / len, y: A.y + ((B.y - A.y) * s) / len };
      if (!nearJunction(g, p, 120)) {
        const nx = -(B.y - A.y) / len, ny = (B.x - A.x) / len;
        for (const side of rng.next() < 0.5 ? [1, -1] : [-1, 1]) {
          const probe = { x: p.x + nx * side * 60, y: p.y + ny * side * 60 };
          if (!zoneOk(probe)) continue;
          const first = { x: p.x + nx * side * STEP_M, y: p.y + ny * side * STEP_M };
          const ids = addLocal(ctx, p, first);
          if (ids && ids.length > 1) queue.push({ node: ids[ids.length - 1], heading: M.atan2(ny * side, nx * side), depth: 0 });
          break;
        }
      }
      s += ctx.params.euro ? rng.range(250, 400) : rng.range(210, 350);
    }
    carry = s - len;
  }

  const budget = { left: 40_000 };
  runAgents(ctx, queue, zoneOk, drift, pConnect, budget);
  // Pockets the entrances never reached (behind commercial strips on the arterials, or deep inside
  // a large superblock) get streets grown in from the nearest street.
  for (let round = 0; round < 4 && budget.left > 0; round++) {
    const seeds = voidSeeds(ctx, zoneOk);
    if (!seeds.length) break;
    runAgents(ctx, seeds, zoneOk, drift, pConnect, budget);
  }
}

/** Zones whose streets come close enough together that land beyond VOID_M of one was missed.
 * (Industrial blocks are 300 × 400 m, so their middles always are.) */
const POCKET_ZONES: number[] = [ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.commercial];

/** A mixed pocket behind a railway yard or a highway may have too little of any one district for
 * its grid or its curving streets to start. Whatever of it is still far from a street gets some
 * grown in, across all the districts there, instead of being given up as open country. */
function growPockets(ctx: StreetCtx, pConnect: number): void {
  const { t, z, rng } = ctx;
  const drift = new Noise2D(rng);
  const zoneOk = (p: Pt) => p.x > 0 && p.y > 0 && p.x < ctx.W && p.y < ctx.H && !ctx.inOld(p) && POCKET_ZONES.includes(z.zone[cellIndex(t, p.x, p.y)]) && !isWater(t, p.x, p.y);
  const budget = { left: 10_000 };
  for (let round = 0; round < 4 && budget.left > 0; round++) {
    const seeds = voidSeeds(ctx, zoneOk);
    if (!seeds.length) break;
    runAgents(ctx, seeds, zoneOk, drift, pConnect, budget);
  }
}

/** Land in the growing zones farther than this from any street counts as unserved. */
const VOID_M = 110, US_VOID_M = 85;

/** One new street start per unserved pocket: from the nearest point on an existing street, heading
 * into the pocket. Pockets closer than 300 m to a start already chosen wait for the next round. */
function voidSeeds(ctx: StreetCtx, zoneOk: (p: Pt) => boolean): Agent[] {
  const { g, rng } = ctx;
  const C = 40;
  const cols = Math.ceil(ctx.W / C), rows = Math.ceil(ctx.H / C);
  const served = new Uint8Array(cols * rows);
  const r = Math.ceil((ctx.params.euro ? VOID_M : US_VOID_M) / C);
  for (const e of g.edges) {
    const A = g.nodes[e.a], B = g.nodes[e.b];
    const n = Math.max(1, Math.ceil(M.hypot(B.x - A.x, B.y - A.y) / C));
    for (let k = 0; k <= n; k++) {
      const i0 = Math.floor((A.x + ((B.x - A.x) * k) / n) / C), j0 = Math.floor((A.y + ((B.y - A.y) * k) / n) / C);
      for (let j = Math.max(0, j0 - r); j <= Math.min(rows - 1, j0 + r); j++)
        for (let i = Math.max(0, i0 - r); i <= Math.min(cols - 1, i0 + r); i++)
          if ((i - i0) ** 2 + (j - j0) ** 2 <= r * r) served[j * cols + i] = 1;
    }
  }
  const voids: Pt[] = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    if (served[j * cols + i]) continue;
    const p = { x: (i + 0.5) * C, y: (j + 0.5) * C };
    if (zoneOk(p)) voids.push(p);
  }
  // Random order, so pockets fill from all sides rather than in scan order.
  for (let k = voids.length - 1; k > 0; k--) {
    const m = Math.floor(rng.next() * (k + 1));
    [voids[k], voids[m]] = [voids[m], voids[k]];
  }
  const chosen: Pt[] = [];
  const out: Agent[] = [];
  for (const p of voids) {
    if (chosen.some((q) => M.hypot(q.x - p.x, q.y - p.y) < 300)) continue;
    const hit = closestOnRoad(g, p, 500, -1);
    if (!hit || isLimitedAccess(hit.cls)) continue;
    const d = hit.d || 1;
    const dir = { x: (p.x - hit.q.x) / d, y: (p.y - hit.q.y) / d };
    const first = { x: hit.q.x + dir.x * STEP_M, y: hit.q.y + dir.y * STEP_M };
    if (!zoneOk(first)) continue;
    const ids = addLocal(ctx, hit.q, first);
    if (!ids || ids.length < 2) continue;
    chosen.push(p);
    out.push({ node: ids[ids.length - 1], heading: M.atan2(dir.y, dir.x), depth: 0 });
  }
  return out;
}

function runAgents(ctx: StreetCtx, queue: Agent[], zoneOk: (p: Pt) => boolean, drift: Noise2D, pConnect: number, budget: { left: number }): void {
  const { g, t, rng } = ctx;
  const branchAfter = () => (ctx.params.euro ? 1 : 0.95) * rng.range(BRANCH_MIN_M, BRANCH_MAX_M);
  while (queue.length && budget.left > 0) {
    const a = queue.shift()!;
    let node = a.node, h = a.heading;
    const line = h - (ctx.params.euro ? 0 : winding(drift, g.nodes[node].x, g.nodes[node].y));
    let length = 0, sinceBranch = 0, nextBranch = branchAfter();
    // Entrance streets run 350 to 700 m; side streets are shorter, 200 to 400 m (courts and loops).
    const maxLen = a.depth > 0 ? rng.range(200, 400) : rng.range(350, 700);
    const phase = rng.range(0, 100);
    while (budget.left-- > 0) {
      const cur = g.nodes[node];
      if (!ctx.params.euro) h = line + winding(drift, cur.x, cur.y);
      else h += 0.08 * drift.noise(cur.x / 300 + phase, cur.y / 300);
      const next = { x: cur.x + M.cos(h) * STEP_M, y: cur.y + M.sin(h) * STEP_M };
      if (!zoneOk(next)) break;
      const grade = Math.abs(heightAt(t, next.x, next.y) - heightAt(t, cur.x, cur.y)) / STEP_M;
      if (grade > MAX_GRADE) break;
      const hit = closestOnRoad(g, next, MIN_GAP_M, node);
      if (hit) {
        // Close to another street: loop into it, or stop here as a cul-de-sac.
        const ahead = M.cos(M.atan2(hit.q.y - cur.y, hit.q.x - cur.x) - h) > 0.5;
        if (!isLimitedAccess(hit.cls) && ahead && rng.next() < (hit.cls === "arterial" ? pConnect * 0.3 : pConnect)) addLocal(ctx, cur, hit.q);
        break;
      }
      const ids = addLocal(ctx, cur, next);
      if (!ids || ids.length < 2) break;
      node = ids[ids.length - 1];
      length += STEP_M;
      sinceBranch += STEP_M;
      if (sinceBranch >= nextBranch && a.depth < 3) {
        for (const side of [1, -1]) {
          if (rng.next() < (ctx.params.euro ? 0.65 : 0.85)) queue.push({ node, heading: h + side * (Math.PI / 2 + rng.range(-0.15, 0.15)), depth: a.depth + 1 });
        }
        sinceBranch = 0;
        nextBranch = branchAfter();
      }
      if (length >= maxLen) break;
    }
  }
}

function nearJunction(g: RoadGraph, p: Pt, r: number): boolean {
  const n = g.nearestNode(p, r);
  if (n < 0) return false;
  // Any node within r with 3+ edges is a junction to keep clear of.
  for (const e of g.edgesNear(p.x - r, p.y - r, p.x + r, p.y + r)) {
    for (const v of [g.edges[e].a, g.edges[e].b]) {
      const q = g.nodes[v];
      if (g.degree(v) >= 3 && M.hypot(q.x - p.x, q.y - p.y) < r) return true;
    }
  }
  return false;
}

/* ---------------- Along the railway ---------------- */

/** Zones whose blocks get a street along the tracks. */
const FRONTAGE_ZONES = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.commercial, ZONE.industrial]);

/** Lays a street along one side of the tracks wherever the land beside them is built up, on dry
 * ground, gentle enough, and not already served by a parallel arterial. Grid streets laid later
 * stop short of the tracks; `joinDangles` carries them onto this one. `builtAt` says otherwise which points
 * of the line have built-up land beside them. */
export function addFrontage(ctx: StreetCtx, line: Pt[], builtAt?: (k: number) => boolean): void {
  const { t, z } = ctx;
  let run: Pt[] = [];
  const flush = () => {
    if (run.length >= 3) {
      for (let k = 0; k + 2 < run.length; k += 2) addLocal(ctx, run[k], run[k + 2]);
      if (run.length % 2 === 0) addLocal(ctx, run[run.length - 2], run[run.length - 1]);
    }
    run = [];
  };
  for (let k = 0; k < line.length; k++) {
    const p = line[k];
    const a = line[Math.max(0, k - 1)], b = line[Math.min(line.length - 1, k + 1)];
    const len = M.hypot(b.x - a.x, b.y - a.y) || 1;
    const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const ok = p.x > 0 && p.y > 0 && p.x < ctx.W && p.y < ctx.H
      && (builtAt ? builtAt(k) : FRONTAGE_ZONES.has(z.zone[cellIndex(t, p.x, p.y)])) && !isWater(t, p.x, p.y)
      && !nearParallelRoad(ctx.g, p, dir, MIN_GAP_M * 0.8, 0.9);
    if (!ok) { flush(); continue; }
    if (run.length) {
      const q = run[run.length - 1];
      const grade = Math.abs(heightAt(t, p.x, p.y) - heightAt(t, q.x, q.y)) / (M.hypot(p.x - q.x, p.y - q.y) || 1);
      if (grade > MAX_GRADE) { flush(); continue; }
    }
    run.push(p);
  }
  flush();
}

/** Cuts local dead ends back, an edge at a time, until their turning circle clears the tracks,
 * fences, forecourt and yard. A street along the tracks keeps only the stretch between the streets
 * that meet it. */
function trimNear(g: RoadGraph, near: (p: Pt, r: number) => boolean): RoadGraph {
  const live: number[][] = g.nodes.map(() => []);
  g.edges.forEach((e, k) => { live[e.a].push(k); live[e.b].push(k); });
  const drop = new Set<number>();
  const queue: number[] = [];
  live.forEach((l, v) => { if (l.length === 1) queue.push(v); });
  while (queue.length) {
    const v = queue.pop()!;
    if (live[v].length !== 1) continue;
    const k = live[v][0], e = g.edges[k];
    if (e.cls !== "local" || !near(g.nodes[v], CLEARANCE_M)) continue;
    drop.add(k);
    const u = e.a === v ? e.b : e.a;
    live[v] = [];
    live[u] = live[u].filter((x) => x !== k);
    if (live[u].length === 1) queue.push(u);
  }
  return drop.size ? filterEdges(g, (k) => !drop.has(k)) : g;
}

/* ---------------- Clean-up ---------------- */

/** Zones whose land can line a street with lots. */
const BUILT = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.commercial, ZONE.industrial]);

/** Streets at the edge of town with open land on both sides (no enclosed block) get a band of
 * lots in `buildBlocks`, but only where the district reaches. Dead-end streets there with park,
 * farmland or water on both sides would stay empty, so they are trimmed back from their ends.
 * Streets on a loop are never touched. */
function pruneOpenCountry(g: RoadGraph, ctx: StreetCtx): RoadGraph {
  const halfOut = new Map<number, number>();
  const key = (a: number, b: number) => (a < b ? a * 4_000_000 + b : b * 4_000_000 + a);
  for (const f of extractFaces(g)) {
    if (f.area >= 0) continue;
    const n = f.nodes.length;
    for (let i = 0; i < n; i++) {
      const k = key(f.nodes[i], f.nodes[(i + 1) % n]);
      halfOut.set(k, (halfOut.get(k) ?? 0) + 1);
    }
  }
  const builtBeside = (k: number) => {
    const A = g.nodes[g.edges[k].a], B = g.nodes[g.edges[k].b];
    const len = M.hypot(B.x - A.x, B.y - A.y) || 1;
    const nx = -(B.y - A.y) / len, ny = (B.x - A.x) / len;
    for (const u of [0.25, 0.5, 0.75]) for (const side of [35, -35]) {
      const x = A.x + (B.x - A.x) * u + nx * side, y = A.y + (B.y - A.y) * u + ny * side;
      if (x > 0 && y > 0 && x < ctx.W && y < ctx.H && !isWater(ctx.t, x, y) && BUILT.has(ctx.z.zone[cellIndex(ctx.t, x, y)])) return true;
    }
    return false;
  };
  const prunable = (k: number) => g.edges[k].cls === "local" && (halfOut.get(key(g.edges[k].a, g.edges[k].b)) ?? 0) >= 2 && !builtBeside(k);
  const live: number[][] = g.nodes.map(() => []);
  g.edges.forEach((e, k) => { live[e.a].push(k); live[e.b].push(k); });
  const drop = new Set<number>();
  const queue: number[] = [];
  live.forEach((l, v) => { if (l.length === 1) queue.push(v); });
  while (queue.length) {
    const v = queue.pop()!;
    if (live[v].length !== 1) continue;
    const k = live[v][0];
    if (!prunable(k)) continue;
    drop.add(k);
    const e = g.edges[k], u = e.a === v ? e.b : e.a;
    live[v] = [];
    live[u] = live[u].filter((x) => x !== k);
    if (live[u].length === 1) queue.push(u);
  }
  return drop.size ? filterEdges(g, (k) => !drop.has(k)) : g;
}

/** Extends local dead ends straight ahead by up to 70 m to meet a nearby street (never a highway). */
function joinDangles(ctx: StreetCtx): void {
  const { g } = ctx;
  const n0 = g.nodes.length;
  for (let v = 0; v < n0; v++) {
    if (g.degree(v) !== 1) continue;
    const ed = g.edges[g.adj[v][0]];
    if (ed.cls !== "local") continue;
    const P = g.nodes[v], Q = g.nodes[ed.a === v ? ed.b : ed.a];
    const len = M.hypot(P.x - Q.x, P.y - Q.y) || 1;
    const dir = { x: (P.x - Q.x) / len, y: (P.y - Q.y) / len };
    const far = { x: P.x + dir.x * 70, y: P.y + dir.y * 70 };
    let best: { t: number; q: Pt } | null = null;
    for (const e of g.edgesNear(Math.min(P.x, far.x), Math.min(P.y, far.y), Math.max(P.x, far.x), Math.max(P.y, far.y))) {
      const f = g.edges[e];
      if (f.a === v || f.b === v || isLimitedAccess(f.cls)) continue;
      const hit = segIntersect(P, far, g.nodes[f.a], g.nodes[f.b]);
      if (hit && hit.t > 1e-6 && (!best || hit.t < best.t)) best = { t: hit.t, q: { x: P.x + (far.x - P.x) * hit.t, y: P.y + (far.y - P.y) * hit.t } };
    }
    if (best && !isWater(ctx.t, best.q.x, best.q.y)) addLocal(ctx, P, best.q);
  }
}

/** Joins dead ends that stop side by side at the edge of town with a street across them, where they
 * are no more than LINK_M apart: a European town ends in a street, not in a comb of cul-de-sacs. */
const LINK_M = 150;
function linkEnds(ctx: StreetCtx): void {
  const { g } = ctx;
  const ends: number[] = [];
  g.nodes.forEach((_, v) => { if (g.degree(v) === 1 && g.edges[g.adj[v][0]].cls === "local") ends.push(v); });
  const dir = (v: number): Pt => {
    const e = g.edges[g.adj[v][0]], P = g.nodes[v], Q = g.nodes[e.a === v ? e.b : e.a], l = M.hypot(P.x - Q.x, P.y - Q.y) || 1;
    return { x: (P.x - Q.x) / l, y: (P.y - Q.y) / l };
  };
  for (const v of ends) {
    if (g.degree(v) !== 1) continue;
    const P = g.nodes[v], h = dir(v);
    const near: { u: number; d: number }[] = [];
    // Other dead ends first, then any corner of a street close by.
    for (const k of g.edgesNear(P.x - LINK_M, P.y - LINK_M, P.x + LINK_M, P.y + LINK_M)) for (const u of [g.edges[k].a, g.edges[k].b]) {
      const Q = g.nodes[u], d = M.hypot(Q.x - P.x, Q.y - P.y);
      if (u === v || d > LINK_M || d < MIN_GAP_M || near.some((o) => o.u === u) || g.edges[k].cls !== "local") continue;
      // Across or ahead, never back along the street.
      if (((Q.x - P.x) * h.x + (Q.y - P.y) * h.y) / d < -0.35) continue;
      near.push({ u, d: d + (g.degree(u) === 1 ? 0 : 60) });
    }
    near.sort((a, b) => a.d - b.d || a.u - b.u);
    for (const { u } of near.slice(0, 6)) {
      const Q = g.nodes[u], l = M.hypot(Q.x - P.x, Q.y - P.y), t = { x: (Q.x - P.x) / l, y: (Q.y - P.y) / l };
      const crosses = g.edgesNear(Math.min(P.x, Q.x), Math.min(P.y, Q.y), Math.max(P.x, Q.x), Math.max(P.y, Q.y)).some((k) => {
        const e = g.edges[k];
        return ![e.a, e.b].some((n) => n === u || n === v) && !!segIntersect(P, Q, g.nodes[e.a], g.nodes[e.b]);
      });
      if (crosses) continue;
      const open = [0.25, 0.5, 0.75].every((f) => {
        const p = { x: P.x + f * (Q.x - P.x), y: P.y + f * (Q.y - P.y) };
        return !nearParallelRoad(g, p, t, MIN_GAP_M * 0.7) && ctx.z.zone[cellIndex(ctx.t, p.x, p.y)] !== ZONE.park;
      });
      if (open && addLocal(ctx, P, Q)) break;
    }
  }
}

/** A dead end whose pavement comes within this of another street's pavement edge counts as a near
 * miss: the turning circle (12 m paved radius) would all but touch the other street. */
const NEAR_MISS_M = 12;
/** Closer than this, a dead end would snap onto itself rather than join: the other street is split there first. */
const SNAP_NEAR_M = 4;

/** Dead ends left beside another street after the clean-up: a street that stops a few metres short
 * of another reads as a drawing error, not a cul-de-sac. Each is joined to the street it nearly
 * meets when that street lies ahead, or else cut back an edge at a time until its turning circle
 * stands clear. */
function settleNearMisses(ctx: StreetCtx): RoadGraph {
  const g = ctx.g;
  const drop = new Set<number>();
  const near = (v: number, own: number) => {
    const P = g.nodes[v];
    const back = g.edges[own].a === v ? g.edges[own].b : g.edges[own].a;
    const r = 40;
    let best: { q: Pt; d: number; k: number } | null = null;
    // The bend a street ends in may be made of many short pieces: all of it is the street's own.
    const bend = new Set<number>();
    if (!ctx.params.euro) for (let at = back, came = own, left = 70; left > 0 && g.degree(at) === 2; ) {
      const k = g.adj[at][0] === came ? g.adj[at][1] : g.adj[at][0], to = g.edges[k].a === at ? g.edges[k].b : g.edges[k].a;
      left -= M.hypot(g.nodes[to].x - g.nodes[at].x, g.nodes[to].y - g.nodes[at].y);
      bend.add(to);
      at = to;
      came = k;
    }
    for (const k of g.edgesNear(P.x - r, P.y - r, P.x + r, P.y + r)) {
      if (k === own || drop.has(k)) continue;
      const f = g.edges[k];
      // (Streets from the same junction are its neighbours, not near misses.)
      if (f.a === v || f.b === v || f.a === back || f.b === back || bend.has(f.a) || bend.has(f.b) || f.cls === "ramp" || f.bridge) continue;
      const A = g.nodes[f.a], B = g.nodes[f.b];
      const u = Math.min(1, Math.max(0, projT(A, B, P)));
      const q = { x: A.x + u * (B.x - A.x), y: A.y + u * (B.y - A.y) };
      const d = M.hypot(q.x - P.x, q.y - P.y);
      const lim = specsOf(g)[f.cls].pavementM / 2 + specsOf(g)[g.edges[own].cls].pavementM / 2 + NEAR_MISS_M;
      if (d < lim && (!best || d < best.d)) best = { q, d, k };
    }
    return best;
  };
  let moved = false;
  const back = (k: number, v: number) => (g.edges[k].a === v ? g.edges[k].b : g.edges[k].a);
  const live = (v: number) => g.adj[v].filter((k) => !drop.has(k));
  const n0 = g.nodes.length;
  for (let v = 0; v < n0; v++) {
    let at = v;
    for (let step = 0; step < 4; step++) {
      const l = live(at);
      if (l.length !== 1) break;
      const own = l[0], e = g.edges[own];
      if (isLimitedAccess(e.cls)) break;
      const P = g.nodes[at];
      if (P.x < 60 || P.y < 60 || P.x > ctx.W - 60 || P.y > ctx.H - 60) break;
      // A district centre keeps its node (the crossroads the town grew from): it may be joined
      // on, but not moved or cut back.
      const pinned = ctx.centres.some((c) => M.hypot(c.x - P.x, c.y - P.y) < 20);
      const hit = near(at, own);
      if (!hit) break;
      const Q = g.nodes[e.a === at ? e.b : e.a];
      const len = M.hypot(P.x - Q.x, P.y - Q.y) || 1;
      const ahead = hit.d < 0.5 || ((hit.q.x - P.x) * (P.x - Q.x) + (hit.q.y - P.y) * (P.y - Q.y)) / (len * hit.d) > 0.5;
      const f = g.edges[hit.k];
      if (step === 0 && !isLimitedAccess(f.cls) && !isWater(ctx.t, hit.q.x, hit.q.y)) {
        const add = (p: Pt, q: Pt) => {
          const before = g.edges.length;
          const ids = e.cls === "local" ? addLocal(ctx, p, q) : g.addSegment(p, q, e.cls, e.bridge);
          return !!ids && ids.length > 1 && g.edges.length > before;
        };
        const ends = [g.nodes[f.a], g.nodes[f.b]].sort((m, n) => M.hypot(m.x - P.x, m.y - P.y) - M.hypot(n.x - P.x, n.y - P.y));
        const endOk = M.hypot(ends[0].x - P.x, ends[0].y - P.y) < hit.d + 20;
        // Join the street it nearly meets (or that street's nearest junction)...
        if (ahead && hit.d >= SNAP_NEAR_M && add(P, hit.q)) break;
        if (ahead && endOk && add(P, ends[0])) break;
        if (pinned) {
          // The centre's own spur: tie it straight to the nearest junction of that street.
          const m = [f.a, f.b].sort((x, y) => M.hypot(g.nodes[x].x - P.x, g.nodes[x].y - P.y) - M.hypot(g.nodes[y].x - P.x, g.nodes[y].y - P.y))[0];
          const Mn = g.nodes[m];
          const free = m !== at && m !== back(own, at) && !g.hasEdge(at, m) && !segmentWet(ctx.t, P, Mn) && !g.edgesNear(Math.min(P.x, Mn.x) - 1, Math.min(P.y, Mn.y) - 1, Math.max(P.x, Mn.x) + 1, Math.max(P.y, Mn.y) + 1).some((k) => {
            const x = g.edges[k];
            if (drop.has(k) || x.a === at || x.b === at || x.a === m || x.b === m) return false;
            return !!segIntersect(P, Mn, g.nodes[x.a], g.nodes[x.b]) || [x.a, x.b].some((n) => distToSeg(g.nodes[n], P, Mn) < 0.6);
          });
          if (free) g.addEdge(at, m, e.cls, false);
          break;
        }
        // ...or bend the last edge over to end on it instead.
        const qa = e.a === at ? e.b : e.a;
        const endAt = [f.a, f.b].find((m) => M.hypot(g.nodes[m].x - hit.q.x, g.nodes[m].y - hit.q.y) < SNAP_NEAR_M);
        const T = endAt === undefined ? hit.q : g.nodes[endAt];
        // An arterial that already crosses the tracks on this edge may keep doing so.
        const railOk = !ctx.blocked(Q, T) || (e.cls === "arterial" && ctx.blocked(Q, P));
        const near2 = g.edgesNear(Math.min(Q.x, T.x) - 1, Math.min(Q.y, T.y) - 1, Math.max(Q.x, T.x) + 1, Math.max(Q.y, T.y) + 1).filter((k) => k !== own && !drop.has(k));
        const clear = endAt !== qa && (endAt === undefined || !g.hasEdge(qa, endAt)) && !segmentWet(ctx.t, Q, T) && railOk
          && !near2.some((k) => {
            const x = g.edges[k];
            if (k === hit.k || x.a === qa || x.b === qa || x.a === endAt || x.b === endAt) return false;
            return !!segIntersect(Q, T, g.nodes[x.a], g.nodes[x.b]);
          })
          // nor pass over another junction on the way
          && !near2.some((k) => [g.edges[k].a, g.edges[k].b].some((m) => m !== qa && m !== endAt && distToSeg(g.nodes[m], Q, T) < 0.6));
        if (clear) {
          g.reattach(own, at, endAt ?? g.splitEdge(hit.k, hit.q));
          moved = true;
          break;
        }
      }
      // Cannot join: cut the end back.
      if (pinned || (e.cls !== "local" && e.cls !== "lane")) break;
      drop.add(own);
      at = e.a === at ? e.b : e.a;
    }
  }
  // Filtering also drops the ends left behind by moved edges.
  return drop.size || moved ? filterEdges(g, (k) => !drop.has(k)) : g;
}

/** Drops short local dead ends (lattice fragments and agent stubs), measured along the chain of
 * local edges from the dead end back to the first junction. Streets that run off the map are
 * kept, since they continue beyond it. */
function pruneStubs(g: RoadGraph, W: number, H: number): RoadGraph {
  const adj: number[][] = g.nodes.map(() => []);
  g.edges.forEach((e, k) => { adj[e.a].push(k); adj[e.b].push(k); });
  const drop = new Set<number>();
  const edgeMargin = 30;
  g.nodes.forEach((n, start) => {
    if (adj[start].length !== 1) return;
    if (n.x < edgeMargin || n.y < edgeMargin || n.x > W - edgeMargin || n.y > H - edgeMargin) return;
    const chain: number[] = [];
    let at = start, len = 0, prev = -1;
    while (adj[at].length <= 2) {
      const k = adj[at].find((e) => e !== prev);
      if (k === undefined || g.edges[k].cls !== "local") return;
      const e = g.edges[k], next = e.a === at ? e.b : e.a;
      len += M.hypot(g.nodes[next].x - g.nodes[at].x, g.nodes[next].y - g.nodes[at].y);
      chain.push(k);
      if (len >= MIN_STUB_M) return;
      prev = k;
      at = next;
      if (at === start) return;
    }
    for (const k of chain) drop.add(k);
  });
  return drop.size ? filterEdges(g, (k) => !drop.has(k)) : g;
}
