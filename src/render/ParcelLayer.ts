/** Draws lots as land-use fills, in muted map colours, with thin property lines that appear
 * once the view is close enough to tell lots apart. */

import * as THREE from "three";
import type { Parcel } from "../gen/parcels";
import { ZONE } from "../gen/zoning";

export const PARCEL_FILL: Record<number, number> = {
  [ZONE.cbd]: 0xdcd2ca,
  [ZONE.mixed]: 0xe3d9cd,
  [ZONE.resHigh]: 0xe6ddd0,
  [ZONE.resLow]: 0xece5d8,
  [ZONE.suburban]: 0xefeadf,
  // Paved: retail lots are mostly parking, industrial lots are yards.
  [ZONE.commercial]: 0xb9b9b7,
  [ZONE.industrial]: 0xcac7c1,
  [ZONE.park]: 0xb7da93,
  [ZONE.rural]: 0xe6e8cc,
};
const LINE = 0xb9ae9c;
/** Downtown lots with no building are surface parking, as in most small US downtowns. */
const PARKING = 0xa3a6aa;
/** Old-town back yards and kitchen gardens. */
const GARDEN = 0xd3d9b4;
/** Property lines show below this many metres per screen pixel. */
export const LOT_LINES_MAX_MPP = 2.5;

/** `ground` (browser only) is a subtle texture tile of `groundTileM` metres laid over the fills. */
/** `old` marks lots inside an old town, whose open ground is yards and gardens, not parking. */
/** `covered` lots get no fill: their own ground layer covers them (school grounds). */
export function buildParcelLayer(
  parcels: Parcel[], ground?: THREE.Texture, groundTileM = 20, built?: Set<number>, old?: (p: Parcel) => boolean, covered?: Set<number>,
  /** A fill of its own for a lot (European gardens and courtyards), over the usual one. */
  tint?: (p: Parcel) => number | undefined,
): { group: THREE.Group; lines: THREE.LineSegments } {
  const pos: number[] = [], col: number[] = [], line: number[] = [];
  const c = new THREE.Color();
  parcels.forEach((p, i) => {
    const garden = !!old && (p.zone === ZONE.cbd || p.zone === ZONE.mixed) && old(p);
    const parking = !garden && built && !built.has(i) && (p.zone === ZONE.cbd || p.zone === ZONE.mixed);
    c.setHex(tint?.(p) ?? (garden ? GARDEN : parking ? PARKING : PARCEL_FILL[p.zone] ?? 0xeeeeee), THREE.SRGBColorSpace);
    const contour = p.outer.map(([x, y]) => new THREE.Vector2(x, y));
    const holes = p.holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
    const all = [...contour, ...holes.flat()];
    if (!covered?.has(i)) for (const tri of THREE.ShapeUtils.triangulateShape(contour, holes)) {
      for (const k of tri) {
        pos.push(all[k].x, all[k].y, 0.05);
        col.push(c.r, c.g, c.b);
      }
    }
    for (const ring of [p.outer, ...p.holes]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        line.push(a[0], a[1], 0.06, b[0], b[1], 0.06);
      }
    }
  });
  const fillGeo = new THREE.BufferGeometry();
  fillGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  fillGeo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  if (ground) {
    const uv = new Float32Array((pos.length / 3) * 2);
    for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) {
      uv[j] = pos[i] / groundTileM;
      uv[j + 1] = pos[i + 1] / groundTileM;
    }
    fillGeo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  }
  const fill = new THREE.Mesh(fillGeo, new THREE.MeshBasicMaterial({ vertexColors: true, map: ground ?? null, transparent: true, opacity: 0.8, depthWrite: false }));
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(line, 3));
  const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: LINE }));
  const group = new THREE.Group();
  group.add(fill, lines);
  return { group, lines };
}
