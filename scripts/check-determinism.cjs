#!/usr/bin/env node
/**
 * Fails the build if anything in the simulation reaches for the host libm.
 *
 * `Math.sin`, `Math.cos`, `Math.exp`, `Math.atan2`, `Math.pow`, `Math.log` and
 * `Math.random` are all permitted by ECMAScript to be implementation-dependent
 * approximations, and they genuinely differ between ARM64/JavaScriptCore (iOS)
 * and x86-64/V8 (Steam). A single one of them in the sim silently desyncs
 * replays between the two platforms, and the symptom would not appear until a
 * player disputes a leaderboard months later.
 *
 * Everything the sim needs is re-exported from `engine/sim/physics.ts`, backed
 * by the deterministic kernel inside planck-deterministic.
 *
 * Run: npm run lint:determinism
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "engine");

/** Non-deterministic across platforms — never allowed in the sim. */
const BANNED = [
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "atan2",
  "exp",
  "log",
  "log2",
  "log10",
  "pow",
  "cbrt",
  "hypot",
  "random",
  "fround",
];

/**
 * Correctly rounded or exact under IEEE-754, so identical everywhere.
 * `sqrt` is required by IEEE-754 §5.4.1 to be correctly rounded and compiles
 * to the hardware instruction; `imul` is integer.
 */
const ALLOWED = ["sqrt", "abs", "min", "max", "floor", "ceil", "round", "trunc", "sign", "imul", "PI", "E"];

/** Test files may compare against the host libm — that is the point of them. */
function isExempt(file) {
  return file.includes(`${path.sep}__tests__${path.sep}`);
}

/**
 * Strip comments and string literals before scanning.
 *
 * Without this, prose like "deterministic replacement for `Math.random`" trips
 * the check, and a guard that cries wolf gets switched off.
 */
function stripNonCode(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, "")
    .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      walk(full, out);
    } else if (entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

function main() {
  if (!fs.existsSync(ROOT)) {
    process.stdout.write("engine/ not present yet — nothing to check\n");
    return;
  }

  const violations = [];
  let scanned = 0;

  for (const file of walk(ROOT)) {
    if (isExempt(file)) continue;
    scanned += 1;
    const lines = stripNonCode(fs.readFileSync(file, "utf8")).split("\n");
    lines.forEach((line, i) => {
      // The negative lookbehind keeps `DeterministicMath.random` — our own
      // deterministic kernel — from matching as a host `Math.` call.
      const matches = line.match(/(?<![A-Za-z0-9_$.])Math\.([a-zA-Z0-9_]+)/g) || [];
      for (const m of matches) {
        const fn = m.slice(5);
        if (ALLOWED.includes(fn)) continue;
        if (!BANNED.includes(fn)) continue;
        violations.push({
          file: path.relative(path.join(__dirname, ".."), file),
          line: i + 1,
          call: m,
          text: line.trim(),
        });
      }
    });
  }

  if (violations.length > 0) {
    process.stderr.write(
      "\nDETERMINISM VIOLATION — the host libm is not identical across platforms.\n" +
        "These calls would desync iOS replays from Steam replays.\n" +
        "Import the equivalent from engine/sim/physics instead.\n\n"
    );
    for (const v of violations) {
      process.stderr.write(`  ${v.file}:${v.line}  ${v.call}\n      ${v.text}\n`);
    }
    process.stderr.write(`\n${violations.length} violation(s).\n`);
    process.exit(1);
  }

  process.stdout.write(
    `determinism: clean (${scanned} sim files, no host-libm transcendentals)\n`
  );
}

main();
