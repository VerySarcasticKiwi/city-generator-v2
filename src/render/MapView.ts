/** The city view: Three.js with an orthographic camera, world units in metres. In 2D it looks
 * straight down; in 2.5D it tilts and turns around the view centre, the map lies over hills and
 * valleys at their true height (see ./relief), buildings, trees and bridges stand on it and the sun
 * casts shadows. Panning and zooming keep the ground point under the pointer fixed in both modes. */

import * as THREE from "three";
import type { City } from "../gen/types";
import { hillshade, shadeTerrain } from "./terrainShading";
import { ForestLayer } from "./ForestLayer";
import { buildPoolLayer } from "./PoolLayer";
import { buildFieldLayer } from "./FieldLayer";
import { buildWaterLayer } from "./WaterLayer";
import { boulders, buildWaterfrontLayer } from "./WaterfrontLayer";
import { waterPolygons } from "../gen/waterOutline";
import { buildRoadMesh, CONCRETE, MARKINGS_MAX_MPP } from "./roads/RoadMesh";
import { buildRailDecks, railOffGround, RoadLevels } from "./structures";
import { buildingBases, buildSurface, type Surface } from "./surface";
import { MAX_EXPORT_PIXELS, Relief, SUN } from "./relief";
import { isWater } from "../gen/roads/field";
import { buildParkingMarks, parkingAreas } from "./parking";

import { buildSquareLayer, buildSquares3d, SQUARES_MAX_MPP } from "./SquareLayer";
import { buildSeafront2d, buildSeafront3d } from "./SeafrontLayer";
import { buildEuroOverlay } from "./euroOverlay";
import { buildParcelLayer, LOT_LINES_MAX_MPP } from "./ParcelLayer";
import { buildBuildingLayer } from "./BuildingLayer";
import { buildFences, buildYardLayer } from "./YardLayer";
import { buildExtrusion } from "./Extrusion";
import { Inspector, type InspectInfo } from "./inspect";
import { buildCampusGround, buildGolfGround, buildGolfPins, buildGraveStones, buildPlaygroundKit, buildInfieldLayer, buildLandmarkGround, buildParkLayer, buildTreeLayer2d, buildTreeLayer3d, treeLodFor, type TreeLod } from "./NatureLayer";
import { buildTransportLayer, RAIL_DETAIL_MAX_MPP } from "./TransportLayer";
import { buildPortLayer, buildPortLayer3d } from "./PortLayer";
import { tileGroup } from "./tiles";
import { texture, TILE, windowMask } from "./textures";
import { buildLightLayer, litWindows, nightLights, type Light, type WindowUniforms } from "./night";
import { overlayImage, type OverlayImage, type OverlayKind } from "./overlays";
import { buildRoadOverlay, overlayClassesIn, type RoadOverlay } from "./roadOverlay";
import { buildBusOverlay, routeColor, type BusOverlay } from "./busOverlay";
import { buildBusLayer, buildBusStops3d, BUS_STOPS_MAX_MPP } from "./BusLayer";
import { canvasMeasure, drawLabels, layoutLabels } from "./labels";
import { distToSegment, ringCentroid, type P2 } from "../gen/geom";
import { insideOldTown } from "../gen/oldtown";
import { ZONE } from "../gen/zoning";
import { cellIndex } from "../gen/roads/field";
import type { RoadOptions } from "./roads/geometry";

/** Parking stalls (2.75 m apart) show below this many metres per pixel. */
const PARKING_MARKS_MAX_MPP = 0.8;

export interface ViewState {
  /** Centre of the view in world metres. */
  cx: number;
  cy: number;
  /** Metres per CSS pixel (at the view centre). */
  mpp: number;
  /** Degrees from straight down: 0 in 2D, up to MAX_TILT in 2.5D. */
  tilt: number;
  /** Degrees clockwise from north of the direction that points up on screen. */
  bearing: number;
}

export type ViewMode = "2d" | "3d";
export const MAX_TILT = 60;
export const DEFAULT_TILT = 45;
const CAMERA_DISTANCE = 20_000;
/** Shadow camera reach beyond the view: a 250 m tower's shadow at 40° sun elevation is 300 m long. */
const SHADOW_MARGIN_M = 300;

/** Multiplies the unlit map colours at night (linear RGB): moonlight, a little blue. */
const NIGHT_TINT = new THREE.Color().setRGB(0.07, 0.085, 0.13, THREE.LinearSRGBColorSpace);

/** One press of a zoom button or key, and one step of an arrow key (share of the view). */
export const ZOOM_STEP = 1.6;
const PAN_STEP = 0.15;

const MIN_MPP = 0.02; // about 2 cm per pixel
const MAX_MPP = 200;

