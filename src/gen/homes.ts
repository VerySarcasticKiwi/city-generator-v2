/**
 * Who lives where: how many people each building holds comfortably, and how residents are shared
 * out so that nobody is left without a home and no house is packed.
 *
 * Every home takes people in proportion to the density of its neighbourhood, up to what its size
 * allows; whoever does not fit is spread over the homes across town that still have room.
 */

import type { Building } from "./buildings";
import { ZONE } from "./zoning";

/** Most people in a house (a large duplex, or three generations under one roof). */
export const HOUSE_MAX_RESIDENTS = 10;

/** Share of a building's floors that is homes, by zone. */
export const RESIDENTIAL_SHARE: Partial<Record<number, number>> = {
  [ZONE.resLow]: 1, [ZONE.suburban]: 1, [ZONE.resHigh]: 1, [ZONE.mixed]: 0.7, [ZONE.rural]: 1, [ZONE.cbd]: 0.15,
};

/** The most people a building houses at `floors` storeys: 40 m² of house or 25 m² of flat each. */
export function homeCapacity(b: Pick<Building, "kind" | "zone" | "footprintM2">, floors: number): number {
  const area = b.footprintM2 * floors;
  switch (b.kind) {
    case "house":
    case "farm": return Math.max(4, Math.min(HOUSE_MAX_RESIDENTS, area / 40));
    case "townhouse": return area / 30;
    case "rowhouse": return Math.min(6, area / 30);
    case "tenement":
    case "apartment":
    case "mixed":
    case "office": return (area * (RESIDENTIAL_SHARE[b.zone] ?? 0)) / 25;
    default: return 0;
  }
}

/** Shares `people` over homes in proportion to `demand`, none above its `capacity`. If the town
 * has not enough homes, all are filled beyond capacity alike. */
export function shareOut(people: number, demand: number[], capacity: number[]): number[] {
  const out = new Array<number>(demand.length).fill(0);
  let left = people;
  const open = demand.map((_, i) => i).filter((i) => demand[i] > 0 && capacity[i] > 0);
  // Fill up the homes that would overflow, then share the rest over the others.
  let rest = open;
  while (rest.length && left > 0) {
    const sum = rest.reduce((s, i) => s + demand[i], 0);
    const k = left / sum;
    const full = rest.filter((i) => demand[i] * k >= capacity[i]);
    if (!full.length) {
      for (const i of rest) out[i] = demand[i] * k;
      return out;
    }
    for (const i of full) { out[i] = capacity[i]; left -= capacity[i]; }
    const set = new Set(full);
    rest = rest.filter((i) => !set.has(i));
  }
  if (left > 1e-6) {
    const cap = open.reduce((s, i) => s + capacity[i], 0);
    if (cap > 0) for (const i of open) out[i] += (left * capacity[i]) / cap;
  }
  return out;
}

/** Brings the residents of a list of buildings to `people` in all, after landmarks replaced some
 * homes: the missing ones move into spare room across town, evenly; a surplus shrinks everyone. */
export function settle(buildings: Building[], people: number): void {
  const homes = buildings.filter((b) => b.residents > 0);
  const now = homes.reduce((s, b) => s + b.residents, 0);
  if (!now) return;
  if (now >= people) {
    for (const b of homes) b.residents *= people / now;
    return;
  }
  const missing = people - now;
  const spare = homes.map((b) => Math.max(0, homeCapacity(b, b.floors) - b.residents));
  const room = spare.reduce((s, v) => s + v, 0);
  if (room >= missing) homes.forEach((b, i) => { b.residents += (missing * spare[i]) / room; });
  else homes.forEach((b, i) => { b.residents = (b.residents + spare[i]) * (people / (now + room)); });
}
