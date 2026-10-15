/**
 * Recording a flight, and proving a recording is real.
 *
 * `recordRun` turns a finished descent into a `FlightRecord`: the journal, the
 * outcome, and the final tick hash. `verifyRecord` re-flies that journal from
 * the same configuration and checks it lands on the same hash.
 *
 * That second function is the whole point. A score submitted from a client is
 * a claim; a journal that re-simulates to the claimed hash is evidence. The
 * same call runs in the browser (to badge a saved run as verified) and, when
 * the leaderboard Worker lands, on the server against the same engine build.
 */
import { scoreLanding, type LandingGrade } from "../mission/landing";
import { Flight, TICK_HZ, IDLE_INPUT, type FlightConfig, type FlightInput } from "../sim/flight";
import { decodeJournal, encodeJournal } from "./journal";
import { formatHash, hashFlightState, hashString, HASH_SEED } from "./hash";
import type { FlightRecord, RecordVerification, RunOutcome } from "./types";

/**
 * Record format version.
 *
 * Bump this whenever a change to the flight model would make an old journal
 * replay differently. Stored runs at an older version are shown but not
 * verified, which is honest; silently replaying them would produce a landing
 * the pilot never flew.
 */
export const RECORD_VERSION = 1;

/** Longest flight the recorder will run. 180 s is well past any real descent. */
export const MAX_FLIGHT_TICKS = 180 * TICK_HZ;

/** A flight replayed to the end, with everything a record needs. */
export interface ReplayedFlight {
  readonly flight: Flight;
  /** Kept alongside the flight so a summary can reach the gear limits. */
  readonly config: FlightConfig;
  readonly ticks: number;
  readonly hash: number;
  readonly missDistance_m: number;
  readonly propellantUsed_kg: number;
}

/**
 * Fly a fixed input sequence, folding every tick into the hash chain.
 *
 * The chain starts from the mission identity rather than a bare constant, so a
 * journal replayed against the wrong body or vehicle cannot accidentally
 * produce a matching hash.
 */
export function replayFlight(
  config: FlightConfig,
  inputs: readonly FlightInput[],
  maxTicks = MAX_FLIGHT_TICKS
): ReplayedFlight {
  const flight = new Flight(config);

  let hash = hashString(HASH_SEED, `${config.body.id}/${config.vehicle.id}/${config.seed}`);
  let ticks = 0;

  for (let i = 0; i < maxTicks; i++) {
    if (flight.getState().status !== "flying") break;
    flight.step(inputs[i] ?? IDLE_INPUT);
    ticks += 1;
    hash = hashFlightState(hash, flight.getState());
  }

  return {
    flight,
    config,
    ticks,
    hash,
    missDistance_m: flight.distanceFromTarget_m(),
    propellantUsed_kg: flight.propellantUsed_kg(),
  };
}

/**
 * Summarise a replayed flight.
 *
 * `parPropellantRemaining_kg` comes from `engine/expedition/par.ts`, so the
 * score's fuel term measures the pilot against the ideal closed-form descent
 * on this exact mission rather than against a constant that happens to suit
 * Luna.
 */
export function summarise(
  replay: ReplayedFlight,
  parPropellantRemaining_kg: number
): RunOutcome {
  const state = replay.flight.getState();
  const touchdown = state.touchdown;
  const landing = state.landing;

  const grade: LandingGrade | "none" = landing ? landing.grade : "none";
  const tiltError_rad = touchdown
    ? Math.abs(touchdown.tilt_rad - touchdown.slope_rad)
    : 0;

  const score =
    touchdown && landing
      ? scoreLanding(
          landing,
          touchdown,
          replay.config.vehicle.gear,
          state.propellant_kg,
          parPropellantRemaining_kg,
          replay.missDistance_m
        )
      : 0;

  return {
    status: state.status,
    grade,
    time_s: state.time_s,
    propellantUsed_kg: replay.propellantUsed_kg,
    propellantRemaining_kg: state.propellant_kg,
    missDistance_m: replay.missDistance_m,
    verticalSpeed_ms: touchdown ? touchdown.verticalSpeed_ms : 0,
    horizontalSpeed_ms: touchdown ? touchdown.horizontalSpeed_ms : 0,
    tiltError_rad,
    score,
  };
}

