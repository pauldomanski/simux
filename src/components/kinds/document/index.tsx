

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../../store/useStore';
import {
  answerDelivers, isCleared, rowAnswerHeadline, rowHost, rowId, rowLeadSentence, type AnswerRowRead, type Delivery,
} from '../../../lib/answers';
import { deliveryTarget } from '../../../lib/artifactDelivery';
import { pressDeliveryDoor, type DoorSaid } from '../../../lib/deliveryPress';
import { deliveredName, downloadDelivery, type DoorName } from '../../../lib/deliveryDownload';
import { loadLocalPdf, readRemoteBytes } from '../../../lib/doc';
import { isDoorFault } from '../../../lib/deliveryDownload';
import {
  arrivedLine, DOC_FETCH_WORDS, fetchWhy, fetchWhyLine, noteDocFault, retryDoc, useDocTries, watchFetch, type FetchWatch,
} from '../../../lib/docFetch';
import { primaryDeliveryIndex } from '../../../lib/primaryAction';
import type { PdfFacts } from '../../../lib/stageMedia';
import { localPdfFacts, readPdfFacts } from '../../../lib/pdfLocalFacts';
import { askGeneration } from '../../../lib/askMemory';
import { docPlaceKey } from '../../../lib/docPlace';
import { lanePane } from '../../../lib/reply';
import { rowTitle } from '../../../lib/inboxPanelLook';
import { useLaneWords } from '../../../lib/laneWords';
import { useTip } from '../../../lib/tips';
import type { ReadableLocation } from '../../../types/estate';
import {
  grow, ReplyAttachments, ReplyField, ReplyScope, useReplyDrop, useReplyScopeIfMounted, type ReplyTarget,
} from '../../inbox/AskCard';
import askCss from '../../inbox/AskCard.module.css';
import DocActions from '../DocActions';
import { cardKeepOf } from '../cardKeep';
import { wordsOf, type LinkWords } from '../link/place';
import type { KindProps } from '../types';
import HandedInline from '../HandedInline';
import PdfView from '../../stage/PdfView';
import { useDocPlaceScope } from '../../../lib/framePlace';
import { documentKey } from '../../../types/estate';
import css from './Document.module.css';
import HtmlDocument from './HtmlDocument';
import { pageHandedOf } from '../page/pageDoc';
import { readsAsPdfDocument } from '../slug';
import { SAVING_WORDS } from '../../../lib/actWords';

/** Every word this type puts on screen, in one place. */
export const DOCUMENT_WORDS = {
  pages: 'The pages',
  reading: 'Reading the pages',
  noFile: 'SIMUX cannot tell which file this note names.',
  pdfMiss: 'SIMUX could not draw this PDF here. Download it to open it on your Mac.',
  also: 'Also in this note',
  open: 'Open',
  opening: 'Opening',
  saving: SAVING_WORDS,
  field: 'Anything to say about it',
  nothing: 'Nothing to send yet.',
  done: 'Done',
  send: 'Send',
  sending: 'Sending.',
  sent: 'Sent.',
  notSent: 'Not sent. Press Send again.',
  filed: 'Filed in Done.',
  filedBefore: 'This one is already in Done.',
  goesTo: (lane: string): string => `Your words go to ${lane}.`,
  queued: (lane: string): string => `Queued for ${lane}.`,
  sentTo: (lane: string): string => `Sent to ${lane}. Filed in Done.`,
  page: (n: number, title: string): string => `Page ${n} of ${title}`,
} as const;

/** How long "Filed in Done." is seen before the stage goes back to the chat, as a card's "Sent." is. */
export const DOCUMENT_FILED_MS = 1_500;

/** How long a door's own sentence stays under the keys. */
const SAID_MS = 4_000;

/* ---- what the note hands him ---------------------------------------------------------------------------------- */

export interface DocumentParts {
  /** The PDF itself: the note's main delivery. */
  main: Delivery;
  /** Everything else the note hands him with a file or page behind it, in its own order. */
  others: Delivery[];
}

