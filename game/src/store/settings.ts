/**
 * Small persisted player preferences — currently just the mute flag.
 *
 * Same hostile-storage rule as flightLog.ts/achievements.ts: a private
 * window, a storage-disabled Electron renderer, or a full quota must never
 * crash the game, so every read and write falls back to an in-memory value
 * rather than throwing. Split out from flightLog.ts because a preference and
 * a flight record have nothing in common and do not belong behind the same
 * key.
 */

const STORAGE_KEY = "contact-light.muted.v1";

/** Used whenever real storage is unavailable, so the session still works. */
let memoryMuted = false;
let storageWorks = true;

function storage(): Storage | null {
  if (!storageWorks) return null;
  try {
    const candidate = globalThis.localStorage;
    if (!candidate) {
      storageWorks = false;
      return null;
    }
    return candidate;
  } catch {
    // Accessing localStorage itself throws when cookies are blocked.
    storageWorks = false;
    return null;
  }
}

/** Whether the player muted the game on a previous visit. */
export function isMuted(): boolean {
  const store = storage();
  if (!store) return memoryMuted;
  try {
    return store.getItem(STORAGE_KEY) === "1";
  } catch {
    storageWorks = false;
    return memoryMuted;
  }
}

/** Persist the mute flag so it survives a reload — a demo player who mutes
 * once should not have to mute again every time they come back. */
export function setMuted(muted: boolean): void {
  memoryMuted = muted;
  const store = storage();
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, muted ? "1" : "0");
  } catch {
    storageWorks = false;
  }
}
