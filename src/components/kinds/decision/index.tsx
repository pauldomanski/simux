

import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent,
  type MouseEvent, type RefObject,
} from 'react';
import {
  answerBody, answerOptions, filingStampTime, rowAnswerHeadline, rowDeadline, rowDefault, rowDefaultTaken, rowHost, rowId,
  type AnswerRowRead,
} from '../../../lib/answers';
import { askGeneration } from '../../../lib/askMemory';
import { ASK_LABELS, ASK_SENTENCES } from '../../../lib/askWords';
import { lanePane } from '../../../lib/reply';
import { DEADLINE_TICK_MS } from '../../../lib/decisionDeadline';
import { useStore } from '../../../store/useStore';
import {
  DECISION_KEY_EVENT, DecisionOptions, useReplyScopeIfMounted, type ReplyScopeValue, type ReplyTarget,
} from '../../inbox/AskCard';
import type { KindProps } from '../types';
import { NoteFiles } from '../NoteFiles';
import { CardMoreHost, useFolding } from '../CardMore';
import css from './Decision.module.css';
import CardFootSent from '../../terminal/card-foot-looks/CardFootSent';
import { sentTimeOf } from '../../terminal/card-foot-looks/cardFootLook';
import { isSendKey } from '../../../lib/sendKeys';

 
export const DECISION_SLIP_WORDS = {
  send: 'Send',
  sendLabel: 'Send your reply',
} as const;

/** How long a pick holds before it sends: the inbox card's own five seconds ("Sending your pick in 5 seconds."). */
let holdMs = 5000;

/** For the presenter's test: a shorter hold. The words still say five seconds. */
export function setDecisionHoldForTest(ms: number): void {
  holdMs = ms;
}

/** The lane's words under the front matter, read into paragraphs and bullets. */
export interface DecisionWords {
  blocks: ReadonlyArray<{ kind: 'p' | 'li'; text: string }>;
}

/** The body of a decision note as paragraphs and bullets, in the lane's own order, less the lead sentence the row
 *  above already says whole (`shown`). Pure. */
