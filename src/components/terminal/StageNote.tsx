/* A NOTE, FULL ON THE STAGE (the stage prototype, change e, lib/stageProto and lib/stageNote).
 *
 * The body of the one sheet over the chat card (components/lanestage/LaneSheet) when he presses a note in the inbox.
 * Everything here is drawn by the inbox's own parts, unchanged: a question, a decision or an action is the inbox's own
 * card for that note (AnswersPane `AnswerCard`, unfolded, with its reply box, its options or its Done and Could not),
 * and an eval is the eval screen its own tab draws (components/inbox/EvalPane). Only where they stand is new.
 *
 * WHAT IT LOADED, IT KEEPS, as the eval's tab does: a note he answers leaves his inbox, and the sheet still shows it,
 * with the inbox's own "Sent.", until it goes back to the chat by itself a moment later. An eval closes by its own
 * screen's rule; a card closes once the note has left the inbox.
 *
 * A NOTE'S PAGE IS THE PAGE ITSELF, RUNNING (the prototype window, ask 5cef1f, lib/stagePage): the live page eval's own
 * frame (components/media/LivePage), with the live page sandbox, filling the whole sheet, and following the lane's
 * republish by itself through the same poll. Nothing stands over it or under it: the lane's own message box and the
 * bottom bar are under the stage, where they always are.
 *
 * EACH TYPE OF MESSAGE HAS ITS OWN PRESENTER (the kinds seam, components/kinds/registry): this file works out what
 * SIMUX draws today for the note, as above, and hands it to the presenter of the note's type (components/kinds/slug),
 * which draws exactly that until that type's designer draws its own.
 *
 * AND IT STANDS AS HE LEFT IT (the folding inbox, 13 Nov 2026; ./stageKeep): how far down he was in it and the second its
 * film stood at are kept by the note and put back the next time it opens, by any door.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../store/useStore';
import { mkPane } from '../../types/estate';
import { isCleared, noteRowOf, rowHost, rowId, type AnswerRowRead } from '../../lib/answers';
import { cardMoreKey } from '../../lib/cardFold';
import { CardFoldScope, useCardMore } from '../kinds/CardMore';
import type { StageNote as Note } from '../../lib/stageNote';
import { stagePresentation } from '../../lib/stageMedia';
import { deliveryTarget } from '../../lib/artifactDelivery';
import { openAddressDoor, openHeldPageDoor, openPageDoor, stageAddressDoor, stagePageDoor } from '../../lib/stagePage';
import { doorServesPath } from '../../lib/livePage';
import { protoNoteKey, protoReadOnly } from '../../lib/protoStage';
import EvalPane from '../inbox/EvalPane';
import { useMediaDoor } from '../inbox/GalleryQuestion';
import { LivePageFrame } from '../media/LivePage';
import type { AskItem } from '../../lib/ask';
import StageMedia from '../stage/StageMedia';
import { presenterOf } from '../kinds/registry';
import { stageKindSlug } from '../kinds/slug';
import { foldOf } from '../kinds/fold';
import { STAGE_NOTE_SENT_MS, stageNoteGoneLine, stageNoteStanding, stageNoteWasListed } from '../../lib/stageNoteListed';
import { handedPageAwaits, handedPageReadFailed, pageHandedOf, readPageAhead, readPageBehind, useHandedPageRead } from '../kinds/page/pageDoc';
import { Opening } from '../kinds/page';
import { AnswerCard, useAnswerCards } from './AnswersPane';
import { useStageKeeper } from './stageKeep';
import css from './StageNote.module.css';

/** How long the note stays on the stage after it has left the inbox, so "Sent." is seen before the chat comes back (kept in
 *  lib/stageNoteListed, which the sheet's own close reads too). */
export { STAGE_NOTE_SENT_MS };

/** The longest SIMUX's own drawing of a page waits hidden for the door's first word, in ms: past it, it is shown. */
export const STAGE_NOTE_DOOR_WAIT_MS = 400;
const HIDDEN_WHILE_ASKING = { display: 'contents', visibility: 'hidden' } as const;
const SHOWN = { display: 'contents' } as const;

