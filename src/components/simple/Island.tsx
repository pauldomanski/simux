

import {
  useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { Agent, Project } from '../../types/estate';
import { showAgent, useStore } from '../../store/useStore';
import { currentGroup, feedRows, rowHost, rowId, type AnswerRowRead } from '../../lib/answers';
import { askGeneration } from '../../lib/askMemory';
import { askingSeats } from '../../lib/attention';
import { askSentence, choicePressable, paneChoices, sendLaneAnswer, type DialogChoice } from '../../lib/laneAnswer';
import { failureText, reportFailure } from '../../lib/alert';
import { pressDelivery } from '../../lib/deliveryPress';
import { isPublicEdition } from '../../lib/edition';
import {
  ISLAND_WORDS, answeredWords, islandModel,
  type IslandCard, type IslandModel, type IslandTerminalAsk, type MakingCard, type OtherCard,
  type QuestionCard, type QuietCard, type ReadyCard, type TerminalCard,
} from '../../lib/islandModel';
import { useLaneWork, useLaneWorkExtras } from '../../lib/laneWork';
import { ASK_SENTENCES } from '../../lib/askWords';
import { projectHost } from '../../lib/lanes';
import type { LaneAddress } from '../../lib/laneMap';
import { lanePane } from '../../lib/reply';
import { useRequestsView } from '../../lib/useLaneRequests';
import { useTip } from '../../lib/tips';
import { waitingNotes } from '../../lib/waitingLanes';
import { useLaneNames } from '../../lib/laneNames';
import {
  DECISION_KEYS, ReplyBox, ReplyScope, useReplyScopeIfMounted, type ReplyTarget,
} from '../inbox/AskCard';
import Plate from '../avatar/Plate';
import css from './Island.module.css';

export interface IslandProps {
  project: Project;
  agent: Agent;
}

/** The clock the run times and the Queue's words move on. */
const CLOCK_MS = 30_000;

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------------------------------------
 * THE MARKS, drawn and never typed
 * --------------------------------------------------------------------------------------------- */

type MarkTone = 'live' | 'done' | 'open' | 'wait';

function Mark({ tone }: { tone: MarkTone }) {
  return (
    <span className={cx(css.mark, css[`mark_${tone}`])} aria-hidden="true">
      <b />
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------
 * THE CARDS
 * --------------------------------------------------------------------------------------------- */

function OtherLane({ card }: { card: OtherCard }) {
  return (
    <button
      type="button"
      className={css.other}
      data-island-card={card.key}
      data-island-kind="other"
      data-island-other={card.agentId}
      aria-label={`${card.words}. Open ${card.name}.`}
      onClick={() => showAgent(card.agentId)}
    >
      <span className={css.otherFace} aria-hidden="true">
        <Plate kind="agent" id={card.agentId} size={20} />
      </span>
      <span className={css.otherWords}>
        <span className={css.otherName}>{`${card.name} needs you:`}</span>
        {` ${card.what}`}
      </span>
      <span className={css.otherGo} aria-hidden="true">{ISLAND_WORDS.go}</span>
    </button>
  );
}

function CardHead({ eyebrow, heading, sub, live }: { eyebrow: string; heading: string; sub?: string; live?: boolean }) {
  return (
    <>
      <span className={cx(css.eyebrow, live && css.eyebrowLive)}>{eyebrow}</span>
      <p className={css.title} data-island-title="">{heading}</p>
      {sub !== undefined && sub !== '' && <p className={css.sub} data-island-sub="">{sub}</p>}
    </>
  );
}

/** Where a reply to this note goes, built exactly as the inbox builds it (AnswersPane's AnswerCard). */
function useReplyTarget(row: AnswerRowRead, headline: string): ReplyTarget {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const host = rowHost(row);
  const ptyId = lanePane(projects, sessions, { host, lane: row.lane });
  return useMemo(() => ({
    host,
    lane: row.lane,
    note: row.file,
    ptyId,
    id: rowId(row),
    generation: typeof row.body === 'string' ? askGeneration(row.body) : (row.asked ?? ''),
    headline,
  }), [host, row, ptyId, headline]);
}

/**
 * A DECISION'S OPTIONS, EACH ONE PRESS. Drawn inside the note's ReplyScope; a press sends that option at once through the
 * scope's `send`, so the answer is filed beside the note and typed into the lane exactly as the inbox's answer is. After
 * the press the card says what it sent until the note closes, and a second press does nothing. If the attempt fails,
 * the card says so in one sentence and the options can be pressed again.
 */
function OnePress({ card, keyed }: { card: QuestionCard; keyed: boolean }) {
  const scope = useReplyScopeIfMounted();
  const [answered, setAnswered] = useState<string | null>(null);
  /* A second press in the same tick finds the ref already set, before React has drawn the answer. */
  const pressedRef = useRef<string | null>(null);
  const failed = answered !== null && scope?.attemptState === 'failed';
  const done = answered !== null && !failed;
  const press = useCallback((option: string) => {
    if (scope === null) return;
    if (pressedRef.current !== null && scope.attemptState !== 'failed') return;
    /* A send the scope would drop (a reply already on its way, a file still uploading) is not an answer. */
    if (scope.sending || scope.uploading || scope.picking) return;
    pressedRef.current = option;
    setAnswered(option);
    scope.send(option);
  }, [scope]);
  return (
    <>
      <div className={css.choices} role="group" aria-label={card.title} data-island-options={String(card.options.length)}>
        {card.options.map((option, index) => (
          <button
            key={option}
            type="button"
            className={cx(css.choice, answered === option && css.choiceOn)}
            data-island-option={String(index + 1)}
            aria-keyshortcuts={index < DECISION_KEYS ? String(index + 1) : undefined}
            aria-disabled={done ? 'true' : undefined}
            onClick={() => press(option)}
          >
            <span className={css.choiceLabel}>{option}</span>
            {keyed && !done && index < DECISION_KEYS && <span className={css.key} aria-hidden="true">{index + 1}</span>}
          </button>
        ))}
      </div>
      {done && answered !== null && (
        <p className={css.answered} data-island-answered="" role="status">{answeredWords(answered)}</p>
      )}
      {failed && (
        <p className={css.failed} data-island-failed="" role="status">{ASK_SENTENCES.deliveryFailed}</p>
      )}
    </>
  );
}

function Question({ card, keyed }: { card: QuestionCard; keyed: boolean }) {
  const target = useReplyTarget(card.row, card.headline);
  return (
    <section
      className={cx(css.card, css.ask, card.size === 'full' ? css.full : css.small, keyed && css.keyed)}
      data-island-card={card.key}
      data-island-kind={card.kind}
      data-island-keyed={keyed ? '' : undefined}
    >
      <CardHead eyebrow={card.eyebrow} heading={card.title} sub={card.sub} live />
      <div className={css.answer}>
        {card.kind === 'decision'
          ? (
            <ReplyScope key={target.generation ?? ''} target={target}>
              <OnePress card={card} keyed={keyed} />
            </ReplyScope>
          )
          : <ReplyBox target={target} />}
      </div>
    </section>
  );
}

function Terminal({ card, keyed }: { card: TerminalCard; keyed: boolean }) {
  const press = useCallback((choice: DialogChoice) => {
    void sendLaneAnswer(card.ptyId, choice).then((failed) => {
      if (!failed) return;
      reportFailure('Your answer did not reach the terminal.', failureText(failed.error));
    });
  }, [card.ptyId]);
  return (
    <section
      className={cx(css.card, css.ask, card.size === 'full' ? css.full : css.small, keyed && css.keyed)}
      data-island-card={card.key}
      data-island-kind="terminal"
      data-island-keyed={keyed ? '' : undefined}
    >
      <CardHead eyebrow={card.eyebrow} heading={card.title} live />
      <div className={css.choices} role="group" aria-label={card.title}>
        {card.choices.map((choice) => (
          <button
            key={choice.n}
            type="button"
            className={cx(css.choice, choice.selected && css.choiceOn)}
            data-island-choice={String(choice.n)}
            aria-keyshortcuts={choice.n <= DECISION_KEYS ? String(choice.n) : undefined}
            onClick={() => press(choice)}
          >
            <span className={css.choiceLabel}>{choice.label}</span>
            {keyed && choice.n <= DECISION_KEYS && <span className={css.key} aria-hidden="true">{choice.n}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}

function Ready({ card }: { card: ReadyCard }) {
  const clearAnswerGroup = useStore((s) => s.clearAnswerGroup);
  const open = useCallback(() => {
    /* The inbox's own press. A door that stops says why in the app's own failure line; the island itself never breaks. */
    void pressDelivery(card.row).catch((error: unknown) => {
      reportFailure('The delivery did not open.', failureText(error));
    });
  }, [card.row]);
  return (
    <section
      className={cx(css.card, card.size === 'full' ? css.full : css.small)}
      data-island-card={card.key}
      data-island-kind="ready"
    >
      <CardHead eyebrow={card.eyebrow} heading={card.title} />
      <div className={css.acts}>
        <button type="button" className={css.btn} data-island-open={rowId(card.row)} onClick={open}>
          {card.action}
        </button>
        <button
          type="button"
          className={css.tick}
          data-island-tick={rowId(card.row)}
          aria-label="Tick it"
          onClick={() => {
            /* THE LANE INBOX'S TICK (AnswersPane `tickCurrentGroup`): the group as the listing holds it NOW, so a filing
             * that arrived since the card was drawn leaves with it, cleared through the store's one clear. */
            const group = currentGroup(feedRows(useStore.getState().answers), card.group.key, card.group);
            if (group !== undefined) clearAnswerGroup(group);
          }}
        >
          <i aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

function Making({ card }: { card: MakingCard }) {
  const tip = useTip();
  return (
    <section
      className={cx(css.card, css.making, card.size === 'full' ? css.full : css.small)}
      data-island-card={card.key}
      data-island-kind="making"
    >
      <CardHead eyebrow={card.eyebrow} heading={card.title} />
      {card.helpers.length > 0 && (
        <ul className={css.helpers} data-island-helpers={String(card.helpers.length)}>
          {card.helpers.map((helper) => (
            <li
              key={helper.key}
              className={cx(css.helper, (helper.live || helper.stuck) && css.helperLive)}
              data-island-helper={helper.key}
              aria-label={helper.label}
              data-tip={tip(helper.label)}
            >
              <Mark tone={helper.live || helper.stuck ? 'live' : 'wait'} />
              <span className={css.helperWords}>{helper.words}</span>
              <span className={cx(css.tag, helper.stuck && css.tagLive)}>{helper.tag}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Quiet({ card }: { card: QuietCard }) {
  return (
    <section className={cx(css.quiet, card.size === 'full' ? css.full : css.small)} data-island-card={card.key} data-island-kind="quiet">
      <div className={css.quietHead}>
        <Mark tone="done" />
        <div className={css.quietText}>
          <p className={css.title}>{card.title}</p>
          <p className={css.sub} data-island-quiet="">{card.words}</p>
        </div>
      </div>
      {card.asks.length > 0 && (
        <div className={css.asked}>
          <span className={css.eyebrow}>{card.heading}</span>
          <ul className={css.askList} data-island-asks={String(card.asks.length)}>
            {card.asks.map((ask) => (
              <li key={ask.key} className={cx(css.askRow, ask.live && css.askLive)} data-island-ask={ask.key}>
                <Mark tone={ask.live ? 'live' : ask.kind === 'done' ? 'done' : 'wait'} />
                <span className={css.askTitle}>{ask.title}</span>
                <span className={cx(css.tag, ask.live && css.tagLive)}>{ask.state}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** One card. `keyed` is the card the number keys press, which draws its keys. */
function Card({ card, keyed }: { card: IslandCard; keyed: boolean }) {
  switch (card.kind) {
    case 'other': return <OtherLane card={card} />;
    case 'terminal': return <Terminal card={card} keyed={keyed} />;
    case 'decision':
    case 'question': return <Question card={card} keyed={keyed} />;
    case 'ready': return <Ready card={card} />;
    case 'making': return <Making card={card} />;
    case 'quiet': return <Quiet card={card} />;
  }
}

/* ------------------------------------------------------------------------------------------------
 * THE ISLAND
 * --------------------------------------------------------------------------------------------- */

/** Is this key press for a box inside the island rather than for the island? */
function typing(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]') !== null;
}

/** The cards, drawn. Exported for the pictures and the tests; the app mounts {@link Island}. */
export function IslandView({ model, address }: { model: IslandModel; address: LaneAddress }) {
  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (model.keyed === null || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
      || event.shiftKey || event.nativeEvent.isComposing || typing(event.target)) return;
    const pick = Number(event.key);
    if (!Number.isInteger(pick) || pick < 1 || pick > DECISION_KEYS || event.key.length !== 1) return;
    /* Matched by value, never by a selector built from the key: a group key carries the note's own words. */
    const card = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-island-card]')]
      .find((node) => node.dataset.islandCard === model.keyed);
    if (card === undefined) return;
    const button = card.querySelector<HTMLButtonElement>(`[data-island-option="${pick}"], [data-island-choice="${pick}"]`);
    if (button === null) return;
    event.preventDefault();
    event.stopPropagation();
    /* The key is the button's own press: a decision's option sends at once, a terminal choice answers the terminal. */
    button.click();
  }, [model.keyed]);
  return (
    <div
      className={cx(css.island, model.asking && css.asking)}
      data-island={address.lane}
      data-island-asking={model.asking ? '' : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      {model.cards.map((card) => <Card key={card.key} card={card} keyed={card.key === model.keyed} />)}
    </div>
  );
}

/** The terminal's own question for this seat, read exactly as the attention banner reads it. */
function terminalAsk(agentId: string): IslandTerminalAsk | null {
  const seat = askingSeats().find((s) => s.agentId === agentId);
  if (!seat || seat.ptyId === null) return null;
  const choices = paneChoices(seat.ptyId).filter(choicePressable);
  if (choices.length === 0) return null;
  return { ptyId: seat.ptyId, sentence: askSentence(seat.marker), choices };
}

export default function Island({ project, agent }: IslandProps): JSX.Element | null {
  /* THE DOCK'S OWN ADDRESS (ComposerDock: `projectHost(seat.project)` and the seat's workspace), which is the key it
   * publishes the lane's work under and the address the rail and the inbox file this lane's notes against. */
  const host = projectHost(project);
  const lane = agent.workspace;
  const address = useMemo<LaneAddress>(() => ({ host, lane }), [host, lane]);
  const work = useLaneWork(host, lane);
  const extras = useLaneWorkExtras(host, lane);
  const answers = useStore((s) => s.answers);
  const marks = useStore((s) => s.answerDispositions);
  const snoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  const projects = useStore((s) => s.projects);
  const laneMap = useStore((s) => s.laneMap);
  /* The adopt record names the seats the leave rule archived; their lanes' notes still wait on him. */
  const laneAdopt = useStore((s) => s.laneAdopt);
  const attention = useStore((s) => s.attentionVersion);
  const requests = useRequestsView(!isPublicEdition());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const lanesQuiet = useStore((s) => s.lanesQuiet);
  const waiting = useMemo(
    () => waitingNotes({ answers, answerDispositions: marks, answerSnoozes: snoozes, snoozeClock, lanesQuiet, projects, laneMap, laneAdopt }),
    [answers, marks, snoozes, snoozeClock, lanesQuiet, projects, laneMap, laneAdopt],
  );
  /* Re-read when the attention index moves, as the banner does: markers and pane scans are folded before it moves. */
  const namer = useLaneNames();
  const terminal = useMemo(() => terminalAsk(agent.id), [attention, agent.id, namer]);
  const model = useMemo(() => islandModel({
    address, agentId: agent.id, answers, marks, snoozes, snoozeClock, projects, work, extras,
    asks: requests.state === 'read' ? requests.asks : [], waiting, terminal, now,
  }, namer), [address, agent.id, answers, marks, snoozes, snoozeClock, projects, work, extras, requests, waiting, terminal,
    now, namer]);
  return <IslandView model={model} address={address} />;
}
