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
import { AtlasScene } from "./scenes/AtlasScene";
import { OutfitScene } from "./scenes/OutfitScene";
import { BriefScene } from "./scenes/BriefScene";
import { FlightScene } from "./scenes/FlightScene";
import { ResultScene } from "./scenes/ResultScene";
import { DebriefScene } from "./scenes/DebriefScene";
import { LogScene } from "./scenes/LogScene";
import { ContingencyScene } from "./scenes/ContingencyScene";
import { ContingencyReportScene } from "./scenes/ContingencyReportScene";
import { AchievementsScene } from "./scenes/AchievementsScene";
import { mountStoreLink } from "./ui/storeLink";
import { detectRendererType } from "./render/detectRenderer";

const config: Phaser.Types.Core.GameConfig = {
  // Phaser.AUTO picks WebGL and falls back to Canvas only when a WebGL
  // context can't be created at all. Some WebView sandboxes (iOS
  // Simulator's WKWebView chief among them, see src/render/detectRenderer.ts)
  // hand back a context that creates fine but never actually draws, which
  // AUTO can't detect. detectRendererType() probes for that and returns
  // Phaser.CANVAS in that one case, Phaser.AUTO everywhere else — real
  // devices and desktop browsers are unaffected.
  type: detectRendererType(),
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
  // Menu -> Brief -> Flight -> Result -> Debrief, with the flight Log reachable
  // from the menu and the debrief reachable from either end of it. The Atlas
  // and Outfit screens are the second entrance to the same pipeline: they
  // derive a mission from the body catalogue instead of reading an authored
  // one, and hand it to Brief exactly as the menu does. The Contingency board
  // is the third: it goes straight to Flight, because an anomaly case carries
  // its own briefing, and comes back through its own report rather than the
  // result screen — an abort has no touchdown for a result screen to read.
  scene: [
    MenuScene,
    AtlasScene,
    OutfitScene,
    BriefScene,
    FlightScene,
    ResultScene,
    DebriefScene,
    LogScene,
    ContingencyScene,
    ContingencyReportScene,
    AchievementsScene,
  ],
  render: {
    antialias: true,
    roundPixels: false,
  },
};

new Phaser.Game(config);

// Outside the canvas, same pattern as the `#more-games` anchor it sits
// opposite: a tiny bit of DOM the player sees on every scene, no Phaser
// involved. See src/ui/storeLink.ts.
mountStoreLink();
