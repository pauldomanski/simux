

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../../store/useStore';
import { answerBody, answerDelivers, rowAnswerHeadline, rowHost, type AnswerRowRead, type Delivery } from '../../../lib/answers';
import { deliveryPath, deliveryTarget } from '../../../lib/artifactDelivery';
import { hasDetails } from '../../../lib/detailsBlock';
import { unmarkCut } from '../../../lib/cutMark';
import { pressDelivery } from '../../../lib/deliveryPress';
import type { DocLoad } from '../../../lib/doc';
import { pageDocNow, readPageDoc, usePageDocVersion } from '../page/pageDoc';
import { keepNotePlace, notePlace } from '../../../lib/notePlace';
import type { HtmlNode } from '../../../lib/html';
import { primaryAction, primaryDeliveryIndex } from '../../../lib/primaryAction';
import type { ReadableLocation } from '../../../types/estate';
import SetGlyph from '../../avatar/SetGlyph';
import { isPagePath } from '../slug';
import type { KindProps } from '../types';
import NoteRead, { DeliveryDoor, NoteDoors, doorWords } from '../NoteRead';
import css from './Update.module.css';
import { useTip } from '../../../lib/tips';

/** The words this type puts on screen, in one place. */
export const UPDATE_WORDS = {
  door: 'Read the full update',
  done: 'Done',
  doneTip: 'Clear it from your inbox. The note itself stays on the estate.',
  doorTip: 'Opens the full update in the middle, beside this list.',
  sections: 'On this page',
  original: 'Original page',
  reader: 'Read in SIMUX',
  originalTip: 'The page exactly as the lane made it.',
  readerTip: 'Read it in SIMUX\'s own type, with its sections at the left.',
  reading: 'Reading the update',
  missed: 'This update\'s page did not open here.',
} as const;

/** One door a note carries besides its main one, in the card's own list. */
export interface UpdateDoor {
  index: number;
  words: string;
}

/** WHAT AN UPDATE SAYS, read off its own bytes: the words after its headline, its points, and its doors. */
export interface UpdateRead {
  /** Paragraph words that are not the headline the row already shows. */
  paras: string[];
  /** Its bullets, as plain sentences. */
  points: string[];
  /** Every delivery the note names, for the inbox's own press. */
  delivers: Delivery[];
  /** The details page: its index and the lane's words for it. Null for a note with no page. */
  page: UpdateDoor | null;
  /** Any other file or address it hands over. */
  others: UpdateDoor[];
}

const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;

