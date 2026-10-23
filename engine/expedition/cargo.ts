/**
 * Cargo — real payloads a vehicle can carry down.
 *
 * PLAN.md §4.2 names "cargo (mass changes the whole flight model)" as one of
 * the campaign's mission types. The flight-model half of that is
 * `sim/vehicles.ts#withCargo`: a payload is extra structural mass, and every
 * caller that already takes a `Vehicle` — the suitability verdict, the
 * closed-form descent, the certifier, the tick loop — accounts for it through
 * the mass term it already reads.
 *
 * This module is the other half: the menu of payloads a player actually
 * picks from. Every mass here is a real published figure for real flown or
 * funded hardware, in keeping with REALISM.md's "real published data only" —
 * there is no invented crate with a made-up weight.
 */

/** One selectable payload. */
export interface CargoPayload {
  readonly id: string;
  readonly name: string;
  /** Non-propellant mass, kg. Zero for "no cargo". */
  readonly mass_kg: number;
  readonly source: string;
  /** One line: what it is and why its mass is what it is. */
  readonly note: string;
}

/** The default selection — a descent-only flight, unchanged from before this mechanic existed. */
export const NO_CARGO: CargoPayload = {
  id: "none",
  name: "No cargo",
  mass_kg: 0,
  source: "",
  note: "Descent only. Nothing riding down but the vehicle itself.",
};

/**
 * The roster, lightest to heaviest.
 *
 * Ordered by mass rather than by mission so cycling through it reads as a
 * single escalating choice — "how much heavier can this vehicle fly down
 * before the numbers stop closing" — on every pairing, not just the one a
 * payload was historically flown with.
 */
export const CARGO_PAYLOADS: readonly CargoPayload[] = [
  NO_CARGO,
  {
    id: "alsep",
    name: "ALSEP science station",
    mass_kg: 169,
    source: "NASA Apollo press kits (Apollo Lunar Surface Experiments Package)",
    note: "A seismometer, a heat-flow probe and a radioisotope generator, racked in the descent stage bay.",
  },
  {
    id: "lrv",
    name: "Lunar Roving Vehicle",
    mass_kg: 210,
    source: "Boeing/NASA Apollo 15-17 press kits",
    note: "Folded flat against the descent stage for the ride down, unfolded on the surface.",
  },
  {
    id: "msl-rover",
    name: "Curiosity-class rover",
    mass_kg: 899,
    source: "NASA/JPL Mars Science Laboratory press kit",
    note: "A rover this heavy is why real Mars landers use a sky crane rather than legs of their own.",
  },
  {
    id: "mars2020-rover",
    name: "Perseverance-class rover",
    mass_kg: 1025,
    source: "NASA/JPL Mars 2020 press kit",
    note: "The heaviest payload in the roster. Only a vehicle with real thrust to spare lifts this down.",
  },
] as const;

const BY_ID: ReadonlyMap<string, CargoPayload> = new Map(CARGO_PAYLOADS.map((c) => [c.id, c]));

/** A payload by id, or `NO_CARGO` for an id this build does not have. */
export function getCargoPayload(id: string): CargoPayload {
  return BY_ID.get(id) ?? NO_CARGO;
}

/** True when the roster has this payload id. */
export function hasCargoPayload(id: string): boolean {
  return BY_ID.has(id);
}

/** The payload whose mass matches exactly, or `NO_CARGO` for zero/unmatched. */
export function cargoPayloadForMass(mass_kg: number | undefined): CargoPayload {
  if (!mass_kg || mass_kg <= 0) return NO_CARGO;
  return CARGO_PAYLOADS.find((c) => c.mass_kg === mass_kg) ?? NO_CARGO;
}