function CardOnStage({ row, onDone }: { row: AnswerRowRead; onDone: () => void }): JSX.Element {
  const id = rowId(row);
  const [openRows, setOpenRows] = useState<Record<string, true>>({ [id]: true });
  /* The card is always open on the stage: closing the card itself would leave a closed row alone on a whole stage (its
   * More row folds only the extras under it). */
  useEffect(() => { if (openRows[id] !== true) setOpenRows({ [id]: true }); }, [openRows, id]);
  const drawn = useMemo(() => [row], [row]);
  const cards = useAnswerCards(openRows, setOpenRows, drawn);
  /* ANSWERED IS GONE FROM THE INBOX: once the note is filed (a reply sent, a decision or an action answered, a tick),
   * the stage goes back to the chat after the inbox's own "Sent." has been seen. */
  const cleared = useStore((s) => isCleared(s.answerDispositions, row));
  useEffect(() => {
    if (!cleared) return undefined;
    const timer = window.setTimeout(onDone, STAGE_NOTE_SENT_MS);
    return () => window.clearTimeout(timer);
  }, [cleared, onDone]);
  

  const frame = useRef<HTMLDivElement>(null);
  const more = useCardMore(cardMoreKey(rowHost(row), id), frame, true);
  return (
    <div className={css.cardColumn}>
      <div ref={frame} className={`sidePane ${css.cardFrame}`} data-closed-card="" data-stage-note-card={id}>
        <CardFoldScope fold={more.fold}>
          <AnswerCard row={row} opts={{ read: true, card: true, onTick: null, folds: true }} cards={cards} />
        </CardFoldScope>
        {more.foot}
      </div>
    </div>
  );
}



export function PageOnStage({ page }: { page: AskItem }): JSX.Element {
  const door = useMediaDoor();
  return <LivePageFrame item={page} door={door} surface="window" fill kept waiting={<Opening />} />;
}

