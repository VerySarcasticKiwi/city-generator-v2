import { describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS } from "../src/params";
import { ROAD_RANK } from "../src/render/inspect";
import { buildRoadOverlay, lineGeometry, overlayClassesIn, ROAD_OVERLAY_CLASSES } from "../src/render/roadOverlay";
import { ROAD_SPECS } from "../src/gen/roads/classes";

const city = generateCity(DEFAULT_PARAMS);

/** OKLab lightness of a #rrggbb colour. */
function oklabL(hex: string): number {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
}

describe("road hierarchy overlay", () => {
  it("lists every road class once, in the same rank order as the inspect panel", () => {
    expect(ROAD_OVERLAY_CLASSES.map((c) => c.cls)).toEqual(ROAD_RANK);
    expect(Object.keys(ROAD_SPECS).sort()).toEqual([...ROAD_RANK].sort());
  });

  it("gets lighter with every step down the hierarchy, so darker always means more important", () => {
    const L = ROAD_OVERLAY_CLASSES.map((c) => oklabL(c.color));
    for (let i = 1; i < L.length; i++) expect(L[i]).toBeGreaterThan(L[i - 1] + 0.05);
  });

  it("shows only the classes the city has", () => {
    const have = new Set(city.roads.edges.map((e) => e.cls));
    const shown = overlayClassesIn(city.roads).map((c) => c.cls);
    expect(shown).toEqual(ROAD_RANK.filter((c) => have.has(c)));
    expect(shown).toContain("highway");
    expect(shown).toContain("local");
    expect(shown).not.toContain("lane"); // the default town is North American
  });

  it("draws a quad per edge and a round join at each node, carrying real half-widths", () => {
    const edges = city.roads.edges.filter((e) => e.cls === "arterial");
    const nodes = new Set(edges.flatMap((e) => [e.a, e.b]));
    const g = lineGeometry(city.roads, "arterial", 9, 2.5, 0.7);
    expect(g.getAttribute("position").count).toBe(edges.length * 4 + nodes.size * 13);
    expect(g.getIndex()!.count).toBe(edges.length * 6 + nodes.size * 36);
    expect(g.getAttribute("aHalfM").getX(0)).toBe(9);
    expect(g.getAttribute("aHalfPx").getX(0)).toBe(2.5);
  });

  it("stacks higher classes above lower ones, all above the road surfaces", () => {
    const t = city.terrain;
    const ov = buildRoadOverlay(city.roads, t.cols * t.cellM, t.rows * t.cellM);
    const fills = ov.group.children.slice(1 + overlayClassesIn(city.roads).length);
    const zOf = (m: any) => m.position.z + (m.geometry.getAttribute("position").getZ(0) as number);
    const z = fills.map(zOf);
    for (let i = 1; i < z.length; i++) expect(z[i]).toBeGreaterThan(z[i - 1] + 0.02);
    expect(Math.min(...ov.group.children.map(zOf))).toBeGreaterThan(0.71);
    ov.dispose();
  });
});
