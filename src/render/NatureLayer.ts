/** Parks and trees: winding gravel footpaths, paved hubs, flower beds, playgrounds, meadows and
 * ponds; trees drawn as canopy discs from above (2D) or as trunks with round or conical crowns at
 * true height (2.5D), coloured by species. Trees are instanced: one draw call per shape however
 * many there are. */

import * as THREE from "three";
import type { BedColor, ParkFeatures, PlayKind, Tree, TreeSpecies } from "../gen/special/parks";
import { PATH_WIDTH_M } from "../gen/special/parks";
import type { P2 } from "../gen/geom";
import type { Landmark } from "../gen/special/landmarks";
import type { Campus } from "../gen/special/campus";
import { TRACK_R_M, TRACK_STRAIGHT_M, oval } from "../gen/special/campus";
import type { GolfCourse } from "../gen/special/golf";

const PATH = 0xece2cc, PATH_EDGE = 0xc2b393, POND = 0x7fb2d9, SHORE = 0x5f8fb5;
const MEADOW = 0xa5c578, CHIPS = 0xc9a06a, CHIPS_EDGE = 0x9c7748, BED_EDGE = 0x6e4f36;
const BED: Record<BedColor, number> = { red: 0xd8343f, yellow: 0xf2c230, purple: 0x8a4fc0, pink: 0xf08bb8, white: 0xf7f4ea, orange: 0xf08a2c };
const PLAY: Record<PlayKind, number> = { swings: 0xd23b2f, slide: 0xf2b632, climber: 0x2f7fc1, sandpit: 0xead7a2 };
const CANOPY = [0x4f7a3a, 0x5d8a44, 0x46703a, 0x6a9450];
const CONIFER = [0x2f5a3a, 0x37633f];
/** Summer canopy colours by species; the ornamentals are in flower or have coloured leaves. */
export const SPECIES_COLOR: Record<TreeSpecies, number> = {
  maple: 0x5a8a3c, oak: 0x4b7334, linden: 0x6d9a46, birch: 0x95bd5c, pine: 0x34603c, spruce: 0x2c5338, "blue-spruce": 0x5d8b8a,
  cherry: 0xeba9c3, redbud: 0xc9649f, "copper-beech": 0x7b3f4c, "honey-locust": 0xaebb52,
  olive: 0x8f9f74, orange: 0x4f8038, almond: 0x8fa35c, "holm-oak": 0x51663a, "stone-pine": 0x55793f, cypress: 0x34523a, palm: 0x6f9447, plane: 0x7c9b4e, oleander: 0xd98aa6, shrub: 0x7d8650,
};
/** Crowns that are not about as high as they are wide: the share of the radius they rise and fall from
 * their middle. A stone pine is an umbrella, a palm a tuft. */
const CROWN_RISE: Partial<Record<TreeSpecies, number>> = { "stone-pine": 0.36, palm: 0.34 };
export const crownRise = (s: TreeSpecies | undefined, usual: number): number => (s && CROWN_RISE[s]) ?? usual;
const TRUNK = 0x6b5440;
const INFIELD = 0xb3c897;
/** Park ground layers, m above the lot fill (0.05); 2.5 cm apart so 2.5D does not flicker. */
const PZ = { meadow: 0.075, pathEdge: 0.1, path: 0.125, bed: 0.15, chips: 0.15, chipsEdge: 0.14, sand: 0.175 };

export function buildParkLayer(parks: ParkFeatures): THREE.Group {
  const group = new THREE.Group();
  const meadow: number[] = [];
  for (const ring of parks.meadows ?? []) fill(ring, PZ.meadow, meadow);
  const path: number[] = [], edge: number[] = [];
  for (const line of parks.paths) {
    ribbon(line, PATH_WIDTH_M / 2 + 0.35, PZ.pathEdge, edge);
    ribbon(line, PATH_WIDTH_M / 2, PZ.path, path);
  }
  for (const ring of parks.plazas ?? []) {
    ribbon([...ring, ring[0]], 0.35, PZ.pathEdge, edge);
    fill(ring, PZ.path, path);
  }
  group.add(mesh(meadow, MEADOW), mesh(edge, PATH_EDGE), mesh(path, PATH));
  // Flower beds: a soil edge round a block of colour.
  const beds = new Map<BedColor, number[]>(), bedEdge: number[] = [];
  for (const b of parks.beds ?? []) {
    ribbon([...b.ring, b.ring[0]], 0.25, PZ.bed - 0.01, bedEdge);
    let l = beds.get(b.color);
    if (!l) beds.set(b.color, (l = []));
    fill(b.ring, PZ.bed, l);
  }
  group.add(mesh(bedEdge, BED_EDGE));
  for (const [color, pos] of beds) group.add(mesh(pos, BED[color]));
  // Playgrounds: wood-chip surfacing with an edge, and the equipment as small coloured blocks.
  const chips: number[] = [], chipsEdge: number[] = [];
  for (const pg of parks.playgrounds ?? []) {
    ribbon([...pg.ring, pg.ring[0]], 0.5, PZ.chipsEdge, chipsEdge);
    fill(pg.ring, PZ.chips, chips);
  }
  group.add(mesh(chipsEdge, CHIPS_EDGE), mesh(chips, CHIPS));
  const pond: number[] = [], shore: number[] = [];
  for (const ring of parks.ponds) {
    fill(ring, 0.1, pond);
    ribbon([...ring, ring[0]], 0.6, 0.095, shore);
  }
  group.add(mesh(pond, POND), mesh(shore, SHORE));
  return group;
}

