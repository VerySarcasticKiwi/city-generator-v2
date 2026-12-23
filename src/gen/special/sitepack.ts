/**
 * Packing a landmark's pieces onto a block (schools, the hospital): a frame along the block's
 * longest street, the building set back from it, and each further piece (car parks, fields,
 * courts) in the first free spot scanning from the street back, or as close to the building as
 * it fits. The whole block is lawn under the pieces.
 */

import type { Block } from "../blocks";
import { ringArea, type P2, type Ring } from "../geom";
import { fits, frame, type LandmarkGround, type LandmarkKind, type Plan } from "./landmarks";

/** Clearance between the pieces of a site, and from the block edge, m. */
const GAP_M = 6, EDGE_M = 5;
/** Setback of the building from the street, m. */
const SETBACK_M = 10;

export type Frame = NonNullable<ReturnType<typeof frame>>;

/** A piece of the grounds before it is placed: its extent along and across the street, and how to
 * draw it given a local frame L(s, t) (s along the piece's long axis) and that axis. */
export interface Item {
  /** Ground for a sport that European schools do not play. */
  american?: boolean;
  w: number;
  d: number;
  make: (L: (s: number, t: number) => P2, axis: P2) => Piece;
}

export interface Piece {
  parts?: Plan["parts"];
  ground?: LandmarkGround[];
  parking?: Ring[];
}

/** One required or optional piece, with alternatives tried in order (e.g. a track, else a pitch). */
export interface Slot {
  required: boolean;
  options: Item[];
  /** Whether the piece may be turned 90° (long side across the street). */
  turn?: boolean;
  /** Placed as close to the building as it fits (car parks, the playground), not first-come. */
  near?: boolean;
}

export const ccw = (r: Ring): Ring => (ringArea(r) < 0 ? [...r].reverse() : r);

export function rect(L: (s: number, t: number) => P2, s0: number, s1: number, t0: number, t1: number): Ring {
  return ccw([L(s0, t0), L(s1, t0), L(s1, t1), L(s0, t1)]);
}

export function lot(w: number, d: number): Item {
  return { w, d, make: (L) => ({ parking: [rect(L, 0, w, 0, d)] }) };
}

export function blacktop(w: number, d: number): Item {
  return { w, d, make: (L) => ({ ground: [{ ring: rect(L, 0, w, 0, d), kind: "blacktop" }] }) };
}

/** Packs a site's pieces on a block (under a lawn): each piece takes the first free spot scanning from the
 * street backwards, left to right. Null if a required piece does not fit. */
export function pack(b: Block, f: Frame, slots: Slot[], kind: LandmarkKind, zone: number): Plan | null {
  const boxes: [number, number, number, number][] = [];
  const out: Required<Piece> = { parts: [], ground: [{ ring: ccw(b.outer), kind: "lawn" }], parking: [] };
  const n: P2 = [-f.u[1], f.u[0]];
  let label: P2 | null = null;
  const STEP = 6;
  for (const slot of slots) {
    let placed = false;
    for (const item of slot.options) {
      // The first free spot from the front, or for `near` pieces the free spot closest to the building.
      let best: { s: number; t: number; turned: boolean; w: number; d: number; cost: number } | null = null;
      for (const turned of slot.turn ? [false, true] : [false]) {
        const w = turned ? item.d : item.w, d = turned ? item.w : item.d;
        search: for (let t = SETBACK_M; t + d <= f.depth - EDGE_M; t += STEP) {
          for (let s = f.s0 + EDGE_M; s + w <= f.s1 - EDGE_M; s += STEP) {
            if (boxes.some(([a0, a1, c0, c1]) => s < a1 + GAP_M && s + w > a0 - GAP_M && t < c1 + GAP_M && t + d > c0 - GAP_M)) continue;
            const cost = slot.near && boxes.length ? gapTo(boxes[0], s, s + w, t, t + d) : 0;
            if (best && cost >= best.cost) continue;
            if (!fits(b, f.rect(s, s + w, t, t + d), EDGE_M)) continue;
            best = { s, t, turned, w, d, cost };
            if (!slot.near) break search;
          }
        }
        if (best && !slot.near) break;
      }
      if (!best) continue;
      const { s, t, turned, w, d } = best;
      const L = turned ? (p: number, q: number) => f.at(s + q, t + p) : (p: number, q: number) => f.at(s + p, t + q);
      const piece = item.make(L, turned ? n : f.u);
      out.parts.push(...(piece.parts ?? []));
      out.ground.push(...(piece.ground ?? []));
      out.parking.push(...(piece.parking ?? []));
      if (!label) label = f.at(s + w / 2, t + d / 2);
      boxes.push([s, s + w, t, t + d]);
      placed = true;
      break;
    }
    if (!placed && slot.required) return null;
  }
  return { kind, zone, dir: f.u, parking: out.parking, ground: out.ground, label: label!, parts: out.parts };
}

/** Gap between two boxes [u0, u1, n0, n1] (0 when they touch or overlap). */
function gapTo(a: [number, number, number, number], u0: number, u1: number, n0: number, n1: number): number {
  const du = Math.max(0, a[0] - u1, u0 - a[1]), dn = Math.max(0, a[2] - n1, n0 - a[3]);
  return Math.sqrt(du * du + dn * dn);
}

