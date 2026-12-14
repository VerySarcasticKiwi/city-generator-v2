/** Overpass API requests for the reference tools. Set OVERPASS_URL to use a mirror, e.g.
 * https://overpass.kumi.systems/api/interpreter. */

import type { OverpassWay } from "./osm";

const ENDPOINT = process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";

/** Public Overpass servers sit behind load balancers whose backends are sometimes down (they answer
 * with an HTML error page), so retry a few times with a growing pause. */
export async function fetchOverpass(query: string, name: string): Promise<{ elements: OverpassWay[] }> {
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
