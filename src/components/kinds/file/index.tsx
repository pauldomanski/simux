

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../../store/useStore';
import { isCleared, rowHost, rowId, type AnswerRowRead } from '../../../lib/answers';
import { deliveryTarget } from '../../../lib/artifactDelivery';
import { pressDeliveryDoor } from '../../../lib/deliveryPress';
import { writeClipboard } from '../../../lib/clipboard';
import { WORD_UNREADABLE } from '../../../lib/docxPage';
import { SHEET_UNREADABLE } from '../../../lib/xlsxPage';
import { DECK_UNREADABLE } from '../../../lib/pptxPage';
import { DocPlaceScope } from '../../../lib/framePlace';
import { useTip } from '../../../lib/tips';
import MarkdownBody from '../../chat/Markdown';
import HtmlPage from '../../html/HtmlPage';
import DocActions from '../DocActions';
import { cardKeepOf } from '../cardKeep';
import { useDoneWithNote } from '../NoteBox';
import NoteRead, { DeliveryDoor, NoteDoor, NoteDoors, doorWords } from '../NoteRead';
import { deliveryPath } from '../../../lib/deliveryPath';
import { primaryAction } from '../../../lib/primaryAction';
import { pressableDelivers } from '../../../lib/deliveryPress';
import type { KindProps } from '../types';
import {
  factsLine, fileFactsOf, laneWordsOf, MONO_FAMILIES, peekText, type FileFacts, type LaneWords,
} from './fileFacts';
import { useFileText, type FileText } from './useFileText';
import { useFilePage } from './useWordPage';
import css from './File.module.css';

/** Every word this type puts on screen that is not the note's own, in one place. */
export const FILE_WORDS = {
  copy: 'Copy',
  copied: 'Copied',
  copyFailed: 'Select the words and press Command C.',
  done: 'Done',
  doneTip: 'Files it in Done, as the tick on its row does.',
  filed: 'Filed in Done.',
  filedBefore: 'This one is already in Done.',
  reading: 'Reading the file',
  unread: 'SIMUX cannot show this file here. Open it on your Mac.',
  /** A Word file's first door, whatever the lane wrote for it: SIMUX reads it. */
  read: 'Read',
  wordReading: 'Reading the Word file',
  wordUnread: WORD_UNREADABLE,
  sheetReading: 'Reading the spreadsheet',
  sheetUnread: SHEET_UNREADABLE,
  deckReading: 'Reading the slide deck',
  deckUnread: DECK_UNREADABLE,
  openOnMac: 'Open on your Mac',
  wordsLabel: 'The file, word for word',
  more: (lines: number): string => (lines === 1 ? 'One more line' : `${lines} more lines`),
} as const;

/** How long "Filed in Done." is seen on the stage before it goes back to the chat, as a card's "Sent." is. */
export const FILE_FILED_MS = 1_500;

/** How long a door's own word ("Copied") stays before the door reads as itself again. */
const SAID_MS = 2_400;

/** The doors a file can carry: its own app, the reading sheet, his Downloads, Finder, and the pasteboard. */
type Door = 'app' | 'read' | 'download' | 'finder' | 'copy';

/** WHAT VIEW OPENS, by what the file is: the reading sheet for a file SIMUX can read, and the reader for a file it
 *  reads as a page (a .docx, an .xlsx, a .csv, a .tsv, a .pptx), Finder for a folder, else the file's own app on his Mac. On the stage the sheet is already
 *  open, so View there is the file's own app. */
export function viewDoor(facts: FileFacts, readable: boolean, where: 'inline' | 'stage'): 'read' | 'app' | 'finder' {
  if (facts.family === 'folder') return 'finder';
  return (readable || facts.page) && where === 'inline' ? 'read' : 'app';
}

interface Said {
  tone: 'working' | 'done' | 'fault';
  text: string;
}

/* ---- the file's tile ---------------------------------------------------------------------------------------------- */

