/**
 * University campus: a superblock between arterials, 1 to 2.5 km from downtown, held out of the
 * street grid and laid out as American campuses are. A lawn quad is lined with academic halls,
 * with the library at its head, a bell tower and the student union at its foot. Walks run round
 * and across the quad. Residence halls stand beyond the core, and athletics (a 400 m track round
 * a football field with a grandstand, and practice fields) sit at the far end. A campus drive
 * crosses between the academic core and the rest, and surface car parks sit along the edges.
 *
 * Sizes: a town of 50,000 gets about 40 ha (a regional state university of 10,000 to 15,000
 * students); 100,000 gets about 80 ha. Halls are 16 to 20 m deep (daylight to the middle of each
 * room), 3 to 5 floors of 4.2 m; dorm bars 14 to 15 m deep, 5 to 8 floors of 3.2 m.
 */

import * as clip from "../clip";
import type { Polygon } from "../clip";
import { allows, type CityParams } from "../../params";
import { insideWithMargin, pointInRing, type Building } from "../buildings";
import type { DensityField } from "../density";
import type { Rng } from "../rng";
import type { Terrain } from "../terrain";
import { WATER } from "../terrain";
import { ZONE, type Zoning } from "../zoning";
import type { RoadGraph } from "../roads/graph";
import { extractFaces } from "../roads/faces";
import { specsOf } from "../roads/classes";
import { cellIndex, heightAt } from "../roads/field";
import { disc, distToSegment, obb, openRing, ringArea, ringCentroid, strip, type P2, type Ring } from "../geom";
import type { Tree } from "./parks";
import { M } from "../dmath";

export const CAMPUS_MIN_POPULATION = 25_000;
/** Campus land per resident of the town, m² (50,000 people: 40 ha). */
const CAMPUS_M2_PER_PERSON = 8;
const CAMPUS_MAX_M2 = 800_000;
/** Distance from downtown, m. */
const CAMPUS_NEAR_M = 700, CAMPUS_FAR_M = 2800, CAMPUS_TARGET_M = 1500;
/** Students per dorm bed: about a quarter live on campus. Floor area per bed, m². */
const DORM_M2_PER_BED = 30;
const HALL_FLOOR_M = 4.2, DORM_FLOOR_M = 3.2;
/** 400 m track: 84.39 m straights, 36.5 m inner radius, 8 lanes of 1.22 m. */
export const TRACK_STRAIGHT_M = 84.39, TRACK_R_M = 36.5, TRACK_LANES_M = 8 * 1.22;

export type CampusGroundKind = "lawn" | "quad" | "walk" | "track" | "field" | "pitch" | "parking";

export interface CampusGround {
  ring: Ring;
  kind: CampusGroundKind;
  /** Long axis of a field or pitch, or the aisle direction of a car park (unit). */
  dir?: P2;
}

export interface Campus {
  /** The campus land, inside the arterials' rights-of-way. */
  site: Ring;
  /** Main axis of the layout (unit). */
  dir: P2;
  ground: CampusGround[];
  /** Footpaths, as polylines (3 to 5 m wide). */
  walks: { path: P2[]; widthM: number }[];
  /** The campus drive, from one street to another (empty when the campus is too small). */
  drive: P2[];
  buildings: Building[];
  trees: Tree[];
  /** Where the name goes: the middle of the quad. */
  x: number;
  y: number;
  /** Beds in the residence halls (part of the population). */
  beds: number;
}

/** Target campus area for a population, m². */
export function campusAreaM2(population: number): number {
  return Math.min(CAMPUS_MAX_M2, population * CAMPUS_M2_PER_PERSON);
}

export const HOME_ZONES = new Set<number>([ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.mixed, ZONE.commercial]);

/** Picks the campus site: a face of the arterial network of about the right size and distance
 * from downtown, on dry, fairly level land that zoning gave to homes and shops. A face much
 * larger than needed is cut across its long axis, keeping the end nearer downtown. */
