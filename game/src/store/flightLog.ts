/**
 * The flight log — every descent you have flown, kept.
 *
 * A record is a few hundred bytes (the journal is run-length encoded text), so
 * eighty of them fit comfortably in localStorage with room to spare. That is
 * the whole reason the log can exist at all: storing trajectories would be
 * megabytes, storing what the pilot did is not.
 *
 * Storage is treated as hostile. It can be absent (a private window, an
 * Electron renderer with storage disabled), it can be full, and it can contain
 * something another tab or an older build wrote. Every one of those cases falls
 * back to an in-memory log rather than throwing, because losing the history is
 * an annoyance and crashing the results screen is not.
 */
import type { FlightRecord } from "@engine/replay/types";
import { RECORD_VERSION } from "@engine/replay/record";
import { journalTicks } from "@engine/replay/journal";
import { hasMission } from "../data/missions";

const STORAGE_KEY = "contact-light.flight-log.v1";

/**
 * How many runs to keep.
 *
 * Old runs are dropped oldest-first. Personal bests are protected from that
 * cull explicitly, so a great flight from last week is never evicted by a
 * string of bad ones today.
 */
export const MAX_ENTRIES = 80;

/** Used whenever real storage is unavailable, so the session still works. */
let memoryLog: FlightRecord[] = [];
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

/**
 * Reject anything that is not recognisably a record.
 *
 * The log is parsed from a string that any browser extension, older build or
 * hand-edit could have touched. A malformed entry that reached the debrief
 * would crash it, so entries are validated on the way in rather than trusted.
 */
function isRecord(value: unknown): value is FlightRecord {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Partial<FlightRecord>;
  if (typeof r.missionId !== "string" || r.missionId.length === 0) return false;
  // Naming a mission this build does not have makes a record unreadable rather
  // than merely old: the log draws every column of a row — name, gear limits,
  // par — from the mission table, and asking for a retired id throws. One such
  // entry used to take the whole flight log screen down, including the delete
  // key that would have removed it.
  if (!hasMission(r.missionId)) return false;
  if (typeof r.journal !== "string") return false;
  if (typeof r.finalHash !== "string" || !/^[0-9a-f]{8}$/.test(r.finalHash)) return false;
  if (typeof r.ticks !== "number" || !Number.isFinite(r.ticks) || r.ticks < 0) return false;
  if (typeof r.version !== "number") return false;
  if (typeof r.outcome !== "object" || r.outcome === null) return false;
  if (typeof r.recordedAt_ms !== "number") return false;

  // A journal whose encoded length disagrees with the claimed tick count would
  // fail verification anyway; catching it here keeps the list honest.
  try {
    return journalTicks(r.journal) === r.ticks;
  } catch {
    return false;
  }
}

function read(): FlightRecord[] {
  const store = storage();
  // A copy, not the array itself: `listRuns` sorts what it is given, and handing
  // out the live log let that sort — and anything else a caller did to the
  // result — reorder and truncate the session's only copy of the history.
  if (!store) return [...memoryLog];

  const raw = store.getItem(STORAGE_KEY);
  if (raw === null) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isRecord);
  } catch {
    // Corrupt JSON: start again rather than leaving the player with a log
    // screen that throws every time they open it.
    store.removeItem(STORAGE_KEY);
    return [];
  }
}

function write(records: readonly FlightRecord[]): void {
  const store = storage();
  if (!store) {
    memoryLog = [...records];
    return;
  }

  try {
    store.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Almost certainly the quota. Halve the log and try once more; if that
    // fails too, keep going in memory for the rest of the session.
    const trimmed = records.slice(0, Math.floor(records.length / 2));
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      storageWorks = false;
      memoryLog = [...records];
    }
  }
}

/** Every stored run, newest first. */
export function listRuns(): FlightRecord[] {
  return read().sort((a, b) => b.recordedAt_ms - a.recordedAt_ms);
}

/** Runs on one mission, newest first. */
export function runsForMission(missionId: string): FlightRecord[] {
  return listRuns().filter((record) => record.missionId === missionId);
}

/**
 * The best run on a mission, or null.
 *
 * Best means highest score; a crash scores zero, so a survived landing always
 * outranks a spectacular failure.
 */
export function bestRunFor(missionId: string): FlightRecord | null {
  let best: FlightRecord | null = null;
  for (const record of runsForMission(missionId)) {
    if (best === null || record.outcome.score > best.outcome.score) best = record;
  }
  return best;
}

/** Store a run. Returns the log as it now stands. */
export function saveRun(record: FlightRecord): FlightRecord[] {
  const kept = [record, ...read()];

  if (kept.length > MAX_ENTRIES) {
    // Protect the best run on each mission from the cull, then drop the oldest
    // of whatever is left.
    const protectedHashes = new Set<string>();
    const bestByMission = new Map<string, FlightRecord>();
    for (const entry of kept) {
      const current = bestByMission.get(entry.missionId);
      if (!current || entry.outcome.score > current.outcome.score) {
        bestByMission.set(entry.missionId, entry);
      }
    }
    for (const entry of bestByMission.values()) protectedHashes.add(entry.finalHash);

    const byAge = [...kept].sort((a, b) => b.recordedAt_ms - a.recordedAt_ms);
    const survivors: FlightRecord[] = [];
    for (const entry of byAge) {
      if (survivors.length < MAX_ENTRIES || protectedHashes.has(entry.finalHash)) {
        survivors.push(entry);
      }
    }
    write(survivors);
    return survivors;
  }

  write(kept);
  return kept;
}

/**
 * Remove one run. Returns true when something was removed.
 *
 * Identified by hash *and* recording time, not the hash alone. The sim is a
 * pure function of (config, inputs), so two separate attempts — different
 * `recordedAt_ms`, two distinct rows in the log — land on the identical tick
 * hash whenever a pilot flies the same mission the same way twice, which is
 * exactly what a motionless tutorial crash does. Matching on `finalHash` by
 * itself used to delete every run that shared it, not just the one the player
 * selected.
 */
export function removeRun(finalHash: string, recordedAt_ms: number): boolean {
  const kept = read();
  const remaining = kept.filter(
    (record) => !(record.finalHash === finalHash && record.recordedAt_ms === recordedAt_ms)
  );
  if (remaining.length === kept.length) return false;
  write(remaining);
  return true;
}

/** Empty the log. */
export function clearLog(): void {
  write([]);
}

/**
 * True when a record was written by this engine build.
 *
 * Older records are still listed — they are the player's history — but they
 * cannot be verified or replayed, and the log screen says so instead of
 * quietly replaying them into a landing that never happened.
 */
export function isReplayable(record: FlightRecord): boolean {
  return record.version === RECORD_VERSION;
}