/** A line as he reads it: no markdown marks, no link targets. */
export function plainWords(line: string): string {
  return line
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** READ AN UPDATE. `headline` is what the row already says (the note's lead sentence), so it is never said twice: an
 *  opening paragraph that starts with it gives only what follows it. */
export function readUpdate(body: string, headline: string): UpdateRead {
  const said = plainWords(unmarkCut(headline));
  const paras: string[] = [];
  const points: string[] = [];
  let first = true;
  let para: string[] = [];
  const endPara = (): void => {
    if (para.length === 0) return;
    let words = plainWords(para.join(' '));
    para = [];
    if (first) {
      first = false;
      if (said !== '' && words.startsWith(said)) words = words.slice(said.length).trim();
    }
    if (words !== '') paras.push(words);
  };
  for (const raw of answerBody(body).split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) { endPara(); continue; }
    const bullet = BULLET.exec(raw);
    if (bullet !== null) {
      endPara();
      first = false;
      const words = plainWords(bullet[1] ?? '');
      if (words !== '') points.push(words);
      continue;
    }
    para.push(line);
  }
  endPara();
  const delivers = answerDelivers(body);
  const main = primaryDeliveryIndex(delivers);
  const mainItem = main >= 0 ? delivers[main] : undefined;
  const mainPath = mainItem === undefined ? null : deliveryPath(mainItem);
  /* AN UPDATE'S HTML MAIN DOOR IS ITS DETAILS PAGE, wherever the lane saved it: the kinds seam makes a note handing an
   * HTML page an update only for a details page under inbox-details/ (until its word says the lane made it) or for the
   * estate's own report saved anywhere else once its bytes say so (../slug `isEstateDetailsPage`, ask 52dbd4). */
  const page = mainItem !== undefined && mainPath !== null && isPagePath(mainPath)
    ? { index: main, words: mainItem.action?.trim() || UPDATE_WORDS.door }
    : null;
  const others: UpdateDoor[] = [];
  delivers.forEach((item, index) => {
    if (page !== null && index === page.index) return;
    const words = item.label?.trim() || primaryAction(item)?.word || '';
    if (words !== '' && (deliveryPath(item) !== null || (item.href ?? '') !== '')) others.push({ index, words });
  });
  return { paras, points, delivers, page, others };
}

/** PUT THE NOTE ON THE STAGE, where its page is read; where the stage cannot take it, open the page the inbox's way. */
function openFull(row: AnswerRowRead, read: UpdateRead): void {
  if (read.page === null) return;
  /* The full door, not the note's own: an update opens under its row, and this press asks for the page's room. */
  const opened = useStore.getState().openNoteFull({ host: rowHost(row), lane: row.lane, file: row.file });
  if (!opened) void pressDelivery(row, read.page.index, { delivers: read.delivers }).catch(() => undefined);
}

function UpdateInline({ row, read }: { row: AnswerRowRead; read: UpdateRead }): JSX.Element {
  const tip = useTip();
  const box = useRef<HTMLDivElement>(null);
  /* THE PAGE IS READ AS THE BULLETS OPEN, so the stage draws it in the frame of the press: once per page, not on every
   * listing the inbox reads while it stands open. */
  const target = pageTarget(row, read);
  const pageAt = target === null ? null : pageKey(target);
  const targetNow = useRef(target);
  targetNow.current = target;
  useEffect(() => {
    const at = targetNow.current;
    if (at !== null) readPage(at).catch(() => undefined);
  }, [pageAt]);
  /* ITS HEADLINE IN FULL WHILE IT IS OPEN: the row cuts a long headline at two lines, and the news is often at its end
   * ("reached your Mac at 09:49"), so the open row shows all of it, once (the sheet's open rule, keyed on this box). */
  useLayoutEffect(() => {
    const at = box.current?.closest('[data-answer-row]');
    if (at === null || at === undefined) return undefined;
    at.setAttribute('data-update-open', '');
    /* ALL OF IT IN VIEW: a row low in the list unfolds below the panel's edge, so the list moves just enough to show
     * the whole note, its Done included, and not at all when it already shows. */
    const frame = window.requestAnimationFrame(() => at.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }));
    return () => {
      window.cancelAnimationFrame(frame);
      at.removeAttribute('data-update-open');
    };
  }, []);
  

  const doors = read.delivers
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => deliveryPath(item) !== null || (item.href ?? '') !== '');
  const ordered = read.page === null ? doors : [
    ...doors.filter(({ index }) => index === read.page!.index),
    ...doors.filter(({ index }) => index !== read.page!.index),
  ];
  return (
    <div ref={box} className={css.drop} data-update-drop="">
      <NoteRead row={row} kind="update" doneAttrs={{ 'data-update-done': '', 'data-tip': tip(UPDATE_WORDS.doneTip) }}>
        {ordered.length > 0 && (
          <NoteDoors>
            {ordered.map(({ item, index }) => (read.page !== null && index === read.page.index ? (
              <DeliveryDoor
                key={index}
                row={row}
                item={item}
                index={index}
                delivers={read.delivers}
                action={read.page.words}
                open={() => { openFull(row, read); }}
                attrs={{ 'data-update-door': '', 'data-tip': tip(UPDATE_WORDS.doorTip) }}
              />
            ) : (
              <DeliveryDoor
                key={index}
                row={row}
                item={item}
                index={index}
                delivers={read.delivers}
                action={doorWords(item)}
                attrs={{ 'data-update-other': String(index) }}
              />
            )))}
          </NoteDoors>
        )}
      </NoteRead>
    </div>
  );
}







/** The blocks the first frame draws: more than any screen holds, so the page scrolls in that frame. */
export const UPDATE_FIRST_BLOCKS = 40;
/** The blocks each later frame adds until the page is whole. */
export const UPDATE_BLOCKS_PER_FRAME = 120;
/** How long after opening a page already held its fresh read is asked for, in ms. */
export const UPDATE_REFRESH_AFTER_MS = 1_500;

