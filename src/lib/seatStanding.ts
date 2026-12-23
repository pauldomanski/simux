


import { bindingLeft, meteredWindows, spentFor } from './headroom';
import { seatWindow, seatWindowFreshness, type Seat } from './seats';

export type Standing = 'room' | 'low' | 'walled' | 'unread';

/** Under this many percent left, an account's own figure is drawn as low. */
export const LOW_LINE = 15;

export interface SeatStanding {
  standing: Standing;
  /** The tightest window's percent left over the windows this family meters, or null unread. */
  left: number | null;
  /** When the provider said a spent window resets, epoch SECONDS, or null when it said nothing. */
  backAt: number | null;
  

  backWindow: '5h' | '7d' | null;
}

/**
 * One seat's standing. `family` is the list's family, which decides the windows it has.
 *
 * Only a current reading says how much is left: a figure marked stale was true when it was taken and says nothing
 * about now. A window the provider reported spent stays spent until the time the provider gave, and after that time
 * it is simply unread until the next reading.
 */
export function seatStanding(seat: Seat, family: string = seat.family ?? 'claude', nowMs?: number): SeatStanding {
  const has = meteredWindows(family).filter((key) => key === '5h' || key === '7d');
  const left = bindingLeft(has.map((key) => seatWindow(seat, key)));
  const spent = spentFor(family, seat.fiveHour, seat.sevenDay);
  if (spent !== null) {
    const backWindow = spent === 'weekly' ? '7d' : '5h';
    const reset = seat.resets?.[backWindow];
    const backAt = reset ? reset.at : null;
    if (backAt === null || nowMs === undefined || backAt * 1000 > nowMs) {
      return { standing: 'walled', left, backAt, backWindow };
    }
    return { standing: 'unread', left, backAt: null, backWindow: null };
  }
  const current = has.every((key) => seatWindowFreshness(seat, key) === 'live' && seatWindow(seat, key) !== null);
  if (left === null || !current) return { standing: 'unread', left, backAt: null, backWindow: null };
  return { standing: left < LOW_LINE ? 'low' : 'room', left, backAt: null, backWindow: null };
}

/** The words each standing is said in, on a row's mark and its accessible name. */
export function standingWord(standing: Standing): string {
  switch (standing) {
    case 'room': return 'Usage left';
    case 'low': return `Under ${LOW_LINE} percent left`;
    case 'walled': return 'Usage limit reached';
    default: return 'No current reading';
  }
}

/** The tray's one line while no account has a reading yet, or null once any account in the lists has one. */
export function noReadingLine(
  lists: ReadonlyArray<{ family: string; seats: readonly Seat[] }>,
  nowMs: number,
): string | null {
  const read = lists.some(({ family, seats }) => seats.some((seat) => seatStanding(seat, family, nowMs).standing !== 'unread'));
  return read ? null : 'No account has a reading yet.';
}

/** The one sentence for homes a host carries with no reading, or null when there are none. */
export function unreadHomesLine(unread: ReadonlyArray<{ carrier: string; names: readonly string[] }>): string | null {
  const byCarrier = new Map<string, Set<string>>();
  for (const { carrier, names: homes } of unread) {
    const set = byCarrier.get(carrier) ?? new Set<string>();
    for (const home of homes) set.add(home);
    byCarrier.set(carrier, set);
  }
  const said = [...byCarrier].filter(([, homes]) => homes.size > 0)
    .map(([carrier, homes]) => `${homes.size} account ${homes.size === 1 ? 'home' : 'homes'} on ${carrier} ${homes.size === 1 ? 'has' : 'have'} no reading yet.`);
  return said.length ? said.join(' ') : null;
}
