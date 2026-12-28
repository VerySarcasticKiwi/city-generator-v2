/** Parcels: blocks cut into lots by recursive oriented-bounding-box splitting (as in Vanegas et
 * al. 2012 and CityEngine), with zone rules for lot size.
 *
 * A piece is split across its long side, at a point that leaves a whole number of lots of the
 * zone's typical frontage on each side. A cut is only taken if every piece it makes keeps street
 * frontage and the zone's minimum area; otherwise the cross cut is tried, and if both fail the
 * piece stays one lot. Every parcel therefore touches a street. Lots run no deeper than the zone
 * allows from their street; land behind that, or too big to divide, stays vacant. */

import * as clip from "./clip";
import type { Polygon } from "./clip";
import type { Rng } from "./rng";
import type { Block } from "./blocks";
import { ZONE } from "./zoning";
import { boundsOf, clipHalfPlane, distToSegment, obb, openRing, ringArea, ringCentroid, type P2, type Ring } from "./geom";
import { M } from "./dmath";
import { pointInRing } from "./buildings";

export interface Parcel {
  outer: Ring;
  holes: Ring[];
  zone: number;
  areaM2: number;
  /** Length of boundary along streets, m. */
  frontageM: number;
  /** The lot's edges that lie along a street. */
  street: [P2, P2][];
  block: number;
}

export interface ParcelRule {
  /** Typical lot frontage, m. */
  frontageM: number;
  /** Lots run at most this deep from the street; land behind is vacant back land. */
  maxDepthM: number;
  minAreaM2: number;
  maxAreaM2: number;
  /** No cut leaves a lot narrower than this, m. */
  minWidthM?: number;
  /** The rule for pieces of odd shape, which fill little of the box round them. */
  odd?: ParcelRule;
}

/** Typical North American lot sizes by zone. Sources: US zoning codes' minimum lot standards
 * (e.g. Boulder RL-1 7,000 ft², Bend RS 4,000 ft²), CBD lots of 25 to 50 ft frontage, and
 * strip-mall and industrial park lot sizes. Parks are not subdivided; unzoned land is dropped. */
export const PARCEL_RULES: Partial<Record<number, ParcelRule>> = {
  [ZONE.cbd]: { frontageM: 30, maxDepthM: 60, minAreaM2: 250, maxAreaM2: 2_000 },
  [ZONE.mixed]: { frontageM: 24, maxDepthM: 50, minAreaM2: 200, maxAreaM2: 2_500 },
  [ZONE.resHigh]: { frontageM: 40, maxDepthM: 60, minAreaM2: 500, maxAreaM2: 4_000 },
  [ZONE.resLow]: { frontageM: 16, maxDepthM: 45, minAreaM2: 300, maxAreaM2: 800 },
  [ZONE.suburban]: { frontageM: 22, maxDepthM: 55, minAreaM2: 450, maxAreaM2: 1_200 },
  [ZONE.commercial]: { frontageM: 40, maxDepthM: 90, minAreaM2: 600, maxAreaM2: 5_000 },
  [ZONE.industrial]: { frontageM: 50, maxDepthM: 150, minAreaM2: 2_500, maxAreaM2: 12_000 },
  [ZONE.rural]: { frontageM: 120, maxDepthM: 400, minAreaM2: 4_000, maxAreaM2: 40_000 },
};
/** Lots of distribution centers and big plants, as they stand along the highways of American towns. */
export const BIG_INDUSTRIAL_LOT: ParcelRule = { frontageM: 170, maxDepthM: 260, minAreaM2: 8_000, maxAreaM2: 55_000, odd: PARCEL_RULES[ZONE.industrial] };

/** Lots of an American town: the usual ones, houses standing on smaller ones in a compact town and on
 * larger ones in a sprawling town (0 to 1; the usual at 0.5). */
export function americanLots(sprawl: number): Partial<Record<number, ParcelRule>> {
  const f = 0.655 + 0.6 * sprawl;
  const homes = (r: ParcelRule): ParcelRule => ({ frontageM: r.frontageM * f, maxDepthM: r.maxDepthM * (0.8 + 0.4 * sprawl), minAreaM2: r.minAreaM2 * f * f, maxAreaM2: r.maxAreaM2 * f * f, minWidthM: 10 });
  return { ...PARCEL_RULES, [ZONE.resLow]: homes(PARCEL_RULES[ZONE.resLow]!), [ZONE.suburban]: homes(PARCEL_RULES[ZONE.suburban]!) };
}
/** Pieces on a street shorter than this do not count as frontage. */
export const MIN_FRONTAGE_M = 4;
const ON_EDGE_M = 0.05;
/** A lot that cannot be divided and is this many times the zone's maximum stays vacant land. */
export const VACANT_FACTOR = 4;
const MAX_LEVEL = 30;

