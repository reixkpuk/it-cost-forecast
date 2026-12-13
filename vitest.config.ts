import { defineConfig } from "vitest/config";

// Tests run from the repository root (vite.config.ts sets root to web/ for the app build).
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
});