export class MapView {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2 * CAMERA_DISTANCE);
  /** The flat map: everything drawn on the ground (and, in 2D, all there is). */
  private cityGroup = new THREE.Group();
  /** What stands up in 2.5D, at its true height: ground, buildings, trees, bridges. */
  private solid = new THREE.Group();
  /** The 2.5D ground, built on the first switch to it. */
  private relief: Relief | null = null;
  private bases: { z: Float32Array; low: Float32Array } | null = null;
  /** Roads and tracks as the 2D map shows them, and without the stretches 2.5D has bridges for. */
  private lines2d: THREE.Object3D[] = [];
  private lines3d: THREE.Object3D[] = [];
  private bridges: THREE.Object3D[] = [];
  private bridgeDetail: THREE.Object3D[] = [];
  private bridgeMarkings: THREE.Object3D | null = null;
  /** Small upright things (headstones, playground kit, flagsticks) seen from above. */
  private upright2d: THREE.Object3D[] = [];
  private overlayKind: OverlayKind = "none";
  private overlayMesh: THREE.Mesh | null = null;
  private roadOverlay: RoadOverlay | null = null;
  private busOverlay: BusOverlay | null = null;
  private busStops2d: THREE.Group | null = null;
  /** Furniture of European squares, seen from above. */
  private squares2d: THREE.Group | null = null;
  private busStops3d: THREE.Group | null = null;
  private busStops: THREE.Group | null = null;
  private lotLines: THREE.LineSegments | null = null;
  private buildingLines: THREE.LineSegments | null = null;
  private buildings2d: THREE.Group | null = null;
  private roadMarkings: THREE.Group[] = [];
  private parkingMarks: THREE.Group | null = null;
  private railDetail: THREE.Group[] = [];
  private railFar: THREE.Group[] = [];
  private port2d: THREE.Group | null = null;
  private port3d: THREE.Group | null = null;
  private trees2d: THREE.Object3D | null = null;
  private forest: ForestLayer | null = null;
  /** 2.5D trees per level of detail, built the first time each level is needed. */
  private trees3d = new Map<TreeLod, THREE.Object3D>();
  private sun = new THREE.DirectionalLight(0xffffff, 2.2);
  private sky = new THREE.HemisphereLight(0xf4f6ff, 0x9c9483, 1.6);
  /** Night view: dimmed map, street lights and lit windows. */
  private nightOn = false;
  private lights: ReturnType<typeof buildLightLayer> | null = null;
  /** The same lights in 2.5D: those on the ground, and those on bridges. */
  private lights3d: ReturnType<typeof buildLightLayer>[] = [];
  private levels: RoadLevels | null = null;
  private windows: WindowUniforms = { uNight: { value: 0 } };
  private sunArea = { w: 0, h: 0 };
  private mode: ViewMode = "2d";
  private raycaster = new THREE.Raycaster();
  private ground = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  /** Height of the ground in the middle of the view, which the camera looks at. */
  private centreZ = 0;
  private markers: HTMLElement[] = [];
  private state: ViewState = { cx: 0, cy: 0, mpp: 10, tilt: 0, bearing: 0 };
  private city: City | null = null;
  private listeners: ((s: ViewState) => void)[] = [];
  private inspector: Inspector | null = null;
  private highlight: THREE.Group | null = null;
  private inspected: InspectInfo | null = null;
  private inspectListeners: ((info: InspectInfo | null) => void)[] = [];
  private contextListeners: ((lost: boolean) => void)[] = [];
  private downListeners: (() => void)[] = [];
  private frame = 0;
  /** Street and place names, drawn on a 2D canvas over the map. */
  private labelCanvas = document.createElement("canvas");
  private labelsOn = true;
  private measure = canvasMeasure();

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearColor(0xdfe3e7);
    container.prepend(this.renderer.domElement);
    const canvas = this.renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-label", "City map. Arrow keys move it, plus and minus zoom, 0 shows the whole city, Enter describes what is in the middle. In 2.5D, Shift with the arrow keys turns and tilts.");
    // Three.js uploads everything again after a lost graphics context; it only needs a new frame.
    canvas.addEventListener("webglcontextlost", () => { for (const fn of this.contextListeners) fn(true); });
    canvas.addEventListener("webglcontextrestored", () => {
      this.sun.shadow.needsUpdate = true;
      this.applyMode();
      for (const fn of this.contextListeners) fn(false);
    });
    this.labelCanvas.className = "label-layer";
    this.labelCanvas.setAttribute("aria-hidden", "true");
    this.renderer.domElement.after(this.labelCanvas);
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.add(this.cityGroup, this.solid);
    // Light for the 2.5D buildings (flat map layers are unlit). Sun from the south-south-west,
    // 40° up: a mid-afternoon sun at these latitudes.
    this.scene.add(this.sky);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);
    new ResizeObserver(() => this.resize()).observe(container);
    this.bindInput();
    this.resize();
  }

  /** Called with what a click or tap picked (null: empty ground, or the panel was closed). */
  onInspect(fn: (info: InspectInfo | null) => void): void {
    this.inspectListeners.push(fn);
  }

  /** Inspects what is under a screen point (CSS pixels relative to the map). */
  inspectAt(px: number, py: number): InspectInfo | null {
    if (!this.city) return null;
    const { clientWidth: vw, clientHeight: vh } = this.container;
    this.raycaster.setFromCamera(new THREE.Vector2((px / vw) * 2 - 1, 1 - (py / vh) * 2), this.camera);
    const { origin: o, direction: d } = this.raycaster.ray;
    this.inspector ??= new Inspector(this.city);
    const relief = this.mode === "3d" ? this.relief : null;
    const info = this.inspector.at([o.x, o.y, o.z], [d.x, d.y, d.z], relief && this.bases ? { hit: relief.surface.hit, base: this.bases.z } : undefined);
    this.showHighlight(info);
    for (const fn of this.inspectListeners) fn(info);
    return info;
  }

  /** Closes the inspection (the panel and the highlight). */
  clearInspect(): void {
    if (!this.highlight) return;
    this.showHighlight(null);
    for (const fn of this.inspectListeners) fn(null);
  }

  private showHighlight(info: InspectInfo | null): void {
    this.inspected = info;
    if (this.highlight) {
      this.highlight.removeFromParent();
      disposeGroup(this.highlight);
      this.highlight = null;
    }
    if (info) {
      // A building's outline sits on its roof in 2.5D; any other lies on the ground.
      const roof = this.mode === "3d" && info.kind === "building";
      this.highlight = buildHighlight(info, roof ? info.outline.z : 0.9);
      (roof ? this.solid : this.cityGroup).add(this.highlight);
    }
    this.requestRender();
  }

  onViewChange(fn: (s: ViewState) => void): void {
    this.listeners.push(fn);
  }

  /** Called when the graphics context is lost (true) and when it is back (false). */
  onContextChange(fn: (lost: boolean) => void): void {
    this.contextListeners.push(fn);
  }

  /** Called when a finger or the mouse goes down on the map. */
  onPointerDown(fn: () => void): void {
    this.downListeners.push(fn);
  }

  get view(): ViewState {
    return { ...this.state };
  }

  setCity(city: City): void {
    this.city = city;
    this.inspector = null;
    this.clearInspect();
    this.forest?.dispose();
    disposeGroup(this.cityGroup);
    disposeGroup(this.solid);
    this.relief?.dispose();
    this.relief = null;
    this.bases = null;
    this.lines3d = [];
    this.bridges = [];
    this.bridgeDetail = [];
    this.bridgeMarkings = null;
    const { widthM: w, heightM: h } = city.bounds;

    const t = city.terrain;
    const tex = new THREE.DataTexture(shadeTerrain(t, !!city.params.med), t.cols, t.rows, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    // The grid can overhang the city limits by part of a cell; size the plane to the grid.
    const gw = t.cols * t.cellM, gh = t.rows * t.cellM;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), new THREE.MeshBasicMaterial({ map: tex }));
    ground.position.set(gw / 2, gh / 2, 0);
    this.cityGroup.add(ground);
    this.cityGroup.add(buildWaterLayer(t, waterPolygons(t, w, h), w, h));
    this.cityGroup.add(buildWaterfrontLayer(city.waterfront));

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
    const ot = city.oldTown;
    const old = ot ? (p: { outer: P2[] }) => insideOldTown(ot, ...ringCentroid(p.outer)) : undefined;
    const grounds = new Set((city.landmarks ?? []).filter((l) => l.ground.some((g) => g.kind === "lawn")).map((l) => l.parcel));
    // Hotel gardens are watered all summer.
    const lawns = new Set(city.params.med ? city.buildings.filter((b) => b.kind === "hotel").map((b) => city.parcels[b.parcel]) : []);
    const lots = buildParcelLayer(city.parcels, this.tex("ground"), TILE.ground[0], new Set(city.buildings.map((b) => b.parcel)), old, grounds, city.params.med ? (p) => (lawns.has(p) ? HOTEL_LAWN : southernTint(p)) : city.params.euro ? euroTint : lawnTint(city));
    this.lotLines = lots.lines;
    this.cityGroup.add(lots.group);
    this.cityGroup.add(buildInfieldLayer((city.interchanges ?? []).flatMap((ic) => ic.infields)));
    this.cityGroup.add(buildLandmarkGround(city.landmarks ?? [], !!city.params.med));
    this.cityGroup.add(buildCampusGround(city.campus ?? null));
    this.cityGroup.add(buildGolfGround(city.golf ?? null));
    this.upright2d = [buildGraveStones(city.landmarks ?? []), buildPlaygroundKit(city.parks), buildGolfPins(city.golf ?? null)];
    this.cityGroup.add(...this.upright2d);
    this.parkingMarks = new THREE.Group();
    this.parkingMarks.add(buildParkingMarks(parkingAreas(city.parcels, city.buildings, city.landmarks ?? [], city.campus ?? null, city.golf ?? null)));
    this.cityGroup.add(this.parkingMarks);
    this.squares2d = null;
    if (city.params.euro) {
      const sq = buildSquareLayer(city.squares ?? [], city.trams?.stops ?? [], this.tex("setts"), TILE.setts[0]);
      this.squares2d = sq.flat2d;
      this.cityGroup.add(sq.ground, sq.flat2d);
      if (city.seafront) {
        const sea = buildSeafront2d(city.seafront);
        this.cityGroup.add(sea.ground);
        sq.flat2d.add(sea.flat2d);
        const stones = boulders(city.waterfront?.rocks ?? [], () => 0.05);
        if (stones) sq.flat2d.add(stones);
      }
    } else if (city.oldTown) this.cityGroup.add(pavedSquare(city.oldTown.square, this.tex("setts"), TILE.setts[0]));
    const transport = buildTransportLayer(city.transport, [], !!city.params.med);
    this.railDetail = [transport.detail];
    this.railFar = [transport.far];
    this.cityGroup.add(transport.group);
    this.port2d = null;
    this.port3d = null;
    if (city.transport.port) {
      const port = buildPortLayer(city.transport.port);
      this.port2d = port.flat2d;
      this.cityGroup.add(port.group);
    }
    const bus = buildBusLayer(city.buses?.stops ?? []);
    this.busStops = bus.group;
    this.busStops2d = bus.flat2d;
    this.busStops3d = null;
    this.cityGroup.add(bus.group);
    const bl = buildBuildingLayer(city.buildings);
    this.buildingLines = bl.outlines;
    this.buildings2d = bl.group;
    this.cityGroup.add(bl.group);
    this.lights = null; // built on first switch to night
    this.lights3d = [];
    this.levels = null;
    this.setupSun(w, h);
    const roads = buildRoadMesh(city.roads, (n) => this.tex(n), (n) => TILE[n], { noVerge: noVerge(city), ...euroRoads(city) });
    this.roadMarkings = [roads.markings];
    this.cityGroup.add(roads.group);
    this.lines2d = [roads.group, transport.group];
    this.cityGroup.add(buildParkLayer(city.parks));
    // Big merged meshes become 1 km tiles so zoomed-in views only draw what is on screen.
    for (const layer of [lots.group, transport.group, bl.group, roads.group, this.parkingMarks]) tileGroup(layer);
    this.trees2d = buildTreeLayer2d(city.trees);
    this.cityGroup.add(this.trees2d);
    const light = hillshade(t);
    this.forest = new ForestLayer(city.forest, (x, y) => light(Math.floor(x / t.cellM), Math.floor(y / t.cellM)), !!city.params.med);
    if (city.pools?.length || city.tracks?.length) this.cityGroup.add(buildPoolLayer(city.pools ?? [], city.tracks));
    if (city.yards) {
      const yards = buildYardLayer(city.yards);
      tileGroup(yards);
      this.cityGroup.add(yards);
    }
    if (city.fields?.length) this.cityGroup.add(buildFieldLayer(city.fields));
    this.cityGroup.add(this.forest.floor, this.forest.flat);
    this.solid.add(this.forest.solid);
    this.trees3d = new Map();
    this.overlayMesh = null; // disposed with the group; the caller re-applies the overlay
    this.roadOverlay?.dispose();
    this.roadOverlay = null;
    this.busOverlay?.dispose();
    this.busOverlay = null;
    this.buildMarkers();
    this.applyMode();
    this.fit();
  }

  get viewMode(): ViewMode {
    return this.mode;
  }

  /** Switches between the flat map and the 2.5D view without regenerating anything. */
  setMode(mode: ViewMode): void {
    this.mode = mode;
    this.applyMode();
    const tilt = mode === "3d" ? DEFAULT_TILT : 0;
    const bearing = mode === "3d" ? (this.state.bearing || -20) : 0;
    this.setView({ ...this.state, tilt, bearing });
  }

  /** Turns and tilts the 2.5D view, in degrees. */
  orbit(dBearing: number, dTilt: number): void {
    if (this.mode !== "3d") return;
    const tilt = Math.max(0, Math.min(MAX_TILT, this.state.tilt + dTilt));
    this.setView({ ...this.state, bearing: (((this.state.bearing + dBearing) % 360) + 360) % 360, tilt });
  }

  /** Height of the 2.5D ground (0 on the flat map). */
  private heightAt = (x: number, y: number): number => (this.mode === "3d" && this.relief ? this.relief.surface.at(x, y) : 0);

  /** Builds the 2.5D ground and all that stands on it, once per city. */
  private buildSolid(city: City): void {
    const surface: Surface = buildSurface(city);
    const at = surface.at;
    this.relief = new Relief(surface);
    this.bases = buildingBases(city, surface);
    this.solid.add(this.relief.group, this.relief.shadows);

    const extrusion = new THREE.Group();
    extrusion.add(buildExtrusion(city.buildings, (name) => {
      const m = new THREE.MeshLambertMaterial({ vertexColors: true, map: this.tex(name) });
      const mask = windowMask(name);
      if (mask) litWindows(m, name, mask, this.windows);
      return m;
    }, this.bases).mesh);
    tileGroup(extrusion);
    this.solid.add(extrusion);
    if (city.yards) {
      const fences = buildFences(city.yards, at);
      tileGroup(fences);
      this.solid.add(fences);
    }

    // Roads and tracks: on the ground where they lie on it, and as bridges where they do not.
    const wet = (x: number, y: number) => isWater(city.terrain, x, y);
    const levels = new RoadLevels(city.roads, surface, wet);
    this.levels = levels;
    const roads = buildRoadMesh(city.roads, (n) => this.tex(n), (n) => TILE[n], { ...levels.options, noVerge: noVerge(city), ...euroRoads(city) });
    this.roadMarkings.push(roads.markings);
    this.bridgeMarkings = roads.deckMarkings;
    this.lines3d = [roads.group];
    this.bridges = [roads.decks];
    const rail = city.transport.rail;
    const concrete: number[] = [];
    levels.piers(roads.ways, rail, concrete);
    const off = rail ? railOffGround(rail, surface) : [];
    const transport = buildTransportLayer(city.transport, off, !!city.params.med);
    this.railDetail.push(transport.detail);
    this.railFar.push(transport.far);
    this.lines3d.push(transport.group);
    if (rail) {
      const decks = buildRailDecks(rail, off, surface);
      concrete.push(...decks.concrete);
      this.bridgeDetail = decks.track.children.filter((o) => o.name === "sleeper");
      this.bridges.push(decks.track);
    }
    if (concrete.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(concrete, 3));
      g.computeVertexNormals();
      const piers = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: CONCRETE, side: THREE.DoubleSide }));
      piers.castShadow = true;
      this.bridges.push(piers);
    }
    for (const g of this.lines3d) tileGroup(g);
    this.cityGroup.add(...this.lines3d);
    this.solid.add(...this.bridges);

    this.solid.add(buildGraveStones(city.landmarks ?? [], at), buildPlaygroundKit(city.parks, at), buildGolfPins(city.golf ?? null, at));
    if (city.params.euro) this.solid.add(buildSquares3d(city.squares ?? [], city.trams?.stops ?? [], at));
    if (city.seafront) this.solid.add(buildSeafront3d(city.seafront, at));
    const stones = boulders(city.waterfront?.rocks ?? [], at);
    if (stones) this.solid.add(stones);
    this.busStops3d = buildBusStops3d(city.buses?.stops ?? [], at);
    this.solid.add(this.busStops3d);
    const port = city.transport.port;
    if (port) {
      this.port3d = buildPortLayer3d(port);
      this.port3d.position.z = at(...ringCentroid(port.wharf));
      this.solid.add(this.port3d);
    }
  }

  /** Whether roads are drawn whole on the ground: in 2D, and under the road and bus overlays, which
   * colour whole routes, bridges included. */
  private wholeRoads(): boolean {
    return this.mode !== "3d" || this.overlayKind === "roads" || this.overlayKind === "buses" || this.overlayKind === "euro";
  }

  private applyMode(): void {
    const is3d = this.mode === "3d";
    if (is3d && this.city && !this.relief) this.buildSolid(this.city);
    if (!is3d) this.relief?.release();
    this.updateTreeLod();
    if (this.busStops2d) this.busStops2d.visible = !is3d;
    if (this.squares2d) this.squares2d.visible = !is3d;
    if (this.port2d) this.port2d.visible = !is3d;
    if (this.trees2d) this.trees2d.visible = !is3d;
    if (this.relief) this.relief.shadows.visible = !this.nightOn;
    if (this.buildings2d) this.buildings2d.visible = !is3d;
    for (const o of this.upright2d) o.visible = !is3d;
    const whole = this.wholeRoads();
    for (const o of this.lines2d) o.visible = whole;
    for (const o of this.lines3d) o.visible = !whole;
    for (const o of this.bridges) o.visible = !whole;
    this.solid.visible = is3d;
    this.cityGroup.visible = true;
    this.aim();
    this.renderer.shadowMap.enabled = is3d && !this.nightOn;
    // A building's highlight sits on its roof in 2.5D and on the ground in 2D.
    if (this.inspected) this.showHighlight(this.inspected);
    this.applyNight();
    this.requestRender();
  }

  /** Switches between day and night without regenerating anything. */
  setNight(on: boolean): void {
    this.nightOn = on;
    this.applyMode();
  }

  get night(): boolean {
    return this.nightOn;
  }

  /** Night: the unlit map layers take a moonlit tint (their day colours are kept to restore),
   * the sun becomes a faint moon without shadows, the sky dims, and the light pools and window
   * glow switch on. Safe to call repeatedly; layers built later are tinted on the next call. */
  private applyNight(): void {
    const on = this.nightOn;
    if (on && this.city && !this.lights) {
      this.lights = buildLightLayer(nightLights(this.city));
      this.cityGroup.add(this.lights.mesh);
      this.applyDetail(this.state.mpp);
    }
    const { levels } = this;
    if (on && this.city && levels && this.mode === "3d" && !this.lights3d.length) {
      const ground: Light[] = [], bridge: Light[] = [];
      for (const l of nightLights(this.city)) {
        const deck = levels.deckAt(l.x, l.y);
        if (deck) bridge.push({ ...l, z: deck.z + 0.4, r: Math.min(l.r, deck.half * 1.2) });
        else ground.push(l);
      }
      this.lights3d = [buildLightLayer(ground), buildLightLayer(bridge)];
      this.cityGroup.add(this.lights3d[0].mesh);
      this.solid.add(this.lights3d[1].mesh);
      this.applyDetail(this.state.mpp);
    }
    if (this.lights) this.lights.mesh.visible = on && this.wholeRoads();
    for (const l of this.lights3d) l.mesh.visible = on && !this.wholeRoads();
    this.windows.uNight.value = on ? 1 : 0;
    this.renderer.setClearColor(on ? 0x0b0f1a : 0xdfe3e7);
    this.sun.intensity = on ? 0.35 : 2.2;
    this.sun.color.setHex(on ? 0x9fb4ff : 0xffffff);
    this.sky.intensity = on ? 0.5 : 1.6;
    this.sky.color.setHex(on ? 0x7f90c0 : 0xf4f6ff);
    this.sky.groundColor.setHex(on ? 0x1c2030 : 0x9c9483);
    for (const root of [this.cityGroup, this.solid]) root.traverse((o) => {
      if (o.userData.noNight) return;
      const mats = (o as THREE.Mesh).material;
      if (!mats) return;
      for (const m of Array.isArray(mats) ? mats : [mats]) {
        if (!(m instanceof THREE.MeshBasicMaterial || m instanceof THREE.LineBasicMaterial || m instanceof THREE.PointsMaterial)) continue;
        const day: THREE.Color = (m.userData.day ??= m.color.clone());
        m.color.copy(day);
        if (on) m.color.multiply(NIGHT_TINT);
      }
    });
  }

  private tex(name: string): THREE.Texture {
    return texture(name, this.renderer.capabilities.getMaxAnisotropy());
  }

  private setupSun(w: number, h: number): void {
    this.sunArea = { w, h };
    this.fitSun();
  }

  /** Fits the shadow camera to the ground in view (plus room for the longest building shadows),
   * so the shadow pass skips off-screen tiles and shadows stay sharp when zoomed in. The centre
   * snaps to whole shadow-map texels so shadows do not shimmer while panning. */
  private fitSun(): void {
    const { w, h } = this.sunArea;
    if (!w) return;
    // The light sits just far enough back to clear the tallest tower, keeping the depth range
    // short so a small bias works (a long range made the bias metres deep and erased house shadows).
    // Afternoon sun from the west-southwest, so shadows fall across the default view rather than
    // hiding behind buildings.
    const d = 1500;
    const vw = this.container.clientWidth || 1, vh = this.container.clientHeight || 1;
    const halfW = (vw / 2) * this.state.mpp, halfH = (vh / 2) * this.state.mpp / Math.max(0.3, Math.cos((this.state.tilt * Math.PI) / 180));
    const whole = Math.hypot(w, h) / 2 + 50;
    const r = Math.min(whole, Math.hypot(halfW, halfH) + SHADOW_MARGIN_M);
    const texel = (2 * r) / this.sun.shadow.mapSize.width;
    const zoomed = r < whole;
    const cx = zoomed ? Math.round(this.state.cx / texel) * texel : w / 2;
    const cy = zoomed ? Math.round(this.state.cy / texel) * texel : h / 2;
    this.sun.position.set(cx + SUN[0] * d, cy + SUN[1] * d, this.centreZ + SUN[2] * d);
    this.sun.target.position.set(cx, cy, this.centreZ);
    this.sun.target.updateMatrixWorld();
    const cam = this.sun.shadow.camera;
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r;
    cam.near = 1; cam.far = d * 2;
    // Depth range 3 km: bias -0.0001 is 0.3 m.
    this.sun.shadow.bias = -0.0001;
    this.sun.shadow.normalBias = 0.2;
    cam.updateProjectionMatrix();
    this.sun.shadow.needsUpdate = true;
  }

  /** Shows a data overlay above the terrain. Returns legend info, or null for none. */
  setOverlay(kind: OverlayKind): OverlayImage | null {
    const legend = this.buildOverlay(kind);
    this.overlayKind = kind;
    for (const m of this.markers) m.hidden = kind === "none";
    this.applyMode();
    return legend;
  }

  private buildOverlay(kind: OverlayKind): OverlayImage | null {
    if (this.overlayMesh) {
      this.cityGroup.remove(this.overlayMesh);
      this.overlayMesh.geometry.dispose();
      const m = this.overlayMesh.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.dispose();
      this.overlayMesh = null;
    }
    if (this.roadOverlay) {
      this.cityGroup.remove(this.roadOverlay.group);
      this.roadOverlay.dispose();
      this.roadOverlay = null;
    }
    if (this.busOverlay) {
      this.cityGroup.remove(this.busOverlay.group);
      this.busOverlay.dispose();
      this.busOverlay = null;
    }
    if (this.city && kind === "buses") {
      const t = this.city.terrain;
      const buses = this.city.buses ?? { routes: [], stops: [] };
      this.busOverlay = buildBusOverlay(buses, t.cols * t.cellM, t.rows * t.cellM);
      this.busOverlay.setMpp(this.state.mpp);
      this.cityGroup.add(this.busOverlay.group);
      this.requestRender();
      return {
        pixels: new Uint8ClampedArray(0), max: 0, unit: "", title: buses.routes.length ? `Bus routes (${buses.stops.length} stops)` : "Bus routes (none in towns under 5,000)",
        categories: buses.routes.map((r) => ({ label: `${r.number}  ${r.name}`, color: routeColor(r.number), note: `${(r.lengthM / 1000).toFixed(1)} km, ${r.stops.length} stops`, linePx: 4 })),
      };
    }
    if (this.city && kind === "euro") {
      const { overlay, legend } = buildEuroOverlay(this.city);
      this.busOverlay = overlay;
      overlay.setMpp(this.state.mpp);
      this.cityGroup.add(overlay.group);
      this.requestRender();
      return legend;
    }
    if (this.city && kind === "roads") {
      const t = this.city.terrain;
      this.roadOverlay = buildRoadOverlay(this.city.roads, t.cols * t.cellM, t.rows * t.cellM);
      this.roadOverlay.setMpp(this.state.mpp);
      this.cityGroup.add(this.roadOverlay.group);
      this.requestRender();
      return {
        pixels: new Uint8ClampedArray(0), max: 0, unit: "", title: "Road hierarchy (highest first)",
        categories: overlayClassesIn(this.city.roads).map((c) => ({ label: c.label, color: c.color, note: c.note, linePx: c.minPx })),
      };
    }
    if (!this.city || kind === "none") {
      this.requestRender();
      return null;
    }
    const t = this.city.terrain;
    const img = overlayImage(this.city, kind as Exclude<OverlayKind, "none" | "roads" | "buses" | "euro">);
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
    this.applyNight();
    this.requestRender();
    return img;
  }

  /** HTML markers for city centres, kept at a fixed screen size. They show only with a map overlay:
   * on the plain map they would cover the city's name. */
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
      el.hidden = this.overlayKind === "none";
      this.container.append(el);
      this.markers.push(el);
    }
    this.placeMarkers();
  }

  private placeMarkers(): void {
    if (!this.city) return;
    const { clientWidth: vw, clientHeight: vh } = this.container;
    const v = new THREE.Vector3();
    this.city.density.centres.forEach((c, n) => {
      const el = this.markers[n];
      if (!el) return;
      v.set(c.x, c.y, this.heightAt(c.x, c.y)).project(this.camera);
      el.style.left = `${((v.x + 1) / 2) * vw}px`;
      el.style.top = `${((1 - v.y) / 2) * vh}px`;
    });
  }

  /** Shows or hides street and place names (on screen and in PNG exports). */
  setLabels(on: boolean): void {
    this.labelsOn = on;
    this.requestRender();
  }

  get labels(): boolean {
    return this.labelsOn;
  }

  /** Labels for the current view at `k` output px per CSS px. */
  private layout(w: number, h: number, k: number) {
    if (!this.city?.names) return [];
    const { clientWidth: vw, clientHeight: vh } = this.container;
    const v = new THREE.Vector3();
    const project = (x: number, y: number): P2 | null => {
      v.set(x, y, this.heightAt(x, y)).project(this.camera);
      if (v.z < -1 || v.z > 1) return null;
      return [((v.x + 1) / 2) * vw * k, ((1 - v.y) / 2) * vh * k];
    };
    // World box in view: the ground under the corners (the whole city when the far edge is sky).
    const corners = [[0, 0], [vw, 0], [0, vh], [vw, vh]].map(([x, y]) => this.groundAt(x, y));
    const { widthM: W, heightM: H } = this.city.bounds;
    let view: [number, number, number, number] = [0, 0, W, H];
    if (corners.every(Boolean)) {
      const xs = corners.map((c) => c!.x), ys = corners.map((c) => c!.y);
      view = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    return layoutLabels(this.city.names, { w, h, mpp: this.state.mpp, scale: k, project, measure: this.measure, view });
  }

  private drawLabelLayer(): void {
    const c = this.labelCanvas;
    const { clientWidth: vw, clientHeight: vh } = this.container;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(vw * dpr), h = Math.round(vh * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; c.style.width = `${vw}px`; c.style.height = `${vh}px`; }
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, w, h);
    if (!this.labelsOn) return;
    drawLabels(g, this.layout(w, h, dpr), this.nightOn);
  }

  /** Fits the whole city in view with a margin. */
  fit(): void {
    if (!this.city) return;
    const { widthM: w, heightM: h } = this.city.bounds;
    const { clientWidth: vw, clientHeight: vh } = this.container;
    if (vw === 0 || vh === 0) return;
    this.setView({ ...this.state, cx: w / 2, cy: h / 2, mpp: Math.max(w / vw, h / vh) * 1.1 });
  }

  setView(s: ViewState): void {
    this.state = { ...s, mpp: Math.min(MAX_MPP, Math.max(MIN_MPP, s.mpp)), tilt: Math.max(0, Math.min(MAX_TILT, s.tilt)) };
    this.updateCamera();
    for (const fn of this.listeners) fn(this.view);
  }

  /** Moves the picture so that ground point `p` comes under a screen point, then looks at whatever
   * ground is now in the middle (the picture itself stays put). */
  private bringUnder(p: THREE.Vector3, px: number, py: number): void {
    const q = this.pointAt(px, py, p.z);
    if (!q) return;
    this.state.cx += p.x - q.x;
    this.state.cy += p.y - q.y;
    this.aim(this.centreZ);
    const c = this.groundAt(this.container.clientWidth / 2, this.container.clientHeight / 2);
    this.setView(c ? { ...this.state, cx: c.x, cy: c.y } : this.state);
  }

  /** Zooms by a factor while keeping the ground point under the screen point fixed. */
  zoomAt(factor: number, px: number, py: number): void {
    const before = this.groundAt(px, py);
    this.state.mpp = Math.min(MAX_MPP, Math.max(MIN_MPP, this.state.mpp * factor));
    this.aim(this.centreZ);
    if (before) this.bringUnder(before, px, py);
    else this.setView(this.state);
  }

  /** Zooms about the middle of the view. */
  zoomBy(factor: number): void {
    this.zoomAt(factor, this.container.clientWidth / 2, this.container.clientHeight / 2);
  }

  /** Moves the view so the ground point under (ax, ay) ends up under (bx, by). */
  panBy(ax: number, ay: number, bx: number, by: number): void {
    const a = this.groundAt(ax, ay);
    if (a) this.bringUnder(a, bx, by);
  }

  /** Ground point under a screen point in CSS pixels relative to the view. */
  groundAt(px: number, py: number): THREE.Vector3 | null {
    if (this.mode !== "3d" || !this.relief) return this.pointAt(px, py, 0);
    this.castFrom(px, py);
    const { origin: o, direction: d } = this.raycaster.ray;
    return new THREE.Vector3(...this.relief.surface.hit([o.x, o.y, o.z], [d.x, d.y, d.z]));
  }

  /** The point at height z under a screen point. */
  private pointAt(px: number, py: number, z: number): THREE.Vector3 | null {
    this.castFrom(px, py);
    this.ground.constant = -z;
    return this.raycaster.ray.intersectPlane(this.ground, new THREE.Vector3());
  }

  private castFrom(px: number, py: number): void {
    const { clientWidth: vw, clientHeight: vh } = this.container;
    this.raycaster.setFromCamera(new THREE.Vector2((px / vw) * 2 - 1, 1 - (py / vh) * 2), this.camera);
  }

  private resize(): void {
    const { clientWidth: vw, clientHeight: vh } = this.container;
    if (vw === 0 || vh === 0) return;
    this.renderer.setSize(vw, vh);
    this.updateCamera();
    for (const fn of this.listeners) fn(this.view);
  }

  /** Points the camera at the middle of the view, on the ground there (or at height `z`). */
  private aim(z = this.heightAt(this.state.cx, this.state.cy)): void {
    this.centreZ = z;
    const { clientWidth: vw, clientHeight: vh } = this.container;
    const halfW = (vw / 2) * this.state.mpp;
    const halfH = (vh / 2) * this.state.mpp;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    const tilt = (this.state.tilt * Math.PI) / 180, bearing = (this.state.bearing * Math.PI) / 180;
    const fx = Math.sin(bearing), fy = Math.cos(bearing); // ground direction that is "up" on screen
    this.camera.position.set(
      this.state.cx - fx * Math.sin(tilt) * CAMERA_DISTANCE,
      this.state.cy - fy * Math.sin(tilt) * CAMERA_DISTANCE,
      z + Math.cos(tilt) * CAMERA_DISTANCE,
    );
    this.camera.up.set(fx * Math.cos(tilt), fy * Math.cos(tilt), Math.sin(tilt));
    this.camera.lookAt(this.state.cx, this.state.cy, z);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  private updateCamera(): void {
    this.aim();
    this.applyDetail(this.state.mpp);
    if (this.mode === "3d") this.fitSun();
    this.placeMarkers();
    this.requestRender();
  }

  /** Shows the detail that is legible at this many metres per pixel: lot and building lines, road
   * markings, rails and sleepers, and the tree level of detail. */
  private applyDetail(mpp: number): void {
    // Line widths follow the screen, so an export at 2× or 4× keeps the on-screen look.
    this.roadOverlay?.setMpp(this.state.mpp);
    this.busOverlay?.setMpp(this.state.mpp);
    if (this.busStops) this.busStops.visible = mpp <= BUS_STOPS_MAX_MPP;
    if (this.squares2d) this.squares2d.visible = this.mode !== "3d" && mpp <= SQUARES_MAX_MPP;
    if (this.lotLines) this.lotLines.visible = mpp <= LOT_LINES_MAX_MPP;
    if (this.buildingLines) this.buildingLines.visible = mpp <= LOT_LINES_MAX_MPP;
    for (const m of this.roadMarkings) m.visible = mpp <= MARKINGS_MAX_MPP;
    if (this.bridgeMarkings) this.bridgeMarkings.visible = mpp <= MARKINGS_MAX_MPP;
    if (this.busStops3d) this.busStops3d.visible = mpp <= BUS_STOPS_MAX_MPP;
    this.relief?.setDetail(mpp);
    if (this.parkingMarks) this.parkingMarks.visible = mpp <= PARKING_MARKS_MAX_MPP;
    for (const o of [...this.railDetail, ...this.bridgeDetail]) o.visible = mpp <= RAIL_DETAIL_MAX_MPP;
    for (const o of this.railFar) o.visible = mpp > RAIL_DETAIL_MAX_MPP;
    this.updateTreeLod(mpp);
    // Light pools stay at least 3 px across, dimming to match.
    for (const l of [this.lights, ...this.lights3d]) l?.setMinRadius(1.6 * mpp);
  }

  /** Renders the current view at `scale` times the on-screen size (capped by the GPU's largest
   * texture) and returns the pixels on a 2D canvas, with detail chosen for the finer resolution. */
  snapshot(scale: number): HTMLCanvasElement {
    const vw = this.container.clientWidth, vh = this.container.clientHeight;
    const max = this.renderer.capabilities.maxTextureSize;
    const k = Math.min(scale, max / vw, max / vh);
    const w = Math.round(vw * k), h = Math.round(vh * k);
    const rt = new THREE.WebGLRenderTarget(w, h, { samples: 4, colorSpace: THREE.SRGBColorSpace });
    this.applyDetail(this.state.mpp / k);
    this.draw(rt, this.state.mpp / k, MAX_EXPORT_PIXELS);
    this.renderer.setRenderTarget(rt);
    const px = new Uint8Array(w * h * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, w, h, px);
    this.renderer.setRenderTarget(null);
    rt.dispose();
    this.applyDetail(this.state.mpp);
    this.requestRender();
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const img = new ImageData(w, h);
    // WebGL rows run bottom-up.
    for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    canvas.getContext("2d")!.putImageData(img, 0, 0);
    if (this.labelsOn) {
      const g = canvas.getContext("2d")!;
      drawLabels(g, this.layout(w, h, w / vw), this.nightOn);
    }
    return canvas;
  }

  /** Shows the 2.5D trees at the level of detail for the zoom (hidden in 2D). */
  private updateTreeLod(mpp = this.state.mpp): void {
    const is3d = this.mode === "3d";
    const want = treeLodFor(mpp);
    if (is3d && this.city && !this.trees3d.has(want)) {
      const layer = buildTreeLayer3d(this.city.trees, want, this.heightAt);
      this.trees3d.set(want, layer);
      this.solid.add(layer);
    }
    for (const [level, layer] of this.trees3d) layer.visible = is3d && level === want;
    // The woods build only what is on screen (tilted, the view reaches farther; hills and the
    // shadows of trees just outside it add some).
    const { clientWidth: vw, clientHeight: vh } = this.container;
    const { cx, cy, mpp: onScreen, tilt } = this.state;
    const reach = 0.5 * onScreen * Math.hypot(vw, is3d ? vh / Math.cos((tilt * Math.PI) / 180) : vh) + (is3d ? 200 : 0);
    if (!is3d || this.relief) this.forest?.update({ x: cx, y: cy, radius: reach }, mpp, this.mode, this.heightAt);
  }

  /** Draws a frame: the flat map alone in 2D; in 2.5D the flat map into the ground's picture first,
   * then the solid scene with that picture laid over the hills. */
  private draw(target: THREE.WebGLRenderTarget | null, pixelM: number, maxPixels?: number): void {
    const r = this.renderer;
    if (this.mode === "3d" && this.relief) {
      this.solid.visible = false;
      this.cityGroup.visible = true;
      r.shadowMap.autoUpdate = false;
      this.relief.drape(r, this.scene, this.camera, this.state.bearing, pixelM, maxPixels);
      r.shadowMap.autoUpdate = true;
      this.solid.visible = true;
      this.cityGroup.visible = false;
    }
    r.setRenderTarget(target);
    r.render(this.scene, this.camera);
    r.setRenderTarget(null);
  }

  private requestRender(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw(null, this.state.mpp / this.renderer.getPixelRatio());
      this.drawLabelLayer();
    });
  }

  private bindInput(): void {
    const el = this.renderer.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchDist = 0;
    // A tap or click: one pointer, down and up within 8 px and 600 ms (else it was a drag).
    let tap: { id: number; x: number; y: number; t: number; moved: boolean } | null = null;

    el.addEventListener("pointerdown", (e) => {
      for (const fn of this.downListeners) fn();
      tap = pointers.size === 0 && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: false } : null;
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
      if (tap && (tap.id !== e.pointerId || Math.hypot(cur.x - tap.x, cur.y - tap.y) > 8)) tap.moved = true;
      if (pointers.size === 1) {
        if (this.mode === "3d" && (e.shiftKey || (e.buttons & 2) !== 0)) {
          this.orbit((cur.x - prev.x) * 0.3, -(cur.y - prev.y) * 0.25);
        } else {
          const rect = el.getBoundingClientRect();
          this.panBy(prev.x - rect.left, prev.y - rect.top, cur.x - rect.left, cur.y - rect.top);
        }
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
      if (e.type === "pointerup" && tap && tap.id === e.pointerId && !tap.moved && pointers.size === 0 && performance.now() - tap.t < 600) {
        const rect = el.getBoundingClientRect();
        this.inspectAt(e.clientX - rect.left, e.clientY - rect.top);
      }
      if (pointers.size === 0) tap = null;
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
    el.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const { clientWidth: vw, clientHeight: vh } = this.container;
      const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0];
      if (dx || dy) {
        if (e.shiftKey && this.mode === "3d") this.orbit(dx * 15, -dy * 5);
        else this.panBy(vw / 2 + dx * PAN_STEP * vw, vh / 2 + dy * PAN_STEP * vh, vw / 2, vh / 2);
      } else if (e.key === "+" || e.key === "=") this.zoomBy(1 / ZOOM_STEP);
      else if (e.key === "-" || e.key === "_") this.zoomBy(ZOOM_STEP);
      else if (e.key === "0" || e.key === "Home") this.fit();
      else if (e.key === "Enter") this.inspectAt(vw / 2, vh / 2);
      else return;
      e.preventDefault();
    });
    el.addEventListener("dblclick", () => this.fit());
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }
}