export function siteCampus(
  primary: RoadGraph, t: Terrain, z: Zoning, d: DensityField, params: CityParams, rng: Rng,
  avoid: (x: number, y: number) => boolean = () => false,
): Ring | null {
  if (params.population < CAMPUS_MIN_POPULATION || !allows(params, "campus")) return null;
  const target = campusAreaM2(params.population);
  const centre = d.centres[0];
  const edgeOf = primaryEdgeIndex(primary);
  let best: { ring: Ring; score: number } | null = null;
  for (const f of extractFaces(primary)) {
    if (f.area < target * 0.8 || f.area > target * 8) continue;
    let land = faceLand(primary, f.nodes, edgeOf);
    if (!land) continue;
    if (ringArea(land) < target * 0.75) continue;
    if (ringArea(land) > target * 1.5) {
      const trimmed = trimTo(land, target, [centre.x, centre.y]);
      if (!trimmed) continue;
      land = trimmed;
    }
    const [cx, cy] = ringCentroid(land);
    const dist = M.hypot(cx - centre.x, cy - centre.y);
    if (dist < CAMPUS_NEAR_M || dist > CAMPUS_FAR_M) continue;
    const o = obb(land);
    if (o.short < 220) continue;
    // Sample the land on a 25 m grid.
    let n = 0, home = 0, bad = 0, hMin = Infinity, hMax = -Infinity;
    const xs = land.map((p) => p[0]), ys = land.map((p) => p[1]);
    for (let y = Math.min(...ys); y < Math.max(...ys); y += 25) {
      for (let x = Math.min(...xs); x < Math.max(...xs); x += 25) {
        if (!pointInRing([x, y], land)) continue;
        n++;
        const k = cellIndex(t, x, y);
        if (t.water[k] !== WATER.land || avoid(x, y)) { bad++; continue; }
        const zz = z.zone[k];
        if (HOME_ZONES.has(zz)) home++;
        else if (zz !== ZONE.park) bad++;
        const h = heightAt(t, x, y);
        hMin = Math.min(hMin, h);
        hMax = Math.max(hMax, h);
      }
    }
    if (!n || bad > 0 || home / n < 0.6 || hMax - hMin > 24) continue;
    const score = Math.abs(dist - CAMPUS_TARGET_M) / CAMPUS_TARGET_M + 0.6 * Math.abs(ringArea(land) / target - 1) + 0.3 * (o.long / o.short - 1) + rng.range(0, 0.15)
      // Land partly zoned for something else serves only where no site among homes is left.
      + (home / n < 0.8 ? 10 : 0);
    if (!best || score < best.score) best = { ring: land, score };
  }
  return best?.ring ?? null;
}

/** Index of the primary network's edges by their end nodes. */
export function primaryEdgeIndex(primary: RoadGraph): Map<string, number> {
  const edgeOf = new Map<string, number>();
  primary.edges.forEach((e, k) => edgeOf.set(e.a < e.b ? `${e.a},${e.b}` : `${e.b},${e.a}`, k));
  return edgeOf;
}

/** The land of a face of the arterial network inside the roads' rights-of-way (its biggest
 * piece, counter-clockwise), or null where a ramp bounds it or nothing is left. */
export function faceLand(primary: RoadGraph, nodes: number[], edgeOf: Map<string, number>): Ring | null {
  const P = (n: number): P2 => [primary.nodes[n].x, primary.nodes[n].y];
  const ks = nodes.map((a, i) => edgeOf.get(a < nodes[(i + 1) % nodes.length] ? `${a},${nodes[(i + 1) % nodes.length]}` : `${nodes[(i + 1) % nodes.length]},${a}`));
  if (ks.some((k) => k === undefined || primary.edges[k].cls === "ramp")) return null;
  // Land inside the rights-of-way.
  const hw = (k: number) => specsOf(primary)[primary.edges[k].cls].rightOfWayM / 2 + 2;
  const cut: Polygon[] = ks.map((k) => {
    const e = primary.edges[k!];
    return [closed(strip(P(e.a), P(e.b), hw(k!)))];
  });
  // Round each corner too, or slivers of land reach between the strips into the junction.
  nodes.forEach((nd, i) => cut.push([closed(disc(P(nd), Math.max(hw(ks[i]!), hw(ks[(i + nodes.length - 1) % nodes.length]!)), 12))]));
  try {
    const mp = clip.difference([closed(nodes.map(P))], ...cut);
    const biggest = mp.map((poly) => openRing(poly[0] as Ring)).sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)))[0];
    if (!biggest) return null;
    return simplify(ringArea(biggest) < 0 ? [...biggest].reverse() : biggest);
  } catch {
    return null;
  }
}

