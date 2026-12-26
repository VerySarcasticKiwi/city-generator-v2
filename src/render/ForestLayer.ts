/** Woodland. The ground under the trees is one flat layer; the trees on it number in the hundreds
 * of thousands on a big map, so they are drawn in tiles, and only the tiles in view are built.
 * Zoomed out, where a tree is a pixel or two wide, one tree in four stands for its neighbours. */

import * as THREE from "three";
import { FOREST_SPECIES, type Forest, type ForestTrees } from "../gen/special/forest";
import { SPECIES_COLOR, crownRise, TREE_LOD_MID_MAX_MPP, TREE_LOD_NEAR_MAX_MPP, treeShapes, type Ground } from "./NatureLayer";

const TILE_M = 500;
const FLOOR = 0x55703c, SOUTHERN_FLOOR = 0x8a8455;
/** Above the terrain and water, below the lots (0.05). */
const Z_FLOOR = 0.043;
/** Height of the crowns on the flat map: with the other trees. */
const Z_CROWN = 0.645;
/** Beyond this many metres per pixel crowns get their simplest shape. */
const SIMPLE_FROM_MPP = 1.2;
/** Zoomed out (or in an export of a wide area), one tree in SPARSE is drawn, this much bigger. */
const SPARSE = 4, SPARSE_SCALE = 1.9;
/** Most trees drawn one by one; with more in view the sparse version is used. */
export const FOREST_FULL_MAX = 110_000;
/** Which species have pointed crowns, and how far the others rise from their middle, in radii. */
const POINTED = FOREST_SPECIES.map((s) => s === "pine" || s === "spruce" || s === "cypress");
const RISE = FOREST_SPECIES.map((s) => crownRise(s, 0.95));

type Level = "near" | "mid" | "simple" | "sparse";

/** What part of the ground is on screen: a circle, in world metres. */
export interface InView {
  x: number;
  y: number;
  radius: number;
}

export class ForestLayer {
  /** The forest floor, for the flat map (and the picture draped over the hills). */
  readonly floor: THREE.Object3D;
  /** Crowns seen from above, for the flat map. */
  readonly flat = new THREE.Group();
  /** Standing trees, for the 2.5D view. */
  readonly solid = new THREE.Group();
  /** Trees drawn at the last update (for tests and budgets). */
  drawn = 0;
  private trees: ForestTrees;
  private tiles: { x: number; y: number; ids: Uint32Array }[] = [];
  private built = new Map<string, THREE.Group>();
  private crownMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  private woodMat = new THREE.MeshLambertMaterial();
  private barkMat = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(0x5f4b39, THREE.SRGBColorSpace) });
  private shapes = new Map<string, THREE.BufferGeometry>();
  private palette = FOREST_SPECIES.map((s) => new THREE.Color().setHex(SPECIES_COLOR[s], THREE.SRGBColorSpace));

  /** `light` is how brightly the sun lights the ground at a place (1 on the flat), so hills and
   * valleys still show through the woods. */
  constructor(forest: Forest, private light: (x: number, y: number) => number = () => 1, southern = false) {
    this.trees = forest.trees;
    this.floor = floorMesh(forest, southern ? SOUTHERN_FLOOR : FLOOR);
    const { x, y } = forest.trees;
    const lists = new Map<string, number[]>();
    for (let k = 0; k < x.length; k++) {
      const key = `${Math.floor(x[k] / TILE_M)},${Math.floor(y[k] / TILE_M)}`;
      const l = lists.get(key);
      if (l) l.push(k); else lists.set(key, [k]);
    }
    for (const [key, ids] of lists) {
      const [i, j] = key.split(",").map(Number);
      this.tiles.push({ x: (i + 0.5) * TILE_M, y: (j + 0.5) * TILE_M, ids: Uint32Array.from(ids) });
    }
    // Keeps the shared material in the group from the start, so the night tint always reaches it.
    const holder = new THREE.Mesh(new THREE.BufferGeometry(), this.crownMat);
    holder.visible = false;
    this.flat.add(holder);
  }

  /** Shows the trees in view at the detail for `mpp` metres per pixel, building what is missing. */
  update(view: InView, mpp: number, mode: "2d" | "3d", ground: Ground): void {
    const reach = view.radius + TILE_M * Math.SQRT1_2;
    const near = this.tiles.filter((t) => Math.hypot(t.x - view.x, t.y - view.y) <= reach);
    const inView = near.reduce((a, t) => a + t.ids.length, 0);
    const level: Level = mpp > TREE_LOD_MID_MAX_MPP || inView > FOREST_FULL_MAX ? "sparse"
      : mpp > SIMPLE_FROM_MPP ? "simple" : mpp > TREE_LOD_NEAR_MAX_MPP ? "mid" : "near";
    // On the flat map a crown is a disc either way up close.
    const key = mode === "2d" && level === "mid" ? "near" : level;
    this.flat.visible = mode === "2d";
    this.solid.visible = mode === "3d";
    const want = new Set<string>();
    this.drawn = 0;
    for (const t of near) {
      const id = `${mode} ${key} ${t.x},${t.y}`;
      want.add(id);
      this.drawn += key === "sparse" ? Math.ceil(t.ids.length / SPARSE) : t.ids.length;
      let g = this.built.get(id);
      if (!g) {
        g = mode === "2d" ? this.flatTile(t.ids, key) : this.solidTile(t.ids, key, ground);
        this.built.set(id, g);
        (mode === "2d" ? this.flat : this.solid).add(g);
      }
    }
    for (const [id, g] of this.built) g.visible = want.has(id);
    // Tiles left behind are kept for a while, so panning back is instant, but not for ever.
    if (this.built.size > want.size * 2 + 40) {
      for (const [id, g] of this.built) {
        if (want.has(id)) continue;
        g.removeFromParent();
        for (const m of g.children) (m as THREE.InstancedMesh).dispose();
        this.built.delete(id);
      }
    }
  }

  dispose(): void {
    for (const g of this.built.values()) for (const m of g.children) (m as THREE.InstancedMesh).dispose();
    this.built.clear();
    for (const s of this.shapes.values()) s.dispose();
    for (const m of [this.crownMat, this.woodMat, this.barkMat]) m.dispose();
  }

  private shape(name: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.shapes.get(name);
    if (!g) this.shapes.set(name, (g = make()));
    return g;
  }

  private flatTile(ids: Uint32Array, level: Level): THREE.Group {
    const { x, y, r } = this.trees;
    const [list, scale] = pick(ids, level);
    const disc = this.shape(`disc ${level === "near"}`, () => crownDisc(level === "near" ? 12 : 6));
    const m = new THREE.InstancedMesh(disc, this.crownMat, list.length);
    list.forEach((k, i) => place(m, i, r[k] * scale, r[k] * scale, 1, x[k], y[k], Z_CROWN));
    this.colour(m, list);
    return new THREE.Group().add(m);
  }

  private solidTile(ids: Uint32Array, level: Level, ground: Ground): THREE.Group {
    const { x, y, r, h, species } = this.trees;
    const [list, scale] = pick(ids, level);
    const lod = level === "near" ? "near" : level === "mid" ? "mid" : "far";
    const part = (name: "trunk" | "round" | "cone") => this.shape(`${lod} ${name}`, () => treeShapes(lod)[name]!);
    const g = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, of: number[], put: (m: THREE.InstancedMesh, i: number, k: number) => void, bark = false) => {
      if (!of.length) return;
      const m = new THREE.InstancedMesh(geo, bark ? this.barkMat : this.woodMat, of.length);
      of.forEach((k, i) => put(m, i, k));
      if (!bark) this.colour(m, of);
      m.castShadow = level !== "sparse";
      m.computeBoundingSphere();
      g.add(m);
    };
    add(part("round"), list.filter((k) => !POINTED[species[k]]), (m, i, k) => {
      const rr = r[k] * scale, rise = r[k] * RISE[species[k]];
      place(m, i, rr, rr, rise, x[k], y[k], ground(x[k], y[k]) + h[k] - rise);
    });
    add(part("cone"), list.filter((k) => POINTED[species[k]]), (m, i, k) => place(m, i, r[k] * scale, r[k] * scale, h[k] * 0.87, x[k], y[k], ground(x[k], y[k]) + h[k] * 0.13));
    if (level === "near") add(part("trunk"), list, (m, i, k) => place(m, i, 1, 1, h[k] * (POINTED[species[k]] ? 0.2 : RISE[species[k]] < 0.5 ? 0.85 : 0.6), x[k], y[k], ground(x[k], y[k])), true);
    return g;
  }

  /** Each tree a shade lighter or darker than its species, and lit as its hillside is. */
  private colour(m: THREE.InstancedMesh, ids: number[]): void {
    const c = new Float32Array(ids.length * 3);
    ids.forEach((id, i) => {
      const base = this.palette[this.trees.species[id]];
      const lit = this.light(this.trees.x[id], this.trees.y[id]);
      const v = (0.84 + ((Math.imul(id, 2654435761) >>> 8) % 41) / 100) * lit * lit;
      c[i * 3] = base.r * v;
      c[i * 3 + 1] = base.g * v;
      c[i * 3 + 2] = base.b * v;
    });
    m.instanceColor = new THREE.InstancedBufferAttribute(c, 3);
  }
}

