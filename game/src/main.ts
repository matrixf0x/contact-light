/**
 * Contact Light — entry point.
 *
 * Built directly on the OSS checkouts in ../oss:
 *   phaser                 game layer (scenes, input, rendering, audio)
 *   planck-deterministic   physics (our fork of planck.js)
 *
 * The simulation itself lives in ../engine and knows nothing about Phaser, so
 * the same tick runs here, in the Electron build for Steam, and under Expo on
 * iOS. This file only wires it to a screen.
 */
import Phaser from "phaser";

import { MenuScene } from "./scenes/MenuScene";
import { FlightScene } from "./scenes/FlightScene";
import { ResultScene } from "./scenes/ResultScene";

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: "game",
  backgroundColor: "#05070c",
  scale: {
    mode: Phaser.Scale.RESIZE,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: "100%",
    height: "100%",
  },
  // No Phaser physics: the flight model is our own deterministic sim running
  // on planck. Phaser draws, listens and sequences scenes. Nothing more.
  scene: [MenuScene, FlightScene, ResultScene],
  render: {
    antialias: true,
    roundPixels: false,
  },
};

new Phaser.Game(config);
