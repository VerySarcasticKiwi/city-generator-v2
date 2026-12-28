/** Railway: one main line across the map through a downtown station, plus a freight yard.
 *
 * North American freight main lines are built to about 1% ruling grade and never above 2% outside
 * mountain passes (AREMA), so the line is routed on a cost raster with a 2% grade limit, then its
 * vertical profile is fitted to the ground with cuts, fills and bridges so no step is steeper than
 * that. The station sits on a straight stretch 300 to 700 m from the main centre (where most US
 * towns grew around the depot). Local streets never cross the line; arterials cross at grade with
 * signals and highways pass over or under it. (European lines are never crossed at grade by a main
 * road.) */

import { insideOldTown, nearOldTown, type OldTown } from "../oldtown";
import type { DensityField } from "../density";
import type { Terrain } from "../terrain";
import type { Bounds } from "../types";
import type { Rng } from "../rng";
import { segIntersect, type RoadGraph, type Pt } from "../roads/graph";
import { heightAt, isWater, waterSurfaceAt } from "../roads/field";
import { resample, route, smooth } from "../roads/route";
import { distToSegment, type P2, type Ring } from "../geom";
import { M } from "../dmath";
import { ROAD_SPECS } from "../roads/classes";
import { highwayCrossings } from "../roads/primary";
import { pointInRing } from "../buildings";

/** Steepest step allowed anywhere on the line (rise / run). */
export const RAIL_MAX_GRADE = 0.02;
/** Standard gauge, between rail inner faces, metres. */
export const RAIL_GAUGE_M = 1.435;
/** Right-of-way reserved for a single main line, metres. */
export const RAIL_ROW_M = 30;
/** Spacing of yard tracks, centre to centre, metres. */
export const SIDING_SPACING_M = 5;
/** Clearance of a rail bridge deck over water, metres. */
const BRIDGE_CLEARANCE_M = 7;
/** Sample spacing along the line, metres. */
export const RAIL_STEP_M = 20;
/** Tightest curve on the main line, metres: a 5° curve (chord definition), about the sharpest a
 * North American freight main line takes outside mountain grades. */
export const RAIL_MIN_RADIUS_M = 350;
/** The line keeps this far from where two highways cross (the cloverleaf's footprint). */
const RAIL_HUB_CLEAR_M = 520;
/** Depth of the station forecourt from the track centre; a street runs along its far side. */
export const STATION_PLAZA_DEPTH_M = 40;
/** Centreline offset of the street that runs alongside the tracks ("Railroad Avenue"): the edge of
 * the rail right-of-way plus half a local street's right-of-way. */
export const FRONTAGE_OFFSET_M = RAIL_ROW_M / 2 + 9;

export interface RailPoint {
  x: number;
  y: number;
  /** Top of rail elevation, metres. */
  z: number;
  /** The step from this point to the next is on a bridge (water or a viaduct over a valley). */
  bridge: boolean;
}

export interface RoadCrossing {
  x: number;
  y: number;
  /** Top of rail elevation there, metres. */
  z: number;
  /** Streets cross at grade (signals and gates) where the ground lets them; highways never do.
   * overpass = the road runs over the tracks, underpass = under them. */
  kind: "level" | "overpass" | "underpass";
  /** Road edge id in the primary graph. */
  edge: number;
  /** Never at grade: the road goes over or under, whatever the ground does (European main roads). */
  apart?: true;
}

/** European main lines carry fast trains and cross main roads on bridges. The line is lifted this
 * far on an embankment where a main road passes under it, and the road dips for the rest, m. */
const LIFT_M = 4.5;
/** Grade of the ramps up to such a bridge: the rest of the limit is left for the ground. */
const LIFT_GRADE = 0.016;
/** A railway bridge stays this far from a junction, m. */
const JUNCTION_CLEAR_M = 26;

/** The railway keeps this far outside an old town's walls, clear of the ring road there, m. */
const OLD_TOWN_CLEAR_M = 50;
/** Longest stretch of track on a road's pavement: a skewed crossing of a highway takes 100 m. */
const ALONG_ROAD_MAX_M = 100;

export interface Rail {
  main: RailPoint[];
  sidings: P2[][];
  station: { centre: P2; dir: P2; platform: Ring; building: Ring; plaza: Ring;
    /** European stations: the platform across the tracks, the wings beside the hall, and the roofs
     * over the platforms. */
    across?: Ring[]; wings?: Ring[]; roofs?: Ring[];
  } | null;
  yard: Ring | null;
  crossings: RoadCrossing[];
}

