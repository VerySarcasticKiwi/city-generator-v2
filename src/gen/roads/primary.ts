/** Primary road network: highways and arterials.
 *
 * Highways cross the whole map, routed over terrain with a grade limit and passing about a
 * kilometre from downtown (the usual North American bypass). Arterials follow the US section-line
 * pattern: a lattice of roughly one-mile lines, with half-mile lines added in the dense core,
 * loosened into organic curves as grid regularity drops. Below about 35% regularity the city uses
 * radial roads and rings instead. Every road obeys local constraints: it stops at steep ground,
 * deflects sideways to find passable slopes, and only bridges water where it is worth it. */

import type { CityParams } from "../../params";
import type { DensityField } from "../density";
import type { Terrain } from "../terrain";
import type { Bounds } from "../types";
import type { Rng } from "../rng";
import { Noise2D } from "../noise";
import { ROAD_SPECS, type RoadClass } from "./classes";
import { cellIndex, densityAt, heightAt, isWater, segmentWet } from "./field";
import { WATER } from "../terrain";
import { RoadGraph, SNAP_M, components, filterEdges, keepComponentNear, segIntersect, type Pt } from "./graph";
import { resample, route, smooth } from "./route";
import { assignElevations } from "./elevation";
import { isLimitedAccess } from "./interchanges";
import { insideOldTown, type OldTown } from "../oldtown";
import { distToSegment } from "../geom";
import { M } from "../dmath";

/** Step between road nodes when growing, metres. */
export const STEP_M = 100;
/** Half-mile spacing; one-mile lines are every other one. */
export const LATTICE_M = 805;
/** People/km² at which arterials are worth building. */
export const URBAN_DENSITY = 250;
/** People/km² for half-mile arterials in the core. */
export const CORE_DENSITY = 1500;
/** Longest water crossing an arterial will bridge, metres. */
export const MAX_BRIDGE_M = 600;

export interface Ctx {
  t: Terrain;
  d: DensityField;
  W: number;
  H: number;
  g: RoadGraph;
  rng: Rng;
  ot: OldTown | null;
  /** Where two highways cross: kept clear of arterials for the cloverleaf built there later. */
  hubs: Pt[];
  /** Ground highways are not laid on, instead of the old town (European cities: the whole city). */
  keepOff?: (x: number, y: number) => boolean;
}

export function buildPrimaryRoads(t: Terrain, d: DensityField, bounds: Bounds, params: CityParams, rng: Rng, ot: OldTown | null = null): RoadGraph {
  const ctx: Ctx = { t, d, W: bounds.widthM, H: bounds.heightM, g: new RoadGraph(), rng, ot, hubs: [] };
  addHighways(ctx, params);
  ctx.hubs = highwayCrossings(ctx.g);
  if (params.gridRegularity >= 0.35) addLattice(ctx, params);
  else addRadial(ctx, params);
  if (ot) ringOldTown(ctx, ot);
  ctx.g = dropAlongHighways(ctx.g);
  let g = dropAlongHighways(connectCentres(ctx));
  // (Districts are tied together before the pieces that nothing joins to the centre are dropped.)
  g = keepMainComponent(tieDistricts({ ...ctx, g: dropLongBridges(g, d.centres, longBridge(params.population)) }), ctx);
  // Roads run on to each centre, which may be a dead end by design (centres in an old town are
  // reached by its lanes instead).
  const keep = d.centres.filter((c) => !ot || !insideOldTown(ot, c.x, c.y));
  g = tidyArterialEnds(g, t, ctx.W, ctx.H, undefined, keep);
  assignElevations(g, t);
  return g;
}

/* ---------------- Highways ---------------- */

function addHighways(ctx: Ctx, params: CityParams): void {
  const { W, H, rng, d } = ctx;
  const main = d.centres[0];
  const count = params.population >= 60_000 ? 2 : 1;
  const base = rng.range(0, Math.PI);
  for (let h = 0; h < count; h++) {
    const ang = base + h * (Math.PI / 2) + rng.range(-0.35, 0.35);
    const dir = { x: M.cos(ang), y: M.sin(ang) };
    const [p, q] = lineThroughBox(main, dir, W, H);
    const jitter = (e: Pt) => clampToEdge(slideAlongEdge(e, rng.range(-400, 400), W), W, H);
    // A highway leaves the map over land: where its line runs out to sea, it bends along the coast
    // to the nearest stretch of map edge on dry land instead of heading off across the water.
    const f0 = jitter(p), t0 = jitter(q);
    const from = landEnd(ctx.t, f0, t0, W, H);
    const to = landEnd(ctx.t, t0, from, W, H);
    // Bypass: pass 0.5 to 1.2 km to one side of downtown, on land.
    const side = rng.next() < 0.5 ? 1 : -1;
    let via: Pt = main;
    // An old town is bypassed farther out, clear of its walls.
    const r0 = ctx.ot ? ctx.ot.radiusM + 450 : 500;
    const off0 = rng.range(r0, r0 + 700);
    // On a small map or a narrow shore: the other side of town, then closer in, but never through
    // the centre itself, and with room on the map for the exits.
    search: for (const [least, inset] of [[r0 - 150, EXIT_ROOM_M], [200, EXIT_ROOM_M], [200, 0]]) for (const sd of [side, -side]) for (let off = off0; off > least; off -= 150) {
      const c = { x: main.x - dir.y * off * sd, y: main.y + dir.x * off * sd };
      if (Math.min(c.x, c.y, W - c.x, H - c.y) > inset && !isWater(ctx.t, c.x, c.y)) { via = c; break search; }
    }
    let line = alignHighway(ctx, from, to, via);
    // Easing the curves on a small map can pull the road back over the centre, and a lake or an
    // extra centre can lie right on the line: then its ends move along the map edge too, and the
    // best line of those tried is kept.
    let cost = highwayCost(ctx, line);
    around: for (const sh of [0, 400, 700]) for (const sd of [side, -side]) for (const off of [450, 750]) {
      if (cost <= 0) break around;
      const out = (p: Pt) => (p.y * dir.x - p.x * dir.y) * sd; // how far p lies to that side
      const move = (p: Pt) => [sh, -sh].map((m) => clampToEdge(slideAlongEdge(p, m, W), W, H)).reduce((a, b) => (out(b) > out(a) ? b : a));
      const c = { x: main.x - dir.y * off * sd, y: main.y + dir.x * off * sd };
      if (c.x <= 0 || c.y <= 0 || c.x >= W || c.y >= H || isWater(ctx.t, c.x, c.y)) continue;
      const f1 = landEnd(ctx.t, move(from), move(to), W, H);
      const alt = alignHighway(ctx, f1, landEnd(ctx.t, move(to), f1, W, H), c);
      const altCost = highwayCost(ctx, alt);
      if (altCost < cost) { cost = altCost; line = alt; }
    }
    // Two highways must cross steeply enough for a cloverleaf (its quadrants need 40° to 140°):
    // a shallow crossing reads as one highway merging into the other with no interchange.
    if (h > 0 && crossingAngle(ctx.g, line) < MIN_CROSSING_DEG) {
      let best = { line, a: crossingAngle(ctx.g, line) };
      for (const sd of [side, -side]) for (let off = r0; off <= r0 + 900 && best.a < MIN_CROSSING_DEG; off += 150) {
        const c = { x: main.x - dir.y * off * sd, y: main.y + dir.x * off * sd };
        if (c.x <= 0 || c.y <= 0 || c.x >= W || c.y >= H || isWater(ctx.t, c.x, c.y)) continue;
        const alt = alignHighway(ctx, from, to, c);
        const aa = crossingAngle(ctx.g, alt);
        if (aa > best.a) best = { line: alt, a: aa };
      }
      line = best.line;
    }
    addPolyline(ctx, line, "highway");
  }
}

