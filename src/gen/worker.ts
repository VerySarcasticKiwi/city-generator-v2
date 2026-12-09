/// <reference lib="webworker" />
import { generateCity } from "./pipeline";
import type { WorkerRequest, WorkerResponse } from "./types";

const post = (msg: WorkerResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.type !== "generate") return;
  const t0 = performance.now();
  try {
    const city = generateCity(req.params, req.options, (progress) => post({ type: "progress", id: req.id, progress }));
    post({ type: "done", id: req.id, city, elapsedMs: performance.now() - t0 });
  } catch (err) {
    post({ type: "error", id: req.id, message: err instanceof Error ? err.message : String(err) });
  }
};
