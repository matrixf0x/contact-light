import { defineConfig } from "vite";
import { resolve } from "path";

/** The physics engine is the built fork in ../physics/dist, the flight core is ../engine. */
export default defineConfig({
  resolve: {
    alias: {
      "@engine": resolve(__dirname, "../engine"),
      "planck-deterministic": resolve(__dirname, "../physics/dist/planck.mjs"),
    },
  },
  server: { fs: { allow: [resolve(__dirname, "..")] } },
  base: "./",
  build: { outDir: "dist-itch", target: "es2020" },
});
