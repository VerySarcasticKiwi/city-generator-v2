/**
 * Public schools, sited the way districts site them: by catchment. Homes are grouped into as many
 * catchments as the town has schools of each level (weighted k-means over the residential lots),
 * and each school takes a free block near the middle of its catchment.
 *
 * - Elementary schools, about one per 5,000 people (a US elementary school has some 400 to 500
 *   pupils, and 5 to 10 year olds are about 7% of the population): a one-storey building with
 *   classroom wings and a gym, a blacktop playground, a ball diamond and a playing field.
 * - Middle schools, about one per 15,000 people (towns of 12,000 or more): two storeys, a
 *   400 m track round a field (or a soccer pitch where that does not fit), a diamond and courts.
 * - High schools, about one per 25,000 people (any town of 4,000 or more; below 12,000 it takes
 *   the middle-school years too): two storeys with a gym and an auditorium, a football field in
 *   a 400 m track with bleachers, baseball and softball diamonds, tennis courts and a big
 *   student car park.
 *
 * Everything is laid out on a frame along the block's longest street: the building and its car
 * park along the street, the grounds behind, packed from the front.
 */

import { allows, isEuro, type CityParams } from "../../params";
import type { Block } from "../blocks";
import type { Parcel } from "../parcels";
import type { Rng } from "../rng";
import { ringArea, ringCentroid, type P2, type Ring } from "../geom";
import { ZONE } from "../zoning";
import { M } from "../dmath";
import { frame, type Plan, type SchoolLevel, type SiteApi } from "./landmarks";
import { blacktop, ccw, lot, pack, rect, type Item, type Slot } from "./sitepack";
import { TRACK_LANES_M, TRACK_R_M, TRACK_STRAIGHT_M, oval } from "./campus";

/** People per school of each level. */
export const PEOPLE_PER_SCHOOL: Record<SchoolLevel, number> = { elementary: 5_000, middle: 15_000, high: 25_000 };
/** Towns smaller than this have no high school (pupils go to the county school). */
export const HIGH_SCHOOL_MIN_POPULATION = 4_000;
/** Towns smaller than this have one high school for grades 7 to 12 and no middle school. */
export const MIDDLE_SCHOOL_MIN_POPULATION = 12_000;

/** How many schools of each level a town of this size has. */
export function schoolCounts(population: number): Record<SchoolLevel, number> {
  return {
    elementary: Math.max(1, Math.round(population / PEOPLE_PER_SCHOOL.elementary)),
    middle: population >= MIDDLE_SCHOOL_MIN_POPULATION ? Math.max(1, Math.round(population / PEOPLE_PER_SCHOOL.middle)) : 0,
    high: population >= HIGH_SCHOOL_MIN_POPULATION ? Math.max(1, Math.round(population / PEOPLE_PER_SCHOOL.high)) : 0,
  };
}

/** Block sizes each level takes, m². */
const BLOCK_M2: Record<SchoolLevel, [number, number]> = { elementary: [14_000, 60_000], middle: [28_000, 140_000], high: [55_000, 260_000] };
/** A school stands at most this far from the middle of its catchment, m. */
const REACH_M: Record<SchoolLevel, number> = { elementary: 1_400, middle: 2_400, high: 4_000 };
/** Zones a school may replace: homes, shops and (for the big schools) farmland at the edge. */
const SCHOOL_ZONES = new Set<number>([ZONE.resLow, ZONE.resHigh, ZONE.suburban, ZONE.mixed, ZONE.commercial, ZONE.rural]);
const HOME_ZONES = new Set<number>([ZONE.resLow, ZONE.resHigh, ZONE.suburban, ZONE.mixed]);
/** Diamond sizes, m from home plate to the fence: baseball 100 m (330 ft), softball and youth
 * baseball about 65 m (220 ft); bases 27.43 m (90 ft) and 18.29 m (60 ft) apart. */
export const BASEBALL_FENCE_M = 100, SOFTBALL_FENCE_M = 65;
/** Tennis court with its run-off, m (court 23.77 × 10.97). */
export const COURT_CELL_W_M = 18.3, COURT_CELL_L_M = 36.6;

const school = (ring: Ring, heightM: number, floors: number): Plan["parts"][number] => ({ ring, heightM, floors, kind: "school" });

/* ---------------- The pieces ---------------- */