/** The PDF and the rest, read off the note's own words; null when the note names no file to stand on the stage. */
export function documentParts(row: AnswerRowRead | null): DocumentParts | null {
  if (row === null || typeof row.body !== 'string') return null;
  const delivers = answerDelivers(row.body);
  const at = primaryDeliveryIndex(delivers);
  const main = at >= 0 ? delivers[at] : undefined;
  if (main === undefined) return null;
  const others = delivers.filter((item, i) => i !== at && item.kind !== 'deploy' && (item.path ?? '') !== '');
  return { main, others };
}

/** A file's weight in words: "197 KB", "2.4 MB". */
export function weightWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** THE ONE QUIET LINE under the title: its file name, its weight and how many pages, each only when known. */
export function documentLine(name: string, facts: PdfFacts | null, bytes: number | null): string {
  const parts: string[] = [];
  if (name.trim() !== '') parts.push(name.trim());
  if (bytes !== null) parts.push(weightWords(bytes));
  if (facts?.pages != null) parts.push(facts.pages === 1 ? 'One page' : `${facts.pages} pages`);
  return parts.join(' · ');
}

/** THE LANE'S WORDS ABOUT IT, for the panel: every paragraph and bullet, less the lead when the sheet's head already
 *  says it (the head names a note as its inbox row does, lib/inboxPanelLook `rowTitle`). */
export function documentWords(row: AnswerRowRead): LinkWords[] {
  const lead = rowLeadSentence(row)?.trim() ?? '';
  return wordsOf(row, lead !== '' && rowTitle(row).trim() === lead);
}

/* ---- the pages, from the copy the stage reads today --------------------------------------------------------------- */

/** WHERE THE PAGES ARE DRAWN FROM, as the stage reads them today (components/stage/StageMedia): a PDF on his Mac
 *  through the WebView's own PDF view; a PDF on another machine from the copy Download makes, else from its bytes. Its
 *  facts come from the same bytes. */


const PDFS_KEPT = 4;
const pdfsRead = new Map<string, { src: string; facts: PdfFacts | null; bytes: number | null; made: boolean }>();

/** For a suite: forget the PDFs read in this session. */
export function resetPdfsReadForTest(): void {
  pdfsRead.clear();
  savesInFlight.clear();
}

/** ONE SAVE OF A FILE AT A TIME (fix 600): Try again while a save is still running waits on that save, never starts a
 *  second one beside it (a second copy in Downloads, another session on a busy server). */
const savesInFlight = new Map<string, ReturnType<typeof downloadDelivery>>();

function saveOnce(target: Parameters<typeof downloadDelivery>[0]): ReturnType<typeof downloadDelivery> {
  const key = JSON.stringify([target.kind, target.kind === 'remote' ? target.host : '', target.path]);
  const running = savesInFlight.get(key);
  if (running !== undefined) return running;
  const saving = downloadDelivery(target).finally(() => { savesInFlight.delete(key); });
  savesInFlight.set(key, saving);
  return saving;
}

function keepPdf(key: string, read: { src: string; facts: PdfFacts | null; bytes: number | null; made: boolean }): void {
  pdfsRead.delete(key);
  pdfsRead.set(key, read);
  while (pdfsRead.size > PDFS_KEPT) {
    const oldest = pdfsRead.keys().next().value;
    if (oldest === undefined) break;
    const gone = pdfsRead.get(oldest);
    pdfsRead.delete(oldest);
    if (gone?.made === true) URL.revokeObjectURL(gone.src);
  }
}

/** WHY A PDF DID NOT COME, IN ONE PLAIN LINE (fix 600, lib/docFetch): the save's own fault first, since for a file over
 *  the 4 MB a read carries it is the save that carries the file; a busy server, a quiet stream or a passed limit in its
 *  own words; else the door's sentence; else the read's. */
export function pdfMissLine(saveFault: unknown, readDetail: string | null): string {
  const saveDetail = isDoorFault(saveFault) ? saveFault.detail ?? saveFault.message : null;
  const why = fetchWhy(saveDetail) ?? fetchWhy(readDetail);
  if (why !== null) return fetchWhyLine(why);
  if (isDoorFault(saveFault) && saveFault.doorFault !== 'app') return saveFault.message;
  return readDetail ?? DOCUMENT_WORDS.pdfMiss;
}



