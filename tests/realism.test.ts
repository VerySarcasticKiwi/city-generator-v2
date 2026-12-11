import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { generateCity } from "../src/gen/pipeline";
import { RoadGraph } from "../src/gen/roads/graph";
import { compareToReference, medianStats, networkStats, type ReferenceCity } from "../src/gen/roads/stats";
import { DEFAULT_PARAMS } from "../src/params";

// The agreed realism bar: with default settings, the median street network of 10 seeds falls
// inside the range of the OpenStreetMap reference towns on every metric (same as `npm run metrics`).
describe("realism against OpenStreetMap reference towns", () => {
  it("default settings pass all ten street network metrics", () => {
    const dir = join(__dirname, "../tools/reference");
    const refs = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as ReferenceCity);
    expect(refs.length).toBe(4);
    const list = [];
    for (let s = 0; s < 10; s++) {
      const c = generateCity({ ...DEFAULT_PARAMS, seed: 7000 + s }, { until: "local-streets" });
      const g = new RoadGraph();
      for (const n of c.roads.nodes) g.addNode(n);
      for (const e of c.roads.edges) g.addEdge(e.a, e.b, e.cls, e.bridge);
      list.push(networkStats(g, c.bounds));
    }
    const { checks } = compareToReference(medianStats(list), refs);
    const failed = checks.filter((c) => !c.pass).map((c) => `${c.key} ${c.value.toFixed(3)} not in ${c.min.toFixed(3)}–${c.max.toFixed(3)}`);
    expect(failed).toEqual([]);
  }, 180_000);
});