/** Elementary: a 1-storey front range with two classroom wings and the gym between them. */
function elementaryBuilding(L0: number): Item {
  return {
    w: L0, d: 46,
    make: (L) => ({
      parts: [
        school(rect(L, 0, L0, 0, 16), 4.5, 1),
        school(rect(L, 0, 14, 16, 46), 4.5, 1),
        school(rect(L, L0 - 14, L0, 16, 46), 4.5, 1),
        school(rect(L, L0 / 2 - 14, L0 / 2 + 14, 16, 40), 8, 1),
      ],
    }),
  };
}

/** Middle school: a 2-storey front range, two wings and the gym. */
function middleBuilding(): Item {
  return {
    w: 110, d: 54,
    make: (L) => ({
      parts: [
        school(rect(L, 0, 110, 0, 18), 8.5, 2),
        school(rect(L, 0, 16, 18, 54), 8.5, 2),
        school(rect(L, 94, 110, 18, 54), 8.5, 2),
        school(rect(L, 35, 75, 18, 52), 10, 2),
      ],
    }),
  };
}

/** High school: a 2-storey front range, two classroom wings, the auditorium and the gym. */
function highBuilding(): Item {
  return {
    w: 170, d: 66,
    make: (L) => ({
      parts: [
        school(rect(L, 0, 170, 0, 22), 9, 2),
        school(rect(L, 0, 18, 22, 62), 9, 2),
        school(rect(L, 40, 58, 22, 62), 9, 2),
        school(rect(L, 70, 104, 22, 56), 14, 2),
        school(rect(L, 116, 170, 22, 66), 12, 2),
      ],
    }),
  };
}

/** A soccer pitch of l × b with 4 m of run-off round it. */
function pitch(l: number, b: number): Item {
  return { w: l + 8, d: b + 8, make: (L, axis) => ({ ground: [{ ring: rect(L, 4, 4 + l, 4, 4 + b), kind: "pitch", dir: axis }] }) };
}

/** A 400 m track round a football field, with home bleachers along one straight. */
function track(): Item {
  const R = TRACK_R_M + TRACK_LANES_M, hs = TRACK_STRAIGHT_M / 2;
  const w = 2 * (hs + R), d = 2 * R + 16;
  return {
    w, d,
    make: (L, axis) => {
      const at = (s: number, t: number) => L(s, t);
      return {
        ground: [
          { ring: ccw(oval(at, w / 2, R, hs, R)), kind: "track", dir: axis },
          { ring: ccw(oval(at, w / 2, R, hs, TRACK_R_M)), kind: "field", dir: axis },
        ],
        parts: [{ ring: rect(L, w / 2 - 35, w / 2 + 35, 2 * R + 4, 2 * R + 14), heightM: 5, floors: 1, kind: "stadium" }],
      };
    },
  };
}

/** A football field without a track (where the block is too small for one), with bleachers. */
function footballField(): Item {
  const l = 110, b = 49;
  return {
    w: l + 10, d: b + 26, american: true,
    make: (L, axis) => ({
      ground: [{ ring: rect(L, 5, 5 + l, 5, 5 + b), kind: "field", dir: axis }],
      parts: [{ ring: rect(L, (l + 10) / 2 - 30, (l + 10) / 2 + 30, b + 14, b + 22), heightM: 4, floors: 1, kind: "stadium" }],
    }),
  };
}

/** A ball diamond: home plate in one corner of an R × R square, foul lines along its sides, the
 * outfield fence a quarter circle. */
function diamond(R: number): Item {
  return {
    w: R + 4, d: R + 4, american: true,
    make: (L) => {
      const home = L(2, 2);
      const fan: Ring = [home];
      for (let k = 0; k <= 12; k++) {
        const a = (k / 12) * (Math.PI / 2);
        fan.push(L(2 + R * M.cos(a), 2 + R * M.sin(a)));
      }
      const c = L(2 + R * Math.SQRT1_2, 2 + R * Math.SQRT1_2);
      const len = M.hypot(c[0] - home[0], c[1] - home[1]);
      const dir: P2 = [(c[0] - home[0]) / len, (c[1] - home[1]) / len];
      // Keep home plate first: the renderer starts the foul lines there.
      const ring = ringArea(fan) < 0 ? [home, ...fan.slice(1).reverse()] : fan;
      return { ground: [{ ring, kind: "diamond", dir }] };
    },
  };
}

/** A bank of n tennis courts side by side, their long axis across the bank. */
function courts(n: number): Item {
  const w = n * COURT_CELL_W_M, d = COURT_CELL_L_M;
  return {
    w, d,
    make: (L) => {
      const a = L(0, 0), b = L(0, 1);
      return { ground: [{ ring: rect(L, 0, w, 0, d), kind: "courts", dir: [b[0] - a[0], b[1] - a[1]] }] };
    },
  };
}

