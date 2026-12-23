

import type { StageFit, StagePieceKind, StageState } from './laneStage';

/** The one key his choices are kept under. */
export const STAGE_CHOICE_KEY = 'dmux.lanestage.choice.v1';

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function isState(value: unknown): value is StageState {
  return value === 'side' || value === 'flip';
}

function slot(kind: StagePieceKind, fit: StageFit): string {
  return `${kind}:${fit}`;
}

/** Everything kept, as it was stored. A read that fails, or a store that holds something else, reads as nothing. */
function kept(): Record<string, unknown> {
  const store = storage();
  if (!store) return {};
  try {
    const raw = store.getItem(STAGE_CHOICE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

/** His last choice for this sort of page, or null when he has made none. A value that is not 'side' or 'flip' reads as
 *  no choice, so a damaged entry falls back to the rule, never to a size nobody chose. */
export function stageChoice(kind: StagePieceKind, fit: StageFit): StageState | null {
  const all = kept();
  const key = slot(kind, fit);
  if (!Object.prototype.hasOwnProperty.call(all, key)) return null;
  const value = all[key];
  return isState(value) ? value : null;
}

/** Keep his choice for this sort of page. A full or refused storage loses only the memory: the piece he resized has
 *  already changed. */
export function rememberStageChoice(kind: StagePieceKind, fit: StageFit, state: StageState): void {
  const store = storage();
  if (!store) return;
  const next: Record<string, StageState> = {};
  for (const [key, value] of Object.entries(kept())) if (isState(value)) next[key] = value;
  next[slot(kind, fit)] = state;
  try {
    store.setItem(STAGE_CHOICE_KEY, JSON.stringify(next));
  } catch {
    /* The piece still changed. */
  }
}

/** Forget every choice, so every sort of page opens by the rule again. */
export function forgetStageChoices(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(STAGE_CHOICE_KEY);
  } catch {
    /* Nothing was kept that could be removed. */
  }
}