/** Ground height at a point; the flat map lies at 0. */
export type Ground = (x: number, y: number) => number;
const LEVEL: Ground = () => 0;

/** The equipment of every playground. */
export function buildPlaygroundKit(parks: ParkFeatures, ground = LEVEL): THREE.Group {
  const kit = new THREE.Group();
  for (const pg of parks.playgrounds ?? []) for (const it of pg.items) {
    const o = playItem(it.kind, it.ring, it.h);
    o.position.z = ground(o.position.x, o.position.y);
    kit.add(o);
  }
  return kit;
}

/** Playground equipment, at true size, in its bright paint. */
function playItem(kind: PlayKind, ring: P2[], h: number): THREE.Object3D {
  const [a, b, c] = ring;
  const cx = (ring[0][0] + ring[2][0]) / 2, cy = (ring[0][1] + ring[2][1]) / 2;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), W = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const rot = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(PLAY[kind], THREE.SRGBColorSpace) });
  const grey = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHex(0x6d7177, THREE.SRGBColorSpace) });
  const g = new THREE.Group();
  const box = (x: number, y: number, z0: number, sx: number, sy: number, sz: number, m = mat) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m);
    o.position.set(x, y, z0 + sz / 2);
    o.castShadow = true;
    g.add(o);
    return o;
  };
  const base = PZ.sand;
  if (kind === "swings") {
    box(0, 0, base + h - 0.15, L, 0.15, 0.15);
    for (const x of [-L / 2 + 0.1, L / 2 - 0.1]) box(x, 0, base, 0.15, W, h - 0.15);
    for (const x of [-L / 4, L / 4]) box(x, 0, base + 0.45, 0.55, 0.3, 0.06, grey);
  } else if (kind === "slide") {
    box(0, -W / 2 + 0.6, base, 1.2, 1.2, h * 0.75);
    const ramp = box(0, W / 4, base + h * 0.35, 0.6, W * 0.75, 0.08);
    ramp.rotation.x = -Math.atan2(h * 0.7, W * 0.75);
  } else if (kind === "climber") {
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) box((x * L) / 2.2, (y * W) / 2.2, base, 0.15, 0.15, h, grey);
    box(0, 0, base + h * 0.55, L * 0.95, W * 0.95, 0.15);
    box(0, 0, base + h - 0.1, L * 0.95, 0.12, 0.12);
  } else {
    box(0, 0, base - 0.02, L, W, h);
  }
  g.position.set(cx, cy, 0);
  g.rotation.z = rot;
  return g;
}
/** Interchange infields: mown grass between the ramps and the highway. */
export function buildInfieldLayer(rings: P2[][]): THREE.Mesh {
  const pos: number[] = [];
  for (const ring of rings) {
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) for (const k of t) pos.push(ring[k][0], ring[k][1], 0.055);
  }
  return mesh(pos, INFIELD);
}

/** Canopy discs for the top-down map, in culled tiles. */
export function buildTreeLayer2d(trees: Tree[]): THREE.Group {
  const group = new THREE.Group();
  const geo = new THREE.CircleGeometry(1, 12);
  const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.92 });
  // A soft shadow to the east-north-east of each crown (the sun is in the west-south-west), so
  // trees stand off the ground.
  const shade = new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(0x1d3318, THREE.SRGBColorSpace), transparent: true, opacity: 0.22, depthWrite: false });
  const mat = new THREE.Matrix4(), c = new THREE.Color();
  for (const ids of tileIds(trees).values()) {
    const s = new THREE.InstancedMesh(geo, shade, ids.length);
    const m = new THREE.InstancedMesh(geo, material, ids.length);
    ids.forEach((id, i) => {
      const t = trees[id];
      mat.makeScale(t.r * 1.05, t.r * 1.05, 1).setPosition(t.x + t.r * 0.3, t.y + t.r * 0.12, 0.64);
      s.setMatrixAt(i, mat);
      mat.makeScale(t.r, t.r, 1).setPosition(t.x, t.y, 0.65);
      m.setMatrixAt(i, mat);
      m.setColorAt(i, c.setHex(pickColor(t, id), THREE.SRGBColorSpace));
    });
    s.computeBoundingSphere();
    m.computeBoundingSphere();
    group.add(s, m);
  }
  return group;
}

