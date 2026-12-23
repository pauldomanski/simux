

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { KindProps } from '../types';
import NoteRead, { DeliveryDoor, NoteDoors, doorWords } from '../NoteRead';
import type { AnswerRowRead, Delivery } from '../../../lib/answers';
import { answerDelivers, noteRowOf, rowAnswerHeadline, rowHost } from '../../../lib/answers';
import { useStore } from '../../../store/useStore';
import type { AskItem } from '../../../lib/ask';
import { deliveryPath, deliveryTarget } from '../../../lib/artifactDelivery';
import { pressableDelivers, pressDeliveryDoor } from '../../../lib/deliveryPress';
import { findLivePage, useLivePage } from '../../../lib/livePage';
import { mediaDoorReading } from '../../../lib/mediaDoor';
import { openPageChat, pageChatKey } from '../../../lib/pageChatFold';
import { notePagePointVersion, PAGE_POINT_WORDS, pagePointKey, togglePointing, usePagePoints } from '../../../lib/pagePoint';
import { defaultPageView, leadFrame, PAGE_VIEWS, rememberedPageView, rememberPageView, type PageView } from '../../../lib/pageView';
import { noteProtoReadOnly, protoNoteKey, protoReadOnly } from '../../../lib/protoStage';
import { sendPageAway, useAwayPage, useOneScreen, useSecondScreenLine, useSecondScreenOn, type AwayPage, type SendHow } from '../../../lib/secondScreen';
import { sastWhen } from '../../../lib/requestsQueue';
import { stagePresentation } from '../../../lib/stageMedia';
import type { StageNote } from '../../../lib/stageNote';
import { isWebPageMedia } from '../../../lib/protoAddress';
import { stageAddressDoor, stagePageDoor } from '../../../lib/stagePage';
import { useTip } from '../../../lib/tips';
import { PageLoadingLine } from '../../html/PageLoadingLine';
import { LivePageFrame, useLaneDisplayName, type LivePageDoor } from '../../media/LivePage';
import { PointLayer, usePointKeys } from '../../media/PagePoints';
import { useMediaDoor } from '../../inbox/GalleryQuestion';
import { pageDocNow, pageHandedOf, prototypeControlsShown, readPageDoc, sayHandedPageBytes, useHandedPageRead, usePageDocVersion, type PageHanded } from './pageDoc';
import { countPage } from '../slug';
import { forgetPageReadOnly, notePageReadOnly, pageNoteReadOnly } from './readOnly';
import { ReadingDownload, viewPage } from './Reading';
import OptionWindow from '../../prototype/OptionWindow';
import { AwayDoors, BackLine, SendKey, useSecondScreenStage } from '../../secondscreen/SecondScreen';
import { EvalKeys } from '../../prototype/PrototypeKey';
import css from './Page.module.css';

/** Every word this type puts on screen. */
export const PAGE_WORDS = {
  live: 'Live',
  updated: 'Updated',
  readOnly: 'Read only',
  both: 'Both',
  desktop: 'Desktop',
  phone: 'Phone',
  reload: 'Reload',
  opening: 'Opening the page',
  widths: 'Page view',
  bothTip: 'The phone layout beside the desktop layout',
  desktopTip: 'The page at the stage’s full width',
  phoneTip: 'The page at a phone’s width',
  reloadTip: 'Start the page again from the top',
  notDesigned: 'This page could not open as designed here.',
  openPdf: 'Open the PDF',
  readOnlyTip: 'Shown as made here, so its buttons and motion do not run.',
} as const;

/** When the lane last wrote the page, in his own zone ("Changed 13:02 (SAST)"): quiet words before LIVE in the head. */
export function changedWords(when: string): string {
  return `Changed ${when}`;
}

/** What the LIVE word says in its tip: who it follows, and when the page last changed. */
export function liveTip(lane: string, written: number | null, now: number): string {
  const head = `Running here, and following ${lane}’s changes by itself.`;
  return written === null ? head : `${head} Changed ${sastWhen(written, now)}.`;
}

/** How long UPDATED stays after a new version is put up, in ms. */
export const PAGE_UPDATED_MS = 4_000;

/** How long the window waits on the door before it shows the reader instead, in ms. The door answers in a moment; a
 *  door that has gone quiet must not hold him in front of an empty window (the door's own wait is 8 seconds). */
