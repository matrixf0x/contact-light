/**
 * Contingency ids.
 *
 * `cg:<caseId>`. Unlike an expedition id, nothing is derived from the string —
 * the case is authored, so the id only has to name it. It still needs a prefix
 * of its own, because the flight log stores a mission id and nothing else, and
 * three kinds of mission now share that namespace: the six authored descents,
 * `xp:` expeditions, and these.
 *
 * Decoding validates against the casebook and returns null for anything it
 * does not recognise. A record naming a case a later build dropped has to read
 * as "not in this build" rather than taking the log screen down with it.
 */
import { hasCase } from "./casebook";

/** Distinguishes a contingency from an authored mission or an expedition. */
export const CONTINGENCY_PREFIX = "cg";

const SEPARATOR = ":";

export function encodeContingencyId(caseId: string): string {
  return `${CONTINGENCY_PREFIX}${SEPARATOR}${caseId}`;
}

/** True when an id looks like a contingency, valid or not. */
export function isContingencyId(id: string): boolean {
  return id.startsWith(`${CONTINGENCY_PREFIX}${SEPARATOR}`);
}

/** The case id inside a contingency mission id, or null. */
export function decodeContingencyId(id: string): string | null {
  if (!isContingencyId(id)) return null;

  const parts = id.split(SEPARATOR);
  if (parts.length !== 2) return null;

  const caseId = parts[1] as string;
  if (!hasCase(caseId)) return null;

  return caseId;
}
