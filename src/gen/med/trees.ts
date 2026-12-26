/** Trees of the south: the parks, streets and gardens keep the places of their trees, under kinds that
 * stand the summer; rows of palms line the promenade. */

import type { Tree, TreeSpecies } from "../special/parks";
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
