/**
 * A flight, sampled — the data behind the debrief.
 *
 * Re-flies a journal and keeps a sample every `stride` ticks plus a marker at
 * every moment worth naming. The debrief screen scrubs through the result, so
 * the sampling has to be dense enough to look continuous and sparse enough to
 * hold in memory for two flights at once (yours and the solver's).
 *
 * At the default stride of 6 a 60-second descent is 1,200 samples, about the
 * width of a laptop screen in pixels. Sampling finer would draw sub-pixel
 * detail nobody can see and double the cost of opening a debrief.
 *
 * The events are the reason this module exists rather than a plain array of
 * states. "You ignited 14 seconds later than par and were still 40 m/s fast at
 * 200 m" is a lesson; a wall of numbers is not.
 */
import { abs } from "../mission/util";
import { Flight, DT, IDLE_INPUT, type FlightConfig, type FlightInput, type FlightState } from "../sim/flight";
import { MAX_FLIGHT_TICKS } from "./record";
import type { FlightEvent, TelemetrySample, TelemetrySeries } from "./types";

/** Default ticks between samples: 20 Hz out of a 120 Hz simulation. */
export const DEFAULT_STRIDE = 6;

/** Thrust below this is engine-off as far as the timeline is concerned. */
const IGNITION_THRUST_N = 1;

export interface TelemetryOptions {
  readonly stride?: number;
  readonly maxTicks?: number;
}

function toSample(state: FlightState): TelemetrySample {
  return {
    tick: state.tick,
    time_s: state.time_s,
    altitude_m: state.altitude_m,
    downrange_m: state.downrange_m,
    verticalSpeed_ms: state.velocityY_ms,
    horizontalSpeed_ms: state.velocityX_ms,
    speed_ms: state.speed_ms,
    angle_rad: state.angle_rad,
    throttle: state.throttle,
    thrust_N: state.thrust_N,
    propellant_kg: state.propellant_kg,
    mass_kg: state.mass_kg,
    gravity_ms2: state.gravity_ms2,
    density_kgm3: state.density_kgm3,
    dynamicPressure_Pa: 0.5 * state.density_kgm3 * state.speed_ms * state.speed_ms,
  };
}

/**
 * Re-fly a journal and reduce it to a sampled series plus a timeline.
 *
 * The flight is re-simulated rather than recorded live because the debrief may
 * be opened days later from a stored journal, and because the solver's ghost
 * has no live run to record from. One code path, both cases.
 */
export function sampleTelemetry(
  config: FlightConfig,
  inputs: readonly FlightInput[],
  options: TelemetryOptions = {}
): TelemetrySeries {
  const stride = Math.max(1, Math.round(options.stride ?? DEFAULT_STRIDE));
  const maxTicks = options.maxTicks ?? MAX_FLIGHT_TICKS;

  const flight = new Flight(config);
  const samples: TelemetrySample[] = [toSample(flight.getState())];
  const events: FlightEvent[] = [];

  const gear = config.vehicle.gear;

  let previous = flight.getState();
  let maxAltitude = previous.altitude_m;
  let maxDescentRate = 0;
  let maxQ = 0;
  let maxQTick = 0;
  let maxQState = previous;
  let peakDescentState = previous;
  let totalImpulse = 0;
  let burning = false;
  let flameoutSeen = false;
  let gearWarningSeen = false;
  let ticks = 0;

  for (let i = 0; i < maxTicks; i++) {
    if (flight.getState().status !== "flying") break;
    flight.step(inputs[i] ?? IDLE_INPUT);
    ticks += 1;
    const state = flight.getState();

    totalImpulse += state.thrust_N * DT;

    const igniting = state.thrust_N > IGNITION_THRUST_N;
    if (igniting !== burning) {
      burning = igniting;
      events.push({
        kind: igniting ? "ignition" : "shutdown",
        tick: state.tick,
        time_s: state.time_s,
        altitude_m: state.altitude_m,
        detail: igniting
          ? `engine to ${(state.throttle * 100).toFixed(0)}% at ${state.altitude_m.toFixed(0)} m`
          : `engine off at ${state.altitude_m.toFixed(0)} m`,
      });
    }

    // Flame-out is the moment the tank empties while the pilot still wants
    // thrust — the single most instructive failure in the game, and invisible
    // in a plain altitude trace because nothing about the curve changes shape
    // until a second later.
    if (!flameoutSeen && state.propellant_kg <= 0 && previous.propellant_kg > 0) {
      flameoutSeen = true;
      events.push({
        kind: "flameout",
        tick: state.tick,
        time_s: state.time_s,
        altitude_m: state.altitude_m,
        detail: `propellant exhausted at ${state.altitude_m.toFixed(0)} m, falling ${abs(
          state.velocityY_ms
        ).toFixed(1)} m/s`,
      });
    }

    const descent = -state.velocityY_ms;
    if (descent > maxDescentRate) {
      maxDescentRate = descent;
      peakDescentState = state;
    }
    if (state.altitude_m > maxAltitude) maxAltitude = state.altitude_m;

    const q = 0.5 * state.density_kgm3 * state.speed_ms * state.speed_ms;
    if (q > maxQ) {
      maxQ = q;
      maxQTick = state.tick;
      maxQState = state;
    }

    // The last chance to notice you are still too fast: below fifty metres,
    // descending faster than the legs are rated for.
    if (
      !gearWarningSeen &&
      state.altitude_m < 50 &&
      state.altitude_m > 0 &&
      descent > gear.maxVerticalSpeed_ms
    ) {
      gearWarningSeen = true;
      events.push({
        kind: "gear-limit",
        tick: state.tick,
        time_s: state.time_s,
        altitude_m: state.altitude_m,
        detail: `${descent.toFixed(1)} m/s at ${state.altitude_m.toFixed(
          0
        )} m — gear rated ${gear.maxVerticalSpeed_ms} m/s`,
      });
    }

    if (state.tick % stride === 0) samples.push(toSample(state));
    previous = state;
  }

  const final = flight.getState();
  // Always keep the last instant, whatever the stride landed on: it is the one
  // sample the debrief is guaranteed to show.
  if (samples[samples.length - 1]?.tick !== final.tick) samples.push(toSample(final));

  if (maxQ > 0) {
    events.push({
      kind: "max-q",
      tick: maxQTick,
      time_s: maxQTick * DT,
      altitude_m: maxQState.altitude_m,
      detail: `peak dynamic pressure ${maxQ.toFixed(0)} Pa at ${maxQState.altitude_m.toFixed(0)} m`,
    });
  }

  if (maxDescentRate > 0) {
    events.push({
      kind: "peak-descent",
      tick: peakDescentState.tick,
      time_s: peakDescentState.time_s,
      altitude_m: peakDescentState.altitude_m,
      detail: `fastest descent ${maxDescentRate.toFixed(1)} m/s at ${peakDescentState.altitude_m.toFixed(
        0
      )} m`,
    });
  }

  if (final.touchdown && final.landing) {
    events.push({
      kind: "touchdown",
      tick: final.tick,
      time_s: final.time_s,
      altitude_m: 0,
      detail:
        final.landing.grade === "crash"
          ? `vehicle lost at ${final.touchdown.verticalSpeed_ms.toFixed(1)} m/s`
          : `${final.landing.grade} landing at ${final.touchdown.verticalSpeed_ms.toFixed(2)} m/s`,
    });
  }

  events.sort((a, b) => a.tick - b.tick);

  return {
    samples,
    events,
    stride,
    ticks,
    duration_s: final.time_s,
    maxAltitude_m: maxAltitude,
    maxDescentRate_ms: maxDescentRate,
    maxDynamicPressure_Pa: maxQ,
    totalImpulse_Ns: totalImpulse,
  };
}

