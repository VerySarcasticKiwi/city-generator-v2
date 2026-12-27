/** Trees of the south: the parks, streets and gardens keep the places of their trees, under kinds that
 * stand the summer; rows of palms line the promenade. */

import { boundsOf, nearerThan, type P2 } from "../geom";
import { pointInRing, type Building } from "../buildings";
import type { Parcel } from "../parcels";
import type { Rng } from "../rng";
import type { Tree, TreeSpecies } from "../special/parks";
import { ZONE } from "../zoning";
import { SPECIES } from "../special/parks";

const SOUTHERN: Record<string, readonly TreeSpecies[]> = {
  maple: ["holm-oak", "plane"], oak: ["stone-pine", "plane"], linden: ["orange", "orange", "plane"], birch: ["olive"], pine: ["stone-pine"], spruce: ["cypress"], "blue-spruce": ["cypress"],
  cherry: ["orange"], redbud: ["oleander"], "copper-beech": ["holm-oak"], "honey-locust": ["palm"],
};

function hash(k: number): number {
  let h = Math.imul(k + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** One tree under its southern kind. Small ones, as along a street, stay in proportion. */
export function southernTree(t: Tree, i: number, as?: TreeSpecies): Tree {
  const list = SOUTHERN[t.species ?? ""] ?? ["holm-oak", "olive", "orange", "stone-pine"];
  // A street or a grove of one kind stays of one kind.
  const species = as ?? list[Math.floor(hash(Math.floor(t.x / 160) * 911 + Math.floor(t.y / 160)) * list.length)];
  const s = SPECIES[species], u = hash(i), v = hash(i + 7919);
  const r = Math.min(s.r[0] + (s.r[1] - s.r[0]) * u, 1.15 * t.r);
  return { x: t.x, y: t.y, r, h: s.h[0] + (s.h[1] - s.h[0]) * v, kind: s.conifer ? "conifer" : "deciduous", species };
}

/** Ground of a yard for each tree in it, m². */
const YARD_TREE_M2 = 95;

/** Trees in the yards between the houses: oranges, olives and figs, wherever there is room. */
export function yardTrees(parcels: Parcel[], buildings: Building[], held: ReadonlySet<number>, rng: Rng): Tree[] {
  const own = new Map<number, Building[]>(), out: Tree[] = [];
  for (const b of buildings) if (b.parcel >= 0) own.set(b.parcel, [...(own.get(b.parcel) ?? []), b]);
  parcels.forEach((p, i) => {
    const here = own.get(i);
    if (!here || held.has(i) || !(p.zone === ZONE.mixed || p.zone === ZONE.resHigh || p.zone === ZONE.resLow) || here.some((b) => b.kind === "hotel" || b.kind === "restaurant")) return;
    const left = p.areaM2 - here.reduce((s, b) => s + b.footprintM2, 0);
    if (left < 45) return;
    const [x0, y0, x1, y1] = boundsOf(p.outer), n = Math.min(14, Math.round(left / YARD_TREE_M2 + rng.next() - 0.4)), mine: P2[] = [];
    for (let k = 0; k < 5 * n && mine.length < n; k++) {
      const q: P2 = [rng.range(x0, x1), rng.range(y0, y1)], u = rng.next();
      if (!pointInRing(q, p.outer) || nearerThan(q, p.outer, 1.6) || p.holes.some((h) => pointInRing(q, h)) || here.some((b) => pointInRing(q, b.outer) || nearerThan(q, b.outer, 1.9)) || mine.some((m) => Math.abs(m[0] - q[0]) + Math.abs(m[1] - q[1]) < 4)) continue;
      mine.push(q);
      out.push(southernTree({ x: q[0], y: q[1], r: 1.4 + 0.7 * u, h: 4, kind: "deciduous" }, i * 31 + k, u < 0.5 ? "orange" : u < 0.8 ? "olive" : u < 0.93 ? "oleander" : "cypress"));
    }
  });
  return out;
}

/** Room a trunk needs from a wall, m. */
const TRUNK_M = 0.8;

/** Tells whether a tree would stand in or against a house: the lanes of old towns and villages are too
 * narrow for the trees that line other streets. */
export function againstHouse(buildings: Building[]): (x: number, y: number) => boolean {
  const cells = new Map<number, Building[]>(), key = (i: number, j: number) => i * 100_003 + j;
  for (const b of buildings) {
    if (b.baseM) continue;
    const [x0, y0, x1, y1] = boundsOf(b.outer).map((v, k) => Math.floor((v + (k < 2 ? -TRUNK_M : TRUNK_M)) / 40));
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) { const k = key(i, j), here = cells.get(k); if (here) here.push(b); else cells.set(k, [b]); }
  }
  return (x, y) => !!cells.get(key(Math.floor(x / 40), Math.floor(y / 40)))?.some((b) => pointInRing([x, y], b.outer) || nearerThan([x, y], b.outer, TRUNK_M));
}
