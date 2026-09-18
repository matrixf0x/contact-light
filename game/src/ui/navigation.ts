/**
 * Where backing out of a screen goes, and what the key legend calls it.
 *
 * The game has three entrances to the same flight pipeline — mission select,
 * the atlas by way of the spacecraft roster, and the contingency board — and
 * everything downstream of the briefing used to forget which one it came
 * through. Backing out of a derived descent dropped the player on the main
 * menu, two keypresses from the world they were looking at.
 *
 * So the entrance travels with the mission, as a scene key. It is kept in this
 * module rather than in a scene because it is shared by four of them, and
 * because a bare string arriving from a scene payload has to be checked before
 * it is handed to `scene.start`: an unknown key starts nothing at all, and the
 * screen would appear to have a dead ESC.
 */

/** A screen that can be returned to with no payload of its own. */
export type BackTarget = "Menu" | "Atlas" | "Outfit" | "Contingency" | "Log";

const LABELS: Readonly<Record<BackTarget, string>> = {
  Menu: "back to mission select",
  Atlas: "back to the atlas",
  Outfit: "back to the spacecraft roster",
  Contingency: "back to the casebook",
  Log: "back to the flight log",
};

const TARGETS = Object.keys(LABELS) as readonly BackTarget[];

/**
 * Resolve a `returnTo` from a scene payload.
 *
 * Anything this build does not recognise falls back to the menu, which is
 * always reachable and always there — the alternative is `scene.start` on a
 * key with no scene behind it, which leaves the player on a screen whose ESC
 * does nothing.
 */
export function backTarget(value: string | undefined): BackTarget {
  return value !== undefined && (TARGETS as readonly string[]).includes(value)
    ? (value as BackTarget)
    : "Menu";
}

/** What ESC should say it will do. */
export function backLabel(target: BackTarget): string {
  return LABELS[target];
}
