


import { useEffect, useRef } from 'react';
import { isTauri } from './pty';
import { ATTENTION_TICK_MS, type AttentionRead } from './laneIntel';
import { useStore } from '../store/useStore';
import { askingSeats } from './attention';
import { useLaneNames } from './laneNames';
import { bounceForAsk, newAsks, setAskBadge } from './appBadge';
import { sweepCadence } from './viewVisibility';
import { distinctHosts, type HostKey } from './presence';

/**
 * THE HARNESS'S OWN ASKING LANES, and it is a FIXTURE saying so rather than a
 * sweep answering.
 *
 * There is no estate link in the browser, so `sweepAttention` cannot run there
 * and the banner would be undrawable in the one place its dress is reviewed:
 * the contrast audit and the Playwright walk. `App.tsx` already keeps this
 * precedent for presence (`HARNESS_LANES`), with the rule that matters most
 * kept here too: this branch is on the harness side of `isTauri()`, so nothing
 * may seed an ask in the shipped app.
 *
 * The seed is a JSON array of `{ lane, kind, minutes }` in this key, read once
 * per tick so a walk can add a lane and clear it without reloading. A key that
 * is absent, empty or unparseable seeds nothing, which is every ordinary page
 * load.
 */
export const ATTENTION_HARNESS_KEY = 'dmux.attention.harness';

interface HarnessAsk { lane?: unknown; kind?: unknown; minutes?: unknown; evidence?: unknown }

/** The fixture's asks as markers, or none. Never throws: a mangled fixture is
 *  an empty estate, never a crashed harness. */
export function harnessAttention(raw: string | null, now: number): Record<string, AttentionRead> {
  if (raw === null || raw.trim() === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!Array.isArray(parsed)) return {};
  const lanes: Record<string, AttentionRead> = {};
  for (const entry of parsed as HarnessAsk[]) {
    if (!entry || typeof entry.lane !== 'string' || entry.lane === '') continue;
    const kind = entry.kind === 'question' || entry.kind === 'idle' ? entry.kind : 'permission';
    const minutes = typeof entry.minutes === 'number' && Number.isFinite(entry.minutes)
      ? Math.max(0, entry.minutes) : 4;
    const since = Math.floor(now / 1000) - Math.round(minutes * 60);
    lanes[entry.lane] = {
      kind: 'read',
      lane: entry.lane,
      pid: 0,
      asking: true,
      askKind: kind,
      since,
      at: Math.floor(now / 1000),
      seq: 1,
      source: 'hook',
      evidence: typeof entry.evidence === 'string' ? entry.evidence : '',
    } as AttentionRead;
  }
  return lanes;
}

/**
 * Write the harness's fixture into the feed, through the store's own writer so
 * the version bumps and every subscribed surface hears about it.
 *
 * A PAGE WITH NO FIXTURE WRITES NOTHING AT ALL, and that is the fixture rule
 * rather than a shortcut. Writing `{ kind: 'read', lanes: {} }` for an absent
 * key would be a fixture claiming to be a RECEIPT: it says the estate was
 * asked and answered that nothing is waiting, which no browser page has ever
 * been able to establish. The feed stays `unread`, which is the honest word for
 * a surface that has not asked anything, and it also means this branch cannot
 * clobber a reading some other writer put there.
 */
function seedHarness(): void {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(ATTENTION_HARNESS_KEY);
  } catch {
    /* A page with storage denied is a page with no fixture, not a crash. */
    return;
  }
  if (raw === null || raw.trim() === '') return;
  const now = Date.now();
  useStore.getState().setAttentionFeed({
    kind: 'read', lanes: harnessAttention(raw, now), readAt: now,
  });
}



export function useAttentionSweep(): void {
  useEffect(() => {
    if (!isTauri()) {
      /* THE HARNESS SIDE. The fixture is re-read on the same clock the real
       * sweep runs on, so a walk that writes the key mid-page sees the banner
       * within one tick exactly as the app does. */
      return sweepCadence({
        every: ATTENTION_TICK_MS,
        run: () => { seedHarness(); },
      });
    }
    const failures = new Map<HostKey, number>();
    const sitOut = new Map<HostKey, number>();

    return sweepCadence({
      every: ATTENTION_TICK_MS,
      run: async (reason) => {
        if (reason === 'shown') {
          failures.clear();
          sitOut.clear();
        }
        const watched = distinctHosts(useStore.getState().projects);
        const watching = new Set(watched);
        for (const host of failures.keys()) if (!watching.has(host)) failures.delete(host);
        for (const host of sitOut.keys()) if (!watching.has(host)) sitOut.delete(host);
        const due: HostKey[] = [];
        for (const host of watched) {
          const left = sitOut.get(host) ?? 0;
          if (left > 0) sitOut.set(host, left - 1);
          else due.push(host);
        }
        if (due.length === 0) return;
        await useStore.getState().sweepAttention(due);
        /* The ladder is read off the ANSWER rather than off a thrown error,
         * because this sweep never throws: every failure there is arrives as a
         * named `unavailable`. One tick out, then two, then four, capped at ten
         * (thirty seconds), and any answer at all puts it straight back on the
         * three second clock. */
        const feeds = useStore.getState().attentionFeed;
        for (const host of due) {
          if (feeds[host]?.kind === 'unavailable') {
            const count = (failures.get(host) ?? 0) + 1;
            failures.set(host, count);
            sitOut.set(host, Math.min(2 ** (count - 1), 10));
          } else {
            failures.delete(host);
            sitOut.delete(host);
          }
        }
      },
    });
  }, []);
}




/** THE BOUNCE IS FOR THE WINDOW HE IS NOT LOOKING AT, which is his own
 *  condition ("when I'm off"). A window with the keyboard focus is already
 *  drawing the banner in front of him, and an icon jumping under a window he is
 *  typing in is noise. The BADGE has no such gate: it is a standing count and
 *  it is right whether or not he is here. */
function windowIsAway(): boolean {
  if (typeof document === 'undefined') return true;
  if (document.hidden) return true;
  try {
    return !document.hasFocus();
  } catch {
    return false;
  }
}

/** One ask's identity for the bounce ledger: the lane and the marker's own
 *  monotonic `seq`. See `lib/appBadge.newAsks` for why. */
function askKeys(): string[] {
  return askingSeats().map((seat) => (
    `${seat.host}\u0000${seat.lane}#${seat.marker?.seq ?? 'scan'}`
  ));
}

/**
 * Keep the Dock in step with the estate, for as long as this window is up.
 *
 * THE BADGE IS WRITTEN ON EVERY CHANGE INCLUDING THE ONE THAT CLEARS IT. Rule
 * 5 of the attention law is that no surface holds a stale ask, and the Dock is
 * a surface: when the last marker drops the count goes to zero and the badge is
 * removed. That is why the effect writes unconditionally rather than only when
 * the count is above zero.
 */
export function useAskSignal(): void {
  const version = useStore((s) => s.attentionVersion);
  const namer = useLaneNames();
  const seen = useRef<Set<string>>(new Set());
  useEffect(() => {
    const keys = askKeys();
    void setAskBadge(keys.length);
    const fresh = newAsks(seen.current, keys);
    seen.current = new Set(keys);
    if (fresh.length > 0 && windowIsAway()) void bounceForAsk();
  }, [version, namer]);
}