export const PAGE_DOOR_WAIT_MS = 1_200;

/** How long the window waits for the page to be put up after the door said it serves it, in ms, before it shows the
 *  reader: a note whose lane has no seat here is never put up. */
export const PAGE_FLIP_WAIT_MS = 2_500;

/** How the page is shown on the stage (lib/pageView): Both, Desktop or Phone. */
export type PageWidth = PageView;

/** One frame of the page in its window: the desktop layout or the phone's. */
type PageSlot = 'desktop' | 'phone';

/** The switch's word and tip for each view. */
const VIEW_WORDS: Record<PageView, { word: string; tip: string }> = {
  both: { word: PAGE_WORDS.both, tip: PAGE_WORDS.bothTip },
  desktop: { word: PAGE_WORDS.desktop, tip: PAGE_WORDS.desktopTip },
  phone: { word: PAGE_WORDS.phone, tip: PAGE_WORDS.phoneTip },
};

/* ---- THE DOORS, in the sheet's head --------------------------------------------------------------------------------- */

function Doors({ slot, state, tipWords, width, onWidth, onReload, changed = null, pointing = false, onPoint = null, second = null, download = null }: {
  slot: HTMLElement | null;
  state: 'live' | 'updated' | 'read' | 'opening';
  tipWords: string;
  width: PageWidth;
  onWidth: (next: PageWidth) => void;
  onReload: (() => void) | null;
  /** When the lane last wrote the page, as he reads a time ("13:02 (SAST)"), or null when its sidecar says none. */
  changed?: string | null;
  /** Pointing at the page is on (lib/pagePoint). */
  pointing?: boolean;
  /** Point, beside Reload: pointing on and off. Null where nothing runs to point at. */
  onPoint?: (() => void) | null;
  /** THE PAGE ON HIS OTHER SCREEN (lib/secondScreen), only while a door can make its window: To other screen after
   *  Point, the head while the page is over there, and the plain line when it came back on its own. Null is today's head
   *  exactly. */
  second?: { away: AwayPage | null; line: string | null; send: (how: SendHow) => void } | null;
  

  download?: { row: AnswerRowRead; handed: PageHanded } | null;
}): JSX.Element | null {
  const tip = useTip();
  /* ONLY ONE SCREEN, said in the head: the head is marked while the line stands, so on a narrow stage the page's name
   * steps back for it and the head keeps its one line (components/secondscreen/SecondScreen.module.css). */
  const oneScreen = useOneScreen();
  const oneOpen = second !== null && second.away === null && oneScreen;
  useLayoutEffect(() => {
    const head = slot?.closest('[data-proto-head]') ?? null;
    if (head === null || !oneOpen) return undefined;
    head.setAttribute('data-second-screen-one-open', '');
    return () => { head.removeAttribute('data-second-screen-one-open'); };
  }, [slot, oneOpen]);
  if (slot === null) return null;
  /* WHILE THE PAGE IS OVER THERE the head says so, quietly, with Bring back: nothing else here acts on a page that is
   * not on this screen. */
  if (second !== null && second.away !== null) {
    return createPortal(
      <span className={css.doors} data-kind-page-doors="" data-second-screen-doors="">
        <AwayDoors away={second.away} doorClass={css.door} stateClass={css.state} dotClass={css.stateDot} />
      </span>,
      slot,
    );
  }
  const word = state === 'updated' ? PAGE_WORDS.updated : state === 'read' ? PAGE_WORDS.readOnly : PAGE_WORDS.live;
  return createPortal(
    <span className={css.doors} data-kind-page-doors="">
      {
}
      {second !== null && second.line !== null && <BackLine words={second.line} className={css.changed} />}
      {changed !== null && <span className={css.changed} data-kind-page-changed="">{changedWords(changed)}</span>}
      {state !== 'opening' && (
        <span
          className={css.state}
          data-kind-page-state={state}
          data-tip={tip(tipWords)}
          tabIndex={0}
          aria-label={`${word}. ${tipWords}`}
        >
          <span className={css.stateDot} aria-hidden="true" />
          {word}
        </span>
      )}
      {PAGE_VIEWS.length > 1 && <span className={css.widths} role="group" aria-label={PAGE_WORDS.widths} data-kind-page-widths="">
        {PAGE_VIEWS.map((w) => (
          <button
            key={w}
            type="button"
            className={css.width}
            aria-pressed={width === w}
            data-kind-page-width-key={w}
            data-tip={tip(VIEW_WORDS[w].tip)}
            onClick={() => onWidth(w)}
          >
            {VIEW_WORDS[w].word}
          </button>
        ))}
      </span>}
      {onReload !== null && (
        <button
          type="button"
          className={css.door}
          data-kind-page-reload=""
          data-tip={tip(PAGE_WORDS.reloadTip)}
          onClick={onReload}
        >
          {PAGE_WORDS.reload}
        </button>
      )}
      {onPoint !== null && (
        <button
          type="button"
          className={css.door}
          aria-pressed={pointing}
          data-kind-page-point={pointing ? 'on' : 'off'}
          data-tip={tip(pointing ? PAGE_POINT_WORDS.stopTip : PAGE_POINT_WORDS.keyTip)}
          onClick={onPoint}
        >
          {PAGE_POINT_WORDS.key}
        </button>
      )}
      {second !== null && <SendKey doorClass={css.door} send={second.send} />}
      {download !== null && <ReadingDownload row={download.row} handed={download.handed} />}
    </span>,
    slot,
  );
}