export function decisionWords(body: string, shown = ''): DecisionWords {
  const blocks: Array<{ kind: 'p' | 'li'; text: string }> = [];
  let para: string[] = [];
  const flush = (): void => {
    if (para.length > 0) blocks.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  for (const raw of answerBody(body).replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (line === '') { flush(); continue; }
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (bullet) { flush(); blocks.push({ kind: 'li', text: bullet[1]! }); continue; }
    para.push(line);
  }
  flush();
  const lead = shown.trim();
  const first = blocks[0];
  if (lead !== '' && first !== undefined && first.kind === 'p' && first.text.startsWith(lead)) {
    const rest = first.text.slice(lead.length).trim();
    if (rest === '') blocks.shift();
    else blocks[0] = { kind: 'p', text: rest };
  }
  return { blocks };
}

/** The words as they stand on screen: each paragraph alone, and each run of bullets one list. Pure. */
export function wordGroups(words: DecisionWords): Array<{ kind: 'p'; text: string } | { kind: 'ul'; items: string[] }> {
  const groups: Array<{ kind: 'p'; text: string } | { kind: 'ul'; items: string[] }> = [];
  for (const block of words.blocks) {
    const last = groups[groups.length - 1];
    if (block.kind === 'li' && last !== undefined && last.kind === 'ul') last.items.push(block.text);
    else if (block.kind === 'li') groups.push({ kind: 'ul', items: [block.text] });
    else groups.push({ kind: 'p', text: block.text });
  }
  return groups;
}

/** How much of the time between the note's filing and its deadline is still left, from 1 down to 0, or null when the
 *  note names no deadline or no filing time. Pure. */
export function timeLeftShare(asked: number | null, deadline: number | null, now: number): number | null {
  if (asked === null || deadline === null || deadline <= asked) return null;
  return Math.max(0, Math.min(1, (deadline - now) / (deadline - asked)));
}

/** ONE LINE OR ONE EACH: the options side by side when every one of them reads whole on one line in its own column (no
 *  option's words run past their box), else each on its own line. `room` is the list's width; nothing laid out yet
 *  (no width) is one each. Pure, from the measures the slip reads off the screen. */
export function optionsLayout(room: number, words: ReadonlyArray<{ need: number; has: number }>): 'row' | 'list' {
  if (room <= 0 || words.length === 0) return 'list';
  return words.every((w) => w.need <= w.has + 1) ? 'row' : 'list';
}

interface Decision {
  options: string[];
  defaultIndex: number | null;
  deadline: number | null;
  taken: number | null;
  asked: number | null;
  words: DecisionWords;
}

/** What the slip reads off the row, or null when the row cannot draw one (no body yet, or no options). */
function readDecision(row: AnswerRowRead | null): Decision | null {
  if (row === null || typeof row.body !== 'string') return null;
  const options = answerOptions(row.body);
  if (options.length === 0) return null;
  return {
    options,
    defaultIndex: rowDefault(row),
    deadline: rowDeadline(row),
    taken: rowDefaultTaken(row),
    asked: filingStampTime(row.asked),
    words: decisionWords(row.body, rowAnswerHeadline(row)),
  };
}

/** THE LANE'S WORDS, OPEN: everything he needs to decide, said once, before the choice. Under its row in the inbox they
 *  stand under the card's More row, on the card's own edge (`folded`), not on the title's. */
function Words({ words, folded = false }: { words: DecisionWords; folded?: boolean }): JSX.Element | null {
  const groups = useMemo(() => wordGroups(words), [words]);
  if (groups.length === 0) return null;
  return (
    <div className={folded ? `${css.words} ${css.wordsFolded}` : css.words} data-decision-words="">
      {groups.map((group, index) => (group.kind === 'p'
        ? <p key={index} className={css.para}>{group.text}</p>
        : (
          <ul key={index} className={css.points}>
            {group.items.map((item, at) => <li key={at} className={css.point}>{item}</li>)}
          </ul>
        )))}
    </div>
  );
}

/** The time left as a share, read again once a minute while the slip is open and the deadline is ahead. */
function useShareLeft(asked: number | null, deadline: number | null, answered: boolean): number | null {
  const [now, setNow] = useState(() => Date.now());
  const ahead = !answered && deadline !== null && now < deadline;
  useEffect(() => {
    if (!ahead) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), DEADLINE_TICK_MS);
    return () => window.clearInterval(timer);
  }, [ahead]);
  return answered ? null : timeLeftShare(asked, deadline, now);
}

/** The words of each option on the card, by the attribute the card writes on the option and the one span its words are. */
const OPTION_WORDS = '[data-decision-option] > span:not([aria-hidden]):not([data-decision-default])';

/** ONE LINE WHEN THEY FIT: the options are laid out side by side first, their words held to one line each, and any
 *  option whose words run past their column puts every option on its own line instead. Read again when the slip's
 *  width changes and when the faces have loaded, before the paint, so he never sees the other layout first. The
 *  layout is the list's own attribute, `data-decision-layout`, which only this sets. */
function useOneLine(frame: RefObject<HTMLDivElement | null>, options: readonly string[]): void {
  useLayoutEffect(() => {
    const list = frame.current?.querySelector<HTMLElement>('[data-decision-options]') ?? null;
    if (list === null) return undefined;
    let width = -1;
    const decide = (): void => {
      if (!list.isConnected) return;
      width = list.clientWidth;
      list.setAttribute('data-decision-layout', 'row');
      const measured = [...list.querySelectorAll<HTMLElement>(OPTION_WORDS)]
        .map((span) => ({ need: span.scrollWidth, has: span.clientWidth }));
      list.setAttribute('data-decision-layout', optionsLayout(list.clientWidth, measured));
    };
    decide();
    let live = true;
    void document.fonts?.ready?.then(() => { if (live) decide(); });
    if (typeof ResizeObserver === 'undefined') return () => { live = false; };
    const watch = new ResizeObserver(() => { if (list.clientWidth !== width) decide(); });
    watch.observe(list);
    return () => {
      live = false;
      watch.disconnect();
    };
  }, [frame, options]);
}