/** The pieces of a school. `strict` asks for a playing field at every school (and a ball
 * diamond at the bigger ones); a block too small for that is only used when no other is near. */
function slotsFor(level: SchoolLevel, rng: Rng, strict: boolean): Slot[] {
  if (level === "elementary") {
    const len = Math.round(rng.range(64, 84));
    return [
      { required: true, options: [elementaryBuilding(len), elementaryBuilding(56)] },
      { required: true, options: [lot(48, 30), lot(36, 30)], turn: true, near: true },
      { required: true, options: [blacktop(40, 30), blacktop(30, 24)], turn: true, near: true },
      { required: strict, options: [diamond(SOFTBALL_FENCE_M), pitch(70, 45), diamond(55), pitch(55, 35)], turn: true },
      { required: false, options: [pitch(70, 45), pitch(55, 35)], turn: true },
    ];
  }
  if (level === "middle") {
    return [
      { required: true, options: [middleBuilding()] },
      { required: true, options: [lot(64, 40), lot(48, 36)], turn: true, near: true },
      { required: true, options: [track(), pitch(100, 64), pitch(90, 55)], turn: true },
      { required: strict, options: [diamond(80), diamond(SOFTBALL_FENCE_M)] },
      { required: false, options: [courts(4)], turn: true },
      { required: false, options: [blacktop(40, 30)], turn: true },
    ];
  }
  return [
    { required: true, options: [highBuilding()] },
    { required: true, options: [lot(100, 60), lot(80, 50)], turn: true, near: true },
    { required: true, options: [track(), footballField()], turn: true },
    { required: strict, options: [diamond(BASEBALL_FENCE_M), diamond(90)] },
    { required: false, options: [courts(6), courts(4)], turn: true },
    { required: false, options: [diamond(SOFTBALL_FENCE_M)] },
    { required: false, options: [pitch(100, 64)], turn: true },
    { required: false, options: [lot(60, 40)], turn: true, near: true },
  ];
}

/** The same for a European school: football pitches where the ball diamonds would be. */
const europeanSlots = (slots: Slot[]): Slot[] => slots.map((s) => {
  const options = s.options.filter((o) => !o.american);
  return options.length === s.options.length ? s : { ...s, turn: true, options: options.length ? options : [pitch(90, 55), pitch(70, 45)] };
});

function layOutSchool(b: Block, level: SchoolLevel, zone: number, rng: Rng, strict: boolean, euro = false): Plan | null {
  const usual = slotsFor(level, rng, strict), slots = euro ? europeanSlots(usual) : usual;
  for (const which of [0, 1, 2]) {
    const f = frame(b, which);
    if (!f) continue;
    const plan = pack(b, f, slots, level, zone);
    if (plan) return plan;
  }
  return null;
}

/** Blocks for a compact school, m². */
const COMPACT_BLOCK_M2 = [4_200, 24_000] as const;

/** A European secondary school: a front of three or four floors with two wings round a yard, and a
 * gym where there is room. */
function layOutCompact(b: Block, zone: number, floors: number): Plan | null {
  const main = (w: number, d: number): Item => ({
    w, d,
    make: (L) => ({
      parts: [school(rect(L, 0, w, 0, 15), 3.7 * floors + 1, floors), school(rect(L, 0, 14, 15, d), 3.7 * floors + 1, floors), school(rect(L, w - 14, w, 15, d), 3.7 * floors + 1, floors)],
    }),
  });
  const gym = (w: number, d: number): Item => ({ w, d, make: (L) => ({ parts: [school(rect(L, 0, w, 0, d), 8, 1)] }) });
  const slots: Slot[] = [
    { required: true, options: [main(78, 44), main(64, 38), main(52, 34), main(46, 28)] },
    { required: false, options: [gym(36, 20), gym(28, 16)], turn: true },
    { required: true, options: [blacktop(34, 22), blacktop(24, 16), blacktop(16, 12)], turn: true, near: true },
    { required: false, options: [lot(34, 18)], turn: true, near: true },
  ];
  for (const which of [0, 1, 2]) {
    const f = frame(b, which), plan = f && pack(b, f, slots, "high", zone);
    if (plan) return plan;
  }
  return null;
}

/** Weighted k-means: k catchment centres over points with weights. Starts from the heaviest
 * point, then repeatedly the point that adds most (weight × squared distance to the nearest
 * centre), so the result does not depend on random starts. */
