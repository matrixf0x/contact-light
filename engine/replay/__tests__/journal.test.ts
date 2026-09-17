/**
 * Journal encoding.
 *
 * The journal is the only thing stored about a flight, so anything it loses is
 * lost for good. These tests are about losslessness and about refusing input
 * that would decode into a flight nobody flew.
 */
import { quantiseThrottle } from "../../mission/util";
import type { FlightInput } from "../../sim/flight";
import {
  decodeInput,
  decodeJournal,
  encodeInput,
  encodeJournal,
  journalTicks,
  MAX_JOURNAL_TICKS,
  THROTTLE_STEPS,
} from "../journal";

function inputs(...pairs: Array<[number, -1 | 0 | 1]>): FlightInput[] {
  return pairs.map(([throttle, rotate]) => ({ throttle, rotate }));
}

describe("encodeInput / decodeInput", () => {
  it("round-trips every representable input", () => {
    for (let step = 0; step <= THROTTLE_STEPS; step++) {
      for (const rotate of [-1, 0, 1] as const) {
        const input: FlightInput = { throttle: step / THROTTLE_STEPS, rotate };
        expect(decodeInput(encodeInput(input))).toEqual(input);
      }
    }
  });

  it("quantises an analogue throttle the same way the simulation does", () => {
    const raw = 0.3141592653589793;
    const symbol = encodeInput({ throttle: raw, rotate: 0 });
    expect(decodeInput(symbol).throttle).toBe(quantiseThrottle(raw));
  });
});

describe("encodeJournal / decodeJournal", () => {
  it("round-trips a journal", () => {
    const journal = inputs([0, 0], [0.5, 0], [0.5, 1], [0.5, 1], [1, -1]);
    expect(decodeJournal(encodeJournal(journal))).toEqual(journal);
  });

  it("round-trips an empty journal", () => {
    expect(encodeJournal([])).toBe("");
    expect(decodeJournal("")).toEqual([]);
  });

  it("does not confuse a base-36 symbol with the repeat marker", () => {
    // Symbol 69 is "1x" in base 36. A marker drawn from the same alphabet made
    // that token unparseable, and 69 is an ordinary mid-range throttle setting.
    const journal = inputs(...new Array(5).fill([23 / THROTTLE_STEPS, 0] as [number, -1 | 0 | 1]));
    expect(decodeJournal(encodeJournal(journal))).toEqual(journal);
  });

  it("collapses the long holds a real descent is made of", () => {
    // Thirty seconds at 120 Hz of one throttle setting is one token.
    const held = inputs(...new Array(3600).fill([0.5, 0] as [number, -1 | 0 | 1]));
    const encoded = encodeJournal(held);
    expect(encoded.split(".").length).toBe(1);
    expect(encoded.length).toBeLessThan(12);
    expect(decodeJournal(encoded)).toHaveLength(3600);
  });

  it("reports tick counts without materialising the inputs", () => {
    const journal = inputs(...new Array(500).fill([1, 0] as [number, -1 | 0 | 1]));
    expect(journalTicks(encodeJournal(journal))).toBe(500);
  });

  it("rejects a malformed token rather than decoding a short flight", () => {
    expect(() => decodeJournal("3.!.5")).toThrow();
    expect(() => decodeJournal("3.*4")).toThrow();
    expect(() => decodeJournal("3.4*5*6")).toThrow();
  });

  it("rejects a symbol outside the input space", () => {
    // 195 is one past the last legal symbol (64 throttle steps × 3 states).
    expect(() => decodeJournal((195).toString(36))).toThrow(/out of range/);
  });

  it("refuses a run count that would exhaust memory", () => {
    const huge = `0*${(MAX_JOURNAL_TICKS + 1).toString(36)}`;
    expect(() => decodeJournal(huge)).toThrow(/exceeds/);
  });
});
