/**
 * The input journal — a whole descent in a couple of hundred bytes.
 *
 * The simulation is a pure function of (config, seed, inputs), so a flight does
 * not need to be stored as a trajectory. It needs to be stored as the sequence
 * of things the pilot did, and replayed. That is what makes a leaderboard
 * verifiable: the server re-flies the journal and checks the tick hashes rather
 * than trusting a submitted score.
 *
 * A `FlightInput` has exactly 65 throttle positions (the 1/64 quantisation in
 * `mission/util.ts`) and three attitude states, so one tick fits in a single
 * symbol in 0..194. Descents are long runs of identical input — a pilot holds
 * the lever for seconds at a time — so run-length encoding takes a 7,000-tick
 * flight down to a few hundred characters of plain text that survives
 * localStorage, a URL, a D1 column and a copy-paste into a bug report.
 */
import { quantiseThrottle } from "../mission/util";
import type { FlightInput } from "../sim/flight";

/** Throttle resolution, in steps. Must match `quantiseThrottle`. */
export const THROTTLE_STEPS = 64;

/** Symbols per throttle step: rotate left, hold, right. */
const ROTATE_STATES = 3;

/**
 * Hard ceiling on the ticks a decoder will produce.
 *
 * A journal arrives from localStorage, a share link or a leaderboard POST, so
 * it is untrusted input. Without this a three-character run count could ask for
 * a billion ticks and hang the tab before anything else could reject it.
 */
export const MAX_JOURNAL_TICKS = 200_000;

/**
 * Both delimiters must lie outside the base-36 alphabet.
 *
 * An earlier version used "x" as the repeat marker, which is base-36 digit 33:
 * symbol 69 encodes as "1x", so "1x" repeated three times became "1xx3" and
 * split into three parts. Every journal containing a throttle setting in that
 * band failed to decode, which is to say every real flight.
 */
const SEPARATOR = ".";
const REPEAT = "*";

/** Pack one input into its symbol, 0..194. */
export function encodeInput(input: FlightInput): number {
  const step = Math.round(quantiseThrottle(input.throttle) * THROTTLE_STEPS);
  return step * ROTATE_STATES + (input.rotate + 1);
}

/** Unpack a symbol back into the input that produced it. */
export function decodeInput(symbol: number): FlightInput {
  const step = Math.floor(symbol / ROTATE_STATES);
  const rotate = (symbol % ROTATE_STATES) - 1;
  return {
    throttle: step / THROTTLE_STEPS,
    rotate: rotate as -1 | 0 | 1,
  };
}

/**
 * Encode a journal to text.
 *
 * Format: `<symbol>[*<count>]` per run, base 36, separated by dots. An empty
 * journal encodes to the empty string.
 */
export function encodeJournal(inputs: readonly FlightInput[]): string {
  const tokens: string[] = [];
  let runSymbol = -1;
  let runLength = 0;

  const flush = (): void => {
    if (runLength === 0) return;
    const head = runSymbol.toString(36);
    tokens.push(runLength === 1 ? head : `${head}${REPEAT}${runLength.toString(36)}`);
  };

  for (const input of inputs) {
    const symbol = encodeInput(input);
    if (symbol === runSymbol) {
      runLength += 1;
      continue;
    }
    flush();
    runSymbol = symbol;
    runLength = 1;
  }
  flush();

  return tokens.join(SEPARATOR);
}

/**
 * Decode a journal.
 *
 * Throws on anything malformed rather than silently producing a short flight:
 * a truncated journal that decodes to a plausible-looking prefix would replay
 * as a crash and be indistinguishable from a real one.
 */
export function decodeJournal(encoded: string): FlightInput[] {
  if (encoded.length === 0) return [];

  const maxSymbol = THROTTLE_STEPS * ROTATE_STATES + (ROTATE_STATES - 1);
  const inputs: FlightInput[] = [];

  for (const token of encoded.split(SEPARATOR)) {
    const parts = token.split(REPEAT);
    if (parts.length > 2 || parts[0] === undefined || parts[0].length === 0) {
      throw new Error(`Malformed journal token "${token}"`);
    }

    const symbol = parseBase36(parts[0], token);
    if (symbol > maxSymbol) {
      throw new Error(`Journal symbol ${symbol} is out of range (max ${maxSymbol})`);
    }

    const count = parts.length === 2 ? parseBase36(parts[1] as string, token) : 1;
    if (count < 1) throw new Error(`Journal run length must be positive, got ${count}`);
    if (inputs.length + count > MAX_JOURNAL_TICKS) {
      throw new Error(`Journal exceeds ${MAX_JOURNAL_TICKS} ticks`);
    }

    const input = decodeInput(symbol);
    for (let i = 0; i < count; i++) inputs.push(input);
  }

  return inputs;
}

/** Number of ticks a journal decodes to, without materialising it. */
export function journalTicks(encoded: string): number {
  if (encoded.length === 0) return 0;
  let total = 0;
  for (const token of encoded.split(SEPARATOR)) {
    const parts = token.split(REPEAT);
    total += parts.length === 2 ? parseBase36(parts[1] as string, token) : 1;
  }
  return total;
}

function parseBase36(text: string, token: string): number {
  if (!/^[0-9a-z]+$/.test(text)) {
    throw new Error(`Malformed journal token "${token}"`);
  }
  return parseInt(text, 36);
}
