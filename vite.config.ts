import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  worker: { format: "es" },
  // Three.js alone is about 500 kB; split later if load time matters.
  build: { chunkSizeWarningLimit: 800 },
  // Generation favours accuracy over speed, so whole-city tests get a generous timeout.
  test: { environment: "node", include: ["tests/**/*.test.ts"], testTimeout: 60_000 },
});
