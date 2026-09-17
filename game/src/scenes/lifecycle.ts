/**
 * Scene teardown.
 *
 * Phaser looks up `init`, `preload`, `create` and `update` on a Scene subclass
 * by name, but it does *not* look up `shutdown`: `Phaser.Scenes.Systems.shutdown`
 * only emits the SHUTDOWN event, and nothing in `SceneManager` ever calls a
 * method of that name. A scene that defines `shutdown()` and leaves it at that
 * has written dead code.
 *
 * That matters here more than it would in a scene-per-page app, because Phaser
 * reuses the *same instance* every time a scene is started. Class fields are
 * initialised once, in the constructor, so anything a scene accumulates in
 * `create` is still there on the next visit — while the game objects it refers
 * to have been destroyed by the display list. Reading one of those corpses is
 * how the mission select crashed on the first return from the flight log.
 *
 * So: build in `create`, register the teardown with this, and reset any list
 * `create` fills at the top of `create` as well.
 */
import Phaser from "phaser";

export function teardownOnShutdown(scene: Phaser.Scene, teardown: () => void): void {
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, teardown);
}
