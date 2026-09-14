/**
 * Proves the deterministic physics fork actually holds.
 *
 * These are the tests that justify building on planck instead of writing a
 * solver. If they pass, a mature Box2D port is producing bit-reproducible
 * results and replays are portable between iOS and Steam.
 */
import planck, { sin, cos, random, seedPhysicsRandom } from "../physics";

/** Runs a small deterministic scenario and returns a hash of the trajectory. */
function simulate(steps: number): { hash: number; samples: number[] } {
  seedPhysicsRandom(12345);

  const world = new planck.World({ x: 0, y: -1.625 }); // lunar gravity

  // Ground as an edge — the real game uses a chain shape built from a DEM
  // profile, but an edge is enough to exercise contact here.
  const ground = world.createBody();
  ground.createFixture(new planck.Edge({ x: -100, y: 0 }, { x: 100, y: 0 }), {
    friction: 0.8,
  });

  // A lander-ish box, deliberately spawned rotating so that Rot.setAngle and
  // Sweep.getTransform — the patched call sites — run every single step.
  const body = world.createDynamicBody({
    position: { x: 0, y: 40 },
    angle: 0.3,
    angularVelocity: 1.7,
    linearVelocity: { x: 2.5, y: 0 },
  });
  body.createFixture(new planck.Box(1.5, 1.5), {
    density: 1.2,
    friction: 0.7,
    restitution: 0.1,
  });

  const samples: number[] = [];
  let hash = 2166136261; // FNV-1a offset basis

  for (let i = 0; i < steps; i++) {
    world.step(1 / 120);
    const p = body.getPosition();
    const a = body.getAngle();
    samples.push(p.x, p.y, a);
    // Fold the state into a rolling hash the same way the replay system will.
    for (const v of [p.x, p.y, a]) {
      const scaled = Math.round(v * 1e6) | 0;
      hash = (hash ^ scaled) >>> 0;
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  }

  return { hash, samples };
}

describe("deterministic physics", () => {
  it("exposes the same kernel the solver uses", () => {
    expect(typeof sin).toBe("function");
    expect(typeof planck.DeterministicMath.exp).toBe("function");
    // Accurate, but independently computed — not a host-libm passthrough.
    expect(Math.abs(sin(0.734) - Math.sin(0.734))).toBeLessThan(1e-14);
  });

  it("routes rotation math through the deterministic kernel", () => {
    // planck builds a rotation from an angle via Rot.setAngle, one of the
    // rewired call sites. Its stored (s, c) must be our sin/cos exactly.
    const angle = 0.734;
    const body = new planck.World().createDynamicBody({ angle });
    const rot = body.getTransform().q;
    expect(rot.s).toBe(sin(angle));
    expect(rot.c).toBe(cos(angle));
  });

  it("reproduces an identical trajectory across repeated runs", () => {
    const a = simulate(600);
    const b = simulate(600);
    expect(b.hash).toBe(a.hash);
    expect(b.samples).toEqual(a.samples);
  });

  it("produces a stable trajectory hash", () => {
    // Locked with toBe: a different value on another architecture means
    // replays are not portable there and the leaderboard cannot trust it.
    // Regenerate only when the scenario itself is intentionally changed.
    const { hash } = simulate(600);
    expect(hash).toBe(1028492789);
  });

  it("matches the closed-form free-fall solution", () => {
    // The check that the physics is real, not just reproducible. 5 s of lunar
    // gravity from 40 m. Semi-implicit Euler applies gravity to velocity
    // before position, overshooting the analytic result by g*dt*t/2 — so the
    // expected value includes that term rather than fudging the tolerance.
    const g = 1.625;
    const dt = 1 / 120;
    const t = 5;
    const analytic = 40 - 0.5 * g * t * t - 0.5 * g * dt * t;
    const { samples } = simulate(600);
    const finalY = samples[samples.length - 2] as number;
    expect(Math.abs(finalY - analytic)).toBeLessThan(0.01);
  });

  it("rotates, which is what makes the kernel swap matter", () => {
    const { samples } = simulate(600);
    const firstAngle = samples[2] as number;
    const lastAngle = samples[samples.length - 1] as number;
    expect(Math.abs(lastAngle - firstAngle)).toBeGreaterThan(1);
  });

  it("seeds its RNG so replays reproduce", () => {
    // planck's randomness is internal (never in the solver), so we exercise the
    // kernel it routes to rather than a public planck API.
    seedPhysicsRandom(99);
    const first = [random(), random(), random()];
    seedPhysicsRandom(99);
    expect([random(), random(), random()]).toEqual(first);
    // And a different seed gives a different stream.
    seedPhysicsRandom(100);
    expect(random()).not.toBe(first[0]);
  });
});
