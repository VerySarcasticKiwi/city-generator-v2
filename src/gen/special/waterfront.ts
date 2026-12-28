/** Waterfronts: a paved promenade where downtown meets the water, sandy beaches along open sea
 * and lake shores, and a marina of docks and moored boats in coastal and lake towns. Riverside
 * footpaths in parks are laid out with the rest of the park (parks.ts).
 *
 * Water rings come from the traced outline (waterOutline.ts): outer rings run counter-clockwise
 * and islands clockwise, so the water is always on the left of each edge and the land on the
 * right. */

import * as clip from "../clip";
import type { MultiPolygon, Polygon } from "../clip";
import type { Rng } from "../rng";
import { Noise2D } from "../noise";
import { ZONE } from "../zoning";
import { disc, distToSegment, openRing, ringArea, ringCentroid, strip, type P2, type Ring } from "../geom";
import { M } from "../dmath";
import type { Tree } from "./parks";

export interface Promenade {
  ring: Ring;
  areaM2: number;
  /** The run of shore it follows, for the tree row and the railing (empty where another piece of the
   * same promenade has it). */
  shore: P2[];
  /** Mediterranean cities: it runs behind a beach, not along the water's edge. */
  seaside?: true;
}

export interface Beach {
  ring: Ring;
  holes: Ring[];
  areaM2: number;
  /** Length of waterline, m. */
  lengthM: number;
}

export interface Boat {
  x: number;
  y: number;
  /** Direction the bow points, radians. */
  heading: number;
  lengthM: number;
  beamM: number;
  sail: boolean;
}

export interface Marina {
  /** Where the main dock meets the shore. */
  x: number;
  y: number;
  /** Floating docks: the main walkways and their finger piers. */
  docks: Ring[];
  /** Rock breakwater sheltering the basin. */
  breakwater: Ring[];
  /** Mediterranean cities: the quay behind the docks, where the beach stops. */
  quay?: Ring[];
  boats: Boat[];
  berths: number;
}

export interface Waterfront {
  promenades: Promenade[];
  beaches: Beach[];
  /** Rocky shores (Mediterranean cities). */
  rocks?: Beach[];
  marina: Marina | null;
}

/** Promenade depth from the water's edge, m. */
export const PROMENADE_M = 14;
/** A promenade needs at least this much downtown shore in one run, m. */
const PROMENADE_MIN_RUN_M = 150;
const PROMENADE_ZONES = new Set<number>([ZONE.cbd, ZONE.mixed]);
/** What else has a promenade within this distance of the centre of an American town, m. */
const NEAR_CENTRE_M = 620;
const NEAR_ZONES = new Set<number>([ZONE.resHigh, ZONE.resLow, ZONE.commercial, ZONE.park]);
/** Beach width from the waterline varies between these, m. */
const BEACH_MIN_M = 16, BEACH_MAX_M = 38;
const BEACH_MIN_AREA_M2 = 2_500, ROCKS_MIN_AREA_M2 = 500;
/** No beach on built-up, industrial or port land. */
const NO_BEACH_ZONES = new Set<number>([ZONE.cbd, ZONE.industrial, ZONE.transport, ZONE.campus]);
/** Towns of this size or more on a coast or lake get a marina. */
export const MARINA_MIN_POPULATION = 15_000;
/** Marina basin: width along the shore and reach out from it, m. */
const BASIN_W = 190, BASIN_D = 150;
/** Depth of the quay behind it in a Mediterranean city, m. */
const MARINA_QUAY_M = 22;

interface Seg { a: P2; b: P2; land: P2; len: number }

/** The shore edges of each ring, with the unit normal pointing on to the land. Edges along the
 * map border are left out: the water carries on beyond the map there. */
function shoreRuns(rings: Ring[], w: number, h: number): Seg[][] {
  const e = 0.01;
  const border = (p: P2, q: P2) => (p[0] <= e && q[0] <= e) || (p[1] <= e && q[1] <= e) || (p[0] >= w - e && q[0] >= w - e) || (p[1] >= h - e && q[1] >= h - e);
  return rings.map((r) => {
    const out: Seg[] = [];
    for (let k = 0; k < r.length; k++) {
      const a = r[k], b = r[(k + 1) % r.length];
      const len = M.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6 || border(a, b)) { out.push({ a, b, land: [0, 0], len: 0 }); continue; }
      out.push({ a, b, land: [(b[1] - a[1]) / len, -(b[0] - a[0]) / len], len });
    }
    return out;
  });
}

