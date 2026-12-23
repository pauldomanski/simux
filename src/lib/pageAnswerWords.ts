

import { useSyncExternalStore } from 'react';

export interface PageAnswerTarget {
  host: string;
  lane: string;
  note: string;
}

/** One note's unsent page words, by item id. */
export type PageWords = Readonly<Record<string, string>>;

const EMPTY: PageWords = Object.freeze({});
const held = new Map<string, PageWords>();
const listeners = new Set<() => void>();

function noteKey(target: PageAnswerTarget): string {
  return `${target.host}\u0000${target.lane}\u0000${target.note}`;
}

function tell(): void {
  for (const listener of [...listeners]) listener();
}

/** The unsent words under each page of this note. The same object until they change, so a screen can subscribe. */
export function pageWordsOf(target: PageAnswerTarget): PageWords {
  return held.get(noteKey(target)) ?? EMPTY;
}

/** The box under one page now holds `text`. Empty or blank words hold nothing. */
export function setPageWords(target: PageAnswerTarget, itemId: string, text: string): void {
  const key = noteKey(target);
  const was = held.get(key) ?? EMPTY;
  const keep = text.trim() === '' ? '' : text;
  if ((was[itemId] ?? '') === keep) return;
  const next: Record<string, string> = { ...was };
  if (keep === '') delete next[itemId];
  else next[itemId] = keep;
  if (Object.keys(next).length === 0) held.delete(key);
  else held.set(key, Object.freeze(next));
  tell();
}

/** Takes every unsent page word of this note out of here, for the Send that carries them. */
export function takePageWords(target: PageAnswerTarget): PageWords {
  const key = noteKey(target);
  const was = held.get(key) ?? EMPTY;
  if (was === EMPTY) return EMPTY;
  held.delete(key);
  tell();
  return was;
}

export function subscribePageWords(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** This note's unsent page words, kept current. */
export function usePageWords(target: PageAnswerTarget): PageWords {
  const read = (): PageWords => pageWordsOf(target);
  return useSyncExternalStore(subscribePageWords, read, read);
}

export function resetPageWordsForTest(): void {
  held.clear();
  tell();
}