function pageKey(target: ReadableLocation): string {
  return target.kind === 'remote' ? `remote\n${target.host}\n${target.path}` : `local\n${target.path}`;
}

/** READ THE PAGE, and keep it: the dropdown asks as it opens, so the stage has it before he presses. It is the one read the
 *  note's other doors share (kinds/page/pageDoc): a page read once in this window is not fetched again for a return to it
 *  at all, and a press on the note reads once behind the held one, so a page a lane rewrote shows its new bytes (kinds/page/
 *  pageDoc, the one freshness rule). */
function readPage(target: ReadableLocation): Promise<DocLoad> {
  return readPageDoc(target);
}

/** The details page's place, for the note's main delivery; null for a note with no page. */
function pageTarget(row: AnswerRowRead, read: UpdateRead): ReadableLocation | null {
  if (read.page === null) return null;
  const item = read.delivers[read.page.index];
  return item === undefined ? null : deliveryTarget(item, '~', rowHost(row));
}

/** A section of the page, for the list at its left. */
export interface UpdateSection {
  id: string;
  words: string;
}

/** THE PAGE AS A DOCUMENT: its title and lede, its body, its sections, and its provenance line. */
export interface UpdateDoc {
  title: string | null;
  lede: HtmlNode[] | null;
  body: HtmlNode[];
  sections: UpdateSection[];
  foot: string | null;
}

const INLINE = new Set<HtmlNode['t']>(['text', 'mark', 'code', 'link', 'break', 'image']);

