/**
 * Display formatters.
 *
 * These read out numbers the pilot is judged on, so they have to be exactly as
 * truthful as the simulation is. A clock that can print a sixtieth second is
 * the kind of detail that makes a player distrust the rest of the panel.
 */
import { clock, limitColor, BAD, GOOD, WARN } from "../theme";

describe("clock", () => {
  it("reads as m:ss.s", () => {
    expect(clock(0)).toBe("0:00.0");
    expect(clock(9.44)).toBe("0:09.4");
    expect(clock(42)).toBe("0:42.0");
    expect(clock(61.5)).toBe("1:01.5");
    expect(clock(600)).toBe("10:00.0");
  });

  it("carries a second that rounds up to the next minute", () => {
    // 59.96 s rounds to 60.0 s, which must be 1:00.0 and never 0:60.0.
    expect(clock(59.96)).toBe("1:00.0");
    expect(clock(119.99)).toBe("2:00.0");
  });
});

describe("limitColor", () => {
  it("grades a value against the limit it must stay under", () => {
    expect(limitColor(1, 10)).toBe(GOOD);
    expect(limitColor(8, 10)).toBe(WARN);
    expect(limitColor(11, 10)).toBe(BAD);
    expect(limitColor(-11, 10)).toBe(BAD);
  });
});
