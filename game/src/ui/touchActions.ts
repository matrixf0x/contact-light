/**
 * Touch targets for screens whose only continuation used to be a key.
 *
 * The mission list is tappable, and flight itself already reads a finger as
 * a throttle. The briefing between them listened only for Enter, so a phone
 * that opened a mission could not fly it, and the result screen could not
 * start another run. These lists are the contract those screens draw: every
 * keyboard continuation has a button, and the back label is the one the
 * caller already uses for ESC, so a briefing opened from the atlas does not
 * offer a button that returns to the main menu.
 */

export interface TouchAction {
  readonly id: string;
  readonly label: string;
}

function controlLabel(back: string): string {
  const trimmed = back.trim();
  return (trimmed.length === 0 ? "back" : trimmed).toUpperCase();
}

/** What a finger can press on the briefing. Fly is first: it is the reason the screen exists. */
export function briefTouchActions(back: string): readonly TouchAction[] {
  return [
    { id: "fly", label: "FLY" },
    { id: "back", label: controlLabel(back) },
  ];
}

/** What a finger can press after a landing. */
export function resultTouchActions(back: string): readonly TouchAction[] {
  return [
    { id: "again", label: "FLY AGAIN" },
    { id: "review", label: "REVIEW" },
    { id: "back", label: controlLabel(back) },
  ];
}

/** What a finger can press on the debrief, which otherwise traps a touch player who opened it. */
export function debriefTouchActions(): readonly TouchAction[] {
  return [
    { id: "again", label: "FLY AGAIN" },
    { id: "back", label: "BACK" },
  ];
}
