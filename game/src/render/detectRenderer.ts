/**
 * detectRenderer — picks the Phaser renderer type at boot.
 *
 * `Phaser.AUTO` is supposed to fall back to Canvas whenever WebGL is
 * unavailable, but that fallback only triggers when `canvas.getContext`
 * returns `null`. Some sandboxed WebGL implementations — notably the iOS
 * Simulator's WKWebView, which runs WebGL through a software/Metal
 * translation layer rather than real GPU hardware — hand back a context
 * object that looks valid (no exception, non-null) but never actually
 * rasterizes anything, so the canvas stays blank forever while Phaser
 * believes WebGL "worked". That exact failure mode is what the
 * 2026-11-12 iPhone 17 Pro Simulator session hit (see plans/lander.md):
 * the game loaded, no console errors, nothing drew.
 *
 * This probe goes one step further than a bare `getContext()` check: it
 * clears a 1x1 WebGL canvas to a known color and reads the pixel back.
 * A context that can create but can't draw fails this round-trip, and we
 * fall back to `Phaser.CANVAS` (a real Canvas2D renderer, always present
 * in a WebView) instead of silently shipping a blank screen.
 */
import Phaser from "phaser";

export type RendererChoice = typeof Phaser.AUTO | typeof Phaser.CANVAS;

const EXPECTED_PIXEL = new Uint8Array([255, 255, 255, 255]);

function webglActuallyRenders(): boolean {
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const gl =
      (canvas.getContext("webgl2") as WebGLRenderingContext | null) ??
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    if (!gl) return false;

    gl.viewport(0, 0, 1, 1);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);

    const loseContext = gl.getExtension("WEBGL_lose_context");
    loseContext?.loseContext();

    return pixel.every((channel, index) => channel === EXPECTED_PIXEL[index]);
  } catch {
    return false;
  } finally {
    canvas?.remove();
  }
}

/**
 * Returns `Phaser.AUTO` (WebGL, falling back to Canvas per Phaser's own
 * rules) when a WebGL context can actually draw, otherwise `Phaser.CANVAS`
 * to skip straight past a WebGL context that creates but cannot render.
 */
export function detectRendererType(): RendererChoice {
  return webglActuallyRenders() ? Phaser.AUTO : Phaser.CANVAS;
}
