/** Realism report: measures generated street networks and buildings over several seeds and
 * compares them with the reference cities from OpenStreetMap. Run with `npm run metrics`
 * (optionally SEEDS=20). Exits non-zero when the median city fails the agreed rule (every metric
 * within the range the reference cities span). Buildings are measured for default settings. */

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { RoadGraph } from "../src/gen/roads/graph";
import { METRICS, compareToReference, medianStats, networkStats, type NetworkStats, type ReferenceCity } from "../src/gen/roads/stats";
import type { City } from "../src/gen/types";
import { BUILDING_METRICS, compareBuildings, buildingStats, generatedFootprints, medianBuildingStats, type BuildingStats } from "../src/gen/buildingStats";

export function cityGraph(c: City): RoadGraph {
  const g = new RoadGraph();
  for (const n of c.roads.nodes) g.addNode(n);
  for (const e of c.roads.edges) g.addEdge(e.a, e.b, e.cls, e.bridge);
  return g;
}

export function loadReferences(): ReferenceCity[] {
  const dir = new URL("./reference/", import.meta.url);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(new URL(f, dir), "utf8")) as ReferenceCity);
}

const seeds = Number(process.env.SEEDS ?? 10);
// VARIANTS=default limits the run to the named variants (faster while tuning).
const only = process.env.VARIANTS?.split(",");
const variants = ([
  ["default", {}],
  ["grid", { gridRegularity: 0.95 }],
  ["organic", { gridRegularity: 0.15 }],
] as [string, Partial<CityParams>][]).filter(([name]) => !only || only.includes(name));

const fmt = (v: number, d: number) => (Number.isFinite(v) ? v.toFixed(d) : "–");
const refs = loadReferences();
const rows: [string, NetworkStats][] = refs.map((r) => [r.name, r.stats]);
let medianDefault: NetworkStats | null = null;
const buildingList: BuildingStats[] = [];
for (const [name, p] of variants) {
  const list: NetworkStats[] = [];
  for (let s = 0; s < seeds; s++) {
    const isDefault = name === "default";
    const c = generateCity({ ...DEFAULT_PARAMS, ...p, seed: 7000 + s }, { until: isDefault ? "buildings" : "local-streets" });
    const ns = networkStats(cityGraph(c), c.bounds);
    list.push(ns);
    if (isDefault) buildingList.push(buildingStats(generatedFootprints(c.buildings), ns.builtKm2));
  }
  const m = medianStats(list);
  if (name === "default") medianDefault = m;
  rows.push([`Generated: ${name} (median of ${seeds})`, m]);
}

const header = ["Metric", ...rows.map(([n]) => n)];
const table = METRICS.map(({ key, label, digits }) => [label, ...rows.map(([, s]) => fmt(s[key], digits))]);
const widths = header.map((h, i) => Math.max(h.length, ...table.map((r) => r[i].length)));
const line = (r: string[]) => r.map((c, i) => (i ? c.padStart(widths[i]) : c.padEnd(widths[i]))).join("  ");
console.log(line(header));
for (const r of table) console.log(line(r));

if (!refs.length) {
  console.log("\nNo reference data in tools/reference/. Run `npm run fetch-reference` (needs access to overpass-api.de).");
  process.exit(2);
}
const { pass, checks } = compareToReference(medianDefault!, refs);
console.log(`\nDefault settings vs reference range (${refs.map((r) => r.name).join(", ")}):`);
for (const c of checks) {
  const m = METRICS.find((x) => x.key === c.key)!;
  console.log(`  ${c.pass ? "PASS" : "FAIL"}  ${m.label}: ${fmt(c.value, m.digits)} (range ${fmt(c.min, m.digits)}–${fmt(c.max, m.digits)})`);
}

// Buildings: footprint sizes and density, default settings only.
let buildingsPass = true;
const bRefs = refs.filter((r) => r.buildings);
if (buildingList.length && bRefs.length) {
  const mb = medianBuildingStats(buildingList);
  const bRows: [string, BuildingStats][] = [...bRefs.map((r) => [r.name, r.buildings!] as [string, BuildingStats]), [`Generated: default (median of ${seeds})`, mb]];
  const bHeader = ["Building metric", ...bRows.map(([n]) => n)];
  const bTable = BUILDING_METRICS.map(({ key, label, digits }) => [label, ...bRows.map(([, s]) => fmt(s[key], digits))]);
  const bw = bHeader.map((h, i) => Math.max(h.length, ...bTable.map((r) => r[i].length)));
  const bLine = (r: string[]) => r.map((c, i) => (i ? c.padStart(bw[i]) : c.padEnd(bw[i]))).join("  ");
  console.log("\n" + bLine(bHeader));
  for (const r of bTable) console.log(bLine(r));
  const b = compareBuildings(mb, bRefs.map((r) => r.buildings!));
  buildingsPass = b.pass;
  for (const c of b.checks) {
    const m = BUILDING_METRICS.find((x) => x.key === c.key)!;
    console.log(`  ${c.pass ? "PASS" : "FAIL"}  ${m.label}: ${fmt(c.value, m.digits)} (range ${fmt(c.min, m.digits)}–${fmt(c.max, m.digits)})`);
  }
} else if (buildingList.length) {
  console.log("\nNo reference building data. Run `npm run fetch-buildings`.");
}
const all = pass && buildingsPass;
console.log(all ? "\nPASS: every metric is within the reference range." : "\nFAIL: some metrics fall outside the reference range.");
process.exit(all ? 0 : 1);