/** Identity fields a record carries that the sim itself has no opinion about. */
export interface RecordIdentity {
  readonly missionId: string;
  /** Wall-clock milliseconds. Passed in rather than read, so tests are stable. */
  readonly recordedAt_ms: number;
}

/**
 * Turn a flown input sequence into a storable, verifiable record.
 *
 * `maxTicks` defaults to the recorder's own limit, which is right for a flight
 * that ended by reaching the ground: the replay stops when the simulation does
 * and the journal is the whole descent. It has to be passed explicitly for a
 * flight that ended while the vehicle was still airborne — a contingency abort
 * stops the moment the vehicle is safe — because without it the recorder would
 * fly the journal, run out of inputs, coast the vehicle back down and store a
 * crash the pilot never flew.
 *
 * It only ever *narrows* the budget. A shell that hands over its own journal
 * length does not know how long that journal is: a pilot who nurses the
 * throttle never reaches the ground, and the flight would keep going — and the
 * stored journal keep growing — for as long as the tank lasted. The 180 s
 * ceiling stays the recorder's, exactly as it was before a caller could ask
 * for fewer ticks.
 */
export function recordRun(
  identity: RecordIdentity,
  config: FlightConfig,
  inputs: readonly FlightInput[],
  parPropellantRemaining_kg: number,
  maxTicks = MAX_FLIGHT_TICKS
): FlightRecord {
  const replay = replayFlight(config, inputs, Math.min(maxTicks, MAX_FLIGHT_TICKS));

  // Only the ticks that were actually simulated go in the journal. Inputs past
  // touchdown are noise the shell kept feeding while the scene wound down, and
  // storing them would make the verifier's tick count disagree.
  const flown = inputs.slice(0, replay.ticks);

  return {
    version: RECORD_VERSION,
    missionId: identity.missionId,
    bodyId: config.body.id,
    vehicleId: config.vehicle.id,
    seed: config.seed,
    recordedAt_ms: identity.recordedAt_ms,
    ticks: replay.ticks,
    journal: encodeJournal(flown),
    finalHash: formatHash(replay.hash),
    outcome: summarise(replay, parPropellantRemaining_kg),
  };
}

/**
 * Where a stored outcome and a re-derived one disagree, in one line.
 *
 * Exact comparison, no tolerance. Every field here is a pure function of the
 * final flight state, and the hash chain has already established that the
 * replay reached the same state bit for bit — so on an untampered record from
 * this engine version these numbers are identical, and anything else is a
 * number somebody typed.
 *
 * The score is only checked when the caller supplies par, because the score is
 * the one field that is not derivable from the journal alone.
 *
 * `claimed` is typed as a `RunOutcome` and is not one: it came out of
 * localStorage, or off the wire from a client. A field that is a string, or
 * missing altogether, is a disagreement like any other and has to be
 * *reported* — this is the function that judges hostile input, so it must not
 * be the one that throws on it.
 */
function outcomeDisagreement(
  claimed: RunOutcome,
  actual: RunOutcome,
  checkScore: boolean
): string | null {
  if (claimed.status !== actual.status) {
    return `record says the flight ${claimed.status}, the journal ${actual.status}`;
  }
  if (claimed.grade !== actual.grade) {
    return `record says a ${claimed.grade} landing, the journal lands ${actual.grade}`;
  }

  const numbers: readonly (readonly [string, number, number, number])[] = [
    ["mission time", claimed.time_s, actual.time_s, 2],
    ["propellant used", claimed.propellantUsed_kg, actual.propellantUsed_kg, 2],
    ["propellant left", claimed.propellantRemaining_kg, actual.propellantRemaining_kg, 2],
    ["range from the pad", claimed.missDistance_m, actual.missDistance_m, 2],
    ["touchdown rate", claimed.verticalSpeed_ms, actual.verticalSpeed_ms, 2],
    ["lateral at contact", claimed.horizontalSpeed_ms, actual.horizontalSpeed_ms, 2],
    ["tilt at contact", claimed.tiltError_rad, actual.tiltError_rad, 4],
  ];
  for (const [label, want, got, digits] of numbers) {
    if (typeof want !== "number" || !Object.is(want, got)) {
      return `record says ${label} ${figure(want, digits)}, the journal gives ${got.toFixed(
        digits
      )}`;
    }
  }

  if (checkScore && claimed.score !== actual.score) {
    return `record claims ${figure(claimed.score, 0)} points, the journal scores ${actual.score}`;
  }
  return null;
}