/** Cuts a ring across its long axis to about `area`, keeping the end nearer `toward`. */
export function trimTo(r: Ring, area: number, toward: P2): Ring | null {
  const o = obb(r);
  let u = o.u;
  const c = o.centre;
  if ((toward[0] - c[0]) * u[0] + (toward[1] - c[1]) * u[1] < 0) u = [-u[0], -u[1]];
  // Keep (p − c)·u ≥ s; find s by bisection.
  const keep = (s: number): Ring | null => {
    const big = 1e5, n: P2 = [-u[1], u[0]];
    const at = (a: number, b: number): P2 => [c[0] + u[0] * a + n[0] * b, c[1] + u[1] * a + n[1] * b];
    const half: Ring = [at(s, -big), at(big, -big), at(big, big), at(s, big)];
    const mp = clip.intersection([closed(r)], [closed(half)]);
    const biggest = mp.map((poly) => openRing(poly[0] as Ring)).sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)))[0];
    if (!biggest) return null;
    return ringArea(biggest) < 0 ? [...biggest].reverse() : biggest;
  };
  let lo = -o.long / 2, hi = o.long / 2;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2, k = keep(mid);
    if (k && ringArea(k) > area) lo = mid;
    else hi = mid;
  }
  return keep(lo);
}

/* ---------------- Layout ---------------- */

interface Box { s0: number; s1: number; t0: number; t1: number }