function tileIds(trees: Tree[]): Map<string, number[]> {
  const tiles = new Map<string, number[]>();
  trees.forEach((t, i) => {
    const key = `${Math.floor(t.x / TREE_TILE_M)},${Math.floor(t.y / TREE_TILE_M)}`;
    let l = tiles.get(key);
    if (!l) tiles.set(key, (l = []));
    l.push(i);
  });
  return tiles;
}

/** Level of detail for 2.5D trees by zoom (metres per pixel). Near: trunks and 80-face crowns;
 * mid: 20-face crowns on thin trunks; far: 8-face crowns only, no shadows (a tree is then a few
 * pixels wide, so the extra faces and its shadow cannot be seen). */
export type TreeLod = "near" | "mid" | "far";
export const TREE_LOD_NEAR_MAX_MPP = 0.6;
export const TREE_LOD_MID_MAX_MPP = 2.5;
export function treeLodFor(mpp: number): TreeLod {
  return mpp <= TREE_LOD_NEAR_MAX_MPP ? "near" : mpp <= TREE_LOD_MID_MAX_MPP ? "mid" : "far";
}
/** Trees are grouped in square tiles this size so off-screen tiles are culled when zoomed in. */
export const TREE_TILE_M = 750;

interface LodShapes {
  trunk: THREE.BufferGeometry | null;
  round: THREE.BufferGeometry;
  cone: THREE.BufferGeometry;
  shadows: boolean;
}

export function treeShapes(level: TreeLod): LodShapes {
  const up = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2).translate(0, 0, 0.5);
  if (level === "near") {
    return { trunk: up(new THREE.CylinderGeometry(0.15, 0.22, 1, 6)), round: new THREE.IcosahedronGeometry(1, 1), cone: up(new THREE.ConeGeometry(1, 1, 8)), shadows: true };
  }
  if (level === "mid") {
    return { trunk: up(new THREE.CylinderGeometry(0.18, 0.18, 1, 3, 1, true)), round: new THREE.IcosahedronGeometry(1, 0), cone: up(new THREE.ConeGeometry(1, 1, 5, 1, true)), shadows: true };
  }
  return { trunk: null, round: new THREE.OctahedronGeometry(1, 0), cone: up(new THREE.ConeGeometry(1, 1, 4, 1, true)), shadows: false };
}

/** Triangles one tree costs at a level (for budgets and tests). */
export function treeTriangles(kind: Tree["kind"], level: TreeLod): number {
  const s = treeShapes(level);
  const tris = (g: THREE.BufferGeometry | null) => (g ? (g.index ? g.index.count : g.getAttribute("position").count) / 3 : 0);
  return tris(s.trunk) + tris(kind === "conifer" ? s.cone : s.round);
}

/** Trunks and crowns for the 2.5D view at one level of detail, in culled tiles. */
export function buildTreeLayer3d(trees: Tree[], level: TreeLod = "near", ground = LEVEL): THREE.Group {
  const group = new THREE.Group();
  const s = treeShapes(level);
  const lambert = () => new THREE.MeshLambertMaterial();
  // Colour index by position among trees of the same kind, as before tiling.
  const colorOf = new Uint32Array(trees.length);
  let nr = 0, nc = 0;
  trees.forEach((t, i) => { colorOf[i] = pickColor(t, t.kind === "conifer" ? nc++ : nr++); });
  const mat = new THREE.Matrix4(), c = new THREE.Color();
  for (const ids of tileIds(trees).values()) {
    const tile = new THREE.Group();
    if (s.trunk) {
      const trunk = new THREE.InstancedMesh(s.trunk, lambert(), ids.length);
      ids.forEach((id, i) => {
        const t = trees[id];
        const trunkH = t.kind === "conifer" ? t.h * 0.2 : t.h - 2 * crownRise(t.species, 0.8) * t.r;
        mat.makeScale(1, 1, Math.max(1.5, trunkH)).setPosition(t.x, t.y, ground(t.x, t.y));
        trunk.setMatrixAt(i, mat);
        trunk.setColorAt(i, c.setHex(TRUNK, THREE.SRGBColorSpace));
      });
      tile.add(trunk);
    }
    const round = ids.filter((id) => trees[id].kind === "deciduous"), cone = ids.filter((id) => trees[id].kind === "conifer");
    if (round.length) {
      const crownR = new THREE.InstancedMesh(s.round, lambert(), round.length);
      round.forEach((id, i) => {
        const t = trees[id];
        const rise = t.r * crownRise(t.species, 0.85);
        mat.makeScale(t.r, t.r, rise).setPosition(t.x, t.y, ground(t.x, t.y) + t.h - rise);
        crownR.setMatrixAt(i, mat);
        crownR.setColorAt(i, c.setHex(colorOf[id], THREE.SRGBColorSpace));
      });
      tile.add(crownR);
    }
    if (cone.length) {
      const crownC = new THREE.InstancedMesh(s.cone, lambert(), cone.length);
      cone.forEach((id, i) => {
        const t = trees[id];
        mat.makeScale(t.r, t.r, t.h * 0.85).setPosition(t.x, t.y, ground(t.x, t.y) + t.h * 0.15);
        crownC.setMatrixAt(i, mat);
        crownC.setColorAt(i, c.setHex(colorOf[id], THREE.SRGBColorSpace));
      });
      tile.add(crownC);
    }
    for (const m of tile.children as THREE.InstancedMesh[]) {
      m.castShadow = s.shadows;
      m.computeBoundingSphere();
    }
    group.add(tile);
  }
  return group;
}