export function buildRail(t: Terrain, d: DensityField, g: RoadGraph, bounds: Bounds, rng: Rng, ot: OldTown | null = null, costAt?: (x: number, y: number) => number): Rail | null {
  const W = bounds.widthM, H = bounds.heightM;
  if (Math.min(W, H) < 1500) return null; // a village: the line would pass by, not through
  const centre = d.centres[0];

  // Station site: 300 to 700 m from the centre, on land. Railways came after the walls, so in an
  // old town the station stands outside them, 100 to 600 m beyond the ring.
  const [r0, r1] = ot ? [ot.radiusM + 100, ot.radiusM + 600] : [300, 700];
  const inOld = (x: number, y: number) => !!ot && insideOldTown(ot, x, y);
  let site: Pt | null = null;
  for (let k = 0; k < (ot ? 60 : 40) && !site; k++) {
    // (Sites keep 20 m off the old town's ring band and 100 m inside the far limit.)
    const a = rng.next() * Math.PI * 2, r = ot ? r0 + 20 + (r1 - r0 - 120) * rng.next() : 300 + 400 * rng.next();
    const p = { x: centre.x + r * M.cos(a), y: centre.y + r * M.sin(a) };
    if (p.x > 200 && p.y > 200 && p.x < W - 200 && p.y < H - 200 && !isWater(t, p.x, p.y) && !inOld(p.x, p.y) && !(costAt && k < 40 && costAt(p.x, p.y) > 1)) site = p;
  }
  if (!site) return null;

  // Through direction: the line runs edge to edge, preferring land at both ends.
  let best: { a: Pt; b: Pt; score: number } | null = null;
  const phase = rng.next() * Math.PI;
  for (let k = 0; k < 12; k++) {
    const phi = phase + (k * Math.PI) / 12;
    const a = edgePoint(site, phi + Math.PI, W, H), b = edgePoint(site, phi, W, H);
    let wet = 0;
    for (let s = 0; s <= 40; s++) {
      const u = s / 40;
      const x = a.x + u * (b.x - a.x), y = a.y + u * (b.y - a.y);
      if (isWater(t, x, y)) wet++;
      else if (costAt && costAt(x, y) > 1) wet += 0.6;
    }
    const score = wet + (isWater(t, a.x, a.y) ? 20 : 0) + (isWater(t, b.x, b.y) ? 20 : 0) + 3 * rng.next();
    if (!best || score < best.score) best = { a, b, score };
  }
  // Routed against a looser grade than the limit: the profile fit below cuts and fills down to 2%.
  // It also keeps clear of highway-to-highway crossings, where the cloverleaf's ramps will go.
  const hubs = highwayCrossings(g);
  const nearHub = (x: number, y: number) => hubs.some((c) => M.hypot(c.x - x, c.y - y) < RAIL_HUB_CLEAR_M);
  // Ground beside a main road can be made to cost more, so the line crosses it squarely.
  const besideRoads = (dear: number) => (x: number, y: number) => {
    let c = 1;
    for (const k of g.edgesNear(x - 70, y - 70, x + 70, y + 70)) {
      const e = g.edges[k], a = g.nodes[e.a], b = g.nodes[e.b];
      const dd = distToSegment([x, y], [a.x, a.y], [b.x, b.y]);
      if (e.cls === "highway" && dd < 70) c = Math.max(c, 1 + 5 * dear);
      else if (dd < 45) c = Math.max(c, 1 + 3 * dear);
    }
    return c;
  };
  // European lines bridge main roads between their junctions, never at one.
  const euro = !!d.extent;
  const junctions = euro ? g.nodes.filter((_, n) => g.adj[n].length >= 3) : [];
  const offJunctions = (cost: (x: number, y: number) => number, r: number) => (x: number, y: number) =>
    junctions.some((q) => Math.abs(q.x - x) < r && Math.abs(q.y - y) < r) ? 12 + cost(x, y) : cost(x, y);
  const lay = (berth: number, cost?: (x: number, y: number) => number): Pt[] => {
    const avoid = ot || hubs.length ? (x: number, y: number) => (!!ot && nearOldTown(ot, x, y, berth)) || nearHub(x, y) : undefined;
    const opts = { cellM: 40, maxGrade: RAIL_MAX_GRADE * 1.75, waterCost: 6, densityAvoid: 1.2, avoid, avoidCost: 40, cost: costAt ? (x: number, y: number) => costAt(x, y) * (cost ? cost(x, y) : 1) : cost };
    const leg1 = route(t, d, best!.a, site!, W, H, opts);
    const leg2 = route(t, d, site!, best!.b, W, H, opts);
    // Ease every curve first, then put the station on the straightest stretch near the planned
    // site, ease that stretch almost straight, and finally snap the platform length exactly straight
    // (by then it is off by a metre or two, so the snap adds no kink).
    return easeCurves(resample(smooth(simplify([...leg1, ...leg2.slice(1)], 30), 4), RAIL_STEP_M), site!, 0);
  };
  // Easing the curves can pull the line under a road it follows, or in towards the walls it
  // rounds. Then it is laid again with a wider berth, and the first line clear of both is kept.
  const fault = (p: Pt[]) => longestAlongRoad(g, p) + 300 * junctions.filter((q) => p.some((r) => M.hypot(r.x - q.x, r.y - q.y) < JUNCTION_CLEAR_M)).length + (ot ? RAIL_STEP_M * p.filter((q) => nearOldTown(ot, q.x, q.y, OLD_TOWN_CLEAR_M * 0.7)).length : 0);
  let path = euro ? lay(0, offJunctions(() => 1, 60)) : lay(0), worst = fault(path);
  for (const [berth, dear] of ot ? [[OLD_TOWN_CLEAR_M, 0.4], [130, 1], [230, 1], [350, 1]] : [[0, 0.4], [0, 1]]) {
    if (worst <= ALONG_ROAD_MAX_M) break;
    const again = lay(berth, euro ? offJunctions(besideRoads(dear), 60 + 25 * dear) : besideRoads(dear)), f = fault(again);
    if (f < worst) [path, worst] = [again, f];
  }
  // A station clear of the roads already laid, looking farther out when the planned ring has none.
  const clash = (p: Pt, u: Pt) => stationClash(g, t, p, u, centre);
  let stop = straightestNear(path, centre, site, t, r0, r1, inOld, clash);
  for (const [a, b] of [[r0, r1 + 400], [Math.max(150, r0 - 150), r1 + 1000]]) {
    if (stop.score < 1000) break;
    const wider = straightestNear(path, centre, site, t, a, b, inOld, clash);
    if (wider.score < stop.score) stop = wider;
  }
  // The platform itself (±100 m) stays exactly on the snapped line.
  const settle = (p: Pt[]) => easeCurves(straightenAt(easeCurves(p, stop.p, 110), stop.p, 110), stop.p, 110, Math.ceil(100 / RAIL_STEP_M));
  path = settle(path);
  // Easing moves the line a little, now and then onto a road: then the station finds another place.
  for (let k = 0; euro && k < 3 && stop.score < 1000 && standsOnRoad(g, t, path, stop.p, centre); k++) {
    stop = straightestNear(path, centre, site, t, r0, r1 + 400, inOld, clash);
    if (stop.score < 1000) path = settle(path);
  }
  if (euro && stop.score < 1000 && standsOnRoad(g, t, path, stop.p, centre)) stop = { ...stop, score: 1000 };

  let main = profile(t, path, euro ? lifts(g, path, stop.score < 1000 ? stop.p : null) : undefined);
  // A line with no room for a station clear of the roads passes through without stopping.
  let station = stop.score < 1000 ? buildStation(main, stop.p, centre, euro) : null;
  if (!euro && !station) {
    // An American town gets its station all the same: on the ground beside a viaduct, or else on a
    // line laid again through a place with room for one.
    const attempt = (line: Pt[], from: Pt, a: number, b: number, margin: number): boolean => {
      const high = profile(t, line).filter((q) => q.bridge);
      const spot = straightestNear(line, centre, from, t, a, b, inOld, (q, v) => high.some((w) => M.hypot(w.x - q.x, w.y - q.y) < 60) || stationClash(g, t, q, v, centre, margin));
      if (spot.score >= 1000) return false;
      stop = spot;
      const laid = settle(line), m = profile(t, laid), st = buildStation(m, spot.p, centre, euro);
      if (!st || standsOnRoad(g, t, laid, spot.p, centre)) return false;
      [main, station] = [m, st];
      return true;
    };
    const first = path, was = stop, relay = (): boolean => stationPlaces(g, t, centre, r0, r1, W, H).some(({ p, u, ends }) => {
      const A = { x: p.x - u.x * PLACE_HALF_M, y: p.y - u.y * PLACE_HALF_M }, B = { x: p.x + u.x * PLACE_HALF_M, y: p.y + u.y * PLACE_HALF_M };
      const opts = { cellM: 40, maxGrade: RAIL_MAX_GRADE * 1.75, waterCost: 6, densityAvoid: 1.2, avoid: hubs.length ? nearHub : undefined, avoidCost: 40, cost: besideRoads(0.4) };
      const again = easeCurves(resample(smooth(simplify([...route(t, d, ends[0], A, W, H, opts), p, ...route(t, d, B, ends[1], W, H, opts)], 30), 4), RAIL_STEP_M), p, 0);
      return fault(again) <= Math.max(worst, ALONG_ROAD_MAX_M) && attempt(again, p, r0 - 30, r1 + 30, 4);
    });
    if (!attempt(first, site, r0, r1, 8) && !relay() && !attempt(first, site, 150, r1 + 1000, 4)) stop = was;
  }
  const { sidings, yard } = buildYard(main, stop.p, centre, W, H, rng);
  return { main, sidings, station, yard, crossings: [] };
}

