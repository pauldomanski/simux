

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from '../../store/useStore';
import { composerDraftKey } from '../../lib/composerDraftKey';
import { sendToAgent } from '../../lib/crewSend';
import { composerBox, observeComposerSize } from '../../lib/composerSize';
import { PROJECT_CHAT_WORDS } from '../../lib/projectChat';
import { useTip } from '../../lib/tips';
import BlockCaret, { type BlockCaretHandle } from '../composer/BlockCaret';
import { ReturnIcon, UPLOAD_TIP, UploadGlyph } from '../composer/inputBar';
import { AttachmentTray } from '../composer/AttachmentTray';
import cd from '../composer/ComposerDock.module.css';
import { useHerAttachments } from './herAttachments';
import css from './CrewSideBox.module.css';

/** The dock's draft line and frame (ComposerDock `DRAFT_LINE_H`, `DRAFT_FRAME`): what her field measures when the engine
 *  answers nothing (jsdom), so her box is one line high there too. */
const HER_LINE_FALLBACK = { line: 20, frame: 0 };
/** The dock's one quiet send word at rest (inputBar's rest hints, lib/manyLanes `sendWord` for one lane). */
const HER_SEND_WORD = 'send';

export const CrewSideBox = memo(function CrewSideBox({ agentId, name, line }: {
  agentId: string;
  name: string;
  /** HER BOX (ask 178ec6, 16 Nov 2026; asks bd24db and 178ec6, 20 Nov 2026): Assistant's own chat alone passes 'assistant', and her
   *  box is then the dock's card with her colour line round it (HER BOX IS THE DOCK'S CARD, above). Absent everywhere
   *  else, and the box is exactly as it was. */
  line?: 'assistant';
}): JSX.Element {
  return line === 'assistant' ? <HerBox agentId={agentId} name={name} /> : <CrewBox agentId={agentId} name={name} />;
});

/** The words this agent's box holds: the one draft its own box holds. */
function useBoxDraft(agentId: string): { key: string; draft: string } {
  const key = useStore((s) => {
    void s.sessions;
    return composerDraftKey(agentId);
  });
  const draft = useStore((s) => s.composerDrafts[key] ?? '');
  return { key, draft };
}

/** Escape is the card's: it folds the chat beside. Every other key stays in the box, and Enter, unshifted and not
 *  mid composition, sends. */
function boxKeys(send: () => void): (e: KeyboardEvent<HTMLTextAreaElement>) => void {
  return (e) => {
    if (e.key !== 'Escape') e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };
}

/** Every other agent's box beside the project chat, exactly as it was. */
function CrewBox({ agentId, name }: { agentId: string; name: string }): JSX.Element {
  const { key, draft } = useBoxDraft(agentId);
  const [why, setWhy] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  /* The keyboard moves into the box when the side chat opens (the card is keyed by its agent, so this runs per open). */
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); }, [agentId]);

  const send = (): void => {
    const out = sendToAgent(agentId, draft);
    if ('refused' in out) {
      setWhy(out.refused === '' ? null : out.refused);
      return;
    }
    setWhy(null);
    useStore.getState().setComposerDraft(key, '');
    field.current?.focus({ preventScroll: true });
  };

  const label = PROJECT_CHAT_WORDS.box(name);
  return (
    <div className={css.box} data-crew-side-box={agentId}>
      <textarea
        ref={field}
        className={css.field}
        data-crew-side-field=""
        rows={2}
        value={draft}
        placeholder={label}
        aria-label={label}
        onChange={(e) => { setWhy(null); useStore.getState().setComposerDraft(key, e.target.value); }}
        onKeyDown={boxKeys(send)}
      />
      <div className={css.foot}>
        {why !== null && <p className={css.why} role="status" data-crew-side-why="">{why}</p>}
        <button
          type="button"
          className={css.send}
          data-crew-side-send=""
          disabled={draft.trim() === ''}
          onClick={send}
        >
          {PROJECT_CHAT_WORDS.send}
        </button>
      </div>
    </div>
  );
}

