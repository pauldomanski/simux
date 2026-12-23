

import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store/useStore';
import { reportFailure } from '../../lib/alert';
import { answerId, feedRows, rowHost } from '../../lib/answers';
import { deliveryPath } from '../../lib/artifactDelivery';
import { openAnswerLink, pressDeliveryDoor } from '../../lib/deliveryPress';
import { armEscapeLayer } from '../../lib/escapeLayer';
import {
  cameFull, cameWhen, chooseLaneFilesFilter, chooseLaneFilesScope, emptyLine, FILE_SCOPES, FILES_SHOWN, FILES_WORDS,
  filesView, FILTER_WORDS, laneFileList, laneFilesChoice, laneFilesOpenSeat, laneHasWaitingEval, openingFilter,
  openingLine, openingScope, pinLaneFile, pinnable, pinWords, sameAddress, SCOPE_WORDS, setLaneFilesOpen, unionRows,
  useLaneFilesAutoList, useLaneFilesOpen, useLaneFilesPins,
  type FileFilter, type FileScope, type LaneEval, type LaneFile, type LanePage, type OpenNow,
} from '../../lib/laneFiles';
import type { LaneAddress } from '../../lib/laneMap';
import { openLaneProto, useLaneProto } from '../../lib/laneProto';
import { LANE_READ_WORDS, readLaneNotes, useLaneRead } from '../../lib/laneRead';
import { askItemOf, dropKept, KEPT_WORDS, keptWhen, useKeptCount, useLaneKept, type KeptEntry } from '../../lib/laneSaved';
import { browserProjectOf } from '../../lib/browserPage';
import { backToLane, chatInFront } from '../../lib/chatView';
import { browserDoorLinks, openLinkOnStage } from '../../lib/laneStageDoor';
import { DRIVE_WORDS, useDriveView } from '../../lib/projectDrive';
import { openProjectFolder } from '../../lib/projectFolder';
import { useSilkLooks } from '../../lib/silkLooks';
import { useStageNote } from '../../lib/stageNote';
import { useTip } from '../../lib/tips';
import SetGlyph from '../avatar/SetGlyph';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import { handedPageRead, pageHandedOf } from '../kinds/page/pageDoc';
import { viewPage } from '../kinds/page/Reading';
import head from '../terminal/AgentHeader.module.css';
import KeptKindMark from './KeptKindMark';
import css from './LaneFiles.module.css';

/* ------------------------------------------------------------------ opening what he pressed */

/** AN EVAL OPENS AS THE INBOX OPENS IT: full on its lane's stage, on the eval screen; where the stage cannot take it,
 *  in a tab of its own, as its Open eval does. The panel goes first. */
export function openLaneEval(item: Pick<LaneEval, 'row' | 'title'>): void {
  const of = { host: rowHost(item.row), lane: item.row.lane, file: item.row.file };
  setLaneFilesOpen(null);
  const st = useStore.getState();
  if (st.openNoteOnStage(of, 'eval')) return;
  const opened = st.openEvalTab(of, item.title);
  if (!opened.ok) reportFailure('SIMUX could not open this eval.', opened.detail ?? '');
}

/** A PAGE OPENS AS ITS NOTE CARD'S DOOR OPENS IT: the note's own page by the card's View, any other page by the door the
 *  card draws for it. The panel goes first. */
export function openLanePage(item: Pick<LanePage, 'row' | 'delivery'>): void {
  setLaneFilesOpen(null);
  const handed = pageHandedOf(item.row);
  if (handed !== null && deliveryPath(handed.delivery) === deliveryPath(item.delivery)) {
    viewPage(item.row, handed);
    return;
  }
  void pressDeliveryDoor('dmux', item.delivery, rowHost(item.row), {
    inTab: false, note: { lane: item.row.lane, file: item.row.file },
  }).catch(() => reportFailure('SIMUX could not open this page.'));
}

/** ANY OTHER NOTE OPENS WHERE THE INBOX OPENS IT (ask 0635e2): under its row in the inbox while the inbox lists it, or
 *  full on its lane's stage, by the one door the inbox's own rows take; where neither can take it, as the document it
 *  is. The panel goes first. */
export function openLaneNote(item: Pick<LaneFile, 'row'>): void {
  const of = { host: rowHost(item.row), lane: item.row.lane, file: item.row.file };
  setLaneFilesOpen(null);
  const st = useStore.getState();
  if (st.openNoteOnStage(of, 'card')) return;
  const opened = st.openAnswer(of.lane, of.file, of.host);
  if (!opened.ok) reportFailure('SIMUX could not open this note.', opened.detail ?? '');
}

/** A WEB ADDRESS OPENS AS ITS NOTE CARD'S LINK OPENS IT (ask 1cc7cd): by the inbox's own link door (lib/deliveryPress
 *  `openAnswerLink`, the one web link rule), so a site or a live prototype at an address is one press away. The panel
 *  goes first. */
export function openLaneLink(item: Pick<LaneFile, 'row' | 'delivery'>): void {
  const href = item.delivery?.href ?? null;
  if (href === null || href.trim() === '') {
    openLaneNote(item);
    return;
  }
  setLaneFilesOpen(null);
  openAnswerLink(href, (location) => useStore.getState().openDoc(location));
}

