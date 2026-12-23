

import { composerSendNote, composerSendProof } from './queuedMessages';
import { deleteNotResent, replyAttemptMark, replyLandingWords, replyNotResentWords } from './replyRetry';
import { SEND_MARK_WORDS } from './sendMarkWords';
import type { ChatEcho } from './chatEcho';

export { SEND_MARK_WORDS } from './sendMarkWords';

export interface SendProof {
  kind: 'not-confirmed' | 'not-delivered';
  /** The mark's words, its reason included: "Not confirmed: the link to the box is slow". */
  words: string;
   
  sendAgain: (() => void) | null;
  /** On a reply settled as "Not sent again": his one press to delete it for good (ask ba9cc3). It types and files
   *  nothing. Absent on every other mark. */
  remove?: (() => void) | null;
  /** A message box send unproved past lib/queuedMessages UNPROVED_WORDS_MS: its words are drawn under his message in
   *  place of Waiting (ask d8db8d). Absent or false: Waiting, its words in the tip. */
  shown?: boolean;
}

/** The mark of a send nothing has proved, or null when it is sending, proved, or gone. */
export function sendProof(send: ChatEcho['send']): SendProof | null {
  if (send === null) return null;
  if (send.road === 'box') return composerSendProof(send.id);
  const state = replyAttemptMark(send.id);
  if (state === 'not-confirmed') {
    return { kind: 'not-confirmed', words: replyLandingWords(send.id) ?? SEND_MARK_WORDS.landing.resending, sendAgain: null };
  }
  if (state === 'not-delivered') {
    /* A reply settled rather than typed again by itself (too old, or its lane moved) says so in its own line. */
    const words = replyNotResentWords(send.id);
    const id = send.id;
    /* A reply settled undelivered for a reason of its own (empty, superseded, its lane gone, not filed) says that
     * reason when it has one; the plain fallback is unchanged (lib/sendMarkWords `absent.lane`). */
    return { kind: 'not-delivered', words: words ?? `${SEND_MARK_WORDS.notDelivered}: ${SEND_MARK_WORDS.absent.lane}`, sendAgain: null,
      ...(words === null ? {} : { remove: () => { deleteNotResent(id); } }) };
  }
  return null;
}

/** The words of a send DMUX typed again by itself while it goes in ("Sent again: the connection to the box dropped"),
 *  or null for any other send. Only the message box's outbox ever types a send again by itself. */
export function sendNote(send: ChatEcho['send']): string | null {
  return send?.road === 'box' ? composerSendNote(send.id) : null;
}
