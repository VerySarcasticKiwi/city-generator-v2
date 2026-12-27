/** Procedural textures, drawn on canvases at start-up. Nothing is downloaded and no third-party
 * image is used (see ASSETS_LICENSES.md).
 *
 * Every texture is a tile of known real size, and meshes carry UVs in metres divided by that
 * size, so detail stays to scale on every building and road: a window is about 1.4 m wide on a
 * cottage and on a tower alike. Textures are near-white with darker detail; the mesh colour
 * (per building, per material) tints them. */

import * as THREE from "three";
import type { BuildingKind } from "../gen/buildings";

/** Real-world size of one tile, metres: [width, height]. Facade heights are one storey. */
export const TILE: Record<string, [number, number]> = {
  "facade-house": [4, 3],
  "facade-apartment": [3.5, 3],
  "facade-office": [1.5, 3.8],
  "facade-mixed": [4, 3.5],
  "facade-retail": [6, 4.5],
  "facade-industrial": [2, 8],
  "facade-farm": [4, 3],
  "roof-shingle": [2, 2],
  "roof-tile": [1.2, 1.2],
  "facade-townhouse": [3.2, 3.2],
  "facade-stone": [4, 5],
  "facade-shutters": [3.4, 3],
  "facade-balcony": [5.2, 3.1],
  "facade-college": [3.6, 4.2],
  "facade-school": [6, 4.2],
  "facade-hospital": [3.6, 4.2],
  "facade-plant": [6, 1.2],
  "facade-garage": [8.1, 3.1],
  "facade-mall": [12, 14],
  "roof-gravel": [6, 6],
  "roof-terrace": [3, 3],
  asphalt: [6, 6],
  setts: [2.4, 2.4],
  concrete: [3, 3],
  grass: [5, 5],
  ground: [20, 20],
};
export const FACADE_OF: Record<BuildingKind, string> = {
  house: "facade-house",
  apartment: "facade-apartment",
  office: "facade-office",
  mixed: "facade-mixed",
  retail: "facade-retail",
  industrial: "facade-industrial",
  farm: "facade-farm",
  barn: "facade-farm",
  station: "facade-mixed",
  terminal: "facade-office",
  hangar: "facade-industrial",
  townhouse: "facade-townhouse",
  tenement: "facade-townhouse",
  hotel: "facade-balcony",
  restaurant: "facade-retail",
  rowhouse: "facade-townhouse",
  townhall: "facade-stone",
  annex: "facade-farm",
  castle: "facade-stone",
  civic: "facade-stone",
  wall: "facade-plant",
  ruin: "facade-plant",
  tomb: "facade-plant",
  greenhouse: "facade-plant",
  church: "facade-stone",
  mall: "facade-mall",
  garage: "facade-garage",
  stadium: "facade-garage",
  arena: "facade-mall",
  theatre: "facade-stone",
  college: "facade-college",
  school: "facade-school",
  hospital: "facade-hospital",
  fire: "facade-townhouse",
  watertower: "facade-plant",
  chapel: "facade-stone",
  clubhouse: "facade-townhouse",
  dorm: "facade-apartment",
  plant: "facade-plant",
  chimney: "facade-plant",
};
/** The same for the painted houses of Mediterranean cities, where it is another: shutters on the old
 * houses, balconies on the blocks of flats. */
export const SOUTHERN_FACADE: Partial<Record<BuildingKind, string>> = {
  house: "facade-shutters", townhouse: "facade-shutters", rowhouse: "facade-shutters", farm: "facade-shutters", mixed: "facade-shutters", tenement: "facade-balcony", apartment: "facade-balcony",
};
/** Texture resolution, pixels per metre. */
const PPM = 64;

type Draw = (g: CanvasRenderingContext2D, w: number, h: number, m: (metres: number) => number, rnd: () => number) => void;