/** ONE PRESS, BY WHAT THE ROW IS. */
export function openLaneFile(item: LaneFile): void {
  if (item.opens === 'eval') {
    openLaneEval(item);
    return;
  }
  if (item.opens === 'page' && item.delivery !== null) {
    openLanePage({ row: item.row, delivery: item.delivery });
    return;
  }
  if (item.opens === 'link') {
    openLaneLink(item);
    return;
  }
  openLaneNote(item);
}

/* ------------------------------------------------------------------ the key */

/** THE KEY, or nothing: drawn only when the prototype's `files` word is on, so without it the header is exactly today's.
 *  Memoised on the seat and its address, as the header's other keys are (tests/perfRenders). Since ask eac10a it is his
 *  folder's key (`FolderKey`, at this file's foot); the old list's key stands in its place only for a test of that list. */
export const LaneFilesKey = memo(function LaneFilesKey({ agentId, host, lane }: {
  agentId: string; host: string; lane: string;
}): JSX.Element | null {
  const on = useSilkLooks().files;
  const auto = useLaneFilesAutoList();
  if (!on) return null;
  return auto ? <FilesKey agentId={agentId} host={host} lane={lane} /> : <FolderKey agentId={agentId} host={host} lane={lane} />;
});

function FilesKey({ agentId, host, lane }: { agentId: string; host: string; lane: string }): JSX.Element {
  const tip = useTip();
  const open = useLaneFilesOpen(agentId);
  /* One yes or no, worked out once per listing (lib/laneFiles), so a sweep that changes nothing for this lane draws
   * nothing again. */
  const waiting = useStore((s) => laneHasWaitingEval(feedRows(s.answers), { host, lane }, s.answerDispositions));
  const key = useRef<HTMLButtonElement | null>(null);
  /* A LANE SWITCH TAKES THE KEY AWAY, AND ITS PANEL GOES WITH IT, so coming back to the lane finds the key shut. */
  useEffect(() => () => {
    if (laneFilesOpenSeat() === agentId) setLaneFilesOpen(null);
  }, [agentId]);
  return (
    <>
      <button
        ref={key}
        type="button"
        className={`${head.shellKey} ${head.termKey}`}
        aria-label={FILES_WORDS.key}
        aria-pressed={open}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-lane-files-key={open ? 'open' : 'shut'}
        data-tip={tip(FILES_WORDS.key)}
        onClick={() => setLaneFilesOpen(open ? null : agentId)}
      >
        <span className={head.termMark} aria-hidden="true">
          <SetGlyph name="ctl-folder" size={15} className={head.shellGlyph} />
          {open && <span className={head.termBar} aria-hidden="true" />}
          {waiting && !open && <span className={css.keyDot} aria-hidden="true" data-lane-files-dot="" />}
        </span>
      </button>
      {open && <FilesPanel keyRef={key} agentId={agentId} host={host} lane={lane} />}
    </>
  );
}

/* ------------------------------------------------------------------ the panel */

/** How wide the panel is, how far under the key it hangs, how near the window's edge it may come, how tall it may grow,
 *  the least it is given, and the room it keeps at the window's foot for the message box and the bottom bar. */
/* 560 since the filters (ask 1cc7cd): room for the six of them, and their counts, on one line. */
const PANEL_WIDTH = 560;
const PANEL_GAP = 8;
const PANEL_EDGE = 16;
const PANEL_MAX = 720;
const PANEL_MIN = 220;
const PANEL_FOOT = 124;

interface Place {
  top: number;
  right: number;
  width: number;
  maxHeight: number;
}

/** WHERE THE PANEL STANDS: under the key, its right edge on the header's last key, at most `most` wide. Null when the key
 *  is not drawn. */
function placeUnder(key: HTMLButtonElement | null, most: number = PANEL_WIDTH): Place | null {
  if (key === null) return null;
  const own = key.getBoundingClientRect();
  const end = key.parentElement?.getBoundingClientRect() ?? own;
  const right = Math.max(PANEL_EDGE, Math.round(window.innerWidth - end.right));
  const width = Math.max(0, Math.min(most, window.innerWidth - right - PANEL_EDGE));
  const top = Math.round(own.bottom + PANEL_GAP);
  const maxHeight = Math.max(PANEL_MIN, Math.min(PANEL_MAX, window.innerHeight - top - PANEL_FOOT));
  return { top, right, width, maxHeight };
}

/** The place, measured as the panel is first drawn (the key is already on screen), so the panel stands in its place
 *  from its first frame and can take the keyboard at once; measured again when the window changes size. */
