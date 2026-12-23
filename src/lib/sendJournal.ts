

import { noteBoot } from './bootJournal';

/** One line, for the send of `id` to `lane`. Never throws. */
export function journalSend(lane: string, line: string): void {
  try {
    noteBoot(`send:${lane}`, line.replace(/\s+/g, ' ').trim().slice(0, 240));
  } catch {
    /* A journal that throws must never cost the send. */
  }
}

/** An error as one short line of words. */
export function errorWords(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return typeof error === 'string' ? error : 'no error was given';
}
