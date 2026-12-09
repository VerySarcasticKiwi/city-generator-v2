import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  worker: { format: "es" },
  // Three.js alone is about 500 kB; split later if load time matters.
  build: { chunkSizeWarningLimit: 800 },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});