/** Half of the straight that a line laid through a chosen station place starts out with, m. */
const PLACE_HALF_M = 200;

/** Places round the centre with room for a station clear of every road, and the ends of a line
 * through each, best first: dry all the way, then nearest the middle of the ring. */
function stationPlaces(g: RoadGraph, t: Terrain, centre: Pt, r0: number, r1: number, W: number, H: number): { p: Pt; u: Pt; ends: [Pt, Pt] }[] {
  const out: { p: Pt; u: Pt; ends: [Pt, Pt]; score: number }[] = [];
  for (let r = r0 + 30; r < r1; r += 60) for (let k = 0; k < 24; k++) {
    const a = (k * Math.PI) / 12, p = { x: centre.x + r * M.cos(a), y: centre.y + r * M.sin(a) };
    if (p.x < 300 || p.y < 300 || p.x > W - 300 || p.y > H - 300) continue;
    let best: (typeof out)[number] | null = null;
    for (let j = 0; j < 12; j++) {
      const phi = (j * Math.PI) / 12, u = { x: M.cos(phi), y: M.sin(phi) };
      if (stationClash(g, t, p, u, centre, 14)) continue;
      const ends: [Pt, Pt] = [edgePoint(p, phi + Math.PI, W, H), edgePoint(p, phi, W, H)];
      let wet = 0;
      for (let s = 0; s <= 40; s++) if (isWater(t, ends[0].x + (s / 40) * (ends[1].x - ends[0].x), ends[0].y + (s / 40) * (ends[1].y - ends[0].y))) wet++;
      const score = wet + (isWater(t, ends[0].x, ends[0].y) ? 20 : 0) + (isWater(t, ends[1].x, ends[1].y) ? 20 : 0) + Math.abs(r - (r0 + r1) / 2) / 100;
      if (!best || score < best.score) best = { p, u, ends, score };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => a.score - b.score || a.p.x - b.p.x || a.p.y - b.p.y).slice(0, 12);
}

/** How far each point of the line is lifted for the main roads that pass under it. */
function lifts(g: RoadGraph, path: Pt[], stop: Pt | null): number[] {
  const at: { k: number; m: number }[] = [];
  for (let k = 0; k + 1 < path.length; k++) {
    const A = path[k], B = path[k + 1];
    for (const e of g.edgesNear(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.max(A.x, B.x), Math.max(A.y, B.y))) {
      if (g.edges[e].cls !== "arterial" || !segIntersect(A, B, g.nodes[g.edges[e].a], g.nodes[g.edges[e].b])) continue;
      // Down to the ground again before the platforms.
      const room = stop ? M.hypot(stop.x - A.x, stop.y - A.y) - 130 : Infinity;
      at.push({ k, m: Math.max(0, Math.min(LIFT_M, room * LIFT_GRADE)) });
    }
  }
  return path.map((_, k) => Math.max(0, ...at.map((c) => c.m - Math.max(0, Math.abs(k - c.k) - 1) * RAIL_STEP_M * LIFT_GRADE)));
}

/** Longest stretch of a line that lies on the pavement of a road running the same way, m. */
function longestAlongRoad(g: RoadGraph, path: Pt[]): number {
  let run = 0, longest = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1], L = M.hypot(b.x - a.x, b.y - a.y) || 1;
    const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
    const on = g.edgesNear(x - 20, y - 20, x + 20, y + 20).some((k) => {
      const e = g.edges[k], p = g.nodes[e.a], q = g.nodes[e.b], l = M.hypot(q.x - p.x, q.y - p.y) || 1;
      return Math.abs((b.x - a.x) * (q.x - p.x) + (b.y - a.y) * (q.y - p.y)) / (L * l) > 0.9
        && distToSegment([x, y], [p.x, p.y], [q.x, q.y]) < ROAD_SPECS[e.cls].pavementM / 2 + 2;
    });
    run = on ? run + L : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

/** Where a ray from p at angle phi leaves the map (inset 1 m). */
function edgePoint(p: Pt, phi: number, W: number, H: number): Pt {
  const dx = M.cos(phi), dy = M.sin(phi);
  let s = Infinity;
  if (dx > 1e-9) s = Math.min(s, (W - 1 - p.x) / dx);
  if (dx < -1e-9) s = Math.min(s, (1 - p.x) / dx);
  if (dy > 1e-9) s = Math.min(s, (H - 1 - p.y) / dy);
  if (dy < -1e-9) s = Math.min(s, (1 - p.y) / dy);
  return { x: p.x + s * dx, y: p.y + s * dy };
}

/** Douglas–Peucker: drops raster stair-steps so smoothing gives long, gentle curves. */
function simplify(p: Pt[], tol: number): Pt[] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let worst = -1, wd = tol;
    for (let k = i + 1; k < j; k++) {
      const dd = segDist(p[k], p[i], p[j]);
      if (dd > wd) { wd = dd; worst = k; }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([i, worst], [worst, j]);
    }
  }
  return p.filter((_, k) => keep[k]);
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const u = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return M.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy);
}