function FileTile({ facts, size }: { facts: FileFacts; size: 'sm' | 'md' | 'lg' }): JSX.Element {
  return (
    <span className={`${css.tile} ${css[`tile_${size}`]}`} data-file-tile={facts.family} aria-hidden="true">
      <span className={css.fold} />
      {facts.family === 'folder'
        ? <span className={css.folderMark} />
        : <span className={css.mark}>{facts.mark}</span>}
    </span>
  );
}

/* ---- the lane's words about it ------------------------------------------------------------------------------------ */

function Words({ words, where }: { words: LaneWords; where: 'inline' | 'stage' }): JSX.Element | null {
  if (words.paras.length === 0 && words.bullets.length === 0) return null;
  return (
    <div className={`${css.words} ${where === 'stage' ? css.wordsStage : ''}`} data-file-words="">
      {words.paras.map((para, i) => <p key={`p${i}`} className={css.para}>{para}</p>)}
      {words.bullets.length > 0 && (
        <ul className={css.bullets}>
          {words.bullets.map((bullet, i) => <li key={`b${i}`}>{bullet}</li>)}
        </ul>
      )}
    </div>
  );
}

/* ---- the doors ---------------------------------------------------------------------------------------------------- */

/** One file's doors and the one line under them: each press says what it did, in the inbox's own sentences. */
function useDoors(row: AnswerRowRead, facts: FileFacts, text: FileText | null) {
  const host = rowHost(row);
  const [working, setWorking] = useState<Door | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [copied, setCopied] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => { for (const t of timers.current) window.clearTimeout(t); }, []);
  const later = (fn: () => void): void => { timers.current.push(window.setTimeout(fn, SAID_MS)); };

  const door = (name: 'app' | 'download' | 'finder' | 'dmux', key: Door): void => {
    setSaid(null);
    void pressDeliveryDoor(name, facts.item, host, {
      inTab: false,
      note: { lane: row.lane, file: row.file },
      report: (step) => {
        if (step.kind === 'working') {
          setWorking(key);
          if (step.said !== null) setSaid({ tone: 'working', text: step.said.text });
          return;
        }
        setWorking(null);
        setSaid({ tone: step.said.tone === 'fault' ? 'fault' : 'done', text: step.said.text });
      },
    });
  };

  const copy = (): void => {
    if (text === null || text.state !== 'read') return;
    const words = text.text;
    const nav = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    const said = (ok: boolean): void => {
      if (ok) {
        setCopied(true);
        later(() => setCopied(false));
      } else {
        setSaid({ tone: 'fault', text: FILE_WORDS.copyFailed });
      }
    };
    writeClipboard(words).then(
      () => said(true),
      () => (nav?.writeText === undefined ? Promise.reject(new Error('no pasteboard')) : nav.writeText(words)).then(
        () => said(true),
        () => said(false),
      ),
    );
  };

  /* THE READING DOOR: the file's whole words on the stage, as one sheet, or a Word file's page in the reader. The
   * dropdown folds as the stage takes it, so the words are never shown twice; where the stage does not take notes, the
   * doc pane shows a file it reads, as the inbox did, and a Word file opens on his Mac. */
  const read = (fold: () => void): void => {
    /* The full door, not the note's own: a file opens under its row, and this press asks for the stage's room. */
    const opened = useStore.getState().openNoteFull({ host, lane: row.lane, file: row.file });
    if (opened) fold();
    else door(facts.page ? 'app' : 'dmux', 'read');
  };

  return { working, said, copied, door, copy, read };
}

/* ---- Done: the note filed, as its row's tick files it -------------------------------------------------------------- */

function useFiled(row: AnswerRowRead, onFiled: (() => void) | null) {
  const host = rowHost(row);
  const cleared = useStore((s) => isCleared(s.answerDispositions, row));
  const atOpen = useRef(cleared);
  const filedNow = cleared && !atOpen.current;
  useEffect(() => {
    if (!filedNow || onFiled === null) return undefined;
    const timer = window.setTimeout(onFiled, FILE_FILED_MS);
    return () => window.clearTimeout(timer);
  }, [filedNow, onFiled]);
  const file = (): void => { useStore.getState().tickAnswerGroup(row.lane, row.file, host); };
  return { cleared, filedNow, filedBefore: cleared && atOpen.current, file };
}