/**
 * A stored number as a failure message should show it.
 *
 * Anything that is not a finite number is printed as it stands rather than
 * sent through `toFixed`, which throws on a string and on `undefined` — both
 * of which a hand-edited record carries, and neither of which may be allowed
 * to take down the screen that is trying to say the record is bad.
 */
function figure(value: number, digits: number): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : String(value);
}

/**
 * Re-fly a record and check it reproduces.
 *
 * Failure modes are reported separately because they mean different things: a
 * version mismatch is the engine's fault and the run is merely unverifiable, a
 * hash mismatch on a current-version record means the journal or the config
 * has been tampered with.
 *
 * The stored outcome is re-derived from the replay and compared, not taken on
 * trust. The hash chain only proves that the journal produces the flight it
 * claims to; every screen in the game — and a leaderboard — reads the *score*
 * and the touchdown numbers off `record.outcome`, so a record with a genuine
 * journal and a hand-edited outcome used to display as VERIFIED with whatever
 * numbers it carried.
 *
 * `parPropellantRemaining_kg` is optional because it is not in the record and
 * not derivable from it: it comes from `engine/expedition/par.ts`, and only a
 * caller that can certify this mission has it. Supply it and the score is
 * checked too, which is the field a submission would be lying about.
 */
export function verifyRecord(
  config: FlightConfig,
  record: FlightRecord,
  parPropellantRemaining_kg?: number
): RecordVerification {
  if (record.version !== RECORD_VERSION) {
    return {
      ok: false,
      reason: `recorded on engine v${record.version}, this build is v${RECORD_VERSION}`,
      expectedHash: record.finalHash,
      actualHash: "",
    };
  }

  if (config.body.id !== record.bodyId || config.vehicle.id !== record.vehicleId) {
    return {
      ok: false,
      reason: `record is ${record.vehicleId} at ${record.bodyId}, config is ${config.vehicle.id} at ${config.body.id}`,
      expectedHash: record.finalHash,
      actualHash: "",
    };
  }

  let inputs: FlightInput[];
  try {
    inputs = decodeJournal(record.journal);
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "journal did not decode",
      expectedHash: record.finalHash,
      actualHash: "",
    };
  }

  // Replay exactly the journal and not one tick more. A record whose flight
  // was still airborne at the end — an abort — would otherwise be coasted on
  // past its last command, and the extra ticks would fail the count check
  // below on a journal that is perfectly good. A journal shorter than the
  // claimed tick count still fails it, which is the case that matters.
  //
  // Still bounded by the recorder's budget: `record` came out of storage, and
  // a journal longer than any flight the recorder would write is not evidence
  // to re-simulate, it is a way to make the log screen sit on a replay loop.
  // Replaying the budget and failing the count check below is the right answer
  // to one, because `recordRun` cannot have produced it.
  const replay = replayFlight(
    { ...config, seed: record.seed },
    inputs,
    Math.min(inputs.length, MAX_FLIGHT_TICKS)
  );
  const actualHash = formatHash(replay.hash);

  if (replay.ticks !== record.ticks) {
    return {
      ok: false,
      reason: `replayed ${replay.ticks} ticks, record claims ${record.ticks}`,
      expectedHash: record.finalHash,
      actualHash,
    };
  }

  if (actualHash !== record.finalHash) {
    return {
      ok: false,
      reason: "tick hashes diverged — journal does not produce this flight",
      expectedHash: record.finalHash,
      actualHash,
    };
  }

  const disagreement = outcomeDisagreement(
    record.outcome,
    summarise(replay, parPropellantRemaining_kg ?? 0),
    parPropellantRemaining_kg !== undefined
  );
  if (disagreement) {
    return {
      ok: false,
      reason: `the journal replays, but the stored result does not match it — ${disagreement}`,
      expectedHash: record.finalHash,
      actualHash,
    };
  }

  return { ok: true, reason: "", expectedHash: record.finalHash, actualHash };
}
