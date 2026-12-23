/* Offer choices stay local until the shared reply box files them with the note. */
import { useEffect, useState } from 'react';
import type { ReplyTarget } from '../components/inbox/AskCard';

/** The two answers an offer takes. */
export type OfferWord = 'Yes' | 'Not now';

/** Where his answer to one offer stands: not yet given or filed. */
export type OfferState = 'ask' | 'said';

/** Answers that were filed, by note and filing. */
const saidWords = new Map<string, OfferWord>();
/** The choice stays local until Send files it with the note. */
const pickedWords = new Map<string, OfferWord>();
const answerNotes = new Map<string, string>();
/** Every mounted offer listens here, so a press that settles while its line is folded still reaches the line that
 *  mounts again. */
const listeners = new Set<() => void>();
function notify(): void { listeners.forEach((listen) => { listen(); }); }

function offerKey(target: ReplyTarget): string {
  return `${target.host}\u0000${target.id}\u0000${target.generation ?? ''}`;
}

/** Forget every answer held in memory. Tests only. */
export function resetOfferAnswersForTest(): void {
  saidWords.clear();
  pickedWords.clear();
  answerNotes.clear();
}

/** Shared pick and filed answer for this note and filing. */
export function useOfferAnswer(target: ReplyTarget): {
  state: OfferState;
  word: OfferWord | null;
  picked: OfferWord | null;
  note: string | null;
  pick: (word: OfferWord | null) => void;
  settle: (word: OfferWord, note: string) => void;
} {
  const key = offerKey(target);
  const read = (): { state: OfferState; word: OfferWord | null; picked: OfferWord | null; note: string | null } => {
    const more = { picked: pickedWords.get(key) ?? null, note: answerNotes.get(key) ?? null };
    const said = saidWords.get(key);
    if (said !== undefined) return { state: 'said', word: said, ...more };
    return { state: 'ask', word: null, ...more };
  };
  const [now, setNow] = useState(read);
  useEffect(() => {
    const listen = (): void => { setNow(read()); };
    listeners.add(listen);
    listen();
    return () => { listeners.delete(listen); };
  }, [key]);
  const pick = (word: OfferWord | null): void => {
    if (saidWords.has(key)) return;
    if (word === null) pickedWords.delete(key);
    else pickedWords.set(key, word);
    notify();
  };
  const settle = (word: OfferWord, note: string): void => {
    pickedWords.delete(key);
    saidWords.set(key, word);
    answerNotes.set(key, note);
    notify();
  };
  return { ...now, pick, settle };
}