/** THE FILE BEHIND THE PAGE ON SCREEN, for the head's Download: the note's own page (./pageDoc `pageHandedOf`), when it is
 *  the page standing here (`media`, the path the stage runs; null for the note's own window, which stands as that page).
 *  None for a page at a web address or one the note does not hand him. */
function downloadOf(row: AnswerRowRead | null, media: string | null): { row: AnswerRowRead; handed: PageHanded } | null {
  const handed = pageHandedOf(row);
  if (row === null || handed === null) return null;
  return media === null || handed.target.path === media ? { row, handed } : null;
}

/* ---- THE WINDOW: the frame every state stands in, at once, at its final size ------------------------------------------ */

/** The frames a view draws, desktop first: Both draws the two side by side, each other view one. */
function slotsOf(width: PageWidth): PageSlot[] {
  return width === 'both' ? ['desktop', 'phone'] : [width];
}

/**
 * THE WINDOW, with one box per frame the view draws: the desktop layout fills the window, the phone's stands in a phone
 * shaped column on the stage's ground, beside the desktop's in Both. Each box keeps its key, so switching between views
 * never moves a frame that stays, and a frame that moves would reload.
 */
function Window({ state, width, children, windowRef }: {
  state: string;
  width: PageWidth;
  children: (slot: PageSlot) => ReactNode;
  windowRef?: Ref<HTMLDivElement>;
}): JSX.Element {
  return (
    <div ref={windowRef} className={css.window} data-kind-page={state} data-kind-page-width={width}>
      {slotsOf(width).map((slot) => (
        <div
          key={slot}
          className={[css.view, slot === 'phone' ? css.viewPhone : '', slot === 'phone' && width === 'both' ? css.viewBeside : ''].join(' ')}
          data-kind-page-view={slot}
        >
          {children(slot)}
        </div>
      ))}
    </div>
  );
}

/**
 * THE VIEW A PAGE IS SHOWN IN (lib/pageView): his pick for this page's address, else Both on a stage at least 1200
 * pixels wide and Desktop on a narrower one, the stage being the window's own width, read before the first paint and
 * again as it moves. Also which frame leads in Both: the one already on screen when he switched, whose load the other
 * waits for.
 */
function usePageView(address: string | null, windowRef: RefObject<HTMLElement>): {
  view: PageView;
  pick: (next: PageView) => void;
  lead: PageSlot;
} {
  const [stage, setStage] = useState<number | null>(null);
  const [picked, setPicked] = useState<PageView | null>(() => rememberedPageView(address));
  const view = picked ?? defaultPageView(stage);
  const [lead, setLead] = useState<PageSlot>(() => (picked === 'phone' ? 'phone' : 'desktop'));
  useLayoutEffect(() => {
    const el = windowRef.current;
    if (el === null) return undefined;
    const read = (): void => {
      const width = el.clientWidth;
      setStage((was) => (was === width ? was : width));
    };
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => { watch.disconnect(); };
  }, [windowRef]);
  const pick = useCallback((next: PageView): void => {
    setLead(leadFrame(view, next));
    setPicked(next);
    rememberPageView(address, next);
  }, [view, address]);
  return { view, pick, lead };
}

