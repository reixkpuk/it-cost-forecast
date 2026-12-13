import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The web app lives in web/. base "./" keeps every asset path relative, so the build works from any
// folder of a static host (GitHub Pages included) without knowing the final URL.
export default defineConfig({
  root: "web",
  base: "./",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 2500 },
});
