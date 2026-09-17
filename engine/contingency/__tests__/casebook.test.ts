/**
 * The casebook's integrity.
 *
 * These tests are the standing guard on the content rule this game lives by:
 * every body and every vehicle named here is one the catalogue and the roster
 * actually hold, every case cites the flight it came from, and no fault is
 * specified in a way the effect layer would silently ignore. A case with a
 * `throttle-ceiling` and no ceiling, or a `bias` on a fault that has no
 * direction, would read as a working case and fly as a no-op.
 */
import { getBody, hasBody } from "../../bodies/catalog";
import { getVehicle, hasVehicle, wetMass } from "../../sim/vehicles";
import { CASES, caseVehicle, commandFaultCount, getCase, hasCase } from "../casebook";
import { isCommandFault } from "../faults";

describe("the casebook", () => {
  it("has unique ids", () => {
    const ids = CASES.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("names only bodies and vehicles this build has", () => {
    for (const entry of CASES) {
      expect(hasBody(entry.bodyId)).toBe(true);
      expect(hasVehicle(entry.vehicleId)).toBe(true);
    }
  });

  it("cites a real flight and a source for every case", () => {
    for (const entry of CASES) {
      expect(entry.precedent.length).toBeGreaterThan(80);
      expect(entry.source.length).toBeGreaterThan(10);
    }
  });

  it("gives every fault a unique id inside its case", () => {
    for (const entry of CASES) {
      const ids = entry.faults.map((fault) => fault.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("carries at least one fault per case", () => {
    for (const entry of CASES) {
      expect(entry.faults.length).toBeGreaterThan(0);
    }
  });

  it("specifies a ceiling wherever a fault claims to limit thrust", () => {
    for (const entry of CASES) {
      for (const fault of entry.faults) {
        if (fault.kind !== "throttle-ceiling") continue;
        expect(fault.ceiling).toBeGreaterThan(0);
        expect(fault.ceiling).toBeLessThan(1);
      }
    }
  });

  it("specifies a direction wherever a fault pushes one way", () => {
    for (const entry of CASES) {
      for (const fault of entry.faults) {
        if (fault.kind !== "attitude-jet-stuck" && fault.kind !== "thrust-offset") continue;
        expect([-1, 1]).toContain(fault.bias);
      }
    }
  });

  it("puts the abort altitude above the start, or an abort would be free", () => {
    for (const entry of CASES) {
      expect(entry.abort.safeAltitude_m).toBeGreaterThan(entry.startAltitude_m);
      expect(entry.abort.note.length).toBeGreaterThan(20);
    }
  });

  it("triggers every fault inside the descent it belongs to", () => {
    for (const entry of CASES) {
      for (const fault of entry.faults) {
        if (fault.trigger.kind !== "altitude") continue;
        // A trigger above the start altitude would fire on the first tick and
        // read as a start fault; one at zero would never fire at all.
        expect(fault.trigger.below_m).toBeLessThan(entry.startAltitude_m);
        expect(fault.trigger.below_m).toBeGreaterThan(0);
      }
    }
  });

  it("loads a sane tank on every case", () => {
    for (const entry of CASES) {
      expect(entry.propellantFraction).toBeGreaterThan(0);
      expect(entry.propellantFraction).toBeLessThanOrEqual(1);
    }
  });
});

describe("getCase", () => {
  it("returns the case and lists the known ids when it cannot", () => {
    expect(getCase("tranquillity-1202").name).toBe("Twelve Oh Two");
    expect(() => getCase("nope")).toThrow(/Known ids/);
  });

  it("answers hasCase without throwing for anything at all", () => {
    expect(hasCase("tranquillity-1202")).toBe(true);
    expect(hasCase("")).toBe(false);
    expect(hasCase("../../etc/passwd")).toBe(false);
  });
});

describe("caseVehicle", () => {
  it("hands back the roster vehicle untouched on a full tank", () => {
    const full = CASES.find((entry) => entry.propellantFraction === 1)!;
    expect(caseVehicle(full)).toBe(getVehicle(full.vehicleId));
  });

  it("derates the tank without changing the vehicle's identity", () => {
    const light = CASES.find((entry) => entry.propellantFraction < 1)!;
    const vehicle = caseVehicle(light);
    const roster = getVehicle(light.vehicleId);

    // The id has to survive, or a record written on this case fails
    // verification against the roster it names.
    expect(vehicle.id).toBe(roster.id);
    expect(vehicle.dryMass_kg).toBe(roster.dryMass_kg);
    expect(vehicle.maxThrust_N).toBe(roster.maxThrust_N);
    expect(vehicle.propellantMass_kg).toBeCloseTo(
      roster.propellantMass_kg * light.propellantFraction,
      6
    );
    expect(wetMass(vehicle)).toBeLessThan(wetMass(roster));
  });

  it("leaves every case able to hold itself up on its own world", () => {
    // Not a difficulty statement — a case whose vehicle cannot out-thrust its
    // own weight is not hard, it is a scripted crash.
    for (const entry of CASES) {
      const vehicle = caseVehicle(entry);
      const weight = wetMass(vehicle) * getBody(entry.bodyId).surfaceGravity_ms2;
      expect(vehicle.maxThrust_N).toBeGreaterThan(weight);
    }
  });
});

describe("commandFaultCount", () => {
  it("counts only the faults that change what the vehicle does", () => {
    for (const entry of CASES) {
      expect(commandFaultCount(entry)).toBe(
        entry.faults.filter((fault) => isCommandFault(fault.kind)).length
      );
    }
  });

  it("finds at least one case that is nothing but bad instruments", () => {
    expect(CASES.some((entry) => commandFaultCount(entry) === 0)).toBe(true);
  });
});
