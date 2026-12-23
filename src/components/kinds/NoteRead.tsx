

import { Children, isValidElement, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useStore } from '../../store/useStore';
import {
  answerBody, feedRows, isCleared, rowAnswerHeadline, rowHost, rowId, rowOffer, struckAnswers, type AnswerRowRead,
  type Delivery,
} from '../../lib/answers';
import { askGeneration } from '../../lib/askMemory';
import { deliveryPath, deliveryTarget } from '../../lib/artifactDelivery';
import { DOC_FETCH_WORDS, retryDoc, useDocFault } from '../../lib/docFetch';
import { documentKey } from '../../types/estate';
import { deliveredName } from '../../lib/deliveryDownload';
import { pressDelivery, pressDeliveryDoor, type DeliveryPressStep } from '../../lib/deliveryPress';
import { primaryAction, primaryDeliveryIndex } from '../../lib/primaryAction';
import { prototypeDeliveryOf } from '../../lib/protoAddress';
import { unmarkCut } from '../../lib/cutMark';
import { inlineText, parseMarkdown, type Block } from '../../lib/markdown';
import { YesNoteAct } from '../inbox/YesNoteOffer';
import { lanePane } from '../../lib/reply';
import { useTip } from '../../lib/tips';
import SetGlyph from '../avatar/SetGlyph';
import type { ReplyTarget } from '../inbox/AskCard';
import DocActions, { type DocActionAttrs } from './DocActions';
import { cardKeepOf, fileKeepOf } from './cardKeep';
import { DoorLine, DoorsAsLines, useDoorForm } from './DoorLooks';
import type { KeepSpec } from '../../lib/laneSaved';
import { NoteFoot, useDoneWithNote } from './NoteBox';
import { CardMoreHost } from './CardMore';
import css from './NoteRead.module.css';

/** Every word the reading draws that is not the note's own. */
export const NOTE_READ_WORDS = {
  yes: 'Yes',
  notNow: 'Not now',
  sending: 'Sending',
  done: 'Done',
  doneTip: 'Clear it from your inbox. The note itself stays on the estate.',
  download: 'Download',
} as const;

/* ---- 1. THE CONTEXT ---------------------------------------------------------------------------------------------- */

/** One block of a note's context, as the card draws it. */
export type ContextBlock =
  | { kind: 'para'; text: string }
  | { kind: 'list'; ordered: boolean; items: ContextItem[] };

/** One list item: its words, and any list under it. */
export interface ContextItem {
  text: string;
  children: ContextBlock[];
}

const words = (text: string): string => text.replace(/\s+/g, ' ').trim();

function listOf(block: Extract<Block, { t: 'list' }>): ContextBlock {
  return {
    kind: 'list',
    ordered: block.ordered,
    items: block.items.map((item) => ({
      text: words(inlineText(item.body)),
      children: item.children.flatMap((child) => (child.t === 'list' ? [listOf(child)] : contextOfBlocks([child]))),
    })),
  };
}

function contextOfBlocks(blocks: readonly Block[]): ContextBlock[] {
  const out: ContextBlock[] = [];
  for (const block of blocks) {
    if (block.t === 'list') { out.push(listOf(block)); continue; }
    if (block.t === 'para' || block.t === 'heading') {
      const text = words(inlineText(block.body));
      if (text !== '') out.push({ kind: 'para', text });
      continue;
    }
    if (block.t === 'quote') { out.push(...contextOfBlocks(block.body)); continue; }
    if (block.t === 'code') {
      const text = block.text.trim();
      if (text !== '') out.push({ kind: 'para', text });
      continue;
    }
    if (block.t === 'table') {
      for (const row of [block.head, ...block.rows]) {
        const text = words(row.map((cell) => inlineText(cell)).join(' · '));
        if (text !== '') out.push({ kind: 'para', text });
      }
    }
  }
  return out;
}

/** THE NOTE'S CONTEXT: its whole body in reading order, read by the app's one markdown reader, less the lead sentence
 *  the row's head already says. Bullets are a list whether or not a blank line parts them from the lead. */
export function noteContextOf(body: string, headline: string): ContextBlock[] {
  const blocks = parseMarkdown(answerBody(body));
  const lead = words(unmarkCut(headline));
  const out = contextOfBlocks(blocks);
  const first = out[0];
  if (lead !== '' && first !== undefined && first.kind === 'para' && first.text.startsWith(lead)) {
    const rest = first.text.slice(lead.length).trim();
    if (rest === '') out.shift();
    else out[0] = { kind: 'para', text: rest };
  }
  return out;
}

