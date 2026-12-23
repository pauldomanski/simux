

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { markEscapeSpent } from '../../lib/escapeLayer';
import { plainEscape } from '../../lib/keyMap';
import {
  leaveProtoStage, noteProtoSheetUp, PROTO_STAGE_WORDS, useProtoNote, useProtoSheetSlot,
} from '../../lib/protoStage';
import { useTip } from '../../lib/tips';
import { useKeysInPage } from '../../lib/keysInPage';
import HeadGlyph from '../avatar/HeadGlyph';
import css from './LaneSheet.module.css';
import keys from './HeadKey.module.css';
import { useStore } from '../../store/useStore';
import { noteRowOf, filingStampTime } from '../../lib/answers';
import { useStageNote } from '../../lib/stageNote';
import { kindSlugOf, readsAsDeckPage, readsAsPdfDocument, readsAsSheetPage, readsAsWordPage } from '../kinds/slug';
import { handedPageAwaits, useHandedPageRead } from '../kinds/page/pageDoc';
import { stagePresentation } from '../../lib/stageMedia';
import { sastWhen } from '../../lib/requestsQueue';
import type { KeepSpec } from '../../lib/laneSaved';
import { LANE_STAGE_WORDS, type SheetHead, type StageMotion } from './LaneStage';
import { KeepKey } from '../laneFiles/KeepKey';
import { watchStageHead } from '../../lib/stageHeadFit';
import SetGlyph from '../avatar/SetGlyph';
import { SheetBeside } from './sheetBeside';

export const LANE_SHEET_WORDS = {
  close: 'Close',
  closeTip: 'Close this and go back to the chat (Esc)',
  /* WHILE THE KEYBOARD IS INSIDE A PAGE the page gets Escape (his pick of 16 Oct), so the tip names no key (ask f87f14,
   * fix 12; lib/keysInPage). */
  closeTipInPage: 'Close this and go back to the chat',
  noPage: 'No page is open in this lane',
  noPageMore: 'A page this lane opens comes up here, and the browser key in the header brings it back.',
  noPageTitle: 'No page open',
} as const;

/** What the sheet shows: the piece on the stage, or the blank sheet. */
export interface LaneSheetProps {
  /** 'piece' for a page or a file the seat holds, 'blank' for the browser key with no page held. */
  kind: 'piece' | 'blank';
  /** The small mark at the head's left end. */
  mark: ReactNode;
  /** The head's name: the file's name, or "No page open". */
  name: string;
  /** Its address or path, in mono after the name. Empty draws none. */
  address: string;
  /** The body, handed the head's doors slot (null until it has mounted) and the sheet's motion (`motion`). Absent for the
   *  blank sheet. */
  body?: (doorsSlot: HTMLElement | null, motion?: StageMotion) => ReactNode;
  /** Close, and Escape while the keyboard is on the sheet. */
  onClose: () => void;
  /** Escape while the keyboard is on the sheet, when it should go the whole way back (lib/chatHome). Absent: Close. */
  onEscape?: () => void;
  /** The piece's own identity (its held pane's id), written on the sheet for a reader that must tell two pieces apart. */
  pieceKey?: string;
  

  gone?: string;
  /** KEEP (ask eac10a, lib/laneSaved): what the sheet holds, as the lane's folder keeps it. The head draws its Keep control
   *  after the piece's own doors, beside Close, or at the slim head's right end; absent, none (the blank sheet, a note that
   *  cannot be drawn). */
  keep?: KeepSpec;
  /** THE OPENED HEAD AS THE FOLDING INBOX PAGE DRAWS IT (./LaneStage `SheetHead`): the lane's picture and name, then the
   *  kind's small mark before its word and time, in place of the mark and the name. Absent: as before. */
  head?: SheetHead;
  /** THE SIZE CONTROL (see BESIDE THE CHAT above): the size the piece stands at now, and the act that asks for the other.
   *  Both given: the head draws the control; else none. */
  size?: 'side' | 'flip';
  onSize?: (to: 'side' | 'flip') => void;
  /** The sheet stands beside the lane's chat (./LaneSplit), not over the chat card. Absent: over the chat card. */
  beside?: boolean;
  /** The motion handed to the body (./LaneStage `StageMotion`): beside the chat, his drag of the divider. Absent: at rest. */
  motion?: StageMotion;
}

/** THE HEAD'S FIRST PART, as the folding inbox page draws every opened kind: the lane's own picture in its tile and its
 *  name as he knows it, then a quiet rule before the kind. */
function HeadWho({ head }: { head: SheetHead }): JSX.Element {
  return (
    <>
      <span className={css.whoPlate} aria-hidden="true" data-lane-sheet-lane-plate="">{head.lane}</span>
      <span className={css.whoName} data-lane-sheet-lane="">{head.laneName}</span>
      <span className={css.whoRule} aria-hidden="true" />
    </>
  );
}

