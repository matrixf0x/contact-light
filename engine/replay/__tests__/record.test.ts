/**
 * Records and verification.
 *
 * The claim these tests defend is the one a leaderboard rests on: a journal
 * that re-simulates to the recorded hash is the flight it says it is, and any
 * tampering — with the inputs, the vehicle or the body — is detected.
 */
import { getBody } from "../../bodies/catalog";
import { flatProfile } from "../../terrain/profile";
import { Flight, type FlightConfig, type FlightInput } from "../../sim/flight";
import { APOLLO_LM, SURVEYOR, VIKRAM } from "../../sim/vehicles";
import { decodeJournal, encodeJournal } from "../journal";
import { formatHash, hashFloat, hashString, HASH_SEED } from "../hash";
import {
  MAX_FLIGHT_TICKS,
  RECORD_VERSION,
  recordRun,
  replayFlight,
  verifyRecord,
} from "../record";

const TERRAIN = flatProfile("test-plain", "luna", 400, 6);

function config(overrides: Partial<FlightConfig> = {}): FlightConfig {
  return {
    body: getBody("luna"),
    vehicle: APOLLO_LM,
    terrain: TERRAIN,
    startAltitude_m: 400,
    startDownrange_m: 1200,
    // Zero rather than the authored missions' nonzero drift: these tests are
    // about the record/verify machinery, not about flying a translation, and
    // a vertical-only descent is enough to land clean on this terrain, which
    // starts and targets the same point.
    startVelocityX_ms: 0,
    startVelocityY_ms: -10,
    startAngle_rad: 0,
    targetX_m: 1200,
    seed: 20260917,
    ...overrides,
  };
}

const IDENTITY = { missionId: "test-mission", recordedAt_ms: 1_789_000_000_000 };

/**
 * A journal of `ticks` commands that keeps the vehicle off the ground.
 *
 * Bang-bang against the vertical rate: full thrust while sinking, nothing
 * while rising. It is not a landing, and that is the point — it is the shape
 * of every flight that does not end by itself, which is what the recorder's
 * tick budget exists for.
 */
function hoverJournal(ticks: number): FlightInput[] {
  const flight = new Flight(config());
  const journal: FlightInput[] = [];
  for (let i = 0; i < ticks; i++) {
    const state = flight.getState();
    if (state.status !== "flying") break;
    const input: FlightInput = { throttle: state.velocityY_ms < 0 ? 1 : 0, rotate: 0 };
    journal.push(input);
    flight.step(input);
  }
  return journal;
}

/**
 * Fly a simple closed-loop descent to a clean landing, for these tests only.
 *
 * There is no optimal-descent solver in this game (see PLAN.md §3.4); this is
 * a naive descent-rate schedule good enough to land the fixture cleanly,
 * nothing more. Vertical-only is enough because `config()`'s start state
 * carries no lateral drift.
 */
function flyToCleanLanding(cfg: FlightConfig): { journal: FlightInput[]; propellantRemaining_kg: number } {
  const flight = new Flight(cfg);
  const journal: FlightInput[] = [];
  for (let i = 0; i < MAX_FLIGHT_TICKS; i++) {
    const state = flight.getState();
    if (state.status !== "flying") break;

    const hoverThrottle = (state.mass_kg * state.gravity_ms2) / cfg.vehicle.maxThrust_N;
    const netBraking = (cfg.vehicle.maxThrust_N * 0.9) / state.mass_kg - state.gravity_ms2;
    const safeDescent =
      netBraking > 0 ? Math.sqrt(2 * netBraking * Math.max(0, state.altitude_m - 2)) : 0;
    const targetDescent = -Math.min(40, 0.4 + safeDescent * 0.6);
    const error = targetDescent - state.velocityY_ms;

    const input: FlightInput = { throttle: hoverThrottle + error * 0.35, rotate: 0 };
    journal.push(input);
    flight.step(input);
  }
  return { journal, propellantRemaining_kg: flight.getState().propellant_kg };
}

