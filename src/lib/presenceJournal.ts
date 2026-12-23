/* ONE PLAIN LINE for a host listing that failed on its first read and for its re-ask (task 623). It names no host:
 * the journal's own key says it is the presence read. Best effort; a journal that throws must never cost a probe. */
import { noteJournal } from './bootJournal';

export function journalPresence(line: string): void {
  try {
    noteJournal('presence', line.replace(/\s+/g, ' ').trim().slice(0, 200));
  } catch {
    /* Never in the way of the probe. */
  }
}
