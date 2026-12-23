

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { KindProps } from '../types';
import { answerAsk } from '../../../lib/ask';
import {
  answerBody, answerDelivers, rowAnswerHeadline, rowHost, rowId, type AnswerRowRead, type Delivery,
} from '../../../lib/answers';
import { askGeneration } from '../../../lib/askMemory';
import { deliveryPath } from '../../../lib/artifactDelivery';
import { pressDelivery, pressDeliveryDoor } from '../../../lib/deliveryPress';
import { parseMarkdown, type Block, type Inline } from '../../../lib/markdown';
import { primaryAction, primaryDeliveryIndex } from '../../../lib/primaryAction';
import { lanePane } from '../../../lib/reply';
import { useStore } from '../../../store/useStore';
import { grow, ReplyScope, useReplyScopeIfMounted, type ReplyTarget } from '../../inbox/AskCard';
import DocActions from '../DocActions';
import { cardKeepOf } from '../cardKeep';
import { NoteFiles } from '../NoteFiles';
import { CardMoreHost, Fold, useFolding } from '../CardMore';
import css from './Question.module.css';
import CardFootSent from '../../terminal/card-foot-looks/CardFootSent';
import { sentTimeOf } from '../../terminal/card-foot-looks/cardFootLook';
import { useReplyFade } from '../../terminal/card-foot-looks/replyFade';
import { isSendKey } from '../../../lib/sendKeys';

/* ---- READING THE NOTE (pure, pinned by tests/kindQuestion.test.tsx) ------------------------------------------------- */

/** The words a lane may name as the whole answer, in its own line "Reply <word> to ...". Strict on purpose: a word this
 *  list does not hold is never guessed at, and the note keeps its line as one of its points. */
const ONE_WORD_ANSWERS = ['Yes', 'No', 'Go'] as const;
const REPLY_LINE = new RegExp(`^Reply (${ONE_WORD_ANSWERS.join('|')})\\b(.*)$`);

export interface QuestionReading {
  /** The note's opening sentence. */
  lead: Inline[] | null;
  /** Its PIECES (words he judges, drawn in full): each a run of "> " lines, runs split by a blank line. Line breaks kept. */
  pieces: string[];
  /** Its points, in order, without the line that says how to answer. */
  points: Inline[][];
  /** The one word the lane said would answer it, or null. */
  oneWord: string | null;
  /** The lane's own line about how to answer, word for word, or null. */
  how: string | null;
  /** The thing it asks about, when it hands one: its index in the note's deliveries, its name, its door's word, its web
   *  address when it is one (View alone, out to his browser), and whether it is a file he can keep (Download). */
  door: { index: number; label: string; word: string; web: string | null; file: boolean } | null;
}

function plain(body: readonly Inline[]): string {
  return body.map((part) => {
    if (part.t === 'text' || part.t === 'code') return part.v;
    if (part.t === 'image') return part.alt;
    return plain(part.v);
  }).join('');
}

function fileName(path: string): string {
  return path.split('/').pop() ?? path;
}

/** The pieces of a note: runs of lines that all start with "> ", one run per piece, a blank line (or any other line)
 *  ending a run. Each piece keeps its lines, the marker taken off. Pure; pinned by tests/inlineWordsPieces.test.tsx. */
export function readPieces(body: string): string[] {
  const out: string[] = [];
  let run: string[] = [];
  const close = (): void => {
    const text = run.join('\n').trim();
    if (text !== '') out.push(text);
    run = [];
  };
  for (const line of answerBody(body).split('\n')) {
    const m = /^>\s?(.*)$/.exec(line);
    if (m === null) close();
    else run.push(m[1]!.replace(/\s+$/, ''));
  }
  close();
  return out;
}

/** What this sheet shows of a note, read off its own bytes. */
export function readQuestion(body: string): QuestionReading {
  const blocks: Block[] = parseMarkdown(answerBody(body));
  let lead: Inline[] | null = null;
  const points: Inline[][] = [];
  let oneWord: string | null = null;
  let how: string | null = null;
  const take = (inline: Inline[]): void => {
    const words = plain(inline).trim();
    const said = oneWord === null ? REPLY_LINE.exec(words) : null;
    if (said !== null) {
      oneWord = said[1]!;
      how = words;
      return;
    }
    points.push(inline);
  };
  for (const block of blocks) {
    if (block.t === 'para') {
      if (lead === null) lead = block.body;
      else take(block.body);
    } else if (block.t === 'list') {
      for (const item of block.items) take(item.body);
    }
  }
  const delivers: readonly Delivery[] = answerDelivers(body);
  const at = primaryDeliveryIndex(delivers);
  const item = at >= 0 ? delivers[at] ?? null : null;
  const action = item === null ? null : primaryAction(item);
  const door = item === null || action === null ? null : {
    index: at,
    label: item.label ?? fileName(deliveryPath(item) ?? item.href ?? ''),
    word: item.action ?? action.word,
    web: action.route === 'browser' && typeof item.href === 'string' && item.href !== '' ? item.href : null,
    file: deliveryPath(item) !== null,
  };
  return { lead, pieces: readPieces(body), points, oneWord, how, door };
}

