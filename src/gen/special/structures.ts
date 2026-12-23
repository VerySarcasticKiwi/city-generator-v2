/** Buildings that belong to the railway and the airport: the depot, the terminal and hangars, and port sheds.
 * They sit on transport land, not private lots, so `parcel` is -1 and nobody lives in them. */

import type { Building } from "../buildings";
import { ZONE } from "../zoning";
import { ringArea, type Ring } from "../geom";
import type { Transport } from "./transport";

export function transportBuildings(tr: Transport): Building[] {
  const out: Building[] = [];
  const add = (outer: Ring, kind: Building["kind"], floors: number, heightM: number, roof: Building["roof"]) =>
    out.push({ outer, kind, roof, floors, heightM, residents: 0, parcel: -1, zone: ZONE.transport, footprintM2: Math.abs(ringArea(outer)) });
  // Two-storey brick depot with a hipped roof, as in most US railroad towns.
  if (tr.rail?.station) add(tr.rail.station.building, "station", 2, 9, "hip");
  if (tr.airport) {
    const big = tr.airport.lengthM >= 2000;
    add(tr.airport.terminal, "terminal", big ? 2 : 1, big ? 12 : 5, "flat");
    for (const h of tr.airport.hangars) add(h, "hangar", 1, big ? 14 : 9, "flat");
  }
  // Port transit sheds: single-storey steel, 10 m to the eaves. A small harbour has net lofts and
  // boat sheds with a pitched roof.
  if (tr.port) for (const s of tr.port.sheds) { if (tr.port.harbour) add(s, "hangar", 1, 5, "gable"); else add(s, "hangar", 1, 10, "flat"); }
  return out;
}