/** Lays out the campus inside its site. `toward` is downtown (the quad's head faces it). */
export function layOutCampus(site: Ring, toward: P2, population: number, rng: Rng): Campus {
  const o = obb(site);
  let u = o.u;
  if ((toward[0] - o.centre[0]) * u[0] + (toward[1] - o.centre[1]) * u[1] < 0) u = [-u[0], -u[1]];
  const n: P2 = [-u[1], u[0]];
  const c = o.centre;
  const at = (s: number, tt: number): P2 => [c[0] + u[0] * s + n[0] * tt, c[1] + u[1] * s + n[1] * tt];
  const ring = (b: Box): Ring => [at(b.s0, b.t0), at(b.s1, b.t0), at(b.s1, b.t1), at(b.s0, b.t1)];
  const toFrame = (p: P2): [number, number] => [(p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1], (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1]];

  const placed: Box[] = [];
  const clear = (b: Box, gap: number) => placed.every((q) => b.s1 + gap <= q.s0 || q.s1 + gap <= b.s0 || b.t1 + gap <= q.t0 || q.t1 + gap <= b.t0);
  const fits = (b: Box, margin: number, gap: number) => clear(b, gap) && insideWithMargin(ring(b), site, margin);
  const box = (sc: number, tc: number, ls: number, lt: number): Box => ({ s0: sc - ls / 2, s1: sc + ls / 2, t0: tc - lt / 2, t1: tc + lt / 2 });

  const buildings: Building[] = [];
  const ground: CampusGround[] = [{ ring: site, kind: "lawn" }];
  const walks: Campus["walks"] = [];
  const doors: P2[] = []; // where each building's walk starts, joined to the walk network later
  const base = { residents: 0, parcel: -1, zone: ZONE.campus };
  const add = (b: Box, kind: Building["kind"], floors: number, floorM: number, extra: Partial<Building> = {}) => {
    const outer = ring(b);
    buildings.push({ ...base, outer, kind, roof: "flat", floors, heightM: floors * floorM + 1, footprintM2: Math.abs(ringArea(outer)), ...extra });
    placed.push(b);
  };

  // 1. The quad, as near the middle as fits with room for a ring of halls.
  const Lq = Math.max(110, Math.min(190, 0.3 * o.long)), Wq = Math.max(50, Math.min(80, 0.45 * Lq));
  let quad: Box | null = null;
  for (const ds of [0.15, 0.1, 0.2, 0.05, 0.25, 0, -0.05, -0.1]) {
    for (const dt of [0, 15, -15, 30, -30]) {
      const b = box(ds * o.long, dt, Lq, Wq);
      if (insideWithMargin(ring(b), site, 45)) { quad = b; break; }
    }
    if (quad) break;
  }
  if (!quad) quad = box(0, 0, Lq * 0.7, Wq * 0.8);
  const sq = (quad.s0 + quad.s1) / 2, tq = (quad.t0 + quad.t1) / 2;
  ground.push({ ring: ring(quad), kind: "quad" });
  placed.push({ s0: quad.s0 + 2, s1: quad.s1 - 2, t0: quad.t0 + 2, t1: quad.t1 - 2 });

  // 2. Library at the head, bell tower beside it, student union at the foot.
  const lib = { s0: quad.s1 + 10, s1: quad.s1 + 10 + 32, t0: tq - 30, t1: tq + 30 };
  if (fits(lib, 6, 6)) { add(lib, "college", 4, HALL_FLOOR_M); doors.push(at(lib.s0, tq)); }
  const tower = box(quad.s1 - 6, quad.t1 + 9, 8, 8);
  if (fits(tower, 6, 3)) add(tower, "college", 8, HALL_FLOOR_M, { roof: "hip", pitch: 4, heightM: 42 }); // a campanile: tall rooms, a belfry
  const union = { s0: quad.s0 - 10 - 26, s1: quad.s0 - 10, t0: tq - 28, t1: tq + 28 };
  if (fits(union, 6, 6)) { add(union, "college", 3, HALL_FLOOR_M); doors.push(at(union.s1, tq)); }

  // 3. Halls along both long sides of the quad, a walk between each pair, in up to three rows.
  const hallsOnSide = (row: number, side: 1 | -1) => {
    const depth = rng.range(16, 20);
    const t0 = side > 0 ? quad!.t1 + 10 + row * (20 + 24) : quad!.t0 - 10 - row * (20 + 24) - depth;
    const span = quad!.s1 - quad!.s0 + (row > 0 ? 60 : 0);
    let s = sq - span / 2;
    while (s < sq + span / 2 - 30) {
      const L = rng.range(40, 62);
      const b: Box = { s0: s, s1: Math.min(s + L, sq + span / 2), t0, t1: t0 + depth };
      // Leave the cross walk through the middle of the quad open.
      if (b.s0 < sq + 8 && b.s1 > sq - 8) { s = sq + 8; continue; }
      if (b.s1 - b.s0 >= 30 && fits(b, 6, 8)) {
        add(b, "college", rng.int(3, 5), HALL_FLOOR_M);
        doors.push(at((b.s0 + b.s1) / 2, side > 0 ? b.t0 : b.t1));
      }
      s = b.s1 + 14;
    }
  };
  for (const row of [0, 1]) for (const side of [1, -1] as const) hallsOnSide(row, side);

  // 4. Campus drive across the site, between the academic core and the rest.
  const xs = placed.map((b) => b.s0);
  const coreS0 = Math.min(...xs);
  const frame = site.map(toFrame);
  const sMin = Math.min(...frame.map((p) => p[0])), sMax = Math.max(...frame.map((p) => p[0]));
  const tMin = Math.min(...frame.map((p) => p[1])), tMax = Math.max(...frame.map((p) => p[1]));
  let drive: P2[] = [];
  const sd = coreS0 - 30;
  if (sd - sMin > 200) {
    const bend = rng.range(-12, 12);
    const pts: { x: number; y: number }[] = [];
    for (let k = 0; k <= 8; k++) {
      const tt = tMin - 40 + (k / 8) * (tMax - tMin + 80);
      const s = sd + bend * M.sin((k / 8) * Math.PI);
      const p = at(s, tt);
      pts.push({ x: p[0], y: p[1] });
    }
    drive = pts.map((p) => [p.x, p.y] as P2);
    placed.push({ s0: sd - 14 - Math.abs(bend), s1: sd + 14 + Math.abs(bend), t0: tMin - 50, t1: tMax + 50 });
  }

  // 5. Athletics at the far end: the track and football field with a grandstand, then practice
  // fields.
  const trackL = TRACK_STRAIGHT_M + 2 * (TRACK_R_M + TRACK_LANES_M), trackW = 2 * (TRACK_R_M + TRACK_LANES_M);
  let trackPlaced = false;
  for (let s = sMin + trackL / 2 + 8; s < sMax - trackL / 2 && !trackPlaced; s += 15) {
    for (const tt of [0, 30, -30, 60, -60, 90, -90]) {
      const b = box(s, tt, trackL + 10, trackW + 34);
      if (!fits(b, 4, 10)) continue;
      const tc = tt - 12; // the grandstand takes the far side of the box
      const tr = box(s, tc, trackL, trackW);
      ground.push({ ring: oval(at, s, tc, TRACK_STRAIGHT_M / 2, TRACK_R_M + TRACK_LANES_M), kind: "track", dir: u });
      ground.push({ ring: oval(at, s, tc, TRACK_STRAIGHT_M / 2, TRACK_R_M), kind: "field", dir: u });
      void tr;
      placed.push(b);
      buildings.push({ ...base, outer: ring({ s0: s - 50, s1: s + 50, t0: tc + trackW / 2 + 4, t1: tc + trackW / 2 + 18 }), kind: "college", roof: "flat", floors: 2, heightM: 10, footprintM2: 1400 });
      trackPlaced = true;
      break;
    }
  }
  let pitches = 0;
  for (let s = sMin + 60; s < sMax - 60 && pitches < 2; s += 20) {
    for (const tt of [tMin + 45, tMax - 45, 0]) {
      const b = box(s, tt, 116, 78);
      if (!fits(b, 4, 8)) continue;
      ground.push({ ring: ring(box(s, tt, 105, 68)), kind: "pitch", dir: u });
      placed.push(b);
      pitches++;
      break;
    }
  }

  // 6. Car parks along the edges: about one per 20,000 people.
  const lots = Math.max(2, Math.round(population / 20_000));
  let parked = 0;
  for (let k = 0; k < 400 && parked < lots; k++) {
    const s = rng.range(sMin, sMax), tt = rng.range(tMin, tMax);
    const b = box(s, tt, 80, 55);
    if (!fits(b, 3, 10)) continue;
    // Only by the edge: within 20 m of the site boundary.
    const r = ring(b);
    if (!r.some((p) => site.some((a, i) => distToSegment(p, a, site[(i + 1) % site.length]) < 20))) continue;
    ground.push({ ring: r, kind: "parking", dir: u });
    placed.push(b);
    parked++;
  }

  // 7. More academic halls round the core where room is left, up to about one per 1,800 people.
  const slots: { s: number; t: number }[] = [];
  for (let s = sMin; s < sMax; s += 18) for (let tt = tMin; tt < tMax; tt += 18) slots.push({ s, t: tt });
  const byDist = (o: { s: number; t: number }) => [...slots].sort((p, q) => M.hypot(p.s - o.s, p.t - o.t) - M.hypot(q.s - o.s, q.t - o.t));
  const wantHalls = Math.round(population / 1800);
  let halls = buildings.filter((b) => b.kind === "college").length;
  for (const sl of byDist({ s: sq, t: tq })) {
    if (halls >= wantHalls) break;
    if (M.hypot(sl.s - sq, sl.t - tq) > 320) break;
    const L = rng.range(36, 60), D = rng.range(16, 20);
    const b = box(sl.s, sl.t, L, D);
    if (!fits(b, 8, 14)) continue;
    add(b, "college", rng.int(2, 4), HALL_FLOOR_M);
    doors.push(at(sl.s, b.t0));
    halls++;
  }

  // 8. Residence halls: bars 14 to 15 m deep, some turned to make courtyards, grouped in a
  // residential quarter beyond the drive (or at the far end of the campus from the quad).
  const beds = Math.round(population * 0.25 * 0.25);
  let housed = 0;
  const anchor = drive.length ? { s: (sMin + sd) / 2, t: 0 } : (() => {
    const far = [...slots].filter((sl) => insideWithMargin([at(sl.s, sl.t)], site, 30)).sort((p, q) => M.hypot(q.s - sq, q.t - tq) - M.hypot(p.s - sq, p.t - tq))[0];
    return far ?? { s: sMin, t: 0 };
  })();
  for (const sl of byDist(anchor)) {
    if (housed >= beds) break;
    const L = rng.range(45, 70), D = rng.range(14, 15);
    const turn = rng.next() < 0.35;
    const b = turn ? box(sl.s, sl.t, D, L) : box(sl.s, sl.t, L, D);
    if (!fits(b, 8, 20)) continue;
    const floors = rng.int(5, 8);
    const cap = Math.round((L * D * floors) / DORM_M2_PER_BED);
    add(b, "dorm", floors, DORM_FLOOR_M, { residents: cap });
    doors.push(turn ? at(b.s0, sl.t) : at(sl.s, b.t0));
    housed += cap;
  }

  // 9. Walks: round the quad, its diagonals and the cross walk, then a walk from each door to the
  // nearest point of the network.
  const qr = ring(quad);
  walks.push({ path: [...qr, qr[0]], widthM: 5 });
  walks.push({ path: [qr[0], qr[2]], widthM: 4 }, { path: [qr[1], qr[3]], widthM: 4 });
  const cross: [P2, P2] = [at(sq, tMin - 10), at(sq, tMax + 10)];
  const crossIn = clipPath(cross, site);
  if (crossIn) walks.push({ path: crossIn, widthM: 5 });
  walks.push({ path: [at(quad.s1, tq), at(quad.s1 + 10, tq)], widthM: 5 }, { path: [at(quad.s0 - 10, tq), at(quad.s0, tq)], widthM: 5 });
  const net = () => walks.flatMap((w) => w.path.slice(0, -1).map((p, i) => [p, w.path[i + 1]] as [P2, P2]));
  for (const d of doors) {
    let best: P2 | null = null, bd = Infinity;
    for (const [a, b] of net()) {
      const q = nearestOn(d, a, b);
      const dd = M.hypot(q[0] - d[0], q[1] - d[1]);
      if (dd < bd) { bd = dd; best = q; }
    }
    if (best && bd > 1 && bd < 140 && !crossesBuilding(d, best, buildings)) walks.push({ path: [d, best], widthM: 3 });
  }

  // 10. Trees: rows along the quad's long sides, and loose groups on the open lawn.
  const trees: Tree[] = [];
  for (const tt of [quad.t0 + 4, quad.t1 - 4]) {
    for (let s = quad.s0 + 8; s <= quad.s1 - 8; s += 11) {
      const p = at(s, tt);
      trees.push({ x: p[0], y: p[1], r: rng.range(3.5, 4.5), h: rng.range(11, 15), kind: "deciduous" });
    }
  }
  const occupied = (p: P2, pad: number) =>
    buildings.some((b) => pointInRing(p, b.outer) || b.outer.some((a, i) => distToSegment(p, a, b.outer[(i + 1) % b.outer.length]) < pad))
    || ground.some((g) => g.kind !== "lawn" && pointInRing(p, g.ring))
    || walks.some((w) => w.path.slice(0, -1).some((a, i) => distToSegment(p, a, w.path[i + 1]) < w.widthM / 2 + 2.5))
    || drive.slice(0, -1).some((a, i) => distToSegment(p, a, drive[i + 1]) < 12);
  for (let k = 0; k < Math.abs(ringArea(site)) / 900; k++) {
    const p = at(rng.range(sMin, sMax), rng.range(tMin, tMax));
    if (!insideWithMargin([p], site, 6) || occupied(p, 6)) continue;
    trees.push({ x: p[0], y: p[1], r: rng.range(2.8, 4.2), h: rng.range(8, 14), kind: rng.next() < 0.2 ? "conifer" : "deciduous" });
  }

  const [lx, ly] = at(sq, tq);
  return { site, dir: u, ground, walks, drive, buildings, trees, x: lx, y: ly, beds: housed };
}