/** Radius of the circle through three points, metres (Infinity when they are in line). */
export function radius3(a: Pt, b: Pt, c: Pt): number {
  const ab = M.hypot(b.x - a.x, b.y - a.y), bc = M.hypot(c.x - b.x, c.y - b.y), ca = M.hypot(a.x - c.x, a.y - c.y);
  const cross = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  return cross < 1e-9 ? Infinity : (ab * bc * ca) / (2 * cross);
}

/** Radius held through the station: close enough to straight that the platform edge stays within
 * a metre or two of the track, yet loose enough for the smoothing to settle. */
const STATION_RADIUS_M = 4000;

/** The router follows the ground, so on rough terrain it can double back in hairpins no train
 * could take. Every point on a bend tighter than RAIL_MIN_RADIUS_M (STATION_RADIUS_M within `half`
 * of the station) is pulled toward the middle of its neighbours until none is left; the profile
 * fit then carries the straighter line on cuts, fills and viaducts, as real lines are built. */
function easeCurves(path: Pt[], site: Pt, half: number, pin = 0): Pt[] {
  let p = path.map((q) => ({ ...q }));
  const span = Math.ceil(half / RAIL_STEP_M);
  for (let round = 0; round < 60; round++) {
    let tight = 0;
    let k0 = 0, bd = Infinity;
    p.forEach((q, k) => {
      const dd = M.hypot(q.x - site.x, q.y - site.y);
      if (dd < bd) { bd = dd; k0 = k; }
    });
    const rMin = (k: number) => (half > 0 && Math.abs(k - k0) <= span ? STATION_RADIUS_M : RAIL_MIN_RADIUS_M);
    for (let it = 0; it < 50; it++) {
      tight = 0;
      for (let k = 1; k + 1 < p.length; k++) {
        if (radius3(p[k - 1], p[k], p[k + 1]) >= rMin(k)) continue;
        tight++;
        if (pin && Math.abs(k - k0) <= pin) continue;
        const mx = (p[k - 1].x + p[k + 1].x) / 2, my = (p[k - 1].y + p[k + 1].y) / 2;
        p[k] = { x: p[k].x + 0.5 * (mx - p[k].x), y: p[k].y + 0.5 * (my - p[k].y) };
      }
      if (!tight) break;
    }
    // Pulling points inward bunches them; respace before the next round.
    p = resample(p, RAIL_STEP_M);
    tight = 0;
    for (let k = 1; k + 1 < p.length; k++) {
      if (radius3(p[k - 1], p[k], p[k + 1]) < rMin(k) && !(pin && Math.abs(k - k0) <= pin)) tight++;
    }
    if (!tight) break;
  }
  return p;
}

