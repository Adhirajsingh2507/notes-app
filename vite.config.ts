import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  root: "src/web",
  base: "./",
  build: {
    target: "es2022",
    outDir: "../../dist",
    emptyOutDir: true,
    rollupOptions: { input: { harness: resolve(__dirname, "src/web/harness.html"), ink: resolve(__dirname, "src/web/ink.html"), topic: resolve(__dirname, "src/web/topic.html") } },
  },
  server: { host: true },
});
