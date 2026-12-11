/**
 * Prints the fingerprint of a city generated in Node, as JSON. Settings come as a share-link
 * query string, e.g. `npx tsx tools/fingerprint.ts "seed=7&pop=30000"`; none gives the default city.
 */
import { generateCity } from "../src/gen/pipeline";
import { cityFingerprint } from "../src/gen/fingerprint";
import { DEFAULT_PARAMS } from "../src/params";
import { decodeShare } from "../src/share";

const query = process.argv[2] ?? "";
const params = query ? { ...DEFAULT_PARAMS, ...decodeShare(query)?.params } : DEFAULT_PARAMS;
const city = generateCity(params);
console.log(JSON.stringify({ ...cityFingerprint(city), buildings: city.buildings.length }));