function usePlace(keyRef: RefObject<HTMLButtonElement | null>, most: number = PANEL_WIDTH): Place | null {
  const [place, setPlace] = useState<Place | null>(() => placeUnder(keyRef.current, most));
  useLayoutEffect(() => {
    const measure = (): void => {
      const next = placeUnder(keyRef.current, most);
      setPlace((was) => (was !== null && next !== null && was.top === next.top && was.right === next.right
        && was.width === next.width && was.maxHeight === next.maxHeight ? was : next));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [keyRef, most]);
  return place;
}

/** A row's name for a screen reader: its parts as sentences, each once. */
function spoken(...parts: Array<string | null>): string {
  return parts
    .map((part) => (part ?? '').trim().replace(/[.!?]+$/, ''))
    .filter((part) => part !== '')
    .join('. ');
}

/* ------------------------------------------------------------------ what is open now */

/** WHAT IS OPEN NOW, read off the app (ask 1cc7cd): the note on this lane's stage, the notes, files and pages in its tabs,
 *  and the address every browser stands at. */
function useOpenNow(agentId: string): OpenNow {
  const stage = useStageNote(agentId);
  const session = useStore((s) => s.sessions[agentId]);
  const pages = useStore((s) => s.browserPages);
  return useMemo((): OpenNow => {
    const notes = new Set<string>();
    const paths = new Set<string>();
    const urls = new Set<string>();
    if (stage !== null) notes.add(answerId(stage.lane, stage.file, stage.host));
    for (const tab of session?.tabs ?? []) {
      for (const pane of tab.panes) {
        if (pane.kind === 'eval' && pane.evalOf !== undefined) notes.add(answerId(pane.evalOf.lane, pane.evalOf.file, pane.evalOf.host));
        if (pane.kind === 'doc' && pane.location !== undefined) paths.add(pane.location.path);
        if (pane.kind === 'web' && pane.url !== undefined && pane.url !== '') urls.add(sameAddress(pane.url));
      }
    }
    for (const page of Object.values(pages)) if (page.address !== '') urls.add(sameAddress(page.address));
    return { notes, paths, urls };
  }, [stage, session, pages]);
}

/* ------------------------------------------------------------------ the keyboard */

/** The keys that move through the rows, each to the row it names. */
const MOVES = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);

/** A key that types a letter, a digit or a mark: it goes to the search field. Space presses what holds the keys. */
function typesAWord(event: ReactKeyboardEvent): boolean {
  return event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey
    && !event.nativeEvent.isComposing;
}

/** THE PIN (pin in Files, ask 8b9ff3): a push pin on the glyph set's own 24 point grid, 1.25 line and round ends, drawn
 *  inline as the set draws its marks; outlined on a row not pinned, filled on one that is. */
function PinGlyph({ filled, size }: { filled: boolean; size: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-lane-files-pin-glyph={filled ? 'pinned' : 'not'}>
      <path d="M8.75 4.25h6.5" />
      <path d="M9.75 4.25l-.5 5.25-2.75 3.25v1.5h11v-1.5l-2.75-3.25-.5-5.25" fill={filled ? 'currentColor' : 'none'} />
      <path d="M12 14.25v5.5" />
    </svg>
  );
}

function FilesPanel({ keyRef, agentId, host, lane }: {
  keyRef: RefObject<HTMLButtonElement | null>; agentId: string; host: string; lane: string;
}): JSX.Element {
  const tip = useTip();
  const feed = useStore((s) => s.answers);
  const marks = useStore((s) => s.answerDispositions);
  const panel = useRef<HTMLDivElement | null>(null);
  const find = useRef<HTMLInputElement | null>(null);
  const address = useMemo((): LaneAddress => ({ host, lane }), [host, lane]);
  /* THE LANE'S OWN READ, once as the panel opens (lib/laneRead): everything it filed, not only the listing's window. */
  const read = useLaneRead(host, lane);
  useEffect(() => { void readLaneNotes(host, lane); }, [host, lane]);
  /* What only the app knows: the lane's prototype (lib/laneProto, the door the header's Prototype key already asks) and
   * what is open now. */
  const proto = useLaneProto(address, panel);
  const open = useOpenNow(agentId);
  const files = useMemo(
    () => laneFileList(unionRows(feedRows(feed), read.rows), address, marks, { proto, reads: handedPageRead, open }),
    [feed, read.rows, marks, address, proto, open],
  );
  const [older, setOlder] = useState(false);
  /* HIS PRESSES IN THIS PANEL: a filter and a scope, each kept for the lane (lib/laneFiles), and what he types. */
  const [filterPick, setFilterPick] = useState<FileFilter | null>(null);
  const [scopePick, setScopePick] = useState<FileScope | null>(null);
  const [query, setQuery] = useState('');
  /* The first row a "Show older" brought, which takes the keyboard once it is drawn. */
  const reveal = useRef<string | null>(null);
  const place = usePlace(keyRef);
  const now = Date.now();
  const choice = laneFilesChoice(address);
  const opening = useMemo(() => openingFilter(files, choice.filter, now), [files, choice.filter]); // eslint-disable-line react-hooks/exhaustive-deps
  const filter = filterPick ?? opening.filter;
  const scope = scopePick ?? openingScope(files, filter, choice.scope, now);
  const why = filterPick === null ? openingLine(opening.filter, opening.why) : null;
  /* HIS PINS FOR THIS LANE (pin in Files): a pinned prototype stands first, whatever the scope. */
  const pins = useLaneFilesPins(address);
  const view = filesView(files, filter, scope, query, now, pins);

  const close = useCallback((): void => {
    setLaneFilesOpen(null);
    keyRef.current?.focus({ preventScroll: true });
  }, [keyRef]);
  const backdrop = useBackdropDismiss(close);
  useEffect(() => armEscapeLayer(() => close()), [close]);

  /* THE KEYBOARD GOES TO THE FIRST ROW AS THE PANEL OPENS, so it can be read and used without the pointer; with no row
   * yet, to the search field. */
  useEffect(() => {
    const first = panel.current?.querySelector<HTMLElement>('[data-lane-files-nav]') ?? find.current ?? panel.current;
    first?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (reveal.current === null) return;
    reveal.current = null;
    panel.current?.querySelectorAll<HTMLElement>('[data-lane-files-row]')[FILES_SHOWN]?.focus();
  }, [older]);
  /* NEVER A STRANDED KEYBOARD: when the list a row stood in changes under it (a filter, a scope, a word typed, or the
   * lane's own read arriving), the keys go to the first row, else to the field, never to the page behind. */
  const shape = `${filter}\u0000${scope}\u0000${query}\u0000${view.rows.length}`;
  useEffect(() => {
    const root = panel.current;
    if (root === null || root.contains(document.activeElement)) return;
    (root.querySelector<HTMLElement>('[data-lane-files-nav]') ?? find.current)?.focus({ preventScroll: true });
  }, [shape]);

  /** A press on a key with the pointer: WebKit never gives it the keys, so it takes them here, after the press (taken
   *  any earlier, Chromium would carry the keyboard's ring onto a key pressed by the pointer). */
  const pressed = (event: { currentTarget: HTMLElement }): void => {
    if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
  };
  const pickFilter = (next: FileFilter): void => {
    setFilterPick(next);
    setOlder(false);
    chooseLaneFilesFilter(address, next, Date.now());
  };
  const pickScope = (next: FileScope): void => {
    setScopePick(next);
    setOlder(false);
    chooseLaneFilesScope(address, next);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const root = panel.current;
    if (root === null || event.defaultPrevented) return;
    const here = document.activeElement as HTMLElement | null;
    const nav = [...root.querySelectorAll<HTMLElement>('[data-lane-files-nav]')];
    const ring = [...root.querySelectorAll<HTMLElement>('[data-lane-files-tab]')];
    const inField = here !== null && here === find.current;
    const group = here?.closest<HTMLElement>('[data-lane-files-keys]') ?? null;
    const stop = (): void => { event.preventDefault(); event.stopPropagation(); };
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    /* TAB WALKS ROUND the field, the filters, the scope and the rows. From a row's pin key (which is not in the ring) it
     * walks on from that row, and Shift Tab goes back to the row itself. */
    if (event.key === 'Tab') {
      if (ring.length === 0) return;
      stop();
      const fromKey = here !== null && here.hasAttribute('data-lane-files-pin')
        ? here.closest('[data-lane-files-item]')?.querySelector<HTMLElement>('[data-lane-files-nav]') ?? null
        : null;
      const at = fromKey !== null ? ring.indexOf(fromKey) : here === null ? -1 : ring.indexOf(here);
      const last = ring.length - 1;
      if (fromKey !== null && event.shiftKey && at >= 0) {
        ring[at]!.focus();
        return;
      }
      ring[event.shiftKey ? (at <= 0 ? last : at - 1) : (at < 0 || at === last ? 0 : at + 1)]!.focus();
      return;
    }
    /* A WORD TYPED ANYWHERE GOES TO THE FIELD, and the search starts from it. */
    if (!inField && typesAWord(event)) {
      stop();
      setQuery((was) => was + event.key);
      setOlder(false);
      find.current?.focus({ preventScroll: true });
      return;
    }
    if (inField) {
      if (event.key === 'ArrowDown' && nav.length > 0) { stop(); nav[0]!.focus(); return; }
      if (event.key === 'Enter' && nav.length > 0) { stop(); nav[0]!.click(); }
      return;
    }
    if (group !== null) {
      const keys = [...group.querySelectorAll<HTMLElement>('button')];
      const at = here === null ? -1 : keys.indexOf(here);
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        stop();
        keys[Math.max(0, Math.min(keys.length - 1, at + (event.key === 'ArrowLeft' ? -1 : 1)))]?.focus();
        return;
      }
      if (event.key === 'Home' || event.key === 'End') { stop(); keys[event.key === 'Home' ? 0 : keys.length - 1]?.focus(); return; }
      if (event.key === 'ArrowDown') { stop(); (nav[0] ?? find.current)?.focus(); return; }
      if (event.key === 'ArrowUp') { stop(); find.current?.focus(); }
      return;
    }
    /* A ROW'S PIN KEY (pin in Files): Enter presses it (Space does by itself), Left goes back to its row, and Up, Down,
     * Home and End move through the rows from its row. Right from a row goes to its key. */
    const pinKey = here !== null && here.hasAttribute('data-lane-files-pin') ? here : null;
    const rowOfKey = pinKey === null ? null : pinKey.closest('[data-lane-files-item]')?.querySelector<HTMLElement>('[data-lane-files-nav]') ?? null;
    if (pinKey !== null && event.key === 'Enter') {
      stop();
      pinKey.click();
      return;
    }
    if (pinKey !== null && event.key === 'ArrowLeft') {
      stop();
      rowOfKey?.focus();
      return;
    }
    if (event.key === 'ArrowRight' && here !== null && here.hasAttribute('data-lane-files-nav')) {
      const key = here.closest('[data-lane-files-item]')?.querySelector<HTMLElement>('[data-lane-files-pin]') ?? null;
      if (key !== null) {
        stop();
        key.focus();
        return;
      }
    }
    if (nav.length === 0) return;
    const at = here === null ? -1 : nav.indexOf(rowOfKey ?? here);
    if (event.key === 'Enter' && at >= 0) {
      stop();
      nav[at]!.click();
      return;
    }
    if (!MOVES.has(event.key)) return;
    stop();
    const last = nav.length - 1;
    let to = at;
    if (event.key === 'Home') to = 0;
    else if (event.key === 'End') to = last;
    else if (event.key === 'ArrowDown') to = at < 0 ? 0 : Math.min(last, at + 1);
    else to = at < 0 ? 0 : Math.max(0, at - 1);
    nav[to]!.focus();
  };

  const shown = older ? view.rows : view.rows.slice(0, FILES_SHOWN);
  const showOlder = (): void => {
    reveal.current = 'all';
    setOlder(true);
  };
  /* THE READ'S ONE LINE: reading, or why only the newest are listed; nothing once it has read. */
  const status = read.kind === 'reading' ? LANE_READ_WORDS.reading : read.kind === 'failed' ? read.line : null;

  const style = place === null
    ? { visibility: 'hidden' as const, top: 0, right: 0, width: PANEL_WIDTH }
    : { top: place.top, right: place.right, width: place.width, maxHeight: place.maxHeight };

  return createPortal(
    <div className={css.backdrop} data-lane-files-backdrop="" {...backdrop}>
      <div
        ref={panel}
        className={css.panel}
        role="dialog"
        aria-label={FILES_WORDS.title}
        tabIndex={-1}
        data-lane-files-panel={lane}
        data-lane-files-filter-on={filter}
        data-lane-files-scope-on={scope}
        style={style}
        onKeyDown={onKeyDown}
      >
        <div className={css.head}>
          <span className={css.title}>{FILES_WORDS.title}</span>
          <span className={css.find}>
            <SetGlyph name="top-search" size={13} className={css.findMark} />
            <input
              ref={find}
              type="text"
              role="searchbox"
              className={css.findField}
              data-lane-files-find=""
              data-lane-files-tab=""
              placeholder={FILES_WORDS.find}
              aria-label={FILES_WORDS.find}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="search"
              value={query}
              onChange={(event) => { setQuery(event.target.value); setOlder(false); }}
            />
          </span>
        </div>
        <div className={css.filters} role="group" aria-label={FILES_WORDS.filters} data-lane-files-keys="filters">
          {view.shown.map((each) => (
            <button
              key={each}
              type="button"
              className={css.filter}
              aria-pressed={each === filter}
              aria-label={`${FILTER_WORDS[each]}, ${view.counts[each]}`}
              data-lane-files-filter={each}
              data-lane-files-tab=""
              onClick={(event) => { pressed(event); pickFilter(each); }}
            >
              {FILTER_WORDS[each]}
              <span className={css.count} aria-hidden="true">{view.counts[each]}</span>
            </button>
          ))}
        </div>
        <div className={css.when}>
          <div className={css.scopes} role="group" aria-label={FILES_WORDS.scopes} data-lane-files-keys="scopes">
            {FILE_SCOPES.map((each) => (
              <button
                key={each}
                type="button"
                className={css.scope}
                aria-pressed={each === scope}
                data-lane-files-scope={each}
                data-lane-files-tab=""
                  onClick={(event) => { pressed(event); pickScope(each); }}
              >
                {SCOPE_WORDS[each]}
              </button>
            ))}
          </div>
          <span className={css.why} data-lane-files-said="" data-lane-files-why={why === null ? undefined : opening.why ?? undefined}>
            {why ?? (shown.some((item) => view.pinned.has(item.key)) ? FILES_WORDS.pinnedFirst : FILES_WORDS.newest)}
          </span>
        </div>
        {status !== null && (
          <p className={css.status} role="status" data-lane-files-read={read.kind}>{status}</p>
        )}
        <div className={css.body} data-lane-files-body="">
          <section className={css.group} aria-label={FILTER_WORDS[filter]} data-lane-files-group="all">
            {files.length === 0 && read.kind !== 'reading' && <p className={css.empty}>{FILES_WORDS.nothing}</p>}
            {files.length > 0 && view.rows.length === 0 && (
              <p className={css.empty} data-lane-files-empty={scope}>{emptyLine(scope, query)}</p>
            )}
            {shown.map((item) => {
              /* PIN IN FILES: a prototype carries its pin key beside its button; a pinned one, its small pin before its name. */
              const canPin = pinnable(item);
              const isPinned = canPin && view.pinned.has(item.key);
              const pinSays = pinWords(item.title, isPinned);
              return (
                <div
                  key={item.key}
                  className={css.item}
                  data-lane-files-item=""
                  data-lane-files-pinnable={canPin ? '' : undefined}
                  data-lane-files-pinned={isPinned ? '' : undefined}
                >
                  <button
                    type="button"
                    className={css.row}
                    data-lane-files-nav=""
                    data-lane-files-tab=""
                    data-lane-files-row={item.opens}
                    data-lane-files-kind={item.word}
                    data-lane-files-is={item.filter}
                    data-lane-files-waiting={item.waiting ? '' : undefined}
                    data-lane-files-open={item.open ? '' : undefined}
                    aria-label={spoken(
                      item.title, item.word, item.line, item.door,
                      item.waiting && item.opens !== 'eval' ? FILES_WORDS.waitsOnYou : null,
                      item.open ? FILES_WORDS.openNow : null, isPinned ? FILES_WORDS.pinned : null, cameFull(item.at),
                    )}
                    onClick={() => openLaneFile(item)}
                  >
                    {item.open && <span className={css.openBar} aria-hidden="true" data-tip={tip(FILES_WORDS.openNow)} />}
                    {item.waiting && <span className={css.dot} aria-hidden="true" />}
                    <span className={css.words}>
                      <span className={css.name}>
                        {isPinned && <span className={css.pinMark} aria-hidden="true" data-lane-files-pin-mark=""><PinGlyph filled size={12} /></span>}
                        {item.title}
                      </span>
                      <span className={css.line} data-lane-files-verdict={item.opens === 'eval' ? '' : undefined}>
                        <span className={css.kind} data-lane-files-word="">{item.word}</span>
                        {item.line !== null && <span>{item.line}</span>}
                      </span>
                    </span>
                    <span className={css.side}>
                      <span className={css.came} data-tip={tip(cameFull(item.at))}>{cameWhen(item.at, now)}</span>
                      {item.door !== null && <span className={css.door} data-lane-files-door="">{item.door}</span>}
                    </span>
                  </button>
                  {canPin && (
                    <button
                      type="button"
                      className={css.pin}
                      aria-pressed={isPinned}
                      aria-label={pinSays}
                      data-tip={tip(pinSays)}
                      data-lane-files-pin=""
                      onClick={(event) => { pressed(event); pinLaneFile(address, item.key, !isPinned); }}
                    >
                      <PinGlyph filled={isPinned} size={16} />
                    </button>
                  )}
                </div>
              );
            })}
            {!older && view.rows.length > FILES_SHOWN && (
              <button
                type="button"
                className={css.older}
                data-lane-files-nav=""
                data-lane-files-tab=""
                data-lane-files-older="all"
                onClick={showOlder}
              >
                {FILES_WORDS.older}
              </button>
            )}
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ================================================================== HIS FOLDER (ask eac10a, 5 Nov 2026)
 * Only what he saved, with Save to folder in the head of whatever he opened (./KeepKey, lib/laneSaved). See this file's
 * head. */

/** The folder panel's width: the panel's own before the old list's filters widened it to 560 (way A, as he passed it). */
const FOLDER_WIDTH = 500;

/** A press on a key with the pointer takes the keyboard after the press, as WebKit never gives it to a button (the old
 *  panel's `pressed`). */
function takeKeys(event: { currentTarget: HTMLElement }): void {
  if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
}

/** The lane in front, its chat in front: Chat view on, and the chat brought back from the terminal or another tab, as the
 *  header's browser key does before it opens a page (components/terminal/AgentHeader `BrowserKey`). A seat that is not
 *  in front is left as it is: the door it opens through brings it forward. */
function frontChat(seat: string): void {
  const st = useStore.getState();
  if (st.agent !== seat) return;
  if (!st.simpleMode) st.setSimpleMode(true);
  const now = useStore.getState();
  if (!chatInFront(seat, now.sessions[seat])) backToLane(seat, now);
}

/** A KEPT NOTE OPENS AS IT OPENED: an eval on the eval screen, full on its lane's stage, as the inbox opens it (in a tab of
 *  its own where the stage cannot take it, as its Open eval does); any other note full on its lane's stage, as its View
 *  opens it (the store's `openNoteFull`), else where the inbox opens it. */
function openKeptNote(of: { host: string; lane: string; file: string }, as: 'card' | 'eval', title: string): void {
  if (as === 'eval') {
    if (useStore.getState().openNoteOnStage(of, 'eval')) return;
    const opened = useStore.getState().openEvalTab(of, title);
    if (!opened.ok) reportFailure('SIMUX could not open this eval.', opened.detail ?? '');
    return;
  }
  if (useStore.getState().openNoteFull(of)) return;
  const opened = useStore.getState().openAnswer(of.lane, of.file, of.host);
  if (!opened.ok) reportFailure('SIMUX could not open this note.', opened.detail);
}

/**
 * A KEPT THING OPENS EXACTLY AS IT OPENED, by the door that opened it (ask eac10a). The panel goes first.
 *   a page running on the stage   by the door the header's Prototype key opens it through (lib/laneProto
 *                                 `openLaneProto`): the page itself on its lane's stage, its chat beside it; where the
 *                                 stage cannot take it, the note full on the stage, as its View opens it
 *   a note                        as above (`openKeptNote`): the eval screen, or its own card full on the stage
 *   a file or page the lane opened on the lane's stage, by the store's `openDoc`, as the chat's own door opens it
 *   a page in the browser         a tab of the lane's project's browser at that address, through the link door
 *                                 (lib/laneStageDoor `openLinkOnStage`), as a link opens; nothing, said in one line,
 *                                 where the project has no browser to give
 */
export function openKept(entry: Pick<KeptEntry, 'ref' | 'title'>, seat: string): void {
  setLaneFilesOpen(null);
  frontChat(seat);
  const ref = entry.ref;
  if (ref.kind === 'page') {
    const of = { host: ref.host, lane: ref.lane, file: ref.file };
    if (!openLaneProto({ ...of, page: askItemOf(ref.page) })) openKeptNote(of, 'card', entry.title);
    return;
  }
  if (ref.kind === 'note') {
    openKeptNote({ host: ref.host, lane: ref.lane, file: ref.file }, ref.as, entry.title);
    return;
  }
  if (ref.kind === 'doc') {
    const opened = useStore.getState().openDoc(ref.location);
    if (!opened.ok) reportFailure('SIMUX could not open this.', opened.detail);
    return;
  }
  /* THE LINK DOOR (the browser audit's fix 9, 16 Nov 2026): a kept web page opens as a tab of the lane's project's
   * browser, as a link does, and never in the older browser. A project with no browser a page can open in opens nothing
   * and says so in one line. */
  const st = useStore.getState();
  const shown = openLinkOnStage(seat, { project: browserProjectOf(st.projects, seat), address: ref.address }, {
    ensure: (project) => useStore.getState().ensureBrowserPage(project),
    addressOf: (view) => useStore.getState().browserPages[view]?.address ?? '',
    setAddress: (view, address) => useStore.getState().setBrowserAddress(view, address),
    ...browserDoorLinks(),
  });
  if (shown === null) reportFailure('SIMUX could not open this page.', "This lane's project has no browser that page can open in.");
}



function FolderKey({ agentId, host, lane }: { agentId: string; host: string; lane: string }): JSX.Element {
  const tip = useTip();
  const panel = useLaneFilesOpen(agentId);
  const address = useMemo((): LaneAddress => ({ host, lane }), [host, lane]);
  const count = useKeptCount(address);
  const project = useStore((s) => s.projects.find((p) => p.agents.some((a) => a.id === agentId)) ?? null);
  const view = useDriveView();
  const open = project !== null && view?.projectId === project.id;
  const key = useRef<HTMLButtonElement | null>(null);
  /* A LANE SWITCH TAKES THE KEY AWAY, AND ITS PANEL GOES WITH IT, so coming back to the lane finds the key shut. */
  useEffect(() => () => {
    if (laneFilesOpenSeat() === agentId) setLaneFilesOpen(null);
  }, [agentId]);
  const name = project?.name ?? '';
  const said = name === '' ? (count > 0 ? KEPT_WORDS.keyCount(count) : KEPT_WORDS.key) : DRIVE_WORDS.laneKey(name, count);
  return (
    <>
      <button
        ref={key}
        type="button"
        className={`${head.shellKey} ${head.termKey}`}
        aria-label={said}
        aria-pressed={open}
        aria-haspopup="dialog"
        data-lane-files-key={open ? 'open' : 'shut'}
        data-lane-folder-key={count}
        data-project-folder-key={project?.id ?? ''}
        data-tip={tip(said)}
        onClick={() => { if (project !== null) openProjectFolder(project, { from: lane }); }}
      >
        <span className={head.termMark} aria-hidden="true">
          <SetGlyph name="ctl-folder" size={15} className={head.shellGlyph} />
          {open && <span className={head.termBar} aria-hidden="true" />}
          {count > 0 && <span className={css.keyCount} data-lane-folder-count={count}>{count > 99 ? '99+' : count}</span>}
        </span>
      </button>
      {panel && <FolderPanel keyRef={key} agentId={agentId} host={host} lane={lane} />}
    </>
  );
}

/** THE FOLDER'S PANEL: what he saved in this lane, newest saved first, or the one line that says how to fill it. */
function FolderPanel({ keyRef, agentId, host, lane }: {
  keyRef: RefObject<HTMLButtonElement | null>; agentId: string; host: string; lane: string;
}): JSX.Element {
  const tip = useTip();
  const address = useMemo((): LaneAddress => ({ host, lane }), [host, lane]);
  const kept = useLaneKept(address);
  const panel = useRef<HTMLDivElement | null>(null);
  const place = usePlace(keyRef, FOLDER_WIDTH);
  const now = Date.now();
  /* A KEPT NOTE OLDER THAN THE INBOX'S WINDOW opens from the lane's own read (lib/laneRead), so it is read as the panel
   * opens, as the old list read it, and only while the folder holds a note. */
  const holdsNote = kept.some((entry) => entry.ref.kind === 'note' || entry.ref.kind === 'page');
  useEffect(() => { if (holdsNote) void readLaneNotes(host, lane); }, [holdsNote, host, lane]);

  const close = useCallback((): void => {
    setLaneFilesOpen(null);
    keyRef.current?.focus({ preventScroll: true });
  }, [keyRef]);
  const backdrop = useBackdropDismiss(close);
  useEffect(() => armEscapeLayer(() => close()), [close]);

  /* THE KEYBOARD GOES TO THE FIRST ROW AS THE PANEL OPENS; with nothing kept, to the panel, so Escape still closes it. */
  useEffect(() => {
    (panel.current?.querySelector<HTMLElement>('[data-lane-folder-nav]') ?? panel.current)?.focus({ preventScroll: true });
  }, []);
  /* NEVER A STRANDED KEYBOARD: a row taken out hands the keys to the row that takes its place, else the one before it,
   * else the panel. */
  const after = useRef<number | null>(null);
  useEffect(() => {
    if (after.current === null) return;
    const at = after.current;
    after.current = null;
    const rows = [...(panel.current?.querySelectorAll<HTMLElement>('[data-lane-folder-nav]') ?? [])];
    (rows[Math.min(at, rows.length - 1)] ?? panel.current)?.focus({ preventScroll: true });
  }, [kept]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const root = panel.current;
    if (root === null || event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const here = document.activeElement as HTMLElement | null;
    const nav = [...root.querySelectorAll<HTMLElement>('[data-lane-folder-nav]')];
    const removeKey = here !== null && here.hasAttribute('data-lane-folder-remove') ? here : null;
    const rowOfKey = removeKey?.closest('[data-lane-folder-item]')?.querySelector<HTMLElement>('[data-lane-folder-nav]') ?? null;
    const stop = (): void => { event.preventDefault(); event.stopPropagation(); };
    /* TAB WALKS ROUND THE ROWS and stays in the panel; from a remove key it walks on from its row, and Shift Tab goes back
     * to the row itself. */
    if (event.key === 'Tab') {
      stop();
      if (nav.length === 0) return;
      if (rowOfKey !== null && event.shiftKey) {
        rowOfKey.focus();
        return;
      }
      const at = here === null ? -1 : nav.indexOf(rowOfKey ?? here);
      const last = nav.length - 1;
      nav[event.shiftKey ? (at <= 0 ? last : at - 1) : (at < 0 || at === last ? 0 : at + 1)]!.focus();
      return;
    }
    /* A ROW'S REMOVE KEY: Right from its row, Left back to it; Enter or Space presses it, as any button. */
    if (removeKey !== null && event.key === 'ArrowLeft') {
      stop();
      rowOfKey?.focus();
      return;
    }
    if (removeKey === null && event.key === 'ArrowRight' && here !== null && here.hasAttribute('data-lane-folder-nav')) {
      const key = here.closest('[data-lane-folder-item]')?.querySelector<HTMLElement>('[data-lane-folder-remove]') ?? null;
      if (key !== null) {
        stop();
        key.focus();
      }
      return;
    }
    if (nav.length === 0 || !MOVES.has(event.key)) return;
    stop();
    const at = here === null ? -1 : nav.indexOf(rowOfKey ?? here);
    const last = nav.length - 1;
    let to = at;
    if (event.key === 'Home') to = 0;
    else if (event.key === 'End') to = last;
    else if (event.key === 'ArrowDown') to = at < 0 ? 0 : Math.min(last, at + 1);
    else to = at < 0 ? 0 : Math.max(0, at - 1);
    nav[to]!.focus();
  };

  const style = place === null
    ? { visibility: 'hidden' as const, top: 0, right: 0, width: FOLDER_WIDTH }
    : { top: place.top, right: place.right, width: place.width, maxHeight: place.maxHeight };

  return createPortal(
    <div className={css.backdrop} data-lane-files-backdrop="" {...backdrop}>
      <div
        ref={panel}
        className={css.panel}
        role="dialog"
        aria-label={KEPT_WORDS.title}
        tabIndex={-1}
        data-lane-folder-panel={lane}
        data-lane-folder-holds={kept.length}
        style={style}
        onKeyDown={onKeyDown}
      >
        <div className={`${css.head} ${css.folderHead}`}>
          <span className={css.title}>{KEPT_WORDS.title}</span>
        </div>
        <div className={css.body} data-lane-folder-body="">
          <section className={css.group} aria-label={KEPT_WORDS.title}>
            {kept.length === 0 && <p className={css.empty} data-lane-folder-empty="">{KEPT_WORDS.empty}</p>}
            {kept.map((entry, index) => {
              const word = KEPT_WORDS.kinds[entry.kind];
              const when = keptWhen(entry.savedAt, now);
              const removeSays = KEPT_WORDS.remove;
              return (
                <div key={entry.id} className={`${css.item} ${css.keptItem}`} data-lane-folder-item="">
                  <button
                    type="button"
                    className={`${css.row} ${css.keptRow}`}
                    data-lane-folder-nav=""
                    data-lane-folder-row={entry.kind}
                    aria-label={spoken(entry.title, word, `${when.charAt(0).toUpperCase()}${when.slice(1)}`)}
                    onClick={() => openKept(entry, agentId)}
                  >
                    <KeptKindMark kind={entry.kind} className={css.keptMark} />
                    <span className={css.words}>
                      <span className={`${css.name} ${css.keptName}`} data-lane-folder-name="">{entry.title}</span>
                      <span className={`${css.line} ${css.keptLine}`}>
                        <span className={css.keptKind} data-lane-folder-word="">{word}</span>
                        <span className={css.keptWhen} data-lane-folder-when="">{when}</span>
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={css.remove}
                    aria-label={removeSays}
                    data-tip={tip(removeSays)}
                    data-lane-folder-remove=""
                    onClick={(event) => {
                      takeKeys(event);
                      after.current = index;
                      dropKept(address, entry.id);
                    }}
                  >
                    <SetGlyph name="ctl-close" size={14} />
                  </button>
                </div>
              );
            })}
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