/** Running-track oval: straights of half-length `hs` along u, semicircles of radius `r`. */
export function oval(at: (s: number, t: number) => P2, sc: number, tc: number, hs: number, r: number): Ring {
  const out: Ring = [];
  const N = 16;
  for (let k = 0; k <= N; k++) {
    const a = -Math.PI / 2 + (k / N) * Math.PI;
    out.push(at(sc + hs + r * M.cos(a), tc + r * M.sin(a)));
  }
  for (let k = 0; k <= N; k++) {
    const a = Math.PI / 2 + (k / N) * Math.PI;
    out.push(at(sc - hs + r * M.cos(a), tc + r * M.sin(a)));
  }
  return out;
}

function nearestOn(p: P2, a: P2, b: P2): P2 {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  const k = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
  return [a[0] + k * dx, a[1] + k * dy];
}

/** The part of a straight path inside a ring (the longest piece), or null. */
function clipPath(path: [P2, P2], r: Ring): P2[] | null {
  const [a, b] = path;
  const N = 200;
  let best: [number, number] | null = null, start = -1;
  for (let k = 0; k <= N; k++) {
    const p: P2 = [a[0] + ((b[0] - a[0]) * k) / N, a[1] + ((b[1] - a[1]) * k) / N];
    const inside = insideWithMargin([p], r, 3);
    if (inside && start < 0) start = k;
    if ((!inside || k === N) && start >= 0) {
      const end = inside ? k : k - 1;
      if (!best || end - start > best[1] - best[0]) best = [start, end];
      start = -1;
    }
  }
  if (!best || best[1] - best[0] < 2) return null;
  const pt = (k: number): P2 => [a[0] + ((b[0] - a[0]) * k) / N, a[1] + ((b[1] - a[1]) * k) / N];
  return [pt(best[0]), pt(best[1])];
}