/** Old-town lots: medieval burgage plots, narrow and deep, 6 to 10 m on the street. */
export const OLD_TOWN_LOT: ParcelRule = { frontageM: 8, maxDepthM: 32, minAreaM2: 60, maxAreaM2: 420 };

/** `ruleAt` can override the zone's lot rule at a point (an old town's narrow plots). */
export function buildParcels(
  blocks: Block[], zoneAt: (x: number, y: number) => number, rng: Rng,
  ruleAt: (zone: number, x: number, y: number) => ParcelRule | undefined = (zone) => PARCEL_RULES[zone],
  /** True on rivers, lakes and sea. A riverbank piece curves round the water, so its centroid
   * can fall in it; the zone is then read at a point on its own land. */
  onWater: (x: number, y: number) => boolean = () => false,
): Parcel[] {
  const where = (r: Ring): P2 => {
    const c = ringCentroid(r);
    return onWater(c[0], c[1]) ? dryPoint(r, onWater) ?? c : c;
  };
  const out: Parcel[] = [];
  for (const b of blocks) {
    const streetEdges: [P2, P2][] = [];
    b.outer.forEach((p, i) => {
      if (b.frontage[i]) streetEdges.push([p, b.outer[(i + 1) % b.outer.length]]);
    });
    if (!streetEdges.length) continue; // only reached from a highway: no lots
    const emit = (poly: Ring[], parentZone: number, sides: [P2, P2][]) => {
      const c = where(poly[0]);
      let zone = zoneAt(c[0], c[1]);
      // A lot cut by a neighbouring district's rule that is too small for its own zone keeps the
      // use of the district it was cut from.
      const own = ruleAt(zone, c[0], c[1]);
      if (own && parentZone !== ZONE.none && areaOf(poly) < own.minAreaM2) zone = parentZone;
      if (zone === ZONE.none) return;
      const areaM2 = areaOf(poly);
      // Land the streets don't reach deeply enough to divide is left vacant, as on the edges of
      // real towns, rather than drawn as one giant lot.
      const rule = ruleAt(zone, c[0], c[1]);
      if (rule && areaM2 > VACANT_FACTOR * rule.maxAreaM2) return;
      const street = streetSides(poly[0], sides);
      const frontageM = street.reduce((s, [p, q]) => s + M.hypot(q[0] - p[0], q[1] - p[1]), 0);
      if (frontageM < MIN_FRONTAGE_M) return; // a wedge that only its tip joins to a street
      // (Slivers left as holes by the clipper are dropped: a hole needs real area.)
      out.push({ outer: poly[0], holes: poly.slice(1).filter((h) => h.length >= 3 && Math.abs(ringArea(h)) > 1), zone, areaM2, frontageM, street, block: b.id });
    };
    // Each piece only looks at the street sides that touch it: a big park block has hundreds.
    const split = (poly: Ring[], level: number, parentZone: number, sides: [P2, P2][]): void => {
      const c = where(poly[0]);
      const zone = zoneAt(c[0], c[1]);
      const area = areaOf(poly);
      let rule = ruleAt(zone, c[0], c[1]);
      if (rule?.odd) { const box = obb(poly[0]); if (area < 0.7 * box.long * box.short) rule = rule.odd; }
      const near = touching(poly[0], sides);
      if (!rule || area <= rule.maxAreaM2 || level >= MAX_LEVEL) return emit(poly, parentZone, near);
      const frontage = (piece: Ring[]) => frontageOf(piece[0], near);
      // Too deep for one row of lots: cut the back land off parallel to the street. Back pieces
      // with frontage on another street are divided in turn; the rest stays vacant.
      const side = longestStreetEdge(poly[0], near);
      if (side) {
        const [a, u] = side;
        const inward: P2 = [-u[1], u[0]];
        let depth = 0;
        for (const p of poly[0]) depth = Math.max(depth, (p[0] - a[0]) * inward[0] + (p[1] - a[1]) * inward[1]);
        if (depth > 1.5 * rule.maxDepthM) {
          const o: P2 = [a[0] + inward[0] * rule.maxDepthM, a[1] + inward[1] * rule.maxDepthM];
          const front = cut(poly, o, [-inward[0], -inward[1]]), back = cut(poly, o, inward);
          if (front.length && back.length && front.every((k) => frontage(k) >= MIN_FRONTAGE_M)) {
            for (const k of front) split(k, level + 1, zone, near);
            for (const k of back) if (frontage(k) >= MIN_FRONTAGE_M) split(k, level + 1, zone, near);
            return;
          }
        }
      }
      const box = obb(poly[0]);
      const axes: [P2, number, P2][] = [[box.u, box.long, box.centre], [[-box.u[1], box.u[0]], box.short, box.centre]];
      // Fallback for irregular pieces: cut square to the longest street side, so both halves
      // keep part of it.
      if (side) axes.push(extent(poly[0], side[1]));
      for (const [dir, len, centre] of axes) {
        const n = Math.max(2, Math.round(len / rule.frontageM));
        const base = Math.floor(n / 2) / n;
        for (const t0 of [base, 1 / 3, 2 / 3]) {
          const t = t0 + rng.range(-0.03, 0.03);
          const o: P2 = [centre[0] + dir[0] * (t - 0.5) * len, centre[1] + dir[1] * (t - 0.5) * len];
          const kids = [...cut(poly, o, dir), ...cut(poly, o, [-dir[0], -dir[1]])];
          if (kids.length < 2) continue;
          if (kids.some((k) => areaOf(k) < rule.minAreaM2 || frontage(k) < MIN_FRONTAGE_M || (rule.minWidthM && obb(k[0]).short < rule.minWidthM))) continue;
          for (const k of kids) split(k, level + 1, zone, near);
          return;
        }
      }
      emit(poly, zone, near);
    };
    split([b.outer, ...b.holes], 0, ZONE.none, streetEdges);
  }
  return out;
}

