


import { useCallback, useSyncExternalStore } from 'react';

export const ARTIFACTS_OPEN_KEY = 'dmux.chat.artifactsOpen';

const listeners = new Set<() => void>();

function readOpen(): string[] {
  try {
    const raw = localStorage.getItem(ARTIFACTS_OPEN_KEY);
    if (raw === null) return [];
    const held: unknown = JSON.parse(raw);
    return Array.isArray(held) ? held.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeOpen(ids: string[]): void {
  try {
    if (ids.length === 0) localStorage.removeItem(ARTIFACTS_OPEN_KEY);
    else localStorage.setItem(ARTIFACTS_OPEN_KEY, JSON.stringify(ids));
  } catch {
    /* Storage refused: the fold still moves for this render. */
  }
  for (const listener of listeners) listener();
}

/** Whether this thread's group stands open. Closed until a press says so. */
export function artifactsOpen(threadId: string): boolean {
  return readOpen().includes(threadId);
}

export function setArtifactsOpen(threadId: string, open: boolean): void {
  const held = readOpen().filter((id) => id !== threadId);
  writeOpen(open ? [...held, threadId] : held);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent): void => {
    if (event.key === null || event.key === ARTIFACTS_OPEN_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** The fold as a live reading, with the press that moves it. */
export function useArtifactsOpen(threadId: string): [boolean, () => void] {
  const open = useSyncExternalStore(
    subscribe,
    () => artifactsOpen(threadId),
    () => false,
  );
  const toggle = useCallback(() => {
    setArtifactsOpen(threadId, !artifactsOpen(threadId));
  }, [threadId]);
  return [open, toggle];
}