/** Where a highway's grass verge must not be drawn: over open water and over the tracks. */
function noVerge(city: City): (x: number, y: number) => boolean {
  const C = 20, near = new Set<string>();
  for (const p of city.transport.rail?.main ?? []) {
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) near.add(`${Math.floor(p.x / C) + i},${Math.floor(p.y / C) + j}`);
  }
  const main = city.transport.rail?.main ?? [];
  return (x, y) => {
    if (isWater(city.terrain, x, y)) return true;
    if (!near.has(`${Math.floor(x / C)},${Math.floor(y / C)}`)) return false;
    return main.some((p, k) => k > 0 && distToSegment([x, y], [main[k - 1].x, main[k - 1].y], [p.x, p.y]) < 6);
  };
}

/** How a European city's streets are drawn; nothing for the others. */
function euroRoads(city: City): Pick<RoadOptions, "euro" | "roundabouts" | "crossings"> {
  return city.params.euro ? { euro: true, roundabouts: city.roundabouts } : { crossings: marked(city) };
}

/** Most American street corners have no painted crosswalks. Downtown ones do, those by a school, and
 * the big ones, where main roads meet or a collector street reaches one. */
function marked(city: City): NonNullable<RoadOptions["crossings"]> {
  const t = city.terrain, z = city.zoning.zone, schools = (city.landmarks ?? []).filter((l) => l.kind === "elementary" || l.kind === "middle" || l.kind === "high");
  return ([x, y], arms) => {
    const main = arms.filter((a) => a.cls === "arterial").length;
    if (main >= 3 || (main && arms.some((a) => a.variant === "collector"))) return true;
    const zone = z[cellIndex(t, x, y)];
    return zone === ZONE.cbd || zone === ZONE.mixed || schools.some((s) => Math.hypot(s.x - x, s.y - y) < 150);
  };
}

