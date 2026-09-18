/**
 * Small screen-geometry arithmetic, kept out of the scenes.
 *
 * Phaser scenes cannot be unit tested here — they need a canvas — so anything
 * on them that can be got wrong by a number is moved into a function that can
 * be. Both of these exist because of real collisions: a block of text pinned a
 * fixed distance above the bottom of the window runs over the key legend the
 * moment it wraps past a few lines, and a list with a fixed row count runs past
 * the same legend on a short window.
 */

/**
 * Where to put a block of known height so it clears whatever is below it.
 *
 * `preferred` is the tidy position the screen would like, `floor` is the first
 * y the block must not reach, and `minTop` is the highest it may be lifted —
 * usually the bottom of whatever it sits under. A block too tall for the gap
 * is placed at `minTop`, which is the most room there is; the caller has
 * nothing better to offer it than that.
 */
export function fitAbove(
  preferred: number,
  blockHeight: number,
  floor: number,
  minTop: number
): number {
  return Math.max(minTop, Math.min(preferred, floor - blockHeight));
}

/**
 * How many fixed-height rows fit between a list's top and the footer.
 *
 * Never fewer than one: a window too short for a single row still has to draw
 * the selected one, and a list that renders nothing at all looks like a screen
 * that failed to load rather than one that ran out of height.
 */
export function rowsThatFit(
  viewportHeight: number,
  listTop: number,
  rowHeight: number,
  footerGuard: number,
  maxRows: number
): number {
  const available = viewportHeight - footerGuard - listTop;
  const fits = Math.floor(available / rowHeight);
  return Math.max(1, Math.min(maxRows, fits));
}
