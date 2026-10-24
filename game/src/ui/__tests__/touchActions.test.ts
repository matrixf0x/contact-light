/**
 * The touch targets on the flight path.
 *
 * Scenes need Phaser, so the contract is tested here: a phone that can open
 * a mission must be able to fly it, fly it again, and leave, and the back
 * button must name the screen ESC already returns to.
 */
import { briefTouchActions, debriefTouchActions, resultTouchActions } from "../touchActions";

function ids(actions: readonly { id: string }[]): string[] {
  return actions.map((action) => action.id);
}

describe("briefTouchActions", () => {
  it("offers fly before back", () => {
    expect(ids(briefTouchActions("back to mission select"))).toEqual(["fly", "back"]);
  });

  it("uses the caller's back label, uppercased, so the atlas is not sent to the menu", () => {
    expect(briefTouchActions("back to the atlas")[1]?.label).toBe("BACK TO THE ATLAS");
  });

  it("still offers a back button when the label is blank", () => {
    expect(briefTouchActions("   ")[1]?.label).toBe("BACK");
  });
});

describe("resultTouchActions", () => {
  it("offers another flight, the review, and the way out", () => {
    expect(ids(resultTouchActions("back to the casebook"))).toEqual(["again", "review", "back"]);
    expect(resultTouchActions("back to the casebook")[2]?.label).toBe("BACK TO THE CASEBOOK");
  });
});

describe("debriefTouchActions", () => {
  it("offers another flight and a way out", () => {
    expect(ids(debriefTouchActions())).toEqual(["again", "back"]);
  });
});

describe("labels", () => {
  it("are unique, non-empty, and contain no emoji", () => {
    const actions = [
      ...briefTouchActions("back to mission select"),
      ...resultTouchActions("back to mission select"),
      ...debriefTouchActions(),
    ];
    for (const action of actions) {
      expect(action.label.length).toBeGreaterThan(0);
      expect(action.label).not.toMatch(/\p{Extended_Pictographic}/u);
    }
    expect(new Set(ids(briefTouchActions("x"))).size).toBe(2);
    expect(new Set(ids(resultTouchActions("x"))).size).toBe(3);
  });
});
