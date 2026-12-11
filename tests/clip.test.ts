import { describe, expect, it } from "vitest";
import { difference, intersection, union, type Polygon, type Ring } from "../src/gen/clip";
import { ringArea } from "../src/gen/geom";

const sq = (x: number, y: number, s: number, cw = false): Polygon => {
  const r: Ring = [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  if (cw) r.reverse();
  return [[...r, r[0]]];
};
const area = (mp: Polygon[]) => mp.reduce((s, p) => s + ringArea(p[0].slice(0, -1)) + p.slice(1).reduce((t, h) => t + ringArea(h.slice(0, -1)), 0), 0);

describe("polygon clipping", () => {
  it("unions overlapping shapes whatever their winding", () => {
    const u = union(sq(0, 0, 10), sq(5, 0, 10, true));
    expect(u).toHaveLength(1);
    expect(area(u)).toBeCloseTo(150, 6);
  });

  it("cuts holes and returns closed counter-clockwise outers with clockwise holes", () => {
    const d = difference(sq(0, 0, 10), sq(3, 3, 4, true));
    expect(d).toHaveLength(1);
    expect(d[0]).toHaveLength(2);
    const [outer, hole] = d[0];
    expect(outer[0]).toEqual(outer[outer.length - 1]);
    expect(ringArea(outer.slice(0, -1))).toBeCloseTo(100, 6);
    expect(ringArea(hole.slice(0, -1))).toBeCloseTo(-16, 6);
    expect(area(d)).toBeCloseTo(84, 6);
  });

  it("takes several shapes away at once and splits the remainder into pieces", () => {
    const d = difference(sq(0, 0, 30), [[[10, -1], [12, -1], [12, 31], [10, 31], [10, -1]]], [[[20, -1], [22, -1], [22, 31], [20, 31], [20, -1]]]);
    expect(d).toHaveLength(3);
    expect(area(d)).toBeCloseTo(900 - 2 * 60, 6);
  });

  it("intersects with every shape in turn", () => {
    const i = intersection(sq(0, 0, 10), sq(5, 5, 10), sq(0, 7, 10));
    expect(area(i)).toBeCloseTo(15, 6);
    expect(intersection(sq(0, 0, 1), sq(5, 5, 1))).toEqual([]);
  });

  it("keeps an island inside a hole as its own polygon", () => {
    const ring = difference(sq(0, 0, 30), sq(5, 5, 20));
    const withIsland = union(ring, sq(10, 10, 10));
    expect(withIsland).toHaveLength(2);
    expect(area(withIsland)).toBeCloseTo(900 - 400 + 100, 6);
  });

  it("works to the millimetre", () => {
    const d = difference(sq(0, 0, 10), sq(0.001, 0, 10));
    expect(area(d)).toBeCloseTo(0.01, 6);
  });
});