describe("hash", () => {
  it("separates values that differ only in their last bit", () => {
    const a = hashFloat(HASH_SEED, 1.0000000000000002);
    const b = hashFloat(HASH_SEED, 1);
    expect(a).not.toBe(b);
  });

  it("distinguishes negative zero from zero", () => {
    expect(hashFloat(HASH_SEED, -0)).not.toBe(hashFloat(HASH_SEED, 0));
  });

  it("formats to eight hex characters", () => {
    expect(formatHash(hashString(HASH_SEED, "luna/apollo-lm/1"))).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("recordRun", () => {
  const solution = flyToCleanLanding(config());

  it("records a landing that verifies against its own journal", () => {
    const record = recordRun(IDENTITY, config(), solution.journal, solution.propellantRemaining_kg);

    expect(record.version).toBe(RECORD_VERSION);
    expect(record.bodyId).toBe("luna");
    expect(record.vehicleId).toBe("apollo-lm");
    expect(record.ticks).toBeGreaterThan(100);
    expect(record.outcome.grade).toBe("clean");
    expect(record.outcome.score).toBeGreaterThan(0);

    expect(verifyRecord(config(), record).ok).toBe(true);
  });

  it("stores only the ticks that were actually flown", () => {
    // The shell keeps feeding inputs for a frame or two after touchdown; those
    // must not end up in the journal or the verifier's tick count disagrees.
    const padded = [...solution.journal, ...new Array(240).fill({ throttle: 1, rotate: 0 as const })];
    const record = recordRun(IDENTITY, config(), padded, solution.propellantRemaining_kg);

    expect(record.ticks).toBeLessThan(padded.length);
    expect(decodeJournal(record.journal)).toHaveLength(record.ticks);
    expect(verifyRecord(config(), record).ok).toBe(true);
  });

  it("is reproducible: the same journal always hashes the same", () => {
    const a = recordRun(IDENTITY, config(), solution.journal, 100);
    const b = recordRun(IDENTITY, config(), solution.journal, 100);
    expect(b.finalHash).toBe(a.finalHash);
  });

  it("records a flight that ended in the air at its own length", () => {
    // What a contingency abort looks like to the recorder: the pilot stopped
    // flying while the vehicle was still climbing. Without the cap the replay
    // runs out of journal, coasts the lander back down and stores a crash that
    // was never flown — so the cap is what makes the record the flight.
    const climb = hoverJournal(600);
    const record = recordRun(IDENTITY, config(), climb, 100, climb.length);

    expect(record.ticks).toBe(climb.length);
    expect(record.outcome.status).toBe("flying");
    expect(record.outcome.grade).toBe("none");
    expect(verifyRecord(config(), record).ok).toBe(true);

    // And the uncapped recording of the same journal is a different flight —
    // which is the regression this guards.
    const coasted = recordRun(IDENTITY, config(), climb, 100);
    expect(coasted.ticks).toBeGreaterThan(record.ticks);
    expect(coasted.outcome.status).toBe("crashed");
  });

  it("never lets a caller's cap widen the recorder's budget", () => {
    // The shell hands over its own journal length, and a pilot who nurses the
    // throttle never reaches the ground: unclamped, the stored journal would
    // grow for as long as the tank lasted.
    const long = hoverJournal(MAX_FLIGHT_TICKS + 600);
    expect(long.length).toBeGreaterThan(MAX_FLIGHT_TICKS);

    const record = recordRun(IDENTITY, config(), long, 100, long.length);

    expect(record.ticks).toBe(MAX_FLIGHT_TICKS);
    expect(decodeJournal(record.journal)).toHaveLength(MAX_FLIGHT_TICKS);
  });
});

describe("verifyRecord", () => {
  const solution = flyToCleanLanding(config());
  const record = recordRun(IDENTITY, config(), solution.journal, solution.propellantRemaining_kg);

  it("rejects a journal edited to claim a softer landing", () => {
    const inputs = decodeJournal(record.journal);
    // One extra second of full thrust halfway down: a plausible-looking edit
    // that produces a completely different trajectory.
    for (let i = 600; i < 720; i++) inputs[i] = { throttle: 1, rotate: 0 };

    const tampered = { ...record, journal: encodeJournal(inputs) };
    const result = verifyRecord(config(), tampered);

    expect(result.ok).toBe(false);
    expect(result.actualHash).not.toBe(result.expectedHash);
  });

  it("rejects a record replayed against a different vehicle", () => {
    const result = verifyRecord(config({ vehicle: VIKRAM }), record);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("vikram");
  });

  it("rejects a record replayed against a different body", () => {
    const result = verifyRecord(config({ body: getBody("mars") }), record);
    expect(result.ok).toBe(false);
  });

  it("rejects a record from an older engine version instead of replaying it", () => {
    const stale = { ...record, version: RECORD_VERSION - 1 };
    const result = verifyRecord(config(), stale);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("engine v");
  });

  it("rejects a journal that does not decode", () => {
    const result = verifyRecord(config(), { ...record, journal: "not a journal!" });
    expect(result.ok).toBe(false);
  });

  it("rejects a claimed tick count that does not match the replay", () => {
    const result = verifyRecord(config(), { ...record, ticks: record.ticks + 1 });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("ticks");
  });

  it("rejects a journal longer than any flight the recorder would write", () => {
    // A record out of storage claiming more ticks than the budget cannot have
    // come from `recordRun`. Verification stops at the budget and the count
    // check fails it, rather than re-simulating whatever length it was handed.
    const inputs = hoverJournal(MAX_FLIGHT_TICKS + 600);
    const overlong = {
      ...record,
      ticks: inputs.length,
      journal: encodeJournal(inputs),
    };

    const result = verifyRecord(config(), overlong);

    expect(result.ok).toBe(false);
    expect(result.reason).toContain(`replayed ${MAX_FLIGHT_TICKS} ticks`);
  });

  it("rejects a hand-edited outcome on a journal that replays perfectly", () => {
    // The whole point of verification: the journal here is untouched and
    // re-simulates to the recorded hash, but the stored landing has been
    // sweetened. Checking the hash alone passed this, and every screen reads
    // its numbers off `outcome`.
    const forged = {
      ...record,
      outcome: { ...record.outcome, verticalSpeed_ms: 0.01, score: 999 },
    };

    const result = verifyRecord(config(), forged);

    expect(result.ok).toBe(false);
    expect(result.reason).toContain("touchdown rate");
    // The journal itself is fine, and the message must not say otherwise.
    expect(result.actualHash).toBe(result.expectedHash);
  });

  it("rejects a crash re-labelled as a clean landing", () => {
    const crashed = recordRun(
      IDENTITY,
      config(),
      // Long enough that the engine-off descent reaches the ground inside the
      // journal; a journal that runs out would fail the tick count instead.
      new Array(3000).fill({ throttle: 0, rotate: 0 as const }),
      solution.propellantRemaining_kg
    );
    expect(crashed.outcome.grade).toBe("crash");

    const forged = { ...crashed, outcome: { ...crashed.outcome, grade: "clean" as const } };
    const result = verifyRecord(config(), forged);

    expect(result.ok).toBe(false);
    expect(result.reason).toContain("clean");
  });

  it("checks the score only when the caller supplies par", () => {
    const forged = { ...record, outcome: { ...record.outcome, score: record.outcome.score + 50 } };

    // No par: the score is not derivable from the journal, so it is not judged.
    expect(verifyRecord(config(), forged).ok).toBe(true);

    const judged = verifyRecord(config(), forged, solution.propellantRemaining_kg);
    expect(judged.ok).toBe(false);
    expect(judged.reason).toContain("points");
  });

  it("still passes an untouched record when par is supplied", () => {
    expect(verifyRecord(config(), record, solution.propellantRemaining_kg).ok).toBe(true);
  });

  it("reports a stored outcome whose numbers are not numbers, rather than throwing", () => {
    // `record.outcome` is typed but not trusted: it is parsed out of
    // localStorage, and the flight log's own validator only checks that it is
    // an object. A field hand-edited into a string used to reach `toFixed` and
    // take the screen down — from inside the function whose whole job is to
    // report that the record is bad.
    const forged = {
      ...record,
      outcome: { ...record.outcome, verticalSpeed_ms: "0.01" as unknown as number },
    };

    const result = verifyRecord(config(), forged);

    expect(result.ok).toBe(false);
    expect(result.reason).toContain("touchdown rate 0.01");
  });

  it("reports a stored outcome with a field missing altogether", () => {
    const { time_s: _dropped, ...rest } = record.outcome;
    const forged = { ...record, outcome: rest as typeof record.outcome };

    const result = verifyRecord(config(), forged);

    expect(result.ok).toBe(false);
    expect(result.reason).toContain("mission time undefined");
  });

  it("reports a stored outcome carrying NaN", () => {
    const forged = { ...record, outcome: { ...record.outcome, missDistance_m: NaN } };

    const result = verifyRecord(config(), forged);

    expect(result.ok).toBe(false);
    expect(result.reason).toContain("range from the pad NaN");
  });
});

describe("replayFlight", () => {
  it("hashes the mission identity in, so two bodies cannot collide", () => {
    const inputs = new Array(240).fill({ throttle: 0.5, rotate: 0 as const });
    const luna = replayFlight(config({ vehicle: SURVEYOR }), inputs);
    const mars = replayFlight(
      config({ vehicle: SURVEYOR, body: getBody("mars") }),
      inputs
    );
    expect(luna.hash).not.toBe(mars.hash);
  });

  it("stops at touchdown rather than burning through the tick budget", () => {
    const solution = flyToCleanLanding(config());
    const replay = replayFlight(config(), solution.journal);
    expect(replay.flight.getState().status).toBe("landed");
    expect(replay.ticks).toBe(solution.journal.length);
  });
});
