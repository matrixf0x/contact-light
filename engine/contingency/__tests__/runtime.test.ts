/**
 * The contingency runtime, flown against the real simulation.
 *
 * The test that earns the module its keep is `verifyRecord`: a contingency
 * flight is journalled as the commands the vehicle executed, so a stored run
 * on a faulted descent has to re-simulate to the identical tick hash through
 * exactly the same path a healthy run does. If that ever breaks, contingency
 * runs become a second class of evidence and the leaderboard cannot hold both.
 */
import { recordRun, verifyRecord } from "../../replay/record";
import { Flight, DT, type FlightInput, type FlightState } from "../../sim/flight";
import { getCase } from "../casebook";
import { encodeContingencyId } from "../identity";
import { configForPlan, planContingency } from "../plan";
import { ContingencyRun } from "../runtime";

jest.setTimeout(60_000);

const reset = getCase("reset-cascade");
const stale = getCase("shackleton-stale");
// Phoenix on Mars has thrust to spare, which is what makes it the case to test
// the abort machinery on: a vehicle that cannot climb out cannot show that
// climbing out works.
const sensor = getCase("touchdown-sensor");

interface Flown {
  readonly run: ContingencyRun;
  readonly journal: FlightInput[];
  readonly states: FlightState[];
  readonly final: FlightState;
}

/**
 * Fly a case with a fixed pilot policy.
 *
 * `pilot` is handed the state the simulation is about to advance from and the
 * runtime, so a test can act on the panel exactly as a player would.
 */
function fly(
  entry: Parameters<typeof planContingency>[0],
  pilot: (state: FlightState, run: ContingencyRun) => FlightInput,
  maxTicks = 150 / DT
): Flown {
  const config = configForPlan(planContingency(entry));
  const flight = new Flight(config);
  const run = new ContingencyRun(entry, config.vehicle);
  const journal: FlightInput[] = [];
  const states: FlightState[] = [];

  for (let i = 0; i < maxTicks; i++) {
    const state = flight.getState();
    if (state.status !== "flying" || run.isComplete()) break;
    states.push(state);
    const effective = run.command(pilot(state, run), state);
    journal.push(effective);
    flight.step(effective);
  }

  return { run, journal, states, final: flight.getState() };
}

/**
 * A pilot who throttles bang-bang against a rate that tapers with altitude.
 *
 * Not a good pilot — it makes no attempt at the pad and never touches the
 * attitude channel — but a consistent one, which is what a test of the fault
 * machinery needs.
 */
function descend(state: FlightState): FlightInput {
  const target = Math.min(6, Math.max(1.2, state.altitude_m / 10));
  return { throttle: -state.velocityY_ms > target ? 1 : 0, rotate: 0 };
}

/** Free-fall until the trigger altitude is behind us, then demand everything. */
function fallThenBurn(state: FlightState): FlightInput {
  return { throttle: state.altitude_m <= 200 ? 1 : 0, rotate: 0 };
}

/** Commit to the abort on the first tick and climb. */
function abortNow(state: FlightState, run: ContingencyRun): FlightInput {
  if (!run.abortDeclared()) run.declareAbort(state);
  return { throttle: 1, rotate: 0 };
}

