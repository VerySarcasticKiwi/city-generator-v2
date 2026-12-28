/** Alleys: the back lanes through the middle of older blocks, where the garages open and the bins
 * stand. They run between the two rows of lots, from street to street or to a yard in the middle. */

import type { Block } from "../blocks";
import type { Building } from "../buildings";
import { pointInRing } from "../buildings";
import { obb, ringCentroid, strip, type P2, type Ring } from "../geom";
import { M } from "../dmath";

export interface Alley { line: [P2, P2]; block: number }

/** Paved width of an alley, m. */
export const ALLEY_M = 4.2;
/** Blocks with an alley are this wide between their streets, and at least so long, m. */
const DEEP: [number, number] = [52, 115], LONG_M = 75;
const STEP_M = 3;
/** Shortest lane worth having, m. */
const MIN_LANE_M = 48;

/** `old` tells which blocks belong to the older part of town; `kerb` is the distance from a place to
 * the pavement of the nearest street, if there is one. */
export function layAlleys(blocks: Block[], buildings: Building[], blockOf: (b: Building) => number | undefined, old: (b: Block, k: number) => boolean, kerb: (p: P2) => number | null): Alley[] {
  const on = new Map<number, Building[]>();
  for (const b of buildings) {
    const k = blockOf(b);
    if (k === undefined) continue;
    const l = on.get(k);
    if (l) l.push(b);
    else on.set(k, [b]);
  }
  const out: Alley[] = [];
  blocks.forEach((b, id) => {
    if (b.edge || b.holes.length || !old(b, id)) return;
    const box = obb(b.outer), mine = on.get(id) ?? [];
    if (box.short < DEEP[0] || box.short > DEEP[1] || box.long < LONG_M || box.long > 420 || b.areaM2 < 0.8 * box.short * box.long || mine.length < 6) return;
    const c = ringCentroid(b.outer), u = longSide(b.outer), n: P2 = [-u[1], u[0]];
    const at = (s: number, t = 0): P2 => [c[0] + u[0] * s + n[0] * t, c[1] + u[1] * s + n[1] * t];
    // From the middle outwards to either end of the block, past no building.
    let s0 = 0, s1 = 0;
    while (pointInRing(at(s0 - STEP_M), b.outer)) s0 -= STEP_M;
    while (pointInRing(at(s1 + STEP_M), b.outer)) s1 += STEP_M;
    // The lane that gets farthest from either street before a building stands in its way.
    let best: Alley | null = null, most = 0;
    for (const t of [0, 1.5, -1.5, 3, -3, 4.5, -4.5, 6, -6, 8, -8]) {
      const clear = (s: number) => {
        const a = at(s, t), z = at(s + STEP_M, t), lane = strip(a, z, ALLEY_M / 2 + 0.5);
        return !mine.some((q) => q.outer.some((p) => pointInRing(p, lane)) || lane.some((p) => pointInRing(p, q.outer)) || crosses(a, z, q.outer));
      };
      let e0 = s0, e1 = s1;
      while (e0 < s1 && clear(e0)) e0 += STEP_M;
      while (e1 > e0 && clear(e1 - STEP_M)) e1 -= STEP_M;
      const through = e0 >= s1, back = s1 - e1 > e0 - s0, from = through ? s0 : back ? e1 + 1 : s0, to = through || back ? s1 : e0 - 1;
      if (to - from <= most + (best ? 12 : 0) || to - from < MIN_LANE_M) continue;
      // Out over the pavements to the streets.
      const k0 = through || !back ? kerb(at(s0, t)) : -0.3, k1 = through || back ? kerb(at(s1, t)) : -0.3;
      if (k0 === null || k1 === null || k0 > 16 || k1 > 16) continue;
      most = to - from;
      best = { block: id, line: [at(from - k0 - 0.3, t), at(to + k1 + 0.3, t)] };
      if (through) break;
    }
    if (best) out.push(best);
  });
  return out;
}

/** Direction of the longest straight side. */
function longSide(r: Ring): P2 {
  let best = 0, u: P2 = [1, 0];
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length], l = M.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > best) { best = l; u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; }
  });
  return u;
}

function crosses(a: P2, b: P2, r: Ring): boolean {
  const side = (p: P2, q: P2, x: P2) => (q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0]);
  return r.some((p, i) => { const q = r[(i + 1) % r.length]; return side(a, b, p) > 0 !== side(a, b, q) > 0 && side(p, q, a) > 0 !== side(p, q, b) > 0; });
}
