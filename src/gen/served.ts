/** Built-up zoning the streets never reached. Zoning is drawn from density before any local street
 * exists, so some land zoned for building ends up with no street to front: beyond the last streets
 * at the edge of town, or cut off between highways. Such land is left as open country (rural), as
 * on a real map, where the town stops where its streets do. */

import type { Terrain } from "./terrain";
import { WATER } from "./terrain";
import { ZONE, type Zoning } from "./zoning";
import type { RoadGraph } from "./roads/graph";
import { specsOf } from "./roads/classes";
import { distToSegment, type P2, type Ring } from "./geom";

/** Zones that only make sense with streets and lots. */
const BUILT = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.commercial, ZONE.industrial]);
/** Unserved patches smaller than this stay as zoned (gaps round junctions and bulbs), m². */
export const UNSERVED_MIN_M2 = 10_000;

/** Where a ring crosses the horizontal line at y. */
function crossingsAt(r: Ring, y: number): number[] {
  const out: number[] = [];
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if (a[1] > y !== b[1] > y) out.push(((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]);
  }
  return out;
}

/** Turns built-up zoning outside every block and held site, and off every road's right-of-way,
 * into rural land, in patches of a hectare or more. Returns the area changed, m². */
export function retireUnserved(t: Terrain, z: Zoning, blocks: { outer: Ring; holes: Ring[] }[], held: Ring[], g: RoadGraph): number {
  const { cols, rows, cellM } = t;
  const covered = new Uint8Array(cols * rows);
  const fill = (ring: Ring, holes: Ring[] = []) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    // Row by row: where the row's middle crosses the outline, everything between pairs is inside.
    const i0 = Math.max(0, Math.floor(x0 / cellM)), i1 = Math.min(cols - 1, Math.floor(x1 / cellM));
    for (let j = Math.max(0, Math.floor(y0 / cellM)); j <= Math.min(rows - 1, Math.floor(y1 / cellM)); j++) {
      const y = (j + 0.5) * cellM;
      const xs = crossingsAt(ring, y);
      for (const h of holes) xs.push(...crossingsAt(h, y));
      xs.sort((a, b) => a - b);
      let inside = false, q = 0;
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * cellM;
        while (q < xs.length && xs[q] <= x) { inside = !inside; q++; }
        if (inside) covered[j * cols + i] = 1;
      }
    }
  };
  for (const b of blocks) fill(b.outer, b.holes);
  for (const r of held) fill(r);
  const specs = specsOf(g);
  for (const e of g.edges) {
    const A: P2 = [g.nodes[e.a].x, g.nodes[e.a].y], B: P2 = [g.nodes[e.b].x, g.nodes[e.b].y];
    const r = specs[e.cls].rightOfWayM / 2 + 10;
    for (let j = Math.max(0, Math.floor((Math.min(A[1], B[1]) - r) / cellM)); j <= Math.min(rows - 1, Math.floor((Math.max(A[1], B[1]) + r) / cellM)); j++)
      for (let i = Math.max(0, Math.floor((Math.min(A[0], B[0]) - r) / cellM)); i <= Math.min(cols - 1, Math.floor((Math.max(A[0], B[0]) + r) / cellM)); i++) {
        const k = j * cols + i;
        if (!covered[k] && distToSegment([(i + 0.5) * cellM, (j + 0.5) * cellM], A, B) <= r) covered[k] = 1;
      }
  }
  const open = (k: number) => !covered[k] && BUILT.has(z.zone[k]) && t.water[k] === WATER.land;
  const seen = new Uint8Array(cols * rows);
  const minCells = Math.ceil(UNSERVED_MIN_M2 / (cellM * cellM));
  let changed = 0;
  for (let s = 0; s < cols * rows; s++) {
    if (seen[s] || !open(s)) continue;
    const patch = [s];
    seen[s] = 1;
    for (let q = 0; q < patch.length; q++) {
      const u = patch[q], i = u % cols, j = (u / cols) | 0;
      if (i > 0 && !seen[u - 1] && open(u - 1)) { seen[u - 1] = 1; patch.push(u - 1); }
      if (i < cols - 1 && !seen[u + 1] && open(u + 1)) { seen[u + 1] = 1; patch.push(u + 1); }
      if (j > 0 && !seen[u - cols] && open(u - cols)) { seen[u - cols] = 1; patch.push(u - cols); }
      if (j < rows - 1 && !seen[u + cols] && open(u + cols)) { seen[u + cols] = 1; patch.push(u + cols); }
    }
    if (patch.length < minCells) continue;
    for (const k of patch) z.zone[k] = ZONE.rural;
    changed += patch.length * cellM * cellM;
  }
  return changed;
}