const DRAW: Record<string, Draw> = {
  "facade-house": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    g.fillStyle = "#e4e4e4"; // lap siding every 20 cm
    for (let y = 0; y < h; y += m(0.2)) g.fillRect(0, y, w, Math.max(1, m(0.02)));
    noise(g, w, h, rnd, 0.04);
    windowAt(g, m, 1.3, 0.9, 1.4, 1.5, h, "#56636f", "#ffffff");
  },
  "facade-farm": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    g.fillStyle = "#d9d9d9"; // board and batten
    for (let x = 0; x < w; x += m(0.3)) g.fillRect(x, 0, Math.max(1, m(0.04)), h);
    noise(g, w, h, rnd, 0.06);
    windowAt(g, m, 1.4, 0.9, 1.2, 1.4, h, "#4f5b66", "#f4f4f4");
  },
  "facade-apartment": (g, w, h, m, rnd) => {
    fill(g, w, h, "#f6f2ec");
    noise(g, w, h, rnd, 0.06);
    g.fillStyle = "#d8d2c8"; // floor slab line
    g.fillRect(0, 0, w, m(0.25));
    windowAt(g, m, 0.7, 0.95, 2.1, 1.6, h, "#4b5866", "#e8e4dc");
    g.fillStyle = "rgba(255,255,255,.35)"; // a little sky in the glass
    g.fillRect(m(0.75), h - m(2.5), m(0.5), m(1.5));
  },
  "facade-office": (g, w, h, m) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#e9f0f6");
    grad.addColorStop(1, "#b9c6d2");
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#8e98a2"; // spandrel at the slab
    g.fillRect(0, 0, w, m(0.9));
    g.fillStyle = "#6f7882"; // mullions
    g.fillRect(0, 0, m(0.07), h);
    g.fillRect(0, m(0.9), w, m(0.05));
  },
  "facade-mixed": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    g.fillStyle = "#e7dcd6"; // brick courses
    for (let y = 0; y < h; y += m(0.075)) g.fillRect(0, y, w, 1);
    for (let y = 0, row = 0; y < h; y += m(0.075), row++)
      for (let x = (row % 2) * m(0.11); x < w; x += m(0.22)) g.fillRect(x, y, 1, m(0.075));
    noise(g, w, h, rnd, 0.08);
    windowAt(g, m, 0.8, 1.0, 1.0, 1.8, h, "#47525d", "#f3eee8");
    windowAt(g, m, 2.4, 1.0, 1.0, 1.8, h, "#47525d", "#f3eee8");
  },
  // Slabs of a roof terrace.
  "roof-terrace": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    noise(g, w, h, rnd, 0.05, 2);
    g.fillStyle = "rgba(120,100,80,.16)"; // joints between the slabs
    for (let k = 0; k < 3; k += 0.5) { g.fillRect(m(k), 0, Math.max(1, m(0.03)), h); g.fillRect(0, m(k), w, Math.max(1, m(0.03))); }
  },
  // Small windows between louvred shutters, on plaster.
  "facade-shutters": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    noise(g, w, h, rnd, 0.06, 2);
    windowAt(g, m, 1.25, 0.85, 0.9, 1.45, h, "#46525c", "#f3efe6");
    for (const x of [0.72, 2.21]) {
      g.fillStyle = "#5f7f74";
      g.fillRect(m(x), h - m(2.34), m(0.47), m(1.53));
      g.fillStyle = "#4e6b61";
      for (let y = 0.9; y < 2.3; y += 0.14) g.fillRect(m(x + 0.05), h - m(y + 0.05), m(0.37), Math.max(1, m(0.04)));
    }
  },
  // Flats: a balcony across most of the front, with its shade on the wall, a glazed door and a window.
  "facade-balcony": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    noise(g, w, h, rnd, 0.05, 2);
    g.fillStyle = "#c3bbae"; // in the shade of the balcony above
    g.fillRect(m(0.5), 0, m(3.4), h);
    windowAt(g, m, 0.95, 0.1, 1.5, 2.2, h, "#46525e", "#efeae0");
    windowAt(g, m, 2.75, 0.9, 0.8, 1.4, h, "#46525e", "#efeae0");
    windowAt(g, m, 4.25, 1, 0.6, 1.2, h, "#4d5963", "#efeae0");
    g.fillStyle = "#fbf8f2"; // slab and parapet
    g.fillRect(m(0.4), h - m(0.95), m(3.6), m(0.95));
    g.fillStyle = "#d9d2c5";
    g.fillRect(m(0.4), h - m(0.2), m(3.6), m(0.06));
    g.fillStyle = "#a9a194";
    g.fillRect(m(0.4), h - m(0.05), m(3.6), m(0.05));
  },
  // Old-town house: lime plaster, one tall shuttered window per bay, a string course per storey.
  "facade-townhouse": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    noise(g, w, h, rnd, 0.07, 2);
    g.fillStyle = "#e2ddd4";
    g.fillRect(0, h - m(3.2) + m(0.05), w, Math.max(1, m(0.12)));
    g.fillStyle = "#9a9081"; // shutters
    g.fillRect(m(0.62), h - m(0.9 + 1.7), m(0.4), m(1.7));
    g.fillRect(m(2.18), h - m(0.9 + 1.7), m(0.4), m(1.7));
    windowAt(g, m, 1.1, 0.9, 1.0, 1.7, h, "#3f4852", "#f4f1ea");
  },
  // Church: coursed ashlar with one tall lancet window per bay.
  "facade-stone": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    g.fillStyle = "#d8d2c6";
    for (let y = 0, row = 0; y < h; y += m(0.4), row++) {
      g.fillRect(0, y, w, Math.max(1, m(0.03)));
      for (let x = (row % 2) * m(0.35); x < w; x += m(0.7)) g.fillRect(x, y, Math.max(1, m(0.03)), m(0.4));
    }
    noise(g, w, h, rnd, 0.1);
    g.fillStyle = "#3b4048";
    g.fillRect(m(1.6), h - m(1.2 + 3.4), m(0.8), m(3.4));
    g.beginPath();
    g.arc(m(2.0), h - m(1.2 + 3.4), m(0.4), Math.PI, 0);
    g.fill();
  },
  // Collegiate brick: running bond, a stone band at each floor and one tall window per bay.
  "facade-college": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    g.fillStyle = "#e6dcd6";
    for (let y = 0, row = 0; y < h; y += m(0.075), row++) {
      g.fillRect(0, y, w, Math.max(1, m(0.012)));
      for (let x = (row % 2) * m(0.11); x < w; x += m(0.22)) g.fillRect(x, y, Math.max(1, m(0.012)), m(0.075));
    }
    noise(g, w, h, rnd, 0.1);
    g.fillStyle = "#f6f2ea"; // limestone floor band
    g.fillRect(0, h - m(0.35), w, m(0.25));
    windowAt(g, m, 1.2, 0.9, 1.2, 2.5, h, "#3d4650", "#f4efe6");
  },
  // School: stack-bond brick with a ribbon of classroom windows (a 5.2 m band per 6 m bay).
  "facade-school": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    g.fillStyle = "#e2dad2";
    for (let y = 0; y < h; y += m(0.1)) g.fillRect(0, y, w, Math.max(1, m(0.012)));
    for (let x = 0; x < w; x += m(0.2)) g.fillRect(x, 0, Math.max(1, m(0.012)), h);
    noise(g, w, h, rnd, 0.08);
    g.fillStyle = "#f2efe9"; // precast sill and head bands
    g.fillRect(0, h - m(1.0), w, m(0.12));
    g.fillRect(0, h - m(3.0), w, m(0.18));
    windowAt(g, m, 0.4, 1.1, 2.55, 1.8, h, "#46525c", "#eceae4");
    windowAt(g, m, 3.05, 1.1, 2.55, 1.8, h, "#46525c", "#eceae4");
  },
  // Hospital: smooth panels with a punched window per 3.6 m bay, a spandrel band at each floor.
  "facade-hospital": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    noise(g, w, h, rnd, 0.03);
    g.fillStyle = "#e3e3df";
    g.fillRect(0, h - m(0.9), w, m(0.08));
    g.fillRect(0, 0, w, Math.max(1, m(0.04)));
    windowAt(g, m, 0.6, 1.0, 2.4, 2.0, h, "#4d6170", "#f2f3f1");
  },
  // Power plant: cast concrete and metal cladding, formwork lifts every 1.2 m, panel joints, no windows.
  "facade-plant": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    noise(g, w, h, rnd, 0.06, 2);
    g.fillStyle = "#dedcd8";
    g.fillRect(0, h - Math.max(1, m(0.03)), w, Math.max(1, m(0.03)));
    for (let x = 0; x < w; x += m(1.5)) g.fillRect(x, 0, Math.max(1, m(0.02)), h);
  },
  "facade-retail": (g, w, h, m, rnd) => {
    fill(g, w, h, "#f3f1ec");
    noise(g, w, h, rnd, 0.05);
    g.fillStyle = "#cfcac0"; // tilt-up panel joints and a parapet band
    g.fillRect(0, 0, Math.max(1, m(0.03)), h);
    g.fillRect(m(3), 0, Math.max(1, m(0.03)), h);
    g.fillRect(0, 0, w, m(0.6));
    g.fillStyle = "#56626e"; // storefront glass
    g.fillRect(m(0.4), h - m(3), m(2.2), m(3));
    g.fillStyle = "#8a949e";
    g.fillRect(m(1.45), h - m(3), m(0.1), m(3));
  },
  // Mall: tilt-up concrete panels 3 m wide with a cornice band, blank above a glazed shopfront
  // strip at street level (malls face inward; the outside walls are mostly blank).
  "facade-mall": (g, w, h, m, rnd) => {
    fill(g, w, h, "#f1ece3");
    noise(g, w, h, rnd, 0.04);
    g.fillStyle = "#d3cdc2";
    for (let x = 0; x < w; x += m(3)) g.fillRect(x, 0, Math.max(1, m(0.04)), h);
    g.fillRect(0, h - m(8.2), w, m(0.5)); // cornice on the one-storey concourse
    g.fillRect(0, h - m(12.6), w, m(0.6)); // and on the two-storey anchors
    g.fillStyle = "#56626e"; // shopfront glass
    g.fillRect(m(1), h - m(3.2), m(7), m(3.2));
    g.fillStyle = "#8a949e";
    for (let x = 1; x < 8; x += 1.75) g.fillRect(m(x), h - m(3.2), Math.max(1, m(0.08)), m(3.2));
  },
  // Parking deck: a concrete spandrel wall to waist height on each deck, open above, with columns
  // every 8.1 m (three parking stalls).
  "facade-garage": (g, w, h, m, rnd) => {
    fill(g, w, h, "#3a3d42");
    g.fillStyle = "#f4f3f0";
    g.fillRect(0, h - m(1.1), w, m(1.1)); // spandrel
    g.fillRect(0, 0, w, m(0.35)); // deck edge above
    g.fillRect(0, 0, m(0.45), h); // column
    noise(g, w, h, rnd, 0.05);
  },
  "facade-industrial": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    for (let x = 0; x < w; x += m(0.2)) {
      g.fillStyle = "#dfe2e4"; // corrugated cladding
      g.fillRect(x, 0, m(0.07), h);
    }
    noise(g, w, h, rnd, 0.04);
    g.fillStyle = "#c7ccd0";
    g.fillRect(0, h - m(0.4), w, m(0.4)); // concrete plinth
  },
  "roof-shingle": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    for (let y = 0, row = 0; y < h; y += m(0.2), row++) {
      g.fillStyle = "#cfcfcf";
      g.fillRect(0, y, w, Math.max(1, m(0.025)));
      for (let x = (row % 2) * m(0.17); x < w; x += m(0.34)) g.fillRect(x, y, Math.max(1, m(0.02)), m(0.2));
    }
    noise(g, w, h, rnd, 0.12);
  },
  // Clay pantiles: rounded courses 0.3 m wide, laid in rows 0.4 m up the slope.
  "roof-tile": (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    for (let x = 0; x < w; x += m(0.3)) {
      const grd = g.createLinearGradient(x, 0, x + m(0.3), 0);
      grd.addColorStop(0, "#d6d6d6");
      grd.addColorStop(0.5, "#ffffff");
      grd.addColorStop(1, "#bcbcbc");
      g.fillStyle = grd;
      g.fillRect(x, 0, m(0.3), h);
    }
    g.fillStyle = "#a8a8a8";
    for (let y = 0; y < h; y += m(0.4)) g.fillRect(0, y, w, Math.max(1, m(0.03)));
    noise(g, w, h, rnd, 0.1);
  },
  "roof-gravel": (g, w, h, _m, rnd) => {
    fill(g, w, h, "#f2f2f2");
    noise(g, w, h, rnd, 0.14);
  },
  asphalt: (g, w, h, _m, rnd) => {
    fill(g, w, h, "#f2f2f2");
    noise(g, w, h, rnd, 0.16);
  },
  concrete: (g, w, h, m, rnd) => {
    fill(g, w, h, "#ffffff");
    noise(g, w, h, rnd, 0.06);
    g.fillStyle = "#cfcbc4"; // expansion joints every 1.5 m
    for (let x = 0; x < w; x += m(1.5)) g.fillRect(x, 0, Math.max(1, m(0.02)), h);
    for (let y = 0; y < h; y += m(1.5)) g.fillRect(0, y, w, Math.max(1, m(0.02)));
  },
  // Granite setts about 10 × 20 cm in staggered courses, with dark joints.
  setts: (g, w, h, m, rnd) => {
    fill(g, w, h, "#6f6a64");
    const sh = m(0.12), sw = m(0.2), gap = Math.max(1, m(0.015));
    for (let row = 0, y = 0; y < h; row++, y += sh) {
      for (let x = row % 2 ? -sw / 2 : 0; x < w; x += sw) {
        const v = 215 + Math.floor(rnd() * 40);
        g.fillStyle = `rgb(${v},${v - 4},${v - 10})`;
        g.fillRect(x + gap, y + gap, sw - 2 * gap, sh - 2 * gap);
      }
    }
    noise(g, w, h, rnd, 0.05);
  },
  grass: (g, w, h, _m, rnd) => {
    fill(g, w, h, "#ffffff");
    for (let k = 0; k < w * h * 0.08; k++) {
      const v = 200 + Math.floor(rnd() * 55);
      g.fillStyle = `rgb(${v - 20},${v},${v - 30})`;
      g.fillRect(rnd() * w, rnd() * h, 1, 2);
    }
  },
  ground: (g, w, h, _m, rnd) => {
    fill(g, w, h, "#ffffff");
    noise(g, w, h, rnd, 0.03, 2);
  },
};

