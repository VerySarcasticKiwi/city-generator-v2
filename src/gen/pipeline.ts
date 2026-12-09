/** The generation pipeline: an ordered list of pure stages.
 * Terrain, water, density, roads, zoning, local streets, blocks, parcels, buildings, parks and trees. */

import { normalizeParams, type CityParams } from "../params";
import { Rng } from "./rng";
import type { Bounds, City, GenerateOptions, ProgressEvent } from "./types";
import { baseHeights, gridFor } from "./terrain";
import { shapeWater } from "./water";
import { buildDensity } from "./density";
import { buildPrimaryRoads } from "./roads/primary";
import { buildZoning } from "./zoning";
import { buildLocalStreets } from "./roads/local";
import type { RoadGraph } from "./roads/graph";
import { buildBlocks } from "./blocks";
import { buildParcels } from "./parcels";
import { buildBuildings } from "./buildings";
import { buildCityTrees, buildParks } from "./special/parks";
import { WATER } from "./terrain";
import { ZONE } from "./zoning";
import { cellIndex } from "./roads/field";

interface StageContext {
  params: CityParams;
  options: GenerateOptions;
  /** Named, independent random stream for a stage. */
  rng: (name: string) => Rng;
  city: Partial<City>;
  /** Intermediate data passed between stages, not part of the result. */
  scratch: { grid?: { cellM: number; cols: number; rows: number }; base?: Float32Array; primary?: RoadGraph; streets?: RoadGraph };
}

interface Stage {
  id: string;
  label: string;
  /** Relative share of total work, for the progress bar. */
  weight: number;
  run: (ctx: StageContext) => void;
}

/** City footprint: a square of the requested area. */
export function boundsForArea(areaKm2: number): Bounds {
  const side = Math.sqrt(areaKm2) * 1000;
  return { widthM: side, heightM: side };
}

function busyWait(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // Deliberately blocking: simulates a heavy stage.
  }
}

export const STAGES: readonly Stage[] = [
  {
    id: "bounds",
    label: "Laying out city limits",
    weight: 1,
    run: (ctx) => {
      ctx.city.bounds = boundsForArea(ctx.params.areaKm2);
    },
  },
  {
    id: "terrain",
    label: "Shaping terrain",
    weight: 3,
    run: (ctx) => {
      const grid = gridFor(ctx.city.bounds!);
      ctx.scratch.grid = grid;
      ctx.scratch.base = baseHeights(grid, ctx.params.terrainRoughness, ctx.rng("terrain"));
    },
  },
  {
    id: "water",
    label: "Adding water",
    weight: 3,
    run: (ctx) => {
      ctx.city.terrain = shapeWater(ctx.scratch.grid!, ctx.city.bounds!, ctx.scratch.base!, ctx.params, ctx.rng("water"));
    },
  },
  {
    id: "density",
    label: "Placing city centres and population",
    weight: 2,
    run: (ctx) => {
      ctx.city.density = buildDensity(ctx.city.terrain!, ctx.params, ctx.rng("density"));
    },
  },
  {
    id: "primary-roads",
    label: "Laying out highways and arterials",
    weight: 6,
    run: (ctx) => {
      const g = buildPrimaryRoads(ctx.city.terrain!, ctx.city.density!, ctx.city.bounds!, ctx.params, ctx.rng("primary-roads"));
      ctx.scratch.primary = g;
      ctx.city.roads = { nodes: g.nodes, edges: g.edges };
    },
  },
  {
    id: "zoning",
    label: "Zoning districts",
    weight: 3,
    run: (ctx) => {
      ctx.city.zoning = buildZoning(ctx.city.terrain!, ctx.city.density!, ctx.city.roads!, ctx.params, ctx.rng("zoning"));
    },
  },
  {
    id: "local-streets",
    label: "Laying out local streets",
    weight: 8,
    run: (ctx) => {
      const c = ctx.city;
      const g = buildLocalStreets(ctx.scratch.primary!, c.terrain!, c.density!, c.zoning!, c.bounds!, ctx.params, ctx.rng("local-streets"));
      c.roads = { nodes: g.nodes, edges: g.edges };
      ctx.scratch.streets = g;
    },
  },
  {
    id: "parcels",
    label: "Dividing blocks into lots",
    weight: 6,
    run: (ctx) => {
      const c = ctx.city;
      const t = c.terrain!, z = c.zoning!;
      c.blocks = buildBlocks(ctx.scratch.streets!);
      const zoneAt = (x: number, y: number) => {
        const k = cellIndex(t, x, y);
        return t.water[k] !== WATER.land ? ZONE.none : z.zone[k];
      };
      c.parcels = buildParcels(c.blocks, zoneAt, ctx.rng("parcels"));
    },
  },
  {
    id: "buildings",
    label: "Placing buildings",
    weight: 3,
    run: (ctx) => {
      const c = ctx.city;
      c.buildings = buildBuildings(c.parcels!, c.terrain!, c.density!, ctx.params, ctx.rng("buildings"));
    },
  },
  {
    id: "parks-trees",
    label: "Laying out parks and planting trees",
    weight: 2,
    run: (ctx) => {
      const c = ctx.city;
      const { paths, ponds, trees } = buildParks(c.parcels!, ctx.rng("parks"));
      c.parks = { paths, ponds };
      const t = c.terrain!, z = c.zoning!;
      const zoneAt = (x: number, y: number) => z.zone[cellIndex(t, x, y)];
      c.trees = [...trees, ...buildCityTrees(c.roads!, c.parcels!, c.buildings!, zoneAt, ctx.rng("trees"))];
    },
  },
  {
    id: "placeholder",
    label: "Finishing up",
    weight: 1,
    run: (ctx) => {
      if (ctx.options.slowMs) busyWait(ctx.options.slowMs);
    },
  },
];

/** Runs every stage in order. Pure apart from progress callbacks: same params give the same city. */
export function generateCity(
  input: CityParams,
  options: GenerateOptions = {},
  onProgress: (p: ProgressEvent) => void = () => {},
): City {
  const params = normalizeParams(input);
  const ctx: StageContext = {
    params,
    options,
    rng: (name) => Rng.stream(params.seed, name),
    city: { params },
    scratch: {},
  };
  const total = STAGES.reduce((s, st) => s + st.weight, 0);
  let done = 0;
  for (const stage of STAGES) {
    onProgress({ stageId: stage.id, stageLabel: stage.label, fraction: done / total });
    stage.run(ctx);
    done += stage.weight;
    if (options.until === stage.id) break;
  }
  onProgress({ stageId: "done", stageLabel: "Done", fraction: 1 });
  return ctx.city as City;
}