function usePdf(target: ReadableLocation | null): {
  src: string | null; facts: PdfFacts | null; bytes: number | null; miss: string | null; arrived: string | null;
  again: (() => void) | null;
} {
  const key = target === null ? null : documentKey(target);
  const tried = useDocTries(key);
  const kept = key === null ? null : pdfsRead.get(key) ?? null;
  const [src, setSrc] = useState<string | null>(kept?.src ?? null);
  const [facts, setFacts] = useState<PdfFacts | null>(kept?.facts ?? null);
  const [bytes, setBytes] = useState<number | null>(kept?.bytes ?? null);
  const [miss, setMiss] = useState<string | null>(null);
  const [arrived, setArrived] = useState<string | null>(null);
  const [canAgain, setCanAgain] = useState(false);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    const held = target === null ? undefined : pdfsRead.get(documentKey(target));
    if (held !== undefined) {
      setSrc(held.src);
      setFacts(held.facts);
      setBytes(held.bytes);
      setMiss(null);
      setArrived(null);
      setCanAgain(false);
      return undefined;
    }
    setSrc(null);
    setFacts(null);
    setBytes(null);
    setMiss(null);
    setArrived(null);
    setCanAgain(false);
    if (target === null) {
      setMiss(DOCUMENT_WORDS.noFile);
      return undefined;
    }
    const docKey = documentKey(target);
    noteDocFault(docKey, null);
    let watch: FetchWatch | null = null;
    const settle = (): void => {
      watch?.stop();
      watch = null;
      setArrived(null);
    };
    const failWith = (line: string): void => {
      if (!live) return;
      settle();
      setMiss(line);
      setCanAgain(true);
      noteDocFault(docKey, line);
    };
    const show = (address: string): void => {
      settle();
      setMiss(null);
      setCanAgain(false);
      noteDocFault(docKey, null);
      setSrc(address);
    };
    /* THE VIEWER'S OWN LIMIT: no answer and no new byte for VIEW_QUIET_MS, and it says so; the read goes on, and an
     * answer that comes after still draws the pages. */
    watch = watchFetch(
      target.kind === 'local' ? '' : target.host,
      target.path,
      (progress) => { if (live) setArrived(arrivedLine(progress)); },
      () => {
        if (!live) return;
        setArrived(null);
        setMiss(DOC_FETCH_WORDS.slow);
        setCanAgain(true);
        noteDocFault(docKey, DOC_FETCH_WORDS.slow);
      },
    );
    void (async () => {
      if (target.kind === 'local') {
        const local = await loadLocalPdf(target.path);
        if (!live) return;
        if (local.kind !== 'pdf') { failWith(local.detail); return; }
        show(local.src);
        const read = await localPdfFacts(target.path);
        if (!live || read === null) return;
        setFacts(read.facts);
        setBytes(read.bytes);
        keepPdf(documentKey(target), { src: local.src, facts: read.facts, bytes: read.bytes, made: false });
        return;
      }
      const read = await readRemoteBytes(target.host, target.path);
      if (!live) return;
      let factsRead: PdfFacts | null = null;
      if ('bytes' in read) {
        const facts = await readPdfFacts(read.bytes);
        if (!live) return;
        setFacts(facts);
        setBytes(read.bytes.length);
        factsRead = facts;
      }
      const size = 'bytes' in read ? read.bytes.length : null;
      /* The read answered: a sign of life, so the viewer's quiet clock starts again for the save. */
      watch?.poke();
      let saveFault: unknown = null;
      try {
        const saved = await saveOnce(target);
        const local = await loadLocalPdf(saved.path);
        if (!live) return;
        if (local.kind === 'pdf') {
          show(local.src);
          keepPdf(documentKey(target), { src: local.src, facts: factsRead, bytes: size, made: false });
          return;
        }
      } catch (err) {
        /* No copy on this Mac to frame: the bytes below, else the save's own reason. */
        saveFault = err;
      }
      if (!live) return;
      if ('bytes' in read) {
        const address = URL.createObjectURL(new Blob([read.bytes as BlobPart], { type: 'application/pdf' }));
        keepPdf(documentKey(target), { src: address, facts: factsRead, bytes: size, made: true });
        show(address);
        return;
      }
      failWith(pdfMissLine(saveFault, read.detail));
    })();
    return () => {
      live = false;
      watch?.stop();
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [target, tried]);
  /* A FRAME THE APP'S OWN RULES REFUSE draws blank, so the refusal is said in words instead. */
  useEffect(() => {
    if (src === null || !src.startsWith('blob:')) return undefined;
    const refused = (event: SecurityPolicyViolationEvent): void => {
      if (event.blockedURI.startsWith('blob')) setMiss(DOCUMENT_WORDS.pdfMiss);
    };
    document.addEventListener('securitypolicyviolation', refused);
    return () => document.removeEventListener('securitypolicyviolation', refused);
  }, [src]);
  const again = useCallback((): void => { if (key !== null) retryDoc(key); }, [key]);
  return { src, facts, bytes, miss, arrived, again: canAgain && key !== null ? again : null };
}

