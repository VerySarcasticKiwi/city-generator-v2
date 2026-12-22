/** The 2.5D ground: the flat map draped over the terrain at its true height.
 *
 * Every map layer (lots, streets, parks, water, overlays, street lights) is first drawn from
 * straight above into a texture that covers just the ground in view, at the screen's own
 * resolution, and that picture is then laid over the hills. So the layers look exactly as they do
 * in 2D, lie on any slope without sinking into it, and cannot flicker through one another when
 * seen from afar. What stands up from the ground (buildings, trees, bridges) is drawn after it as
 * solid shapes. */

import * as THREE from "three";
import type { Surface } from "./surface";

/** Quads per side of a terrain tile (tiles off screen are skipped). */
const TILE_QUADS = 64;
/** Zoomed out past this many metres per pixel the ground is drawn with every fourth point. */
const COARSE_FROM_MPP = 6;
const COARSE = 4;
/** Depth of the block of earth shown at the edge of the map, below its lowest point, m. */
const BLOCK_M = 15;
/** Most pixels in the draped picture on screen, and in an export. */
const MAX_PIXELS = 12e6;
export const MAX_EXPORT_PIXELS = 32e6;

/** Direction to the sun (unit): from the west-southwest, 40° up, as the 2.5D shadows. */
export const SUN: [number, number, number] = (() => {
  const az = (250 * Math.PI) / 180, el = (40 * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
})();

export class Relief {
  /** The ground and the block's sides, for the solid scene. */
  readonly group = new THREE.Group();
  /** Takes the shadows of buildings, trees and bridges. */
  readonly shadows = new THREE.Group();
  private fine = new THREE.Group();
  private coarse = new THREE.Group();
  private fineShadow = new THREE.Group();
  private coarseShadow = new THREE.Group();
  private target: THREE.WebGLRenderTarget | null = null;
  private camera = new THREE.OrthographicCamera(0, 1, 1, 0, 1, 2000);
  private uniforms = {
    map: { value: null as THREE.Texture | null },
    right: { value: new THREE.Vector2(1, 0) },
    ahead: { value: new THREE.Vector2(0, 1) },
    origin: { value: new THREE.Vector2() },
    size: { value: new THREE.Vector2(1, 1) },
  };
  private raycaster = new THREE.Raycaster();

  constructor(readonly surface: Surface) {
    const ground = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        attribute float shade;
        uniform vec2 right, ahead, origin, size;
        varying vec2 vAt;
        varying float vShade;
        void main() {
          #include <begin_vertex>
          #include <project_vertex>
          vAt = (vec2(dot(position.xy, right), dot(position.xy, ahead)) - origin) / size;
          vShade = shade;
        }`,
      fragmentShader: `
        uniform sampler2D map;
        varying vec2 vAt;
        varying float vShade;
        void main() {
          // The picture holds screen (sRGB) values.
          vec3 c = texture2D(map, vAt).rgb;
          c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
          gl_FragColor = vec4(c * vShade, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const shadow = new THREE.ShadowMaterial({ opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    for (const [stride, solid, dark] of [[1, this.fine, this.fineShadow], [COARSE, this.coarse, this.coarseShadow]] as const) {
      for (const geo of tiles(surface, stride)) {
        solid.add(new THREE.Mesh(geo, ground));
        const s = new THREE.Mesh(geo, shadow);
        s.receiveShadow = true;
        dark.add(s);
      }
    }
    this.group.add(this.fine, this.coarse, blockSides(surface));
    this.shadows.add(this.fineShadow, this.coarseShadow);
    this.camera.position.set(0, 0, 1000);
  }

  setDetail(mpp: number): void {
    const far = mpp > COARSE_FROM_MPP;
    this.fine.visible = this.fineShadow.visible = !far;
    this.coarse.visible = this.coarseShadow.visible = far;
  }

  /** Draws the flat map (the scene as it is now set up) for what `view` sees of the ground.
   * `pixelM` is the size of an output pixel in metres. */
  drape(renderer: THREE.WebGLRenderer, scene: THREE.Scene, view: THREE.OrthographicCamera, bearing: number, pixelM: number, maxPixels = MAX_PIXELS): void {
    const b = (bearing * Math.PI) / 180;
    const right: [number, number] = [Math.cos(b), -Math.sin(b)], ahead: [number, number] = [Math.sin(b), Math.cos(b)];
    const [u0, v0, u1, v1] = this.inView(view, right, ahead);
    const limit = Math.min(renderer.capabilities.maxTextureSize, 8192);
    let px = pixelM;
    px = Math.max(px, (u1 - u0) / limit, (v1 - v0) / limit, Math.sqrt(((u1 - u0) * (v1 - v0)) / maxPixels));
    const w = Math.min(limit, Math.ceil((u1 - u0) / px / 256 + 0.02) * 256), h = Math.min(limit, Math.ceil((v1 - v0) / px / 256 + 0.02) * 256);
    this.reserve(w, h);
    const t = this.target!;
    // Whole pixels, so the picture does not shimmer while the map is dragged.
    const x0 = Math.floor(u0 / px) * px, y0 = Math.floor(v0 / px) * px, W = t.width * px, H = t.height * px;
    this.uniforms.map.value = t.texture;
    this.uniforms.right.value.set(...right);
    this.uniforms.ahead.value.set(...ahead);
    this.uniforms.origin.value.set(x0, y0);
    this.uniforms.size.value.set(W, H);
    const cam = this.camera;
    cam.left = x0; cam.right = x0 + W; cam.bottom = y0; cam.top = y0 + H;
    cam.up.set(ahead[0], ahead[1], 0);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(t);
    renderer.render(scene, cam);
    renderer.setRenderTarget(before);
  }

  /** The ground in view as a box along the screen's axes (metres), a little larger than needed. */
  private inView(view: THREE.OrthographicCamera, right: [number, number], ahead: [number, number]): [number, number, number, number] {
    const s = this.surface, W = (s.nx - 1) * s.dx, H = (s.ny - 1) * s.dy;
    const box = (pts: [number, number][]): [number, number, number, number] => {
      const u = pts.map((p) => p[0] * right[0] + p[1] * right[1]), v = pts.map((p) => p[0] * ahead[0] + p[1] * ahead[1]);
      return [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)];
    };
    const map = box([[0, 0], [W, 0], [0, H], [W, H]]);
    const N = 10, seen: [number, number][] = [], at = new THREE.Vector2();
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      this.raycaster.setFromCamera(at.set((i / N) * 2 - 1, (j / N) * 2 - 1), view);
      const { origin: o, direction: d } = this.raycaster.ray;
      const p = s.hit([o.x, o.y, o.z], [d.x, d.y, d.z]);
      seen.push([p[0], p[1]]);
    }
    const b = box(seen);
    const mu = (b[2] - b[0]) * 0.03 + 2, mv = (b[3] - b[1]) * 0.08 + 2;
    const out: [number, number, number, number] = [Math.max(map[0], b[0] - mu), Math.max(map[1], b[1] - mv), Math.min(map[2], b[2] + mu), Math.min(map[3], b[3] + mv)];
    // Looking past the map altogether: any small patch will do.
    if (out[2] - out[0] < 1) out[2] = out[0] + 1;
    if (out[3] - out[1] < 1) out[3] = out[1] + 1;
    return out;
  }

  /** Makes the picture at least w × h, keeping the one there is while it is about the right size. */
  private reserve(w: number, h: number): void {
    const t = this.target;
    if (t && t.width >= w && t.height >= h && t.width * t.height <= 2.5 * w * h) return;
    const grown = t && t.width * t.height <= 2.5 * w * h;
    const W = grown ? Math.max(w, t.width) : w, H = grown ? Math.max(h, t.height) : h;
    t?.dispose();
    this.target = new THREE.WebGLRenderTarget(W, H, { samples: W * H > 6e6 ? 2 : 4, colorSpace: THREE.SRGBColorSpace, internalFormat: "RGBA8" });
    // Layers are to blend as they do on the canvas, in screen (sRGB) values. Three.js writes those
    // to a texture only for targets marked this way; otherwise it blends in linear light.
    (this.target as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
  }

  /** Frees the picture; it is made again when next needed. */
  release(): void {
    this.target?.dispose();
    this.target = null;
    this.uniforms.map.value = null;
  }

  dispose(): void {
    this.release();
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    this.shadows.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) (m.material as THREE.Material).dispose(); });
  }
}

/** The ground as square tiles of triangles, with the light each point gets (1 on level ground). */
export function tiles(s: Surface, stride: number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const at = (i: number, j: number) => s.z[Math.min(s.ny - 1, Math.max(0, j)) * s.nx + Math.min(s.nx - 1, Math.max(0, i))];
  const light = (i: number, j: number) => {
    const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * s.dx), gy = (at(i, j + 1) - at(i, j - 1)) / (2 * s.dy);
    const f = (-gx * SUN[0] - gy * SUN[1] + SUN[2]) / Math.hypot(gx, gy, 1) / SUN[2];
    return Math.min(1.3, Math.max(0.55, 1 + (f - 1) * 1.1));
  };
  for (let j0 = 0; j0 < s.ny - 1; j0 += TILE_QUADS) for (let i0 = 0; i0 < s.nx - 1; i0 += TILE_QUADS) {
    const is: number[] = [], js: number[] = [];
    for (let i = i0; i < Math.min(i0 + TILE_QUADS, s.nx - 1); i += stride) is.push(i);
    is.push(Math.min(i0 + TILE_QUADS, s.nx - 1));
    for (let j = j0; j < Math.min(j0 + TILE_QUADS, s.ny - 1); j += stride) js.push(j);
    js.push(Math.min(j0 + TILE_QUADS, s.ny - 1));
    const pos = new Float32Array(is.length * js.length * 3), shade = new Float32Array(is.length * js.length);
    const index: number[] = [];
    js.forEach((j, b) => is.forEach((i, a) => {
      const k = b * is.length + a;
      pos[3 * k] = i * s.dx; pos[3 * k + 1] = j * s.dy; pos[3 * k + 2] = at(i, j);
      shade[k] = light(i, j);
      // Split along the diagonal from the south-west corner, as `Surface.at` reads it.
      if (a + 1 < is.length && b + 1 < js.length) index.push(k, k + 1, k + is.length + 1, k, k + is.length + 1, k + is.length);
    }));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("shade", new THREE.BufferAttribute(shade, 1));
    g.setIndex(index);
    g.computeBoundingSphere();
    out.push(g);
  }
  return out;
}

/** The cut faces of the block of land the map shows, down to a level base. */
function blockSides(s: Surface): THREE.Mesh {
  const base = s.min - BLOCK_M, pos: number[] = [];
  const wall = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => pos.push(ax, ay, base, bx, by, base, bx, by, bz, ax, ay, base, bx, by, bz, ax, ay, az);
  const X = (s.nx - 1) * s.dx, Y = (s.ny - 1) * s.dy, z = (i: number, j: number) => s.z[j * s.nx + i];
  for (let i = 0; i + 1 < s.nx; i++) {
    wall(i * s.dx, 0, z(i, 0), (i + 1) * s.dx, 0, z(i + 1, 0));
    wall((i + 1) * s.dx, Y, z(i + 1, s.ny - 1), i * s.dx, Y, z(i, s.ny - 1));
  }
  for (let j = 0; j + 1 < s.ny; j++) {
    wall(0, (j + 1) * s.dy, z(0, j + 1), 0, j * s.dy, z(0, j));
    wall(X, j * s.dy, z(s.nx - 1, j), X, (j + 1) * s.dy, z(s.nx - 1, j + 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(0xa08a6c, THREE.SRGBColorSpace) }));
}