function pickColor(t: Tree, i: number): number {
  const h = Math.imul(i, 2654435761) >>> 0;
  if (t.species) {
    // Each tree a shade lighter or darker than its species, so groves are not flat.
    const base = SPECIES_COLOR[t.species], k = 0.92 + ((h >>> 8) % 17) / 100;
    const ch = (s: number) => Math.min(255, Math.round(((base >> s) & 255) * k));
    return (ch(16) << 16) | (ch(8) << 8) | ch(0);
  }
  const list = t.kind === "conifer" ? CONIFER : CANOPY;
  return list[h % list.length];
}

function mesh(pos: number[], color: number): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace) }));
  m.receiveShadow = true;
  return m;
}

/** Triangles filling a simple ring at height z. */
function fill(ring: P2[], z: number, out: number[]): void {
  const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
  for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) for (const k of t) out.push(ring[k][0], ring[k][1], z);
}

/** Triangles of a strip of half-width hw along a polyline, at height z. */
function ribbon(line: P2[], hw: number, z: number, out: number[]): void {
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const nx = (-(b[1] - a[1]) / L) * hw, ny = ((b[0] - a[0]) / L) * hw;
    out.push(a[0] + nx, a[1] + ny, z, a[0] - nx, a[1] - ny, z, b[0] - nx, b[1] - ny, z);
    out.push(a[0] + nx, a[1] + ny, z, b[0] - nx, b[1] - ny, z, b[0] + nx, b[1] + ny, z);
    // Round joint so bends close up.
    for (let k = 0; k < 8; k++) {
      const t0 = (k / 8) * Math.PI * 2, t1 = ((k + 1) / 8) * Math.PI * 2;
      out.push(b[0], b[1], z, b[0] + Math.cos(t0) * hw, b[1] + Math.sin(t0) * hw, z, b[0] + Math.cos(t1) * hw, b[1] + Math.sin(t1) * hw, z);
    }
  }
}

const FIELD_GRASS = 0x5f9e4b, FIELD_LINE = 0xf4f4ef, PLAZA = 0xd8d2c6;
/** US football field with end zones, metres, and its yard lines every 10 yards. */
const FIELD_L = 109.73, FIELD_W = 48.77, YARD10 = 9.144;

const SCHOOL_LAWN = 0x9cc283, BLACKTOP = 0x5e6266, COURT = 0x4a7f6c, DIRT = 0xc49a6c, OUTFIELD = 0x6aa84f, ASPHALT = 0x8f9296;
/** Landmark ground layer heights, m. Lots are drawn at 0.05 with property lines at 0.06 and parking
 * stripes at 0.07; school layers that overlap stay 2.5 cm apart (1 cm still flickers in 2.5D on
 * large fields with the 40 km deep depth buffer). */
const LZ = { plaza: 0.062, grass: 0.063, lines: 0.066 };
const SZ = { lawn: 0.055, surface: 0.08, grass: 0.105, lines: 0.13, dirt: 0.13, infield: 0.155, chalk: 0.18 };

/** Extent of a ring along `u` and across it, about its centroid. */
function extents(ring: P2[], u: P2): { c: P2; hl: number; hw: number } {
  let cx = 0, cy = 0;
  for (const p of ring) { cx += p[0]; cy += p[1]; }
  cx /= ring.length; cy /= ring.length;
  let hl = 0, hw = 0;
  for (const p of ring) {
    hl = Math.max(hl, Math.abs((p[0] - cx) * u[0] + (p[1] - cy) * u[1]));
    hw = Math.max(hw, Math.abs(-(p[0] - cx) * u[1] + (p[1] - cy) * u[0]));
  }
  return { c: [cx, cy], hl, hw };
}

/** Landmark ground: paved plazas, playing fields with their markings, and school grounds (lawn,
 * blacktop, the running track, soccer pitches, ball diamonds, tennis courts, car parks). */
