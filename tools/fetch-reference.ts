/** Downloads the reference cities' streets from OpenStreetMap (Overpass API) and stores their
 * network statistics in tools/reference/<city>.json. Run with `npm run fetch-reference`.
 * Data © OpenStreetMap contributors, ODbL. Only derived statistics are stored. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkStats, type ReferenceCity } from "../src/gen/roads/stats";
import { REFERENCE_CITIES, bboxFor, graphFromOverpass, overpassQuery, slug, type OverpassWay } from "./osm";

const ENDPOINT = process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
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
    : await fetchWays(query, spec.name);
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

/** Public Overpass servers sit behind load balancers whose backends are sometimes down (they answer
 * with an HTML error page), so retry a few times with a growing pause. */
async function fetchWays(query: string, name: string): Promise<{ elements: OverpassWay[] }> {
  let last = "";
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "city-generator-v2 realism metrics" },
        body: "data=" + encodeURIComponent(query),
      });
      const text = await res.text();
      if (res.ok && text.trimStart().startsWith("{")) return JSON.parse(text) as { elements: OverpassWay[] };
      last = `${res.status} ${text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 200)}`;
    } catch (e) {
      last = String(e);
    }
    process.stdout.write(`(retry ${attempt}) `);
    await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
  throw new Error(`${name}: Overpass failed after 8 tries: ${last}`);
}
