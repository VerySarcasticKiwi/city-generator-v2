/** Village churches: one in the middle of every village, those round the city and those it has
 * grown over. (The big church of the old town and the parish churches of the newer districts are
 * placed as in any other city.) */

import type { Building } from "../buildings";
import type { DensityField } from "../density";
import { ringArea, ringCentroid } from "../geom";
import type { Parcel } from "../parcels";
import { churchOn, villageChurchOn } from "../special/landmarks";
import { ZONE } from "../zoning";
import { M } from "../dmath";

/** Farthest the church stands from the middle of its village, m. */
const REACH_M = 260;
const HOMES = new Set<number>([ZONE.mixed, ZONE.resLow, ZONE.resHigh, ZONE.suburban]);

export function addVillageChurches(buildings: Building[], parcels: Parcel[], d: DensityField, held: ReadonlySet<number>): Building[] {
  const add: Building[] = [], drop = new Set<number>();
  for (const v of [...(d.villages ?? []), ...d.centres.slice(1)]) {
    const near = parcels
      .map((p, i) => ({ p, i, r: M.hypot(p.outer[0][0] - v.x, p.outer[0][1] - v.y) }))
      .filter(({ p, i, r }) => r < REACH_M && HOMES.has(p.zone) && p.street.length && !held.has(i) && !drop.has(i))
      .map((q) => { const c = ringCentroid(q.p.outer); return { ...q, r: M.hypot(c[0] - v.x, c[1] - v.y) }; })
      .sort((a, b) => a.r - b.r || a.i - b.i);
    // A full-size church where a lot by the middle takes one, else a small one.
    const site = near.filter((q) => q.r < 110).map((q) => ({ ...q, plan: churchOn(q.p), small: false })).find((q) => q.plan)
      ?? near.map((q) => ({ ...q, plan: villageChurchOn(q.p), small: true })).find((q) => q.plan);
    if (!site?.plan) continue;
    const { nave, tower } = site.plan, base = { residents: 0, parcel: site.i, zone: site.p.zone, kind: "church" as const };
    drop.add(site.i);
    add.push(
      { ...base, outer: nave, roof: "gable", floors: site.small ? 2 : 3, heightM: site.small ? 8 : 13, footprintM2: Math.abs(ringArea(nave)) },
      { ...base, outer: tower, roof: "hip", floors: site.small ? 4 : 6, heightM: site.small ? 15 : 22, footprintM2: Math.abs(ringArea(tower)), pitch: 4 },
    );
  }
  return [...buildings.filter((b) => !drop.has(b.parcel)), ...add];
}