/** The trees of a tile to draw at a level, and how much bigger than life. */
function pick(ids: Uint32Array, level: Level): [number[], number] {
  if (level !== "sparse") return [Array.from(ids), 1];
  // Picked by a hash of the tree's number: every fourth in order would line up in rows.
  return [Array.from(ids).filter((k) => (Math.imul(k, 0x9e3779b1) >>> 16) % SPARSE === 0), SPARSE_SCALE];
}

/** Scale and position of one instance. */
function place(m: THREE.InstancedMesh, i: number, sx: number, sy: number, sz: number, x: number, y: number, z: number): void {
  const a = m.instanceMatrix.array, o = i * 16;
  a[o] = sx;
  a[o + 5] = sy;
  a[o + 10] = sz;
  a[o + 12] = x;
  a[o + 13] = y;
  a[o + 14] = z;
  a[o + 15] = 1;
  a[o + 1] = a[o + 2] = a[o + 3] = a[o + 4] = a[o + 6] = a[o + 7] = a[o + 8] = a[o + 9] = a[o + 11] = 0;
}

/** A crown from above: lighter where the sun (west-southwest) strikes it, darker at the rim. */
function crownDisc(sides: number): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(1, sides);
  const p = g.getAttribute("position");
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const v = i === 0 ? 1.12 : 0.74 - 0.16 * (p.getX(i) * 0.94 + p.getY(i) * 0.34);
    c.fill(v, i * 3, i * 3 + 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  return g;
}

function floorMesh(forest: Forest, floor: number): THREE.Mesh {
  const pos: number[] = [];
  for (const { rings } of forest.patches) {
    const [outer, ...holes] = rings.map((r) => r.map(([x, y]) => new THREE.Vector2(x, y)));
    const all = rings.flat();
    for (const tri of THREE.ShapeUtils.triangulateShape(outer, holes)) for (const k of tri) pos.push(all[k][0], all[k][1], Z_FLOOR);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(floor, THREE.SRGBColorSpace) }));
}
