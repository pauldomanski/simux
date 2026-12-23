import { macOffsetMs, macZoneWord } from '../../../lib/macClock';



/* ---- HIS TIME ---------------------------------------------------------------------------------------------------- */

/** When each answer was first seen sent on this Mac, by its card's key. Only this run's own sends carry a time: a card
 *  answered before this run says Sent with no clock, rather than a time nobody read. */
const sentAt = new Map<string, number>();

/** The time his answer to this card was first seen sent here, kept from the first sight on; null before it is sent. */
export function sentTimeOf(key: string, sent: boolean, fresh: boolean): number | null {
  if (!sent) return null;
  const known = sentAt.get(key);
  if (known !== undefined) return known;
  if (!fresh) return null;
  const now = Date.now();
  sentAt.set(key, now);
  return now;
}

/** Tests and the picture route only: a send seen at a given time. */
export function rememberSentForTest(key: string, at: number | null): void {
  if (at === null) sentAt.delete(key);
  else sentAt.set(key, at);
}



export function sastClock(ms: number): string {
  const sast = new Date(ms + macOffsetMs(ms));
  return `${String(sast.getUTCHours()).padStart(2, '0')}:${String(sast.getUTCMinutes()).padStart(2, '0')} (${macZoneWord(ms)})`;
}
