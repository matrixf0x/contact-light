/**
 * The instrument palette.
 *
 * One monospace family and six colours, all of which mean something: green is
 * within limits, amber is approaching one, red is past it. Nothing is
 * decorative and there are no emoji glyphs anywhere in the game — status is
 * carried by colour, weight and vector marks, which render identically on a
 * phone, a 4K monitor and a screenshot.
 */
export const FONT = "ui-monospace, SFMono-Regular, Menlo, monospace";

export const INK = "#e8eef8";
export const DIM = "#7f8b9e";
export const FAINT = "#4a5666";
export const GOOD = "#5fe0a8";
export const WARN = "#ffc94a";
export const BAD = "#ff6b5e";

/** The same values as numbers, for `Phaser.GameObjects.Graphics`. */
export const HEX = {
  ink: 0xe8eef8,
  dim: 0x7f8b9e,
  faint: 0x4a5666,
  good: 0x5fe0a8,
  warn: 0xffc94a,
  bad: 0xff6b5e,
  panel: 0x0c1119,
  grid: 0x1c2532,
  ghost: 0x6f9ad6,
} as const;

/** Colour for a value measured against a limit it must stay under. */
export function limitColor(value: number, limit: number): string {
  const ratio = Math.abs(value) / limit;
  if (ratio > 1) return BAD;
  if (ratio > 0.7) return WARN;
  return GOOD;
}

/** Radians to a display string in degrees. */
export function degrees(radians: number): string {
  return ((radians * 180) / Math.PI).toFixed(1);
}

/**
 * A duration in seconds as m:ss.s, which is how a descent clock reads.
 *
 * Rounded to tenths *before* the minutes are split off. Splitting first and
 * rounding after printed a descent of 59.96 s as "0:60.0", because the seconds
 * field was rounded up past the minute it belonged to.
 */
export function clock(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths - minutes * 600) / 10;
  return `${minutes}:${rest < 10 ? "0" : ""}${rest.toFixed(1)}`;
}

/** A wall-clock timestamp as a short local date, for the flight log. */
export function shortDate(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}
