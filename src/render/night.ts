/** Night view: where the lights are, and how they are drawn.
 *
 * Street lights follow every named street in built-up land at real spacings (North American
 * practice: about 35-45 m on local streets, staggered; 40 m on both sides of arterials; 60 m
 * high-mast lights on urban highways; 22 m wall lanterns in old-town lanes), wherever a street
 * passes buildings. Roads through open country stay dark, as they do in reality. The airport has runway edge lights (white), threshold bars
 * (green) and taxiway edge lights (blue); the port, rail yard and station platform are
 * floodlit. Each light is a pool of light on the ground, drawn additively.
 *
 * Window glow is in the building facades (see `litWindows`): each window bay of each floor is
 * lit or dark by a hash of the building, bay and floor, so lit windows scatter like real ones. */

import * as THREE from "three";
import { pointInRing } from "../gen/buildings";
import type { City } from "../gen/types";
import type { P2, Ring } from "../gen/geom";
import { widestM, type RoadClass } from "../gen/roads/classes";

export interface Light {
  x: number;
  y: number;
  /** Radius of the pool of light on the ground, metres. */
  r: number;
  /** Linear RGB at the centre of the pool. */
  color: [number, number, number];
  /** Height, where the lamp stands on a bridge (else it lies on the flat map). */
  z?: number;
}

/** Warm-white LED (about 3000 K), the common North American retrofit. */
const LED: [number, number, number] = [1.0, 0.78, 0.52];
/** High-pressure sodium, still usual on highways. */
const SODIUM: [number, number, number] = [1.0, 0.55, 0.2];
/** Old-town lanterns: warmer and dimmer. */
const LANTERN: [number, number, number] = [1.0, 0.62, 0.3];
const RUNWAY: [number, number, number] = [1.0, 0.95, 0.85];
const TAXI: [number, number, number] = [0.2, 0.35, 1.0];
const THRESHOLD: [number, number, number] = [0.2, 1.0, 0.35];
const FLOOD: [number, number, number] = [0.95, 0.9, 0.8];

interface StreetLighting {
  spacingM: number;
  /** Both sides at each step, or alternating sides (staggered). */
  both: boolean;
  r: number;
  color: [number, number, number];
  gain: number;
}
export const STREET_LIGHTING: Record<RoadClass, StreetLighting> = {
  lane: { spacingM: 22, both: false, r: 10, color: LANTERN, gain: 0.3 },
  local: { spacingM: 40, both: false, r: 17, color: LED, gain: 0.22 },
  arterial: { spacingM: 40, both: true, r: 20, color: LED, gain: 0.17 },
  highway: { spacingM: 60, both: true, r: 28, color: SODIUM, gain: 0.2 },
  ramp: { spacingM: 45, both: false, r: 18, color: SODIUM, gain: 0.22 },
};