export default function StageNote({ note, onClose, doorsSlot = null }: {
  note: Note;
  onClose: () => void;
  /** The sheet head's doors slot, where a page, a PDF or a picture puts its doors. Null until the head has mounted. */
  doorsSlot?: HTMLElement | null;
}): JSX.Element {
  const answers = useStore((s) => s.answers);
  const marks = useStore((s) => s.answerDispositions);
  const found = useMemo(() => noteRowOf(answers, note), [answers, note.lane, note.file, note.host]);
  /* WHAT HE LEFT IN IT, KEPT BY THE NOTE (./stageKeep): its scroll and its film's second, heard on the sheet's body. */
  const keeper = useRef<HTMLSpanElement | null>(null);
  const keptOf = useMemo(() => ({ host: note.host, lane: note.lane, file: note.file }), [note.host, note.lane, note.file]);
  useStageKeeper(keeper, keptOf);
  const keep = <span ref={keeper} hidden data-stage-keep="" />;
  /* The row as it was when it was opened, kept after it leaves the inbox. */
  const held = useRef<AnswerRowRead | null>(null);
  if (found !== undefined) held.current = found;
  const row = held.current;
  /* The rule's word on the page it hands him, once the reader has read it (kinds/slug `handedPageReads`). */
  const reads = useHandedPageRead(row);
  /* NO FLASH ON THE FIRST OPEN: a page the rule has not judged yet draws the surface's neutral loading state, so a live
   * build never shows the reader's opening and a book never shows the page's frame. The read starts at once. */
  const awaiting = handedPageAwaits(row);
  /* A PAGE THAT COULD NOT BE READ, ITS RETRIES SPENT, ENDS ON WORDS (the checker's probes A and A2, 18 Nov 2026): it is the
   * reader's document, which says in plain words that it could not be read, never the loading line for ever, and it asks
   * the door for nothing. */
  const readFailed = handedPageReadFailed(row);
  useEffect(() => {
    if (awaiting) readPageAhead(row);
    else readPageBehind(row);
  }, [awaiting, row]);
  const evalPane = useMemo(
    () => ({ ...mkPane('REVIEW', 'eval'), evalOf: { host: note.host, lane: note.lane, file: note.file } }),
    [note.host, note.lane, note.file],
  );
  /* A NOTE THAT HANDS HIM MEDIA stands on the stage as that media (ask 644bc9, lib/stageMedia): a page runs full, a PDF
   * stands as its pages, a picture at true size. Everything else keeps the inbox's own card. */
  const presented = useMemo(() => (row === null || note.kind === 'eval' ? null : stagePresentation(row)), [row, note.kind]);
  /* A PAGE THE MEDIA DOOR SERVES RUNS IN THE WINDOW (the prototype window, ask 5cef1f, lib/stagePage). A page note stands
   * as the reader's document below (ask 644bc9), and the window's door was its card's one button, which a page note no
   * longer draws; so the note asks the door itself, exactly as that button did. A page the door serves and trusts runs
   * here, live, following the lane's republish, with the lane's chat beside it; any other stays the reader's document. */
  

  const addressDoor = useMemo(
    () => (note.kind === 'card' && row !== null ? stageAddressDoor(row) : null),
    [note.kind, row],
  );
  const addressKey = addressDoor === null ? null : [addressDoor.of.host, addressDoor.of.lane, addressDoor.of.file, addressDoor.address].join('\n');
  const addressDoorNow = useRef(addressDoor);
  addressDoorNow.current = addressDoor;
  useLayoutEffect(() => {
    const door = addressDoorNow.current;
    if (door !== null) openAddressDoor(door);
  }, [addressKey]);
  const pageDoor = useMemo(() => {
    if (addressDoor !== null) return null;
    /* NO PAGE DOOR WHILE THE RULE HAS NOT JUDGED A DETAILS PAGE under inbox-details/ (14 Nov 2026), which is the report
     * until its bytes say the lane made it. A page anywhere else asks its door from the first frame, as on c9bc5d01f, and
     * only its prototype controls wait for its word (task 848, ask 52dbd4; kinds/page/pageDoc `prototypeControlsShown`). */
    if (awaiting || readFailed) return null;
    if (note.kind !== 'card' || row === null || presented === null || presented.look !== 'page' || presented.delivery === null) return null;
    /* ONLY A PROTOTYPE RUNS WITH ITS CHAT BESIDE IT (components/kinds/fold, fold 3): a report's own page and a document
     * stand on the right as themselves, so neither asks the door for a running page. */
    if (foldOf(row, reads).opens !== 'chat') return null;
    const host = rowHost(row);
    const target = deliveryTarget(presented.delivery, '~', host);
    return target === null ? null : stagePageDoor(presented.delivery, target, host, { lane: note.lane, file: note.file });
  }, [addressDoor, awaiting, readFailed, note.kind, note.lane, note.file, row, presented, reads]);
  const pageKey = pageDoor === null ? null : [pageDoor.of.host, pageDoor.of.lane, pageDoor.of.file, pageDoor.media].join('\n');
  const pageDoorNow = useRef(pageDoor);
  pageDoorNow.current = pageDoor;
  

  const [asking, setAsking] = useState(() => pageDoor !== null && doorServesPath(pageDoor.media) !== false);
  const askingNow = useRef(asking);
  askingNow.current = asking;
  /* A PAGE JUDGED ONLY NOW is asked as a first open is (ask 52dbd4, 16 Nov 2026): while its bytes were unread the stage
   * drew its neutral loading state and no door, so when the word makes it a prototype nothing of SIMUX's own drawing has
   * been seen, and the page the door serves goes up in its place, exactly as when the door is asked from the first frame.
   * Before the paint, so the drawing never shows between. */
  const wasAwaiting = useRef(awaiting);
  useLayoutEffect(() => {
    const door = pageDoorNow.current;
    if (wasAwaiting.current && !awaiting && door !== null && doorServesPath(door.media) !== false) {
      askingNow.current = true;
      setAsking(true);
    }
    wasAwaiting.current = awaiting;
  }, [awaiting]);
  

  useLayoutEffect(() => {
    const door = pageDoorNow.current;
    if (door === null || doorServesPath(door.media) !== true) return;
    openHeldPageDoor(door);
  }, [pageKey]);
  /* This opening, as the page window names it when it settles on SIMUX's reader (lib/protoStage `protoNoteKey`). */
  const openingNow = useRef(protoNoteKey(note));
  openingNow.current = protoNoteKey(note);
  useEffect(() => {
    const door = pageDoorNow.current;
    if (pageKey === null || door === null) return undefined;
    let here = true;
    const stop = (): void => {
      askingNow.current = false;
      if (here) setAsking(false);
    };
    const cap = askingNow.current ? window.setTimeout(stop, STAGE_NOTE_DOOR_WAIT_MS) : null;
    /* Put up on the door's yes unless this opening already reads (the note above), never on the cap's clock. */
    openPageDoor(door, () => here && !protoReadOnly(openingNow.current), (served) => { if (!served) stop(); })
      .then((up) => { if (!up) stop(); }, stop);
    return () => {
      here = false;
      if (cap !== null) window.clearTimeout(cap);
    };
  }, [pageKey]);
  /* WHAT SIMUX DRAWS TODAY for this note, and the type's own presenter, which draws exactly that until its designer
   * draws its own (the kinds seam, components/kinds/registry). */
  let today: JSX.Element;
  if (note.kind === 'page' && note.page !== undefined) {
    today = (
      <div className={css.pageWindow} data-stage-note="page">
        <PageOnStage page={note.page} />
      </div>
    );
  } else if (note.kind === 'eval') {
    today = (
      <div className={css.evalColumn} data-stage-note="eval">
        <EvalPane pane={evalPane} paneIndex={-1} multi={false} focused span={false} onClose={onClose} />
      </div>
    );
  } else if (row !== null && presented !== null && presented.look !== 'card' && presented.delivery !== null) {
    today = (
      <div className={css.mediaColumn} data-stage-note={presented.look}>
        <StageMedia row={row} look={presented.look} delivery={presented.delivery} doorsSlot={doorsSlot} />
      </div>
    );
  } else {
    

    today = (
      <div className={css.stage} data-stage-note="card">
        {row === null ? (
          <p className={css.gone} data-stage-note-gone="">
            {stageNoteGoneLine(stageNoteStanding(note, answers, marks), stageNoteWasListed(note))}
          </p>
        ) : <CardOnStage row={row} onDone={onClose} />}
      </div>
    );
  }
  const openingName = row === null ? null : pageHandedOf(row)?.title ?? null;
  if (awaiting && note.kind === 'card') {
    return <>{keep}<div className={css.reading} data-stage-note="reading"><Opening name={openingName} /></div></>;
  }
  const slug = readFailed && note.kind === 'card' ? 'document' : stageKindSlug(row, note.kind, reads);
  const Presenter = presenterOf(slug);
  const drawn = <Presenter slug={slug} where="stage" row={row} note={note} onClose={onClose} doorsSlot={doorsSlot} today={today} />;
  /* A page the door may serve: its drawing waits hidden for the door's first word (above), in a box that adds no layout. */
  if (pageDoor === null) return <>{keep}{drawn}</>;
  /* WHILE THE DOOR IS ASKED the page's own name stands in words, "Opening <name>", at once on a cold first press (audit F15
   * and F18), never a bare line; the drawing waits hidden beside it. The line comes AFTER the drawing, over it, so the
   * drawing keeps its place among the sheet's children and its kept scroll whether or not the line stands (18 Nov 2026). */
  return <>{keep}<div style={asking ? HIDDEN_WHILE_ASKING : SHOWN} data-stage-note-asking={asking ? '' : undefined}>{drawn}</div>{asking && <div className={css.reading} style={{ position: 'absolute', inset: 0, height: 'auto' }} data-stage-note-asking-line=""><Opening name={openingName} /></div>}</>;
}