/** The frame's quiet wait: the page's ground, a fine line along its top, and ONE plain line of words (the lead's L1, 17 Nov
 *  2026: a report opened on a blank stage for seconds): it says the page is opening, by its own name where the note gives
 *  one ("Opening The brand board", audit F15 and F18), and past a few seconds that it is still loading, with the wait's
 *  age, so a slow page never reads as a dead one. */
export function Opening({ name = null }: { name?: string | null } = {}): JSX.Element {
  const words = name !== null && name.trim() !== '' ? `Opening ${name.trim()}` : null;
  return (
    <div className={css.opening} data-kind-page-opening="" role="status" aria-label={words ?? PAGE_WORDS.opening}>
      <span className={css.openingLine} aria-hidden="true" />
      <PageLoadingLine words={words ?? PAGE_WORDS.opening} overlay announce={false} />
    </div>
  );
}

/* ---- TYPING ABOUT THE PAGE OPENS ITS CHAT ----------------------------------------------------------------------------- */

/** A key that types one character into a box: no chord, not Space (the head's buttons take it), not mid composition. */
export function typesALetter(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'isComposing'>): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return false;
  return [...event.key].length === 1 && event.key.trim() !== '';
}

/** Where a press may not be taken for the chat: a field of his own, or the page itself. */
const OWN_KEYS = 'input, textarea, select, iframe, [contenteditable=""], [contenteditable="true"]';

/**
 * A LETTER TYPED WHILE THE KEYBOARD IS ON THE PAGE'S SHEET OPENS THE PAGE'S CHAT, and lands in its box (lib/pageChatFold
 * `openPageChat`), so he can start saying what to change without reaching for anything. Only on the sheet that holds
 * this window: its head, its doors, its own ground. The page itself keeps every key it is given (it runs in its own
 * sandboxed frame, whose keys never reach SIMUX), and so does any field.
 */
export function useTypeToTalk(windowRef: RefObject<HTMLElement>, chatKey: string, on = true): void {
  useEffect(() => {
    if (!on) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !typesALetter(event)) return;
      const sheet = windowRef.current?.closest('[data-lane-sheet]') ?? null;
      const target = event.target;
      if (sheet === null || !(target instanceof Element) || !sheet.contains(target) || target.closest(OWN_KEYS) !== null) return;
      event.preventDefault();
      event.stopPropagation();
      openPageChat(chatKey, event.key);
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [windowRef, chatKey, on]);
}

/* ---- THE PAGE, RUNNING ----------------------------------------------------------------------------------------------- */

