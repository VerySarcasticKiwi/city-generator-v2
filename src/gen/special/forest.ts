/** Forests: the open country a town leaves empty.
 *
 * Land that ended up as nothing in particular (no lot, street, railway, airfield, landmark or
 * water) is woodland, as it is round most North American towns. That is the country outside the
 * built-up area, land no street could reach, and the middles of very deep blocks. The woods stop
 * short of every road verge and garden fence, with lower trees along the edge. Stands of pine and
 * spruce alternate with oak and maple, and birch comes up along the edges. */

import type { Rng } from "../rng";
import type { TreeSpecies } from "./parks";
import type { Ring } from "../geom";
import { Noise2D } from "../noise";
import { distanceTransform } from "../raster";
import { traceCells } from "../waterOutline";
import { ringArea } from "../geom";

export interface ForestPatch {
  /** Outer ring, then clearings. */
  rings: Ring[];
  areaM2: number;
}

/** Forest trees as parallel arrays: there can be hundreds of thousands. */
export interface ForestTrees {
  x: Float32Array;
  y: Float32Array;
  /** Canopy radius, m. */
  r: Float32Array;
  /** Height to the top of the canopy, m. */
  h: Float32Array;
  /** Index into FOREST_SPECIES. */
  species: Uint8Array;
}

export interface Forest {
  patches: ForestPatch[];
  areaM2: number;
  trees: ForestTrees;
}

export const FOREST_SPECIES = ["oak", "maple", "linden", "birch", "pine", "spruce",
  // Mediterranean woods, groves and scrub.
  "stone-pine", "holm-oak", "cypress", "olive", "orange", "almond", "plane", "shrub"] as const satisfies readonly TreeSpecies[];
const PINE = 4, SPRUCE = 5, BIRCH = 3, STONE_PINE = 6, HOLM_OAK = 7, CYPRESS = 8, SHRUB = 13;
/** Canopy radius and height ranges, m: closed woodland grows taller and narrower than park trees. */
const SIZE: { r: [number, number]; h: [number, number] }[] = [
  { r: [4.5, 6.5], h: [14, 20] }, { r: [4.2, 6.2], h: [13, 19] }, { r: [4, 5.6], h: [12, 18] },
  { r: [3, 4.4], h: [11, 17] }, { r: [3, 4.4], h: [15, 23] }, { r: [2.8, 4], h: [14, 22] },
  { r: [4, 6], h: [11, 17] }, { r: [3.4, 5], h: [8, 12] }, { r: [1.2, 1.8], h: [10, 16] }, { r: [2, 3], h: [4, 6] },
  { r: [1.8, 2.4], h: [3.6, 5] }, { r: [1.8, 2.5], h: [4, 5.5] }, { r: [4, 5.5], h: [12, 18] }, { r: [1.8, 2.4], h: [1.6, 3] },
];

/** Grid the free land is measured on, m. */
export const FOREST_CELL_M = 5;
/** Gaps narrower than twice this between lots and roads are verges, not woods, m. */
const CORE_M = 8;
/** Smallest patch of woods, m². */
const MIN_PATCH_M2 = 1_000;
/** Trees stand about this far apart, or farther on maps with so much forest that there would be
 * more than MAX_TREES of them. */
export const FOREST_SPACING_M = 10;
export const FOREST_MAX_TREES = 400_000;
/** Smallest canopy worth planting at the edge, m. */
const MIN_CROWN_M = 1.8;

/** Marks the cells whose centre lies in a polygon (outer ring and holes, even-odd). */
export function markPolygon(mask: Uint8Array, rings: Ring[], cols: number, rows: number, cellM = FOREST_CELL_M): void {
  let lo = Infinity, hi = -Infinity;
  for (const r of rings) for (const p of r) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  const cuts: number[] = [];
  for (let j = Math.max(0, Math.ceil(lo / cellM - 0.5)); j < rows && (j + 0.5) * cellM <= hi; j++) {
    const y = (j + 0.5) * cellM;
    cuts.length = 0;
    for (const r of rings) for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
      const p = r[a], q = r[b];
      if (p[1] > y !== q[1] > y) cuts.push(((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]);
    }
    cuts.sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c += 2) {
      const i1 = Math.min(cols - 1, Math.ceil(cuts[c + 1] / cellM - 0.5) - 1);
      for (let i = Math.max(0, Math.ceil(cuts[c] / cellM - 0.5)); i <= i1; i++) mask[j * cols + i] = 1;
    }
  }
}