/** Ground of European lots: gardens behind closed blocks and terraces, lawns round the estates. */
function euroTint(p: { zone: number }): number | undefined {
  return p.zone === ZONE.resHigh ? 0xc3d9a6 : p.zone === ZONE.resLow || p.zone === ZONE.suburban ? 0xcddcae : p.zone === ZONE.mixed ? 0xd6dab8 : undefined;
}

/** Lawns of American houses, some watered and some dry. */
const LAWNS = [0xc6d9a4, 0xbfd59b, 0xcddcae, 0xc9d9a9, 0xd3dcb2, 0xb9d193];

/** Ground of American lots: lawns round the homes, and rough grass where an industrial lot is hardly built on. */
function lawnTint(city: City): (p: { zone: number; areaM2: number; outer: P2[] }) => number | undefined {
  const built = new Map<unknown, number>();
  for (const b of city.buildings) if (b.zone === ZONE.industrial && b.parcel >= 0) built.set(city.parcels[b.parcel], (built.get(city.parcels[b.parcel]) ?? 0) + b.footprintM2);
  return (p) => (p.zone === ZONE.industrial && (built.get(p) ?? 0) < 0.1 * p.areaM2 ? 0xced2ae : lawnOf(p));
}

function lawnOf(p: { zone: number; outer: P2[] }): number | undefined {
  if (p.zone === ZONE.resHigh) return 0xcfdcb4;
  if (p.zone !== ZONE.resLow && p.zone !== ZONE.suburban) return undefined;
  return LAWNS[(Math.imul(Math.round(p.outer[0][0] * 7) + 13, 0x9e3779b1) >>> 9) % LAWNS.length];
}

