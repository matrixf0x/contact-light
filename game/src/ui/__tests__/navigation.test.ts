/**
 * Back navigation.
 *
 * The rule under test is the one the scenes kept getting wrong by hand: a
 * flight opened from the atlas has to come back to the atlas, and a payload
 * naming a screen this build does not have must not leave ESC wired to a scene
 * key that starts nothing.
 */
import { backLabel, backTarget, type BackTarget } from "../navigation";

const TARGETS: readonly BackTarget[] = ["Menu", "Atlas", "Outfit", "Contingency", "Log"];

describe("backTarget", () => {
  it("keeps every screen the pipeline can be entered from", () => {
    for (const target of TARGETS) {
      expect(backTarget(target)).toBe(target);
    }
  });

  it("falls back to the menu rather than to a scene key that does not exist", () => {
    // A stale payload — or a scene renamed between builds — would otherwise be
    // handed to `scene.start`, which does nothing and reads as a dead ESC.
    expect(backTarget("Nowhere")).toBe("Menu");
    expect(backTarget("")).toBe("Menu");
    expect(backTarget(undefined)).toBe("Menu");
  });

  it("does not accept an inherited property name as a screen", () => {
    expect(backTarget("toString")).toBe("Menu");
    expect(backTarget("constructor")).toBe("Menu");
  });
});

describe("backLabel", () => {
  it("names where ESC goes, for every target", () => {
    for (const target of TARGETS) {
      expect(backLabel(target)).toMatch(/^back to /);
    }
    expect(backLabel("Outfit")).toBe("back to the spacecraft roster");
    expect(backLabel("Atlas")).toBe("back to the atlas");
  });

  it("emits no emoji, like every other line of chrome in the game", () => {
    for (const target of TARGETS) {
      expect(backLabel(target)).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});