export function buildLandmarkGround(landmarks: Landmark[], south = false): THREE.Group {
  const plaza: number[] = [], grass: number[] = [], lines: number[] = [], yard: number[] = [], coal: number[] = [];
  const drive: number[] = [];
  // Under a southern sun: paved school yards, gravel between the graves, dry grass round old stones.
  const paved: number[] = [], gravel: number[] = [], dry: number[] = [];
  const lawn: number[] = [], top: number[] = [], court: number[] = [], track: number[] = [], dirt: number[] = [], outfield: number[] = [], infield: number[] = [], chalk: number[] = [], lot: number[] = [];
  const fillRing = (ring: P2[], z: number, out: number[]) => {
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) for (const k of t) out.push(ring[k][0], ring[k][1], z);
  };
  for (const l of landmarks) {
    // Sites laid out under a lawn (schools, the hospital) draw their own ground, layered higher.
    const school = l.ground.some((g) => g.kind === "lawn");
    const Zg = school ? SZ.grass : LZ.grass, Zl = school ? SZ.lines : LZ.lines;
    // Their car parks are asphalt at lawn level, cut out of the lawn.
    if (school) for (const r of l.parking) fillRing(r, SZ.lawn, lot);
    // Drives (a cemetery's).
    for (const p of l.paths ?? []) ribbon(p.path, p.widthM / 2, SZ.surface, drive);
    for (const g of l.ground) {
      if (g.kind === "plaza") { fillRing(g.ring, LZ.plaza, plaza); continue; }
      if (g.kind === "yard") { fillRing(g.ring, LZ.plaza, yard); continue; }
      if (g.kind === "coal") { fillRing(g.ring, LZ.plaza, coal); continue; }
      if (g.kind === "lawn") {
        const contour = g.ring.map(([x, y]) => new THREE.Vector2(x, y));
        const holes = l.parking.map((r) => r.map(([x, y]) => new THREE.Vector2(x, y)));
        const all = [...g.ring, ...l.parking.flat()];
        const under = !south ? lawn : l.kind === "cemetery" ? gravel : l.kind === "castle" || l.kind === "ruins" || l.kind === "civic" ? dry : paved;
        for (const t of THREE.ShapeUtils.triangulateShape(contour, holes)) for (const k of t) under.push(all[k][0], all[k][1], SZ.lawn);
        continue;
      }
      if (g.kind === "blacktop") { fillRing(g.ring, SZ.surface, top); continue; }
      if (g.kind === "graves") continue; // headstones: see buildGraveStones
      if (g.kind === "apron") { fillRing(g.ring, school ? SZ.surface : LZ.plaza, plaza); continue; }
      const u = g.dir ?? [1, 0], n: P2 = [-u[1], u[0]];
      const { c, hl: el, hw: ew } = extents(g.ring, u);
      const at = (su: number, sn: number): P2 => [c[0] + u[0] * su + n[0] * sn, c[1] + u[1] * su + n[1] * sn];
      const seg = (a: P2, b: P2, w = 0.12, z = Zl, out = lines) => ribbon([a, b], w / 2, z, out);
      const box = (hl: number, hw: number, s0 = 0, w = 0.12, z = Zl, out = lines) => {
        const k: P2[] = [at(s0 - hl, -hw), at(s0 + hl, -hw), at(s0 + hl, hw), at(s0 - hl, hw)];
        for (let i = 0; i < 4; i++) seg(k[i], k[(i + 1) % 4], w, z, out);
      };
      if (g.kind === "helipad") {
        // Concrete pad with a white touchdown circle and the H.
        fillRing(g.ring, SZ.surface, plaza);
        const r = ew * 0.8;
        const ring: P2[] = Array.from({ length: 33 }, (_, k) => at(r * Math.cos((k / 32) * Math.PI * 2), r * Math.sin((k / 32) * Math.PI * 2)));
        ribbon(ring, 0.25, SZ.lines, lines);
        seg(at(-3, -4), at(-3, 4), 0.9);
        seg(at(3, -4), at(3, 4), 0.9);
        seg(at(-3, 0), at(3, 0), 0.9);
        continue;
      }
      if (g.kind === "track") {
        fillRing(g.ring, SZ.surface, track);
        // Lane lines: ovals 1.22 m apart between the infield and the outside edge.
        const hs = TRACK_STRAIGHT_M / 2;
        for (let k = 1; k < 8; k++) {
          const ring = oval(at, 0, 0, hs, TRACK_R_M + k * 1.22);
          ribbon([...ring, ring[0]], 0.05, SZ.lines, lines);
        }
        continue;
      }
      if (g.kind === "courts") {
        fillRing(g.ring, SZ.surface, court);
        // Courts side by side across the bank, each 23.77 × 10.97 m (doubles) with a net.
        const cells = Math.max(1, Math.round((2 * ew) / 18.3));
        for (let i = 0; i < cells; i++) {
          const sn = -ew + (i + 0.5) * ((2 * ew) / cells);
          const k: P2[] = [at(-11.885, sn - 5.485), at(11.885, sn - 5.485), at(11.885, sn + 5.485), at(-11.885, sn + 5.485)];
          for (let j = 0; j < 4; j++) seg(k[j], k[(j + 1) % 4], 0.08);
          seg(at(-11.885, sn - 4.115), at(11.885, sn - 4.115), 0.08);
          seg(at(-11.885, sn + 4.115), at(11.885, sn + 4.115), 0.08);
          seg(at(-6.4, sn), at(6.4, sn), 0.08);
          seg(at(-6.4, sn - 4.115), at(-6.4, sn + 4.115), 0.08);
          seg(at(6.4, sn - 4.115), at(6.4, sn + 4.115), 0.08);
          seg(at(0, sn - 6), at(0, sn + 6), 0.1);
        }
        continue;
      }
      if (g.kind === "diamond") {
        fillRing(g.ring, SZ.grass, outfield);
        const home = g.ring[0];
        let R = 0;
        for (const p of g.ring) R = Math.max(R, Math.hypot(p[0] - home[0], p[1] - home[1]));
        const base = R > 85 ? 27.43 : 18.29;
        const rot = (a: number): P2 => [u[0] * Math.cos(a) - u[1] * Math.sin(a), u[0] * Math.sin(a) + u[1] * Math.cos(a)];
        const from = (a: number, d: number): P2 => { const v = rot(a); return [home[0] + v[0] * d, home[1] + v[1] * d]; };
        // The skinned infield: a fan of dirt out past the bases, with grass inside the base paths.
        const fan: P2[] = [home];
        for (let k = 0; k <= 12; k++) fan.push(from(-Math.PI / 4 + (k / 12) * (Math.PI / 2), base * 1.55));
        fillRing(fan, SZ.dirt, dirt);
        const inset = base * 0.14;
        const sq: P2[] = [from(0, inset * 1.6), from(-Math.PI / 4, base - inset), from(0, base * Math.SQRT2 - inset * 1.6), from(Math.PI / 4, base - inset)];
        fillRing(sq, SZ.infield, infield);
        // Foul lines out to the fence, and the bases.
        seg(home, from(-Math.PI / 4, R), 0.1, SZ.chalk, chalk);
        seg(home, from(Math.PI / 4, R), 0.1, SZ.chalk, chalk);
        for (const p of [from(-Math.PI / 4, base), from(0, base * Math.SQRT2), from(Math.PI / 4, base), home]) {
          ribbon([[p[0] - 0.2, p[1]], [p[0] + 0.2, p[1]]], 0.2, SZ.chalk, chalk);
        }
        continue;
      }
      fillRing(g.ring, Zg, grass);
      if (g.kind === "pitch") {
        // Soccer: touchlines, halfway line, centre circle and penalty areas, scaled to the pitch.
        const hl = el, hw = ew;
        box(hl, hw);
        seg(at(0, -hw), at(0, hw));
        const r = Math.min(9.15, hw * 0.28);
        const circle: P2[] = Array.from({ length: 25 }, (_, k) => at(r * Math.cos((k / 24) * Math.PI * 2), r * Math.sin((k / 24) * Math.PI * 2)));
        ribbon(circle, 0.06, Zl, lines);
        const pd = Math.min(16.5, hl * 0.32), pw = Math.min(20.16, hw * 0.6);
        box(pd / 2, pw, -hl + pd / 2);
        box(pd / 2, pw, hl - pd / 2);
        continue;
      }
      // Football: sidelines, end lines, goal lines and yard lines every 10 yards.
      const hl = FIELD_L / 2, hw = FIELD_W / 2;
      box(hl, hw, 0, 0.25);
      for (let k = 0; k <= 10; k++) {
        const s0 = -hl + YARD10 + k * YARD10;
        seg(at(s0, -hw), at(s0, hw), 0.25);
      }
    }
  }
  const group = new THREE.Group();
  group.add(
    mesh(lawn, SCHOOL_LAWN), mesh(paved, 0xd9ccb2), mesh(gravel, 0xd6cab0), mesh(dry, 0xc3c18c), mesh(top, south ? 0xb58a6e : BLACKTOP), mesh(lot, ASPHALT), mesh(court, COURT), mesh(track, TRACK),
    mesh(plaza, PLAZA), mesh(grass, south ? 0x86a868 : FIELD_GRASS), mesh(outfield, OUTFIELD), mesh(lines, FIELD_LINE),
    mesh(dirt, DIRT), mesh(infield, OUTFIELD), mesh(chalk, FIELD_LINE), mesh(yard, 0xb9b6ad), mesh(coal, 0x3a3835), mesh(drive, south ? 0xb9ad95 : ASPHALT),
  );
  return group;
}