/** A highway passes the middle of town at this distance or more, m. */
const HIGHWAY_CENTRE_CLEAR_M = 250;
/** The same for an extra centre. */
const HIGHWAY_SUB_CLEAR_M = 180;
/** Water a highway bridges without looking for a way round: a river, or an arm of a lake, m. */
const HIGHWAY_BRIDGE_M = 260;

/** How badly a highway line sits, in metres: too near a centre, or over more water than it need. */
function highwayCost(ctx: Ctx, line: Pt[]): number {
  let cost = 0, wet = 0;
  ctx.d.centres.forEach((c, i) => {
    let near = Infinity;
    for (let k = 0; k + 1 < line.length; k++) near = Math.min(near, distToSegment([c.x, c.y], [line[k].x, line[k].y], [line[k + 1].x, line[k + 1].y]));
    cost += Math.max(0, (i ? HIGHWAY_SUB_CLEAR_M : HIGHWAY_CENTRE_CLEAR_M) - near);
  });
  for (let k = 0; k + 1 < line.length; k++) if (isWater(ctx.t, line[k].x, line[k].y)) wet += M.hypot(line[k + 1].x - line[k].x, line[k + 1].y - line[k].y);
  return cost + 0.5 * Math.max(0, wet - HIGHWAY_BRIDGE_M);
}

/** Where it passes the town it stays this far inside the map if it can, so an interchange fits. */
const EXIT_ROOM_M = 450;

/** Arterials keep this far from a highway-to-highway crossing, so the cloverleaf's loops and
 * outer ramps have room (they reach about 400 m along each highway). */
export const HUB_CLEAR_M = 420;

/** Nodes where two highways cross (four highway edges meet). */
export function highwayCrossings(g: Pick<RoadGraph, "nodes" | "edges" | "adj">): Pt[] {
  return g.nodes.filter((_, n) => g.adj[n].filter((e) => g.edges[e].cls === "highway").length === 4).map((n) => ({ x: n.x, y: n.y }));
}

/** Shallowest angle at which a planned highway crosses the highways already laid, degrees (90 if
 * it crosses none). */
function crossingAngle(g: RoadGraph, line: Pt[]): number {
  let worst = 90;
  for (let k = 0; k + 1 < line.length; k++) {
    const a = line[k], b = line[k + 1];
    for (const e of g.edgesNear(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y))) {
      const ed = g.edges[e];
      if (ed.cls !== "highway") continue;
      const A = g.nodes[ed.a], B = g.nodes[ed.b];
      if (!segIntersect(a, b, A, B)) continue;
      const u = M.atan2(b.y - a.y, b.x - a.x), v = M.atan2(B.y - A.y, B.x - A.x);
      let d = Math.abs(u - v) % Math.PI;
      if (d > Math.PI / 2) d = Math.PI - d;
      worst = Math.min(worst, (d * 180) / Math.PI);
    }
  }
  return worst;
}

/** Steepest crossing two highways may meet at below which a second alignment is sought, degrees. */
const MIN_CROSSING_DEG = 55;

/** Routes a highway from `from` to `to` by way of `via`, then smooths and eases it into a freeway
 * alignment, resampled to the step it is laid at. */
export function alignHighway(ctx: Ctx, from: Pt, to: Pt, via: Pt): Pt[] {
  const { W, H, d } = ctx;
    const ot = ctx.ot;
    const keepOff = ctx.keepOff ?? (ot ? (x: number, y: number) => insideOldTown(ot, x, y) : undefined);
    const opts = {
      cellM: 40, maxGrade: ROAD_SPECS.highway.maxGrade * 0.8, waterCost: 8, densityAvoid: 1.5,
      avoid: keepOff, avoidCost: 40,
    };
    const path = [...route(ctx.t, d, from, via, W, H, opts), ...route(ctx.t, d, via, to, W, H, opts).slice(1)];
    // Highways are designed with long, gentle curves (design speed 100 km/h needs radii of ~400 m+),
    // so relax the raster route into a smooth alignment before laying it out.
    const coarse = resample(path, 200);
    const wet = coarse.map((q) => isWater(ctx.t, q.x, q.y));
    const hg = ROAD_SPECS.highway.maxGrade;
    const grade = (a: Pt, b: Pt) => Math.abs(heightAt(ctx.t, a.x, a.y) - heightAt(ctx.t, b.x, b.y)) / Math.max(1, M.hypot(a.x - b.x, a.y - b.y));
    // Accept a smoothing move only if it stays off water and does not steepen the ground under the road.
    const smoothPath = relaxCurve(coarse, 40, (q, k, cur) =>
      (wet[k] || !isWater(ctx.t, q.x, q.y)) &&
      grade(q, cur[k - 1]) <= Math.max(hg, grade(cur[k], cur[k - 1])) &&
      grade(q, cur[k + 1]) <= Math.max(hg, grade(cur[k], cur[k + 1])));
    // Smoothing stops where a move would leave the bank or steepen the climb, which can leave a
    // tight bend where the route crosses a river or drops off a bluff. Real highways ease those with
    // a skewed bridge or a cutting, so ease any bend tighter than the design radius regardless.
    // Easing may steepen the ground under the road up to half again its limit, and may cross
    // rough ground no worse than it already does: how far the ground strays from a straight grade
    // along each leg approximates the cutting or embankment the elevation pass will need.
    const us = !ctx.g.euro, easeGrade = (us ? 2.2 : 1.5) * hg;
    const relief = (a: Pt, b: Pt) => {
      const ha = heightAt(ctx.t, a.x, a.y), hb = heightAt(ctx.t, b.x, b.y);
      const n = Math.max(2, Math.ceil(M.hypot(b.x - a.x, b.y - a.y) / 25));
      let worst = 0;
      for (let i = 1; i < n; i++) {
        const u = i / n;
        worst = Math.max(worst, Math.abs(heightAt(ctx.t, a.x + u * (b.x - a.x), a.y + u * (b.y - a.y)) - (ha + u * (hb - ha))));
      }
      return worst;
    };
    const legs = (q: Pt, k: number, cur: Pt[]) => Math.max(relief(cur[k - 1], q), relief(q, cur[k + 1]));
    const okEase = (q: Pt, k: number, cur: Pt[]) =>
      q.x > 0 && q.y > 0 && q.x < W && q.y < H && !keepOff?.(q.x, q.y) &&
      grade(q, cur[k - 1]) <= Math.max(easeGrade, grade(cur[k], cur[k - 1])) &&
      grade(q, cur[k + 1]) <= Math.max(easeGrade, grade(cur[k], cur[k + 1])) &&
      legs(q, k, cur) <= Math.max(us ? US_EASE_RELIEF_M : HIGHWAY_EASE_RELIEF_M, legs(cur[k], k, cur));
    // Respacing eases bends fully but is not checked move by move, so keep its result only if the
    // road can still follow the ground within freeway cut and fill depths.
    const need = (p: Pt[]) => cutNeeded(p, (x, y) => (isWater(ctx.t, x, y) ? null : heightAt(ctx.t, x, y)), hg);
    const full = easeBends(smoothPath, HIGHWAY_MIN_RADIUS_M, okEase, true);
    const eased = need(full) <= Math.max(ctx.g.euro ? HIGHWAY_EASE_CUT_M : US_EASE_CUT_M, need(smoothPath) + 3) ? full : easeBends(smoothPath, HIGHWAY_MIN_RADIUS_M, okEase, false);
    return resample(chaikin(eased, 2), STEP_M);
}

