/**
 * Jest config for the pure-TS deterministic flight core.
 *
 * Scope: `engine/` only — no React, no Skia, no DOM, no Expo. The sim runs in
 * plain Node so every test is fast, headless and bit-reproducible. This is what
 * lets replays be verified in CI and re-simulated server-side.
 */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/engine"],
  testMatch: ["**/__tests__/**/*.test.ts"],
  transform: {
    "^.+\\.ts$": [
      "ts-jest",
      {
        tsconfig: {
          module: "commonjs",
          esModuleInterop: true,
          strict: true,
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
