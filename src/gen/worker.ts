/// <reference lib="webworker" />
import { generateCity } from "./pipeline";
import type { WorkerRequest, WorkerResponse } from "./types";

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.type !== "generate") return;
  const t0 = performance.now();
  try {
    const city = generateCity(req.params, req.options, (progress) => post({ type: "progress", id: req.id, progress }));
    // Hand large typed arrays over without copying.
    const transfer = [
      city.terrain.heights.buffer,
      city.terrain.water.buffer,
      city.density.people.buffer,
      city.density.landValue.buffer,
      city.zoning.zone.buffer,
      ...Object.values(city.forest.trees).map((a) => a.buffer),
    ];
    post({ type: "done", id: req.id, city, elapsedMs: performance.now() - t0 }, transfer);
  } catch (err) {
    post({ type: "error", id: req.id, message: err instanceof Error ? err.message : String(err) });
  }
};