/* ---------------- Arterial lattice ---------------- */

function addLattice(ctx: Ctx, params: CityParams): void {
  const { W, H, rng, d } = ctx;
  const main = d.centres[0];
  const r = params.gridRegularity;
  const theta = rng.range(-1, 1) * ((4 + 20 * (1 - r)) * Math.PI) / 180;
  const wobble = new Noise2D(rng);
  const diag = M.hypot(W, H);
  const kMax = Math.ceil(diag / LATTICE_M);
  for (let fam = 0; fam < 2; fam++) {
    const a = theta + fam * (Math.PI / 2);
    const dir = { x: M.cos(a), y: M.sin(a) };
    const nrm = { x: -dir.y, y: dir.x };
    for (let k = -kMax; k <= kMax; k++) {
      const core = k % 2 !== 0;
      const through = k === 0;
      const origin = { x: main.x + nrm.x * k * LATTICE_M, y: main.y + nrm.y * k * LATTICE_M };
      const pts: Pt[] = [];
      for (let s = -diag; s <= diag; s += STEP_M) {
        const w = (1 - r) * 220 * wobble.noise(s / 1600, k * 7.31 + fam * 31.7);
        pts.push({ x: origin.x + dir.x * s + nrm.x * w, y: origin.y + dir.y * s + nrm.y * w });
      }
      growAlong(ctx, pts, {
        threshold: through ? 0 : core ? CORE_DENSITY : URBAN_DENSITY,
        bridges: through || (!core && Math.abs(k) <= 4),
        lateral: nrm,
      });
    }
  }
}

/* ---------------- Radial and ring arterials ---------------- */

function addRadial(ctx: Ctx, params: CityParams): void {
  const { rng, d } = ctx;
  const main = d.centres[0];
  const n = 5 + Math.round(((0.35 - params.gridRegularity) / 0.35) * 3);
  const start = rng.range(0, Math.PI * 2);
  const diag = M.hypot(ctx.W, ctx.H);
  const radials: Pt[][] = [];
  for (let i = 0; i < n; i++) {
    const heading = start + (i * 2 * Math.PI) / n + rng.range(-0.2, 0.2);
    const pts = walkAgent(ctx, main, heading, Math.ceil(diag / STEP_M));
    growAlong(ctx, pts, { threshold: i < 2 ? 0 : URBAN_DENSITY, bridges: i < 3, lateral: null });
    radials.push(pts);
  }
  addRadialConnectors(ctx, radials);
}

/** Older, organic towns have no ring roads: neighbouring radials are tied together by cross
 * streets that meet them at different distances (staggered T-junctions) and wind with the ground.
 * Each pair of adjacent radials gets up to two connectors, at independently chosen distances,
 * routed over the terrain, kept only where people live. */
function addRadialConnectors(ctx: Ctx, radials: Pt[][]): void {
  const { rng, g, t, d } = ctx;
  const onRoad = (p: Pt) => g.nearestNode(p, SNAP_M_ON_ROAD) >= 0;
  const pointAt = (pts: Pt[], dist: number) => pts[Math.min(pts.length - 1, Math.round(dist / STEP_M))];
  for (let i = 0; i < radials.length; i++) {
    const A = radials[i], B = radials[(i + 1) % radials.length];
    for (const base of [rng.range(800, 1400), rng.range(1900, 2900)]) {
      // Different distance on each side, so connectors are not arcs of a circle.
      const p = pointAt(A, base * rng.range(0.85, 1.15));
      const q = pointAt(B, base * rng.range(0.85, 1.15));
      if (!p || !q || !onRoad(p) || !onRoad(q)) continue;
      const straight = M.hypot(q.x - p.x, q.y - p.y);
      if (straight < 300 || straight > 3000) continue;
      const path = route(t, d, p, q, ctx.W, ctx.H, { cellM: 30, maxGrade: ROAD_SPECS.arterial.maxGrade * 0.8, waterCost: 50, densityAvoid: 0 });
      const coarse = resample(path, STEP_M);
      const pts = relaxCurve(coarse, 12, (q) => !isWater(t, q.x, q.y));
      const length = pts.length * STEP_M;
      if (length > straight * 1.8) continue; // too much of a detour to be a real cross street
      const mid = pts[pts.length >> 1];
      if (densityAt(t, d, mid.x, mid.y) < URBAN_DENSITY * 1.5) continue;
      growAlong(ctx, pts, { threshold: URBAN_DENSITY, bridges: false, lateral: null });
    }
  }
}

/** A radial point counts as built if a road node sits within this distance. */
const SNAP_M_ON_ROAD = 15;

/** Steers a road outward, choosing at each step the heading with the gentlest grade that stays
 * close to the intended direction. */
export function walkAgent(ctx: Ctx, from: Pt, heading: number, steps: number): Pt[] {
  const pts = [from];
  let h = heading, p = from;
  const drift = new Noise2D(ctx.rng);
  const max = ROAD_SPECS.arterial.maxGrade;
  for (let s = 0; s < steps; s++) {
    let best: { score: number; h: number; q: Pt } | null = null;
    for (const dh of [-0.42, -0.21, 0, 0.21, 0.42]) {
      const nh = h + dh;
      const q = { x: p.x + M.cos(nh) * STEP_M, y: p.y + M.sin(nh) * STEP_M };
      const wet = isWater(ctx.t, q.x, q.y);
      const grade = wet ? 0 : Math.abs(heightAt(ctx.t, q.x, q.y) - heightAt(ctx.t, p.x, p.y)) / STEP_M;
      let dev = Math.abs(nh - heading) % (2 * Math.PI);
      if (dev > Math.PI) dev = 2 * Math.PI - dev;
      // The goal heading wanders slowly (old roads followed property lines and ridges).
      const want = 0.35 * drift.noise(s / 25, 0.5);
      let off = nh - (heading + want);
      off = M.atan2(M.sin(off), M.cos(off));
      const score = grade / max + 0.25 * Math.abs(dh) / 0.42 + 0.4 * Math.abs(off) / (Math.PI / 4) + 0.6 * Math.max(0, dev - 0.5) + (wet ? 0.5 : 0);
      if (!best || score < best.score) best = { score, h: nh, q };
    }
    h = best!.h;
    p = best!.q;
    pts.push(p);
    if (p.x < 0 || p.y < 0 || p.x > ctx.W || p.y > ctx.H) break;
  }
  return pts;
}