function DoneFoot({ row, onFiled, where }: { row: AnswerRowRead; onFiled: (() => void) | null; where: 'inline' | 'stage' }): JSX.Element {
  const tip = useTip();
  const foot = useRef<HTMLDivElement>(null);
  const { filedNow, filedBefore, file } = useFiled(row, onFiled);
  

  const done = useDoneWithNote();
  const press = (): void => {
    if (where === 'stage') { file(); return; }
    done(() => {
      const tick = foot.current?.closest('[data-answer-row]')?.querySelector<HTMLButtonElement>('[data-answer-tick]') ?? null;
      if (tick !== null && tick.getAttribute('aria-pressed') !== 'true') tick.click();
      else file();
    });
  };
  const line = filedNow ? FILE_WORDS.filed : filedBefore ? FILE_WORDS.filedBefore : null;
  return (
    <div ref={foot} className={`${css.foot} ${where === 'stage' ? css.footStage : ''}`}>
      {line !== null && <p className={css.footLine} role="status" data-file-filed="">{line}</p>}
      {!filedNow && !filedBefore && (
        <button type="button" className={css.done} data-file-done="" data-tip={tip(FILE_WORDS.doneTip)} onClick={press}>
          {FILE_WORDS.done}
        </button>
      )}
    </div>
  );
}

/* ---- the card's head: the file as a thing -------------------------------------------------------------------------- */

function Head({ facts, text, size }: { facts: FileFacts; text: FileText | null; size: 'sm' | 'md' }): JSX.Element {
  const read = text !== null && text.state === 'read' ? text : null;
  return (
    <div className={css.head}>
      <FileTile facts={facts} size={size} />
      <div className={css.headWords}>
        <span className={css.title} data-file-title="">{facts.title}</span>
        <span className={css.facts} data-file-facts="">{factsLine(facts, read?.text ?? null, read?.bytes ?? null)}</span>
        <span className={css.name} data-file-name="">{facts.name}</span>
      </div>
    </div>
  );
}

function SaidLine({ said }: { said: Said | null }): JSX.Element {
  /* ITS OWN ROW, UNDER THE DOORS, NEVER BESIDE ONE, AND WHOLE: a long sentence ("Saved to Downloads as" and the file's
   * own name) wraps rather than being cut. Always in the flow, so a reader of the screen hears each sentence; on the
   * stage it keeps one line of room, so the sheet's words do not move when the first sentence comes, and under a row it
   * takes no room until it has something to say. */
  return (
    <p
      className={`${css.said} ${said?.tone === 'fault' ? css.saidFault : ''}`}
      role="status"
      data-file-said={said?.tone ?? ''}
    >
      {said?.text ?? ''}
    </p>
  );
}

/* ---- the peek under the row --------------------------------------------------------------------------------------- */

const PEEK_LINES = 9;

function Peek({ facts, text, copied, onCopy }: {
  facts: FileFacts;
  text: FileText | null;
  copied: boolean;
  onCopy: () => void;
}): JSX.Element {
  const words = text !== null && text.state === 'read' ? peekText(text.text, facts.family) : null;
  const box = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    setOver(el !== null && words !== null && el.scrollHeight > el.clientHeight + 1);
  }, [words]);
  const mono = MONO_FAMILIES.has(facts.family);
  return (
    <div className={css.well} data-file-peek={words === null ? 'reading' : 'read'}>
      <div
        ref={box}
        className={`${css.peek} ${mono ? css.peekMono : css.peekProse} ${over ? css.peekOver : ''} ${words === null ? css.peekReading : ''}`}
        style={{ ['--peek-lines' as string]: String(PEEK_LINES) }}
        data-file-peek-over={over ? '' : undefined}
      >
        {/* COPY RIDES THE WELL'S CORNER, floated, so the first lines wrap around it and nothing is hidden under it. */}
        {words !== null && (
          <button
            type="button"
            className={css.copy}
            data-file-copy=""
            onClick={(event) => { event.stopPropagation(); onCopy(); }}
            aria-label={`${FILE_WORDS.copy}: ${facts.title}`}
          >
            {copied ? FILE_WORDS.copied : FILE_WORDS.copy}
          </button>
        )}
        {words === null ? FILE_WORDS.reading : <span className={css.arrive}>{words}</span>}
      </div>
    </div>
  );
}