export function nightLights(city: City): Light[] {
  const out: Light[] = [];
  // A street is lit where it runs past buildings: within about 100 m of one. Zoning alone is not
  // enough, because land along a highway is zoned long before anything is built on it.
  const CELL = 50, cols = Math.ceil(city.bounds.widthM / CELL) + 1, rows = Math.ceil(city.bounds.heightM / CELL) + 1;
  const built = new Uint8Array(cols * rows);
  for (const bd of city.buildings) {
    const [x, y] = centroid(bd.outer);
    const i = Math.floor(x / CELL), j = Math.floor(y / CELL);
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const ii = i + di, jj = j + dj;
      if (ii >= 0 && jj >= 0 && ii < cols && jj < rows && di * di + dj * dj <= 5) built[jj * cols + ii] = 1;
    }
  }
  const lit = (x: number, y: number) => {
    const i = Math.floor(x / CELL), j = Math.floor(y / CELL);
    return i >= 0 && j >= 0 && i < cols && j < rows && built[j * cols + i] === 1;
  };
  const scale = (c: [number, number, number], k: number): [number, number, number] => [c[0] * k, c[1] * k, c[2] * k];

  for (const s of city.names?.streets ?? []) {
    const L = STREET_LIGHTING[s.cls];
    const side = widestM(s.cls, !!city.roads.euro) / 2 - 0.5;
    // Start half a step in so lights at the ends of joined streets do not double up.
    let k = 0;
    walk(s.path, L.spacingM, L.spacingM / 2, (p, dir) => {
      k++;
      const nx = -dir[1], ny = dir[0];
      const sides = L.both ? [1, -1] : [k % 2 ? 1 : -1];
      // Each pole is tested where it stands (at the kerb), so none lands just past the lit area.
      for (const sd of sides) {
        const x = p[0] + nx * side * sd, y = p[1] + ny * side * sd;
        if (lit(x, y)) out.push({ x, y, r: L.r, color: scale(L.color, L.gain) });
      }
    });
  }

  // Mall car parks: LED pole lights on a 36 m grid along the aisles, clear of the buildings.
  for (const l of city.landmarks ?? []) {
    const mine = city.buildings.filter((b) => b.parcel === l.parcel);
    for (const ring of l.parking) {
      const u = l.dir, n = [-u[1], u[0]];
      const o = ring[0];
      let u0 = Infinity, u1 = -Infinity, n0 = Infinity, n1 = -Infinity;
      for (const p of ring) {
        const su = (p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1], sn = (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1];
        u0 = Math.min(u0, su); u1 = Math.max(u1, su); n0 = Math.min(n0, sn); n1 = Math.max(n1, sn);
      }
      for (let a = u0 + 18; a < u1; a += 36) for (let b = n0 + 18; b < n1; b += 36) {
        const x = o[0] + u[0] * a + n[0] * b, y = o[1] + u[1] * a + n[1] * b;
        if (!pointInRing([x, y], ring) || mine.some((m) => pointInRing([x, y], m.outer))) continue;
        out.push({ x, y, r: 20, color: scale(LED, 0.2) });
      }
    }
  }

  // Light spilling from shops, offices and their car parks: downtown and the commercial strips
  // glow brighter than the houses around them.
  for (const bd of city.buildings) {
    const k = SPILL[bd.kind];
    if (!k) continue;
    const [x, y] = centroid(bd.outer);
    out.push({ x, y, r: 0.75 * Math.sqrt(bd.footprintM2) + 12, color: scale(LED, k) });
  }

  // The seafront is the brightest walk in a Mediterranean town, and its hotels and tables are open late.
  if (city.params.med) {
    for (const p of city.waterfront?.promenades ?? []) if (p.shore.length > 1) walk(p.shore, 15, 7, (q) => out.push({ x: q[0], y: q[1], r: 13, color: scale(LANTERN, 0.3) }));
    for (const t of city.seafront?.terraces ?? []) { const [x, y] = centroid(t.ring); out.push({ x, y, r: 11, color: scale(LANTERN, 0.45) }); }
    for (const bd of city.buildings) if (bd.kind === "hotel" || bd.venue) { const [x, y] = centroid(bd.outer); out.push({ x, y, r: 0.75 * Math.sqrt(bd.footprintM2) + 10, color: scale(LED, bd.venue ? 0.07 : 0.11) }); }
  }

  const ap = city.transport.airport;
  if (ap && !ap.grass) {
    const [a, b] = ap.axis;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, nx = -uy, ny = ux, hw = ap.widthM / 2 + 1.5;
    for (let s = 0; s <= len + 0.1; s += 60) {
      for (const sd of [1, -1]) out.push({ x: a[0] + ux * s + nx * hw * sd, y: a[1] + uy * s + ny * hw * sd, r: 6, color: scale(RUNWAY, 0.9) });
    }
    for (const [p, back] of [[a, -1], [b, 1]] as const) {
      for (let w = -hw; w <= hw + 0.1; w += 4) out.push({ x: p[0] + nx * w + ux * 3 * back, y: p[1] + ny * w + uy * 3 * back, r: 3.5, color: scale(THRESHOLD, 0.9) });
    }
    ringLights(ap.taxiway, 30, 3.5, scale(TAXI, 0.9), out);
    floodlight(ap.apron, 60, 55, scale(FLOOD, 0.12), out);
    floodlight(ap.parking, 40, 32, scale(LED, 0.12), out);
  }
  const rail = city.transport.rail;
  if (rail?.station) floodlight(rail.station.platform, 18, 12, scale(LED, 0.2), out);
  if (rail?.station) floodlight(rail.station.plaza, 25, 20, scale(LED, 0.15), out);
  if (rail?.yard) floodlight(rail.yard, 80, 70, scale(SODIUM, 0.1), out);
  const port = city.transport.port;
  if (port) {
    floodlight(port.site, 80, 70, scale(SODIUM, 0.1), out);
    floodlight(port.wharf, 45, 40, scale(FLOOD, 0.12), out);
  }
  if (city.oldTown) floodlight(city.oldTown.square, 16, 12, scale(LANTERN, 0.25), out);
  return out;
}