describe("ContingencyRun", () => {
  it("journals commands a replay reproduces exactly", () => {
    const flown = fly(reset, descend);
    const config = configForPlan(planContingency(reset));
    const record = recordRun(
      { missionId: encodeContingencyId(reset.id), recordedAt_ms: 0 },
      config,
      flown.journal,
      100,
      flown.journal.length
    );

    const verification = verifyRecord(config, record);
    expect(verification.reason).toBe("");
    expect(verification.ok).toBe(true);
  });

  it("is deterministic — the same policy produces the same journal twice", () => {
    const first = fly(reset, descend);
    const second = fly(reset, descend);
    expect(second.journal).toEqual(first.journal);
  });

  it("actually takes the engine away during the dropout", () => {
    // The pilot falls to the trigger altitude and then asks for everything the
    // engine has; the case commands it off below 195 m for five seconds.
    const flown = fly(reset, fallThenBurn);

    const dropout = flown.run
      .armedFaults()
      .find((fault) => fault.spec.id === "engine-off");
    expect(dropout).toBeDefined();

    const armedTick = dropout!.armedTick;
    // The journal is indexed by tick because one command is pushed per tick.
    expect(flown.journal[armedTick]!.throttle).toBe(0);
    expect(flown.journal[armedTick + 300]!.throttle).toBe(0);
    // And it comes back: five seconds is 600 ticks at 120 Hz.
    expect(flown.journal[armedTick + 601]!.throttle).toBeGreaterThan(0);
  });

  it("latches the altimeter at the altitude the fault armed on", () => {
    const flown = fly(stale, descend);
    const instruments = flown.run.instruments();
    expect(instruments.staleAltitude_m).not.toBeNull();

    const fault = flown.run.armedFaults().find((f) => f.spec.id === "alt-stale");
    expect(instruments.staleAltitude_m).toBeCloseTo(fault!.armedAltitude_m, 6);
    // The instrument lies; the simulation does not.
    expect(flown.final.altitude_m).toBeLessThan(instruments.staleAltitude_m!);
  });

  it("lights the panel and latches the master alarm until acknowledged", () => {
    let acknowledged = false;
    const flown = fly(stale, (_state, run) => {
      if (!acknowledged && run.annunciator().masterAlarm) {
        run.acknowledgeAlarm();
        acknowledged = true;
      }
      return { throttle: 0.5, rotate: 0 };
    });

    expect(acknowledged).toBe(true);
    expect(flown.run.annunciator().masterAlarm).toBe(false);
    expect(flown.run.annunciator().lights.map((light) => light.id)).toContain("alt-stale");
  });

  it("completes the flight when a declared abort is achieved", () => {
    // Declare immediately and climb: full thrust all the way up.
    const flown = fly(sensor, abortNow);

    expect(flown.run.isComplete()).toBe(true);
    expect(flown.final.status).toBe("flying");
    expect(flown.final.altitude_m).toBeGreaterThanOrEqual(sensor.abort.safeAltitude_m);

    const result = flown.run.result(flown.final);
    expect(result.outcome).toBe("aborted");
    expect(result.abortAchieved).toBe(true);
    expect(result.abortDeclaredTime_s).toBeCloseTo(0, 6);
  });

  it("does not complete a climb that was never declared", () => {
    // Same thirty seconds of full thrust, no declaration. Climbing out of the
    // descent is not an abort unless the pilot called one — otherwise every
    // over-braked landing would read as a saved vehicle.
    const flown = fly(sensor, () => ({ throttle: 1, rotate: 0 }), 30 / DT);
    expect(flown.final.altitude_m).toBeGreaterThan(sensor.abort.safeAltitude_m);
    expect(flown.run.isComplete()).toBe(false);
    expect(flown.run.result(flown.final).outcome).toBe("lost");
  });

  it("refuses a second declaration so the report keeps the first call", () => {
    const flown = fly(sensor, (state, run) => {
      if (state.tick === 10) expect(run.declareAbort(state)).toBe(true);
      if (state.tick === 20) expect(run.declareAbort(state)).toBe(false);
      return { throttle: 1, rotate: 0 };
    });
    expect(flown.run.result(flown.final).abortDeclaredTime_s).toBeCloseTo(10 * DT, 6);
  });

  it("measures a reaction against the command held when the alarm came in", () => {
    const flown = fly(stale, (state, run) => {
      const fault = run.armedFaults().find((f) => f.spec.id === "alt-stale");
      // Hold 0.5 until two seconds after the alarm, then change.
      if (fault && state.tick >= fault.armedTick + 240) {
        return { throttle: 1, rotate: 0 };
      }
      return { throttle: 0.5, rotate: 0 };
    });

    const result = flown.run.result(flown.final);
    expect(result.reactionTime_s).toBeCloseTo(2, 1);
  });

  it("reports the abort picture every tick", () => {
    const flown = fly(reset, descend);
    const capability = flown.run.abortStatus();
    expect(capability).not.toBeNull();
    expect(capability!.requiredDeltaV_ms).toBeGreaterThan(0);
    expect(capability!.availableDeltaV_ms).toBeGreaterThan(0);
  });

  it("grades a landing through the faults", () => {
    const flown = fly(reset, descend);
    const result = flown.run.result(flown.final);
    expect(["clean", "damaged", "lost"]).toContain(result.outcome);
    expect(result.caseId).toBe(reset.id);
    expect(result.faults.length).toBeGreaterThan(0);
    expect(result.headline.length).toBeGreaterThan(0);
  });
});