function crossesBuilding(a: P2, b: P2, buildings: Building[]): boolean {
  for (let k = 1; k < 10; k++) {
    const p: P2 = [a[0] + ((b[0] - a[0]) * k) / 10, a[1] + ((b[1] - a[1]) * k) / 10];
    if (buildings.some((bd) => pointInRing(p, bd.outer))) return true;
  }
  return false;
}

/** Drops points closer than 1 m to the previous one and points where the ring doubles back
 * (spikes of no width), so the site is a clean outline. */
export function simplify(r: Ring): Ring {
  let out = r;
  for (let pass = 0; pass < 4; pass++) {
    const next: Ring = [];
    for (let i = 0; i < out.length; i++) {
      const a = next.length ? next[next.length - 1] : out[(i + out.length - 1) % out.length], p = out[i], b = out[(i + 1) % out.length];
      if (M.hypot(p[0] - a[0], p[1] - a[1]) < 1) continue;
      const ux = p[0] - a[0], uy = p[1] - a[1], vx = b[0] - p[0], vy = b[1] - p[1];
      const cross = ux * vy - uy * vx, dot = ux * vx + uy * vy;
      if (Math.abs(cross) < 1e-6 * M.hypot(ux, uy) * M.hypot(vx, vy) + 1e-9 && dot < 0) continue; // spike
      next.push(p);
    }
    if (next.length === out.length) break;
    out = next;
  }
  return out;
}

