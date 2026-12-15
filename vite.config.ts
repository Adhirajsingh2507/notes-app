import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  root: "src/web",
  base: "./",
  build: {
    target: "es2022",
    outDir: "../../dist",
    emptyOutDir: true,
    rollupOptions: { input: { index: resolve(__dirname, "src/web/index.html"), harness: resolve(__dirname, "src/web/harness.html") } },
  },
  server: { host: true },
});
