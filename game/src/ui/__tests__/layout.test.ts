/**
 * Screen geometry.
 *
 * Both of these are here because a scene got them wrong with a constant. The
 * numbers in the cases below are the real ones: the contingency report's
 * findings block, pinned 200 px above the bottom of the window with the key
 * legend 46 px up, and the atlas list — twelve 38 px rows from y 214.
 */
import { fitAbove, rowsThatFit } from "../layout";

const KEY_HINTS = 46;
const FINDINGS_OFFSET = 200;
const GUTTER = 14;

/** The findings block as the report places it, for a given window height. */
function findingsTop(height: number, blockHeight: number, minTop: number): number {
  return fitAbove(
    height - FINDINGS_OFFSET,
    blockHeight,
    height - KEY_HINTS - GUTTER,
    minTop
  );
}

describe("fitAbove", () => {
  it("leaves a short block exactly where the screen wants it", () => {
    // Four lines of findings on an 800 px window: no reason to move.
    expect(findingsTop(800, 80, 400)).toBe(800 - FINDINGS_OFFSET);
  });

  it("lifts a block that would otherwise run through the key legend", () => {
    // Eleven wrapped lines — an abort called and not achieved, the fault
    // count, the reaction time and the loss note, in a narrow column.
    const top = findingsTop(800, 220, 380);
    expect(top).toBe(800 - KEY_HINTS - GUTTER - 220);
    expect(top + 220).toBeLessThanOrEqual(800 - KEY_HINTS);
  });

  it("never lifts a block over what it sits under", () => {
    // A window with no room at all: the block starts where the flight numbers
    // end rather than being drawn on top of them.
    expect(findingsTop(560, 300, 420)).toBe(420);
  });

  it("is a no-op when the preferred position already clears the floor", () => {
    expect(fitAbove(100, 50, 400, 40)).toBe(100);
  });
});

describe("rowsThatFit", () => {
  it("shows the full list when the window is tall enough", () => {
    expect(rowsThatFit(900, 214, 38, 72, 12)).toBe(12);
  });

  it("drops rows rather than drawing them over the key legend", () => {
    // 700 px: the old fixed twelve put rows eleven and twelve on top of the
    // legend and off the bottom of the canvas.
    const rows = rowsThatFit(700, 214, 38, 72, 12);
    expect(rows).toBeLessThan(12);
    expect(214 + rows * 38).toBeLessThanOrEqual(700 - 72);
  });

  it("always keeps one row, so the screen never renders an empty list", () => {
    expect(rowsThatFit(240, 214, 38, 72, 12)).toBe(1);
    expect(rowsThatFit(0, 214, 38, 72, 12)).toBe(1);
  });

  // The flight log's own geometry: twelve 44 px rows from y 140, with the
  // selected run's description pinned 150 px above the bottom of the window.
  // A fixed twelve reach y 668, so anything shorter than about 790 px drew the
  // last rows through the paragraph describing the run they name.
  describe("the flight log list", () => {
    const LOG_TOP = 140;
    const LOG_ROW = 44;
    const LOG_GUARD = 162;

    it("shows the full twelve on a tall window", () => {
      expect(rowsThatFit(900, LOG_TOP, LOG_ROW, LOG_GUARD, 12)).toBe(12);
    });

    it("drops rows rather than drawing them over the detail paragraph", () => {
      for (const height of [768, 700, 640]) {
        const rows = rowsThatFit(height, LOG_TOP, LOG_ROW, LOG_GUARD, 12);
        expect(rows).toBeLessThan(12);
        expect(LOG_TOP + rows * LOG_ROW).toBeLessThanOrEqual(height - LOG_GUARD);
      }
    });
  });
});
