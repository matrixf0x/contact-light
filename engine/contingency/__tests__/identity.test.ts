/**
 * Contingency ids.
 *
 * Three kinds of mission id now share one namespace, and the flight log reads
 * all three out of `localStorage`. The tests that matter are the hostile ones:
 * anything malformed, unknown or written by another build has to come back
 * null instead of throwing, because a throw here takes the log screen down
 * along with the delete key that would have removed the bad entry.
 */
import { decodeExpeditionId } from "../../expedition/identity";
import { CASES } from "../casebook";
import {
  CONTINGENCY_PREFIX,
  decodeContingencyId,
  encodeContingencyId,
  isContingencyId,
} from "../identity";

describe("encodeContingencyId", () => {
  it("round-trips every case in the book", () => {
    for (const entry of CASES) {
      expect(decodeContingencyId(encodeContingencyId(entry.id))).toBe(entry.id);
    }
  });

  it("uses its own prefix", () => {
    expect(encodeContingencyId("x")).toBe(`${CONTINGENCY_PREFIX}:x`);
  });
});

describe("isContingencyId", () => {
  it("recognises the shape without validating the case", () => {
    expect(isContingencyId("cg:anything")).toBe(true);
    expect(isContingencyId("xp:luna:surveyor:1")).toBe(false);
    expect(isContingencyId("luna-tranquillitatis")).toBe(false);
    expect(isContingencyId("")).toBe(false);
  });
});

describe("decodeContingencyId", () => {
  it("rejects a case this build does not have", () => {
    expect(decodeContingencyId("cg:retired-case")).toBeNull();
  });

  it("rejects malformed ids rather than throwing", () => {
    for (const id of ["cg:", "cg", "cg:a:b", "cg::", ":cg:x", "CG:tranquillity-1202"]) {
      expect(decodeContingencyId(id)).toBeNull();
    }
  });

  it("does not collide with the expedition namespace", () => {
    // Both decoders are handed every stored mission id, so each has to say no
    // to the other's ids without a second thought.
    const contingency = encodeContingencyId(CASES[0]!.id);
    expect(decodeExpeditionId(contingency)).toBeNull();
    expect(decodeContingencyId("xp:luna:surveyor:1")).toBeNull();
  });
});