/** THE LINE A PDF THAT DID NOT COME STANDS ON: the reason, then Try again, which reads it once more. */
function MissLine({ miss, again }: { miss: string | null; again: (() => void) | null }): JSX.Element {
  return (
    <div className={css.missLine} data-document-miss-line="">
      <p className={css.miss} data-document-miss="" role="status">{miss}</p>
      {again !== null && (
        <button type="button" className={css.again} data-document-again="" onClick={again}>
          {DOC_FETCH_WORDS.tryAgain}
        </button>
      )}
    </div>
  );
}

/** The cover's reading bar, and under it how much has arrived once a save reports bytes. */
function ReadingCover({ name, arrived }: { name: string; arrived: string | null }): JSX.Element {
  return (
    <>
      <span className={css.coverName}>{name}</span>
      <span className={css.waiting} aria-label={DOCUMENT_WORDS.reading} data-document-waiting="" />
      {arrived !== null && <span className={css.arrived} data-document-arrived="" role="status">{arrived}</span>}
    </>
  );
}

/* ---- the pages: the whole PDF, filling the column (components/stage/PdfView) ---------------------------------------- */



function PagesColumn({ src, miss, facts, docName, placePath, arrived, again }: {
  /** The file's path, for the key his place in it is kept by (lib/docPlace); empty keeps none. */
  placePath: string;
  src: string | null;
  miss: string | null;
  facts: PdfFacts | null;
  docName: string;
  arrived: string | null;
  again: (() => void) | null;
}): JSX.Element {
  const scope = useDocPlaceScope();
  return (
    <PdfView
      src={src}
      miss={miss}
      facts={facts}
      label={docName}
      placeKey={placePath === '' ? null : docPlaceKey(scope, 'pdf', placePath)}
      className={css.column}
      roomAttrs={{ role: 'region', 'aria-label': DOCUMENT_WORDS.pages, 'data-document-pages-column': '' }}
      cover={<ReadingCover name={docName} arrived={arrived} />}
      missed={<MissLine miss={miss} again={again} />}
    />
  );
}

/* ---- the doors: View, Download, and the one line under them ------------------------------------------------------ */

type Said = { tone: DoorSaid['tone']; text: string };

function useDoor(item: Delivery, row: AnswerRowRead, view: DoorName): {
  busy: 'view' | 'download' | null;
  said: Said | null;
  press: (which: 'view' | 'download') => void;
} {
  const host = rowHost(row);
  const [busy, setBusy] = useState<'view' | 'download' | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  const press = (which: 'view' | 'download'): void => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    setSaid(null);
    void pressDeliveryDoor(which === 'view' ? view : 'download', item, host, {
      inTab: false,
      note: { lane: row.lane, file: row.file },
      report: (step) => {
        if (step.kind === 'working') {
          setBusy(which);
          setSaid(step.said === null ? null : { tone: 'working', text: step.said.text });
          return;
        }
        setBusy(null);
        setSaid({ tone: step.said.tone, text: step.said.text });
        timer.current = window.setTimeout(() => setSaid(null), SAID_MS);
      },
    });
  };
  return { busy, said, press };
}

function SaidLine({ said, at }: { said: Said | null; at: string }): JSX.Element {
  const tip = useTip();
  /* ALWAYS IN THE FLOW, ONE LINE HIGH, so a door's sentence never moves what stands under it; a longer one is whole in
   * its tip. */
  return (
    <p
      className={`${css.said} ${said?.tone === 'fault' ? css.saidFault : ''}`}
      role="status"
      data-document-said={at}
      data-tip={tip(said === null ? null : said.text)}
    >
      {said?.text ?? ''}
    </p>
  );
}

