![Contact Light: flying a lander down to a real landing site](docs/screenshot.jpg)

# Contact Light

Fly a lander down to the surface of a real world, with that world's gravity and air and a real vehicle's mass
and engine. Touch down inside what the landing gear can take, or do not.

```sh
npm install && npm start      # http://localhost:5173
```

## What is inside

- The same inputs give the same flight on every machine: the physics fork replaces the host's `sin`, `cos`,
  `atan2` and `exp` with its own (`physics/src/common/DeterministicMath.ts`), and a script fails if one comes
  back into the flight core (`scripts/check-determinism.cjs`).
- A recorded flight can be proven: it is flown again from its input journal and must reach the same hash
  (`engine/replay/record.ts`).
- Par and the ignition altitude come from a closed-form descent, not from a tuned number
  (`engine/expedition/`).
- The abort boundary is computed every tick from the rocket equation and the vehicle's own thrust
  (`engine/contingency/abort.ts`).
- Bodies with their published gravity, pressure and temperature, each marked measured or modelled
  (`engine/bodies/catalog.ts`); terrain is generated and says so (`engine/terrain/profile.ts`).

The flight core is plain TypeScript with no renderer in it; the screens are Phaser (`game/src/`).

```sh
npm test                 # flight core and game logic
npm run test:physics     # the physics fork
```

## Controls

| Key | Does |
|---|---|
| `W` / up, `S` / down | throttle |
| `A` `D` / left, right | turn |
| `Z`, `X` | full throttle, cut |

Touch screens get buttons.

## Licence

MIT (`LICENSE`). `physics/` is a fork of planck.js, MIT, see `THIRD_PARTY_NOTICES.md`.
