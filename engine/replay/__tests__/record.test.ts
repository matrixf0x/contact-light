/**
 * Records and verification.
 *
 * The claim these tests defend is the one a leaderboard rests on: a journal
 * that re-simulates to the recorded hash is the flight it says it is, and any
 * tampering — with the inputs, the vehicle or the body — is detected.
 */
import { getBody } from "../../bodies/catalog";
import { solveDescent } from "../../autopilot/solver";
import { flatProfile } from "../../terrain/profile";
import { type FlightConfig } from "../../sim/flight";
import { APOLLO_LM, SURVEYOR, VIKRAM } from "../../sim/vehicles";
import { decodeJournal, encodeJournal } from "../journal";
import { formatHash, hashFloat, hashString, HASH_SEED } from "../hash";
import { RECORD_VERSION, recordRun, replayFlight, verifyRecord } from "../record";

const TERRAIN = flatProfile("test-plain", "luna", 400, 6);

function config(overrides: Partial<FlightConfig> = {}): FlightConfig {
  return {
    body: getBody("luna"),
    vehicle: APOLLO_LM,
    terrain: TERRAIN,
    startAltitude_m: 400,
    startDownrange_m: 1200,
    startVelocityX_ms: -4,
    startVelocityY_ms: -10,
    startAngle_rad: 0,
    targetX_m: 1200,
    seed: 20260917,
    ...overrides,
  };
}

const IDENTITY = { missionId: "test-mission", recordedAt_ms: 1_789_000_000_000 };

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
  const solution = solveDescent(config());

  it("records a landing that verifies against its own journal", () => {
    const record = recordRun(IDENTITY, config(), solution.journal, solution.parPropellantRemaining_kg);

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
    const record = recordRun(IDENTITY, config(), padded, solution.parPropellantRemaining_kg);

    expect(record.ticks).toBeLessThan(padded.length);
    expect(decodeJournal(record.journal)).toHaveLength(record.ticks);
    expect(verifyRecord(config(), record).ok).toBe(true);
  });

  it("is reproducible: the same journal always hashes the same", () => {
    const a = recordRun(IDENTITY, config(), solution.journal, 100);
    const b = recordRun(IDENTITY, config(), solution.journal, 100);
    expect(b.finalHash).toBe(a.finalHash);
  });
});

describe("verifyRecord", () => {
  const solution = solveDescent(config());
  const record = recordRun(IDENTITY, config(), solution.journal, solution.parPropellantRemaining_kg);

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
    const solution = solveDescent(config());
    const replay = replayFlight(config(), solution.journal);
    expect(replay.flight.getState().status).toBe("landed");
    expect(replay.ticks).toBe(solution.journal.length);
  });
});