/** The PDF's own pair: View opens it in its own app on his Mac, where he can zoom, search and print; Download saves it. */
function MainDoors({ item, row, docName }: { item: Delivery; row: AnswerRowRead; docName: string }): JSX.Element {
  const { busy, said, press } = useDoor(item, row, 'app');
  const keep = useMemo(() => cardKeepOf(row), [row.lane, row.file, row.host]);
  return (
    <div className={css.doors}>
      <DocActions
        className={css.pairWide}
        tone="quiet"
        size="md"
        name={docName}
        busy={busy}
        onOpen={() => press('view')}
        onDownload={() => press('download')}
        keep={keep}
        attrs={{ view: { 'data-document-door': 'view' }, download: { 'data-document-door': 'download' } }}
      />
      <SaidLine said={said} at="main" />
    </div>
  );
}

/** Anything else the note hands him: its name, and the same pair. A page or a file SIMUX draws opens in SIMUX. */
function AlsoItem({ item, row }: { item: Delivery; row: AnswerRowRead }): JSX.Element {
  const label = (item.label ?? '').trim() || deliveredName(item.path ?? '');
  const { busy, said, press } = useDoor(item, row, 'dmux');
  const keep = useMemo(() => cardKeepOf(row), [row.lane, row.file, row.host]);
  return (
    <div className={css.alsoItem} data-document-also={item.path ?? ''}>
      <p className={css.alsoLabel}>{label}</p>
      <DocActions
        tone="quiet"
        size="sm"
        name={label}
        busy={busy}
        onOpen={() => press('view')}
        onDownload={() => press('download')}
        keep={keep}
      />
      {said !== null && <SaidLine said={said} at="also" />}
    </div>
  );
}

/* ---- the foot: his answer, then Done or Send ----------------------------------------------------------------------- */

function AnswerFoot({ row, filedNow, filedBefore, laneName }: {
  row: AnswerRowRead;
  filedNow: boolean;
  filedBefore: boolean;
  laneName: string;
}): JSX.Element {
  const scope = useReplyScopeIfMounted();
  if (scope === null) throw new Error('The document\'s answer needs its reply scope');
  const drop = useReplyDrop();
  const host = rowHost(row);
  const typed = scope.draft.trim() !== '' || scope.attachments.some((a) => a.state === 'uploaded');
  const attempt = scope.attemptState;
  const sent = attempt === 'delivered' || attempt === 'queued';
  const fileIt = useCallback((): void => {
    useStore.getState().tickAnswerGroup(row.lane, row.file, host);
  }, [row.lane, row.file, host]);
  const press = (): void => {
    if (scope.sending || scope.uploading) return;
    if (typed) scope.send('');
    else if (!filedBefore) fileIt();
  };
  /* THE ONE LINE OVER THE FIELD: what the key under it will do, then what it did. */
  const line = filedNow
    ? sent
      ? attempt === 'queued' ? scope.attemptReason ?? DOCUMENT_WORDS.queued(laneName) : DOCUMENT_WORDS.sentTo(laneName)
      : DOCUMENT_WORDS.filed
    : attempt === 'submitting' || attempt === 'delivering'
      ? DOCUMENT_WORDS.sending
      : attempt === 'failed'
        ? DOCUMENT_WORDS.notSent
        : filedBefore && !typed
          ? DOCUMENT_WORDS.filedBefore
          : typed ? DOCUMENT_WORDS.goesTo(laneName) : DOCUMENT_WORDS.nothing;
  return (
    <footer className={css.foot} data-document-reply="">
      <p
        className={`${css.summary} ${attempt === 'failed' && !filedNow ? css.summaryFault : ''}`}
        role="status"
        data-document-summary={filedNow ? (sent ? 'sent' : 'filed') : attempt}
      >
        {filedNow && <Tick />}
        <span>{line}</span>
      </p>
      {!filedNow && (
        <>
          <div className={css.field} data-reply-box={rowId(row)} {...drop}>
            <ReplyAttachments />
            <ReplyField>
              <textarea
                className={`${askCss.frameField} ${askCss.fieldGrow}`}
                data-reply-input={rowId(row)}
                data-document-field=""
                rows={1}
                ref={grow}
                value={scope.draft}
                placeholder={DOCUMENT_WORDS.field}
                aria-label={DOCUMENT_WORDS.field}
                readOnly={scope.sending}
                onPaste={scope.paste}
                onChange={(event) => { scope.setDraft(event.target.value); grow(event.currentTarget); }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
                  event.preventDefault();
                  press();
                }}
              />
            </ReplyField>
          </div>
          <button
            type="button"
            className={css.send}
            data-document-send={typed ? 'send' : 'done'}
            data-document-done={typed ? undefined : ''}
            disabled={scope.sending || scope.uploading || (!typed && filedBefore)}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            onClick={press}
          >
            {typed ? DOCUMENT_WORDS.send : DOCUMENT_WORDS.done}
          </button>
        </>
      )}
    </footer>
  );
}

