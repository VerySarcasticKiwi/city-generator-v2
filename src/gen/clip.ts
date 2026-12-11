/**
 * Polygon boolean operations (union, intersection, difference) on concave shapes with holes.
 *
 * They run on Clipper2 (clipper2-ts) in integer millimetres. Integer arithmetic is exact, so the
 * result is the same in every JavaScript engine and the clipper never stalls on nearly touching
 * edges; the float-based polygon-clipping library used before could loop forever on such input
 * and freeze generation for an unlucky seed. Millimetres are far finer than anything drawn.
 *
 * Shapes use the GeoJSON-like layout the generator already used: a Polygon is [outer, ...holes]
 * with closed rings (last point = first), a MultiPolygon is a list of Polygons. Results have
 * counter-clockwise outer rings and clockwise holes. Input orientation does not matter.
 */

import {
  ClipType, FillRule, PolyTree64, booleanOpWithPolyTree, union as clipperUnion,
  type Path64, type Paths64, type PolyPath64,
} from "clipper2-ts";

export type Pair = [number, number];
export type Ring = Pair[];
export type Polygon = Ring[];
export type MultiPolygon = Polygon[];
export type Geom = Polygon | MultiPolygon;

/** Integer units per metre. */
const SCALE = 1000;

function isMulti(g: Geom): g is MultiPolygon {
  return g.length > 0 && Array.isArray(g[0][0][0]);
}

function signedArea(p: Path64): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j].x + p[i].x) * (p[i].y - p[j].y);
  return a / 2;
}

function toPath(r: Ring, positive: boolean): Path64 | null {
  const out: Path64 = [];
  for (const [x, y] of r) {
    const q = { x: Math.round(x * SCALE), y: Math.round(y * SCALE) };
    const last = out[out.length - 1];
    if (!last || last.x !== q.x || last.y !== q.y) out.push(q);
  }
  while (out.length > 1 && out[0].x === out[out.length - 1].x && out[0].y === out[out.length - 1].y) out.pop();
  if (out.length < 3) return null;
  const a = signedArea(out);
  if (a === 0) return null;
  if (a > 0 !== positive) out.reverse();
  return out;
}

/** Paths with outers positive and holes negative, so the non-zero rule reads them as the
 * polygon-with-holes they are, however each was wound. */
function toPaths(g: Geom): Paths64 {
  const polys = isMulti(g) ? g : [g as Polygon];
  const out: Paths64 = [];
  for (const poly of polys) {
    if (!poly.length) continue;
    const outer = toPath(poly[0], true);
    if (!outer) continue;
    out.push(outer);
    for (const h of poly.slice(1)) {
      const p = toPath(h, false);
      if (p) out.push(p);
    }
  }
  return out;
}

function ring(p: Path64, positive: boolean): Ring {
  const pts = (signedArea(p) > 0) === positive ? p : [...p].reverse();
  const r: Ring = pts.map((q) => [q.x / SCALE, q.y / SCALE]);
  r.push([r[0][0], r[0][1]]);
  return r;
}

function fromTree(tree: PolyTree64): MultiPolygon {
  const out: MultiPolygon = [];
  // Children of the root and of every hole are outer boundaries; their children are holes.
  const visitOuter = (node: PolyPath64) => {
    if (!node.polygon) return;
    const poly: Polygon = [ring(node.polygon, true)];
    for (let i = 0; i < node.count; i++) {
      const hole = node.child(i);
      if (hole.polygon) poly.push(ring(hole.polygon, false));
      for (let j = 0; j < hole.count; j++) visitOuter(hole.child(j));
    }
    out.push(poly);
  };
  for (let i = 0; i < tree.count; i++) visitOuter(tree.child(i));
  return out;
}

function op(type: ClipType, subject: Paths64, clip: Paths64): MultiPolygon {
  const tree = new PolyTree64();
  booleanOpWithPolyTree(type, subject, clip, tree, FillRule.NonZero);
  return fromTree(tree);
}

/** Merged area of all the shapes. */
export function union(...geoms: Geom[]): MultiPolygon {
  return op(ClipType.Union, geoms.flatMap(toPaths), []);
}

/** Area common to the first shape and every other one. */
export function intersection(first: Geom, ...rest: Geom[]): MultiPolygon {
  let cur = toPaths(first);
  for (const g of rest) {
    if (!cur.length) return [];
    // Normalise the clip on its own first, so overlapping pieces of it do not add up.
    const res = op(ClipType.Intersection, cur, clipperUnion(toPaths(g), FillRule.NonZero));
    cur = toPaths(res);
  }
  return fromPaths(cur);
}

/** The first shape with every other one taken away. */
export function difference(first: Geom, ...rest: Geom[]): MultiPolygon {
  return op(ClipType.Difference, toPaths(first), rest.flatMap(toPaths));
}

function fromPaths(paths: Paths64): MultiPolygon {
  return op(ClipType.Union, paths, []);
}