/* ---------------- Local constraints ---------------- */

interface GrowOptions {
  /** Minimum density along the road; 0 lets it run to the map edge. */
  threshold: number;
  /** Whether this road may bridge water. */
  bridges: boolean;
  /** Direction to try sideways deflections in, or null. */
  lateral: Pt | null;
}

/** Walks a candidate polyline and keeps the stretches that pass local constraints:
 * inside the map, dense enough, passable grade (deflecting sideways if needed) and either on land
 * or a worthwhile bridge. Each kept run of 400 m or more becomes road. */
export function growAlong(ctx: Ctx, cand: Pt[], o: GrowOptions): void {
  const { t, d, W, H } = ctx;
  // Terrain between consecutive nodes must already be within the arterial grade, so the road can
  // follow the ground without deep cuts.
  const max = ROAD_SPECS.arterial.maxGrade;
  const inside = (p: Pt) => p.x >= 0 && p.y >= 0 && p.x <= W && p.y <= H && !ctx.hubs.some((c) => M.hypot(c.x - p.x, c.y - p.y) < HUB_CLEAR_M);
  const urban = (p: Pt) => o.threshold === 0 || densityAt(t, d, p.x, p.y) >= o.threshold;
  let run: { p: Pt; bridge: boolean }[] = [];
  let shift = 0;
  const flush = () => {
    if (run.length >= 5) addRun(ctx, run);
    run = [];
  };
  for (let k = 0; k < cand.length; k++) {
    const base = cand[k];
    const at = (s: number): Pt => (o.lateral ? { x: base.x + o.lateral.x * s, y: base.y + o.lateral.y * s } : base);
    let p = at(shift);
    if (!inside(p)) { flush(); continue; }
    if (isWater(t, p.x, p.y)) {
      // Look ahead for the far bank.
      if (!o.bridges || run.length === 0) { flush(); continue; }
      let land = -1;
      for (let a = k + 1; a < cand.length && (a - k) * STEP_M <= MAX_BRIDGE_M; a++) {
        const qa = o.lateral ? { x: cand[a].x + o.lateral.x * shift, y: cand[a].y + o.lateral.y * shift } : cand[a];
        if (!inside(qa)) break;
        if (!isWater(t, qa.x, qa.y)) { land = a; break; }
      }
      if (land < 0) { flush(); continue; }
      for (let a = k; a <= land; a++) {
        const q = o.lateral ? { x: cand[a].x + o.lateral.x * shift, y: cand[a].y + o.lateral.y * shift } : cand[a];
        run.push({ p: q, bridge: true });
      }
      k = land;
      continue;
    }
    if (!urban(p)) { flush(); shift *= 0.5; continue; }
    // A step between two land points can still cross a narrow river or inlet.
    let stepBridge = false;
    if (run.length > 0 && segmentWet(t, run[run.length - 1].p, p)) {
      if (!o.bridges) { flush(); run.push({ p, bridge: false }); continue; }
      stepBridge = true;
    }
    if (run.length > 0 && !stepBridge) {
      const prev = run[run.length - 1].p;
      const grade = (q: Pt) => Math.abs(heightAt(t, q.x, q.y) - heightAt(t, prev.x, prev.y)) / Math.max(1, M.hypot(q.x - prev.x, q.y - prev.y));
      if (grade(p) > max) {
        let found = false;
        if (o.lateral) {
          for (const ds of [40, -40, 80, -80, 120, -120, 160, -160]) {
            const q = at(shift + ds);
            if (inside(q) && !isWater(t, q.x, q.y) && urban(q) && grade(q) <= max) { p = q; shift += ds; found = true; break; }
          }
        }
        if (!found) { flush(); continue; }
      }
    }
    run.push({ p, bridge: stepBridge });
    shift *= 0.9; // drift back onto the planned line
  }
  flush();
}

function addRun(ctx: Ctx, run: { p: Pt; bridge: boolean }[]): void {
  for (let k = 0; k < run.length - 1; k++) {
    const bridge = run[k].bridge || run[k + 1].bridge || segmentWet(ctx.t, run[k].p, run[k + 1].p);
    ctx.g.addSegment(run[k].p, run[k + 1].p, "arterial", bridge);
  }
}

export function addPolyline(ctx: Ctx, pts: Pt[], cls: RoadClass): void {
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    ctx.g.addSegment(a, b, cls, segmentWet(ctx.t, a, b));
  }
}

/* ---------------- Old town ---------------- */

/** Arterials stop at the old town: they are cut at its walls, a ring road is laid on the line of
 * the walls, and cut ends nearby are joined to the ring (the old gates). */
export function ringOldTown(ctx: Ctx, ot: OldTown): void {
  const g0 = ctx.g;
  const inside = (n: number) => insideOldTown(ot, g0.nodes[n].x, g0.nodes[n].y);
  ctx.g = filterEdges(g0, (k) => g0.edges[k].cls === "highway" || (!inside(g0.edges[k].a) && !inside(g0.edges[k].b)));
  const ring = ot.outline.map(([x, y]) => ({ x, y }));
  addPolyline(ctx, [...ring, ring[0]], "arterial");
  const g = ctx.g;
  const nearest = (p: Pt): Pt => {
    let best = ring[0], bd = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const A = ring[i], B = ring[(i + 1) % ring.length];
      const dx = B.x - A.x, dy = B.y - A.y;
      const u = Math.max(0, Math.min(1, ((p.x - A.x) * dx + (p.y - A.y) * dy) / (dx * dx + dy * dy || 1)));
      const q = { x: A.x + u * dx, y: A.y + u * dy };
      const dd = M.hypot(q.x - p.x, q.y - p.y);
      if (dd < bd) { bd = dd; best = q; }
    }
    return best;
  };
  const ends = g.nodes.map((_, n) => n).filter((n) => g.adj[n].length === 1 && g.edges[g.adj[n][0]].cls === "arterial");
  for (const n of ends) {
    const p = { x: g.nodes[n].x, y: g.nodes[n].y };
    const q = nearest(p);
    const len = M.hypot(q.x - p.x, q.y - p.y);
    if (len > 250 || segmentWet(ctx.t, p, q)) continue;
    // Only carry the road on roughly the way it was heading (no hairpin back along the ring).
    const e = g.edges[g.adj[n][0]], o = g.nodes[e.a === n ? e.b : e.a];
    const hx = p.x - o.x, hy = p.y - o.y, hl = M.hypot(hx, hy) || 1;
    if (len > 1 && ((q.x - p.x) * hx + (q.y - p.y) * hy) / (len * hl) < 0.4) continue;
    g.addSegment(p, q, "arterial");
  }
}

/* ---------------- Connectivity ---------------- */

