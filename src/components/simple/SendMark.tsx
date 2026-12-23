

import { composerGraceLeft, useQueuedMessages } from '../../lib/queuedMessages';
import { undoComposerSend } from '../../lib/composerOutbox';
import { heldWords } from '../../lib/sendMarkWords';
import { SEND_MARK_WORDS, sendNote, sendProof } from '../../lib/sendMark';
import { useTip } from '../../lib/tips';
import type { ChatEcho } from '../../lib/chatEcho';
import css from './LaneChat.module.css';

/** Where a message of his stands, as the outbox and the lane say it: sending, sent into the lane, queued behind the
 *  lane's work, read, not confirmed, not delivered, or read with no answer yet. Drawn as one of three words
 *  ({@link drawnMark}). */
export type YouMark = 'held' | 'sending' | 'sent' | 'queued' | 'read' | 'not-confirmed' | 'not-delivered' | 'no-answer';

/** The three states the mark draws (polish pass change 1). */
export type DrawnMark = 'held' | 'waiting' | 'read' | 'not-delivered';



export function drawnMark(mark: YouMark): DrawnMark {
  if (mark === 'held') return 'held';
  if (mark === 'read' || mark === 'no-answer') return 'read';
  if (mark === 'not-delivered') return 'not-delivered';
  return 'waiting';
}

/** The one word drawn for each state. */
export const DRAWN_WORDS: Record<DrawnMark, string> = {
  held: SEND_MARK_WORDS.sendingIn,
  waiting: SEND_MARK_WORDS.waiting,
  read: SEND_MARK_WORDS.read,
  'not-delivered': SEND_MARK_WORDS.notDelivered,
};

/** What each state said before, kept for the tip and the spoken label. */
const WORDS: Record<YouMark, string> = {
  held: SEND_MARK_WORDS.sendingIn,
  sending: SEND_MARK_WORDS.sending,
  sent: SEND_MARK_WORDS.sent,
  queued: SEND_MARK_WORDS.queued,
  read: SEND_MARK_WORDS.read,
  'not-confirmed': SEND_MARK_WORDS.notConfirmed,
  'not-delivered': SEND_MARK_WORDS.notDelivered,
  'no-answer': SEND_MARK_WORDS.noAnswerYet,
};

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

function TickIcon(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6.3l2.3 2.3 4.7-5" />
    </svg>
  );
}

export interface SendMarkProps {
  /** The time of day he sent it, as the chat writes it ("11:55"); null when unknown. */
  time: string | null;
  mark: YouMark;
  /** A lane recorded this message in the asks list: the tick on Read. */
  recorded: boolean;
  /** The recorded sign's spoken name. */
  recordedName: string;
  /** The road the send left on, for the reason and the one press; null for a message the transcript carries. */
  send?: ChatEcho['send'] | null;
  /** On a message the lane took and never answered: his one press to send the same words to the lane again
   *  (lib/noAnswerYet); absent or null draws the word alone. */
  sendAgain?: (() => void) | null;
  /** His newest message. An older one that reads Read draws no mark; absent counts as newest. */
  newest?: boolean;
}

/** One line: the time, the state's one word (its reason in the tip and the spoken label), and on a message proved
 *  absent its one key and Delete; or nothing, for an older message the lane read. */
