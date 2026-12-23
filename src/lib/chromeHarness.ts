/**
 * ONE LANE'S CHROME, DECLARED BY THE BROWSER HARNESS, so the surfaces that can
 * only be drawn over a live lane can be reviewed and MEASURED without one.
 *
 * WHY IT EXISTS. A browser has no PTY: `spawnPty` rejects outside Tauri, no
 * pane ever takes a pty id, nothing is ever published to the veil store, and
 * the dock band therefore draws its honest absences on every page the review
 * harness and `scripts/contrast-audit.mjs` open. That cost this repo a real
 * gate: the band's ULTRACODE caption, which is the whole object of the round
 * that added it, shipped past a green contrast audit because no state that
 * audit walks could put the word on screen (independent read, 2026-08-26).
 *
 * THE PRECEDENT AND ITS RULES, both taken whole from the two fixtures already
 * in this app - `HARNESS_LANES` for presence in App.tsx, and
 * `ATTENTION_HARNESS_KEY` for waiting lanes in lib/attentionSweep:
 *
 *   - THE BRANCH THAT APPLIES IT IS ON THE HARNESS SIDE OF `isTauri()`, so
 *     nothing here can seed a frame in the shipped app. This module is a pure
 *     parser and never applies anything itself; App.tsx is the one caller.
 *   - IT IS A FIXTURE AND NEVER A RECEIPT. What it declares is a frame the
 *     page can draw, not a lane the estate is running, and no absent key is
 *     ever read as a reading: a missing, empty or mangled fixture seeds
 *     nothing at all rather than an empty frame, which would be this app
 *     claiming it looked at a lane and saw none of it.
 *   - IT DECLARES INPUTS THE CONSUMER ACCEPTS, NEVER WHAT THE SURFACE DRAWS.
 *     The fixture carries a statusline row and a declared rule label. Native
 *     `TerminalPane` now publishes null for that label because terminal grid
 *     text cannot prove whether it is a mode or a session name. Every reading
 *     downstream is still the app's own (`statuslineRead` parses the row,
 *     `composedEffort` composes the level, StatusStrip picks the word and its
 *     dress). A fixture that named a caption would prove nothing about the
 *     code that decides one, and this fixture is never native evidence.
 *
 * THE FIXTURE MODELS THE MEASURED PAIR. A lane on ultracode relays the resolved
 * level, so its row says `x-hi` while its rule can carry the word. A frame is
 * therefore two declared fields, and a fixture that put `ultracode` on the row
 * would be a screen no lane has ever printed. Production derivation remains
 * conservative and refuses the free-form rule field.
 */

import { NO_TAIL, type ChromeScan } from './chrome';

/** Where the harness leaves its frame. Read by App.tsx, on the harness side of
 *  `isTauri()`, and by nothing else. */
export const CHROME_HARNESS_KEY = 'dmux.chrome.harness';

/** The pty id a fixture's frame is published under when it names none. It is
 *  spelled like nothing the core hands out, so a fixture frame can never be
 *  mistaken for a lane's own in a store dump. */
export const HARNESS_PTY_ID = 'pty-harness-chrome';

/** How often the harness re-reads its own key. A walk seeds the fixture AFTER
 *  the page has loaded and must not have to reload to be believed, which is
 *  the same reason the attention fixture is re-read on its own cadence. It
 *  costs one localStorage read per beat and stops the moment a frame lands. */
export const CHROME_HARNESS_TICK_MS = 400;

export interface HarnessChrome {
  /** The pty the frame is published for; the same id the harness binds the
   *  band's own pane to, or the band would have no subject to read it from. */
  ptyId: string;
  /** The frame itself, in the shape `publishScan` takes. */
  scan: ChromeScan;
}

/**
 * The fixture's frame, or null for every ordinary page load.
 *
 * Never throws: a mangled fixture is a page with no fixture, never a crashed
 * harness. A frame with no statusline is refused outright, because the row is
 * the only field the band reads a lane's identity from and a frame without one
 * would publish a scan that says a lane is on screen and then names nothing
 * about it.
 */
export function harnessChrome(raw: string | null): HarnessChrome | null {
  if (raw === null || raw.trim() === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const frame = parsed as { statusline?: unknown; mark?: unknown; ptyId?: unknown };
  if (typeof frame.statusline !== 'string' || frame.statusline.trim() === '') return null;
  const mark = typeof frame.mark === 'string' && frame.mark.trim() !== '' ? frame.mark.trim() : null;
  const ptyId = typeof frame.ptyId === 'string' && frame.ptyId.trim() !== ''
    ? frame.ptyId.trim()
    : HARNESS_PTY_ID;
  return {
    ptyId,
    scan: {
      /* A WHOLE READ, which is what `reason: null` means and what makes the
       * mark evidence rather than silence (lib/chrome's `ruleWasRead`). The
       * fixture declares a frame the scanner READ; a refused scan is a
       * different state and would need a different fixture to say so.
       *
       * `composer: 'empty'` rides with it because a whole read proves a
       * composer box, and NO_TAIL's `unknown` is the word for a refusal. A
       * frame cannot honestly claim both. */
      rows: 6,
      statusline: frame.statusline,
      ...NO_TAIL,
      composer: 'empty',
      mark,
      reason: null,
    },
  };
}
