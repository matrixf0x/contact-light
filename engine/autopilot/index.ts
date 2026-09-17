/**
 * Autopilot — the solver that gates missions and sets par.
 *
 * Not an assist the player flies with: a verifier. It proves every mission is
 * landable, produces the propellant figure scores are measured against, and
 * leaves behind a journal the debrief screen replays as a ghost.
 */
export * from "./guidance";
export * from "./solver";
export * from "./suicideBurn";
export * from "./types";
