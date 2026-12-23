/* THE PAGE'S HALF OF INSTALL WHILE AWAY (PLAN.md pitch 1). After 20 idle minutes the app may install a ready update and
 * restart (src-tauri/src/idleinstall.rs). Before it does it asks every SIMUX page whether anything would be lost, on
 * `dmux://idle-install-ask`, and each page answers on `dmux://idle-install-answer` with its token, its label and one
 * yes or no with a reason word. Nothing else leaves the page: no words, no names.
 *
 * A page holds when it has unsent words or attachments in a lane box, unsent words, references or attachments in a
 * chat, or an open dialog (anything marked aria-modal, role alertdialog or an open dialog element). Armed in every
 * window role from main.tsx. It writes nothing and does nothing until asked. */
import { isTauri } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useChatStore, composerDraftFor } from '../store/useChatStore';
import { useStore } from '../store/useStore';
import { composerSendsInMotion } from './queuedMessages';

export const EVENT_IDLE_ASK = 'dmux://idle-install-ask';
export const EVENT_IDLE_ANSWER = 'dmux://idle-install-answer';

export interface PageHold {
  held: boolean;
  why: string | null;
}

/** How long a send in motion holds an idle install, from the moment he sent it. */
export const HELD_SEND_HOLDS_MS = 30 * 60 * 1000;

const DIALOG_SELECTOR = '[aria-modal="true"], [role="alertdialog"], dialog[open]';

function laneAttachmentsHeld(files: { pasted?: unknown[]; files?: unknown[] } | undefined): boolean {
  return !!files && ((files.pasted?.length ?? 0) > 0 || (files.files?.length ?? 0) > 0);
}

/** Does this page hold something that a restart would lose? */
export function pageHolds(now: number = Date.now()): PageHold {
  const lane = useStore.getState();
  if (Object.values(lane.composerDrafts ?? {}).some((text) => typeof text === 'string' && text.trim().length > 0)) {
    return { held: true, why: 'unsent words' };
  }
  if (Object.values(lane.composerAttachments ?? {}).some((a) => laneAttachmentsHeld(a))) {
    return { held: true, why: 'unsent attachment' };
  }
  /* A MESSAGE STILL IN MOTION HOLDS THE INSTALL (10 Nov 2026, found by the state machine audit of that day). A send from
   * the message box that waits for its lane, is being written or is sent and not yet proved lives only in this run's
   * memory; a quit then lost it with no word, and its words came back only as a draft (lib/heldSends). Settled sends
   * (proved, or marked Not delivered) do not hold. The hold ends 30 minutes after he sent it, so a lane that stays
   * dead for days cannot block installs for ever; past that the draft fallback applies as before. */
  if (composerSendsInMotion().some((since) => now - since < HELD_SEND_HOLDS_MS)) {
    return { held: true, why: 'unsent message' };
  }
  const chat = useChatStore.getState();
  for (const id of new Set([...Object.keys(chat.draftByThread ?? {}), ...Object.keys(chat.composerDraftByThread ?? {})])) {
    const draft = composerDraftFor(chat, id);
    if (draft.text.trim().length > 0) return { held: true, why: 'unsent words' };
    if (draft.references.length > 0 || draft.attachments.length > 0) return { held: true, why: 'unsent attachment' };
  }
  if (typeof document !== 'undefined' && document.querySelector(DIALOG_SELECTOR)) {
    return { held: true, why: 'open dialog' };
  }
  return { held: false, why: null };
}

/** The answer to one ask: the token echoed, this page's label, and the yes or no. */
export function answerFor(token: string, label: string): { token: string; label: string; held: boolean; why: string | null } {
  return { token, label, ...pageHolds() };
}

let armed = false;

/** Listen for the ask for the life of the window. Idempotent; does nothing outside the desktop app. */
export function armIdleInstallHold(): void {
  if (armed || !isTauri()) return;
  armed = true;
  void listen<{ token?: unknown } | null>(EVENT_IDLE_ASK, (event) => {
    const token = event.payload && typeof event.payload === 'object' ? (event.payload as { token?: unknown }).token : undefined;
    if (typeof token !== 'string') return;
    let label = 'main';
    try {
      label = getCurrentWebview().label;
    } catch {
      /* the label stays main */
    }
    void emit(EVENT_IDLE_ANSWER, answerFor(token, label)).catch(() => undefined);
  }).catch(() => {
    armed = false;
  });
}