function ContextList({ block }: { block: Extract<ContextBlock, { kind: 'list' }> }): JSX.Element {
  const List = block.ordered ? 'ol' : 'ul';
  return (
    <List className={css.list} data-note-list={block.items.length}>
      {block.items.map((item, i) => (
        <li key={i} className={css.item} data-note-item="">
          {/* A REAL MARK, hung in the gutter left of the words, centred on the item's first line. */}
          {block.ordered
            ? <span className={css.num} aria-hidden="true" data-note-mark="">{i + 1}</span>
            : <span className={css.dot} aria-hidden="true" data-note-mark="" />}
          <span className={css.itemWords}>{item.text}</span>
          {item.children.length > 0 && <ContextBlocks blocks={item.children} nested />}
        </li>
      ))}
    </List>
  );
}

function ContextBlocks({ blocks, nested = false }: { blocks: readonly ContextBlock[]; nested?: boolean }): JSX.Element {
  return (
    <div className={nested ? css.nested : css.context} data-note-context={nested ? undefined : ''}>
      {blocks.map((block, i) => (block.kind === 'para'
        ? <p key={i} className={css.para} data-note-para="">{block.text}</p>
        : <ContextList key={i} block={block} />))}
    </div>
  );
}



export function NoteContext({ row }: { row: AnswerRowRead }): JSX.Element | null {
  const blocks = useMemo(
    () => (typeof row.body === 'string' ? noteContextOf(row.body, rowAnswerHeadline(row)) : []),
    [row],
  );
  if (blocks.length === 0) return null;
   
  return <ContextBlocks blocks={blocks} />;
}

/* ---- 2. THE DOOR ------------------------------------------------------------------------------------------------- */

/** THE DOOR'S SECOND KEY: what Download does, and its own hooks. */
export interface DoorDownload {
  press: () => void;
  attrs?: DocActionAttrs;
}

/** ONE QUIET DOOR: the delivers row's own `action:` words and the arrow, opening the thing where its View always did
 *  (`onOpen`, or a web address in his browser), and Download beside it as its own second key when there is a file to
 *  save (`download`), both drawn by ./DocActions in its quiet tone, so the two keys are one family. */
export function NoteDoor({ action, name, onOpen, href, download = null, busy = null, said = null, attrs, keep }: {
  action: string;
  name: string;
  onOpen?: () => void;
  href?: string;
  download?: DoorDownload | null;
  busy?: 'view' | 'download' | null;
  said?: { tone: 'done' | 'fault'; text: string } | null;
  attrs?: DocActionAttrs;
  /** SAVE TO FOLDER after Download (lib/laneSaved, KeepKey): the card's note as the lane's folder keeps it. */
  keep?: KeepSpec | null;
}): JSX.Element {
  return (
    <div className={css.door} data-note-door="">
      <DocActions
        tone="quiet"
        size="sm"
        name={name}
        labels={{ view: action }}
        onOpen={onOpen}
        href={href}
        onDownload={download === null ? undefined : download.press}
        busy={busy}
        said={said}
        keep={keep}
        attrs={{
          view: { 'data-note-door-open': '', ...attrs },
          download: { 'data-note-download': '', ...download?.attrs },
        }}
      />
    </div>
  );
}

/** A DOOR'S WORDS: the delivers row's own `action:`, else the words its kind always drew for that door, else the verb
 *  the inbox's one press reading gives it (lib/primaryAction), never the thing's name in a verb's place. */
export function doorWords(item: Delivery, fallback?: string): string {
  return item.action?.trim() || fallback?.trim() || primaryAction(item)?.word || 'View';
}

type DoorSaid = { tone: 'done' | 'fault'; text: string } | null;

/** WHAT A DOOR'S PRESS CAME TO, as its line says it: nothing while it works or when it simply opened; where the copy
 *  landed after a Download; what stopped it, in the door's own sentence (./HandedInline's reading). */
function saidOf(step: DeliveryPressStep, door: 'view' | 'download'): DoorSaid {
  if (step.kind === 'working') return null;
  if (step.said.tone === 'fault') return { tone: 'fault', text: step.said.text };
  return door === 'download' ? { tone: 'done', text: step.said.text } : null;
}

