import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  root: "src/web",
  base: "./",
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
    rollupOptions: { input: { harness: resolve(__dirname, "src/web/harness.html") } },
  },
  server: { host: true },
});
