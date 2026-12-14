/** Downloads the reference cities' building footprints from OpenStreetMap (Overpass API) and
 * stores their statistics in tools/reference/<city>.json under `buildings`, next to the street
 * statistics. Run with `npm run fetch-buildings` after `npm run fetch-reference`.
 * OSM_CACHE_DIR may hold raw Overpass answers (<city-slug>-buildings.json), e.g. downloaded with
 * curl, used instead of fetching. Data © OpenStreetMap contributors, ODbL. Only derived
 * statistics are stored. */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { buildingStats } from "../src/gen/buildingStats";
import type { ReferenceCity } from "../src/gen/roads/stats";
import { REFERENCE_CITIES, bboxFor, slug, type OverpassWay } from "./osm";
import { buildingQuery, footprintsFromOverpass } from "./osmBuildings";
import { fetchOverpass } from "./overpass";

const CACHE = process.env.OSM_CACHE_DIR;
const dir = new URL("./reference/", import.meta.url);

for (const spec of REFERENCE_CITIES) {
  const file = new URL(`${slug(spec.name)}.json`, dir);
  if (!existsSync(file)) throw new Error(`${spec.name}: no street reference yet; run \`npm run fetch-reference\` first`);
  const ref = JSON.parse(readFileSync(file, "utf8")) as ReferenceCity;
  const bbox = bboxFor(spec);
  const query = buildingQuery(bbox);
  process.stdout.write(`${spec.name}: fetching buildings… `);
  const cached = CACHE ? `${CACHE}/${slug(spec.name)}-buildings.json` : "";
  const hit = cached && existsSync(cached);
  const json = hit ? (JSON.parse(readFileSync(cached, "utf8")) as { elements: OverpassWay[] }) : await fetchOverpass(query, spec.name);
  const areas = footprintsFromOverpass(json.elements, bbox);
  ref.buildings = buildingStats(areas, ref.stats.builtKm2);
  ref.buildingsSource = { fetched: new Date().toISOString().slice(0, 10), overpassQuery: query };
  writeFileSync(file, JSON.stringify(ref, null, 2) + "\n");
  console.log(`${json.elements.length} ways, ${ref.buildings.count} buildings counted`);
  if (!hit) await new Promise((r) => setTimeout(r, 5000)); // be polite to the public server
}