/** Makes sure every centre has a road node on it, joined to the network by a routed arterial. */
export function connectCentres(ctx: Ctx): RoadGraph {
  const { g, d, t } = ctx;
  for (const c of d.centres) {
    if (ctx.ot && insideOldTown(ctx.ot, c.x, c.y)) continue;
    const { comp, sizes } = components(g);
    const mainComp = sizes.indexOf(Math.max(...sizes));
    let best = -1, bd = Infinity;
    g.nodes.forEach((n, id) => {
      if (comp[id] !== mainComp) return;
      const dd = M.hypot(n.x - c.x, n.y - c.y);
      if (dd < bd) { bd = dd; best = id; }
    });
    if (best < 0 || bd < 1) continue;
    const target = g.nodes[best];
    const path = bd <= 300
      ? [c, { x: target.x, y: target.y }]
      : route(t, d, c, target, ctx.W, ctx.H, { cellM: 30, maxGrade: ROAD_SPECS.arterial.maxGrade * 0.8, waterCost: 10, densityAvoid: 0 });
    const pts = bd <= 300 ? path : resample(smooth(path, 2), STEP_M);
    pts[pts.length - 1] = { x: target.x, y: target.y };
    addPolyline(ctx, pts, "arterial");
  }
  return g;
}

/** A district that only the highway joins to the rest of an American town gets a main road over to it,
 * where the two come nearest. `blocked` tells what the road may not cross and `avoid` the ground it keeps
 * off (an airfield or a port). */
export function tieDistricts(
  ctx: Pick<Ctx, "g" | "t" | "d" | "W" | "H">, blocked: (a: Pt, b: Pt) => boolean = () => false, avoid?: (x: number, y: number) => boolean,
): RoadGraph {
  const { g, t, d } = ctx;
  const way = (a: Pt, b: Pt, gap: number): Pt[] => {
    if (gap <= 300 && !blocked(a, b)) return resample([a, b], STEP_M);
    const pts = resample(smooth(route(t, d, a, b, ctx.W, ctx.H, { cellM: 30, maxGrade: ROAD_SPECS.arterial.maxGrade, waterCost: 6, densityAvoid: 0, avoid, avoidCost: 200 }), 2), STEP_M).map((p) => ({ x: p.x, y: p.y }));
    pts[0] = { x: a.x, y: a.y };
    pts[pts.length - 1] = { x: b.x, y: b.y };
    return pts;
  };
  for (let round = 0; round < 16; round++) {
    // (Its own copy, with its own node numbers.)
    const streets = filterEdges(g, (k) => !isLimitedAccess(g.edges[k].cls)), { comp, sizes } = components(streets), main = sizes.indexOf(Math.max(...sizes));
    const centres = new Set(d.centres.map((c) => streets.nodes.findIndex((n) => M.hypot(n.x - c.x, n.y - c.y) < 15)).filter((n) => n >= 0).map((n) => comp[n]));
    const others = sizes.map((n, k) => ({ n, k })).filter((q) => q.k !== main && (q.n >= TIE_MIN_NODES || centres.has(q.k))).sort((a, b) => Number(centres.has(b.k)) - Number(centres.has(a.k)) || b.n - a.n || a.k - b.k);
    // A centre first, then the largest district that a road can be built to.
    let found: Pt[] | undefined;
    for (const other of others) {
      const pairs: { a: Pt; b: Pt; d: number }[] = [];
      streets.nodes.forEach((p, i) => {
        if (comp[i] !== other.k) return;
        let best = -1, bd = Infinity;
        streets.nodes.forEach((q, j) => { if (comp[j] !== main) return; const l = M.hypot(p.x - q.x, p.y - q.y); if (l < bd) { bd = l; best = j; } });
        if (best >= 0) pairs.push({ a: p, b: streets.nodes[best], d: bd });
      });
      pairs.sort((p, q) => p.d - q.d || p.a.x - q.a.x);
      // The nearest places that a road can join, a good way apart from each other.
      const tries: typeof pairs = [];
      for (const p of pairs) if (tries.length < 4 && tries.every((q) => M.hypot(p.a.x - q.a.x, p.a.y - q.a.y) > 400)) tries.push(p);
      const limit = centres.has(other.k) ? TIE_CENTRE_CUT_M : TIE_CUT_M;
      found = tries.map((p) => way(p.a, p.b, p.d)).find((pts) => pts.every((p, k) => !k || !blocked(pts[k - 1], p)) && deepestCut(t, pts) <= limit);
      if (found) break;
    }
    if (!found) break;
    addPolyline({ ...ctx, g } as Ctx, found, "arterial");
  }
  return g;
}
/** About how deep a road along `pts` has to cut into the ground to keep to an arterial's grade, m. */
function deepestCut(t: Terrain, pts: Pt[]): number {
  const h = pts.map((p) => heightAt(t, p.x, p.y)), z = [...h], G = ROAD_SPECS.arterial.maxGrade;
  const step = (k: number, m: number) => { z[k] = Math.min(z[k], z[m] + G * M.hypot(pts[k].x - pts[m].x, pts[k].y - pts[m].y)); };
  for (let k = 1; k < z.length; k++) step(k, k - 1);
  for (let k = z.length - 2; k >= 0; k--) step(k, k + 1);
  return Math.max(...h.map((q, k) => q - z[k]));
}
/** A link that would need a deeper cut than this is not built (the second for one to a centre), m. */
const TIE_CUT_M = 6, TIE_CENTRE_CUT_M = 12;
/** Smaller scraps of road, unless they lead to a centre, are left alone. */
const TIE_MIN_NODES = 6;

/** A road nearer than this to a highway's centreline while running its way would lie in the
 * highway's lanes or on its verge, m. */
const alongHighwayM = (cls: RoadClass) => (ROAD_SPECS.highway.pavementM + ROAD_SPECS[cls].pavementM) / 2 + 4;
/** Within about 25° counts as running its way: too shallow to cross on a bridge. */
const ALONG_COS = 0.905;

/** True if a road of class `cls` from p to q runs along a highway instead of crossing it. */
function runsAlongHighway(g: RoadGraph, p: Pt, q: Pt, cls: RoadClass): boolean {
  const L = M.hypot(q.x - p.x, q.y - p.y) || 1, R = alongHighwayM(cls);
  const n = Math.max(1, Math.round(L / 50));
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, m = { x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u };
    for (const k of g.edgesNear(m.x - R, m.y - R, m.x + R, m.y + R)) {
      const e = g.edges[k];
      if (e.cls !== "highway") continue;
      const A = g.nodes[e.a], B = g.nodes[e.b], M1 = M.hypot(B.x - A.x, B.y - A.y) || 1;
      if (Math.abs((q.x - p.x) * (B.x - A.x) + (q.y - p.y) * (B.y - A.y)) / (L * M1) < ALONG_COS) continue;
      if (distToSegment([m.x, m.y], [A.x, A.y], [B.x, B.y]) < R) return true;
    }
  }
  return false;
}