/** The point on the line, 300 to 700 m from downtown and on dry ground, where the 220 m around it
 * bends least (largest gap to its chord); ties go to the planned site. */
function straightestNear(
  path: Pt[], centre: Pt, site: Pt, t: Terrain, r0: number, r1: number, inOld: (x: number, y: number) => boolean,
  clash: (p: Pt, u: Pt) => boolean = () => false,
): { p: Pt; score: number } {
  const h = Math.round(110 / RAIL_STEP_M);
  let best = site, bs = Infinity;
  for (let k = h; k + h < path.length; k++) {
    const p = path[k];
    const dc = M.hypot(p.x - centre.x, p.y - centre.y);
    if (dc < r0 || dc > r1 || isWater(t, p.x, p.y) || inOld(p.x, p.y)) continue;
    const A = path[k - h], B = path[k + h];
    let dev = 0;
    for (let j = k - h + 1; j < k + h; j++) dev = Math.max(dev, segDist(path[j], A, B));
    let score = dev + M.hypot(p.x - site.x, p.y - site.y) / 200;
    if (score >= bs) continue;
    const len = M.hypot(B.x - A.x, B.y - A.y) || 1;
    if (clash(p, { x: (B.x - A.x) / len, y: (B.y - A.y) / len })) score += 1000;
    if (score < bs) { bs = score; best = p; }
  }
  return { p: best, score: bs };
}

/** True if a road already laid (an arterial crossing the line, a highway passing over it) would
 * run through the station: the platform, depot and forecourt on the downtown side, with a margin
 * for the easing that still moves the line a little. Arterials cross the tracks either side of
 * the station instead, as level crossings at the ends of the platform. */
function stationClash(g: RoadGraph, t: Terrain, o: Pt, u: Pt, centre: Pt, marginM = 8): boolean {
  let v = { x: -u.y, y: u.x };
  if ((centre.x - o.x) * v.x + (centre.y - o.y) * v.y < 0) v = { x: -v.x, y: -v.y };
  const S = 125, T0 = -12, T1 = STATION_PLAZA_DEPTH_M + 10;
  const r = S + T1;
  for (let s = -S; s <= S; s += 25) for (const tt of [T0, T1 / 2, T1]) if (isWater(t, o.x + u.x * s + v.x * tt, o.y + u.y * s + v.y * tt)) return true;
  for (const k of g.edgesNear(o.x - r, o.y - r, o.x + r, o.y + r)) {
    const e = g.edges[k];
    const A = g.nodes[e.a], B = g.nodes[e.b];
    const within = ROAD_SPECS[e.cls].pavementM / 2 + marginM;
    for (let s = -S; s <= S; s += 10) for (let tt = T0; tt <= T1; tt += 10) {
      const q = { x: o.x + u.x * s + v.x * tt, y: o.y + u.y * s + v.y * tt };
      if (segDist(q, A, B) < within) return true;
    }
  }
  return false;
}