const SPILL: Partial<Record<string, number>> = { mall: 0.16, garage: 0.08, stadium: 0.22, arena: 0.14, theatre: 0.14, college: 0.06, dorm: 0.05, plant: 0.12, retail: 0.12, office: 0.1, mixed: 0.08, terminal: 0.12, station: 0.1, apartment: 0.04, church: 0.08 };

function centroid(r: Ring): P2 {
  let x = 0, y = 0;
  for (const p of r) { x += p[0]; y += p[1]; }
  return [x / r.length, y / r.length];
}

/** Calls `at` every `step` metres along a polyline, starting `first` metres in. */
function walk(path: P2[], step: number, first: number, at: (p: P2, dir: P2) => void): void {
  let next = first, s0 = 0;
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1], b = path[k];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const dir: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    while (next <= s0 + len) {
      const u = next - s0;
      at([a[0] + dir[0] * u, a[1] + dir[1] * u], dir);
      next += step;
    }
    s0 += len;
  }
}

function ringLights(r: Ring, step: number, radius: number, color: [number, number, number], out: Light[]): void {
  walk([...r, r[0]], step, 0, (p) => out.push({ x: p[0], y: p[1], r: radius, color }));
}

/** Floodlights on a grid inside a polygon (masts in a yard, lamps over a platform). */
function floodlight(r: Ring, step: number, radius: number, color: [number, number, number], out: Light[]): void {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const nx = Math.max(1, Math.round((x1 - x0) / step)), ny = Math.max(1, Math.round((y1 - y0) / step));
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const x = x0 + ((i + 0.5) / nx) * (x1 - x0), y = y0 + ((j + 0.5) / ny) * (y1 - y0);
      if (inside(r, x, y)) out.push({ x, y, r: radius, color });
    }
  }
}

