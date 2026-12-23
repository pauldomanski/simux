


import type { ChatReference } from '../../types/chat';
import {
  composerDraftFor, useChatStore, type ComposerDraftState, type DraftAttachment,
} from '../../store/useChatStore';

/** The draft as it travels: serialisable, ready rows only. */
export interface MirroredDraft {
  text: string;
  references: ChatReference[];
  attachments: DraftAttachment[];
  nextScreenshot: number;
}

/** This webview's own name on the bus, so its own publications coming back to
 *  it are known for what they are. One per JS world, which is one per window. */
export const DRAFT_ORIGIN = `w${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

/** How long an edit waits for the next one before it crosses. */
export const DRAFT_MIRROR_MS = 120;

/** When each thread's held draft was last edited, by whichever window. */
const editedAt = new Map<string, number>();
/** Draft objects this window adopted from another, which it must not echo. */
const adopted = new WeakSet<ComposerDraftState>();
/** Threads this window just emptied on another window's word. An emptied
 *  draft reads as the store's one shared empty value, which a WeakSet cannot
 *  mark, so the echo guard for a clear is by thread. */
const adoptedEmpty = new Set<string>();
const pending = new Map<string, ReturnType<typeof setTimeout>>();

export type DraftPublisher = (
  projectId: string, threadId: string, draft: MirroredDraft, at: number,
) => void;

let publisher: DraftPublisher | null = null;

/** The protocol hands its publish in once, so this module never imports it
 *  and the two cannot form a cycle. */
export function setDraftPublisher(next: DraftPublisher | null): void {
  publisher = next;
}

/** The part of a draft another window can hold. */
export function mirrorable(draft: ComposerDraftState): MirroredDraft {
  return {
    text: draft.text,
    references: [...draft.references],
    attachments: draft.attachments
      .filter((row) => row.kind === 'ready')
      .map((row) => (row.thumb !== null && row.thumb.startsWith('blob:') ? { ...row, thumb: null } : row)),
    nextScreenshot: draft.nextScreenshot,
  };
}

function isEmptyDraft(draft: Pick<ComposerDraftState, 'text' | 'references' | 'attachments'>): boolean {
  return draft.text === '' && draft.references.length === 0 && draft.attachments.length === 0;
}

/** What a window holds after adopting another window's draft: theirs, plus
 *  any row it is still uploading itself. */
export function mergeMirrored(held: ComposerDraftState, incoming: MirroredDraft): ComposerDraftState {
  const keys = new Set(incoming.attachments.map((row) => row.key));
  const ownInFlight = held.attachments.filter((row) => row.kind !== 'ready' && !keys.has(row.key));
  return {
    text: incoming.text,
    references: [...incoming.references],
    attachments: [...incoming.attachments, ...ownInFlight],
    nextScreenshot: Math.max(held.nextScreenshot, incoming.nextScreenshot),
  };
}

/**
 * The composer on screen says its draft changed. Published after a short
 * quiet, with the time of THIS edit, unless the change is one this window just
 * adopted from another.
 */
export function noteLocalDraft(projectId: string, threadId: string, draft: ComposerDraftState): void {
  if (adopted.has(draft)) return;
  if (adoptedEmpty.delete(threadId) && isEmptyDraft(draft)) return;
  const at = Date.now();
  editedAt.set(threadId, at);
  const waiting = pending.get(threadId);
  if (waiting !== undefined) clearTimeout(waiting);
  pending.set(threadId, setTimeout(() => {
    pending.delete(threadId);
    const now = composerDraftFor(useChatStore.getState(), threadId);
    publisher?.(projectId, threadId, mirrorable(now), editedAt.get(threadId) ?? at);
  }, DRAFT_MIRROR_MS));
}

/**
 * Another window's draft arrived. Adopted only when it is newer than what this
 * window holds and did not come from this window.
 */
export function adoptMirroredDraft(
  origin: string, threadId: string, draft: MirroredDraft, at: number,
): boolean {
  if (origin === DRAFT_ORIGIN) return false;
  if (!Number.isFinite(at) || at <= (editedAt.get(threadId) ?? 0)) return false;
  const store = useChatStore.getState();
  const next = mergeMirrored(composerDraftFor(store, threadId), draft);
  editedAt.set(threadId, at);
  const waiting = pending.get(threadId);
  if (waiting !== undefined) { clearTimeout(waiting); pending.delete(threadId); }
  if (isEmptyDraft(next)) {
    adoptedEmpty.add(threadId);
    store.clearComposerDraft(threadId);
    return true;
  }
  store.replaceComposerDraft(threadId, next);
  const written = useChatStore.getState().composerDraftByThread[threadId];
  if (written) adopted.add(written);
  return true;
}

/**
 * A window announced it is now on this thread. If this window holds a draft
 * for it, say so, with the time it was last edited, so the newcomer starts
 * from it. A window with nothing held says nothing.
 */
export function answerThreadAnnouncement(projectId: string, threadId: string): void {
  const at = editedAt.get(threadId);
  if (at === undefined) return;
  const held = composerDraftFor(useChatStore.getState(), threadId);
  publisher?.(projectId, threadId, mirrorable(held), at);
}

/** Tests only. */
export function resetDraftMirrorForTest(): void {
  editedAt.clear();
  adoptedEmpty.clear();
  pending.forEach((timer) => clearTimeout(timer));
  pending.clear();
}