const cache = new Map<string, THREE.Texture>();

/** The texture for a name in TILE, created once. Browser only (needs a canvas). */
export function texture(name: string, maxAnisotropy = 8): THREE.Texture {
  const hit = cache.get(name);
  if (hit) return hit;
  const [tw, th] = TILE[name];
  const ppm = name === "ground" ? 16 : PPM;
  const w = Math.round(tw * ppm), h = Math.round(th * ppm);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d")!;
  let seed = [...name].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const rnd = () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 4294967296);
  DRAW[name](g, w, h, (metres) => Math.round(metres * ppm), rnd);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  cache.set(name, tex);
  return tex;
}

function fill(g: CanvasRenderingContext2D, w: number, h: number, c: string) {
  g.fillStyle = c;
  g.fillRect(0, 0, w, h);
}

/** Speckle: darkens random pixels by up to `amount`. */
function noise(g: CanvasRenderingContext2D, w: number, h: number, rnd: () => number, amount: number, size = 1) {
  const n = Math.floor((w * h) / (size * size) * 0.5);
  for (let k = 0; k < n; k++) {
    g.fillStyle = `rgba(0,0,0,${(rnd() * amount).toFixed(3)})`;
    g.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h), size, size);
  }
}

/** A window x0..x0+ww metres across, sill at y0 metres above the floor (canvas y grows down). */
function windowAt(g: CanvasRenderingContext2D, m: (v: number) => number, x0: number, y0: number, ww: number, wh: number, h: number, glass: string, frame: string) {
  const f = 0.08;
  g.fillStyle = frame;
  g.fillRect(m(x0 - f), h - m(y0 + wh + f), m(ww + 2 * f), m(wh + 2 * f));
  g.fillStyle = glass;
  g.fillRect(m(x0), h - m(y0 + wh), m(ww), m(wh));
  g.fillStyle = frame; // glazing bar
  g.fillRect(m(x0 + ww / 2 - 0.03), h - m(y0 + wh), m(0.06), m(wh));
}