/** Maximal cyclic runs of consecutive edges that pass the test. */
function runsWhere(segs: Seg[], ok: (s: Seg) => boolean): Seg[][] {
  const n = segs.length;
  const good = segs.map((s) => s.len > 0 && ok(s));
  const start = good.indexOf(false);
  if (start < 0) return good.length ? [segs] : [];
  const runs: Seg[][] = [];
  let cur: Seg[] = [];
  for (let i = 1; i <= n; i++) {
    const k = (start + i) % n;
    if (good[k]) cur.push(segs[k]);
    else if (cur.length) { runs.push(cur); cur = []; }
  }
  if (cur.length) runs.push(cur);
  return runs;
}

const along = (s: Seg, d: number): P2 => [(s.a[0] + s.b[0]) / 2 + s.land[0] * d, (s.a[1] + s.b[1]) / 2 + s.land[1] * d];

function band(run: Seg[], width: (s: Seg) => number): Polygon[] {
  const parts: Polygon[] = [];
  for (const s of run) {
    const hw = width(s);
    parts.push([closeRing(strip(s.a, s.b, hw))]);
    parts.push([closeRing(disc(s.b, hw, 10))]);
  }
  parts.push([closeRing(disc(run[0].a, width(run[0]), 10))]);
  return parts;
}

function closeRing(r: Ring): Ring {
  return [...r, r[0]];
}

function pieces(g: MultiPolygon, minArea: number): { ring: Ring; holes: Ring[]; areaM2: number }[] {
  const out: { ring: Ring; holes: Ring[]; areaM2: number }[] = [];
  for (const poly of g) {
    const ring = openRing(poly[0] as Ring);
    const holes = poly.slice(1).map((h) => openRing(h as Ring));
    const areaM2 = Math.abs(ringArea(ring)) - holes.reduce((s, q) => s + Math.abs(ringArea(q)), 0);
    if (ring.length >= 3 && areaM2 >= minArea) out.push({ ring, holes, areaM2 });
  }
  return out;
}

/** Promenades along downtown shores, worked out before the blocks so the blocks leave room for
 * them. `water` is the outline (outer ring then islands) of every river, lake and sea. `centre` is
 * the middle of an American town, whose shore nearby has one too, whatever is built behind it. */
export function sitePromenades(water: Polygon[], zoneAt: (x: number, y: number) => number, w: number, h: number, centre?: { x: number; y: number }): Promenade[] {
  const walk = (p: P2): boolean => {
    const z = zoneAt(p[0], p[1]);
    return PROMENADE_ZONES.has(z) || (!!centre && NEAR_ZONES.has(z) && M.hypot(p[0] - centre.x, p[1] - centre.y) < NEAR_CENTRE_M);
  };
  const out: Promenade[] = [];
  for (const poly of water) {
    for (const segs of shoreRuns(poly, w, h)) {
      for (const run of runsWhere(segs, (s) => walk(along(s, 8)))) {
        const len = run.reduce((t, s) => t + s.len, 0);
        if (len < PROMENADE_MIN_RUN_M) continue;
        const land = clip.difference(clip.union(...band(run, () => PROMENADE_M)), ...water.map((p) => p.map(closeRing)));
        for (const p of pieces(land, 800)) {
          out.push({ ring: p.ring, areaM2: p.areaM2, shore: [run[0].a, ...run.map((s) => s.b)] });
        }
      }
    }
  }
  return out;
}

/** A row of trees along each promenade, 5 m back from the water, every 12 m. */
export function promenadeTrees(proms: Promenade[]): Tree[] {
  const out: Tree[] = [];
  for (const p of proms) {
    let carry = 6;
    for (let k = 0; k + 1 < p.shore.length; k++) {
      const a = p.shore[k], b = p.shore[k + 1];
      const len = M.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      const nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len;
      for (let d = carry; d < len; d += 12) {
        const t = d / len;
        const x = a[0] + (b[0] - a[0]) * t + nx * 5, y = a[1] + (b[1] - a[1]) * t + ny * 5;
        out.push({ x, y, r: 3.2, h: 10, kind: "deciduous", species: k % 2 ? "linden" : "honey-locust" });
      }
      carry = 12 - ((len - carry) % 12);
    }
  }
  return out;
}

export interface BeachSiteApi {
  zoneAt: (x: number, y: number) => number;
  heightAt: (x: number, y: number) => number;
  /** Land already taken: blocks, rail, port and airport, the campus and golf course. */
  taken: Polygon[];
  /** Width of the beach where something else than chance sets it, given a point 20 m inland. */
  widthAt?: (x: number, y: number) => number | undefined;
  /** Which stretches to take, given a point on the shore, where sand and rock share it; `rock` takes
   * bluffs as well. */
  only?: (x: number, y: number) => boolean;
  rock?: true;
}

