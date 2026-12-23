


import { LOCAL_HOST } from './onboarding/types';
import type { SeatUsage } from './seats';
import { usageReaderMissing } from './usageReaderLacks';

/** The empty state's words (DESIGN.md section 7, "Seats"). */
export const NO_SEATS_LINE = 'No accounts yet. An account is a Claude or Codex sign in.';
export const ADD_SEAT_LABEL = 'ADD ACCOUNT';

/** What a reader that ran says when its machine lists no seat at all. */
const LISTED_NONE = 'the meter listed no accounts';

/**
 * Whether ONE machine's answer says it has no seats.
 *
 * Two answers say so, and nothing else does:
 *  - the reader ran and said in so many words that it listed no accounts,
 *    on any machine;
 *  - the answer PROVES This Mac has no usage reader, or no `python3` to run it
 *    (lib/usageReaderLacks `usageReaderMissing`): a Mac without DMUX's tools
 *    has no seats yet, and saying what a seat is beats a meter failure.
 *
 * A reading still out, a timeout, an unreachable machine, a reader that ran
 * and raised, or a server without the reader is not empty: it is unread, and
 * each surface keeps saying so honestly.
 */
export function machineHasNoSeats(host: string, usage: SeatUsage | null | undefined): boolean {
  if (!usage || usage.kind !== 'unavailable') return false;
  if (usage.detail === LISTED_NONE) return true;
  return host.trim() === LOCAL_HOST && usageReaderMissing(usage);
}

/**
 * Whether a person's machines have no seats at all, in the public edition:
 * the seats tray's question, over every machine's reading.
 *
 * Only a reading from a machine counts: a blank host is no machine there, and
 * the core refuses it before any call. Every machine's reading must be in and
 * each must say it has no seats by `machineHasNoSeats`; a machine that failed
 * to answer is not empty, it is unread, and the tray keeps saying so. No
 * machine at all has no seats.
 */
export function publicSeatsEmpty(readings: readonly { host: string; usage: SeatUsage | null }[]): boolean {
  return readings
    .filter((reading) => reading.host.trim() !== '')
    .every((reading) => machineHasNoSeats(reading.host, reading.usage));
}
