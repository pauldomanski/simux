/* A blank Enter asks the estate waker to start a confirmed sleeper. SIMUX keeps the message until the
 * agent takes input. Earlier builds handed the waker a line of text, so its header still identifies old receipts. */

/** What the lane host's `SL` record says of a sleeping lane (crates/dmux-pty lane_background `BG_SLEEP_BLOCK`). */
export interface LaneSleepWord {
  /** `asleep`: the sleeper runs. `waking`: the waker is booting its agent. `failed`: the waker's boot failed, and the
   *  lane's own heal brings it back (lane-wake.py: the marker is not restored, so lane-autoheal heals it). */
  state: 'asleep' | 'waking' | 'failed';
  /** The pane the lane slept in, from the kit's record; null when the record named none. */
  pane: string | null;
  /** The pane tmux names for the lane now (`=<lane>:`), the one this app's attach types into; null when unread. */
  livePane: string | null;
  /** That pane runs a shell started as the kit's sleeper. */
  sleeper: boolean;
  /** A wake request waits for the waker (`<lane>.wake-request`). */
  request: boolean;
  /** Seconds since the waker last ran, on the lane host's own clock; null when it never ran there. */
  wakerAgeS: number | null;
}

/** A handoff by an earlier build belongs to the waker until a read proves it. */
export type SleepRoad = 'none' | 'nudge' | 'hold' | 'watch';

export function sleepRoad(word: LaneSleepWord | null, o: { handed: boolean; closed: boolean }): SleepRoad {
  if (o.handed) return 'watch';
  if (word === null) return 'none';
  if (!o.closed && word.state === 'asleep' && !word.request && word.sleeper
    && word.pane !== null && word.pane === word.livePane) return 'nudge';
  return 'hold';
}

/** Give a lost Enter one more try after two minutes. */
export const WAKE_RETRY_MS = 2 * 60_000;

/** The waker's own header on the words it pastes (lane-wake.py `paste_typed`, its first sentence). */
export const LANE_WAKE_HEAD = '[lane-wake] This lane was asleep to save server memory and has just been woken.';
/** The hub's header line that xlane-msg.sh puts on top of every paste. */
const CROSS_HEAD = /^\[cross-lane message from [A-Za-z0-9][\w.-]* at \d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d)?Z\]\n/;
const PASTE_ENVELOPE = /^<pasted_content id="[A-Za-z0-9_-]+">\n([\s\S]*)\n<\/pasted_content>$/;

/**
 * THE WORDS TYPED INTO A SLEEPING PANE, out of the row the waker pasted to the woken agent, or null for any other row.
 * The row is the hub's header line, the waker's header paragraph, a blank line, then the typed lines; each typed line
 * comes back trimmed, one per line.
 */
export function laneWakeTypedWords(text: string): string | null {
  let t = text.replace(/\r\n?/g, '\n').trim();
  const envelope = PASTE_ENVELOPE.exec(t);
  if (envelope !== null) t = envelope[1].trim();
  t = t.replace(CROSS_HEAD, '');
  if (!t.startsWith(LANE_WAKE_HEAD)) return null;
  const gap = t.indexOf('\n\n');
  if (gap < 0) return null;
  const words = t.slice(gap + 2).split('\n').map((l) => l.trim()).filter((l) => l !== '').join('\n');
  return words === '' ? null : words;
}

/** Past this long since the wake wait began, a wake that has not come up reads as slow. The kit measured
 *  17 s and about 20 s (28 Nov 2026), and its waker passes every 20 s, so a minute is three of its passes. */
export const WAKE_SLOW_MS = 60_000;
/** THE WAIT FOR A WAKE HAS AN END, and it is the kit's own longest lawful wake: the waker holds a wake up to 600 s while
 *  the server is short of memory (lane-sleep.conf WAKE_FORCE_AFTER_S), its boot may take 200 s (lane-wake.py's heal
 *  timeout), and it goes on trying to paste the typed words for 15 minutes after the wake (`paste_typed`). */
export const WAKE_LIMIT_MS = 15 * 60_000;
/** The waker counts as down when its heartbeat is this old (lane-wake.py `--check`: 120 s, six of its passes). */
export const WAKER_DOWN_S = 120;


export const WAKER_DOWN_AFTER_MS = 90_000;

/** Where a send handed to the waker stands: `handed` (waking), `slow`, `up` (its agent runs, the words not seen yet),
 *  or `never` (the waker is down, or the lane did not come back). */
export type WakePhase = 'handed' | 'slow' | 'up' | 'never';

/** THE ROW'S LINE WHILE A WAKE IS AWAITED, from what the newest reads said: a live session is `up`; a sleep record
 *  whose waker has not run for {@link WAKER_DOWN_S} is `never` once {@link WAKER_DOWN_AFTER_MS} have passed; anything
 *  else is waking, then slow past {@link WAKE_SLOW_MS}. Slow is never dead: only a measured down waker is. */
export function wakePhase(o: { elapsedMs: number; live: boolean; word: LaneSleepWord | null }): WakePhase {
  if (o.live) return 'up';
  const down = o.word !== null && (o.word.wakerAgeS === null || o.word.wakerAgeS > WAKER_DOWN_S);
  if (down && o.elapsedMs >= WAKER_DOWN_AFTER_MS) return 'never';
  return o.elapsedMs >= WAKE_SLOW_MS ? 'slow' : 'handed';
}