/** ONE FILE OR ADDRESS THE NOTE HANDS HIM, AS ITS DOOR: opened where its View always opened it (`open`, else the inbox's
 *  own press, lib/deliveryPress), with Download as the door's second key for anything that has a file to save. */
export function DeliveryDoor({ row, item, index, delivers, action, open, attrs }: {
  row: AnswerRowRead;
  item: Delivery;
  index: number;
  delivers: readonly Delivery[];
  action: string;
  /** The kind's own View, given the line's reporter; else the inbox's own press. */
  open?: (report: (step: DeliveryPressStep) => void) => void;
  attrs?: DocActionAttrs;
}): JSX.Element {
  const [busy, setBusy] = useState<'view' | 'download' | null>(null);
  const [said, setSaid] = useState<DoorSaid>(null);
  const path = deliveryPath(item);
  const name = item.label?.trim() || deliveredName(path ?? item.href ?? '');
  const report = (door: 'view' | 'download') => (step: DeliveryPressStep): void => {
    setBusy(step.kind === 'working' ? door : null);
    setSaid(saidOf(step, door));
  };
  const view = (): void => {
    setSaid(null);
    if (open !== undefined) { open(report('view')); return; }
    void pressDelivery(row, index, { delivers, report: report('view') }).catch(() => setBusy(null));
  };
  const download: DoorDownload | null = path === null ? null : {
    press: () => {
      setSaid(null);
      void pressDeliveryDoor('download', item, rowHost(row), { report: report('download') }).catch(() => setBusy(null));
    },
  };
  

  const main = index === primaryDeliveryIndex(delivers);
  const keep = useMemo(
    () => (item.href !== undefined && item.href !== null && item.href !== '' && path === null && prototypeDeliveryOf(row, item) === null ? null
      : main || prototypeDeliveryOf(row, item) !== null ? cardKeepOf(row) : fileKeepOf(row, item)),
    [row.lane, row.file, row.host, item, path, main], // eslint-disable-line react-hooks/exhaustive-deps
  );
  /* ON A CARD OF SEVERAL FILES (./DoorLooks), the door draws as one line with a round key; else as the door pair. */
  

  const docKey = useMemo(() => {
    const target = path === null ? null : deliveryTarget(item, '~', rowHost(row));
    return target === null ? null : documentKey(target);
  }, [item, path, row]);
  const viewerFault = useDocFault(docKey);
  const lastDoor = useRef<'view' | 'download'>('view');
  const fault = said?.tone === 'fault' ? said.text : busy === null ? viewerFault : null;
  const again = (): void => {
    if (docKey !== null) retryDoc(docKey);
    if (lastDoor.current === 'download' && download !== null) download.press();
    else view();
  };
  const pressView = (): void => { lastDoor.current = 'view'; view(); };
  const pressDownload: DoorDownload | null = download === null ? null : {
    ...download,
    press: () => { lastDoor.current = 'download'; download.press(); },
  };
  const shownSaid = fault !== null ? null : said;
  const form = useDoorForm();
  const door = form === 'line'
    ? <DoorLine action={action} name={name} onOpen={pressView} download={pressDownload} busy={busy} said={shownSaid} attrs={attrs} keep={keep} />
    : <NoteDoor action={action} name={name} onOpen={pressView} download={pressDownload} busy={busy} said={shownSaid} attrs={attrs} keep={keep} />;
  if (fault === null) return door;
  return (
    <div className={css.doorFaulted} data-door-faulted="">
      {door}
      <p className={css.doorFault} role="status" data-door-fault="">
        <span>{fault}</span>
        <button type="button" className={css.doorAgain} data-door-again="" onClick={(event) => { event.stopPropagation(); again(); }}>
          {DOC_FETCH_WORDS.tryAgain}
        </button>
      </p>
    </div>
  );
}



export function NoteDoors({ children }: { children: ReactNode }): JSX.Element {
  const doors = Children.toArray(children);
  const files = doors.filter((door): door is ReactElement<{ row: AnswerRowRead }> => isValidElement(door) && door.type === DeliveryDoor);
  if (files.length > 1 && files.length === doors.length) return <DoorsAsLines doors={files} />;
  return <div className={css.doors} data-note-doors="">{children}</div>;
}

/* ---- 3. THE ACT -------------------------------------------------------------------------------------------------- */

