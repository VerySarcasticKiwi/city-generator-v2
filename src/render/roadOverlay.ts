/** Road hierarchy overlay: every road drawn as a coloured line over a pale wash, coloured and
 * weighted by its class, so the network's hierarchy reads at a glance.
 *
 * Colour runs from deep purple (highways) to pale yellow (old-town lanes): one ordered ramp, so
 * darker always means higher in the hierarchy. Width follows the road's real pavement, but never
 * thinner than a minimum on screen, so local streets stay visible when zoomed out. A dark casing
 * under every line keeps the pale classes readable on the wash. */

import * as THREE from "three";
import type { RoadNetwork } from "../gen/types";
import { specsOf, type RoadClass } from "../gen/roads/classes";

export interface RoadOverlayClass {
  cls: RoadClass;
  label: string;
  note: string;
  color: string;
  /** Narrowest the line gets on screen, in CSS pixels (full width). */
  minPx: number;
}

/** In rank order, highest first: highways carry through traffic and nothing fronts them; ramps link
 * them to arterials; arterials carry traffic across town; local streets give access; old-town lanes
 * are access only. */
export const ROAD_OVERLAY_CLASSES: RoadOverlayClass[] = [
  { cls: "highway", label: "Highway", note: "through traffic, no frontage", color: "#4a1486", minPx: 7 },
  { cls: "ramp", label: "Ramp", note: "joins highways to arterials", color: "#9e2a8f", minPx: 3.5 },
  { cls: "arterial", label: "Arterial", note: "carries traffic across town", color: "#e0475b", minPx: 5 },
  { cls: "local", label: "Local street", note: "access to homes and shops", color: "#f08a24", minPx: 2.5 },
  { cls: "lane", label: "Old-town lane", note: "access only", color: "#f7dc7e", minPx: 1.8 },
];

const CASING = "#5a6170";
const CASING_PX = 1.2;
/** Above every road surface (0.38 to 0.51) and the 2.5D shadow catcher (0.7, which writes depth),
 * below buildings; 2.5 cm apart so 2.5D does not flicker. */
const Z_WASH = 0.72;
const Z_CASING = 0.745;
const Z_FILL0 = 0.77;
const Z_STEP = 0.025;
const DISC_STEPS = 12;

export interface RoadOverlay {
  group: THREE.Group;
  /** Sets metres per screen pixel, so lines keep their minimum width on screen. */
  setMpp(mpp: number): void;
  dispose(): void;
}

/** Classes present in the network, in rank order. */
export function overlayClassesIn(net: RoadNetwork): RoadOverlayClass[] {
  const have = new Set(net.edges.map((e) => e.cls));
  return ROAD_OVERLAY_CLASSES.filter((c) => have.has(c.cls));
}

/** Line geometry for one class: a quad per edge and a round disc at each end, each vertex carrying
 * its centre point, a unit offset and the half-widths (metres and pixels). */
export function lineGeometry(net: RoadNetwork, cls: RoadClass, halfM: number, halfPx: number, z: number): THREE.BufferGeometry {
  const pos: number[] = [], off: number[] = [], hm: number[] = [], hp: number[] = [];
  const idx: number[] = [];
  const vert = (x: number, y: number, ox: number, oy: number) => {
    pos.push(x, y, z);
    off.push(ox, oy);
    hm.push(halfM);
    hp.push(halfPx);
    return pos.length / 3 - 1;
  };
  const ends = new Set<number>();
  for (const e of net.edges) {
    if (e.cls !== cls) continue;
    const A = net.nodes[e.a], B = net.nodes[e.b];
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    const nx = -dy / L, ny = dx / L;
    const a0 = vert(A.x, A.y, nx, ny), a1 = vert(A.x, A.y, -nx, -ny);
    const b0 = vert(B.x, B.y, nx, ny), b1 = vert(B.x, B.y, -nx, -ny);
    idx.push(a0, a1, b1, a0, b1, b0);
    ends.add(e.a);
    ends.add(e.b);
  }
  // Round joins and caps.
  for (const n of ends) {
    const p = net.nodes[n];
    const c = vert(p.x, p.y, 0, 0);
    const first = pos.length / 3;
    for (let k = 0; k < DISC_STEPS; k++) {
      const t = (k / DISC_STEPS) * Math.PI * 2;
      vert(p.x, p.y, Math.cos(t), Math.sin(t));
    }
    for (let k = 0; k < DISC_STEPS; k++) idx.push(c, first + k, first + ((k + 1) % DISC_STEPS));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aOff", new THREE.Float32BufferAttribute(off, 2));
  g.setAttribute("aHalfM", new THREE.Float32BufferAttribute(hm, 1));
  g.setAttribute("aHalfPx", new THREE.Float32BufferAttribute(hp, 1));
  g.setIndex(idx);
  return g;
}

export function lineMaterial(color: string, opacity: number, uMpp: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uMpp, uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity } },
    vertexShader: /* glsl */ `
      attribute vec2 aOff;
      attribute float aHalfM;
      attribute float aHalfPx;
      uniform float uMpp;
      void main() {
        vec2 o = aOff * max(aHalfM, aHalfPx * uMpp);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position + vec3(o, 0.0), 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      void main() {
        gl_FragColor = vec4(uColor, uOpacity);
        #include <colorspace_fragment>
      }`,
    // Drawn in the transparent pass, after the wash, in renderOrder.
    transparent: true,
    depthWrite: false,
  });
}

/** Builds the overlay for a city whose ground spans `w` × `h` metres from the origin. */
export function buildRoadOverlay(net: RoadNetwork, w: number, h: number): RoadOverlay {
  const group = new THREE.Group();
  group.name = "road-overlay";
  const uMpp = { value: 1 };
  const wash = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.62, depthWrite: false }),
  );
  wash.position.set(w / 2, h / 2, Z_WASH);
  wash.userData.noNight = true;
  wash.renderOrder = 1;
  group.add(wash);
  // Lowest rank first, so higher classes are drawn on top where they meet.
  const classes = overlayClassesIn(net).reverse();
  classes.forEach((c) => {
    const halfM = specsOf(net)[c.cls].pavementM / 2;
    const casing = new THREE.Mesh(
      lineGeometry(net, c.cls, halfM + 1, c.minPx / 2 + CASING_PX, Z_CASING),
      lineMaterial(CASING, 1, uMpp),
    );
    casing.renderOrder = 2;
    group.add(casing);
  });
  classes.forEach((c, i) => {
    const halfM = specsOf(net)[c.cls].pavementM / 2;
    const fill = new THREE.Mesh(lineGeometry(net, c.cls, halfM, c.minPx / 2, Z_FILL0 + i * Z_STEP), lineMaterial(c.color, 1, uMpp));
    fill.renderOrder = 3 + i;
    group.add(fill);
  });
  for (const o of group.children) {
    o.frustumCulled = false;
    o.userData.noNight = true;
  }
  return {
    group,
    setMpp: (mpp) => (uMpp.value = mpp),
    dispose: () => {
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      });
    },
  };
}
