/** Houses in the country: gravel tracks that leave the main roads and the last streets of the town
 * and run a few hundred metres in among the groves, with a villa or a small farm every fifty metres or so on either side. */

import { distToSegment, ringArea, type P2, type Ring } from "../geom";
import type { Block } from "../blocks";
import type { Parcel } from "../parcels";
import { EURO_SPECS } from "../roads/classes";
import type { RoadGraph } from "../roads/graph";
import type { Rng } from "../rng";
import { ZONE } from "../zoning";
import { M } from "../dmath";

/** Width of a track, and how long they are, m. */
const TRACK_M = 3.6, LENGTH_M: [number, number] = [70, 520];
/** A plot's width along the track and depth, m. */
const PLOT_W_M = 34, PLOT_D_M = 42;
/** Mean distance between the places on one side of a road where a track may leave, m. */
const APART_M = 130;
/** Between one plot and the next along a track, and between tracks, m. */
const GAP_M: [number, number] = [6, 45], TRACKS_CLEAR_M = 95;

export interface CountryHouses { tracks: Ring[]; plots: { block: Block; parcel: Parcel }[] }

/** `share` 0 to 1 is how thickly the country is settled. `open` tells whether a place is free. */
export function siteVillas(g: RoadGraph, bounds: { widthM: number; heightM: number }, open: (x: number, y: number) => boolean, blocks: Block[], share: number, rng: Rng): CountryHouses {
  const tracks: Ring[] = [], plots: CountryHouses["plots"] = [], ends: [P2, P2][] = [];
  if (share <= 0) return { tracks, plots };
  const free = (q: P2, own: number): boolean => q[0] > 8 && q[1] > 8 && q[0] < bounds.widthM - 8 && q[1] < bounds.heightM - 8 && open(q[0], q[1])
    && g.edgesNear(q[0] - 30, q[1] - 30, q[0] + 30, q[1] + 30).every((k) => {
      const e = g.edges[k];
      return k === own || distToSegment(q, [g.nodes[e.a].x, g.nodes[e.a].y], [g.nodes[e.b].x, g.nodes[e.b].y]) > EURO_SPECS[e.cls].rightOfWayM / 2 + 4;
    });
  g.edges.forEach((e, k) => {
    const a = g.nodes[e.a], b = g.nodes[e.b], l = M.hypot(b.x - a.x, b.y - a.y);
    for (const side of [1, -1]) {
      const u = rng.next(), s = rng.range(0.1, 0.9) * l, lean = rng.range(-0.3, 0.3), want = rng.range(LENGTH_M[0], LENGTH_M[1]);
      if ((e.cls !== "arterial" && e.cls !== "local") || e.bridge || l < 8 || u > (l / APART_M) * (0.12 + 0.88 * share)) continue;
      const t: P2 = [(b.x - a.x) / l, (b.y - a.y) / l], n: P2 = [-t[1] * side, t[0] * side];
      const d: P2 = [n[0] * M.cos(lean) + t[0] * M.sin(lean), n[1] * M.cos(lean) + t[1] * M.sin(lean)], v: P2 = [-d[1], d[0]];
      const at = (along: number, off: number): P2 => [a.x + t[0] * s + d[0] * along + v[0] * off, a.y + t[1] * s + d[1] * along + v[1] * off];
      const from = EURO_SPECS[e.cls].pavementM / 2 - 0.5, verge = EURO_SPECS[e.cls].rightOfWayM / 2;
      let to = verge;
      while (to < want && free(at(to + 12, 0), k)) to += 12;
      if (to < LENGTH_M[0]) continue;
      const mid = at(to / 2, 0), tip = at(to, 0), mouth = at(0, 0);
      if (ends.some(([p, q]) => [mid, tip, mouth].some((c) => distToSegment(c, p, q) < TRACKS_CLEAR_M))) continue;
      const mine: { along: number; off: number }[] = [];
      for (const hand of [1, -1]) for (let y = verge + 8 + rng.range(GAP_M[0], GAP_M[1]); y + PLOT_W_M < to; y += PLOT_W_M + rng.range(GAP_M[0], GAP_M[1])) {
        let ok = rng.next() < 0.35 + 0.5 * share;
        for (let i = 0; i <= 3 && ok; i++) for (let j = 0; j <= 4 && ok; j++) ok = free(at(y + (i * PLOT_W_M) / 3, hand * (TRACK_M / 2 + 1 + (j * PLOT_D_M) / 4)), -1);
        if (ok) mine.push({ along: y, off: hand });
      }
      if (!mine.length) continue;
      // As far as the last house.
      const end = Math.max(...mine.map((m) => m.along)) + 0.6 * PLOT_W_M, h = TRACK_M / 2;
      tracks.push([at(from, -h), at(end, -h), at(end, h), at(from, h)]);
      ends.push([mouth, at(end, 0)]);
      for (const m of mine) {
        const o = m.off * (h + 1);
        let outer: Ring = [at(m.along, o), at(m.along + PLOT_W_M, o), at(m.along + PLOT_W_M, o + m.off * PLOT_D_M), at(m.along, o + m.off * PLOT_D_M)], front = 0;
        if (ringArea(outer) < 0) { outer = [...outer].reverse(); front = 2; }
        const street: [P2, P2] = [outer[front], outer[front + 1]], areaM2 = PLOT_W_M * PLOT_D_M, id = blocks.length + plots.length;
        plots.push({
          block: { id, outer, holes: [], areaM2, frontage: outer.map((_, i) => i === front), edge: true },
          parcel: { outer, holes: [], zone: ZONE.rural, areaM2, frontageM: PLOT_W_M, street: [street], block: id },
        });
      }
    }
  });
  return { tracks, plots };
}
