/** Main-thread handle on the generator worker. Cancelling terminates the worker,
 * which stops even a stage that never yields, then a fresh worker is started. */

import type { CityParams } from "../params";
import type { City, GenerateOptions, ProgressEvent, WorkerRequest, WorkerResponse } from "./types";

export class CancelledError extends Error {
  constructor() {
    super("Generation cancelled");
    this.name = "CancelledError";
  }
}

interface Pending {
  id: number;
  resolve: (r: { city: City; elapsedMs: number }) => void;
  reject: (e: Error) => void;
  onProgress: (p: ProgressEvent) => void;
}

export class GeneratorClient {
  private worker: Worker;
  private nextId = 1;
  private pending: Pending | null = null;

  constructor() {
    this.worker = this.spawn();
  }

  get busy(): boolean {
    return this.pending !== null;
  }

  generate(
    params: CityParams,
    onProgress: (p: ProgressEvent) => void,
    options?: GenerateOptions,
  ): Promise<{ city: City; elapsedMs: number }> {
    this.cancel();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject, onProgress };
      const req: WorkerRequest = { type: "generate", id, params, options };
      this.worker.postMessage(req);
    });
  }

  cancel(): void {
    if (!this.pending) return;
    const p = this.pending;
    this.pending = null;
    this.worker.terminate();
    this.worker = this.spawn();
    p.reject(new CancelledError());
  }

  private spawn(): Worker {
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<WorkerResponse>) => this.handle(e.data);
    w.onerror = (e) => {
      const p = this.pending;
      this.pending = null;
      // A worker that dies without a message has almost always run out of memory.
      p?.reject(new Error(e.message || "out of memory"));
    };
    return w;
  }

  private handle(msg: WorkerResponse): void {
    const p = this.pending;
    if (!p || msg.id !== p.id) return;
    if (msg.type === "progress") {
      p.onProgress(msg.progress);
    } else if (msg.type === "done") {
      this.pending = null;
      p.resolve({ city: msg.city, elapsedMs: msg.elapsedMs });
    } else {
      this.pending = null;
      p.reject(new Error(msg.message));
    }
  }
}