/** Does this sheet draw the note? A form of picks keeps the inbox's own form, and a body that has not travelled cannot
 *  be read yet. */
export function drawsQuestion(row: AnswerRowRead | null): row is AnswerRowRead & { body: string } {
  return row !== null && typeof row.body === 'string' && answerAsk(row.body) === null;
}

/* ---- DRAWING ------------------------------------------------------------------------------------------------------- */

function Words({ body }: { body: readonly Inline[] }): JSX.Element {
  return (
    <>
      {body.map((part, i) => {
        if (part.t === 'text') return <Fragmentless key={i}>{part.v}</Fragmentless>;
        if (part.t === 'code') return <code key={i} className={css.code}>{part.v}</code>;
        if (part.t === 'strong') return <strong key={i}><Words body={part.v} /></strong>;
        if (part.t === 'em') return <em key={i}><Words body={part.v} /></em>;
        if (part.t === 'strike') return <s key={i}><Words body={part.v} /></s>;
        if (part.t === 'link') return <span key={i} className={css.linkWords}><Words body={part.v} /></span>;
        return <Fragmentless key={i}>{part.alt}</Fragmentless>;
      })}
    </>
  );
}

function Fragmentless({ children }: { children: ReactNode }): JSX.Element {
  return <>{children}</>;
}

/** How his answer went, in the words SIMUX uses for a reply everywhere. */
function stateWords(state: string, reason: string | undefined): string {
  if (state === 'queued') return reason ?? 'Held, and sent the moment the lane is free.';
  if (state === 'delivered') return 'Sent.';
  if (state === 'failed') return 'Not sent. Your words are kept here.';
  return 'Sending.';
}

