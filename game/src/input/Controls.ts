/**
 * Input, unified across keyboard, gamepad and touch.
 *
 * Produces exactly the FlightInput the simulation takes, so the sim never
 * knows or cares which device the player is using — and a replay recorded on
 * a phone is the same journal as one recorded on a desktop.
 */
import Phaser from "phaser";

import { quantiseThrottle } from "@engine/mission/util";
import type { FlightInput } from "@engine/sim/flight";

/** How fast the keyboard ramps the throttle, per second. */
const KEY_THROTTLE_RATE = 1.4;

export class Controls {
  private readonly scene: Phaser.Scene;
  private readonly keys: Record<string, Phaser.Input.Keyboard.Key>;

  /** Throttle held between frames, so the keyboard behaves like a lever. */
  private throttle = 0;

  /** Touch state: left half of the screen is throttle, right half is attitude. */
  private touchThrottle: number | null = null;
  private touchRotate: -1 | 0 | 1 = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    const keyboard = scene.input.keyboard!;
    this.keys = {
      up: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.W),
      down: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.S),
      left: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A),
      right: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D),
      arrowUp: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.UP),
      arrowDown: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.DOWN),
      arrowLeft: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.LEFT),
      arrowRight: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.RIGHT),
    };

    // Cut and full are commands, not axes: a tap should latch the throttle
    // there and leave it. Polling `isDown` would miss a quick press entirely.
    keyboard.on("keydown-X", () => {
      this.throttle = 0;
    });
    keyboard.on("keydown-Z", () => {
      this.throttle = 1;
    });

    this.bindTouch();
  }

  private bindTouch(): void {
    const update = (pointer: Phaser.Input.Pointer): void => {
      const width = this.scene.scale.width;
      const height = this.scene.scale.height;

      if (pointer.x < width * 0.5) {
        // Left thumb: vertical position on the screen is the throttle lever.
        // Bottom of the travel is cut-off, top is full thrust.
        const fromBottom = 1 - pointer.y / height;
        this.touchThrottle = Phaser.Math.Clamp((fromBottom - 0.1) / 0.8, 0, 1);
      } else {
        // Right thumb: which side of the right half decides the direction.
        this.touchRotate = pointer.x < width * 0.75 ? -1 : 1;
      }
    };

    this.scene.input.on("pointerdown", update);
    this.scene.input.on("pointermove", (pointer: Phaser.Input.Pointer) => {
      if (pointer.isDown) update(pointer);
    });
    this.scene.input.on("pointerup", (pointer: Phaser.Input.Pointer) => {
      if (pointer.x < this.scene.scale.width * 0.5) this.touchThrottle = null;
      else this.touchRotate = 0;
    });
  }

  /** Read the controls for this frame. `dt` is in seconds. */
  read(dt: number): FlightInput {
    const pad = this.scene.input.gamepad?.getPad(0);

    // --- Throttle ---------------------------------------------------------
    // W/S trim the lever up and down; the latched value persists otherwise,
    // which is how a real throttle behaves and stops the player having to
    // hold a key for the whole descent.
    if (this.keys.up!.isDown || this.keys.arrowUp!.isDown) {
      this.throttle = Math.min(1, this.throttle + KEY_THROTTLE_RATE * dt);
    } else if (this.keys.down!.isDown || this.keys.arrowDown!.isDown) {
      this.throttle = Math.max(0, this.throttle - KEY_THROTTLE_RATE * dt);
    }

    let throttle = this.throttle;

    // A gamepad trigger is an absolute lever and overrides the held value.
    if (pad) {
      const trigger = Math.max(pad.buttons[6]?.value ?? 0, pad.buttons[7]?.value ?? 0);
      if (trigger > 0.02) {
        throttle = trigger;
        this.throttle = trigger;
      }
    }

    // Touch is also absolute — the finger position is the lever position.
    if (this.touchThrottle !== null) {
      throttle = this.touchThrottle;
      this.throttle = this.touchThrottle;
    }

    // --- Attitude ---------------------------------------------------------
    let rotate: -1 | 0 | 1 = 0;
    if (this.keys.left!.isDown || this.keys.arrowLeft!.isDown) rotate = -1;
    else if (this.keys.right!.isDown || this.keys.arrowRight!.isDown) rotate = 1;

    if (pad) {
      const stick = pad.leftStick.x;
      if (stick < -0.25) rotate = -1;
      else if (stick > 0.25) rotate = 1;
    }

    if (this.touchRotate !== 0) rotate = this.touchRotate;

    return { throttle: quantiseThrottle(throttle), rotate };
  }

  /** Current lever position, for drawing the throttle gauge. */
  throttlePosition(): number {
    return this.throttle;
  }

  destroy(): void {
    this.scene.input.keyboard?.off("keydown-X");
    this.scene.input.keyboard?.off("keydown-Z");
    this.scene.input.off("pointerdown");
    this.scene.input.off("pointermove");
    this.scene.input.off("pointerup");
  }
}