const HOTEL_LAWN = 0xbccf8c;

/** Clay tiles, stone slabs, kitchen gardens. */
const YARDS = [0xd4b093, 0xcfa98c, 0xc9c5b8, 0xc3cb96, 0xb9c48c, 0xccd0a0];

/** The same in the south: paved yards and dry gardens. */
function southernTint(p: { zone: number; outer: P2[] }): number | undefined {
  // Every yard to its owner's taste: tiled, planted or bare.
  if (p.zone === ZONE.resHigh || p.zone === ZONE.resLow || p.zone === ZONE.mixed) {
    const u = (Math.imul(Math.round(p.outer[0][0] * 7) + 13, 0x9e3779b1) ^ Math.imul(Math.round(p.outer[0][1] * 7) + 71, 0x85ebca6b)) >>> 7;
    if (u % 100 < 42) return YARDS[u % YARDS.length];
  }
  return p.zone === ZONE.resHigh ? 0xd9d2b4 : p.zone === ZONE.resLow ? 0xdad3b3 : p.zone === ZONE.suburban ? 0xd3d0a4 : p.zone === ZONE.mixed ? 0xdfd3bb : p.zone === ZONE.park ? 0xbcca8d : p.zone === ZONE.rural ? 0xd6cfa2 : undefined;
}