/** `taken` marks the cells of a FOREST_CELL_M grid that are in use for anything else. `southern` woods
 * are of stone pine and holm oak. */
export function growForest(taken: Uint8Array, cols: number, rows: number, w: number, h: number, rng: Rng, southern = false): Forest {
  const cell = FOREST_CELL_M, n = cols * rows;
  const clear = distanceTransform((k) => taken[k] === 1, cols, rows, cell);
  // Opening: only land with a wide enough middle, and what lies round that middle.
  const core = distanceTransform((k) => clear[k] > CORE_M, cols, rows, cell);
  const wood = new Uint8Array(n);
  for (let k = 0; k < n; k++) if (!taken[k] && core[k] <= CORE_M) wood[k] = 1;
  dropSpecks(wood, cols, MIN_PATCH_M2 / (cell * cell));

  const patches = traceCells((k) => wood[k] === 1, cols, rows, cell, w, h)
    .map((rings) => ({ rings, areaM2: rings.reduce((a, r) => a + ringArea(r), 0) }))
    .sort((a, b) => b.areaM2 - a.areaM2);
  const areaM2 = patches.reduce((a, p) => a + p.areaM2, 0);

  const step = Math.max(FOREST_SPACING_M, Math.sqrt(areaM2 / FOREST_MAX_TREES));
  // Wider spacing goes with wider crowns, so the canopy still closes.
  const grow = Math.sqrt(step / FOREST_SPACING_M);
  const stands = new Noise2D(rng);
  const x: number[] = [], y: number[] = [], r: number[] = [], ht: number[] = [], species: number[] = [];
  for (let gy = 0; gy * step < h; gy++) for (let gx = 0; gx * step < w; gx++) {
    // The same draws for every place, planted or not, so one clearing does not shift all the rest.
    const px = (gx + rng.range(0.08, 0.92)) * step, py = (gy + rng.range(0.08, 0.92)) * step;
    const mix = rng.next(), kind = rng.next(), size = rng.next();
    if (px < 2 || py < 2 || px > w - 2 || py > h - 2) continue;
    const k = Math.min(rows - 1, Math.floor(py / cell)) * cols + Math.min(cols - 1, Math.floor(px / cell));
    // (A lot's corner can reach half a cell into the next one, so that one holds no trunk.)
    if (!wood[k] || clear[k] <= cell) continue;
    const edge = clear[k] - cell / 2;
    const conifers = 0.38 + 0.9 * stands.fbm(px / 420, py / 420, 3);
    const s = southern ? (edge < 9 && kind < 0.5 ? SHRUB : mix < conifers + 0.12 ? (kind < 0.93 ? STONE_PINE : CYPRESS) : HOLM_OAK) : mix < conifers ? (kind < 0.55 ? PINE : SPRUCE) : kind < (edge < 12 ? 0.45 : 0.12) ? BIRCH : kind < 0.62 ? 0 : kind < 0.9 ? 1 : 2;
    const z = SIZE[s];
    const crown = Math.min((z.r[0] + (z.r[1] - z.r[0]) * size) * grow, edge + 1);
    if (crown < MIN_CROWN_M) continue;
    x.push(px);
    y.push(py);
    r.push(crown);
    ht.push((z.h[0] + (z.h[1] - z.h[0]) * size) * Math.min(1, 0.55 + edge / 40));
    species.push(s);
  }
  return {
    patches, areaM2,
    trees: { x: Float32Array.from(x), y: Float32Array.from(y), r: Float32Array.from(r), h: Float32Array.from(ht), species: Uint8Array.from(species) },
  };
}

/** Clears connected groups of fewer than `min` marked cells. */
function dropSpecks(mask: Uint8Array, cols: number, min: number): void {
  const seen = new Uint8Array(mask.length);
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    const group = [s];
    seen[s] = 1;
    for (let q = 0; q < group.length; q++) {
      const k = group[q], i = k % cols;
      for (const m of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, k - cols, k + cols]) {
        if (m < 0 || m >= mask.length || !mask[m] || seen[m]) continue;
        seen[m] = 1;
        group.push(m);
      }
    }
    if (group.length < min) for (const k of group) mask[k] = 0;
  }
}
