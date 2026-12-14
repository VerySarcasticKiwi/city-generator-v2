/** Bus routes overlay: the map fades under a pale wash and each route is drawn as a coloured line
 * on its streets, side by side where routes share a street, with the stops as white dots. Lines
 * and dots keep a minimum size on screen, like the road hierarchy overlay. */

import * as THREE from "three";
import type { Buses } from "../gen/special/buses";
import type { P2 } from "../gen/geom";

/** Route colours, in route order: distinct hues of similar weight, as on transit maps. */
export const ROUTE_COLORS = ["#d7263d", "#1b75bc", "#2a9d3f", "#f28e1c", "#7b3fa0", "#00a6a6", "#c2185b", "#8c6d1f", "#3f51b5", "#e6194b", "#4e9a06", "#ff7f00", "#5d4037", "#0097a7"];
export const routeColor = (n: number) => ROUTE_COLORS[(n - 1) % ROUTE_COLORS.length];

const LINE_PX = 4;
const Z_WASH = 0.72, Z_LINE = 0.8, Z_STOP = 0.86, Z_STOP_RING = 0.85;
const DISC = 12;

export interface BusOverlay {
  group: THREE.Group;
  setMpp: (mpp: number) => void;
  dispose: () => void;
}

export function buildBusOverlay(buses: Buses, w: number, h: number): BusOverlay {
  const group = new THREE.Group();
  group.name = "bus-overlay";
  const uMpp = { value: 1 };
  const wash = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.62, depthWrite: false }));
  wash.position.set(w / 2, h / 2, Z_WASH);
  wash.renderOrder = 1;
  group.add(wash);

  // Which routes use each street segment, so shared streets show the lines side by side.
  const key = (a: P2, b: P2) => {
    const s = `${a[0].toFixed(1)},${a[1].toFixed(1)}`, t = `${b[0].toFixed(1)},${b[1].toFixed(1)}`;
    return s < t ? `${s}|${t}` : `${t}|${s}`;
  };
  const users = new Map<string, number[]>();
  for (const r of buses.routes) for (let k = 0; k + 1 < r.path.length; k++) {
    const kk = key(r.path[k], r.path[k + 1]);
    const l = users.get(kk) ?? [];
    if (!l.includes(r.number)) l.push(r.number);
    users.set(kk, l);
  }
  buses.routes.forEach((r, i) => {
    const g = new LineBuilder();
    for (let k = 0; k + 1 < r.path.length; k++) {
      const a = r.path[k], b = r.path[k + 1];
      const l = users.get(key(a, b))!.slice().sort((x, y) => x - y);
      // Offsets are taken in a fixed direction for the segment, so every route agrees on the order.
      const flip = (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) ? -1 : 1;
      const shift = (l.indexOf(r.number) - (l.length - 1) / 2) * LINE_PX * flip;
      g.segment(a, b, LINE_PX / 2, shift, Z_LINE + i * 0.002);
    }
    const line = new THREE.Mesh(g.geometry(), material(routeColor(r.number), uMpp));
    line.renderOrder = 2 + i;
    group.add(line);
  });
  const ring = new LineBuilder(), dot = new LineBuilder();
  for (const s of buses.stops) {
    ring.disc([s.x, s.y], 4.5, Z_STOP_RING);
    dot.disc([s.x, s.y], 3, Z_STOP);
  }
  const ringMesh = new THREE.Mesh(ring.geometry(), material("#333a44", uMpp));
  ringMesh.renderOrder = 40;
  const dotMesh = new THREE.Mesh(dot.geometry(), material("#ffffff", uMpp));
  dotMesh.renderOrder = 41;
  group.add(ringMesh, dotMesh);
  for (const o of group.children) {
    o.frustumCulled = false;
    o.userData.noNight = true;
  }
  return {
    group,
    setMpp: (mpp) => (uMpp.value = mpp),
    dispose: () => group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }),
  };
}

/** Lines and discs sized in screen pixels: each vertex carries its offset direction and size. */
class LineBuilder {
  private pos: number[] = [];
  private off: number[] = [];
  private px: number[] = [];
  private idx: number[] = [];

  private vert(p: P2, z: number, ox: number, oy: number, px: number): number {
    this.pos.push(p[0], p[1], z);
    this.off.push(ox, oy);
    this.px.push(px);
    return this.pos.length / 3 - 1;
  }

  /** A band `halfPx` either side of the line, moved `shiftPx` to its left. */
  segment(a: P2, b: P2, halfPx: number, shiftPx: number, z: number): void {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) return;
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
    const v = (p: P2, s: number) => this.vert(p, z, nx, ny, shiftPx + s * halfPx);
    const a0 = v(a, 1), a1 = v(a, -1), b0 = v(b, 1), b1 = v(b, -1);
    this.idx.push(a0, a1, b1, a0, b1, b0);
    // Round joint at the far end.
    const c = this.vert(b, z, nx, ny, shiftPx);
    const first = this.pos.length / 3;
    for (let k = 0; k < DISC; k++) {
      const t = (k / DISC) * Math.PI * 2;
      this.vert(b, z, 0, 0, 0);
      this.patchCircle(first + k, nx, ny, shiftPx, Math.cos(t) * halfPx, Math.sin(t) * halfPx);
    }
    for (let k = 0; k < DISC; k++) this.idx.push(c, first + k, first + ((k + 1) % DISC));
  }

  /** A filled circle of radius `rPx` pixels. */
  disc(p: P2, rPx: number, z: number): void {
    const c = this.vert(p, z, 0, 0, 0);
    const first = this.pos.length / 3;
    for (let k = 0; k < DISC; k++) {
      const t = (k / DISC) * Math.PI * 2;
      this.vert(p, z, Math.cos(t), Math.sin(t), rPx);
    }
    for (let k = 0; k < DISC; k++) this.idx.push(c, first + k, first + ((k + 1) % DISC));
  }

  /** A joint vertex: offset by the shift along the normal plus a circle point. Stored as one
   * pixel offset vector by folding both into (off * px), with px = 1. */
  private patchCircle(i: number, nx: number, ny: number, shift: number, cx: number, cy: number): void {
    this.off[i * 2] = nx * shift + cx;
    this.off[i * 2 + 1] = ny * shift + cy;
    this.px[i] = 1;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("aOff", new THREE.Float32BufferAttribute(this.off, 2));
    g.setAttribute("aPx", new THREE.Float32BufferAttribute(this.px, 1));
    g.setIndex(this.idx);
    return g;
  }
}

function material(color: string, uMpp: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uMpp, uColor: { value: new THREE.Color(color) } },
    vertexShader: /* glsl */ `
      attribute vec2 aOff;
      attribute float aPx;
      uniform float uMpp;
      void main() {
        vec2 o = aOff * aPx * uMpp;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position + vec3(o, 0.0), 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      void main() {
        gl_FragColor = vec4(uColor, 1.0);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  });
}
