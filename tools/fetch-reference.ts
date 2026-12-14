/** Downloads the reference cities' streets from OpenStreetMap (Overpass API) and stores their
 * network statistics in tools/reference/<city>.json. Run with `npm run fetch-reference`.
 * Data © OpenStreetMap contributors, ODbL. Only derived statistics are stored. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkStats, type ReferenceCity } from "../src/gen/roads/stats";
import { REFERENCE_CITIES, bboxFor, graphFromOverpass, overpassQuery, slug, type OverpassWay } from "./osm";
import { fetchOverpass } from "./overpass";

/** Optional folder of raw Overpass answers (<city-slug>.json), e.g. downloaded with curl, used
 * instead of fetching. */
const CACHE = process.env.OSM_CACHE_DIR;
const dir = new URL("./reference/", import.meta.url);
mkdirSync(dir, { recursive: true });

for (const spec of REFERENCE_CITIES) {
  const bbox = bboxFor(spec);
  const query = overpassQuery(bbox);
  process.stdout.write(`${spec.name}: fetching… `);
  const cached = CACHE ? `${CACHE}/${slug(spec.name)}.json` : "";
  const json = cached && existsSync(cached)
    ? (JSON.parse(readFileSync(cached, "utf8")) as { elements: OverpassWay[] })
    : await fetchOverpass(query, spec.name);
  const { g, widthM, heightM } = graphFromOverpass(json.elements, bbox);
  const ref: ReferenceCity = {
    name: spec.name,
    source: { bbox, fetched: new Date().toISOString().slice(0, 10), overpassQuery: query },
    stats: networkStats(g, { widthM, heightM }),
  };
  writeFileSync(new URL(`${slug(spec.name)}.json`, dir), JSON.stringify(ref, null, 2) + "\n");
  console.log(`${json.elements.length} ways, ${g.nodes.length} nodes`);
  if (!(cached && existsSync(cached))) await new Promise((r) => setTimeout(r, 5000)); // be polite to the public server
}