/** Sandy beaches (or rocky shores) along sea and lake shores outside the built-up area, on gentle ground. */
export function siteBeaches(sea: Polygon[], api: BeachSiteApi, w: number, h: number, rng: Rng): Beach[] {
  const noise = new Noise2D(rng);
  const width = (s: Seg) => {
    const m = along(s, 0), set = api.widthAt?.(...along(s, 20));
    if (set) return set;
    return BEACH_MIN_M + (BEACH_MAX_M - BEACH_MIN_M) * Math.min(1, Math.max(0, 0.5 + noise.fbm(m[0] / 300, m[1] / 300, 2)));
  };
  const out: Beach[] = [];
  for (const poly of sea) {
    for (const segs of shoreRuns(poly, w, h)) {
      const ok = (s: Seg) => {
        const p = along(s, 18);
        if (NO_BEACH_ZONES.has(api.zoneAt(p[0], p[1]))) return false;
        // Gentle ground only: no beach under a bluff.
        const gentle = Math.abs(api.heightAt(...along(s, 34)) - api.heightAt(...along(s, 4))) < 4;
        return api.only ? (gentle && api.only(...along(s, 0))) !== (api.rock ?? false) : gentle;
      };
      for (const run of runsWhere(segs, ok)) {
        if (run.reduce((t, s) => t + s.len, 0) < 80) continue;
        const parts = band(run, width);
        const [x0, y0, x1, y1] = boxOf(parts);
        const near = api.taken.filter((p) => overlaps(boxOf([p]), [x0, y0, x1, y1]));
        let sand: MultiPolygon;
        try {
          sand = clip.difference(clip.union(...parts), ...sea.map((p) => p.map(closeRing)), ...near);
        } catch {
          continue;
        }
        for (const p of pieces(sand, api.rock ? ROCKS_MIN_AREA_M2 : BEACH_MIN_AREA_M2)) {
          // Waterline length: the run's edges whose middle lies on this piece's boundary.
          let lengthM = 0;
          for (const s of run) {
            const m: P2 = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
            if (nearRing(m, p.ring, 0.6)) lengthM += s.len;
          }
          if (lengthM < 60) continue;
          out.push({ ring: p.ring, holes: p.holes, areaM2: p.areaM2, lengthM });
        }
      }
    }
  }
  return out;
}

/** The quay of a marina: the land behind its basin, a few metres deep. */
export function marinaQuay(m: Marina, sea: Polygon[], taken: Polygon[]): Ring[] {
  const hull = m.breakwater.flat(), c = ringCentroid(hull), dx = c[0] - m.x, dy = c[1] - m.y, l = M.hypot(dx, dy) || 1;
  const n: P2 = [dx / l, dy / l], u: P2 = [n[1], -n[0]], half = BASIN_W / 2 + 8;
  const at = (s: number, t: number): P2 => [m.x + u[0] * s + n[0] * t, m.y + u[1] * s + n[1] * t];
  const land = clip.difference([closeRing([at(-half, -MARINA_QUAY_M), at(half, -MARINA_QUAY_M), at(half, 45), at(-half, 45)])], ...sea.map((p) => p.map(closeRing)), ...taken);
  return pieces(land, 60).filter((p) => !p.holes.length).map((p) => p.ring);
}

export interface MarinaSiteApi {
  /** Water of the same kind (sea or lake) at a point. */
  isOpenWater: (x: number, y: number) => boolean;
  zoneAt: (x: number, y: number) => number;
  /** True where a bridge, pier or the port is in the way. */
  blocked: (box: Ring) => boolean;
  centre: P2;
}

