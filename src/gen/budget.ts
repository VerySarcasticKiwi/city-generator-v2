/** Memory budget for a city and plain-language messages when a size is too much for the device.
 *
 * Measured on the largest allowed city (100,000 people, 70 km², coast): the generator worker
 * completes inside a 192 MB heap and the page holds about 185 MB in 2.5D. The estimate below
 * (both together, scaled mostly by area, since rasters and streets grow with land) is kept on
 * the safe side of those numbers. */

import type { CityParams } from "../params";

/** Agreed ceiling for one generated city (worker plus page), MB. */
export const MEMORY_BUDGET_MB = 512;

export function estimateMemoryMB(p: Pick<CityParams, "areaKm2" | "population">): number {
  return Math.round(60 + 4.5 * p.areaKm2 + 0.0008 * p.population);
}

/** A warning when the device reports little memory (Chrome's navigator.deviceMemory, in GB). */
export function memoryWarning(p: Pick<CityParams, "areaKm2" | "population">, deviceMemoryGB?: number): string | null {
  if (!deviceMemoryGB) return null;
  const need = estimateMemoryMB(p);
  if (need <= deviceMemoryGB * 1024 * 0.4) return null;
  return `A city this size needs about ${need} MB, which may be too much for this device. Try a smaller area.`;
}

/** Turns allocation failures from the worker into an actionable message. */
export function friendlyError(message: string): string {
  if (!message || /memory|allocation failed|invalid (typed )?array length|out of range/i.test(message)) {
    return "Ran out of memory generating a city this size on this device. Try a smaller area or population.";
  }
  return message;
}
