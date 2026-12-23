


import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../store/useStore';
import type { Project } from '../types/estate';
import { projectHost, hostLabel, hostTarget } from '../lib/lanes';
import { ESTATE_HOST, batteryHostsFor, fetchSeatUsage, type Seat, type SeatUsage, type WindowFreshness } from '../lib/seats';
import { isPublicEdition } from '../lib/edition';
import { mergeEstateAccounts } from '../lib/estateAccounts';
import { SEAT_TICK_MS } from '../lib/estateInstruments';
import { heldSeatReading, onSeatReading } from '../lib/seatReadings';
import { SEAT_READ_LATE_RETRY_MS, SEAT_READ_SLOW_MS, seatAnswerKind, type SeatAnswerKind } from '../lib/seatReadLine';
import { sweepCadence } from '../lib/viewVisibility';
import { useTip } from '../lib/tips';
import AccountSwitcher, { type RowTag } from './composer/AccountSwitcher';
import { useEscapeCloses } from './composer/ModelMenu';
import { useBackdropDismiss } from './dialogs/useBackdropDismiss';
import styles from './TopBar.module.css';

/** Where the icon stands, measured at the press; the panel hangs under it,
 *  right aligned, because the icon lives at the top right. */
interface Anchor {
  right: number;
  bottom: number;
}

/** The air the panel keeps to the window edge, the inbox drop's own 14. */
const EDGE_PX = 14;

/** The lane word the read travels under. The chat sheet asks as `dmux`, and
 *  this panel is the same read from the same app, so the meter's reservation
 *  view cannot differ between the two doors. */
const ASK_LANE = 'dmux';

const FAMILIES = ['claude', 'codex'] as const;

/** Each family is a separate feed command. Keep its host with every answer. */
export interface BatteryReading {
  host: string;
  family: string;
  usage: SeatUsage | null;
  failure?: string;
  /** When the figures in `usage` were read (ms), so a failed read can age the last good ones. */
  readAt?: number;
  /** When the read now out was asked (ms); absent while none is out (ask 226e4d). */
  askedAt?: number;
  /** When the stretch with no good answer began (ms): the first ask after the last good answer. Absent once one lands. */
  waitingSince?: number;
  /** How the last read that brought no seats ended (lib/seatReadLine): late (the core's clock, a busy server, a place it
   *  never got) or refused (the meter answered and could not read). Absent once a good answer lands. */
  answered?: SeatAnswerKind;
  /** Ask this host and family again now (the tray's Try again). Absent where the reader does not run. */
  retry?: () => void;
  onChange?: (update: (usage: SeatUsage | null) => SeatUsage | null) => void;
}



export const READ_RETRY_MS = 30_000;
/** THE SWEEP IS NOT HELD BEHIND A READ FOR LONGER THAN THIS. A read is never abandoned: its answer is used whenever it
 *  lands (ask 226e4d). This only lets the next sweep start; a host and family with a read still out is not asked twice.
 *  Above the core's longest budget for one call (wire_gate `BACKGROUND_BUDGET`, 55 s). */
const SWEEP_HOLD_MS = 60_000;
const readingKey = (host: string, family: string): string => JSON.stringify([host, family]);



function hostName(host: string, owners: Record<string, string[]>): string {
  const names = (owners[host] ?? []).filter((name) => Boolean(name));
  return names.length === 1 ? names[0] : hostTarget(host);
}

/** The machine of the agent on screen, or blank with none on screen. */
function onScreenHost(projects: readonly Project[], agentId: string): string {
  const project = projects.find((each) => each.agents.some((agent) => agent.id === agentId));
  return project ? projectHost(project) : '';
}



