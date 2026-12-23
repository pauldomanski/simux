

import { invoke, isTauri } from '@tauri-apps/api/core';
import { noteBoot } from './bootJournal';
import type { ReplyFiling } from './replyGrammar';

/** The longest the send waits for its record before typing anyway. */
export const SEND_RECORD_WAIT_MS = 2_500;

/** A send id the far side accepts: letters, digits, dash and underscore. */
export function sendRecordId(queuedId: string, attempt: number): string {
  const stem = queuedId.replace(/^composer:/, '').replace(/[^A-Za-z0-9_-]/g, '');
  return `${stem.slice(0, 30)}-${attempt}`;
}

function journal(lane: string, word: string): void {
  try {
    noteBoot(`send-record:${lane}`, word.replace(/\s+/g, ' ').slice(0, 160));
  } catch {
    /* A journal that throws must never cost the send. */
  }
}

/** File one send record, then return. Never throws and never waits longer
 *  than [SEND_RECORD_WAIT_MS]. The write is started before this returns, so
 *  the record is on its way before the first byte is typed. */
export async function fileSendRecord(
  host: string,
  lane: string,
  sendId: string,
  text: string,
  at: number = Date.now(),
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!isTauri()) return false;
    const write = invoke<ReplyFiling>('send_record_write', { host, lane, sendId, text, atMs: at })
      .then((filing) => {
        if (filing.kind === 'done') return true;
        journal(lane, `send record not filed: ${filing.kind === 'refused' ? filing.detail : filing.kind}`);
        return false;
      })
      .catch((err: unknown) => {
        journal(lane, `send record failed: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      });
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        journal(lane, 'send record slow, message sent without waiting');
        resolve(false);
      }, SEND_RECORD_WAIT_MS);
    });
    return await Promise.race([write, late]);
  } catch (err) {
    journal(lane, `send record failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** MARK A FILED RECORD AS TYPED (22 Oct 2026). The record is filed BEFORE the type, so on its own it cannot say the text
 *  reached the lane's box. Once the paste has shown, this asks the app to rewrite the same record file with `typed: true`
 *  added (a temporary file and one rename on the far side, the same name). Never throws, never waits longer than
 *  [SEND_RECORD_WAIT_MS], and a failure journals one line: the bridge then simply skips an unmarked record. */
export async function markSendRecordTyped(host: string, lane: string, sendId: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!isTauri()) return false;
    const write = invoke<ReplyFiling>('send_record_mark_typed', { host, lane, sendId })
      .then((filing) => {
        if (filing.kind === 'done') return true;
        journal(lane, `send record not marked typed: ${filing.kind === 'refused' ? filing.detail : filing.kind}`);
        return false;
      })
      .catch((err: unknown) => {
        journal(lane, `send record mark failed: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      });
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), SEND_RECORD_WAIT_MS);
    });
    return await Promise.race([write, late]);
  } catch (err) {
    journal(lane, `send record mark failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