export function closed(r: Ring): Ring {
  return [...r, r[0]];
}

/** Adds the campus drive to the street graph, from the first street it meets beyond the campus
 * at each end (or ending inside the campus where it meets none). Returns the drive as built. */
export function connectDrive(g: RoadGraph, campus: Campus): P2[] {
  const d = campus.drive;
  if (d.length < 2) return [];
  const inside = d.map((p) => pointInRing(p, campus.site));
  const first = inside.indexOf(true), last = inside.lastIndexOf(true);
  if (first < 0) return [];
  // Walk outward from the campus along the drive until it meets a street.
  const meet = (from: number, step: 1 | -1): P2 | null => {
    for (let k = from; k + step >= 0 && k + step < d.length; k += step) {
      const a = d[k], b = d[k + step];
      let best: P2 | null = null, bt = Infinity;
      for (const e of g.edgesNear(Math.min(a[0], b[0]) - 1, Math.min(a[1], b[1]) - 1, Math.max(a[0], b[0]) + 1, Math.max(a[1], b[1]) + 1)) {
        const ed = g.edges[e];
        if (ed.cls === "highway" || ed.cls === "ramp") continue;
        const C = g.nodes[ed.a], D = g.nodes[ed.b];
        const hit = segHit(a, b, [C.x, C.y], [D.x, D.y]);
        if (hit !== null && hit < bt) { bt = hit; best = [a[0] + (b[0] - a[0]) * hit, a[1] + (b[1] - a[1]) * hit]; }
      }
      if (best) return best;
    }
    return null;
  };
  let startPt = meet(first, -1);
  const endPt = meet(last, 1);
  const body = d.slice(first, last + 1);
  // Neither end of the planned drive meets a street (the road it was aimed at was not built): run
  // it from its nearer end to the closest street instead, or leave the campus without a drive
  // rather than an island of road.
  if (!startPt && !endPt) {
    let best: { p: P2; d: number; atStart: boolean } | null = null;
    for (const [end, atStart] of [[body[0], true], [body[body.length - 1], false]] as [P2, boolean][]) {
      const r = 600;
      for (const e of g.edgesNear(end[0] - r, end[1] - r, end[0] + r, end[1] + r)) {
        const ed = g.edges[e];
        if (ed.cls === "highway" || ed.cls === "ramp") continue;
        const C = g.nodes[ed.a], D = g.nodes[ed.b];
        const dx = D.x - C.x, dy = D.y - C.y, L2 = dx * dx + dy * dy;
        const u = L2 ? Math.max(0, Math.min(1, ((end[0] - C.x) * dx + (end[1] - C.y) * dy) / L2)) : 0;
        const q: P2 = [C.x + u * dx, C.y + u * dy];
        const dd = M.hypot(q[0] - end[0], q[1] - end[1]);
        if (dd >= r || (best && dd >= best.d)) continue;
        // It may not cross a highway to get there.
        const crosses = g.edgesNear(Math.min(q[0], end[0]), Math.min(q[1], end[1]), Math.max(q[0], end[0]), Math.max(q[1], end[1])).some((f) => {
          const fd = g.edges[f];
          return (fd.cls === "highway" || fd.cls === "ramp") && segHit(end, q, [g.nodes[fd.a].x, g.nodes[fd.a].y], [g.nodes[fd.b].x, g.nodes[fd.b].y]) !== null;
        });
        if (!crosses) best = { p: q, d: dd, atStart };
      }
    }
    if (!best) return [];
    if (!best.atStart) body.reverse();
    startPt = best.p;
  }
  const built: P2[] = [...(startPt ? [startPt] : []), ...body, ...(endPt ? [endPt] : [])];
  if (built.length < 2) return [];
  for (let k = 0; k < built.length - 1; k++) g.addSegment({ x: built[k][0], y: built[k][1] }, { x: built[k + 1][0], y: built[k + 1][1] }, "local");
  return built;
}