function LiveWindow({ page, note, doorsSlot }: { page: AskItem; note: StageNote; doorsSlot: HTMLElement | null }): JSX.Element {
  const door = useMediaDoor();
  /* A LANE'S LIVE PROTOTYPE AT ITS OWN ADDRESS (lib/protoAddress) is this same window, framed at that address
   * (components/media/LivePage): Live, the views, Reload and Point are its own; the media door is never asked of it, and
   * it is not sent to his other screen, whose window draws only a page the door serves. */
  const web = isWebPageMedia(page.media);
  const origin = door.state === 'open' && !web ? door.origin : null;
  const live = useLivePage(page, origin);
  const lane = useLaneDisplayName({ host: note.host, lane: note.lane });
  const windowRef = useRef<HTMLDivElement>(null);
  /* THE PROTOTYPE'S OWN CONTROLS WAIT FOR THE PAGE'S WORD, THE PAGE NEVER DOES (task 848, ask 52dbd4; ./pageDoc
   * `prototypeControlsShown`): while a page handed from outside inbox-details/ may still be the estate's report, it runs
   * here in its read only form, and Live, Reload, Point, its key, To other screen and type to talk come in place once the
   * word says 'page'. The word is read off the copy of the page's own text the frame fetches anyway (`onPageText`). */
  const noteRow = useStore((s): AnswerRowRead | null => noteRowOf(s.answers, note) ?? null);
  useHandedPageRead(noteRow);
  const controls = web || prototypeControlsShown(noteRow);
  const onPageText = useMemo(
    () => (web || controls ? undefined : (text: string | null) => {
      /* THE COPY COULD NOT BE HAD (the door did not answer it): the one read without a press, as the rule's freshness
       * rule allows for a page never read here, so the word still comes in this opening. Only then. */
      if (text === null) {
        const handed = pageHandedOf(noteRow);
        if (handed !== null && handed.target.path === page.media) void readPageDoc(handed.target).catch(() => undefined);
        return;
      }
      sayHandedPageBytes(noteRow, page.media, text);
    }),
    [web, controls, noteRow, page.media],
  );
  useTypeToTalk(windowRef, pageChatKey(note), controls);
  /* A PAGE RUNNING HERE IS NO LONGER READ ONLY, whatever the door said of it before (./readOnly): its next press takes
   * the stage again. */
  useEffect(() => {
    forgetPageReadOnly({ host: note.host, lane: note.lane, file: note.file });
  }, [note.host, note.lane, note.file]);
  const { view: width, pick, lead } = usePageView(page.media, windowRef);
  /* WHAT EACH FRAME HAS LOADED, so in Both the following frame asks only for an address its leader has loaded and takes
   * the page from the cache (LivePage `after`). A frame that leaves the window forgets what it loaded. */
  const [loadedBy, setLoadedBy] = useState<Record<PageSlot, string | null>>({ desktop: null, phone: null });
  const setWidth = (next: PageView): void => {
    setLoadedBy((was) => ({ desktop: next === 'phone' ? null : was.desktop, phone: next === 'desktop' ? null : was.phone }));
    pick(next);
  };
  /* RELOAD: a breaker of the window's own, added to the door's, so the frame asks for the page again and swaps it in. */
  const [again, setAgain] = useState(0);
  /* A page at its own address is reloaded by his own Reload alone: the door's heals are nothing to it. */
  const framed = useMemo<LivePageDoor>(
    () => ({ state: door.state, origin: door.origin, epoch: door.epoch, reload: (web ? 0 : door.reload) + again }),
    [door.state, door.origin, door.epoch, door.reload, again, web],
  );
  /* POINTING AT THE PAGE (lib/pagePoint): its memory is keyed as the chat's box keys his pictures, so the chips there
   * and the markers here are one memory. A new version is the lane's next round, and takes the sent markers away; his
   * own Reload starts the page again and keeps them. A press drops a point and hands the keyboard to the chat's box. */
  const pointKey = pagePointKey({ host: note.host, lane: note.lane, note: note.file, item: page.id });
  const pointing = usePagePoints(pointKey).on;
  usePointKeys(pointKey, controls);
  useEffect(() => {
    notePagePointVersion(pointKey, live.sha);
  }, [pointKey, live.sha]);
  const chatKey = pageChatKey(note);
  /* THE PAGE ON HIS OTHER SCREEN (lib/secondScreen), only while a door can make its window: its key in the head, this
   * screen folded while it is over there (components/terminal/Console reads the same record), Escape and Bring back to
   * return it. */
  const secondOn = useSecondScreenOn() && !web && controls;
  const away = useAwayPage(secondOn ? chatKey : null);
  const line = useSecondScreenLine();
  const title = useStore((s) => {
    const row = noteRowOf(s.answers, note);
    return row === undefined ? page.alt : rowAnswerHeadline(row);
  });
  

  const download = useMemo(() => (web ? null : downloadOf(noteRow, page.media)), [web, noteRow, page.media]);
  const send = (how: SendHow): void => {
    sendPageAway({ note, item: page, title, chatKey, pointKey, how });
  };
  useSecondScreenStage({ on: secondOn, away });
  /* UPDATED, for a moment, when the lane puts up a version after the one he opened. */
  const firstSha = useRef(live.sha);
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (live.sha === firstSha.current) return undefined;
    firstSha.current = live.sha;
    setUpdated(true);
    const timer = window.setTimeout(() => setUpdated(false), PAGE_UPDATED_MS);
    return () => window.clearTimeout(timer);
  }, [live.sha]);
  return (
    <>
      <Doors
        slot={doorsSlot}
        state={!controls ? 'opening' : updated ? 'updated' : 'live'}
        tipWords={liveTip(lane, live.written, Date.now())}
        width={width}
        onWidth={setWidth}
        onReload={controls ? () => setAgain((n) => n + 1) : null}
        changed={live.written === null ? null : sastWhen(live.written, Date.now())}
        pointing={pointing}
        onPoint={controls ? () => togglePointing(pointKey) : null}
        second={secondOn ? { away, line, send } : null}
        download={download}
      />
      <Window state={updated ? 'updated' : 'live'} width={width} windowRef={windowRef}>
        {/* While the page is over there it runs there, not here: this window keeps its place, folded behind the chat. */}
        {(slot) => away !== null ? null : (
          <LivePageFrame
            item={page}
            door={framed}
            surface="window"
            kept
            fill
            at={slot === 'phone' ? 'box' : 'design'}
            waiting={<Opening />}
            onPageText={onPageText}
            after={width === 'both' && slot !== lead ? loadedBy[lead] : undefined}
            onLoaded={(src) => { setLoadedBy((was) => (was[slot] === src ? was : { ...was, [slot]: src })); }}
            overlay={(layout) => (
              <PointLayer
                pointKey={pointKey}
                sha={live.sha}
                width={slot === 'phone' ? 'phone' : 'full'}
                layout={layout}
                onPointed={() => openPageChat(chatKey)}
              />
            )}
          />
        )}
      </Window>
    </>
  );
}