function agedReading(good: Extract<SeatUsage, { kind: 'seats' }>, at: number, now: number): SeatUsage {
  const since = Math.max(0, Math.floor((now - at) / 60_000));
  const older = <T extends number | null | undefined>(minutes: T): T =>
    (typeof minutes === 'number' && Number.isFinite(minutes) ? minutes + since : minutes) as T;
  const dim = (freshness: WindowFreshness | undefined): WindowFreshness | undefined =>
    freshness === 'live' ? 'stale' : freshness;
  return {
    ...good,
    seats: good.seats.map((seat) => ({
      ...seat, stale: true,
      observedMinutesAgo: older(seat.observedMinutesAgo),
      fiveHourObservedMinutesAgo: older(seat.fiveHourObservedMinutesAgo),
      sevenDayObservedMinutesAgo: older(seat.sevenDayObservedMinutesAgo),
      scopedObservedMinutesAgo: older(seat.scopedObservedMinutesAgo),
      fableObservedMinutesAgo: older(seat.fableObservedMinutesAgo),
      fiveHourFreshness: dim(seat.fiveHourFreshness), sevenDayFreshness: dim(seat.sevenDayFreshness),
      scopedFreshness: dim(seat.scopedFreshness), fableFreshness: dim(seat.fableFreshness),
    })),
  };
}

/** One read per host and family on the existing cadence. Publish each answer
 * immediately so a slow box cannot delay the estate.
 *
 * SLOW IS NOT DEAD (ask 226e4d, 1 Dec 2026). This reader cut each read at 15 s and threw the late answer away, while the
 * foot bar's reader waited for the core's own 20 s clock: on Evals' slowed link the foot bar drew 89% and this tray said
 * the meter did not answer. Now a read is waited for and its answer used whenever it lands; one read per host and family
 * is out at a time; a read the core cut late is asked again within seconds; and any good answer another surface got from
 * the meter (lib/seatReadings) is taken as this one's, with its own time, so every surface draws the same reading. */
