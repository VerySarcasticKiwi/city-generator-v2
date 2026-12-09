/** Top-down map using Three.js with an orthographic camera. World units are metres.
 * The same renderer will tilt into 2.5D in Task 10. */

import * as THREE from "three";
import type { City } from "../gen/types";
import { shadeTerrain } from "./terrainShading";
import { buildRoadLayer } from "./RoadLayer";
import { buildParcelLayer, LOT_LINES_MAX_MPP } from "./ParcelLayer";
import { buildBuildingLayer } from "./BuildingLayer";
import { overlayImage, type OverlayImage, type OverlayKind } from "./overlays";

export interface ViewState {
  /** Centre of the view in world metres. */
  cx: number;
  cy: number;
  /** Metres per CSS pixel. */
  mpp: number;
}

const MIN_MPP = 0.02; // about 2 cm per pixel
const MAX_MPP = 200;

export class MapView {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1000, 1000);
  private cityGroup = new THREE.Group();
  private overlayMesh: THREE.Mesh | null = null;
  private lotLines: THREE.LineSegments | null = null;
  private buildingLines: THREE.LineSegments | null = null;
  private markers: HTMLElement[] = [];
  private state: ViewState = { cx: 0, cy: 0, mpp: 10 };
  private city: City | null = null;
  private listeners: ((s: ViewState) => void)[] = [];
  private frame = 0;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearColor(0xdfe3e7);
    container.prepend(this.renderer.domElement);
    this.scene.add(this.cityGroup);
    new ResizeObserver(() => this.resize()).observe(container);
    this.bindInput();
    this.resize();
  }

  onViewChange(fn: (s: ViewState) => void): void {
    this.listeners.push(fn);
  }

  get view(): ViewState {
    return { ...this.state };
  }

  setCity(city: City): void {
    this.city = city;
    disposeGroup(this.cityGroup);
    const { widthM: w, heightM: h } = city.bounds;

    const t = city.terrain;
    const tex = new THREE.DataTexture(shadeTerrain(t), t.cols, t.rows, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    // The grid can overhang the city limits by part of a cell; size the plane to the grid.
    const gw = t.cols * t.cellM, gh = t.rows * t.cellM;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), new THREE.MeshBasicMaterial({ map: tex }));
    ground.position.set(gw / 2, gh / 2, 0);
    this.cityGroup.add(ground);

    this.cityGroup.add(gridLines(w, h, 1000, 0x8a8f86, 0.2, 0.35));

    const outline = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0.3),
        new THREE.Vector3(w, 0, 0.3),
        new THREE.Vector3(w, h, 0.3),
        new THREE.Vector3(0, h, 0.3),
      ]),
      new THREE.LineBasicMaterial({ color: 0x5b6472 }),
    );
    this.cityGroup.add(outline);
    const lots = buildParcelLayer(city.parcels);
    this.lotLines = lots.lines;
    this.cityGroup.add(lots.group);
    const bl = buildBuildingLayer(city.buildings);
    this.buildingLines = bl.outlines;
    this.cityGroup.add(bl.group);
    this.cityGroup.add(buildRoadLayer(city.roads));
    this.overlayMesh = null; // disposed with the group; the caller re-applies the overlay
    this.buildMarkers();
    this.fit();
  }

  /** Shows a data overlay above the terrain. Returns legend info, or null for none. */
  setOverlay(kind: OverlayKind): OverlayImage | null {
    if (this.overlayMesh) {
      this.cityGroup.remove(this.overlayMesh);
      this.overlayMesh.geometry.dispose();
      const m = this.overlayMesh.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.dispose();
      this.overlayMesh = null;
    }
    if (!this.city || kind === "none") {
      this.requestRender();
      return null;
    }
    const t = this.city.terrain;
    const img = overlayImage(this.city, kind);
    const tex = new THREE.DataTexture(img.pixels, t.cols, t.rows, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const gw = t.cols * t.cellM, gh = t.rows * t.cellM;
    this.overlayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(gw, gh),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true }),
    );
    this.overlayMesh.position.set(gw / 2, gh / 2, 0.1);
    this.cityGroup.add(this.overlayMesh);
    this.requestRender();
    return img;
  }

  /** HTML markers for city centres, kept at a fixed screen size. */
  private buildMarkers(): void {
    for (const m of this.markers) m.remove();
    this.markers = [];
    if (!this.city) return;
    for (const c of this.city.density.centres) {
      const el = document.createElement("div");
      el.className = `centre-marker ${c.kind}`;
      el.title = c.kind === "main" ? "Main centre" : "Sub-centre";
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", el.title);
      this.container.append(el);
      this.markers.push(el);
    }
    this.placeMarkers();
  }

  private placeMarkers(): void {
    if (!this.city) return;
    const { clientWidth: vw, clientHeight: vh } = this.container;
    this.city.density.centres.forEach((c, n) => {
      const el = this.markers[n];
      if (!el) return;
      el.style.left = `${vw / 2 + (c.x - this.state.cx) / this.state.mpp}px`;
      el.style.top = `${vh / 2 - (c.y - this.state.cy) / this.state.mpp}px`;
    });
  }

  /** Fits the whole city in view with a margin. */
  fit(): void {
    if (!this.city) return;
    const { widthM: w, heightM: h } = this.city.bounds;
    const { clientWidth: vw, clientHeight: vh } = this.container;
    if (vw === 0 || vh === 0) return;
    this.setView({ cx: w / 2, cy: h / 2, mpp: Math.max(w / vw, h / vh) * 1.1 });
  }

  setView(s: ViewState): void {
    this.state = { ...s, mpp: Math.min(MAX_MPP, Math.max(MIN_MPP, s.mpp)) };
    this.updateCamera();
    for (const fn of this.listeners) fn(this.view);
  }

  /** Zooms by a factor while keeping the world point under the screen point fixed. */
  zoomAt(factor: number, px: number, py: number): void {
    const { clientWidth: vw, clientHeight: vh } = this.container;
    const wx = this.state.cx + (px - vw / 2) * this.state.mpp;
    const wy = this.state.cy - (py - vh / 2) * this.state.mpp;
    const mpp = Math.min(MAX_MPP, Math.max(MIN_MPP, this.state.mpp * factor));
    this.setView({ cx: wx - (px - vw / 2) * mpp, cy: wy + (py - vh / 2) * mpp, mpp });
  }

  private resize(): void {
    const { clientWidth: vw, clientHeight: vh } = this.container;
    if (vw === 0 || vh === 0) return;
    this.renderer.setSize(vw, vh);
    this.updateCamera();
    for (const fn of this.listeners) fn(this.view);
  }

  private updateCamera(): void {
    const { clientWidth: vw, clientHeight: vh } = this.container;
    const halfW = (vw / 2) * this.state.mpp;
    const halfH = (vh / 2) * this.state.mpp;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.position.set(this.state.cx, this.state.cy, 100);
    this.camera.updateProjectionMatrix();
    if (this.lotLines) this.lotLines.visible = this.state.mpp <= LOT_LINES_MAX_MPP;
    if (this.buildingLines) this.buildingLines.visible = this.state.mpp <= LOT_LINES_MAX_MPP;
    this.placeMarkers();
    this.requestRender();
  }

  private requestRender(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderer.render(this.scene, this.camera);
    });
  }

  private bindInput(): void {
    const el = this.renderer.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchDist = 0;

    el.addEventListener("pointerdown", (e) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.container.style.cursor = "grabbing";
      if (pointers.size === 2) pinchDist = distance([...pointers.values()]);
    });
    el.addEventListener("pointermove", (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, cur);
      if (pointers.size === 1) {
        const { mpp, cx, cy } = this.state;
        this.setView({ cx: cx - (cur.x - prev.x) * mpp, cy: cy + (cur.y - prev.y) * mpp, mpp });
      } else if (pointers.size === 2) {
        const pts = [...pointers.values()];
        const d = distance(pts);
        if (pinchDist > 0 && d > 0) {
          const rect = el.getBoundingClientRect();
          const mx = (pts[0].x + pts[1].x) / 2 - rect.left;
          const my = (pts[0].y + pts[1].y) / 2 - rect.top;
          this.zoomAt(pinchDist / d, mx, my);
        }
        pinchDist = d;
      }
    });
    const end = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchDist = 0;
      if (pointers.size === 0) this.container.style.cursor = "";
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        this.zoomAt(Math.exp(e.deltaY * 0.0015), e.clientX - rect.left, e.clientY - rect.top);
      },
      { passive: false },
    );
    el.addEventListener("dblclick", () => this.fit());
  }
}

function distance(p: { x: number; y: number }[]): number {
  return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
}

function gridLines(w: number, h: number, step: number, color: number, z: number, opacity = 1): THREE.LineSegments {
  const pts: THREE.Vector3[] = [];
  for (let x = step; x < w; x += step) pts.push(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, h, z));
  for (let y = step; y < h; y += step) pts.push(new THREE.Vector3(0, y, z), new THREE.Vector3(w, y, z));
  return new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }),
  );
}

function disposeGroup(g: THREE.Group): void {
  for (const child of [...g.children]) {
    g.remove(child);
    if (child instanceof THREE.Group) disposeGroup(child);
    if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
      child.geometry.dispose();
      const m = child.material;
      for (const mat of Array.isArray(m) ? m : [m]) {
        if ("map" in mat && mat.map instanceof THREE.Texture) mat.map.dispose();
        mat.dispose();
      }
    }
  }
}