export default function LaneSheet({ kind, mark, name, address, body, onClose, onEscape, pieceKey, gone, keep, head, size, onSize, beside = false, motion }: LaneSheetProps): JSX.Element | null {
  const tip = useTip();
  const closeWords = useKeysInPage() ? LANE_SHEET_WORDS.closeTipInPage : LANE_SHEET_WORDS.closeTip;
  const [doorsSlot, setDoorsSlot] = useState<HTMLElement | null>(null);
  /* THE PROTOTYPE STAGE (the note above): a piece sheet while a note's page runs on the stage in front is that page's. */
  const protoNote = useProtoNote();
  const proto = kind === 'piece' && protoNote !== null;
  const seat = useStore((s) => s.agent);
  const note = useStageNote(seat);
  const row = useStore((s) => note === null ? null : noteRowOf(s.answers, note) ?? null);
  const reads = useHandedPageRead(row);
  /* THE DOCUMENT READER'S SHEET: a handed HTML document, a Word file, a spreadsheet or a slide deck SIMUX reads as a
   * page (../kinds/slug `readsAsWordPage`, `readsAsSheetPage`, `readsAsDeckPage`), and a handed PDF that is no eval
   * (`readsAsPdfDocument`, law 9, 26 Oct 2026) stand under the same slim head. */
  const reading = kind === 'piece' && note?.kind === 'card' && row !== null
    && ((kindSlugOf(row, reads) === 'document' && stagePresentation(row).look === 'page' && !handedPageAwaits(row))
      || readsAsWordPage(row) || readsAsSheetPage(row) || readsAsDeckPage(row) || readsAsPdfDocument(row));
  const changed = reading && row !== null ? filingStampTime(row.file.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z.*$/, '$1-$2-$3T$4:$5:$6Z').replace(':Z', ':00Z')) : null;
  const protoSlot = useProtoSheetSlot();
  /* THE SHEET THAT ARRIVES TAKES THE KEYBOARD, as a page on the stage always did, so its Escape is the sheet's own; its
   * close hands the keyboard back to the message box (lib/laneStage `stageFold`). A key inside it that has already taken
   * the keyboard keeps it (an email's Send it, components/kinds/action): the sheet's own effect runs after its body's. On
   * the prototype stage the page's chat holds the keyboard instead, its box the one box, so the sheet leaves it there. */
  const sheetRef = useRef<HTMLElement>(null);
  /* THE HEAD'S WORDS, WHOLE OR NOT AT ALL (lib/stageHeadFit; 11 Nov 2026): the page's name on the design stage, and the
   * path in the plain head, are drawn only where they stand whole, decided from widths before paint. */
  const headRef = useRef<HTMLElement>(null);
  const protoAtMount = useRef(proto);
  useEffect(() => {
    if (protoAtMount.current) return;
    const sheet = sheetRef.current;
    if (sheet === null || (document.activeElement !== sheet && sheet.contains(document.activeElement))) return;
    sheet.focus({ preventScroll: true });
  }, []);
  /* The stage's way out, from the head's key and from Escape: the exit plays, then the page leaves (lib/protoStage). */
  const leave = useCallback(() => { leaveProtoStage(onEscape ?? onClose); }, [onClose, onEscape]);
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    /* ESCAPE WHILE THE KEYBOARD IS ON THE SHEET closes it and goes no further, as the stage's card did: a chord, a
     * held key and a composing press are not this key, and a press the piece already took is its own. */
    if (!plainEscape(event.nativeEvent) || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    markEscapeSpent();
    if (proto) leave();
    else (onEscape ?? onClose)();
  }, [onClose, onEscape, proto, leave]);
  /* THE DESIGN STAGE SHOWS ONCE THE SHEET STANDS IN ITS PLACE, and goes with it (components/terminal/Console). */
  const inCover = proto && protoSlot !== null;
  useLayoutEffect(() => {
    if (!inCover) return undefined;
    noteProtoSheetUp(true);
    return () => { noteProtoSheetUp(false); };
  }, [inCover]);
  const slimHead = proto || reading;
  useLayoutEffect(() => {
    const head = headRef.current;
    return head === null ? undefined : watchStageHead(head);
  }, [slimHead, name, address, inCover]);
  /* The mark carries the whole name (and the path) for a pointer at rest, since either may be left out of the head. */
  const markTitle = address !== '' && !slimHead ? `${name}\n${address}` : name;
  /* THE SIZE CONTROL asks for the other size (see BESIDE THE CHAT above); the chat never does. */
  const sizeWords = size === 'side' ? LANE_STAGE_WORDS.grow : LANE_STAGE_WORDS.shrink;
  const sizePress = useCallback(() => { if (size !== undefined) onSize?.(size === 'side' ? 'flip' : 'side'); }, [size, onSize]);
  const sheet = (
    <section
      ref={sheetRef}
      className={[css.sheet, proto || reading ? css.proto : '', gone !== undefined ? css.slim : ''].filter(Boolean).join(' ')}
      role="dialog"
      aria-label={name}
      data-lane-sheet={kind}
      data-lane-sheet-key={pieceKey}
      data-proto-sheet={proto ? '' : undefined}
      data-document-sheet={reading ? '' : undefined}
      data-lane-sheet-slim={gone !== undefined ? '' : undefined}
      data-lane-sheet-beside={beside ? '' : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      {proto || reading ? (
        

        <header ref={headRef} className={css.protoHead} data-lane-sheet-head="" data-proto-head="" data-tip={tip(reading ? name : undefined)}>
          {head !== undefined ? <HeadWho head={head} /> : !reading && <span className={css.mark} aria-hidden="true" data-tip={tip(markTitle)} data-lane-sheet-mark="">{mark}</span>}
          <span className={`${css.name} ${css.protoName} ${head !== undefined ? css.whatName : ''}`} data-lane-sheet-name="">
            {head !== undefined && <span className={css.whatGlyph} aria-hidden="true">{head.glyph}</span>}
            <span className={css.protoWords}>{head?.what ?? name}</span>
          </span>
          {/* The name's own words in its own type, laid out unseen at a width asked and out of the row, so the head can
              tell whether the whole name stands in two lines (lib/stageHeadFit). */}
          <span className={`${css.name} ${css.protoGhost}`} aria-hidden="true" data-proto-name-ghost="">{head?.what ?? name}</span>
          <span className={css.doors} ref={setDoorsSlot} data-lane-sheet-doors="">
            {changed !== null && Number.isFinite(changed) && <span className={css.address} data-document-changed="">Changed {sastWhen(changed, Date.now())}</span>}
          </span>
          <KeepKey keep={kind === 'piece' && gone === undefined ? keep : undefined} className={keys.key} mark={{ glyph: keys.glyph }} />
          <button
            type="button"
            className={keys.key}
            aria-label={PROTO_STAGE_WORDS.backTip}
            data-tip={tip(PROTO_STAGE_WORDS.backTip)}
            data-proto-back=""
            onClick={proto ? leave : onClose}
          >
            <HeadGlyph name="close" className={keys.glyph} />
          </button>
        </header>
      ) : (
        <header ref={headRef} className={css.head} data-lane-sheet-head="">
          {head !== undefined ? (
            <>
              <HeadWho head={head} />
              <span className={`${css.name} ${css.whatName}`} data-lane-sheet-name="">
                <span className={css.whatGlyph} aria-hidden="true">{head.glyph}</span>
                <span>{head.what}</span>
              </span>
            </>
          ) : (
            <>
              <span className={css.mark} aria-hidden="true" data-tip={tip(markTitle)} data-lane-sheet-mark="">{mark}</span>
              <span className={css.name} data-lane-sheet-name="">{name}</span>
            </>
          )}
          {address !== '' && <span className={css.address} data-lane-sheet-address="">{address}</span>}
          <span className={css.doors} ref={setDoorsSlot} data-lane-sheet-doors="" />
          {
}
          <KeepKey keep={kind === 'piece' && gone === undefined ? keep : undefined} className={keys.key} mark={{ glyph: keys.glyph }} />
          {onSize !== undefined && size !== undefined && (
            <button
              type="button"
              className={keys.key}
              aria-label={sizeWords}
              data-tip={tip(sizeWords)}
              data-lane-stage-size={size === 'side' ? 'grow' : 'shrink'}
              onClick={sizePress}
            >
              <SetGlyph name={size === 'side' ? 'ctl-expand' : 'ctl-shrink'} size={16} className={keys.glyph} />
            </button>
          )}
          <button
            type="button"
            className={keys.key}
            aria-label={closeWords}
            data-tip={tip(closeWords)}
            data-lane-sheet-close=""
            onClick={onClose}
          >
            <HeadGlyph name="close" className={keys.glyph} />
          </button>
        </header>
      )}
      <div className={css.body} data-lane-sheet-body="">
        {gone !== undefined ? (
          <p className={css.gone} data-lane-sheet-gone="">{gone}</p>
        ) : kind === 'blank' || body === undefined ? (
          <div className={css.blank} data-lane-sheet-blank="">
            <p className={css.blankLead}>{LANE_SHEET_WORDS.noPage}</p>
            <p className={css.blankMore}>{LANE_SHEET_WORDS.noPageMore}</p>
          </div>
        ) : <SheetBeside.Provider value={beside}>{body(doorsSlot, motion)}</SheetBeside.Provider>}
      </div>
    </section>
  );
  /* On the design stage the sheet stands in the stage's place on the right, and nowhere until that place is there. */
  if (!proto) return sheet;
  return protoSlot === null ? null : createPortal(sheet, protoSlot);
}