/** The row's own tick, so a filing is the inbox's own: its clay sweep, then filed and folded; else the same filing. */
function tickRow(row: AnswerRowRead, from: HTMLElement | null): void {
  const id = rowId(row);
  const near = from?.closest('[data-answer-row]')?.querySelector<HTMLButtonElement>('[data-answer-tick]') ?? null;
  const tick = near ?? [...document.querySelectorAll<HTMLButtonElement>('[data-answer-tick]')]
    .find((el) => el.getAttribute('data-answer-tick') === id) ?? null;
  if (tick !== null && tick.getAttribute('aria-pressed') !== 'true') { tick.click(); return; }
  useStore.getState().tickAnswerGroup(row.lane, row.file, rowHost(row));
}

/** WHERE HIS ANSWER GOES: the lane that filed the note, on its box, framed on the line the row leads with, as the
 *  inbox's own card builds it (components/terminal/AnswersPane `AnswerCard`). */
function useReplyTarget(row: AnswerRowRead): ReplyTarget {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const host = rowHost(row);
  return useMemo(() => ({
    host,
    lane: row.lane,
    note: row.file,
    ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
    id: rowId(row),
    generation: typeof row.body === 'string' ? askGeneration(row.body) : (row.asked ?? ''),
    headline: rowAnswerHeadline(row),
  }), [row, host, projects, sessions]);
}

/** DONE, AS TODAY: the row's own tick, carrying what he wrote in the note box on its line (./NoteBox `NoteFoot`). A note
 *  already filed has nothing left to file, so its Done stands down, as the link card's always did, and the box stays. */
function Done({ row, attrs }: { row: AnswerRowRead; attrs?: DocActionAttrs }): JSX.Element {
  const tip = useTip();
  const box = useRef<HTMLDivElement>(null);
  const done = useDoneWithNote();
  const cleared = useStore((s) => isCleared(s.answerDispositions, row));
  return (
    <div ref={box} className={css.doneLine}>
      <NoteFoot
        keys={cleared ? null : (
          <button
            type="button"
            className={css.done}
            data-note-act-key="done"
            data-tip={tip(NOTE_READ_WORDS.doneTip)}
            {...attrs}
            onClick={(event) => { event.stopPropagation(); done(() => tickRow(row, box.current)); }}
          >
            <SetGlyph name="state-done" size={12} />
            <span>{NOTE_READ_WORDS.done}</span>
          </button>
        )}
      />
    </div>
  );
}

/** The offer's picks and note share one Send. */
function Offer({ row, offer }: { row: AnswerRowRead; offer: string }): JSX.Element {
  const target = useReplyTarget(row);
  return <YesNoteAct target={target} offer={offer} reply={row.reply}
    onNotNowFiled={(from) => { tickRow(row, from); }} />;
}

/** The note's one offer as its card asks it: none on a note a later filing struck, whose reply would only bounce. */
export function useNoteOffer(row: AnswerRowRead): string | null {
  const feed = useStore((s) => s.answers);
  const offer = rowOffer(row);
  const struck = useMemo(() => (offer === null ? false : struckAnswers(feedRows(feed)).has(rowId(row))), [feed, offer, row]);
  return struck ? null : offer;
}

/** THE ACT, LAST AND ALONE: the offer's question with Yes and Not now, or Done. `doneAttrs` keeps a kind's own hook on
 *  its Done. */
export function NoteAct({ row, doneAttrs }: { row: AnswerRowRead; doneAttrs?: DocActionAttrs }): JSX.Element {
  const offer = useNoteOffer(row);
  return (
    <div className={css.act} data-note-act-row="">
      {offer !== null ? <Offer row={row} offer={offer} /> : <Done row={row} attrs={doneAttrs} />}
    </div>
  );
}

/* ---- THE CARD ---------------------------------------------------------------------------------------------------- */

/** THE NOTE UNDER ITS ROW, in its one order: the context, the doors the kind hands it (`children`), and the act. */
export default function NoteRead({ row, kind, doneAttrs, children }: {
  row: AnswerRowRead;
  /** The kind drawing it, for its own hooks. */
  kind: string;
  doneAttrs?: DocActionAttrs;
  /** The doors, and anything of the thing itself the kind shows with them (a picture, a file's first lines). */
  children?: ReactNode;
}): JSX.Element {
  return (
    <div className={css.read} data-note-read={kind}>
      <NoteContext row={row} />
      {children}
      <NoteAct row={row} doneAttrs={doneAttrs} />
      {/* Under its row in the inbox the card's More row stands last, under the act (./CardMore). */}
      <CardMoreHost />
    </div>
  );
}
