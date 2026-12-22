import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { ordinal, streetChains } from "../src/gen/names";
import { layoutLabels, LABEL_MAX_MPP, type PlacedLabel } from "../src/render/labels";
import type { P2 } from "../src/gen/geom";

const CASES: Partial<CityParams>[] = [{ seed: 1 }, { seed: 4, water: "coast" }];
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }) }));
const tag = (p: Partial<CityParams>) => JSON.stringify(p);

describe("names", () => {
  it("writes ordinals the American way", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112].map(ordinal)).toEqual(
      ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "111th", "112th"],
    );
  });

  it("are the same for the same seed", () => {
    const again = generateCity({ ...DEFAULT_PARAMS, seed: 1 });
    expect(JSON.stringify(again.names)).toBe(JSON.stringify(cities[0].c.names));
  });

  it("joins every road edge into exactly one named street", () => {
    for (const { p, c } of cities) {
      const chains = streetChains(c.roads);
      const count = new Map<string, number>();
      for (const ch of chains) {
        for (let k = 1; k < ch.nodes.length; k++) {
          const [a, b] = [ch.nodes[k - 1], ch.nodes[k]].sort((x, y) => x - y);
          count.set(`${a}-${b}`, (count.get(`${a}-${b}`) ?? 0) + 1);
        }
      }
      for (const e of c.roads.edges) {
        const [a, b] = [e.a, e.b].sort((x, y) => x - y);
        expect(count.get(`${a}-${b}`), tag(p)).toBe(1);
      }
      expect(c.names.streets.length, tag(p)).toBe(chains.length);
      for (const s of c.names.streets) expect(s.name.length, tag(p)).toBeGreaterThan(2);
    }
  });

  it("names Main Street through downtown and numbers highways by direction", () => {
    for (const { p, c } of cities) {
      const main = c.names.streets.filter((s) => s.name === "Main St");
      expect(main.length, tag(p)).toBeGreaterThan(0);
      expect(main.every((s) => s.cls === "arterial"), tag(p)).toBe(true);
      for (const s of c.names.streets.filter((q) => q.cls === "highway")) {
        expect(s.name, tag(p)).toMatch(/^(I-\d{1,2}|US \d{1,3})$/);
        const n = Number(s.shield!.ref);
        const a = s.path[0], b = s.path[s.path.length - 1];
        // Interstate and US route numbering: even numbers run east-west, odd north-south.
        if (s.lengthM > 2000) expect(n % 2 === 0, tag(p)).toBe(Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]));
      }
    }
  });

  it("gives two streets the same name only when they lie on one grid line", () => {
    for (const { p, c } of cities) {
      const by = new Map<string, typeof c.names.streets>();
      for (const s of c.names.streets) if (s.cls !== "highway" && s.cls !== "ramp") by.set(s.name, [...(by.get(s.name) ?? []), s]);
      for (const [name, ss] of by) {
        if (ss.length < 2) continue;
        const dir = (s: (typeof ss)[number]) => {
          const a = s.path[0], b = s.path[s.path.length - 1];
          return Math.atan2(b[1] - a[1], b[0] - a[0]);
        };
        for (const s of ss) expect(Math.abs(Math.sin(dir(s) - dir(ss[0]))), `${tag(p)} ${name}`).toBeLessThan(Math.sin((20 * Math.PI) / 180));
      }
    }
  });

  it("names one downtown and unique neighbourhoods, parks and landmarks inside the city", () => {
    for (const { p, c } of cities) {
      const pl = c.names.places;
      expect(pl.filter((q) => q.kind === "downtown").map((q) => q.name), tag(p)).toEqual(["Downtown"]);
      expect(pl.filter((q) => q.kind === "district").length, tag(p)).toBeGreaterThanOrEqual(5);
      expect(new Set(pl.map((q) => q.name)).size, tag(p)).toBe(pl.length);
      for (const q of pl) {
        expect(q.x >= 0 && q.y >= 0 && q.x <= c.bounds.widthM && q.y <= c.bounds.heightM, `${tag(p)} ${q.name}`).toBe(true);
      }
      expect(c.names.city.length, tag(p)).toBeGreaterThan(3);
      expect(c.names.waterLines.length, tag(p)).toBe(c.terrain.rivers.length);
    }
    expect(cities[1].c.names.places.some((q) => q.kind === "water"), "the coast city names its bay").toBe(true);
  });
});

describe("labels", () => {
  const { c } = cities[0];
  const layout = (mpp: number, w = 1200, h = 900) => {
    const cx = c.density.centres[0].x, cy = c.density.centres[0].y;
    const project = (x: number, y: number): P2 => [(x - cx) / mpp + w / 2, h / 2 - (y - cy) / mpp];
    return layoutLabels(c.names, {
      w, h, mpp, scale: 1, project,
      measure: (t, font) => t.length * 0.6 * Number(/(\d+)px/.exec(font)![1]),
      view: [cx - (w / 2) * mpp, cy - (h / 2) * mpp, cx + (w / 2) * mpp, cy + (h / 2) * mpp],
    });
  };
  const texts = (ls: PlacedLabel[]) => ls.flatMap((l) => (l.type === "glyphs" ? [l.text] : []));

  it("shows local street names only when zoomed in", () => {
    const local = new Set(c.names.streets.filter((s) => s.cls === "local").map((s) => s.name));
    expect(texts(layout(0.8)).some((t) => local.has(t))).toBe(true);
    expect(texts(layout(LABEL_MAX_MPP.local * 1.5)).some((t) => local.has(t) && !c.names.streets.some((s) => s.name === t && s.cls !== "local"))).toBe(false);
    expect(texts(layout(8))).toContain(c.names.city);
    expect(texts(layout(8))).not.toContain("Downtown");
    expect(texts(layout(3))).toContain("Downtown");
  });

  it("never overlaps two labels, keeps them on screen and reads left to right", () => {
    for (const mpp of [0.6, 1, 2.5, 6]) {
      const ls = layout(mpp);
      expect(ls.length, `mpp ${mpp}`).toBeGreaterThan(3);
      const boxes: [number, number, number, number, number][] = [];
      ls.forEach((l, i) => {
        if (l.type === "shield" || l.type === "exit") { boxes.push([l.x - l.w / 2, l.y - l.h / 2, l.x + l.w / 2, l.y + l.h / 2, i]); return; }
        for (const g of l.glyphs) {
          expect(g.x >= 0 && g.x <= 1200 && g.y >= 0 && g.y <= 900).toBe(true);
          // Near-vertical streets may lean a little past vertical; nothing reads upside down.
          expect(Math.cos(g.angle), `${l.text} upright`).toBeGreaterThan(-0.25);
          const r = Math.max(g.w, 8) / 2;
          boxes.push([g.x - r, g.y - r, g.x + r, g.y + r, i]);
        }
      });
      for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
        const A = boxes[a], B = boxes[b];
        if (A[4] === B[4]) continue;
        expect(A[0] < B[2] && A[2] > B[0] && A[1] < B[3] && A[3] > B[1], `mpp ${mpp}`).toBe(false);
      }
    }
  });
});
