/**
 * Expedition ids.
 *
 * The decoder is a trust boundary: every string it sees came out of
 * `localStorage`, a shared link or a hand-edit. A throw in here takes the
 * flight log screen down, which is how one bad record used to make the log
 * unopenable — including the key that would have deleted it.
 */
import { decodeExpeditionId, encodeExpeditionId, isExpeditionId, seedTag } from "../identity";

describe("round trip", () => {
  it("survives encode and decode", () => {
    const ref = { bodyId: "titan", vehicleId: "vikram", seed: 123_456_789 };
    const id = encodeExpeditionId(ref);
    expect(id).toBe("xp:titan:vikram:21i3v9");
    expect(decodeExpeditionId(id)).toEqual(ref);
  });

  it("masks a seed to the 32 bits the terrain generator consumes", () => {
    // Without the mask a seed of 2^32 + 7 and a seed of 7 would produce the
    // same ground under two different ids, and one of them would fail
    // verification against its own replay.
    const wide = encodeExpeditionId({ bodyId: "luna", vehicleId: "surveyor", seed: 2 ** 32 + 7 });
    const narrow = encodeExpeditionId({ bodyId: "luna", vehicleId: "surveyor", seed: 7 });
    expect(wide).toBe(narrow);
  });

  it("keeps the whole 32-bit range addressable", () => {
    const ref = { bodyId: "luna", vehicleId: "surveyor", seed: 0xffffffff };
    expect(decodeExpeditionId(encodeExpeditionId(ref))).toEqual(ref);
  });
});

describe("isExpeditionId", () => {
  it("separates expeditions from authored mission ids", () => {
    expect(isExpeditionId("xp:luna:surveyor:1")).toBe(true);
    expect(isExpeditionId("luna-tranquillitatis")).toBe(false);
    expect(isExpeditionId("xperiment")).toBe(false);
    expect(isExpeditionId("")).toBe(false);
  });
});

describe("decodeExpeditionId", () => {
  it("returns null rather than throwing on anything malformed", () => {
    for (const bad of [
      "",
      "luna-tranquillitatis",
      "xp:",
      "xp:luna",
      "xp:luna:surveyor",
      "xp:luna:surveyor:1:2:3",
      "xp::surveyor:1",
      "xp:luna::1",
      "xp:luna:surveyor:",
      "xp:luna:surveyor:zzzzzzzz",
      "xp:luna:surveyor:-1",
      "xp:luna:surveyor:1.5",
      // Upper case is not a base-36 digit here: the encoder only ever emits
      // lower case, so accepting both would give one expedition two ids.
      "xp:luna:surveyor:12ZZZ",
      // The fifth segment is cargo mass: zero, negative and non-numeric are
      // all invalid the same way the seed is.
      "xp:luna:surveyor:1:0",
      "xp:luna:surveyor:1:-5",
      "xp:luna:surveyor:1:zzzzzzz",
    ]) {
      expect(decodeExpeditionId(bad)).toBeNull();
    }
  });

  it("rejects a body this build does not have", () => {
    expect(decodeExpeditionId("xp:tatooine:surveyor:1")).toBeNull();
  });

  it("rejects a vehicle this build does not have", () => {
    expect(decodeExpeditionId("xp:luna:x-wing:1")).toBeNull();
  });

  it("rejects a seed wider than 32 bits rather than silently folding it", () => {
    // Seven base-36 digits reach 78 billion, so the width test has to be on
    // the value and not only on the text length.
    expect(decodeExpeditionId("xp:luna:surveyor:zzzzzzz")).toBeNull();
  });
});

describe("cargo", () => {
  it("round-trips a fifth segment as cargo mass", () => {
    const ref = { bodyId: "mars", vehicleId: "phoenix", seed: 42, cargoMass_kg: 899 };
    const id = encodeExpeditionId(ref);
    expect(id).toBe("xp:mars:phoenix:16:oz");
    expect(decodeExpeditionId(id)).toEqual(ref);
  });

  it("omits the fifth segment for a cargo-free reference", () => {
    const ref = { bodyId: "luna", vehicleId: "surveyor", seed: 4242 };
    expect(encodeExpeditionId(ref)).toBe("xp:luna:surveyor:39u");
    expect(encodeExpeditionId(ref).split(":")).toHaveLength(4);
  });

  it("treats zero and negative cargo mass as cargo-free", () => {
    expect(encodeExpeditionId({ bodyId: "luna", vehicleId: "surveyor", seed: 1, cargoMass_kg: 0 })).toBe(
      "xp:luna:surveyor:1"
    );
    expect(
      encodeExpeditionId({ bodyId: "luna", vehicleId: "surveyor", seed: 1, cargoMass_kg: -10 })
    ).toBe("xp:luna:surveyor:1");
  });
});

describe("seedTag", () => {
  it("is stable for a seed", () => {
    expect(seedTag(99)).toBe(seedTag(99));
  });

  it("is four upper-case base-36 characters", () => {
    for (const seed of [0, 1, 7, 4096, 0xffffffff]) {
      expect(seedTag(seed)).toMatch(/^[0-9A-Z]{4}$/);
    }
  });

  it("does not read as a counter for consecutive seeds", () => {
    // Printing the seed's own digits would name successive re-rolls "0001"
    // and "0002", which reads as an index rather than a place.
    const tags = [1, 2, 3, 4, 5].map(seedTag);
    expect(new Set(tags).size).toBe(5);
    expect(tags.every((tag) => tag.slice(0, 3) === tags[0]!.slice(0, 3))).toBe(false);
  });
});
