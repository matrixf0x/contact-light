import { defineConfig } from "vite";
import { resolve } from "path";

/**
 * itch.io build of the same game — a sibling of vite.config.ts (Cloudflare
 * Worker, domain-root absolute paths) and vite.config.electron.ts (file://
 * loadFile, relative paths). itch.io serves uploaded HTML5 games from inside
 * an iframe at an arbitrary subpath, so this needs the same relative-path
 * requirement as the Electron build (base: "./"), not the Worker's absolute
 * one. Same engine alias and the same OSS checkouts as the other two configs
 * — the game itself has zero itch-specific or Electron-specific code paths
 * (no window.electronAPI references anywhere in src/), so this is purely a
 * build-output-shape change, not a different game build.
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
  base: "./",
  build: { outDir: "dist-itch", target: "es2020" },
});