/** Courtyards: what the plots leave free in the middle of the blocks for which `pick` is true, as
 * lots of parkland with no street side. */
export function courtyards(blocks: Block[], parcels: Parcel[], pick: (b: Block) => boolean): Parcel[] {
  const byBlock = new Map<number, Parcel[]>();
  for (const p of parcels) {
    const list = byBlock.get(p.block);
    if (list) list.push(p); else byBlock.set(p.block, [p]);
  }
  const close = (r: Ring): Ring => [...r, r[0]];
  const out: Parcel[] = [];
  for (const b of blocks) {
    const lots = byBlock.get(b.id);
    if (!lots || !pick(b)) continue;
    const left = clip.difference([b.outer, ...b.holes].map(close) as Polygon, ...lots.map((l) => [close(l.outer)] as Polygon));
    for (const poly of left) {
      const outer = openRing(poly[0] as Ring), holes = poly.slice(1).map((h) => openRing(h as Ring)).filter((h) => Math.abs(ringArea(h)) > 1);
      const areaM2 = Math.abs(ringArea(outer)) - holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);
      if (outer.length < 3 || areaM2 < COURTYARD_MIN_M2) continue;
      out.push({ outer: ringArea(outer) < 0 ? outer.reverse() : outer, holes, zone: ZONE.park, areaM2, frontageM: 0, street: [], block: b.id });
    }
  }
  return out;
}
/** Smaller leftovers are just wide back yards, m². */
const COURTYARD_MIN_M2 = 120;

/** The first point of a grid over the ring (about 20 steps across) that is inside it and dry. */
function dryPoint(r: Ring, onWater: (x: number, y: number) => boolean): P2 | null {
  const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const step = Math.max(2, Math.min(x1 - x0, y1 - y0) / 20);
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) if (!onWater(x, y) && pointInRing([x, y], r)) return [x, y];
  }
  return null;
}

function areaOf(poly: Ring[]): number {
  return Math.abs(ringArea(poly[0])) - poly.slice(1).reduce((s, h) => s + Math.abs(ringArea(h)), 0);
}

/** Pieces of the polygon on the side (p − o)·n ≥ 0. When the cut line crosses the boundary only
 * twice (always for convex pieces) a half-plane clip is exact; otherwise the cut can make several
 * pieces and goes through the clipper (see clip.ts). */