/* ---- the two keys ------------------------------------------------------------------------------------------------- */

/** VIEW AND DOWNLOAD, every file's pair (../DocActions). Each key keeps the door's own name in `data-file-door`, so the
 *  reading door is still found as `read` wherever it stands. */
function FileKeys({ facts, doors, view, onRead, tone, size }: {
  facts: FileFacts;
  doors: ReturnType<typeof useDoors>;
  view: 'read' | 'app' | 'finder';
  onRead: () => void;
  tone: 'accent' | 'quiet';
  size: 'sm' | 'md';
}): JSX.Element {
  const working = doors.working;
  return (
    <DocActions
      tone={tone}
      size={size}
      name={facts.title}
      busy={working === 'download' ? 'download' : working === view ? 'view' : null}
      onOpen={() => (view === 'read' ? onRead() : doors.door(view, view))}
      onDownload={() => doors.door('download', 'download')}
      attrs={{ view: { 'data-file-door': view }, download: { 'data-file-door': 'download' } }}
    />
  );
}

/* ---- the two places ------------------------------------------------------------------------------------------------ */

function FileInline({ row, facts, onClose }: { row: AnswerRowRead; facts: FileFacts; onClose: () => void }): JSX.Element {
  const host = rowHost(row);
  const location = useMemo(() => deliveryTarget(facts.item, '~', host), [facts.item, host]);
  const text = useFileText(facts.readKind === null ? null : location, facts.readKind);
  const doors = useDoors(row, facts, text);
  const readable = facts.readKind !== null && text?.state !== 'failed';
  const view = viewDoor(facts, readable, 'inline');
  const cardKeep = useMemo(() => cardKeepOf(row), [row.lane, row.file, row.host]);
  /* EVERY OTHER FILE THE NOTE HANDS HIM keeps its own door under the card (task 488). */
  const delivers = useMemo(() => pressableDelivers(row), [row]);
  const others = useMemo(() => delivers
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => primaryAction(item) !== null && deliveryPath(item) !== facts.path),
  [delivers, facts]);
  /* IN THE ONE ORDER EVERY NOTE OPENED UNDER ITS ROW READS IN (../NoteRead, 18 Oct 2026): the note's whole body under
   * the lead, then the file as a thing he can pick up with its one quiet door worded by its `action:` (Download its
   * second key) and its first lines, then the act: the offer's question with Yes and Not now, or Done. */
  return (
    <div className={css.inlineRead} data-kind-file="inline" data-file-family={facts.family}>
      <NoteRead row={row} kind="file" doneAttrs={{ 'data-file-done': '' }}>
        <div className={css.card} data-file-card="">
          <Head facts={facts} text={text} size="sm" />
          {/* THE TWO DOORS, SIDE BY SIDE ON ONE ROW, and nothing else on it: the first door of a file SIMUX reads (a Word
            * file, a spreadsheet, a slide deck) is Read, SIMUX's word for its reader, whatever the lane's own `action:`
            * said; any other file's door keeps the lane's words. */}
          <div className={css.doors}>
            <NoteDoor
              action={facts.page ? FILE_WORDS.read : doorWords(facts.item)}
              name={facts.title}
              busy={doors.working === 'download' ? 'download' : doors.working === view ? 'view' : null}
              onOpen={() => (view === 'read' ? doors.read(onClose) : doors.door(view, view))}
              download={{
                attrs: { 'data-file-door': 'download' },
                press: () => doors.door('download', 'download'),
              }}
              attrs={{ 'data-file-door': view }}
              keep={cardKeep}
            />
          </div>
          {/* WHAT THE LAST PRESS DID, on its own row under the doors, whole. */}
          <SaidLine said={doors.said} />
          {readable && <Peek facts={facts} text={text} copied={doors.copied} onCopy={doors.copy} />}
          {facts.readKind !== null && text?.state === 'failed' && <p className={css.unread}>{FILE_WORDS.unread}</p>}
        </div>
        {others.length > 0 && (
          <NoteDoors>
            {others.slice(0, 4).map(({ item, index }) => (
              <DeliveryDoor
                key={index}
                row={row}
                item={item}
                index={index}
                delivers={delivers}
                action={doorWords(item)}
                attrs={{ 'data-file-other': '' }}
              />
            ))}
          </NoteDoors>
        )}
      </NoteRead>
    </div>
  );
}

