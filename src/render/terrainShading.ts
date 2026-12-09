/** Turns a terrain grid into RGBA pixels: elevation tint, hillshade and water colours.
 * Row 0 is the south edge, which matches a Three.js DataTexture's v = 0. */

import { WATER, type Terrain } from "../gen/terrain";

type RGB = [number, number, number];

const LAND_RAMP: { t: number; c: RGB }[] = [
  { t: 0, c: [178, 196, 142] }, // low meadow
  { t: 0.45, c: [196, 196, 152] },
  { t: 0.8, c: [190, 172, 134] }, // dry upland
  { t: 1, c: [176, 160, 136] },
];
const SEA_SHALLOW: RGB = [128, 178, 214];
const SEA_DEEP: RGB = [70, 118, 172];
const LAKE: RGB = [112, 166, 208];
const RIVER: RGB = [104, 158, 204];

/** Hillshade exaggeration: real city-scale slopes are gentle, so they are drawn 2x steeper. */
const Z_FACTOR = 2;

export function shadeTerrain(t: Terrain): Uint8ClampedArray {
  const { cols, rows, cellM, heights, water } = t;
  const out = new Uint8ClampedArray(cols * rows * 4);
  let lo = Infinity, hi = -Infinity, deep = 0;
  for (let k = 0; k < heights.length; k++) {
    if (water[k] === WATER.land) {
      lo = Math.min(lo, heights[k]);
      hi = Math.max(hi, heights[k]);
    } else if (water[k] === WATER.sea) deep = Math.min(deep, heights[k]);
  }
  const span = hi - lo || 1;
  // Light from the north-west, 45° above the horizon.
  const az = (315 * Math.PI) / 180, alt = Math.PI / 4;
  const lx = Math.cos(alt) * Math.sin(az), ly = Math.cos(alt) * Math.cos(az), lz = Math.sin(alt);
  const at = (i: number, j: number) =>
    heights[Math.min(rows - 1, Math.max(0, j)) * cols + Math.min(cols - 1, Math.max(0, i))];

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      let c: RGB;
      const w = water[k];
      if (w === WATER.sea) {
        c = mix(SEA_SHALLOW, SEA_DEEP, Math.min(1, heights[k] / (deep || -1)));
      } else if (w === WATER.lake) {
        c = LAKE;
      } else if (w === WATER.river) {
        c = RIVER;
      } else {
        c = ramp((heights[k] - lo) / span);
        // Hillshade from central differences (x east, y north).
        const dzdx = ((at(i + 1, j) - at(i - 1, j)) / (2 * cellM)) * Z_FACTOR;
        const dzdy = ((at(i, j + 1) - at(i, j - 1)) / (2 * cellM)) * Z_FACTOR;
        const n = Math.hypot(dzdx, dzdy, 1);
        const shade = (-dzdx * lx - dzdy * ly + lz) / n; // 0..1, flat ground = sin(alt)
        const f = 0.55 + 0.45 * (shade / lz); // flat ground keeps its colour
        c = [c[0] * f, c[1] * f, c[2] * f];
      }
      const o = k * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

function ramp(t: number): RGB {
  for (let s = 1; s < LAND_RAMP.length; s++) {
    const a = LAND_RAMP[s - 1], b = LAND_RAMP[s];
    if (t <= b.t) return mix(a.c, b.c, (t - a.t) / (b.t - a.t));
  }
  return LAND_RAMP[LAND_RAMP.length - 1].c;
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