/**
 * The sample at or just before a given tick.
 *
 * Binary search, because the scrubber calls this on every frame while a finger
 * or a mouse is dragging and a linear scan over 1,200 samples twice a frame
 * shows up as jitter on a phone.
 */
export function sampleAtTick(
  series: TelemetrySeries,
  tick: number
): TelemetrySample | null {
  const samples = series.samples;
  if (samples.length === 0) return null;

  let low = 0;
  let high = samples.length - 1;
  if (tick <= (samples[0] as TelemetrySample).tick) return samples[0] as TelemetrySample;
  if (tick >= (samples[high] as TelemetrySample).tick) return samples[high] as TelemetrySample;

  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((samples[mid] as TelemetrySample).tick <= tick) low = mid;
    else high = mid - 1;
  }
  return samples[low] as TelemetrySample;
}

/** Every channel the debrief chart can plot, with its own units and scaling. */
export type TelemetryChannel =
  | "altitude"
  | "verticalSpeed"
  | "throttle"
  | "propellant"
  | "dynamicPressure";

export interface ChannelInfo {
  readonly label: string;
  readonly unit: string;
  readonly read: (sample: TelemetrySample) => number;
  /** True when the channel can go negative and the chart needs a zero line. */
  readonly signed: boolean;
}

export const CHANNELS: Readonly<Record<TelemetryChannel, ChannelInfo>> = {
  altitude: {
    label: "ALTITUDE",
    unit: "m",
    read: (s) => s.altitude_m,
    signed: false,
  },
  verticalSpeed: {
    label: "VERTICAL SPEED",
    unit: "m/s",
    read: (s) => s.verticalSpeed_ms,
    signed: true,
  },
  throttle: {
    label: "THROTTLE",
    unit: "%",
    read: (s) => s.throttle * 100,
    signed: false,
  },
  propellant: {
    label: "PROPELLANT",
    unit: "kg",
    read: (s) => s.propellant_kg,
    signed: false,
  },
  dynamicPressure: {
    label: "DYNAMIC PRESSURE",
    unit: "Pa",
    read: (s) => s.dynamicPressure_Pa,
    signed: false,
  },
};

/** The channels in the order the debrief cycles through them. */
export const CHANNEL_ORDER: readonly TelemetryChannel[] = [
  "altitude",
  "verticalSpeed",
  "throttle",
  "propellant",
  "dynamicPressure",
];

/** Highest and lowest value a channel reaches across one or more series. */
export function channelRange(
  channel: TelemetryChannel,
  series: readonly TelemetrySeries[]
): { readonly min: number; readonly max: number } {
  const read = CHANNELS[channel].read;
  let min = Infinity;
  let max = -Infinity;
  for (const s of series) {
    for (const sample of s.samples) {
      const value = read(sample);
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  // An empty or perfectly flat channel would otherwise divide by zero when the
  // chart maps values to pixels.
  if (!isFinite(min) || !isFinite(max)) return { min: 0, max: 1 };
  if (max - min < 1e-6) return { min: min - 0.5, max: max + 0.5 };
  return { min, max };
}