function FileStage({ row, facts, onClose }: { row: AnswerRowRead; facts: FileFacts; onClose: () => void }): JSX.Element {
  const host = rowHost(row);
  const location = useMemo(() => deliveryTarget(facts.item, '~', host), [facts.item, host]);
  const text = useFileText(facts.readKind === null ? null : location, facts.readKind);
  const words = useMemo(() => laneWordsOf(row), [row]);
  const doors = useDoors(row, facts, text);
  const readable = facts.readKind !== null && text?.state !== 'failed';
  const read = text !== null && text.state === 'read' ? text : null;
  const mono = MONO_FAMILIES.has(facts.family);
  const view = viewDoor(facts, readable, 'stage');
  return (
    <div className={css.stage} data-stage-note="file" data-kind-file="stage" data-file-family={facts.family}>
      <div className={css.column}>
        <Words words={words} where="stage" />
        {readable ? (
          <article className={css.sheet} data-file-sheet="">
            <header className={css.sheetHead}>
              <Head facts={facts} text={text} size="md" />
              <div className={css.sheetDoors}>
                <FileKeys facts={facts} doors={doors} view={view} onRead={() => undefined} tone="accent" size="sm" />
              </div>
            </header>
            <SaidLine said={doors.said} />
            <div className={css.sheetBody} tabIndex={0} role="region" aria-label={FILE_WORDS.wordsLabel} data-file-body={read === null ? 'reading' : 'read'}>
              {/* COPY RIDES THE WORDS' CORNER, as it rides the well's under the row: the file's two keys stay View and
                * Download, and taking the words is the words' own act. */}
              {read !== null && (
                <button
                  type="button"
                  className={`${css.copy} ${css.copySheet}`}
                  data-file-copy=""
                  onClick={(event) => { event.stopPropagation(); doors.copy(); }}
                  aria-label={`${FILE_WORDS.copy}: ${facts.title}`}
                >
                  {doors.copied ? FILE_WORDS.copied : FILE_WORDS.copy}
                </button>
              )}
              {read === null ? (
                <p className={css.reading}>{FILE_WORDS.reading}</p>
              ) : facts.family === 'markdown' ? (
                <div className={`${css.arrive} ${css.prose}`}><MarkdownBody text={read.text} mode="final" /></div>
              ) : (
                <pre className={`${css.arrive} ${css.full} ${mono ? css.peekMono : css.peekProse}`}>{read.text}</pre>
              )}
            </div>
          </article>
        ) : (
          <section className={css.object} data-file-object="">
            <FileTile facts={facts} size="lg" />
            <h2 className={css.objectTitle} data-file-title="">{facts.title}</h2>
            <p className={css.objectFacts} data-file-facts="">{factsLine(facts, null, null)}</p>
            <p className={css.objectName} data-file-name="">{facts.name}</p>
            {facts.detail !== null && <p className={css.objectDetail}>{facts.detail}</p>}
            <div className={css.objectDoors}>
              <FileKeys facts={facts} doors={doors} view={view} onRead={() => undefined} tone="accent" size="md" />
            </div>
            {facts.readKind !== null && text?.state === 'failed' && <p className={css.unread}>{FILE_WORDS.unread}</p>}
            <SaidLine said={doors.said} />
          </section>
        )}
        <DoneFoot row={row} onFiled={onClose} where="stage" />
      </div>
    </div>
  );
}