/** Takes out the stretches where a road runs along inside a highway's right-of-way. */
export function dropAlongHighways(g: RoadGraph): RoadGraph {
  const drop = new Set<number>();
  g.edges.forEach((e, k) => { if (!isLimitedAccess(e.cls) && runsAlongHighway(g, g.nodes[e.a], g.nodes[e.b], e.cls)) drop.add(k); });
  return drop.size ? filterEdges(g, (k) => !drop.has(k)) : g;
}

/** Longest run of an arterial over water, m: 550 in a town of 10,000 or more, less in a smaller
 * one, which could not pay for it. A longer run also tends to follow the river, not cross it. */
export const longBridge = (population: number): number => Math.min(550, 150 + 4 * Math.sqrt(population));

/** Takes out arterials that run along a river or a shore on an endless bridge, where hardly
 * anything depends on them. */
export function dropLongBridges(g: RoadGraph, centres: Pt[], limitM: number): RoadGraph {
  const over = (k: number) => g.edges[k].bridge && g.edges[k].cls === "arterial";
  const seen = new Set<number>();
  let out = g;
  const reached = (h: RoadGraph) => {
    const { comp } = components(h);
    let at = -1, bd = Infinity;
    h.nodes.forEach((n, i) => { const q = M.hypot(n.x - centres[0].x, n.y - centres[0].y); if (comp[i] >= 0 && q < bd) { bd = q; at = comp[i]; } });
    const near = (c: Pt) => h.nodes.some((n, i) => comp[i] === at && M.hypot(n.x - c.x, n.y - c.y) < 15);
    return { nodes: comp.filter((c) => c === at).length, centres: centres.filter(near).length };
  };
  g.edges.forEach((_, k0) => {
    if (!over(k0) || seen.has(k0)) return;
    const run = [k0];
    seen.add(k0);
    let length = 0;
    for (let i = 0; i < run.length; i++) {
      const e = g.edges[run[i]];
      length += M.hypot(g.nodes[e.a].x - g.nodes[e.b].x, g.nodes[e.a].y - g.nodes[e.b].y);
      for (const n of [e.a, e.b]) if (g.adj[n].length === 2) for (const k of g.adj[n]) if (over(k) && !seen.has(k)) { seen.add(k); run.push(k); }
    }
    if (length <= limitM) return;
    const ids = new Set(run.map((k) => `${g.nodes[g.edges[k].a].x},${g.nodes[g.edges[k].a].y},${g.nodes[g.edges[k].b].x},${g.nodes[g.edges[k].b].y}`));
    const cut = filterEdges(out, (k) => { const A = out.nodes[out.edges[k].a], B = out.nodes[out.edges[k].b]; return !ids.has(`${A.x},${A.y},${B.x},${B.y}`); });
    const a = reached(out), b = reached(cut);
    if (b.centres === a.centres && b.nodes >= a.nodes * 0.95 - run.length) out = cut;
  });
  return out;
}

/** Drops stray fragments that never joined the main network. */
export function keepMainComponent(g: RoadGraph, ctx: Ctx): RoadGraph {
  return keepComponentNear(g, ctx.d.centres[0]);
}

/* ---------------- Dead ends ---------------- */

/** Arterial overshoots shorter than this past the last junction are removed. */
export const ARTERIAL_STUB_M = 300;
/** Farthest an arterial dead end is carried on to meet another arterial, metres. */
export const ARTERIAL_LINK_M = 900;

/** Arterials in North American towns end at another major road or run on out of town; they do not
 * stop in the middle of a neighbourhood. Where a lattice line or radial ran out (steep ground,
 * thin density, a crossing it could not make), its loose end is carried on to the nearest
 * arterial ahead of it (within 60° of its heading, on dry, passable ground). If there is none, a
 * short overshoot past a junction is removed back to that junction, and a longer spur is kept. Ends at the map
 * edge continue beyond it and are left alone, as are ends listed in `keep` (gate roads).
 * `blocked` rejects links that would cross a fence. */
export function tidyArterialEnds(
  g: RoadGraph, t: Terrain, W: number, H: number,
  blocked: (a: Pt, b: Pt) => boolean = () => false, keep: Pt[] = [],
): RoadGraph {
  const max = ROAD_SPECS.arterial.maxGrade * 0.8;
  // Ends this close to the map edge read as roads running on beyond it.
  const margin = 100;
  const kept = (n: { x: number; y: number }) => keep.some((k) => M.hypot(k.x - n.x, k.y - n.y) < 5);
  for (let pass = 0; pass < 6; pass++) {
    const deg = new Uint16Array(g.nodes.length);
    for (const e of g.edges) { deg[e.a]++; deg[e.b]++; }
    const drop = new Set<number>();
    let linked = false;
    const ends: number[] = [];
    g.nodes.forEach((n, v) => {
      if (deg[v] !== 1) return;
      if (n.x < margin || n.y < margin || n.x > W - margin || n.y > H - margin) return;
      if (kept(n)) return;
      if (g.edges[g.adj[v][0]].cls !== "arterial") return;
      ends.push(v);
    });
    for (const v of ends) {
      if (g.adj[v].length !== 1) continue; // already linked this pass
      // Walk back along the arterial to the first junction.
      const chain: number[] = [];
      const chainNodes = new Set<number>([v]);
      let at = v, prev = -1, len = 0;
      while (true) {
        const k = g.adj[at].find((e) => e !== prev);
        if (k === undefined) break;
        const e = g.edges[k];
        if (e.cls !== "arterial") break;
        const next = e.a === at ? e.b : e.a;
        len += M.hypot(g.nodes[next].x - g.nodes[at].x, g.nodes[next].y - g.nodes[at].y);
        chain.push(k);
        prev = k;
        at = next;
        chainNodes.add(at);
        if (g.adj[at].length !== 2 || kept(g.nodes[at])) break;
      }
      const P = g.nodes[v];
      const back = g.nodes[g.edges[chain[0]].a === v ? g.edges[chain[0]].b : g.edges[chain[0]].a];
      const bl = M.hypot(P.x - back.x, P.y - back.y) || 1;
      const dir = { x: (P.x - back.x) / bl, y: (P.y - back.y) / bl };
      // Recently walked nodes (up to 1 km back) are not link targets.
      let best: { q: Pt; score: number } | null = null;
      const R = ARTERIAL_LINK_M;
      for (const k of g.edgesNear(P.x - R, P.y - R, P.x + R, P.y + R)) {
        const e = g.edges[k];
        if (e.cls !== "arterial") continue;
        for (const n of [e.a, e.b]) {
          if (chainNodes.has(n) || g.adj[n].some((x) => g.edges[x].cls === "highway")) continue;
          const Q = g.nodes[n];
          const d = M.hypot(Q.x - P.x, Q.y - P.y);
          if (d > R || d < 1) continue;
          const cos = ((Q.x - P.x) * dir.x + (Q.y - P.y) * dir.y) / d;
          if (cos < 0.5) continue;
          const score = d * (2 - cos);
          if (best && score >= best.score) continue;
          if (!linkOk(g, t, P, Q, max, blocked)) continue;
          best = { q: { x: Q.x, y: Q.y }, score };
        }
      }
      if (best) {
        const pts = resample([{ x: P.x, y: P.y }, best.q], STEP_M);
        for (let k = 0; k < pts.length - 1; k++) {
          const ids = g.addSegment(pts[k], pts[k + 1], "arterial");
          // Snapping can shift a piece; mark what actually ends up over water as bridge.
          for (let j = 0; j + 1 < ids.length; j++) {
            const e = g.adj[ids[j]].find((x) => g.edges[x].a === ids[j + 1] || g.edges[x].b === ids[j + 1]);
            if (e !== undefined && g.edges[e].cls === "arterial") g.edges[e].bridge = segmentWet(t, g.nodes[ids[j]], g.nodes[ids[j + 1]]);
          }
        }
        linked = true;
        continue;
      }
      // Unlinked: a short overshoot is removed; a longer spur is kept as the start of a country road.
      if (len < ARTERIAL_STUB_M) chain.forEach((k) => drop.add(k));
    }
    if (drop.size) g = filterEdges(g, (k) => !drop.has(k));
    if (!drop.size && !linked) break;
  }
  return g;
}