/** Whether the station would stand on a road once the line is in its final place. */
function standsOnRoad(g: RoadGraph, t: Terrain, path: Pt[], stop: Pt, centre: Pt): boolean {
  let k0 = 0, bd = Infinity;
  path.forEach((p, k) => { const r = M.hypot(p.x - stop.x, p.y - stop.y); if (r < bd) { bd = r; k0 = k; } });
  const a = path[Math.max(0, k0 - 3)], b = path[Math.min(path.length - 1, k0 + 3)], l = M.hypot(b.x - a.x, b.y - a.y) || 1;
  return stationClash(g, t, path[k0], { x: (b.x - a.x) / l, y: (b.y - a.y) / l }, centre, 1);
}

/** Pulls the line straight through the station so the platform can run alongside it. The straight
 * follows the line's own heading at the station and blends back into it over another `half` on
 * each side, so it joins the curves either side without a kink. */
function straightenAt(path: Pt[], site: Pt, half: number): Pt[] {
  let k0 = 0, bd = Infinity;
  path.forEach((p, k) => {
    const dd = M.hypot(p.x - site.x, p.y - site.y);
    if (dd < bd) { bd = dd; k0 = k; }
  });
  const t = Math.max(1, Math.round(60 / RAIL_STEP_M));
  const A = path[Math.max(0, k0 - t)], B = path[Math.min(path.length - 1, k0 + t)];
  const len = M.hypot(B.x - A.x, B.y - A.y) || 1;
  const u = { x: (B.x - A.x) / len, y: (B.y - A.y) / len };
  const o = path[k0];
  return path.map((p, k) => {
    const s = (k - k0) * RAIL_STEP_M;
    const along = Math.abs(s);
    if (along > half * 2) return p;
    const onLine = { x: o.x + u.x * s, y: o.y + u.y * s };
    // Fully straight within `half`, easing back to the routed line over the next `half`.
    const w = along <= half ? 1 : 0.5 + 0.5 * M.cos((Math.PI * (along - half)) / half);
    return { x: p.x + w * (onLine.x - p.x), y: p.y + w * (onLine.y - p.y) };
  });
}

/** Fits a vertical profile: follow the ground (smoothed), then clamp every step to the grade limit
 * in a forward and a backward pass. Bridges over water, and viaducts where fill passes 8 m. */
export function profile(t: Terrain, path: Pt[], lift?: number[]): RailPoint[] {
  const n = path.length;
  const wet = path.map((p) => isWater(t, p.x, p.y));
  const ground = path.map((p) => heightAt(t, p.x, p.y));
  const target = path.map((p, k) => (wet[k] ? waterSurfaceAt(t, p.x, p.y) + BRIDGE_CLEARANCE_M : ground[k]));
  const win = 7;
  const z = target.map((_, k) => {
    let s = 0, c = 0;
    for (let j = Math.max(0, k - win); j <= Math.min(n - 1, k + win); j++) { s += target[j]; c++; }
    return Math.max(s / c + (lift?.[k] ?? 0), wet[k] ? target[k] : -Infinity);
  });
  const step = (k: number) => M.hypot(path[k + 1].x - path[k].x, path[k + 1].y - path[k].y) * RAIL_MAX_GRADE * 0.999;
  for (let k = 1; k < n; k++) z[k] = Math.min(z[k - 1] + step(k - 1), Math.max(z[k - 1] - step(k - 1), z[k]));
  for (let k = n - 2; k >= 0; k--) z[k] = Math.min(z[k + 1] + step(k), Math.max(z[k + 1] - step(k), z[k]));
  return path.map((p, k) => ({
    x: p.x, y: p.y, z: z[k],
    bridge: k < n - 1 && (wet[k] || wet[k + 1] || z[k] - ground[k] > 8 || z[k + 1] - ground[k + 1] > 8),
  }));
}

/** Unit normal of the line at point k (left of the direction of travel). */
function normalAt(m: Pt[], k: number): P2 {
  const a = m[Math.max(0, k - 1)], b = m[Math.min(m.length - 1, k + 1)];
  const len = M.hypot(b.x - a.x, b.y - a.y) || 1;
  return [-(b.y - a.y) / len, (b.x - a.x) / len];
}

