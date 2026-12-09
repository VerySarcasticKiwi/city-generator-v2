/** Downloads the reference cities' streets from OpenStreetMap (Overpass API) and stores their
 * network statistics in tools/reference/<city>.json. Run with `npm run fetch-reference`.
 * Data © OpenStreetMap contributors, ODbL. Only derived statistics are stored. */

import { writeFileSync, mkdirSync } from "node:fs";
import { networkStats, type ReferenceCity } from "../src/gen/roads/stats";
import { REFERENCE_CITIES, bboxFor, graphFromOverpass, overpassQuery, slug, type OverpassWay } from "./osm";

const ENDPOINT = process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
const dir = new URL("./reference/", import.meta.url);
mkdirSync(dir, { recursive: true });

for (const spec of REFERENCE_CITIES) {
  const bbox = bboxFor(spec);
  const query = overpassQuery(bbox);
  process.stdout.write(`${spec.name}: fetching… `);
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "city-generator-v2 realism metrics" },
    body: "data=" + encodeURIComponent(query),
  });
  if (!res.ok) throw new Error(`${spec.name}: Overpass answered ${res.status} ${await res.text()}`);
  const json = (await res.json()) as { elements: OverpassWay[] };
  const { g, widthM, heightM } = graphFromOverpass(json.elements, bbox);
  const ref: ReferenceCity = {
    name: spec.name,
    source: { bbox, fetched: new Date().toISOString().slice(0, 10), overpassQuery: query },
    stats: networkStats(g, { widthM, heightM }),
  };
  writeFileSync(new URL(`${slug(spec.name)}.json`, dir), JSON.stringify(ref, null, 2) + "\n");
  console.log(`${json.elements.length} ways, ${g.nodes.length} nodes`);
  await new Promise((r) => setTimeout(r, 5000)); // be polite to the public server
}
