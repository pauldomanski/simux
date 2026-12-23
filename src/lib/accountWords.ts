


import { spentFor } from './headroom';
import { seatWindowFreshness, type Seat } from './seats';

export const ACCOUNT_WORDS = {
  weekSpent: 'Week spent',
  fiveHoursSpent: 'Five hours spent',
  notPaid: 'Not paid',
  needsSignIn: 'Needs a new sign in',
  readOnly: 'Read only',
  stale: 'Stale',
  unpaid: 'Unpaid',
} as const;

export type AccountWord = typeof ACCOUNT_WORDS[keyof typeof ACCOUNT_WORDS];

/** Every word a usage surface may draw for an account's state. A test holds the surfaces to this list. */
export const ACCOUNT_WORD_LIST: readonly AccountWord[] = Object.values(ACCOUNT_WORDS);

/** The seat's family when the caller has no list family: the row's own stamp. */
const familyOf = (seat: Seat, family?: string): string => family ?? seat.family ?? 'claude';

/** The state the row's own figures and flags decide, WITHOUT a spent window: the switcher draws a spent window in its own
 *  red figure and reset, so a spent row takes no word there. A closed word or null; never a line from a file. */
export function plainHold(seat: Seat, family?: string): AccountWord | null {
  if (seat.status === 'unpaid') return ACCOUNT_WORDS.unpaid;
  if (seatWindowFreshness(seat, '5h') === 'stale' || seatWindowFreshness(seat, '7d') === 'stale') {
    return ACCOUNT_WORDS.stale;
  }
  if (!seat.available && seat.reason && spentFor(familyOf(seat, family), seat.fiveHour, seat.sevenDay) === null) {
    /* Only the KIND of the estate's reason is read here, to choose a word; none of its text is kept. */
    if (/display.only|not routable/i.test(seat.reason)) return ACCOUNT_WORDS.readOnly;
    if (/re-?login|sign.?in|authentication|\bcodex_|\blogin\b/i.test(seat.reason)) return ACCOUNT_WORDS.needsSignIn;
  }
  return null;
}

/** An account's one state word, or null: a spent window first (the week, then five hours), then `plainHold`. */
export function plainState(seat: Seat, family?: string): AccountWord | null {
  if (seat.status !== 'unpaid') {
    const spent = spentFor(familyOf(seat, family), seat.fiveHour, seat.sevenDay);
    if (spent === 'weekly') return ACCOUNT_WORDS.weekSpent;
    if (spent === 'session') return ACCOUNT_WORDS.fiveHoursSpent;
  }
  return plainHold(seat, family);
}