/** Each reader's quiet line while its file is read, and its one plain line when it does not read. */
const READER_LINES = {
  word: { reading: FILE_WORDS.wordReading, unread: FILE_WORDS.wordUnread },
  sheet: { reading: FILE_WORDS.sheetReading, unread: FILE_WORDS.sheetUnread },
  deck: { reading: FILE_WORDS.deckReading, unread: FILE_WORDS.deckUnread },
} as const;

/** A WORD FILE, A SPREADSHEET OR A SLIDE DECK ON THE STAGE: its page in the same full stage reader a handed HTML
 *  document stands in (../document/HtmlDocument), his place kept per note; while it is read, one quiet line; a file that
 *  does not read, one plain line in its own words with Open on your Mac beside it, never a blank stage. A Word file keeps
 *  its own marks (`data-word-page`, `data-word-unread`) beside every reader's. */
function PageStage({ row, facts, reader }: { row: AnswerRowRead; facts: FileFacts; reader: 'word' | 'sheet' | 'deck' }): JSX.Element {
  const host = rowHost(row);
  const location = useMemo(() => deliveryTarget(facts.item, '~', host), [facts.item, host]);
  const page = useFilePage(location, reader);
  const doors = useDoors(row, facts, null);
  const lines = READER_LINES[reader];
  if (page.state === 'page' && location !== null) {
    return (
      <DocPlaceScope.Provider value={rowId(row)}>
        <HtmlPage name={page.title ?? facts.title} body={page.document} location={location} stageDoors={null} reading />
      </DocPlaceScope.Provider>
    );
  }
  const word = reader === 'word';
  return (
    <div
      className={css.wordStage}
      data-stage-note="file"
      data-kind-file="stage"
      data-file-page={page.state}
      data-file-reader={reader}
      data-word-page={word ? page.state : undefined}
    >
      <div className={css.wordColumn}>
        {page.state === 'reading' ? (
          <p className={`${css.wordLine} ${css.wordReading}`} role="status">{lines.reading}</p>
        ) : (
          <>
            <div className={css.wordUnread}>
              <p className={css.wordLine} data-file-unread="" data-word-unread={word ? '' : undefined}>{lines.unread}</p>
              <DocActions
                tone="quiet"
                size="sm"
                name={facts.title}
                labels={{ view: FILE_WORDS.openOnMac }}
                busy={doors.working === 'app' ? 'view' : null}
                onOpen={() => doors.door('app', 'app')}
                attrs={{ view: { 'data-file-door': 'app' } }}
              />
            </div>
            <SaidLine said={doors.said} />
          </>
        )}
      </div>
    </div>
  );
}

/** The chat note stays when the reading door takes the stage. */
const KEEP_IN_CHAT = (): void => undefined;

export default function FilePresenter({ row, where, today, onClose }: KindProps): JSX.Element {
  const facts = useMemo(() => fileFactsOf(row), [row]);
  /* A note that names no file it can hand over draws what SIMUX draws today. */
  if (row === null || facts === null) return <>{today}</>;
  /* In hand under its row, and in the lane's chat. The reading door folds the dropdown as the stage takes the file; in
   * the chat the note stays where it stands, under the sheet, as an update's does. */
  if (where !== 'stage') return <FileInline row={row} facts={facts} onClose={where === 'inline' ? onClose : KEEP_IN_CHAT} />;
  /* A Word file, a spreadsheet and a slide deck stand on the stage as their page, in the reader; every other file as its
   * sheet. */
  return facts.reader !== null
    ? <PageStage key={rowId(row)} row={row} facts={facts} reader={facts.reader} />
    : <FileStage row={row} facts={facts} onClose={onClose} />;
}