/** The glass in each facade tile, [x, sill height, width, height] in metres, matching DRAW. */
const GLASS: Record<string, [number, number, number, number][]> = {
  "facade-house": [[1.3, 0.9, 1.4, 1.5]],
  "facade-farm": [[1.4, 0.9, 1.2, 1.4]],
  "facade-apartment": [[0.7, 0.95, 2.1, 1.6]],
  "facade-shutters": [[1.25, 0.85, 0.9, 1.45]],
  "facade-balcony": [[0.95, 0.95, 1.5, 1.35], [2.75, 0.95, 0.8, 1.35], [4.25, 1, 0.6, 1.2]],
  "facade-office": [[0.07, 0.95, 1.43, 2.85]],
  "facade-mixed": [[0.8, 1.0, 1.0, 1.8], [2.4, 1.0, 1.0, 1.8]],
  "facade-townhouse": [[1.1, 0.9, 1.0, 1.7]],
  "facade-stone": [[1.6, 1.2, 0.8, 3.6]],
  "facade-college": [[1.2, 0.9, 1.2, 2.5]],
  "facade-school": [[0.4, 1.1, 2.55, 1.8], [3.05, 1.1, 2.55, 1.8]],
  "facade-hospital": [[0.6, 1.0, 2.4, 2.0]],
  "facade-retail": [[0.4, 0, 2.2, 3]],
  "facade-mall": [[1, 0, 7, 3.2]],
  "facade-garage": [[0.45, 1.1, 7.65, 1.65]],
};
const maskCache = new Map<string, THREE.Texture>();

/** White where a facade tile has glass, black elsewhere: the night window glow mask. */
export function windowMask(name: string): THREE.Texture | null {
  if (!GLASS[name]) return null;
  const hit = maskCache.get(name);
  if (hit) return hit;
  const [tw, th] = TILE[name];
  const ppm = 16, w = Math.round(tw * ppm), h = Math.round(th * ppm);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d")!;
  fill(g, w, h, "#000000");
  g.fillStyle = "#ffffff";
  const m = (v: number) => Math.round(v * ppm);
  for (const [x0, y0, ww, wh] of GLASS[name]) g.fillRect(m(x0), h - m(y0 + wh), m(ww), m(wh));
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  maskCache.set(name, tex);
  return tex;
}