/** A 200 m side platform and a 30 × 12 m depot on the downtown side, plus a forecourt. */
function buildStation(main: RailPoint[], site: Pt, centre: Pt, euro = false): Rail["station"] {
  let k0 = 0, bd = Infinity;
  main.forEach((p, k) => {
    const dd = M.hypot(p.x - site.x, p.y - site.y);
    if (dd < bd) { bd = dd; k0 = k; }
  });
  if (main[k0].bridge) return null;
  const a = main[Math.max(0, k0 - 3)], b = main[Math.min(main.length - 1, k0 + 3)];
  const len = M.hypot(b.x - a.x, b.y - a.y) || 1;
  const u: P2 = [(b.x - a.x) / len, (b.y - a.y) / len];
  let v: P2 = [-u[1], u[0]];
  const o: P2 = [main[k0].x, main[k0].y];
  if ((centre.x - o[0]) * v[0] + (centre.y - o[1]) * v[1] < 0) v = [-v[0], -v[1]];
  const rect = (s0: number, s1: number, t0: number, t1: number): Ring => [
    [o[0] + u[0] * s0 + v[0] * t0, o[1] + u[1] * s0 + v[1] * t0],
    [o[0] + u[0] * s1 + v[0] * t0, o[1] + u[1] * s1 + v[1] * t0],
    [o[0] + u[0] * s1 + v[0] * t1, o[1] + u[1] * s1 + v[1] * t1],
    [o[0] + u[0] * s0 + v[0] * t1, o[1] + u[1] * s0 + v[1] * t1],
  ];
  const ccw = (r: Ring) => (orient(r) > 0 ? r : [...r].reverse());
  return {
    centre: o,
    dir: u,
    // Platform edge 1.6 m from the track centre (AREMA clearance for a low-level platform).
    platform: ccw(rect(-100, 100, 2.4, 9)),
    building: ccw(euro ? rect(-13, 13, 10, 25) : rect(-15, 15, 13, 25)),
    plaza: ccw(rect(-110, 110, 0, STATION_PLAZA_DEPTH_M)),
    ...(euro ? {
      across: [ccw(rect(-100, 100, -9, -2.4))],
      wings: [ccw(rect(-42, -13, 11.5, 23)), ccw(rect(13, 42, 11.5, 23))],
      roofs: [ccw(rect(-70, 70, 3.2, 8.4)), ccw(rect(-70, 70, -8.4, -3.2))],
    } : {}),
  };
}

function orient(r: Ring): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}

/** A line beside the track from one of its points to another, `off` metres to its left. */
const band = (main: RailPoint[], from: number, to: number, off: number): Ring =>
  main.slice(from, to + 1).map((p, j) => { const n = normalAt(main, from + j); return [p.x + n[0] * off, p.y + n[1] * off]; });

/** A yard keeps this far from the extra centres of a town, m. */
const YARD_FROM_CENTRE_M = 450;

/** Whether any road runs through the yard. */
export function crossesYard(g: RoadGraph, yard: Ring): boolean {
  const xs = yard.map((p) => p[0]), ys = yard.map((p) => p[1]);
  return g.edgesNear(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)).some((k) => {
    const a = g.nodes[g.edges[k].a], b = g.nodes[g.edges[k].b];
    return pointInRing([a.x, a.y], yard) || pointInRing([b.x, b.y], yard) || yard.some((p, i) => { const q = yard[(i + 1) % yard.length]; return !!segIntersect(a, b, { x: p[0], y: p[1] }, { x: q[0], y: q[1] }); });
  });
}

/** The freight yard between two road crossings, so that no street runs over its tracks: as long as
 * the longest gap allows, and none where every gap is shorter than 300 m. */
export function yardOffRoads(rail: Rail, g: RoadGraph, centres: Pt[], avoid: (Ring | undefined)[], W: number, H: number, rng: Rng): { sidings: P2[][]; yard: Ring | null } {
  const centre = centres[0];
  const clear = (yard: Ring) => !crossesYard(g, yard) && !centres.slice(1).some((c) => yard.some((p) => M.hypot(p[0] - c.x, p[1] - c.y) < YARD_FROM_CENTRE_M)) && !avoid.some((r) => r && (r.some((p) => pointInRing(p, yard)) || yard.some((p) => pointInRing(p, r))));
  const c = rail.station?.centre ?? [centre.x, centre.y];
  for (const lengthM of [600, 450, 320]) {
    const out = buildYard(rail.main, { x: c[0], y: c[1] }, centre, W, H, rng, lengthM, clear);
    if (out.yard) return out;
  }
  return { sidings: [], yard: null };
}

/** Freight yard: 3 to 5 parallel tracks about 600 m long on a straight, flat stretch away from
 * downtown, with the ladder tracks easing in over 100 m at each end. */
