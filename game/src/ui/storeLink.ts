/**
 * The persistent "Steam release" line, outside the Phaser canvas.
 *
 * `#more-games` in `index.html` already proves this pattern works: a plain
 * DOM anchor, fixed to a screen corner, drawn once and left alone — it is
 * visible over every scene (Menu, Flight, Result, …) without any scene
 * needing to know it exists. This is the same idea for the paid release:
 * before this module existed, grepping all of `src` for "steam", "buy", or
 * "wishlist" returned nothing — there was no code path anywhere that ever
 * told a free-build player a paid version exists. `ResultScene` adds a
 * second, louder version of the same message right after a landing (the
 * actual value moment); this one is the quiet, always-present version.
 *
 * Text and clickability come from `storeLinks.ts`'s own honest state: with
 * no live Steam URL yet, this renders as plain (non-clickable) status text
 * rather than a link that goes nowhere.
 */
import { steamCallToAction } from "../data/storeLinks";

const ELEMENT_ID = "steam-link";

export function mountStoreLink(doc: Document = document): void {
  const el = doc.getElementById(ELEMENT_ID);
  if (!el) return;

  const cta = steamCallToAction();
  el.textContent = cta.label;

  if (cta.url) {
    const anchor = el as HTMLAnchorElement;
    anchor.href = cta.url;
    anchor.target = "_blank";
    anchor.rel = "noopener";
    anchor.style.cursor = "pointer";
  } else {
    // No live store page yet — keep the element a plain label, not a link
    // that resolves to nothing. `removeAttribute` rather than `href = "#"`,
    // so it never looks clickable (no hand cursor, no underline-on-hover).
    el.removeAttribute("href");
    el.style.cursor = "default";
  }

  el.style.display = "block";
}