export function catchments(pts: P2[], w: number[], k: number, iterations = 15): P2[] {
  if (!pts.length || k <= 0) return [];
  const centres: P2[] = [];
  let first = 0;
  for (let i = 1; i < pts.length; i++) if (w[i] > w[first]) first = i;
  centres.push([pts[first][0], pts[first][1]]);
  while (centres.length < Math.min(k, pts.length)) {
    let best = -1, bestV = -1;
    for (let i = 0; i < pts.length; i++) {
      let d2 = Infinity;
      for (const c of centres) d2 = Math.min(d2, (pts[i][0] - c[0]) ** 2 + (pts[i][1] - c[1]) ** 2);
      const v = w[i] * d2;
      if (v > bestV) { bestV = v; best = i; }
    }
    centres.push([pts[best][0], pts[best][1]]);
  }
  for (let it = 0; it < iterations; it++) {
    const sx = new Float64Array(centres.length), sy = new Float64Array(centres.length), sw = new Float64Array(centres.length);
    for (let i = 0; i < pts.length; i++) {
      let j = 0, d2 = Infinity;
      centres.forEach((c, cj) => {
        const e = (pts[i][0] - c[0]) ** 2 + (pts[i][1] - c[1]) ** 2;
        if (e < d2) { d2 = e; j = cj; }
      });
      sx[j] += pts[i][0] * w[i]; sy[j] += pts[i][1] * w[i]; sw[j] += w[i];
    }
    centres.forEach((c, j) => { if (sw[j] > 0) { c[0] = sx[j] / sw[j]; c[1] = sy[j] / sw[j]; } });
  }
  return centres;
}

/** Sites the town's schools on free blocks (see the header). `peopleAt` gives residents per m². */
/** Least distance between two schools of the same level, m. */
const MIN_APART_M = 500;

export function siteSchools(api: SiteApi, parcels: Parcel[], params: CityParams, peopleAt: (p: P2) => number, rng: Rng): void {
  if (!allows(params, "schools")) return;
  const homes = parcels.filter((p) => HOME_ZONES.has(p.zone));
  const pts = homes.map((p) => ringCentroid(p.outer));
  const w = homes.map((p, i) => p.areaM2 * Math.max(0, peopleAt(pts[i])));
  const counts = schoolCounts(params.population);
  const euro = isEuro(params);
  // Biggest first: high schools need the largest blocks.
  for (const level of ["high", "middle", "elementary"] as SchoolLevel[]) {
    const [minM2, maxM2] = BLOCK_M2[level];
    const centres = catchments(pts, w, counts[level]);
    // Schools of a level keep at least 500 m apart, however the catchments fall.
    const placed: P2[] = [];
    for (const c of centres) {
      // An upper secondary school in Europe stands on a city block, without playing fields.
      if (euro && level === "high") {
        const near = api.blocksFor(...COMPACT_BLOCK_M2, HOME_ZONES, 0.7)
          .map((b) => { const q = ringCentroid(b.outer); return { b, d: M.hypot(q[0] - c[0], q[1] - c[1]) }; })
          .filter((x) => x.d <= REACH_M.high && !placed.some((q) => { const p = ringCentroid(x.b.outer); return M.hypot(q[0] - p[0], q[1] - p[1]) < MIN_APART_M; }))
          .sort((p, q) => p.d - q.d || p.b.id - q.b.id);
        let done = false;
        for (const { b } of near.slice(0, 40)) {
          const plan = layOutCompact(b, api.zoneOf(b), Math.min(params.population >= 40_000 ? 4 : 3, params.maxFloors));
          if (!plan) continue;
          api.claim(b, plan);
          placed.push(plan.label);
          done = true;
          break;
        }
        if (done) continue;
      }
      const cands = api.blocksFor(minM2, maxM2, SCHOOL_ZONES, 0.7)
        .map((b) => { const q = ringCentroid(b.outer); return { b, d: M.hypot(q[0] - c[0], q[1] - c[1]) }; })
        .filter((x) => x.d <= REACH_M[level])
        .sort((p, q) => p.d - q.d || p.b.id - q.b.id)
        .slice(0, 30);
      search: for (const strict of [true, false]) {
        for (const { b } of cands) {
          const zone = api.zoneOf(b);
          const plan = layOutSchool(b, level, zone === ZONE.rural ? ZONE.suburban : zone, rng, strict, euro);
          if (!plan || placed.some((q) => M.hypot(q[0] - plan.label[0], q[1] - plan.label[1]) < MIN_APART_M)) continue;
          api.claim(b, plan);
          placed.push(plan.label);
          break search;
        }
      }
    }
  }
}
