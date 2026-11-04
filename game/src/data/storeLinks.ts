/**
 * Where the paid Steam release lives, once one exists.
 *
 * Same placeholder pattern as `electron/steam/config.js`: nothing here ever
 * pretends a link is live before it is real. `STEAM_URL` stays `null` until
 * the owner finishes Steam Direct and a real Steamworks App ID exists (see
 * `PLAN.md` §7.1/§11.2 and `electron/steam/config.js`) — every caller below
 * treats `null` as "say it's coming, but render no clickable link" rather
 * than guess a `store.steampowered.com/app/...` URL that resolves to
 * nothing. Flip this on by pasting the real URL in once the store page is
 * actually live; nothing else in this module or its callers needs to
 * change.
 *
 * This file is also the one place the honest difference between the free
 * build and the Steam release is written down, so the UI that reads it can
 * never drift into the store-listing copy's old mistake: the free web/itch
 * build runs the exact same achievements system
 * (`game/src/store/achievements.ts`) and the exact same 11-mission campaign
 * (`game/src/data/missions.ts`) as the Steam build — same source, same
 * compiled output, nothing held back. The only thing genuinely exclusive to
 * the paid release right now is a native desktop app (an Electron build
 * with its own Steam library entry, no browser tab, works offline) with
 * cross-machine cloud save once Steam Cloud is wired up
 * (`electron/steam/steamClient.js`) — so that is the only thing the copy
 * below is allowed to sell.
 */
export const STEAM_URL: string | null = null;

/** A single call-to-action: a label to show, and a URL to open on click —
 * or `null` when there is nothing real to send a player to yet. */
export interface StoreCallToAction {
  readonly label: string;
  readonly url: string | null;
}

/**
 * The quiet, always-on version of the Steam call-to-action — one short
 * line, visible on every scene (see `src/ui/storeLink.ts`). Short on
 * purpose, so it never crowds the "more free games" link it sits opposite.
 *
 * Deliberately never mentions achievements, the campaign, or controller
 * support as a reason to buy — this exact free build already has every one
 * of those, so claiming otherwise is the false-exclusivity bug this module
 * exists to stop reintroducing.
 */
export function steamCallToAction(): StoreCallToAction {
  if (STEAM_URL) {
    return { label: "GET THE NATIVE APP ON STEAM →", url: STEAM_URL };
  }
  return {
    label: "Heading to Steam as a native app, cloud saves and all. Steam page not live yet.",
    url: null,
  };
}

/**
 * The louder version, shown once per flight right after a landing (see
 * `ResultScene`) — the actual value moment, per the standing App Store
 * packaging rule ("paywall right after the value moment"). Spells out the
 * one real difference explicitly, specifically so a player who just saw
 * the achievement/campaign content this build already gave them for free
 * never reads this as "pay to unlock what you just did."
 */
export function steamResultPrompt(): StoreCallToAction {
  if (STEAM_URL) {
    return {
      label: "Want this as a native app with cross-machine cloud save? Contact Light is on Steam →",
      url: STEAM_URL,
    };
  }
  return {
    label:
      "Contact Light is heading to Steam as a native desktop app with cross-machine cloud save — the achievements and the full 11-mission campaign you just played are already free, right here, no purchase needed. Steam page not live yet.",
    url: null,
  };
}
