

import { createContext, useCallback, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { rowId, type AnswerRowRead } from '../../lib/answers';
import { ASK_SENTENCES } from '../../lib/askWords';
import {
  ReplyAttachments, ReplyField, grow, useReplyDrop, useReplyScopeIfMounted, type ReplyScopeValue,
} from '../inbox/AskCard';
import askCss from '../inbox/AskCard.module.css';
import css from './NoteBox.module.css';

/** Every word the note box puts on screen, the action card's own (./action `ACTION_WORDS`). */
export const NOTE_WORDS = {
   
  field: 'Add a note',
  send: 'Send',
  sendLabel: 'Send your note to the lane',
  sending: 'Sending',
} as const;

/** Has he anything in the box to send: words, or a picture that has finished uploading. */
export function noteHasWords(scope: Pick<ReplyScopeValue, 'draft' | 'attachments'>): boolean {
  return scope.draft.trim() !== '' || scope.attachments.some((item) => item.state === 'uploaded');
}



export function useDoneWithNote(): (tick: () => void) => void {
  const scope = useReplyScopeIfMounted();
  return useCallback((tick: () => void) => {
    if (scope !== null && noteHasWords(scope)) {
      if (!scope.sending && !scope.uploading && !scope.picking) scope.send('');
      return;
    }
    tick();
  }, [scope]);
}



export function NoteField({ row, scope, keys = null, ownRow = false }: {
  row: AnswerRowRead;
  scope: ReplyScopeValue;
  keys?: ReactNode;
  ownRow?: boolean;
}): JSX.Element {
  const { draft, setDraft, paste, attemptState, attemptReason } = scope;
  const drop = useReplyDrop();
  /* GROW AT MOUNT AND WHEN THE WORDS CHANGE, NEVER ON AN UNRELATED REDRAW: a stable ref and a layout effect keyed on the
   * draft, in place of an inline ref callback that ran grow() on every render and cut the list's scrollTop each time. */
  const field = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => { grow(field.current); }, [draft]);
  const busy = scope.sending || attemptState === 'submitting' || attemptState === 'delivering';
  const locked = busy || scope.uploading || scope.picking;
  const said = attemptState === 'queued'
    ? attemptReason ?? null
    : attemptState === 'failed' ? ASK_SENTENCES.replyFailed : null;
  return (
    <div className={css.box} data-note-box="open" {...drop}>
      <ReplyAttachments />
      <div className={css.line} data-note-own-row={ownRow ? '' : undefined}>
        <ReplyField>
          <textarea
            ref={field}
            className={`${askCss.frameField} ${askCss.fieldGrow} ${css.field}`}
            data-reply-input={rowId(row)}
            data-note-field=""
            rows={1}
            value={draft}
            placeholder={NOTE_WORDS.field}
            aria-label={NOTE_WORDS.field}
            disabled={busy}
            onPaste={paste}
            onChange={(event) => { setDraft(event.target.value); grow(event.currentTarget); }}
          />
        </ReplyField>
        {noteHasWords(scope) && (
          <button
            type="button"
            className={css.send}
            data-note-send={rowId(row)}
            aria-label={NOTE_WORDS.sendLabel}
            disabled={locked}
            onClick={(event) => { event.stopPropagation(); scope.send(''); }}
          >
            {busy ? NOTE_WORDS.sending : NOTE_WORDS.send}
          </button>
        )}
        {keys}
      </div>
      {said !== null && <p className={css.said} role="status" data-note-said={attemptState}>{said}</p>}
    </div>
  );
}

/** WHERE THE DROPDOWN'S NOTE BOX STANDS. components/kinds/KindDropdown provides it for a card that ends in a note box;
 *  a card that draws its own act (./NoteRead `NoteAct`) claims it and draws the box on its keys' line, so the dropdown
 *  draws none at its foot. Nothing claims it on the stage, where no dropdown stands. */
export interface NoteFootSlot {
  row: AnswerRowRead;
  claim: () => void;
}

export const NoteFootContext = createContext<NoteFootSlot | null>(null);



export function NoteFoot({ keys, ownRow = false }: { keys: ReactNode; ownRow?: boolean }): JSX.Element {
  const slot = useContext(NoteFootContext);
  const scope = useReplyScopeIfMounted();
  const here = slot !== null && scope !== null;
  const claim = slot?.claim;
  useLayoutEffect(() => {
    if (here && claim !== undefined) claim();
  }, [here, claim]);
  if (!here || slot === null || scope === null) return <>{keys}</>;
  return <NoteField row={slot.row} scope={scope} keys={keys} ownRow={ownRow} />;
}

/** The note box at the foot of a card under its row, in the row's reply scope; nothing where no scope stands above. */
export default function NoteBox({ row }: { row: AnswerRowRead }): JSX.Element | null {
  const scope = useReplyScopeIfMounted();
  if (scope === null) return null;
  return (
    <div className={css.foot}>
      <NoteField row={row} scope={scope} />
    </div>
  );
}