/** Once the local streets are in: an arterial that still stops short in open land is taken back to
 * its last side street, where the town ends. Ends at the map edge run on beyond it; `keep` lists
 * ends with something at them (an airport or port gate, a city centre). */
export function trimLooseArterials(g: RoadGraph, W: number, H: number, keep: Pt[], tees = true): RoadGraph {
  const margin = 100;
  const drop = new Set<number>();
  g.nodes.forEach((n, v) => {
    const arms = g.adj[v].filter((k) => !isLimitedAccess(g.edges[k].cls));
    // A dead end, or a street that stops at a highway it neither crosses nor joins.
    if (arms.length !== 1 || (!tees && g.adj[v].length > 1) || g.edges[arms[0]].cls !== "arterial" || g.adj[v].some((k) => g.edges[k].cls === "ramp")) return;
    if (n.x < margin || n.y < margin || n.x > W - margin || n.y > H - margin) return;
    if (keep.some((k) => M.hypot(k.x - n.x, k.y - n.y) < 12)) return;
    const chain: number[] = [];
    for (let at = v, k = arms[0]; g.edges[k].cls === "arterial"; ) {
      chain.push(k);
      const e = g.edges[k];
      at = e.a === at ? e.b : e.a;
      // It leads to a centre or a gate: that is what it is there for.
      if (keep.some((q) => M.hypot(q.x - g.nodes[at].x, q.y - g.nodes[at].y) < 12)) return;
      if (g.adj[at].length !== 2) break;
      k = g.adj[at][0] === k ? g.adj[at][1] : g.adj[at][0];
    }
    for (const k of chain) drop.add(k);
  });
  if (!drop.size) return g;
  const out = filterEdges(g, (k) => !drop.has(k));
  // A street end can be all that ties the highway to the rest: then it stays.
  return tees && components(out).sizes.length > components(g).sizes.length ? trimLooseArterials(g, W, H, keep, false) : out;
}

/** Farthest an arterial that stops just inside the map is carried on to its edge, m. */
const RUN_OUT_M = 160;

/** Country roads run on out of town: an arterial that stops a little short of the map edge is
 * carried straight on across it. `free` says whether the ground along the way may be used. Call
 * once elevations are set; the new piece keeps to the arterial grade. */
export function runArterialsOut(g: RoadGraph, t: Terrain, W: number, H: number, free: (a: Pt, b: Pt) => boolean): void {
  for (let v = 0, n = g.nodes.length; v < n; v++) {
    if (g.adj[v].length !== 1) continue;
    const e = g.edges[g.adj[v][0]];
    if (e.cls !== "arterial" || e.bridge) continue;
    const back = e.a === v ? e.b : e.a;
    const P = g.nodes[v], B = g.nodes[back];
    const l = M.hypot(P.x - B.x, P.y - B.y) || 1;
    const dx = (P.x - B.x) / l, dy = (P.y - B.y) / l;
    const s = Math.min(dx > 0 ? (W - P.x) / dx : dx < 0 ? -P.x / dx : Infinity, dy > 0 ? (H - P.y) / dy : dy < 0 ? -P.y / dy : Infinity);
    if (s < SNAP_M + 1 || s > RUN_OUT_M) continue;
    const Q = { x: Math.min(W, Math.max(0, P.x + dx * s)), y: Math.min(H, Math.max(0, P.y + dy * s)) };
    if (segmentWet(t, P, Q) || g.nearestNode(Q, SNAP_M) >= 0 || !free(P, Q)) continue;
    const crossed = g.edgesNear(Math.min(P.x, Q.x) - 40, Math.min(P.y, Q.y) - 40, Math.max(P.x, Q.x) + 40, Math.max(P.y, Q.y) + 40).some((k) => {
      const { a, b } = g.edges[k];
      if (a === v || b === v) return false;
      return [a, b].some((m) => m !== back && distToSegment([g.nodes[m].x, g.nodes[m].y], [P.x, P.y], [Q.x, Q.y]) < ROAD_SPECS.arterial.rightOfWayM) || segIntersect(P, Q, g.nodes[a], g.nodes[b]) !== null;
    });
    if (crossed) continue;
    const rise = ROAD_SPECS.arterial.maxGrade * 0.95 * s;
    const id = g.addNode(Q), end = g.nodes[id];
    g.addEdge(v, id, "arterial", false);
    end.z = Math.min(P.z + rise, Math.max(P.z - rise, heightAt(t, end.x, end.y)));
  }
}

/** A straight arterial link from p to q: dry, within the grade limit every 50 m, crossing no
 * highway and no fence. */
function linkOk(g: RoadGraph, t: Terrain, p: Pt, q: Pt, max: number, blocked: (a: Pt, b: Pt) => boolean): boolean {
  if (segmentWet(t, p, q) || blocked(p, q) || runsAlongHighway(g, p, q, "arterial")) return false;
  const pts = resample([p, q], 20);
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    if (Math.abs(heightAt(t, a.x, a.y) - heightAt(t, b.x, b.y)) / Math.max(1, M.hypot(b.x - a.x, b.y - a.y)) > max) return false;
  }
  for (const k of g.edgesNear(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y))) {
    const e = g.edges[k];
    if (e.cls === "highway" && segIntersect(p, q, g.nodes[e.a], g.nodes[e.b])) return false;
  }
  return true;
}

/* ---------------- Geometry helpers ---------------- */

/** Highway design radius: about 450 m suits a 100 km/h design speed. Checked on the 200 m control
 * points; corner cutting afterwards spreads each bend over its whole length. */
export const HIGHWAY_MIN_RADIUS_M = 500;
/** How far (m) the ground may stray from a straight grade along an eased leg. */
const HIGHWAY_EASE_RELIEF_M = 8;
/** Deepest cutting or embankment (m) an eased alignment may need. */
const HIGHWAY_EASE_CUT_M = 15;
/** The same through the livelier ground of American towns. */
const US_EASE_CUT_M = 28, US_EASE_RELIEF_M = 16;

