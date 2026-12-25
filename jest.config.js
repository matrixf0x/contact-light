/**
 * Jest config for the pure-TS deterministic flight core.
 *
 * Scope: `engine/` plus the Phaser-free half of `game/src` — the flight log
 * store and the display formatters. No React, no Skia, no Expo, and no Phaser:
 * anything that imports Phaser needs a canvas and belongs in a browser harness,
 * so scenes and renderers are deliberately not tested here. Everything in scope
 * runs in plain Node so every test is fast, headless and bit-reproducible, which
 * is what lets replays be verified in CI and re-simulated server-side.
 */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/engine", "<rootDir>/game/src"],
  testMatch: ["**/__tests__/**/*.test.ts"],
  // The same alias Vite gives the game, so a store module under test resolves
  // `@engine/...` exactly as it does in the browser.
  moduleNameMapper: {
    "^@engine/(.*)$": "<rootDir>/engine/$1",
    "^planck-deterministic$": "<rootDir>/physics/dist/planck.js",
  },
  transform: {
    "^.+\\.ts$": [
      "ts-jest",
      {
        tsconfig: {
          module: "commonjs",
          esModuleInterop: true,
          strict: true,
          // The flight log store talks to `localStorage`, so the DOM types have
          // to be visible even though the tests run without a DOM.
          lib: ["ES2020", "DOM"],
          // The type-level half of `moduleNameMapper` below.
          baseUrl: ".",
          paths: { "@engine/*": ["engine/*"], "planck-deterministic": ["physics/dist/planck.d.ts"] },
          // Tests index arrays immediately after asserting their length; the
          // extra `T | undefined` only adds noise in test code.
          noUncheckedIndexedAccess: false,
          skipLibCheck: true,
          resolveJsonModule: true,
        },
      },
    ],
  },
  collectCoverageFrom: ["engine/**/*.ts", "!engine/**/__tests__/**", "!engine/**/types.ts"],
  coverageDirectory: "<rootDir>/coverage",
};