function inside(r: Ring, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Height of the light pools: above every flat map layer (2D trees are at 0.65, the 2.5D
 * shadow catcher at 0.7), under the 2.5D buildings. */
export const LIGHT_Z = 0.75;

/** Pools of light as one instanced draw. `uMinR` (metres) keeps each pool at least a few
 * pixels wide when zoomed out; the pool then dims by the same area, so the city's total glow
 * does not change with zoom. */
export function buildLightLayer(lights: Light[]): { mesh: THREE.Mesh; setMinRadius: (m: number) => void } {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const centre = new Float32Array(lights.length * 3), radius = new Float32Array(lights.length), color = new Float32Array(lights.length * 3);
  lights.forEach((l, i) => {
    centre.set([l.x, l.y, l.z ?? LIGHT_Z], i * 3);
    radius[i] = l.r;
    color.set(l.color, i * 3);
  });
  g.setAttribute("aCentre", new THREE.InstancedBufferAttribute(centre, 3));
  g.setAttribute("aRadius", new THREE.InstancedBufferAttribute(radius, 1));
  g.setAttribute("aColor", new THREE.InstancedBufferAttribute(color, 3));
  g.instanceCount = lights.length;
  const uniforms = { uMinR: { value: 0 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aCentre;
      attribute float aRadius;
      attribute vec3 aColor;
      uniform float uMinR;
      varying vec2 vP;
      varying vec3 vC;
      varying float vCore;
      void main() {
        float r = max(aRadius, uMinR);
        vP = position.xy;
        vC = aColor * (aRadius * aRadius) / (r * r);
        vCore = 1.2 / r; // the lamp itself, about 1.2 m across
        gl_Position = projectionMatrix * modelViewMatrix * vec4(aCentre + vec3(position.xy * r, 0.0), 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP;
      varying vec3 vC;
      varying float vCore;
      void main() {
        float d = length(vP);
        if (d > 1.0) discard;
        float pool = (1.0 - d) * (1.0 - d);
        float core = 1.0 - smoothstep(0.0, vCore, d);
        gl_FragColor = vec4(vC * (pool + 4.0 * core), 1.0);
        #include <colorspace_fragment>
      }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.userData.noNight = true;
  return { mesh, setMinRadius: (m) => (uniforms.uMinR.value = m) };
}

/** Night window colour and share of lit windows, by facade. Offices light whole floors. */
const WINDOW_GLOW: Record<string, { color: number; lit: number; byFloor: number; gain: number }> = {
  "facade-house": { color: 0xffc27a, lit: 0.4, byFloor: 0.3, gain: 0.8 },
  "facade-farm": { color: 0xffc27a, lit: 0.3, byFloor: 0.3, gain: 0.75 },
  "facade-apartment": { color: 0xffcf8f, lit: 0.38, byFloor: 0, gain: 0.75 },
  "facade-office": { color: 0xd8e4f5, lit: 0.18, byFloor: 0.85, gain: 0.45 },
  "facade-mixed": { color: 0xffd39a, lit: 0.4, byFloor: 0.2, gain: 0.75 },
  "facade-retail": { color: 0xffeccc, lit: 0.85, byFloor: 0, gain: 0.85 },
  "facade-shutters": { color: 0xffbc70, lit: 0.4, byFloor: 0.2, gain: 0.8 },
  "facade-balcony": { color: 0xffcf8f, lit: 0.36, byFloor: 0, gain: 0.75 },
  "facade-townhouse": { color: 0xffbc70, lit: 0.45, byFloor: 0.2, gain: 0.8 },
  "facade-stone": { color: 0xffb860, lit: 0.9, byFloor: 1, gain: 0.7 },
  "facade-college": { color: 0xffd9a0, lit: 0.35, byFloor: 0.5, gain: 0.7 },
  "facade-school": { color: 0xe8f0ff, lit: 0.12, byFloor: 1, gain: 0.5 },
  "facade-hospital": { color: 0xf0f4ff, lit: 0.7, byFloor: 0.3, gain: 0.6 },
  "facade-garage": { color: 0xfff1d6, lit: 1, byFloor: 1, gain: 0.5 },
  "facade-mall": { color: 0xffeccc, lit: 0.9, byFloor: 1, gain: 0.85 },
};

export interface WindowUniforms {
  uNight: { value: number };
}

/** Adds night window glow to a facade material: `mask` marks the glass in one facade tile. The
 * geometry needs a per-building `bseed` attribute (see buildExtrusionGeometry). Returns the
 * uniform that switches it on, shared by every facade material. */
export function litWindows(material: THREE.MeshLambertMaterial, facade: string, mask: THREE.Texture, night: WindowUniforms): void {
  const glow = WINDOW_GLOW[facade];
  if (!glow) return;
  const c = new THREE.Color(glow.color).multiplyScalar(glow.gain);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night.uNight;
    shader.uniforms.winMask = { value: mask };
    shader.uniforms.winColor = { value: c };
    shader.uniforms.winLit = { value: glow.lit };
    shader.uniforms.winByFloor = { value: glow.byFloor };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float bseed;\nvarying float vSeed;\nvarying vec2 vWinUv;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvWinUv = uv;\nvSeed = bseed;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uNight;
        uniform sampler2D winMask;
        uniform vec3 winColor;
        uniform float winLit;
        uniform float winByFloor;
        varying float vSeed;
        varying vec2 vWinUv;
        float winHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        if (uNight > 0.0) {
          vec2 cell = floor(vWinUv + vec2(0.0, 0.001));
          float own = winHash(cell + vec2(vSeed * 131.0, vSeed * 71.0));
          float flr = winHash(vec2(cell.y * 1.7, vSeed * 97.0));
          float lit = step(mix(own, flr, winByFloor), winLit);
          float shade = 0.55 + 0.6 * winHash(cell.yx + vSeed * 17.0);
          totalEmissiveRadiance += uNight * lit * shade * texture2D(winMask, vWinUv).r * winColor;
        }`,
      );
  };
  material.customProgramCacheKey = () => "lit-windows";
}
