import { defineConfig } from "vite";
import { resolve } from "path";

/**
 * The game is built directly on the OSS checkouts in ../oss — Phaser for the
 * game layer, planck-deterministic for physics. Nothing is copied into this
 * tree; `fs.allow` simply lets Vite serve those sibling directories.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@engine": resolve(__dirname, "../engine"),
    },
  },
  server: {
    fs: { allow: [resolve(__dirname, ".."), resolve(__dirname, "../oss")] },
  },
  build: { outDir: "dist", target: "es2020" },
});