/** A marina on the sea or lake shore closest to downtown where a sheltered basin fits. */
export function siteMarina(sea: Polygon[], api: MarinaSiteApi, w: number, h: number, rng: Rng): Marina | null {
  const sites: { s: Seg; d: number }[] = [];
  for (const poly of sea) for (const segs of shoreRuns(poly, w, h)) for (const s of segs) {
    if (s.len === 0) continue;
    const land = along(s, 25);
    const z = api.zoneAt(land[0], land[1]);
    if (z === ZONE.none || z === ZONE.rural || z === ZONE.industrial || z === ZONE.transport) continue;
    sites.push({ s, d: M.hypot(land[0] - api.centre[0], land[1] - api.centre[1]) });
  }
  sites.sort((p, q) => p.d - q.d);
  for (const { s } of sites.slice(0, 400)) {
    const o: P2 = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
    const n: P2 = [-s.land[0], -s.land[1]]; // out over the water
    const u: P2 = [n[1], -n[0]]; // along the shore
    const at = (x: number, y: number): P2 => [o[0] + u[0] * x + n[0] * y, o[1] + u[1] * x + n[1] * y];
    // The whole basin and a margin round it must be open water (the near edge starts a few
    // metres out, past the smoothed shoreline).
    let wet = true;
    for (let y = 12; y <= BASIN_D + 30 && wet; y += 10) for (let x = -BASIN_W / 2 - 20; x <= BASIN_W / 2 + 20; x += 10) {
      const p = at(x, y);
      if (!api.isOpenWater(p[0], p[1])) { wet = false; break; }
    }
    if (!wet) continue;
    const box = [at(-BASIN_W / 2 - 30, -40), at(BASIN_W / 2 + 30, -40), at(BASIN_W / 2 + 30, BASIN_D + 40), at(-BASIN_W / 2 - 30, BASIN_D + 40)];
    if (api.blocked(box)) continue;
    return layOutMarina(o, u, n, rng);
  }
  return null;
}

function layOutMarina(o: P2, u: P2, n: P2, rng: Rng): Marina {
  const at = (x: number, y: number): P2 => [o[0] + u[0] * x + n[0] * y, o[1] + u[1] * x + n[1] * y];
  const box = (x0: number, y0: number, x1: number, y1: number): Ring => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
  const docks: Ring[] = [];
  const boats: Boat[] = [];
  let berths = 0;
  const heading = (dx: number, dy: number) => M.atan2(u[1] * dx + n[1] * dy, u[0] * dx + n[0] * dy);
  // Two main docks run out from the shore, 3 m wide; finger piers 1.2 m wide every 11 m on both
  // sides, with a boat in most slips, bow in.
  const reach = BASIN_D - 30;
  for (const x of [-45, 45]) {
    docks.push(box(x - 1.5, -2, x + 1.5, reach));
    for (let y = 16; y <= reach - 4; y += 11) {
      for (const side of [-1, 1]) {
        const x0 = x + side * 1.5, x1 = x + side * 13.5;
        docks.push(box(Math.min(x0, x1), y - 0.6, Math.max(x0, x1), y + 0.6));
        for (const dy of [-5.5, 5.5]) {
          if (y + dy > reach - 2) continue;
          berths++;
          if (rng.next() > 0.82) continue;
          const len = rng.range(7, 13), beam = len * rng.range(0.3, 0.36);
          const cx = x + side * (1.5 + len / 2 + 0.6), cy = y + dy;
          const p = at(cx, cy);
          boats.push({ x: p[0], y: p[1], heading: heading(-side, 0), lengthM: len, beamM: beam, sail: rng.next() < 0.35 });
        }
      }
    }
  }
  // A T-head across the outer end of each main dock for bigger boats.
  for (const x of [-45, 45]) docks.push(box(x - 16, reach - 1.5, x + 16, reach + 1.5));
  // Breakwater: out from the shore beyond one end of the basin, then across its mouth, leaving a
  // 40 m entrance at the other end.
  const side = rng.next() < 0.5 ? 1 : -1;
  const xa = side * (BASIN_W / 2), xb = -side * (BASIN_W / 2 - 40);
  const bw: Polygon[] = [
    [closeRing(strip(at(xa, -4), at(xa, BASIN_D), 5))],
    [closeRing(strip(at(xa, BASIN_D), at(xb, BASIN_D), 5))],
    [closeRing(disc(at(xa, BASIN_D), 5, 10))],
    [closeRing(disc(at(xb, BASIN_D), 5, 10))],
  ];
  const breakwater = clip.union(...bw).map((p) => openRing(p[0] as Ring));
  const c = at(0, 0);
  return { x: c[0], y: c[1], docks, breakwater, boats, berths };
}

function boxOf(polys: Polygon[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p[0]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}

function overlaps(a: number[], b: number[]): boolean {
  return a[2] > b[0] && a[0] < b[2] && a[3] > b[1] && a[1] < b[3];
}

function nearRing(p: P2, r: Ring, eps: number): boolean {
  for (let i = 0; i < r.length; i++) if (distToSegment(p, r[i], r[(i + 1) % r.length]) < eps) return true;
  return false;
}

/** Where to put a waterfront's name. */
export function labelPoint(r: Ring): P2 {
  return ringCentroid(r);
}