/** THE HOLD: one pick waiting to send, its Undo, and the one send when it lapses. Never read from a draw: only a
 *  press, a key, the timer, his note and the slip leaving change it. */
function useHold(scope: ReplyScopeValue, frame: RefObject<HTMLDivElement | null>, options: readonly string[]) {
  const [held, setHeld] = useState<string | null>(null);
  const heldNow = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  const scopeNow = useRef(scope);
  scopeNow.current = scope;
  /* A click this slip makes on the card's own option, to pick or unpick it there, passes its own press untouched. */
  const passing = useRef(false);
  const stop = useCallback((): void => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const end = useCallback((): void => {
    stop();
    heldNow.current = null;
    setHeld(null);
  }, [stop]);
  const pass = useCallback((option: HTMLElement): void => {
    passing.current = true;
    try { option.click(); } finally { passing.current = false; }
  }, []);
  /* The held pick goes now, once: the hold lapsing, or his Return. */
  const release = useCallback((): void => {
    stop();
    const waiting = heldNow.current;
    heldNow.current = null;
    setHeld(null);
    if (waiting !== null) scopeNow.current.send(waiting);
  }, [stop]);
  const start = useCallback((option: string): void => {
    stop();
    heldNow.current = option;
    setHeld(option);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      /* SAFETY AT THE LAPSE: the cursor in his reply box, or words in it, means he is still writing or dictating. */
      const inside = document.activeElement instanceof Element
        && document.activeElement.closest('[data-reply-input]') !== null
        && frame.current?.contains(document.activeElement) === true;
      if (inside || scopeNow.current.draft.trim() !== '') {
        end();
        return;
      }
      release();
    }, holdMs);
  }, [stop, release, end, frame]);
  const undo = useCallback((): void => {
    if (heldNow.current === null) return;
    end();
    const pressed = frame.current?.querySelector<HTMLElement>('[data-decision-option-pressed]');
    if (pressed) pass(pressed);
  }, [end, frame, pass]);
  const busy = (): boolean => scopeNow.current.sending || scopeNow.current.uploading || scopeNow.current.picking;
  /* A PRESS ON AN OPTION picks it on the card and holds it here. A second press on the held option is its Undo. A
   * press on a picked option that is not held is the card's own unpick. */
  const onClickCapture = useCallback((event: MouseEvent<HTMLElement>): void => {
    if (passing.current) return;
    const option = (event.target as Element).closest<HTMLElement>('[data-decision-option]');
    if (option === null || !event.currentTarget.contains(option) || option.hasAttribute('disabled')) return;
    const words = options[Number(option.getAttribute('data-decision-key') ?? '0') - 1];
    if (words === undefined) return;
    if (heldNow.current === words) {
      event.preventDefault();
      event.stopPropagation();
      undo();
      return;
    }
    if (option.hasAttribute('data-decision-option-pressed')) {
      end();
      return;
    }
    if (busy()) return;
    start(words);
    /* THE KEYBOARD STAYS ON WHAT HE PRESSED, so Escape is this hold's Undo. A Mac's WebKit never puts the keyboard on a
     * button it is pressed with: it lands on the note round the slip, where Escape closes the note, and closing it
     * would send the pick he meant to take back. */
    if (!event.currentTarget.contains(document.activeElement)) option.focus({ preventScroll: true });
  }, [options, undo, end, start]);
  /* THE NUMBER KEYS: the inbox hands a key to the option it names (AnswersPane, DECISION_KEY_EVENT); this slip takes it
   * first, on the way down, so the card's own keyed hold never runs. A layout effect, so it stands before the inbox
   * replays a key pressed on the folded row that this slip has just opened under. */
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return undefined;
    const onKey = (event: Event): void => {
      event.stopPropagation();
      const pick = Number((event as CustomEvent<number>).detail ?? 0);
      const words = options[pick - 1];
      const option = node.querySelector<HTMLElement>(`[data-decision-key="${pick}"]`);
      if (words === undefined || option === null || busy() || option.hasAttribute('disabled')) return;
      if (!option.hasAttribute('data-decision-option-pressed')) pass(option);
      start(words);
    };
    node.addEventListener(DECISION_KEY_EVENT, onKey, true);
    return () => node.removeEventListener(DECISION_KEY_EVENT, onKey, true);
  }, [frame, options, pass, start]);
   
  const draftWas = useRef(scope.draft);
  useEffect(() => {
    if (scope.draft === draftWas.current) return;
    draftWas.current = scope.draft;
    if (heldNow.current !== null) end();
  }, [scope.draft, end]);
  

  useEffect(() => {
    const node = frame.current;
    if (!node) return undefined;
    const inBox = (target: EventTarget | null): boolean =>
      target instanceof Element && target.closest('[data-reply-input]') !== null && node.contains(target);
    const onBox = (event: Event): void => {
      if (heldNow.current !== null && inBox(event.target)) end();
    };
    const onFn = (event: globalThis.KeyboardEvent): void => {
      if (heldNow.current === null) return;
      if (event.key === 'Fn' || event.key === 'Function' || event.code === 'Fn') end();
    };
    node.addEventListener('focusin', onBox, true);
    const kinds = ['beforeinput', 'input', 'paste', 'compositionstart'];
    for (const kind of kinds) node.addEventListener(kind, onBox, true);
    node.addEventListener('keydown', onFn, true);
    return () => {
      node.removeEventListener('focusin', onBox, true);
      for (const kind of kinds) node.removeEventListener(kind, onBox, true);
      node.removeEventListener('keydown', onFn, true);
    };
  }, [frame, end]);
  /* ONE PICK, ONE SEND: any send through the scope ends the hold, so the lapse and the fold never send it again. */
  useEffect(() => {
    if (scope.sending && heldNow.current !== null) end();
  }, [scope.sending, end]);
  /* LEAVING IS NOT UNDO: a slip folded while a pick holds sends it, once. */
  useEffect(() => () => {
    stop();
    const waiting = heldNow.current;
    heldNow.current = null;
    if (waiting !== null) scopeNow.current.send(waiting);
  }, [stop]);
  /* HIS REPLY GOES: a pick still holding goes at once, else the card's own Send takes the option he pressed and his
   * words together, as one reply, through the scope's one road. */
  const sendReply = useCallback((): void => {
    if (heldNow.current !== null) {
      release();
      return;
    }
    frame.current?.querySelector<HTMLButtonElement>('[data-decision-send]')?.click();
  }, [release, frame]);
  

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>): void => {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      if (heldNow.current === null) return;
      event.preventDefault();
      event.stopPropagation();
      undo();
      return;
    }
    if (!isSendKey(event)) return;  
    const field = event.target instanceof Element ? event.target.closest('[data-reply-input]') : null;
    if (field === null || !event.currentTarget.contains(field)) return;
    event.preventDefault();
    event.stopPropagation();
    sendReply();
  }, [undo, sendReply]);
  return { held, undo, onClickCapture, onKeyDown, sendReply };
}