/** An old town's market square, paved in setts (drawn under the lanes round it). */
function pavedSquare(ring: P2[], tex: THREE.Texture, tile: number): THREE.Mesh {
  const shape = new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ShapeGeometry(shape);
  const pos = geo.getAttribute("position");
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) { uv[2 * i] = pos.getX(i) / tile; uv[2 * i + 1] = pos.getY(i) / tile; }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, color: 0xb9ae9e }));
  mesh.position.z = 0.15;
  return mesh;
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
      if (child instanceof THREE.InstancedMesh) child.dispose();
      const m = child.material;
      for (const mat of Array.isArray(m) ? m : [m]) {
        if ("map" in mat && mat.map instanceof THREE.Texture) mat.map.dispose();
        mat.dispose();
      }
    }
  }
}

/** Orange highlight of what was inspected: a translucent fill with an outline for an area, a
 * band along a street. Drawn over everything. */
function buildHighlight(info: InspectInfo, z: number): THREE.Group {
  const g = new THREE.Group();
  const color = new THREE.Color().setHex(0xff6a13, THREE.SRGBColorSpace);
  const over = <T extends THREE.Material>(m: T) => { m.depthTest = false; m.depthWrite = false; return m; };
  const { ring, holes = [], path } = info.outline;
  if (ring) {
    const lines = [ring, ...holes].map((r) => new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(r.map(([x, y]) => new THREE.Vector3(x, y, z))), over(new THREE.LineBasicMaterial({ color }))));
    const shape = new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y)));
    shape.holes.push(...holes.map((r) => new THREE.Path(r.map(([x, y]) => new THREE.Vector2(x, y)))));
    const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape), over(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22 })));
    fill.position.z = z;
    g.add(fill, ...lines);
  }
  if (path) {
    const pos: number[] = [];
    const hw = 4;
    for (let i = 0; i + 1 < path.length; i++) {
      const a = path[i], b = path[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) continue;
      const nx = (-(b[1] - a[1]) / L) * hw, ny = ((b[0] - a[0]) / L) * hw;
      pos.push(a[0] + nx, a[1] + ny, z, a[0] - nx, a[1] - ny, z, b[0] - nx, b[1] - ny, z, a[0] + nx, a[1] + ny, z, b[0] - nx, b[1] - ny, z, b[0] + nx, b[1] + ny, z);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.add(new THREE.Mesh(geo, over(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 }))));
  }
  g.renderOrder = 10;
  for (const c of g.children) c.renderOrder = 10;
  return g;
}