/** The drawn tick of a done state; never a typed glyph. */
function Tick(): JSX.Element {
  return (
    <svg className={css.tick} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="m2.5 7.5 3 3 6-7" />
    </svg>
  );
}

/* ---- the sheet -------------------------------------------------------------------------------------------------------- */

function DocumentDesk({ row, parts, onClose }: {
  row: AnswerRowRead & { body: string };
  parts: DocumentParts;
  onClose: () => void;
}): JSX.Element {
  const host = rowHost(row);
  const { main, others } = parts;
  const target = useMemo(() => deliveryTarget(main, '~', host), [main, host]);
  const { src, facts, bytes, miss, arrived, again } = usePdf(target);
  const name = target === null ? deliveredName(main.path ?? '') : deliveredName(target.path);
  const title = (main.label ?? '').trim() || name;
  const line = documentLine(name, facts, bytes);
  const words = useMemo(() => documentWords(row), [row]);
  const laneName = useLaneWords().words(row.lane, host);

  

  const cleared = useStore((s) => isCleared(s.answerDispositions, row));
  const clearedAtOpen = useRef(cleared);
  const filedNow = cleared && !clearedAtOpen.current;
  useEffect(() => {
    if (!filedNow) return undefined;
    const timer = window.setTimeout(onClose, DOCUMENT_FILED_MS);
    return () => window.clearTimeout(timer);
  }, [filedNow, onClose]);

  /* HIS ANSWER GOES WHERE EVERY EVAL'S DOES: typed into the lane, filed beside the note (components/inbox/AskCard). */
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const replyTarget: ReplyTarget = useMemo(() => ({
    host,
    lane: row.lane,
    note: row.file,
    headline: rowAnswerHeadline(row),
    ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
    id: rowId(row),
    generation: askGeneration(row.body),
  }), [host, row, projects, sessions]);

  /* HIS ANSWER KEEPS THE KEYBOARD. The lane's pane sends the caret home to the message box on every mouseup and wheel
   * inside it (components/terminal/TerminalPane `caretHome`), which took the keys out of the field on the first press
   * and again whenever he scrolled the pages to check a line while typing. A press or a scroll on this sheet is the
   * sheet's own: it goes no further than the sheet, and the field keeps what he types. */
  const own = useCallback((event: { stopPropagation: () => void }) => { event.stopPropagation(); }, []);

  return (
    <div className={css.desk} data-stage-note="pdf" data-kind-document="stage" onMouseUp={own} onWheel={own}>
      <div className={css.grid}>
      <PagesColumn src={src} miss={miss} facts={facts} docName={title} placePath={target === null ? '' : target.path}
        arrived={arrived} again={again} />
      <aside className={css.panel} aria-label={title} data-document-panel="">
        <div className={css.panelScroll}>
          <h2 className={css.title} data-document-title="">{title}</h2>
          {line !== '' && <p className={css.facts} data-document-facts="">{line}</p>}
          <MainDoors item={main} row={row} docName={title} />
          {words.length > 0 && (
            <div className={css.words} data-document-words="">
              {words.map((block, i) => (block.kind === 'para'
                ? <p key={i}>{block.text}</p>
                : <ul key={i}>{block.items.map((item, j) => <li key={j}>{item}</li>)}</ul>))}
            </div>
          )}
          {others.length > 0 && (
            <section className={css.also} aria-label={DOCUMENT_WORDS.also} data-document-also-list="">
              <h3 className={css.alsoHead}>{DOCUMENT_WORDS.also}</h3>
              {others.map((item, i) => <AlsoItem key={`${item.path ?? ''}-${i}`} item={item} row={row} />)}
            </section>
          )}
        </div>
        <ReplyScope key={replyTarget.generation ?? ''} target={replyTarget}>
          <AnswerFoot row={row} filedNow={filedNow} filedBefore={cleared && clearedAtOpen.current} laneName={laneName} />
        </ReplyScope>
      </aside>
      </div>
    </div>
  );
}