/* ---- A PAGE NOTE, BEFORE THE DOOR HAS ANSWERED ------------------------------------------------------------------------ */

type Asked = 'asking' | 'served' | 'read';

function NoteWindow({ row, note, today, doorsSlot }: {
  row: AnswerRowRead;
  note: StageNote;
  today: ReactNode;
  doorsSlot: HTMLElement | null;
}): JSX.Element {
  /* A LANE'S LIVE PROTOTYPE AT ITS OWN ADDRESS (lib/protoAddress) is put up by the stage itself the moment the note
   * stands there (components/terminal/StageNote), with nothing to ask: this window stands as served meanwhile, and is
   * read as the note's own card only when it is never put up (its lane has no seat here). It comes before any page the
   * note also hands him, as the stage takes it first. */
  const addressDoor = useMemo(() => stageAddressDoor(row), [row]);
  const putsUp = addressDoor !== null;
  /* THE PAGE DOOR THIS NOTE IS, asked exactly as the stage asks it (lib/stagePage): none for a page the door cannot
   * serve, which is read at once. */
  const pageDoor = useMemo(() => {
    if (putsUp) return null;
    const presented = stagePresentation(row);
    if (presented.look !== 'page' || presented.delivery === null) return null;
    const host = rowHost(row);
    const target = deliveryTarget(presented.delivery, '~', host);
    return target === null ? null : stagePageDoor(presented.delivery, target, host, { lane: note.lane, file: note.file });
  }, [row, note.lane, note.file, putsUp]);
  /* The page the note hands him, for its reading view here. */
  const handed = useMemo(() => pageHandedOf(row), [row]);
  const handsPage = useRef(handed !== null);
  handsPage.current = handed !== null;
  /* AN OPENING ALREADY FOUND READ ONLY starts read (lib/protoStage): it left the prototype stage for the lane's own
   * sheet, where this window is drawn again, and the door is not asked twice. */
  const opening = protoNoteKey(note);
  /* READ HERE FROM THE FIRST FRAME: a page the door has already said is read only, which its card's View brings to the
   * stage, is read at once and the door is not asked again. */
  const [settled] = useState(() => handed !== null && pageNoteReadOnly({ host: note.host, lane: note.lane, file: note.file }));
  const [asked, setAsked] = useState<Asked>(
    putsUp && !protoReadOnly(opening) ? 'served' : pageDoor === null || protoReadOnly(opening) || settled ? 'read' : 'asking',
  );
  const windowRef = useRef<HTMLDivElement>(null);
  const { view, pick: setWidth } = usePageView(pageDoor?.media ?? null, windowRef);
  const media = protoReadOnly(opening) || settled ? null : pageDoor?.media ?? null;
  /* A PAGE THE DOOR CANNOT BE ASKED FOR (one on his Mac, the hub or a client's box) is read only from the start: it is
   * remembered before the first paint, and read here. */
  const noteNow = useRef(note);
  noteNow.current = note;
  useLayoutEffect(() => {
    if (pageDoor !== null || settled || handed === null || protoReadOnly(opening)) return;
    const at = noteNow.current;
    notePageReadOnly({ host: at.host, lane: at.lane, file: at.file });
    // Once per opening: the note it names is this window's own, and a new one is a new window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /* READ ONLY IS SAID ONCE, before the frame is drawn: the note then stands as the lane's own sheet, with its box and bar,
   * since there is no page running to prototype (lib/protoStage). */
  useLayoutEffect(() => {
    if (asked === 'read') noteProtoReadOnly(opening);
  }, [asked, opening]);
  useEffect(() => {
    if (media === null) {
      /* A prototype at its own address asks nothing: the stage puts it up, or the wait below reads the note. */
      if (!putsUp) setAsked('read');
      return undefined;
    }
    let live = true;
    setAsked('asking');
    /* A door that has not answered in a moment: the reader, while the stage goes on asking. */
    const quiet = window.setTimeout(() => { if (live) setAsked((was) => (was === 'asking' ? 'read' : was)); }, PAGE_DOOR_WAIT_MS);
    void mediaDoorReading()
      .then((origin) => (origin === null ? null : findLivePage(media, origin)))
      .then((found) => {
        if (!live) return;
        if (found !== null) {
          setAsked((was) => (was === 'asking' ? 'served' : was));
          return;
        }
        /* THE DOOR SAYS READ ONLY: remembered for the note, so its next View reads it at once, and read here now, where
         * his View put it. */
        const at = noteNow.current;
        if (handsPage.current) notePageReadOnly({ host: at.host, lane: at.lane, file: at.file });
        setAsked((was) => (was === 'asking' ? 'read' : was));
      }, () => {
        if (live) setAsked('read');
      });
    return () => {
      live = false;
      window.clearTimeout(quiet);
    };
  }, [media, putsUp]);
  /* SERVED: the stage puts the page up in a moment (lib/stagePage `openPageDoor`), and this window goes with the card.
   * A page that is never put up is read instead. */
  useEffect(() => {
    if (asked !== 'served') return undefined;
    const timer = window.setTimeout(() => setAsked('read'), PAGE_FLIP_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [asked]);
  const reading = asked === 'read';
  

  const runs = usePageRuns(reading ? handed : null);
  /* SIMUX's own reading of a note is one document, never two: read, Both draws it once, at the stage's width. */
  const width: PageWidth = reading && view === 'both' ? 'desktop' : view;
   
  const download = useMemo(() => downloadOf(row, null), [row]);
  return (
    <>
      <Doors
        slot={doorsSlot}
        state={reading ? 'read' : 'opening'}
        tipWords={PAGE_WORDS.readOnlyTip}
        width={width}
        onWidth={setWidth}
        onReload={null}
        download={download}
      />
      <Window state={reading ? 'read' : 'opening'} width={width} windowRef={windowRef}>
        {() => (reading ? (
          <div className={css.reader} data-kind-page-reader="">
            {runs && <NotDesignedLine row={row} />}
            {today}
          </div>
        ) : <Opening />)}
      </Window>
    </>
  );
}

/** WHETHER A PAGE STANDING READ ONLY HAS SOMETHING IN IT THAT RUNS, read off its own bytes once they are read (a script,
 *  a form control or an inner frame: kinds/slug `countPage`). False until read and for a page that cannot be read. */
function usePageRuns(handed: PageHanded | null): boolean {
  const runsOf = (load: ReturnType<typeof pageDocNow>): boolean => {
    if (load === null) return false;
    const count = countPage(load.text);
    return count.scripts > 0 || count.controls > 0 || count.frames > 0;
  };
  const [runs, setRuns] = useState(() => (handed === null ? false : runsOf(pageDocNow(handed.target))));
  const target = handed?.target ?? null;
  const version = usePageDocVersion(target ?? { kind: 'local', path: '' });
  useEffect(() => {
    if (target === null) return undefined;
    let here = true;
    void readPageDoc(target).then((load) => { if (here) setRuns(load.kind === 'html' && runsOf(load)); }, () => undefined);
    return () => { here = false; };
  }, [target?.kind, target?.path, version]);
  return runs;
}



function NotDesignedLine({ row }: { row: AnswerRowRead }): JSX.Element {
  const pdf = useMemo(
    () => answerDelivers(row.body ?? '').find((d) => (d.path ?? '').trim().toLowerCase().endsWith('.pdf')) ?? null,
    [row.body],
  );
  return (
    <p className={css.notDesigned} data-kind-page-not-designed="">
      <span>{PAGE_WORDS.notDesigned}</span>
      {pdf !== null && (
        <button
          type="button"
          className={css.notDesignedDoor}
          data-kind-page-open-pdf=""
          onClick={() => {
            void pressDeliveryDoor('dmux', pdf, rowHost(row), { inTab: false, note: { lane: row.lane, file: row.file } })
              .catch(() => undefined);
          }}
        >
          {PAGE_WORDS.openPdf}
        </button>
      )}
    </p>
  );
}



function PageInHand({ row, today }: { row: AnswerRowRead | null; today: ReactNode }): JSX.Element {
  const handed = useMemo(() => pageHandedOf(row), [row]);
  /* A LANE'S LIVE PROTOTYPE AT ITS OWN ADDRESS (lib/protoAddress) reads here as a page does: its door first, worded by
   * its own `action:`, whose press puts it on the stage running (lib/deliveryPress, lib/stagePage `openAddressDoor`). */
  const address = useMemo(() => stageAddressDoor(row), [row]);
  const delivers = useMemo(() => (row === null ? [] : pressableDelivers(row)), [row]);
  if (row === null || (handed === null && address === null)) return <>{today}</>;
  const pagePath = handed === null ? null : deliveryPath(handed.delivery);
  const isPage = (item: Delivery): boolean => (pagePath !== null && deliveryPath(item) === pagePath)
    || (handed === null && address !== null && (item.href ?? '').trim() === address.address);
  const doors = delivers
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => deliveryPath(item) !== null || (item.href ?? '') !== '');
  const ordered = [...doors.filter(({ item }) => isPage(item)), ...doors.filter(({ item }) => !isPage(item))];
  return (
    <NoteRead row={row} kind="page" doneAttrs={{ 'data-handed-done': '' }}>
      {ordered.length > 0 && (
        <NoteDoors>
          {ordered.map(({ item, index }) => (isPage(item) ? (
            <DeliveryDoor
              key={index}
              row={row}
              item={item}
              index={index}
              delivers={delivers}
              action={doorWords(item)}
              /* A page the door may serve goes up by View; a prototype at its own address by the inbox's own press,
                 which puts it on the stage (lib/deliveryPress). */
              {...(handed === null ? {} : { open: () => { viewPage(row, handed); } })}
              attrs={{ 'data-page-view': '' }}
            />
          ) : (
            <DeliveryDoor key={index} row={row} item={item} index={index} delivers={delivers} action={doorWords(item)} />
          )))}
        </NoteDoors>
      )}
    </NoteRead>
  );
}

/* ---- AN OPTION HE CHOSE TO PROTOTYPE (lib/prototypeThis) --------------------------------------------------------------
 * A picture or a piece of writing from an eval stands on the design stage as a page does, in the option's own window
 * (components/prototype/OptionWindow), and a letter typed on its sheet goes into the chat's box, as on a page. */

function OptionOnStage({ item, note, doorsSlot }: { item: AskItem; note: StageNote; doorsSlot: HTMLElement | null }): JSX.Element {
  const roomRef = useRef<HTMLDivElement>(null);
  useTypeToTalk(roomRef, pageChatKey(note));
  return <OptionWindow item={item} host={note.host} lane={note.lane} doorsSlot={doorsSlot} roomRef={roomRef} />;
}

export default function PagePresenter({ where, row, note, today, doorsSlot }: KindProps): JSX.Element {
  if (where !== 'stage') return <PageInHand row={row} today={today} />;
  if (note === null) return <>{today}</>;
  if (note.kind === 'page' && note.page !== undefined && note.page.kind !== 'page') {
    return <OptionOnStage key={`${note.lane}\n${note.file}\n${note.page.media}`} item={note.page} note={note} doorsSlot={doorsSlot} />;
  }
  if (note.kind === 'page' && note.page !== undefined) {
    return <LiveWindow key={`${note.lane}\n${note.file}`} page={note.page} note={note} doorsSlot={doorsSlot} />;
  }
  /* A ROUND OF PAGES TO JUDGE stands on the eval screen, with Prototype this in the head for the page in front. */
  if (note.kind === 'eval') {
    return (
      <>
        {today}
        <EvalKeys row={row} note={note} doorsSlot={doorsSlot} />
      </>
    );
  }
  if (note.kind === 'card' && row !== null) {
    return <NoteWindow key={`${note.lane}\n${note.file}`} row={row} note={note} today={today} doorsSlot={doorsSlot} />;
  }
  return <>{today}</>;
}
