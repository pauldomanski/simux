

import { invoke } from '@tauri-apps/api/core';
import type { AnswerRowRead } from './answers';
import { askGeneration } from './askMemory';
import { isTauri } from './pty';
import { ANSWERS_ROOT, answersRoot } from './replyGrammar';

/** The four marks: raise to read, tick to cleared, put back, and the fold's unread toggle. */
export type InboxMarkKind = 'read' | 'cleared' | 'uncleared' | 'unread';

/** The core command that appends one row. */
export const INBOX_MARK_COMMAND = 'inbox_mark_write';

/** The digest a row carries when the note was not in the listing at all. */
export const NO_DIGEST = '-';

/**
 * THE NOTE'S DIGEST, AS DMUX COMPUTES IT: `lib/locker.noteGeneration`, spelled
 * the same way (FNV-1a of the body, else the `asked` stamp), so a mark names
 * the same filing the reply memory and the locker already key on. A note this
 * app does not hold, or one with neither, carries {@link NO_DIGEST}.
 */
export function inboxMarkDigest(row?: Pick<AnswerRowRead, 'body' | 'asked'>): string {
  if (row === undefined) return NO_DIGEST;
  const digest = typeof row.body === 'string' ? askGeneration(row.body) : (row.asked ?? '');
  return digest.trim() === '' ? NO_DIGEST : digest;
}

function realWalk(): boolean {
  if (typeof window === 'undefined') return false;
  return (window as Window & { __DMUX_REAL_WALK__?: boolean }).__DMUX_REAL_WALK__ === true;
}



let agentInstance = false;

/** main.tsx hands over the core's answer to `dmux_agent_instance` here. */
export function noteAgentInstance(agent: boolean): void {
  agentInstance = agent === true;
}

/** The answer main.tsx handed over, as it stands: true only on the agent
 *  instance. One answer for every module that must hold the estate still on
 *  the hub. */
export function notedAgentInstance(): boolean {
  return agentInstance;
}



export function inboxMarksFrozen(): boolean {
  if (!agentInstance) return false;
  try {
    return !realWalk() && answersRoot() === ANSWERS_ROOT;
  } catch {
    return true;
  }
}

/** Whether this webview may append a mark at all. Never on the agent
 *  instance, on any tree. */
export function inboxMarksEnabled(): boolean {
  try {
    return isTauri() && !agentInstance && !realWalk() && answersRoot() === ANSWERS_ROOT;
  } catch {
    return false;
  }
}

/**
 * Append one mark on the note's own host. Fire and forget: it returns before
 * the far side answers, and a refused or dead link costs nothing, because the
 * mark in estate.json is the Mac's truth and this is its copy for the phone.
 */
export function sendInboxMark(
  target: { host: string; lane: string; note: string },
  mark: InboxMarkKind,
  digest: string,
): void {
  if (!inboxMarksEnabled()) return;
  try {
    void Promise.resolve(invoke(INBOX_MARK_COMMAND, {
      host: target.host,
      lane: target.lane,
      note: target.note,
      mark,
      digest: digest.trim() === '' ? NO_DIGEST : digest,
    })).catch(() => undefined);
  } catch {
    /* A mocked or missing bridge is not a press failure. */
  }
}