export default function SendMark({ time, mark, recorded, recordedName, send = null, sendAgain = null, newest = true }: SendMarkProps): JSX.Element | null {
  /* Every send's own state moves the mark (the outbox and the reply outbox both bump this one list). */
  useQueuedMessages();
  const tip = useTip();
  const drawn = drawnMark(mark);
  if (!newest && drawn === 'read') {
    

    if (mark !== 'read' || !recorded) return null;
    return (
      <div className={css.marks} data-lane-chat-marks="" data-lane-chat-drawn="recorded">
        <span className={css.mark} data-lane-chat-mark={mark}>
          <span className={css.ticks} data-lane-chat-recorded="" role="img" aria-label={recordedName}>
            <TickIcon />
          </span>
        </span>
      </div>
    );
  }
  /* UNDO SEND (lib/composerOutbox): his message is held five seconds. The mark counts them down in plain words, in the
   * mark's quiet colour, with one key that takes it back. Plain CSS only, nothing newer than Safari 16. */
  if (mark === 'held') {
    const left = send?.road === 'box' ? composerGraceLeft(send.id) : null;
    const undo = send?.road === 'box' && left !== null ? () => { undoComposerSend(send.id); } : null;
    return (
      <div className={css.marks} data-lane-chat-marks="" data-lane-chat-drawn="held">
        {time !== null && <span className={css.markAt} data-lane-chat-at="">{time}</span>}
        {time !== null && <span className={css.markSep} aria-hidden="true">·</span>}
        <span className={css.mark} data-lane-chat-mark="held">
          <span className={css.markWord} data-lane-chat-mark-word="">{left === null ? SEND_MARK_WORDS.waiting : heldWords(left)}</span>
        </span>
        {undo !== null && (
          <button type="button" className={css.markKey} data-lane-chat-undo="" onClick={() => undo()}>
            {SEND_MARK_WORDS.undo}
          </button>
        )}
      </div>
    );
  }
  const proof = mark === 'not-confirmed' || mark === 'not-delivered' ? sendProof(send) : null;
  const note = mark === 'sending' || mark === 'sent' ? sendNote(send) : null;
  /* UNPROVED PAST THE BAR: the reason is the word, drawn, not only told in the tip. */
  const unproved = mark === 'not-confirmed' && proof?.kind === 'not-confirmed' && proof.shown === true;
  const word = unproved && proof ? proof.words : DRAWN_WORDS[drawn];
  /* THE REASON, WORD FOR WORD AS IT WAS DRAWN BEFORE ("Not confirmed: the link to the server is slow", "Queued"), for
   * the tip and the spoken label only; none where it is the drawn word itself. */
  const full = proof?.words ?? note ?? WORDS[mark];
  const why = full === word ? null : full;
  const again = mark === 'not-delivered' ? proof?.sendAgain ?? null : mark === 'no-answer' ? sendAgain : null;
  const remove = mark === 'not-delivered' ? proof?.remove ?? null : null;
  return (
    /* The mark element holds the tick and the word, so its words are the state alone; it draws as part of the line
       (display: contents) with the time set between. */
    <div className={cx(css.marks, drawn === 'not-delivered' && css.markAlert)} data-lane-chat-marks="" data-lane-chat-drawn={unproved ? 'not-confirmed' : drawn}>
      {time !== null && <span className={css.markAt} data-lane-chat-at="">{time}</span>}
      {time !== null && <span className={css.markSep} aria-hidden="true">·</span>}
      <span className={css.mark} data-lane-chat-mark={mark}>
        {/* READ SAYS ITSELF IN WORDS (the first prototype's chat, passed 16 Oct 2026 at 09:50Z: "06:26 · Read"): no tick
            before a message the lane took, only the word. The recorded sign, a lane recording it in the asks list, is
            still the one tick, drawn before the time. */}
        {mark === 'read' && recorded && (
          <span className={css.ticks} data-lane-chat-recorded="" role="img" aria-label={recordedName}>
            <TickIcon />
          </span>
        )}
        <span className={css.markWord} data-lane-chat-mark-word="" data-tip={tip(why)}>{word}</span>
        {why !== null && <span className={css.markWhy} data-lane-chat-mark-why="">{`. ${why}`}</span>}
      </span>
      {again !== null && (
        <button
          type="button"
          className={drawn === 'not-delivered' ? css.markKey : css.key}
          data-lane-chat-send-again=""
          onClick={() => again()}
        >
          {SEND_MARK_WORDS.sendAgain}
        </button>
      )}
      {remove !== null && (
        <button type="button" className={css.markLink} data-lane-chat-delete="" onClick={() => remove()}>
          {SEND_MARK_WORDS.delete}
        </button>
      )}
    </div>
  );
}