/** Layer heights, m: at least 1 cm apart, or the 2.5D depth buffer (40 km deep) mixes them up. */
const Z = { lawn: 0.03, quad: 0.045, track: 0.055, lanes: 0.068, field: 0.08, walk: 0.088, lines: 0.095 };
const CAMPUS_LAWN = 0xa3c58c, CAMPUS_QUAD = 0x8fbf74, CAMPUS_WALK = 0xe4dfd4, TRACK = 0xb0553d, LOT = 0x8f9296;

/** Campus grounds: lawn, the quad, walks, car parks, the running track and the playing fields
 * with their markings (football inside the track; soccer on the practice pitches). */
export function buildCampusGround(campus: Campus | null): THREE.Group {
  const group = new THREE.Group();
  if (!campus) return group;
  const lawn: number[] = [], quad: number[] = [], walk: number[] = [], track: number[] = [], grass: number[] = [], lot: number[] = [], lines: number[] = [];
  const fillRing = (ring: P2[], z: number, out: number[]) => {
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) for (const k of t) out.push(ring[k][0], ring[k][1], z);
  };
  const seg = (a: P2, b: P2) => ribbon([a, b], 0.06, Z.lines, lines);
  for (const g of campus.ground) {
    if (g.kind === "lawn") fillRing(g.ring, Z.lawn, lawn);
    else if (g.kind === "quad") fillRing(g.ring, Z.quad, quad);
    else if (g.kind === "parking") fillRing(g.ring, Z.quad, lot);
    else if (g.kind === "track") fillRing(g.ring, Z.track, track);
    else {
      fillRing(g.ring, Z.field, grass);
      const u = g.dir ?? [1, 0], n: P2 = [-u[1], u[0]];
      let cx = 0, cy = 0;
      for (const p of g.ring) { cx += p[0]; cy += p[1]; }
      cx /= g.ring.length; cy /= g.ring.length;
      const at = (su: number, sn: number): P2 => [cx + u[0] * su + n[0] * sn, cy + u[1] * su + n[1] * sn];
      const box = (hl: number, hw: number, s0 = 0) => {
        const c: P2[] = [at(s0 - hl, -hw), at(s0 + hl, -hw), at(s0 + hl, hw), at(s0 - hl, hw)];
        for (let k = 0; k < 4; k++) ribbon([c[k], c[(k + 1) % 4]], 0.06, Z.lines, lines);
      };
      if (g.kind === "field") {
        box(FIELD_L / 2, FIELD_W / 2);
        for (let k = 0; k <= 10; k++) {
          const s = -FIELD_L / 2 + YARD10 + k * YARD10;
          seg(at(s, -FIELD_W / 2), at(s, FIELD_W / 2));
        }
      } else {
        // Soccer: touchlines, halfway line, centre circle, penalty boxes.
        box(52.5, 34);
        seg(at(0, -34), at(0, 34));
        const circle: P2[] = Array.from({ length: 25 }, (_, k) => at(9.15 * Math.cos((k / 24) * Math.PI * 2), 9.15 * Math.sin((k / 24) * Math.PI * 2)));
        ribbon(circle, 0.06, Z.lines, lines);
        box(16.5 / 2, 20.16, -52.5 + 8.25);
        box(16.5 / 2, 20.16, 52.5 - 8.25);
      }
    }
  }
  for (const w of campus.walks) ribbon(w.path, w.widthM / 2, Z.walk, walk);
  // Lane lines on the track: 8 lanes of 1.22 m, drawn as rings shrinking towards the field.
  for (const g of campus.ground.filter((q) => q.kind === "track")) {
    const field = campus.ground.find((q) => q.kind === "field");
    if (!field) continue;
    for (let k = 1; k < 8; k++) {
      const f = k / 8;
      const ring = g.ring.map((p, i) => [p[0] + (field.ring[i][0] - p[0]) * f, p[1] + (field.ring[i][1] - p[1]) * f] as P2);
      ribbon([...ring, ring[0]], 0.05, Z.lanes, lines);
    }
  }
  group.add(mesh(lawn, CAMPUS_LAWN), mesh(quad, CAMPUS_QUAD), mesh(lot, LOT), mesh(track, TRACK), mesh(grass, FIELD_GRASS), mesh(walk, CAMPUS_WALK), mesh(lines, FIELD_LINE));
  return group;
}

