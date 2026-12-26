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
/** Land that is dry for half the year. */
const DRY_RAMP: { t: number; c: RGB }[] = [
  { t: 0, c: [204, 198, 146] },
  { t: 0.45, c: [209, 195, 148] },
  { t: 0.8, c: [193, 172, 132] },
  { t: 1, c: [182, 162, 134] },
];
const SEA_SHALLOW: RGB = [128, 178, 214];
const SEA_DEEP: RGB = [70, 118, 172];
const LAKE: RGB = [112, 166, 208];
const RIVER: RGB = [104, 158, 204];

const BANK: RGB = [160, 178, 128];

/** Hillshade exaggeration: real city-scale slopes are gentle, so they are drawn 2x steeper. */
const Z_FACTOR = 2;

/** How brightly the sun lights a terrain cell: 1 on flat ground, less on slopes facing away. */
export function hillshade(t: Terrain): (i: number, j: number) => number {
  const { cols, rows, cellM, heights } = t;
  // Light from the north-west, 45° above the horizon.
  const az = (315 * Math.PI) / 180, alt = Math.PI / 4;
  const lx = Math.cos(alt) * Math.sin(az), ly = Math.cos(alt) * Math.cos(az), lz = Math.sin(alt);
  const at = (i: number, j: number) =>
    heights[Math.min(rows - 1, Math.max(0, j)) * cols + Math.min(cols - 1, Math.max(0, i))];
  return (i, j) => {
    // Central differences (x east, y north).
    const dzdx = ((at(i + 1, j) - at(i - 1, j)) / (2 * cellM)) * Z_FACTOR;
    const dzdy = ((at(i, j + 1) - at(i, j - 1)) / (2 * cellM)) * Z_FACTOR;
    const shade = (-dzdx * lx - dzdy * ly + lz) / Math.hypot(dzdx, dzdy, 1);
    return 0.55 + 0.45 * (shade / lz);
  };
}

export function shadeTerrain(t: Terrain, dry = false): Uint8ClampedArray {
  const { cols, rows, heights, water } = t;
  const out = new Uint8ClampedArray(cols * rows * 4);
  let lo = Infinity, hi = -Infinity, deep = 0;
  for (let k = 0; k < heights.length; k++) {
    if (water[k] === WATER.land) {
      lo = Math.min(lo, heights[k]);
      hi = Math.max(hi, heights[k]);
    } else if (water[k] === WATER.sea) deep = Math.min(deep, heights[k]);
  }
  const span = hi - lo || 1;
  const light = hillshade(t);

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      let c: RGB;
      const w = water[k];
      if (w !== WATER.land) {
        // Water itself is drawn as smooth shapes on top (WaterLayer). Under its edge, which cuts
        // across cells, the ground carries on in the colour of the land beside it (filled below).
        c = BANK;
      } else {
        c = ramp((heights[k] - lo) / span, dry ? DRY_RAMP : LAND_RAMP);
        const f = light(i, j);
        c = [c[0] * f, c[1] * f, c[2] * f];
      }
      const o = k * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  }
  const land = new Uint8Array(cols * rows);
  for (let k = 0; k < water.length; k++) land[k] = water[k] === WATER.land ? 1 : 0;
  spread(out, land, cols, rows, 2);
  return out;
}

/** Copies the colour of each marked cell into unmarked neighbours, `passes` cells deep. */
function spread(px: Uint8ClampedArray, mark: Uint8Array, cols: number, rows: number, passes: number): void {
  for (let pass = 0; pass < passes; pass++) {
    const was = mark.slice();
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (was[k]) continue;
      for (const [di, dj] of NEIGHBOURS) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= cols || b >= rows || !was[b * cols + a]) continue;
        px.copyWithin(k * 4, (b * cols + a) * 4, (b * cols + a) * 4 + 4);
        mark[k] = 1;
        break;
      }
    }
  }
}

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];

/** Water colours per cell (shallow to deep sea, lake, river), for the smooth water shapes to
 * sample. Land within two cells of water takes its neighbour's colour, so the shapes' edges,
 * which cut across cells, never pick up a land colour. */
export function shadeWater(t: Terrain): Uint8ClampedArray {
  const { cols, rows, heights, water } = t;
  let deep = 0;
  for (let k = 0; k < heights.length; k++) if (water[k] === WATER.sea) deep = Math.min(deep, heights[k]);
  const out = new Uint8ClampedArray(cols * rows * 4);
  const set = new Uint8Array(cols * rows);
  for (let k = 0; k < water.length; k++) {
    const w = water[k];
    if (w === WATER.land) continue;
    const c = w === WATER.sea ? mix(SEA_SHALLOW, SEA_DEEP, Math.min(1, heights[k] / (deep || -1))) : w === WATER.lake ? LAKE : RIVER;
    out.set([c[0], c[1], c[2], 255], k * 4);
    set[k] = 1;
  }
  spread(out, set, cols, rows, 2);
  return out;
}

function ramp(t: number, stops: { t: number; c: RGB }[]): RGB {
  for (let s = 1; s < stops.length; s++) {
    const a = stops[s - 1], b = stops[s];
    if (t <= b.t) return mix(a.c, b.c, (t - a.t) / (b.t - a.t));
  }
  return stops[stops.length - 1].c;
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