export function useBatteryReadings(enabled = true, poll = false): BatteryReading[] {
  

  const hostsKey = useStore((s) => (isPublicEdition()
    ? JSON.stringify(batteryHostsFor(onScreenHost(s.projects, s.agent), s.projects.map(projectHost)))
    : JSON.stringify(['', ...new Set(
      s.projects.map(projectHost).filter(Boolean).sort(),
    )])));
  /* Held as a JSON string like hostsKey above, so the selector stays stable
   * across renders and the effect below re-runs only when the names move. */
  const ownersKey = useStore((s) => {
    const owners: Record<string, string[]> = {};
    for (const project of s.projects) {
      const host = projectHost(project);
      if (!host) continue;
      if (!owners[host]) owners[host] = [];
      owners[host].push(project.name);
    }
    for (const names of Object.values(owners)) names.sort();
    return JSON.stringify(owners);
  });
  const [readings, setReadings] = useState<Record<string, BatteryReading>>({});
  const goodsKept = useRef(new Map<string, { usage: Extract<SeatUsage, { kind: 'seats' }>; at: number }>());
  /** The live effect's way to ask one host and family again now (Try again); null while the reader is off. */
  const askNow = useRef<((host: string, family: string) => void) | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const hosts = JSON.parse(hostsKey) as string[];
    const owners = JSON.parse(ownersKey) as Record<string, string[]>;
    const keys = new Set(hosts.flatMap((host) => FAMILIES.map((family) => readingKey(host, family))));
    setReadings((prior) => Object.fromEntries(Object.entries(prior).filter(([key]) => keys.has(key))));
    let live = true;
    const cancels = new Set<() => void>();
    const retries = new Map<string, ReturnType<typeof setTimeout>>();
    /** The read out now per key, so a host and family is never asked twice at once. */
    const out = new Set<string>();
    /** The start of each key's stretch with no good answer. */
    const since = new Map<string, number>();
    /** Each key's last good answer, unaged, and when it landed: what a late or failed read keeps drawing. Kept across a
     *  close and a reopen of the drop, as the drawn readings are. */
    const goods = goodsKept.current;
    const clearRetry = (key: string): void => {
      const pending = retries.get(key);
      if (pending !== undefined) { clearTimeout(pending); retries.delete(key); }
    };
    /* A GOOD ANSWER, OURS OR ANOTHER SURFACE'S: drawn as it is, with the time it landed, and the stretch ends. */
    const takeGood = (host: string, family: string, usage: Extract<SeatUsage, { kind: 'seats' }>, at: number): void => {
      const key = readingKey(host, family);
      const was = goods.get(key);
      if (was !== undefined && was.at > at) return;
      goods.set(key, { usage, at });
      since.delete(key);
      clearRetry(key);
      const still = out.has(key);
      setReadings((prior) => ({
        ...prior,
        [key]: {
          host, family, usage, readAt: at,
          ...(still && prior[key]?.askedAt !== undefined ? { askedAt: prior[key]?.askedAt } : {}),
        },
      }));
    };
    const read = (host: string, family: string): Promise<void> => {
      const key = readingKey(host, family);
      if (!live || out.has(key)) return Promise.resolve();
      clearRetry(key);
      out.add(key);
      const askedAt = Date.now();
      if (!since.has(key)) since.set(key, askedAt);
      const waitingSince = since.get(key);
      setReadings((prior) => ({
        ...prior, [key]: { ...(prior[key] ?? { host, family, usage: null }), askedAt, waitingSince },
      }));
      return new Promise((resolve) => {
        let released = false;
        const release = (): void => {
          if (released) return;
          released = true;
          clearTimeout(hold);
          cancels.delete(release);
          resolve();
        };
        /* The sweep moves on after SWEEP_HOLD_MS; the read itself is still waited for. */
        const hold = setTimeout(release, SWEEP_HOLD_MS);
        /* A READ PAST THE SLOW LINE IS LATE, NOT LOST: the figures already drawn stay, marked old with their age, until
         * its answer lands (skill status-word-slow-is-not-dead, step 4). This is a mark, never a deadline. */
        const slowMark = setTimeout(() => {
          if (!live || !out.has(key)) return;
          const good = goods.get(key);
          if (good === undefined || good.at >= askedAt) return;
          setReadings((prior) => (prior[key]
            ? { ...prior, [key]: { ...prior[key], usage: agedReading(good.usage, good.at, Date.now()) } } : prior));
        }, SEAT_READ_SLOW_MS);
        const stopMark = (): void => { clearTimeout(slowMark); cancels.delete(stopMark); };
        cancels.add(release);
        cancels.add(stopMark);
        const finish = (result: SeatUsage): void => {
          release();
          stopMark();
          if (!live) return;
          out.delete(key);
          const kind = seatAnswerKind(result);
          if (result.kind === 'seats') {
            takeGood(host, family, result, Date.now());
            return;
          }
          /* Another surface's good answer landed while this read was out: that answer stands, and this miss changes
           * nothing but the read now out. */
          const newer = goods.get(key);
          if (newer !== undefined && newer.at >= askedAt) {
            setReadings((prior) => (prior[key] ? { ...prior, [key]: { ...prior[key], askedAt: undefined } } : prior));
            return;
          }
          /* NO SEATS IN THIS ANSWER. Late (the read did not happen) or refused (the meter said it cannot read): asked
           * again by itself, sooner when late, and every figure this window holds keeps drawing, aged. */
          retries.set(key, setTimeout(() => {
            retries.delete(key);
            if (live) void read(host, family);
          }, kind === 'late' ? SEAT_READ_LATE_RETRY_MS : READ_RETRY_MS));
          const good = goods.get(key) ?? (() => {
            const shared = heldSeatReading(host, family);
            return shared === null ? undefined : { usage: shared.usage, at: shared.at };
          })();
          /* A late read is still being read: it carries no failure sentence, only its aged figures and the tray's line. */
          const failure = kind === 'late' ? undefined
            : host ? `Accounts on ${hostName(host, owners)} are unavailable. Try again.`
              : good !== undefined ? 'SIMUX could not read the account meter. Try again.' : undefined;
          const usage: SeatUsage = good !== undefined ? agedReading(good.usage, good.at, Date.now()) : result;
          setReadings((prior) => ({
            ...prior,
            [key]: {
              host, family, usage, failure, readAt: good?.at,
              waitingSince: since.get(key), answered: kind === 'refused' ? 'refused' : 'late',
            },
          }));
        };
        void fetchSeatUsage(host, ASK_LANE, family).then(finish,
          () => finish({ kind: 'unavailable', detail: 'Account meter unavailable.' }));
      });
    };
    /* ANOTHER SURFACE'S GOOD ANSWER STANDS IN WHILE THIS ONE HAS NONE OR IS WAITING (lib/seatReadings): what landed
     * before this reader started, then every answer as it lands while this reader's own read is out or late. Asked for
     * another lane, it carries the estate's figures, resets and runway, which is all the tray and the top bar draw; a
     * reading this reader got itself is never replaced by another lane's while its own reads answer. */
    const mayTake = (key: string): boolean => since.has(key) || !goods.has(key);
    for (const host of hosts) {
      for (const family of FAMILIES) {
        const shared = heldSeatReading(host, family);
        if (shared !== null && mayTake(readingKey(host, family))) takeGood(host, family, shared.usage, shared.at);
      }
    }
    const stopHearing = onSeatReading((host, family) => {
      const key = readingKey(host, family);
      if (!live || !keys.has(key) || !mayTake(key)) return;
      const shared = heldSeatReading(host, family);
      if (shared !== null) takeGood(host, family, shared.usage, shared.at);
    });
    askNow.current = (host, family) => { void read(host, family); };
    const run = async (): Promise<void> => {
      await Promise.all(hosts.flatMap((host) => FAMILIES.map((family) => read(host, family))));
    };
    const stop = poll ? sweepCadence({ every: SEAT_TICK_MS, run }) : (void run(), () => undefined);
    return () => {
      live = false;
      askNow.current = null;
      stop();
      stopHearing();
      for (const cancel of [...cancels]) cancel();
      for (const pending of retries.values()) clearTimeout(pending);
      retries.clear();
    };
  }, [hostsKey, ownersKey, enabled, poll]);
  return (JSON.parse(hostsKey) as string[]).flatMap((host) => FAMILIES.map((family) => {
    const key = readingKey(host, family);
    return {
      ...(readings[key] ?? { host, family, usage: null }),
      retry: () => askNow.current?.(host, family),
      onChange: (update: (usage: SeatUsage | null) => SeatUsage | null) => setReadings((prior) => {
        const current = prior[key];
        return current ? { ...prior, [key]: { ...current, usage: update(current.usage) } } : prior;
      }),
    };
  }));
}