/* ---- the reader: the PDF alone, full screen, at his place ------------------------------------------------------------ */

/** THE PDF'S TWO DOORS IN THE READER'S SLIM HEAD (components/lanestage/LaneSheet): View opens it in its own app on his
 *  Mac, Download saves it; what a door says comes back as one short line beside them, never a silent press. */
function ReaderDoors({ item, row, docName }: { item: Delivery; row: AnswerRowRead; docName: string }): JSX.Element {
  const { busy, said, press } = useDoor(item, row, 'app');
  return (
    <span className={css.readerDoors} data-document-reader-doors="">
      {said !== null && (
        <span className={`${css.readerSaid} ${said.tone === 'fault' ? css.saidFault : ''}`} role="status" data-document-said="reader">
          {said.text}
        </span>
      )}
      { }
      <DocActions
        head
        name={docName}
        busy={busy}
        onOpen={() => press('view')}
        onDownload={() => press('download')}
        attrs={{ view: { 'data-document-door': 'view' }, download: { 'data-document-door': 'download' } }}
      />
    </span>
  );
}



function DocumentReader({ row, parts, doorsSlot }: {
  row: AnswerRowRead;
  parts: DocumentParts;
  doorsSlot: HTMLElement | null;
}): JSX.Element {
  const host = rowHost(row);
  const { main } = parts;
  const target = useMemo(() => deliveryTarget(main, '~', host), [main, host]);
  const { src, facts, miss, arrived, again } = usePdf(target);
  const name = target === null ? deliveredName(main.path ?? '') : deliveredName(target.path);
  const title = (main.label ?? '').trim() || name;
  const placeKey = target === null ? null : docPlaceKey(rowId(row), 'pdf', documentKey(target));
  /* A press or a scroll in the reader is the reader's own, so the keys stay on the sheet and scroll the pages. */
  const own = useCallback((event: { stopPropagation: () => void }) => { event.stopPropagation(); }, []);
  return (
    <div className={css.reader} data-stage-note="pdf" data-kind-document="reader" onMouseUp={own} onWheel={own}>
      <PdfView
        src={src}
        miss={miss}
        facts={facts}
        label={title}
        className={css.readerRoom}
        placeKey={placeKey}
        roomAttrs={{ role: 'region', 'aria-label': title, 'data-document-reader': '' }}
        cover={<ReadingCover name={title} arrived={arrived} />}
        missed={<MissLine miss={miss} again={again} />}
      />
      {doorsSlot !== null && createPortal(<ReaderDoors item={main} row={row} docName={title} />, doorsSlot)}
    </div>
  );
}

/* ---- the presenter -------------------------------------------------------------------------------------------------- */

export default function DocumentPresenter({ where, row, note, onClose, today, doorsSlot }: KindProps): JSX.Element {
  const parts = useMemo(() => documentParts(row), [row]);
  

  if (where === 'inline') return <HandedInline row={row} slug="document" today={today} />;
  /* A note whose body has not travelled, or that names no file, keeps what SIMUX draws today. */
  if (where !== 'stage' || row === null || typeof row.body !== 'string' || note === null || note.kind !== 'card' || parts === null) {
    return <>{today}</>;
  }
  const page = pageHandedOf(row);
  if (page !== null) return <HtmlDocument key={rowId(row)} row={row} handed={page} />;
  /* A PDF to read opens in the reader; only a PDF he is asked to judge keeps the desk, its pages beside room to answer. */
  if (readsAsPdfDocument(row)) return <DocumentReader key={rowId(row)} row={row} parts={parts} doorsSlot={doorsSlot} />;
  return <DocumentDesk row={row as AnswerRowRead & { body: string }} parts={parts} onClose={onClose} />;
}