/** Headstones of a cemetery's burial sections: rows 3.3 m apart across the section's direction,
 * stones 1.5 m apart along each row (one per plot). Some sections are nearly full and some
 * half empty, with gaps where plots are still unsold; a few stones are taller monuments. */
const ROW_M = 3.3, PLOT_M = 1.5;
const STONE = [0xb8b6b0, 0xa9a7a2, 0xc9c6bf, 0x8f8c88, 0xd6d2ca, 0xa39189];
export function buildGraveStones(landmarks: Landmark[], ground = LEVEL): THREE.Group {
  const group = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), z = new THREE.Vector3(0, 0, 1), c = new THREE.Color();
  const hash = (a: number, b: number, k: number) => {
    let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(k | 0, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  landmarks.forEach((l, li) => {
    const sections = l.ground.filter((g) => g.kind === "graves");
    if (!sections.length) return;
    const stones: { x: number; y: number; w: number; d: number; h: number; a: number; col: number }[] = [];
    sections.forEach((g, si) => {
      const u = g.dir ?? [1, 0], n: P2 = [-u[1], u[0]];
      const { c: o, hl, hw } = extents(g.ring, u);
      const fill = 0.45 + 0.5 * hash(li, si, 7);
      const angle = Math.atan2(u[1], u[0]);
      for (let j = Math.ceil(-hw / ROW_M); j * ROW_M <= hw; j++) {
        for (let i = Math.ceil(-hl / PLOT_M); i * PLOT_M <= hl; i++) {
          // Unsold stretches come in runs along the rows.
          if (hash(Math.floor(i / 6), j, si * 31 + li) > fill || hash(i, j, si * 17 + li) < 0.08) continue;
          const x = o[0] + u[0] * i * PLOT_M + n[0] * j * ROW_M, y = o[1] + u[1] * i * PLOT_M + n[1] * j * ROW_M;
          if (!inside([x, y], g.ring) || !inside([x + n[0] * 1.6, y + n[1] * 1.6], g.ring) || !inside([x - n[0] * 1.6, y - n[1] * 1.6], g.ring)) continue;
          const r = hash(i, j, si + li * 101);
          const tall = r < 0.06;
          stones.push({
            x, y, w: tall ? 0.6 : 0.75 + 0.2 * r, d: tall ? 0.6 : 0.2, h: tall ? 1.6 + r * 4 : 0.6 + 0.4 * hash(j, i, 3),
            a: angle + (hash(i, j, 99) - 0.5) * 0.08, col: STONE[Math.floor(hash(j, i, si) * STONE.length)],
          });
        }
      }
    });
    if (!stones.length) return;
    const m = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial(), stones.length);
    stones.forEach((st, k) => {
      q.setFromAxisAngle(z, st.a);
      mat.compose(p.set(st.x, st.y, ground(st.x, st.y) + 0.05), q, s.set(st.w, st.d, st.h));
      m.setMatrixAt(k, mat);
      m.setColorAt(k, c.setHex(st.col, THREE.SRGBColorSpace));
    });
    m.castShadow = true;
    m.computeBoundingSphere();
    group.add(m);
  });
  return group;
}

