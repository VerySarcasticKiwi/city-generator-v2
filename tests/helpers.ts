import type { City } from "../src/gen/types";
import type { Building } from "../src/gen/buildings";
import { cellIndex } from "../src/gen/roads/field";
import { ringCentroid } from "../src/gen/geom";

export function landValueAt(c: City, b: Building): number {
  const p = ringCentroid(c.parcels[b.parcel].outer);
  return c.density.landValue[cellIndex(c.terrain, p[0], p[1])];
}
