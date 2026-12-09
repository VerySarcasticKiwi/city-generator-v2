/** The generation pipeline: an ordered list of pure stages.
 * Later tasks add terrain, density, roads, zoning, blocks and buildings here. */

import { normalizeParams, type CityParams } from "../params";
import { Rng } from "./rng";
import type { Bounds, City, GenerateOptions, ProgressEvent } from "./types";

interface StageContext {
  params: CityParams;
  options: GenerateOptions;
  /** Named, independent random stream for a stage. */
  rng: (name: string) => Rng;
  city: Partial<City>;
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
    id: "placeholder",
    label: "Preparing later stages",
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
  };
  const total = STAGES.reduce((s, st) => s + st.weight, 0);
  let done = 0;
  for (const stage of STAGES) {
    onProgress({ stageId: stage.id, stageLabel: stage.label, fraction: done / total });
    stage.run(ctx);
    done += stage.weight;
  }
  onProgress({ stageId: "done", stageLabel: "Done", fraction: 1 });
  return ctx.city as City;
}
