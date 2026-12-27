/** Data overlays drawn over the terrain: one sequential ramp, light to dark.
 * Orange, because blue already means water on this map. */

import type { City } from "../gen/types";
import { SHORE } from "../gen/med/seafront";
import { zoneLabel, type ZoneId } from "../gen/zoning";

export type OverlayKind = "none" | "density" | "landValue" | "zoning" | "roads" | "buses" | "euro";

/** Orange ramp, light to dark, ending at a deep burnt orange. */
const RAMP: [number, number, number][] = [
  [0xfd, 0xe6, 0xd6],
  [0xf9, 0xb9, 0x8f],
  [0xf4, 0x72, 0x30],
  [0xc9, 0x4f, 0x12],
  [0x7a, 0x2c, 0x05],
];

export function rampColor(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  const f = x - i;
  const a = RAMP[i], b = RAMP[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

export const RAMP_CSS = `linear-gradient(to right, ${RAMP.map((c) => `rgb(${c.join(",")})`).join(", ")})`;

/** Rounds up to a readable legend maximum (1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 × 10ⁿ). */
export function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export interface OverlayImage {
  pixels: Uint8ClampedArray;
  /** Legend: value at the dark end, and its label. */
  max: number;
  unit: string;
  /** Legend title, when the overlay sets its own. */
  title?: string;
  /** For categorical overlays: legend entries in display order. Line entries carry a width in
   * pixels and are drawn as a line swatch, with a note under the label. */
  categories?: { label: string; color: string; note?: string; linePx?: number }[];
}

/** Zoning colours follow the US planning convention (APA Land-Based Classification Standards):
 * yellows for housing, darker with density; reds for commerce; purple for industry; green for parks. */
export const ZONE_COLORS: Record<Exclude<ZoneId, 0>, [number, number, number]> = {
  1: [0x8b, 0x1a, 0x1a],
  2: [0xd9, 0x76, 0x3a],
  3: [0xc9, 0x9a, 0x1e],
  4: [0xe8, 0xd0, 0x5c],
  5: [0xf6, 0xec, 0xae],
  6: [0xdc, 0x4a, 0x4a],
  7: [0x8e, 0x6b, 0xb8],
  8: [0x4f, 0x9a, 0x45],
  9: [0xe4, 0xe8, 0xd6],
  10: [0x5a, 0x60, 0x6b],
  11: [0x2f, 0x6f, 0xa8],
};
/** Hotels by the sea of a Mediterranean city. */
const HOTELS: [number, number, number] = [0xe0, 0x7f, 0xa8];
const ZONE_ORDER: Exclude<ZoneId, 0>[] = [1, 2, 6, 3, 4, 5, 7, 11, 10, 8, 9];

function zoningImage(city: City): OverlayImage {
  const zone = city.zoning.zone, hotels = city.density.resort;
  const pixels = new Uint8ClampedArray(zone.length * 4);
  for (let k = 0; k < zone.length; k++) {
    const z = zone[k] as ZoneId;
    if (z === 0) continue;
    const c = hotels?.on[k] === SHORE.hotels || hotels?.on[k] === SHORE.front ? HOTELS : ZONE_COLORS[z];
    const o = k * 4;
    pixels[o] = c[0];
    pixels[o + 1] = c[1];
    pixels[o + 2] = c[2];
    pixels[o + 3] = z === 9 ? 90 : 215;
  }
  return {
    pixels,
    max: 1,
    unit: "",
    categories: ZONE_ORDER.flatMap((z) => [{ label: zoneLabel(z, !!city.params.euro), color: `rgb(${ZONE_COLORS[z].join(",")})` }, ...(z === 3 && hotels?.on.some((v) => v === SHORE.hotels || v === SHORE.front) ? [{ label: "Hotels", color: `rgb(${HOTELS.join(",")})` }] : [])]),
  };
}

export function overlayImage(city: City, kind: Exclude<OverlayKind, "none" | "roads" | "buses" | "euro">): OverlayImage {
  if (kind === "zoning") return zoningImage(city);
  const { cols, rows, cellM } = city.terrain;
  const src = kind === "density" ? city.density.people : city.density.landValue;
  const factor = kind === "density" ? 1e6 / (cellM * cellM) : 1; // people per cell -> per km²
  let peak = 0;
  for (const v of src) peak = Math.max(peak, v * factor);
  const max = kind === "density" ? niceCeil(peak) : 1;
  const pixels = new Uint8ClampedArray(cols * rows * 4);
  for (let k = 0; k < src.length; k++) {
    const t = (src[k] * factor) / max;
    if (t <= 0) continue;
    const [r, g, b] = rampColor(t);
    const o = k * 4;
    pixels[o] = r;
    pixels[o + 1] = g;
    pixels[o + 2] = b;
    // Near-zero recedes into the terrain; dense areas are nearly opaque.
    pixels[o + 3] = Math.round(255 * Math.min(0.88, 0.15 + 0.9 * Math.sqrt(t)));
  }
  return { pixels, max, unit: kind === "density" ? "people/km²" : "relative" };
}