export function BatteryAccounts({ readings, family, onClose, rowFoot, rowTag }: {
  readings: BatteryReading[]; family: string; onClose: () => void;
  

  rowFoot?: (seat: Seat, family: string) => ReactNode;
  

  rowTag?: RowTag;
}): JSX.Element | null {
  

  const projects = useStore((s) => (isPublicEdition() ? s.projects : null));
  const mergeFor = (each: string) => (projects === null
    ? mergeEstateAccounts(readings, each)
    : mergeEstateAccounts(readings, each, (host) => hostLabel(host, projects)));
  const merged = mergeFor(family);
  const estate = readings.find((reading) => reading.family === family && !reading.host);
  /* ONE NAME COLUMN FOR THE WHOLE DROP, 2026-09-17. The name track is measured from the names a
   * panel draws, and this surface draws one panel PER FAMILY, each of which sees only its own rows
   * by design. Left to themselves the CLAUDE section sized itself to `beta` and the CODEX
   * section to `codex-epsilon`, so the two tables the reader sees as one stopped sharing a
   * column grid. This host is the only place that sees every list, so it measures them all, once,
   * and hands the answer down. Every group is now a MERGED list; the group's own `host` is blank
   * because no section belongs to a host any more. */
  const widthGroups = [...new Set(readings.map((reading) => reading.family))]
    .map((each) => ({
      seats: each === family ? merged.seats : mergeFor(each).seats,
      family: each,
      host: '',
    }));
  

  if (isPublicEdition()) {
    const first = readings.find((reading) => reading.family === family && reading.host.trim() !== '');
    if (!first) return null;
    return (
      <AccountSwitcher key={family} embed host={first.host}
        lane={ASK_LANE} family={family} currentSeat={null} onClose={onClose}
        batteryReading={{
          host: first.host, family, usage: merged.usage,
          failure: first.failure, onChange: first.onChange,
        }}
        widthGroups={widthGroups} />
    );
  }
  return (
    <AccountSwitcher key={family} embed host={ESTATE_HOST}
      lane={ASK_LANE} family={family} currentSeat={null} onClose={onClose}
      batteryReading={{
        host: ESTATE_HOST, family, usage: merged.usage,
        failure: estate?.failure, onChange: estate?.onChange,
      }}
      widthGroups={widthGroups} rowFoot={rowFoot} rowTag={rowTag} />
  );
}