/** THE SLIP, under the row or in the chat, inside the row's own reply scope. */
function DecisionSlip({ row, decision, scope }: {
  row: AnswerRowRead;
  decision: Decision;
  scope: ReplyScopeValue;
}): JSX.Element {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const host = rowHost(row);
  const id = rowId(row);
  /* THE ROW'S OWN TARGET, built as the inbox builds it for this row (AnswersPane AnswerCard), so the note and the send
   * the card draws are this row's, in this row's memory. */
  const target: ReplyTarget = useMemo(() => ({
    host,
    lane: row.lane,
    note: row.file,
    headline: rowAnswerHeadline(row),
    ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
    id,
    generation: typeof row.body === 'string' ? askGeneration(row.body) : (row.asked ?? ''),
  }), [host, id, row, projects, sessions]);
  const answered = row.reply !== undefined;
  /* CALM ROWS (../../terminal/card-foot-looks). His answer is the row's own reply, its words under the front matter (the
   * row carries the whole reply file, as the sweep brings it); its time is the one first seen here, when it landed while
   * this slip was open. */
  const openedUnanswered = useRef(!answered);
  const at = sentTimeOf(`${host}\u0000${id}\u0000${target.generation ?? ''}`, answered, openedUnanswered.current);
  const share = useShareLeft(decision.asked, decision.deadline, answered);
  const frame = useRef<HTMLDivElement | null>(null);
  const hold = useHold(scope, frame, decision.options);
  const folding = useFolding();
  useOneLine(frame, decision.options);
  const hasWords = scope.draft.trim() !== '' || scope.attachments.some((item) => item.state === 'uploaded');
  

  /* IT OPENS IN VIEW: a decision low in the list brings its row and its slip up into the panel at once, never with a
   * glide, so the options he opened are under his eyes the moment he opens them. */
  useLayoutEffect(() => {
    const opened = frame.current?.closest<HTMLElement>('[data-answer-row]') ?? frame.current;
    opened?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const style = {
    '--decision-hold': `${holdMs}ms`,
    ...(share === null ? {} : { '--decision-left': String(share) }),
  } as CSSProperties;
  return (
    <div
      ref={frame}
      className={`${css.look} ${css.slip}`}
      data-decision-slip={id}
      data-decision-ring={share === null ? undefined : ''}
      data-decision-holding={hold.held === null ? undefined : ''}
      data-decision-note="open"
      data-cardfoot=""
      style={style}
      onClickCapture={hold.onClickCapture}
      onKeyDownCapture={hold.onKeyDown}
    >
      {
}
      {decision.words.blocks.length > 0 && <Words words={decision.words} folded={folding} />}
      {
}
      <NoteFiles row={row} />
      {/* Once it is answered, the row he chose stays lit with his time; the other options and the keys fold away. */}
      {answered && (
        <CardFootSent words={answerBody(row.reply ?? '').trim()} at={at} attrs={{ 'data-decision-sent': id }} />
      )}
      {!answered && <DecisionOptions
        options={decision.options}
        target={target}
        terms={{ defaultIndex: decision.defaultIndex, deadline: decision.deadline, taken: decision.taken, answered }}
      />}
      {/* HIS SEND, beside his reply, once there are words of his to send; while a pick holds, the hold sends it. */}
      {!answered && hold.held === null && hasWords && (
        <button
          type="button"
          className={css.send}
          data-decision-reply-send={id}
          aria-label={DECISION_SLIP_WORDS.sendLabel}
          disabled={scope.sending || scope.uploading || scope.picking}
          onClick={hold.sendReply}
        >
          {scope.sending ? ASK_LABELS.sending : DECISION_SLIP_WORDS.send}
        </button>
      )}
      {hold.held !== null && (
        <div className={css.holdRow}>
          <span className={css.holdWords} data-decision-held="" role="status">{ASK_SENTENCES.decisionHeld}</span>
          <button type="button" className={css.undo} data-decision-undo={id} onClick={hold.undo}>
            {ASK_LABELS.undo}
          </button>
        </div>
      )}
      {/* Under its row the card's More row stands last, across the slip (../CardMore). */}
      <CardMoreHost />
    </div>
  );
}

export default function DecisionPresenter({ where, row, today }: KindProps): JSX.Element {
  const decision = useMemo(() => readDecision(row), [row]);
  const scope = useReplyScopeIfMounted();
  /* Inline, under the row and inside its reply scope, or in the lane's chat inside the chat note's: the slip. Anywhere
   * else, or for a row whose body has not travelled, the inbox's own card as today, with its options in the slip's look. */
  if (where !== 'stage' && decision !== null && row !== null && scope !== null) {
    return <DecisionSlip row={row} decision={decision} scope={scope} />;
  }
  return <div className={`${css.look} ${css.today}`}>{today}</div>;
}