/** The words of a run of nodes. */
export function nodeWords(nodes: readonly HtmlNode[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'text') out += n.v;
    else if (n.t === 'break') out += ' ';
    else if (n.t === 'image') out += n.alt;
    else if (n.t === 'pre') out += n.text;
    else if (n.t === 'list') out += n.items.map((item) => nodeWords(item)).join(' ');
    else if (n.t === 'table') out += n.rows.map((r) => r.cells.map((c) => nodeWords(c.children)).join(' ')).join(' ');
    else if (n.t === 'details') out += `${nodeWords(n.summary)} ${nodeWords(n.children)}`;
    else if (n.t === 'figure') out += nodeWords(n.children);
    else if (n.t !== 'rule') out += nodeWords(n.children);
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** The page's blocks in reading order, its wrappers taken off and loose words gathered into paragraphs. */
function flatten(nodes: readonly HtmlNode[], out: HtmlNode[]): HtmlNode[] {
  let run: HtmlNode[] = [];
  const endRun = (): void => {
    if (nodeWords(run) !== '' || run.some((n) => n.t === 'image')) out.push({ t: 'para', children: run });
    run = [];
  };
  for (const n of nodes) {
    if (INLINE.has(n.t)) { run.push(n); continue; }
    endRun();
    if (n.t === 'block') flatten(n.children, out);
    else out.push(n);
  }
  endRun();
  return out;
}

/** A short line of the page's own furniture ("00 · Details · inbox", "Note · LANDING.md"), drawn quiet. */
export function isFurniture(node: HtmlNode): boolean {
  if (node.t !== 'para') return false;
  const words = nodeWords(node.children);
  return words.length <= 48 && words.includes(' · ');
}

/** SHAPE THE PAGE: what comes before its title is the generator's masthead and goes; the paragraph after the title is
 *  its lede; its closing "Rendered ..." line is its provenance, said quietly at the foot. */
export function shapeUpdateDoc(nodes: readonly HtmlNode[], fallbackTitle: string | null): UpdateDoc {
  const flat = flatten(nodes, []);
  const at = flat.findIndex((n) => n.t === 'heading' && n.level === 1);
  let title: string | null = fallbackTitle;
  let rest = flat;
  if (at >= 0) {
    const head = flat[at];
    title = head !== undefined && head.t === 'heading' ? nodeWords(head.children) : fallbackTitle;
    rest = flat.slice(at + 1);
  }
  let lede: HtmlNode[] | null = null;
  const first = rest[0];
  if (at >= 0 && first !== undefined && first.t === 'para' && !isFurniture(first)) {
    lede = first.children;
    rest = rest.slice(1);
  }
  let foot: string | null = null;
  const last = rest[rest.length - 1];
  if (last !== undefined && last.t === 'para' && /^Rendered\b/.test(nodeWords(last.children))) {
    foot = nodeWords(last.children);
    rest = rest.slice(0, -1);
  }
  const sections: UpdateSection[] = [];
  rest.forEach((n, i) => {
    if (n.t !== 'heading') return;
    const words = nodeWords(n.children);
    if (words !== '') sections.push({ id: `update-section-${i}`, words });
  });
  return { title, lede, body: rest, sections, foot };
}

/** A picture the page carries inside itself; anything it would fetch is named, never fetched. */
const DATA_PICTURE = /^data:image\/(png|jpe?g|gif|webp|avif);/i;

function Run({ nodes }: { nodes: readonly HtmlNode[] }): JSX.Element {
  return <>{nodes.map((n, i) => <Node key={i} node={n} />)}</>;
}

function Node({ node, id }: { node: HtmlNode; id?: string }): JSX.Element | null {
  switch (node.t) {
    case 'text': return <>{node.v}</>;
    case 'break': return <br />;
    case 'heading':
      return node.level <= 3
        ? <h2 id={id} className={css.h2}><Run nodes={node.children} /></h2>
        : <h3 id={id} className={css.h3}><Run nodes={node.children} /></h3>;
    case 'para':
      return isFurniture(node)
        ? <p className={css.furniture}><Run nodes={node.children} /></p>
        : <p className={css.p}><Run nodes={node.children} /></p>;
    case 'block': return <div><Run nodes={node.children} /></div>;
    case 'quote': return <blockquote className={css.quote}><Run nodes={node.children} /></blockquote>;
    case 'pre': return <pre className={css.pre}>{node.text}</pre>;
    case 'code': return <code className={css.code}><Run nodes={node.children} /></code>;
    case 'mark':
      if (node.kind === 'strong') return <strong className={css.strong}><Run nodes={node.children} /></strong>;
      if (node.kind === 'strike') return <s><Run nodes={node.children} /></s>;
      if (node.kind === 'kbd') return <kbd className={css.code}><Run nodes={node.children} /></kbd>;
      if (node.kind === 'sub') return <sub><Run nodes={node.children} /></sub>;
      if (node.kind === 'sup') return <sup><Run nodes={node.children} /></sup>;
      /* No italics in SIMUX: emphasis is the register's accent. */
      return <span className={css.em}><Run nodes={node.children} /></span>;
    case 'link': return <span className={css.link}><Run nodes={node.children} /></span>;
    case 'image':
      return DATA_PICTURE.test(node.src)
        ? <img className={css.picture} src={node.src} alt={node.alt} />
        : <span className={css.furniture}>{node.alt}</span>;
    case 'list': {
      const items = node.items.map((item, i) => <li key={i} className={css.li}><Run nodes={item} /></li>);
      return node.ordered
        ? <ol className={css.ol} start={node.start ?? undefined}>{items}</ol>
        : <ul className={css.ul}>{items}</ul>;
    }
    case 'table':
      return (
        <div className={css.table}>
          <table>
            <tbody>
              {node.rows.map((r, i) => (
                <tr key={i}>
                  {r.cells.map((c, j) => (c.header
                    ? <th key={j} style={c.align ? { textAlign: c.align } : undefined}><Run nodes={c.children} /></th>
                    : <td key={j} style={c.align ? { textAlign: c.align } : undefined}><Run nodes={c.children} /></td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'details':
      return (
        <details className={css.details}>
          <summary><Run nodes={node.summary} /></summary>
          <Run nodes={node.children} />
        </details>
      );
    case 'figure':
      return (
        <figure className={css.figure}>
          <Run nodes={node.children} />
          {node.caption !== null && <figcaption className={css.furniture}><Run nodes={node.caption} /></figcaption>}
        </figure>
      );
    case 'rule': return <hr className={css.rule} />;
    default: return null;
  }
}

function UpdateStage({ row, read, onClose, doorsSlot, today }: {
  row: AnswerRowRead;
  read: UpdateRead;
  onClose: () => void;
  doorsSlot: HTMLElement | null;
  today: ReactNode;
}): JSX.Element {
  const tip = useTip();
  const target = useMemo(() => pageTarget(row, read), [row, read]);
  const key = target === null ? null : pageKey(target);
  /* WHAT WAS READ BEFORE DRAWS IN THE FIRST FRAME; a fresh read follows, once per open, and takes its place only if the
   * page changed. */
  const [load, setLoad] = useState<DocLoad | null>(() => (target === null ? null : pageDocNow(target)));
  const version = usePageDocVersion(target ?? { kind: 'local', path: '' });
  

  const of = useMemo(() => ({ host: rowHost(row), lane: row.lane, file: row.file }), [row]);
  const [original, setOriginal] = useState(() => notePlace(of).face !== 'reader');
  const pressFace = (): void => {
    keepNotePlace(of, { face: original ? 'reader' : 'original' }, true);
    setOriginal(!original);
  };
  const targetNow = useRef(target);
  targetNow.current = target;
  /* Whether this open began with the page in hand. Since 18 Nov 2026 a view reads nothing held (kinds/page/pageDoc, the one
   * freshness rule): the press reads behind it, so this wait only hands back the held page, later, and changes nothing. */
  const held = useRef(load !== null);
  useEffect(() => {
    const at = targetNow.current;
    if (at === null) return undefined;
    let live = true;
    const read = (): void => {
      readPage(at).then((got) => {
        if (!live) return;
        setLoad((was) => (was !== null && was.kind === 'html' && got.kind === 'html' && was.text === got.text ? was : got));
      }, () => { if (live) setLoad({ kind: 'failed', detail: UPDATE_WORDS.missed }); });
    };
    const timer = held.current ? window.setTimeout(read, UPDATE_REFRESH_AFTER_MS) : null;
    if (timer === null) read();
    return () => {
      live = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [key, version]);
  const doc = useMemo(
    () => (load !== null && load.kind === 'html' ? shapeUpdateDoc(load.nodes, load.title) : null),
    [load],
  );
  /* THE BLOCKS DRAWN SO FAR: the opening ones in the first frame, the rest a batch a frame. */
  const total = doc === null ? 0 : doc.body.length;
  const [drawn, setDrawn] = useState(UPDATE_FIRST_BLOCKS);
  useEffect(() => {
    if (drawn >= total) return undefined;
    const frame = window.requestAnimationFrame(() => { setDrawn((n) => Math.min(total, n + UPDATE_BLOCKS_PER_FRAME)); });
    return () => { window.cancelAnimationFrame(frame); };
  }, [drawn, total]);
  const scroller = useRef<HTMLDivElement>(null);
  /* A SECTION PRESSED BEFORE IT IS DRAWN (ask a611d9, round two): the press draws the page through that section in the
   * same commit and goes there once it stands, so a press in the first frames lands as it does on a whole page. */
  const [going, setGoing] = useState<string | null>(null);
  const goToSection = (id: string): void => {
    const index = Number(id.slice('update-section-'.length));
    if (Number.isInteger(index) && index >= drawn) setDrawn(Math.min(total, index + UPDATE_FIRST_BLOCKS));
    setGoing(id);
  };
  useLayoutEffect(() => {
    if (going === null) return;
    const section = scroller.current?.querySelector<HTMLElement>(`#${going}`);
    if (section === null || section === undefined) return;
    setGoing(null);
    section.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [going, drawn]);
  const [at, setAt] = useState<string | null>(null);
  /* WHERE HE IS: the last section whose heading has passed the top of the page, lit in the list. */
  useEffect(() => {
    const el = scroller.current;
    if (el === null || doc === null || doc.sections.length === 0) return undefined;
    let frame = 0;
    const look = (): void => {
      frame = 0;
      const top = el.getBoundingClientRect().top + 96;
      let now: string | null = null;
      for (const section of doc.sections) {
        const head = el.querySelector<HTMLElement>(`#${section.id}`);
        if (head !== null && head.getBoundingClientRect().top <= top) now = section.id;
      }
      setAt(now);
    };
    const onScroll = (): void => { if (frame === 0) frame = window.requestAnimationFrame(look); };
    el.addEventListener('scroll', onScroll, { passive: true });
    look();
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [doc]);
  const done = (): void => {
    useStore.getState().tickAnswerGroup(row.lane, row.file, rowHost(row));
    onClose();
  };
  const doors = doorsSlot === null || load === null || load.kind !== 'html' ? null : createPortal(
    <button
      type="button"
      className={css.headDoor}
      data-update-original={original ? 'on' : 'off'}
      data-tip={tip(original ? UPDATE_WORDS.readerTip : UPDATE_WORDS.originalTip)}
      onClick={pressFace}
    >
      {original ? UPDATE_WORDS.reader : UPDATE_WORDS.original}
    </button>,
    doorsSlot,
  );
  /* A note that hands no page has no original to stand on: SIMUX's reading of its bullets is the only face. */
  if (original && target !== null) return <>{doors}{today}</>;
  const failed = load !== null && load.kind !== 'html';
  if (target !== null && failed) return <>{today}</>;
  return (
    /* `data-stage-note` is the stage's own marker for what stands on it, which the prototype's tools wait for. */
    <div ref={scroller} className={css.stage} data-stage-note="update" data-update-stage={doc === null ? 'reading' : 'read'}>
      {doors}
      <div className={css.sheet}>
        <nav className={css.rail} aria-label={UPDATE_WORDS.sections}>
          {doc !== null && doc.sections.length > 0 && (
            <>
              <p className={css.railHead}>{UPDATE_WORDS.sections}</p>
              <ol className={css.railList}>
                {doc.sections.map((section) => (
                  <li key={section.id}>
                    <button
                      type="button"
                      className={css.railLink}
                      aria-current={at === section.id ? 'location' : undefined}
                      onClick={() => { goToSection(section.id); }}
                    >
                      {section.words}
                    </button>
                  </li>
                ))}
              </ol>
            </>
          )}
          <button type="button" className={css.railDone} data-update-done="stage" data-tip={tip(UPDATE_WORDS.doneTip)} onClick={done}>
            <SetGlyph name="state-done" size={12} />
            <span>{UPDATE_WORDS.done}</span>
          </button>
        </nav>
        <article className={css.read} aria-busy={doc === null && target !== null}>
          {target === null ? (
            /* A NOTE WITH NO PAGE, put on the stage some other way: its own words, as a short document. */
            <>
              <h1 className={css.title}>{rowAnswerHeadline(row)}</h1>
              {read.paras.map((words, i) => <p key={`p${i}`} className={css.p}>{words}</p>)}
              {read.points.length > 0 && (
                <ul className={css.ul}>{read.points.map((words, i) => <li key={`b${i}`} className={css.li}>{words}</li>)}</ul>
              )}
            </>
          ) : doc === null ? (
            <div className={css.waiting} aria-label={UPDATE_WORDS.reading}>
              <span className={css.barTitle} />
              <span className={css.bar} />
              <span className={css.bar} />
              <span className={css.barShort} />
            </div>
          ) : (
            <>
              {doc.title !== null && <h1 className={css.title}>{doc.title}</h1>}
              {doc.lede !== null && <p className={css.lede}><Run nodes={doc.lede} /></p>}
              <div className={css.flow}>
                {doc.body.slice(0, drawn).map((n, i) => (
                  <Fragment key={i}><Node node={n} id={n.t === 'heading' ? `update-section-${i}` : undefined} /></Fragment>
                ))}
              </div>
              {doc.foot !== null && drawn >= total && <p className={css.provenance}>{doc.foot}</p>}
            </>
          )}
        </article>
      </div>
    </div>
  );
}

export default function UpdatePresenter({ where, row, onClose, doorsSlot, today }: KindProps): JSX.Element {
  const body = row !== null && typeof row.body === 'string' ? row.body : null;
  const read = useMemo(
    () => (row === null || body === null ? null : readUpdate(body, rowAnswerHeadline(row))),
    [row, body],
  );
  if (row === null || read === null) return <>{today}</>;
  

  if (body !== null && hasDetails(body)) return <>{today}</>;
  

  /* Under its row, and in the lane's chat. */
  if (where !== 'stage') return <UpdateInline row={row} read={read} />;
  /* One stage per note: another update put up in its place starts from its own page, never this one's. */
  return (
    <UpdateStage
      key={`${rowHost(row)}\n${row.lane}\n${row.file}`}
      row={row}
      read={read}
      onClose={onClose}
      doorsSlot={doorsSlot}
      today={today}
    />
  );
}