/** The battery mark, drawn and not typed, the cog's own rule: a glyph
 *  character is text to the contrast audit and renders at the text colour of
 *  wherever it lands. Strokes ride currentColor so the recess's hover ink
 *  reaches it. */
function BatteryMark(): JSX.Element {
  return (
    <svg
      className={styles.batteryMark}
      viewBox="0 0 20 12"
      width="15"
      height="9"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="1" y="1.5" width="15" height="9" rx="2.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="17.4" y="4.2" width="2.2" height="3.6" rx="1" fill="currentColor" />
      <rect x="3.4" y="3.9" width="6.4" height="4.2" rx="1" fill="currentColor" />
    </svg>
  );
}

/* THE DROP'S OWN ESCAPE, AND IT IS ARMED ONLY WHILE THERE IS A DROP.
 *
 * It sits under the embedded panels' layers: theirs answer an open reason
 * field or a live reservation first, and their final rung is this same close,
 * so a bare Escape always puts the drop away.
 *
 * IT LIVES IN A CHILD BECAUSE THE ICON OUTLIVES THE PANEL BY HOURS. The arm
 * used to hang off the icon itself, which is mounted for the whole life of
 * the window, so a SHUT panel kept a rung on the app's layer stack and
 * `lib/escapeLayer` spent every Escape the operator meant for the lane: the
 * press was cancelled in the capture phase, so xterm never encoded it and no
 * ESC byte reached the PTY, and `lib/shortcuts` stood its own Escape down as
 * well, because a depth above zero is how this app says a menu is up. Closed
 * UI cannot use the key, so it does not own it.
 *
 * AND IT IS THE FIRST CHILD, WHICH IS THE WHOLE ORDERING. Effects run in tree
 * order, every child's before its parent's, so arming from the icon's own
 * effect at open time would push this rung ON TOP of the two switchers that
 * mount with the drop, and the first press would tear the panel down over a
 * hold reason field the operator was writing in instead of closing the field.
 * Standing ahead of them in the tree is what keeps the nesting the mount-time
 * arm used to give for free.
 */
function DropEscape({ onEscape }: { onEscape: () => void }): null {
  useEscapeCloses(onEscape);
  return null;
}

export default function TopBarBattery(): JSX.Element {
  const tip = useTip();
  const button = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  const readings = useBatteryReadings(anchor !== null);
  const backdrop = useBackdropDismiss(close);

  const openOrClose = (): void => {
    if (anchor !== null) {
      setAnchor(null);
      return;
    }
    const box = button.current?.getBoundingClientRect();
    if (!box) return;
    setAnchor({ right: box.right, bottom: box.bottom });
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.battery}
        data-dmux-battery=""
        aria-label="Every account's usage"
        aria-expanded={anchor !== null}
         
        data-tip={tip('What every account has left, Claude and Codex')}
        onClick={openOrClose}
      >
        <BatteryMark />
      </button>
      {anchor !== null && (
        <div className={styles.batteryVeil} data-bar-battery-veil="" {...backdrop}>
          <DropEscape onEscape={close} />
          <div
            role="dialog"
            aria-label="Every account's usage"
            className={styles.batteryDrop}
            data-bar-battery-drop=""
            style={{
              right: `${Math.max(EDGE_PX, window.innerWidth - anchor.right)}px`,
              top: `${anchor.bottom + 8}px`,
            }}
          >
            {
}
            {FAMILIES.map((family) => (
              <section key={family} aria-label={`${family} accounts`} data-bar-battery-family={family}>
                <BatteryAccounts readings={readings} family={family} onClose={close} />
              </section>
            ))}

          </div>
        </div>
      )}
    </>
  );
}
