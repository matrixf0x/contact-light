/**
 * The single entry point to the physics engine.
 *
 * Contact Light builds on **planck-deterministic** — our fork of planck.js
 * (MIT, a port of Box2D 2.4) — rather than carrying its own rigid-body solver.
 * planck supplies contacts, friction, joints and chain shapes; chain shapes
 * being exactly the right primitive for a real terrain elevation profile, and
 * breakable joints being exactly the right primitive for landing-gear struts.
 *
 * The fork exists for one reason: upstream planck calls the host libm for
 * sin/cos/atan2, which ECMAScript allows to differ per implementation. Those
 * are called by `Rot.setAngle` and `Sweep.getTransform` for every rotating body
 * on every step, so an iOS build (ARM64/JavaScriptCore) and a Steam build
 * (x86-64/V8) would drift apart as soon as the lander rotates — invalidating
 * every replay and any leaderboard that re-simulates one. The fork replaces
 * every such call with an fdlibm-derived kernel built from IEEE-754-exact
 * operations. See OSS-STACK.md and the fork's README.
 *
 * Because the kernel lives inside the engine, there is nothing to install and
 * no import-order hazard: physics is deterministic by construction.
 *
 * https://github.com/caelum0x/planck-deterministic
 */
import * as planck from "planck-deterministic";

/**
 * The deterministic transcendental functions the solver itself uses.
 *
 * The sim shares them so there is exactly one implementation in the process:
 * `exp` for barometric density, `sin`/`cos` for thrust direction, `atan2` for
 * the retrograde marker, `log` for the rocket equation. Importing `Math.*` anywhere under `engine/sim/` is a
 * build error — see `scripts/check-determinism.cjs`.
 */
export const {
  sin,
  cos,
  exp,
  log,
  atan,
  atan2,
  sqrt,
} = planck.DeterministicMath;

/**
 * Seed the physics PRNG. Call at the start of every run and again before
 * replaying it, or the replay will not reproduce.
 */
export const seedPhysicsRandom = planck.seedRandom;

/** Deterministic replacement for `Math.random`, shared with the solver. */
export const random = planck.DeterministicMath.random;

export { planck };
export default planck;