function cut(poly: Ring[], o: P2, n: P2): Ring[][] {
  if (poly.length === 1 && crossings(poly[0], o, n) <= 2) {
    const r = clipHalfPlane(poly[0], o, n);
    return r.length >= 3 && Math.abs(ringArea(r)) > 1 ? [[r]] : [];
  }
  const big = 1e5;
  const t: P2 = [-n[1], n[0]];
  const half: Ring = [
    [o[0] - t[0] * big, o[1] - t[1] * big],
    [o[0] + t[0] * big, o[1] + t[1] * big],
    [o[0] + t[0] * big + n[0] * big, o[1] + t[1] * big + n[1] * big],
    [o[0] - t[0] * big + n[0] * big, o[1] - t[1] * big + n[1] * big],
  ];
  let res;
  try {
    res = clip.intersection(poly.map((r) => [...r, r[0]]) as Polygon, [[...half, half[0]]]);
  } catch {
    return [];
  }
  return res
    .map((p) => p.map((r) => openRing(r as Ring)))
    .filter((p) => p[0].length >= 3 && Math.abs(ringArea(p[0])) > 1)
    .map((p) => (ringArea(p[0]) < 0 ? [p[0].reverse(), ...p.slice(1)] : p));
}

/** Start point and unit direction of the piece's longest side on a street, or null. */
function longestStreetEdge(r: Ring, streetEdges: [P2, P2][]): [P2, P2] | null {
  let best = 0, out: [P2, P2] | null = null;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const len = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > best && frontageOf([a, b], streetEdges) > 0) {
      best = len;
      out = [a, [(b[0] - a[0]) / len, (b[1] - a[1]) / len]];
    }
  }
  return out;
}

/** The piece's extent along a direction: [direction, length, middle point]. */
function extent(r: Ring, u: P2): [P2, number, P2] {
  let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (const p of r) {
    const s = p[0] * u[0] + p[1] * u[1], t = -p[0] * u[1] + p[1] * u[0];
    s0 = Math.min(s0, s); s1 = Math.max(s1, s);
    t0 = Math.min(t0, t); t1 = Math.max(t1, t);
  }
  const sm = (s0 + s1) / 2, tm = (t0 + t1) / 2;
  return [u, s1 - s0, [sm * u[0] - tm * u[1], sm * u[1] + tm * u[0]]];
}

function crossings(r: Ring, o: P2, n: P2): number {
  let c = 0;
  const side = (p: P2) => (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1] >= 0;
  for (let i = 0; i < r.length; i++) if (side(r[i]) !== side(r[(i + 1) % r.length])) c++;
  return c;
}

/** The street sides whose bounding boxes meet the ring's: the only ones its edges can lie on. */
function touching(r: Ring, streetEdges: [P2, P2][]): [P2, P2][] {
  const m = 2 * ON_EDGE_M, [x0, y0, x1, y1] = boundsOf(r);
  return streetEdges.filter(([p, q]) =>
    Math.max(p[0], q[0]) > x0 - m && Math.min(p[0], q[0]) < x1 + m && Math.max(p[1], q[1]) > y0 - m && Math.min(p[1], q[1]) < y1 + m);
}

/** Boundary length lying on the block's street sides. */
export function frontageOf(r: Ring, streetEdges: [P2, P2][]): number {
  return streetSides(r, streetEdges).reduce((s, [a, b]) => s + M.hypot(b[0] - a[0], b[1] - a[1]), 0);
}

/** The ring's edges that lie on the block's street sides. */
export function streetSides(r: Ring, streetEdges: [P2, P2][]): [P2, P2][] {
  const m = 2 * ON_EDGE_M;
  const out: [P2, P2][] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    for (const [p, q] of streetEdges) {
      // Off the side's box: too far (the exact test is below).
      const x = mid[0], y = mid[1];
      if ((x < p[0] - m && x < q[0] - m) || (x > p[0] + m && x > q[0] + m) || (y < p[1] - m && y < q[1] - m) || (y > p[1] + m && y > q[1] + m)) continue;
      if (distToSegment(mid, p, q) < ON_EDGE_M && distToSegment(a, p, q) < ON_EDGE_M && distToSegment(b, p, q) < ON_EDGE_M) {
        out.push([a, b]);
        break;
      }
    }
  }
  return out;
}