/** The sheet itself, inside a reply scope. */
function QuestionSheet({ row, reading, place, autoFocus }: {
  row: AnswerRowRead;
  reading: QuestionReading;
  place: 'stage' | 'inline';
  autoFocus: boolean;
}): JSX.Element {
  const scope = useReplyScopeIfMounted();
  const folding = useFolding();
  const field = useRef<HTMLTextAreaElement | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  /* The document's pair: the door at work, and what its last press came to (components/kinds/DocActions). */
  const [busy, setBusy] = useState<'view' | 'download' | null>(null);
  const [doorSaid, setDoorSaid] = useState<{ tone: 'done' | 'fault'; text: string } | null>(null);
  const id = rowId(row);

  /* THE KEYS ARE IN THE BOX THE MOMENT IT OPENS, before the first paint, so his first key lands in it. */
  useLayoutEffect(() => {
    if (!autoFocus) return;
    field.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  useLayoutEffect(() => { grow(field.current); }, [scope?.draft]);

  const state = scope?.attemptState ?? 'idle';
   
  useEffect(() => {
    if (state === 'failed') setSaid(null);
  }, [state]);

  const sendWith = useCallback((picked: string) => {
    if (scope === null || scope.sending) return;
    const words = [picked, scope.draft.trim()].filter((w) => w !== '').join('\n\n');
    if (words === '') return;
    setSaid(words);
    scope.send(picked);
  }, [scope]);

  /* VIEW opens it as the lane's own button did: on the stage beside the inbox (read the captions in the middle, answer on
   * the right). Nothing is said when it simply opens; a fault says what stopped it. */
  const openDoor = useCallback(() => {
    if (reading.door === null || typeof row.body !== 'string') return;
    setDoorSaid(null);
    void pressDelivery(row, reading.door.index, {
      delivers: answerDelivers(row.body),
      openDoc: (location) => useStore.getState().openDoc(location),
      inTab: false,
      report: (step) => {
        setBusy(step.kind === 'working' ? 'view' : null);
        if (step.kind === 'refused' || (step.kind === 'settled' && step.said.tone === 'fault')) {
          setDoorSaid({ tone: 'fault', text: step.said.text });
        }
      },
    }).catch(() => {
      setBusy(null);
      setDoorSaid({ tone: 'fault', text: 'This did not open.' });
    });
  }, [reading.door, row]);
  /* DOWNLOAD saves a copy to his Downloads and says where it landed; only a file has one. */
  const download = useMemo(() => {
    const door = reading.door;
    if (door === null || !door.file || typeof row.body !== 'string') return undefined;
    const item = answerDelivers(row.body)[door.index];
    if (item === undefined) return undefined;
    return (): void => {
      setDoorSaid(null);
      void pressDeliveryDoor('download', item, rowHost(row), {
        report: (step) => {
          setBusy(step.kind === 'working' ? 'download' : null);
          if (step.kind !== 'working') setDoorSaid({ tone: step.said.tone === 'fault' ? 'fault' : 'done', text: step.said.text });
        },
      }).catch(() => setBusy(null));
    };
  }, [reading.door, row]);

  /* The row above cuts the opening sentence at two lines; the sheet says it whole, once. */
  const lead = reading.lead;
  const draft = scope?.draft ?? '';
  /* CALM ROWS (../../terminal/card-foot-looks): his answer settles through CardFootSent, and a long answer scrolled
   * inside its box fades at the box's top edge (card-foot-looks/replyFade). */
  const fade = useReplyFade();
  const answeredHere = said !== null && state !== 'idle' && state !== 'failed';
  

  const replied = answerBody(row.reply ?? '').trim();
  const answered = answeredHere || replied !== '';
  const shownWords = answeredHere ? said ?? '' : replied;
  const shownState = answeredHere ? state : 'delivered';
  const at = sentTimeOf(`${rowHost(row)}\u0000${id}\u0000${askGeneration(row.body ?? '')}`, answered && shownState === 'delivered', answeredHere);
  return (
    <div
      className={css.sheet}
      data-question-sheet={place}
      data-question-state={answered ? 'sent' : 'open'}
      data-cardfoot=""
    >
      {
}
      {(() => {
        const points = reading.points.length === 0 ? null : (
          <ul className={css.points}>
            {reading.points.map((point, i) => <li key={i}><Words body={point} /></li>)}
          </ul>
        );
        const said = lead === null ? null : <p className={css.lead}><Words body={lead} /></p>;
        if (folding) return <>{said}{points}</>;
        return said === null && points === null ? null : <div className={css.words}>{said}{points}</div>;
      })()}

      {/* PIECES: words he judges, each drawn IN FULL, numbered, line breaks kept; nothing folded or cut. */}
      {reading.pieces.length > 0 && (
        <ol className={css.pieces} data-question-pieces="">
          {reading.pieces.map((piece, i) => (
            <li key={i} className={css.piece} data-question-piece={i + 1}>
              <span className={css.pieceNo} aria-hidden="true">{i + 1}</span>
              <span className={css.pieceText}>{piece}</span>
            </li>
          ))}
        </ol>
      )}

      {reading.door !== null && (
        <div className={css.door} data-question-door={id}>
          <span className={css.doorMark} aria-hidden="true">
            <svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 1.75h5.25L12.5 5v9.25H4z M9 1.75V5.25h3.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /><path d="M6 8.25h4.5M6 10.75h4.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>
          </span>
          <span className={css.doorLabel} data-question-door-name="">{reading.door.label}</span>
          {
}
          {reading.door.web !== null
            ? <DocActions href={reading.door.web} name={reading.door.label} tone="quiet" size="sm" />
            : <DocActions onOpen={openDoor} onDownload={download} name={reading.door.label} busy={busy} said={doorSaid} tone="quiet" size="sm" keep={cardKeepOf(row)} />}
        </div>
      )}
      {
}
      {reading.door !== null && typeof row.body === 'string' && (
        <NoteFiles row={row} skipItem={answerDelivers(row.body)[reading.door.index] ?? null} limit={2} />
      )}

      {scope === null ? null : answered ? (
        <div data-question-said={id}>
          <CardFootSent words={shownWords} at={at} pending={shownState !== 'delivered'} />
          {shownState !== 'delivered' && (
            <p className={css.saidState} role="status" data-question-said-state={shownState}>
              {stateWords(shownState, scope.attemptReason)}
            </p>
          )}
        </div>
      ) : (
        <div className={css.answer} data-question-answer={id}>
          {/* Under its row the lane's line about how to answer folds, in the quiet ink of every folded line: the one
              word key it names stands in the core and says it. */}
          {reading.how !== null && (
            <Fold slot="asks"><p className={folding ? `${css.how} ${css.howFolded}` : css.how}>{reading.how}</p></Fold>
          )}
          <div className={css.box} {...fade}>
            {reading.oneWord !== null && (
              <button
                type="button"
                className={css.oneWord}
                data-question-one-word={reading.oneWord}
                disabled={scope.sending}
                aria-label={`Send ${reading.oneWord}${draft.trim() === '' ? '' : ' with your words'}`}
                onClick={(event) => { event.stopPropagation(); sendWith(reading.oneWord!); }}
              >
                {reading.oneWord}
              </button>
            )}
            <textarea
              ref={field}
              rows={1}
              className={css.field}
              data-reply-input={id}
              value={draft}
              placeholder={reading.oneWord === null ? 'Write your answer' : 'Or write what to change'}
              aria-label={reading.oneWord === null ? 'Your answer' : `Your answer, or ${reading.oneWord} in one press`}
              onPaste={scope.paste}
              onChange={(event) => { scope.setDraft(event.target.value); grow(event.target); }}
              onKeyDown={(event) => {
                if (!isSendKey(event)) return;  
                event.preventDefault();
                sendWith(scope.answers);
              }}
            />
            <button
              type="button"
              className={css.send}
              data-reply-send={id}
              disabled={draft.trim() === '' || scope.sending || scope.uploading}
              aria-label="Send your answer"
              onClick={(event) => { event.stopPropagation(); sendWith(scope.answers); }}
            >
              Send
            </button>
          </div>
          <Fold slot="asks">
            <p className={css.keys} aria-hidden="true">
              <span><kbd>Return</kbd> sends</span>
              <span><kbd>Shift</kbd> <kbd>Return</kbd> new line</span>
              <span><kbd>Esc</kbd> closes</span>
            </p>
          </Fold>
          {state === 'failed' && <p className={css.failed} role="status">{stateWords(state, scope.attemptReason)}</p>}
        </div>
      )}
      {/* Under its row the card's More row stands last, under the answer (../CardMore). */}
      <CardMoreHost />
    </div>
  );
}

/** On the stage: the same sheet, in a bounded column at the top, in its own reply scope. */
function StageQuestion({ row, reading, onClose }: {
  row: AnswerRowRead & { body: string };
  reading: QuestionReading;
  onClose: () => void;
}): JSX.Element {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const host = rowHost(row);
  const target: ReplyTarget = useMemo(() => ({
    host,
    lane: row.lane,
    note: row.file,
    headline: rowAnswerHeadline(row),
    ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
    id: rowId(row),
    generation: askGeneration(row.body),
  }), [host, row, projects, sessions]);
  /* SENT, IT GOES: a held or delivered answer leaves the stage after one calm beat, so he sees it was taken. */
  const leaving = useRef<number | null>(null);
  useEffect(() => () => { if (leaving.current !== null) window.clearTimeout(leaving.current); }, []);
  /* THE KEYS COME TO THE ANSWER: whatever road put the note here may hand the keys to the lane's message box after the
   * first paint, so the sheet takes them back once, on the next frame, unless he has already moved them himself. */
  const column = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const here = column.current;
      if (here === null || here.contains(document.activeElement)) return;
      here.querySelector<HTMLTextAreaElement>('textarea[data-reply-input]')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const onDelivered = useCallback((): boolean => {
    if (leaving.current === null) leaving.current = window.setTimeout(onClose, 900);
    return false;
  }, [onClose]);
  return (
    <div
      className={css.stage}
      data-stage-note="question"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className={css.stageColumn} ref={column}>
        <ReplyScope key={target.generation ?? ''} target={target} onDelivered={onDelivered}>
          <QuestionSheet row={row} reading={reading} place="stage" autoFocus />
        </ReplyScope>
      </div>
    </div>
  );
}

export default function QuestionPresenter({ row, where, onClose, today }: KindProps): JSX.Element {
  const body = row !== null && typeof row.body === 'string' ? row.body : null;
  const reading = useMemo(() => (body === null ? null : readQuestion(body)), [body]);
  const scope = useReplyScopeIfMounted();
  if (!drawsQuestion(row) || reading === null) return <>{today}</>;
  if (where === 'stage') return <StageQuestion row={row} reading={reading} onClose={onClose} />;
  /* Under the row (or any place but the stage): the row's own reply scope stands above. */
  if (scope === null) return <>{today}</>;
  return <QuestionSheet row={row} reading={reading} place="inline" autoFocus />;
}