function inside(p: P2, ring: P2[]): boolean {
  let inn = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inn = !inn;
  }
  return inn;
}

/** Golf course ground, layered from the rough up (2.5 cm apart, as school grounds): driving
 * range, fairways, the car park, tees, collars and greens, then bunkers and ponds, cart paths on
 * top. */
const GZ = { rough: 0.03, range: 0.055, fairway: 0.08, parking: 0.08, tee: 0.105, fringe: 0.105, green: 0.13, bunker: 0.155, water: 0.155, path: 0.18 };
const GOLF: Record<string, number> = {
  rough: 0x86ad66, range: 0xa3cf7a, fairway: 0x9dcf6f, parking: 0x8f9296, tee: 0x93cc6a, fringe: 0x8ac463, green: 0x6cbd55,
  bunker: 0xe9ddb3, water: POND, path: 0xe4dfd4,
};
export function buildGolfGround(golf: GolfCourse | null): THREE.Group {
  const group = new THREE.Group();
  if (!golf) return group;
  const layers: Record<string, number[]> = {};
  const out = (k: string) => (layers[k] ??= []);
  for (const g of golf.ground) {
    const contour = g.ring.map(([x, y]) => new THREE.Vector2(x, y));
    const z = GZ[g.kind];
    for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) for (const k of t) out(g.kind).push(g.ring[k][0], g.ring[k][1], z);
    if (g.kind === "water") ribbon([...g.ring, g.ring[0]], 0.6, z + 0.004, out("shore"));
    if (g.kind === "bunker") ribbon([...g.ring, g.ring[0]], 0.35, z + 0.004, out("lip"));
  }
  for (const p of golf.paths) ribbon(p.path, p.widthM / 2, GZ.path, out(p.widthM > 4 ? "drive" : "path"));
  const colour: Record<string, number> = { ...GOLF, shore: SHORE, lip: 0xd2c391, drive: 0x8f9296 };
  for (const [k, pos] of Object.entries(layers)) group.add(mesh(pos, colour[k]));
  return group;
}

/** Flagsticks on the greens: a 2.2 m white pole with a small red flag. */
export function buildGolfPins(golf: GolfCourse | null, ground = LEVEL): THREE.Group {
  const group = new THREE.Group();
  if (!golf) return group;
  const pole: number[] = [], flag: number[] = [];
  for (const [x, y] of golf.pins) {
    const r = 0.06, g = ground(x, y);
    for (let k = 0; k < 4; k++) {
      const a0 = (k / 4) * Math.PI * 2, a1 = ((k + 1) / 4) * Math.PI * 2;
      const p0 = [x + Math.cos(a0) * r, y + Math.sin(a0) * r], p1 = [x + Math.cos(a1) * r, y + Math.sin(a1) * r];
      pole.push(p0[0], p0[1], g + 0.13, p1[0], p1[1], g + 0.13, p1[0], p1[1], g + 2.2, p0[0], p0[1], g + 0.13, p1[0], p1[1], g + 2.2, p0[0], p0[1], g + 2.2);
    }
    flag.push(x, y, g + 2.2, x + 0.9, y, g + 1.95, x, y, g + 1.7, x, y, g + 2.2, x, y, g + 1.7, x + 0.9, y, g + 1.95);
  }
  const mk = (pos: number[], color: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(color, THREE.SRGBColorSpace), side: THREE.DoubleSide }));
  };
  if (pole.length) group.add(mk(pole, 0xf4f4f0), mk(flag, 0xd8322a));
  return group;
}