/** Assistant's own box: the dock's card, its controls, and her line round it. */
function HerBox({ agentId, name }: { agentId: string; name: string }): JSX.Element {
  const tip = useTip();
  const { key, draft } = useBoxDraft(agentId);
  const [why, setWhy] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const caret = useRef<BlockCaretHandle | null>(null);
  /* The keyboard moves into the box when her chat opens (her box is keyed by her seat, so this runs per open). */
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); }, [agentId]);
  const focusField = useCallback(() => { field.current?.focus({ preventScroll: true }); }, []);
  const attachments = useHerAttachments(agentId, focusField, setWhy);

  /* HER FIELD GROWS AS THE DOCK'S DOES (ComposerDock `sizeDraft`): one line at rest, a line more for every line of words,
   * to the dock's own cap (lib/composerSize: half the column it stands in, the console's on the right side, the window's in
   * the floating sheet), then it scrolls. Let go, then read, then one write; the drawn caret is moved last. */
  const shown = useRef('');
  const sizeHers = useCallback(() => {
    const area = field.current;
    if (area === null) return;
    area.style.height = 'auto';
    const box = composerBox(area, HER_LINE_FALLBACK);
    const wanted = area.scrollHeight || box.line + box.frame;
    const border = Math.max(0, area.offsetHeight - area.clientHeight);
    area.style.height = `${Math.min(box.cap, Math.max(box.line + box.frame, wanted + border))}px`;
    if (shown.current !== area.value) {
      shown.current = area.value;
      if (area.scrollHeight > area.clientHeight) caret.current?.reveal();
    }
    caret.current?.settle();
  }, []);
  useLayoutEffect(() => { sizeHers(); }, [sizeHers, draft]);
  useEffect(() => {
    const area = field.current;
    if (area === null) return undefined;
    return observeComposerSize(area, () => sizeHers());
  }, [sizeHers]);

  const send = (): void => {
    /* A file still crossing to her host: the send waits, as the dock's does, and its tile says so. */
    if (attachments.uploading) return;
    const carry = attachments.carry(draft);
    const out = sendToAgent(agentId, draft, carry ?? undefined);
    if ('refused' in out) {
      setWhy(out.refused === '' ? null : out.refused);
      return;
    }
    setWhy(null);
    if (carry !== null) attachments.sent();
    useStore.getState().setComposerDraft(key, '');
    field.current?.focus({ preventScroll: true });
  };

  const label = PROJECT_CHAT_WORDS.box(name);
  const { images, files } = attachments;
  return (
    <div className={css.herBox} data-crew-side-box={agentId}>
      <div className={`${cd.inputRow} ${css.herRow}`}>
        <div className={cd.inputSurface} data-crew-side-line="assistant">
          <AttachmentTray items={attachments.items} restoreFocus={focusField} />
          <div className={cd.inputBody}>
            <span className={cd.inputGlyph} aria-hidden="true">{'›'}</span>
            <div className={cd.field}>
              <textarea
                ref={field}
                className={cd.input}
                data-crew-side-field=""
                rows={1}
                value={draft}
                placeholder={label}
                aria-label={label}
                onChange={(e) => { setWhy(null); useStore.getState().setComposerDraft(key, e.target.value); }}
                onKeyDown={boxKeys(send)}
                onPaste={attachments.paste}
              />
              <BlockCaret ref={caret} area={field} value={draft} />
            </div>
            <div className={cd.inputHints} data-crew-side-hints="">
              {/* ATTACH, THE FIRST OF THE HINTS, the dock's own door (inputBar `attachDoor`): its mark, its word and its
                  sentence; its press uploads to her lane. A press keeps the caret in her box. */}
              <button
                type="button"
                className={cd.attachHint}
                data-crew-side-attach=""
                aria-busy={attachments.picking || undefined}
                aria-label={UPLOAD_TIP}
                data-tip={tip(UPLOAD_TIP)}
                onMouseDown={(event) => { event.preventDefault(); }}
                onClick={attachments.attach}
              >
                <UploadGlyph />
                <span>Attach</span>
              </button>
              {(images > 0 || files > 0) && (
                <span className={cd.attachmentCount} data-crew-side-count="">
                  {[images ? `${images} image${images === 1 ? '' : 's'}` : '', files ? `${files} file${files === 1 ? '' : 's'}` : '']
                    .filter(Boolean).join(' · ')}
                </span>
              )}
              <span className={cd.restHints}><span><ReturnIcon />{HER_SEND_WORD}</span></span>
            </div>
          </div>
        </div>
      </div>
      {why !== null && (
        <div className={css.herWhy}><p className={css.why} role="status" data-crew-side-why="">{why}</p></div>
      )}
    </div>
  );
}