/** The smallest worst-case cut or fill (m) for a profile along `p` that keeps within `maxGrade`:
 * half the largest amount by which the ground between two points climbs faster than the grade
 * allows. `h` gives the ground height, or null over water (bridges need no earthworks). */
export function cutNeeded(p: Pt[], h: (x: number, y: number) => number | null, maxGrade: number): number {
  const s: number[] = [], z: number[] = [];
  let dist = 0;
  for (const q of resample(p, 25).map((q, i, a) => { if (i) dist += M.hypot(q.x - a[i - 1].x, q.y - a[i - 1].y); return { q, d: dist }; })) {
    const v = h(q.q.x, q.q.y);
    if (v !== null) { s.push(q.d); z.push(v); }
  }
  let worst = 0;
  for (let i = 0; i < z.length; i++) for (let j = i + 1; j < z.length; j++) worst = Math.max(worst, (Math.abs(z[j] - z[i]) - maxGrade * (s[j] - s[i])) / 2);
  return worst;
}

/** Circumradius through three points (infinite when they are in line). */
function radius3(a: Pt, b: Pt, c: Pt): number {
  const ab = M.hypot(b.x - a.x, b.y - a.y), bc = M.hypot(c.x - b.x, c.y - b.y), ca = M.hypot(a.x - c.x, a.y - c.y);
  const cross = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  return cross < 1e-9 ? Infinity : (ab * bc * ca) / (2 * cross);
}

/** Relaxes only the bends tighter than `rMin` (and their neighbours, so a kink spreads out
 * instead of moving along). With `respace`, the points are resampled to the control spacing every
 * few rounds so a long kink keeps easing; moves are only checked before that. Endpoints stay put. */
function easeBends(p: Pt[], rMin: number, ok: (q: Pt, k: number, cur: Pt[]) => boolean, respace: boolean): Pt[] {
  let cur = p.map((q) => ({ ...q }));
  for (let round = 0; round < 120; round++) {
    const tight = new Set<number>();
    for (let k = 1; k < cur.length - 1; k++) {
      if (radius3(cur[k - 1], cur[k], cur[k + 1]) < rMin) for (const j of [k - 1, k, k + 1]) if (j > 0 && j < cur.length - 1) tight.add(j);
    }
    if (!tight.size) break;
    const next = cur.map((q) => ({ ...q }));
    for (const k of tight) {
      const q = { x: 0.5 * cur[k].x + 0.25 * (cur[k - 1].x + cur[k + 1].x), y: 0.5 * cur[k].y + 0.25 * (cur[k - 1].y + cur[k + 1].y) };
      if (ok(q, k, cur)) next[k] = q;
    }
    cur = respace && round % 4 === 3 ? resample(next, 200) : next;
  }
  return cur;
}

/** Chaikin corner cutting with fixed endpoints: each pass replaces every corner by two points a
 * quarter of the way along its legs, halving the turn at each vertex. */
function chaikin(p: Pt[], passes: number): Pt[] {
  let cur = p;
  for (let n = 0; n < passes; n++) {
    const out: Pt[] = [cur[0]];
    for (let k = 0; k < cur.length - 1; k++) {
      const a = cur[k], b = cur[k + 1];
      if (k > 0) out.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      if (k < cur.length - 2) out.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    out.push(cur[cur.length - 1]);
    cur = out;
  }
  return cur;
}

/** Laplacian smoothing with fixed endpoints: each point moves halfway toward its neighbours' midpoint,
 * unless the move fails `ok` (for example, it would push a road off the shore into the water). */
export function relaxCurve(p: Pt[], iterations: number, ok: (q: Pt, k: number, cur: Pt[]) => boolean): Pt[] {
  let cur = p.map((q) => ({ ...q }));
  for (let n = 0; n < iterations; n++) {
    const next = cur.map((q) => ({ ...q }));
    for (let k = 1; k < cur.length - 1; k++) {
      const q = {
        x: 0.5 * cur[k].x + 0.25 * (cur[k - 1].x + cur[k + 1].x),
        y: 0.5 * cur[k].y + 0.25 * (cur[k - 1].y + cur[k + 1].y),
      };
      if (ok(q, k, cur)) next[k] = q;
    }
    cur = next;
  }
  return cur;
}

/** The two points where a line through p with direction dir leaves the W × H box. */
/** Open water at p: sea or lake there and all round within `r`. Rivers are crossed, not avoided. */
export function openWaterNear(t: Terrain, p: Pt, r: number): boolean {
  for (const [dx, dy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, -r * 0.7]]) {
    const w = t.water[cellIndex(t, p.x + dx, p.y + dy)];
    if (w === WATER.sea || w === WATER.lake) return true;
  }
  return false;
}

/** Map-edge point for a highway end at e: e itself on land, else the nearest point along the map
 * edge (either way round) clear of open water and at least half the map's width from the other end. */
export function landEnd(t: Terrain, e: Pt, other: Pt, W: number, H: number): Pt {
  const CLEAR_M = 200;
  if (!openWaterNear(t, e, CLEAR_M)) return e;
  const per = 2 * (W + H);
  const at = (s: number): Pt => {
    s = ((s % per) + per) % per;
    if (s < W) return { x: s, y: 0 };
    if (s < W + H) return { x: W, y: s - W };
    if (s < 2 * W + H) return { x: 2 * W + H - s, y: H };
    return { x: 0, y: per - s };
  };
  const s0 = e.y <= 1 ? e.x : e.x >= W - 1 ? W + e.y : e.y >= H - 1 ? 2 * W + H - e.x : per - e.y;
  const minApart = 0.5 * Math.min(W, H);
  for (let d = 50; d < per / 2; d += 50) {
    for (const sgn of [1, -1]) {
      const c = at(s0 + sgn * d);
      if (!openWaterNear(t, c, CLEAR_M) && M.hypot(c.x - other.x, c.y - other.y) >= minApart) return c;
    }
  }
  return e;
}

export function lineThroughBox(p: Pt, dir: Pt, W: number, H: number): [Pt, Pt] {
  const ts: number[] = [];
  if (Math.abs(dir.x) > 1e-9) ts.push(-p.x / dir.x, (W - p.x) / dir.x);
  if (Math.abs(dir.y) > 1e-9) ts.push(-p.y / dir.y, (H - p.y) / dir.y);
  const valid = ts.filter((t) => {
    const x = p.x + dir.x * t, y = p.y + dir.y * t;
    return x >= -1e-6 && y >= -1e-6 && x <= W + 1e-6 && y <= H + 1e-6;
  });
  const lo = Math.min(...valid), hi = Math.max(...valid);
  return [
    { x: p.x + dir.x * lo, y: p.y + dir.y * lo },
    { x: p.x + dir.x * hi, y: p.y + dir.y * hi },
  ];
}

function slideAlongEdge(p: Pt, by: number, W: number): Pt {
  const onX = p.x < 1 || p.x > W - 1;
  return onX ? { x: p.x, y: p.y + by } : { x: p.x + by, y: p.y };
}

function clampToEdge(p: Pt, W: number, H: number): Pt {
  return { x: Math.min(W, Math.max(0, p.x)), y: Math.min(H, Math.max(0, p.y)) };
}