/** Parameter along ab where it crosses cd, or null. */
function segHit(a: P2, b: P2, c: P2, d: P2): number | null {
  const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

/** The campus edge as barrier lines for the street layout. */
export function campusBarriers(campus: Campus | null): [{ x: number; y: number }, { x: number; y: number }][] {
  if (!campus) return [];
  return campus.site.map((p, i) => {
    const q = campus.site[(i + 1) % campus.site.length];
    return [{ x: p[0], y: p[1] }, { x: q[0], y: q[1] }];
  });
}

/** The site grown by `m` metres all round: held out of the town's blocks, so no sliver of land is
 * left between the campus and the street. */
export function grownSite(site: Ring, m: number): Ring {
  const parts: Polygon[] = site.map((p, i) => [closed(strip(p, site[(i + 1) % site.length], m))]);
  for (const p of site) parts.push([closed(disc(p, m, 8))]);
  const u = clip.union([closed(site)], ...parts);
  const outer = u.map((poly) => openRing(poly[0] as Ring)).sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)))[0];
  return outer ?? site;
}

/** The campus trees that stand clear of every street's pavement (the drive as built, and any
 * street running close outside the campus edge). */
export function campusTrees(campus: Campus | null, g: RoadGraph): Tree[] {
  return campus ? treesClearOfStreets(campus.trees, g) : [];
}

/** The trees whose crowns stand clear of every street's pavement. */
export function treesClearOfStreets(trees: Tree[], g: RoadGraph): Tree[] {
  return trees.filter((tr) => g.edgesNear(tr.x - 30, tr.y - 30, tr.x + 30, tr.y + 30).every((e) => {
    const ed = g.edges[e], A = g.nodes[ed.a], B = g.nodes[ed.b];
    return distToSegment([tr.x, tr.y], [A.x, A.y], [B.x, B.y]) > specsOf(g)[ed.cls].pavementM / 2 + tr.r + 1;
  }));
}