function buildYard(main: RailPoint[], site: Pt, centre: Pt, W: number, H: number, rng: Rng, lengthM = 600, clear: (yard: Ring) => boolean = () => true): { sidings: P2[][]; yard: Ring | null } {
  const lenPts = Math.round(lengthM / RAIL_STEP_M);
  let best = -1, bestScore = Infinity;
  for (let k = 0; k + lenPts < main.length; k += 3) {
    const a = main[k], b = main[k + lenPts];
    const mid = main[k + (lenPts >> 1)];
    const dStation = M.hypot(mid.x - site.x, mid.y - site.y);
    const dCentre = M.hypot(mid.x - centre.x, mid.y - centre.y);
    if (dStation < 900 || dCentre < 1100) continue;
    if (Math.min(a.x, b.x, a.y, b.y) < 150 || Math.max(a.x, b.x) > W - 150 || Math.max(a.y, b.y) > H - 150) continue;
    const chord = M.hypot(b.x - a.x, b.y - a.y);
    let ok = chord > lenPts * RAIL_STEP_M * 0.995; // nearly straight (chord / arc)
    let rise = 0;
    for (let j = k; j < k + lenPts && ok; j++) {
      if (main[j].bridge) ok = false;
      rise = Math.max(rise, Math.abs(main[j].z - a.z));
    }
    if (!ok || rise > 4) continue;
    const score = Math.abs(dCentre - 2200) / 1000 + rise / 4 + rng.next() * 0.3;
    // (Room for five tracks on either side.)
    if (score < bestScore && clear([...band(main, k, k + lenPts, 34), ...band(main, k, k + lenPts, -34).reverse()])) { bestScore = score; best = k; }
  }
  if (best < 0) return { sidings: [], yard: null };
  const n = 3 + Math.floor(rng.next() * 3);
  const side = rng.next() < 0.5 ? 1 : -1;
  const pts = main.slice(best, best + lenPts + 1);
  const ease = Math.round(100 / RAIL_STEP_M);
  const sidings: P2[][] = [];
  for (let s = 1; s <= n; s++) {
    const off = side * s * SIDING_SPACING_M;
    sidings.push(pts.map((p, j) => {
      const e = Math.min(1, j / ease, (pts.length - 1 - j) / ease);
      const nv = normalAt(main, best + j);
      return [p.x + nv[0] * off * e, p.y + nv[1] * off * e] as P2;
    }));
  }
  const outer = (n + 1.6) * SIDING_SPACING_M * side, inner = -8 * side;
  const left: P2[] = [], right: P2[] = [];
  pts.forEach((p, j) => {
    const nv = normalAt(main, best + j);
    left.push([p.x + nv[0] * outer, p.y + nv[1] * outer]);
    right.push([p.x + nv[0] * inner, p.y + nv[1] * inner]);
  });
  let yard: Ring = [...right, ...left.reverse()];
  if (orient(yard) < 0) yard = yard.reverse();
  return { sidings, yard };
}

/** Rail segments as point pairs, for keeping local streets off the tracks. */
export function railSegments(rail: Rail): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  for (let k = 0; k < rail.main.length - 1; k++) out.push([rail.main[k], rail.main[k + 1]]);
  return out;
}

/** Right-of-way polygons in chunks of about 200 m (adjacent chunks share their joining edge). */
export function corridorChunks(track: Pt[], hw: number): Ring[] {
  const out: Ring[] = [];
  // The right-of-way runs on past each end of the track (square caps), so where the line leaves
  // the map no sliver of lot land is left between the end of the corridor and the edge.
  const line = track.length < 2 ? track : [extend(track[0], track[1], hw), ...track, extend(track[track.length - 1], track[track.length - 2], hw)];
  const chunk = 10;
  for (let s = 0; s < line.length - 1; s += chunk) {
    const e = Math.min(line.length - 1, s + chunk);
    const left: P2[] = [], right: P2[] = [];
    for (let k = s; k <= e; k++) {
      const nv = normalAt(line, k);
      left.push([line[k].x + nv[0] * hw, line[k].y + nv[1] * hw]);
      right.push([line[k].x - nv[0] * hw, line[k].y - nv[1] * hw]);
    }
    let r: Ring = [...right, ...left.reverse()];
    if (orient(r) < 0) r = r.reverse();
    out.push(r);
  }
  return out;
}

/** The point `by` metres beyond `end`, continuing the direction from `prev` to `end`. */
function extend(end: Pt, prev: Pt, by: number): Pt {
  const dx = end.x - prev.x, dy = end.y - prev.y, l = M.hypot(dx, dy) || 1;
  return { x: end.x + (dx / l) * by, y: end.y + (dy / l) * by };
}

/** Candidate lines for the streets alongside the tracks, one on each side of the main line. On the
 * station side the street swings out around the forecourt so the depot fronts it, easing back over
 * 100 m beyond each end of the forecourt. Bridges are left out (the street stops at the bank). */
export function frontageLines(rail: Rail): Pt[][] {
  const m = rail.main;
  if (m.length < 2) return [];
  const st = rail.station;
  const out: Pt[][] = [];
  for (const side of [1, -1]) {
    let run: Pt[] = [];
    for (let k = 0; k < m.length; k++) {
      if (m[k].bridge || (k > 0 && m[k - 1].bridge)) {
        if (run.length > 1) out.push(run);
        run = [];
        continue;
      }
      const [nx, ny] = normalAt(m, k);
      let off = FRONTAGE_OFFSET_M;
      if (st) {
        const s = (m[k].x - st.centre[0]) * st.dir[0] + (m[k].y - st.centre[1]) * st.dir[1];
        const v: P2 = [-st.dir[1], st.dir[0]];
        const plazaSide = Math.sign((st.building[0][0] - st.centre[0]) * v[0] + (st.building[0][1] - st.centre[1]) * v[1]);
        const thisSide = Math.sign(nx * v[0] + ny * v[1]) * side;
        if (thisSide === plazaSide) {
          const near = STATION_PLAZA_DEPTH_M + 9;
          const u = Math.min(1, Math.max(0, (Math.abs(s) - 110) / 100));
          off = near + (FRONTAGE_OFFSET_M - near) * u;
        }
      }
      run.push({ x: m[k].x + nx * off * side, y: m[k].y + ny * off * side });
    }
    if (run.length > 1) out.push(run);
  }
  return out;
}
