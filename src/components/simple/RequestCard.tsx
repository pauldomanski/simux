

import { Fragment, useCallback, useState } from 'react';
import { useStore } from '../../store/useStore';
import { agentAsking } from '../../lib/attention';
import { attentionSnapshot } from '../../lib/attentionSnapshot';
import { isAssistantLane } from '../../lib/assistantLane';
import { useLaneNames } from '../../lib/laneNames';
import {
  askSentence, choicePressable, paneChoices, paneDialogLines, sendLaneAnswer, type DialogChoice,
} from '../../lib/laneAnswer';
import { failureText, reportFailure } from '../../lib/alert';
import css from './LaneChat.module.css';

export const REQUEST_WORDS = {
  /** The one line under a request the card cannot answer, pointing at the one door to the terminal. */
  pointer: 'To answer, open the terminal with the terminal key in the lane\'s header.',
   
  paying: 'Upgrade only in the terminal.',
  /** A press the transport did not take. */
  failed: (who: string) => `Your answer did not reach ${who}.`,
  /** A row's name for a screen reader: "Answer 1, Yes". */
  choice: (choice: DialogChoice) => `Answer ${choice.n}, ${choice.label}`,
} as const;

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

/** A row whose words spend money or buy usage: buying, upgrading, a plan, credits, extra usage, a top up, paying,
 *  billing, a subscription, adding funds, a reload, or a price named in words. Extended on 14 Oct 2026 (word forms,
 *  add funds, reload, price) and never narrowed: every word it held before still counts. */
const SPENDS = new RegExp('\\b(' + [
  'buy', 'buys', 'buying', 'bought',
  'purchase', 'purchases', 'purchased', 'purchasing',
  'upgrade', 'upgrades', 'upgraded', 'upgrading',
  'plan', 'plans',
  'credit', 'credits',
  'extra usage', 'more usage',
  'top up', 'top-up', 'topup',
  'pay', 'pays', 'paid', 'paying', 'payment', 'payments',
  'billing', 'billed',
  'subscribe', 'subscribed', 'subscribing', 'subscription', 'subscriptions',
  'add funds', 'added funds', 'adding funds', 'funds',
  'reload', 'reloads', 'reloaded', 'reloading', 'auto-reload',
  'price', 'prices', 'priced', 'pricing',
  'charge', 'charges', 'charged',
].join('|') + ')\\b', 'i');

/** A price written as an amount: a currency sign before a digit ($5, US$ 20, \u20ac5, \u00a39.99, \u00a51000, R 99.00 with
 *  its cents), a currency code beside a number (20 USD, ZAR 99), or a rate (per month, /mo, a year). */
const PRICE: readonly RegExp[] = [
  /[$\u20ac\u00a3\u00a5\u20b9\u20a9\u20a6\u20b1\u20bd]\s?\d/,
  /\bR\s?\d[\d ,]*\.\d{2}\b/,
  /\b\d+(?:[.,]\d+)?\s?(?:usd|eur|gbp|zar|aud|cad|nzd|jpy|inr|chf)\b/i,
  /\b(?:usd|eur|gbp|zar|aud|cad|nzd|jpy|inr|chf)\s?\d/i,
  /\b(?:per\s(?:month|year|week)|a\s(?:month|year))\b/i,
  /\/\s?(?:mo|month|yr|year|wk|week)\b/i,
];

/** Whether this row spends money or buys usage: its words name a way of paying, or it names a price. */
export function choiceSpends(choice: DialogChoice): boolean {
  return SPENDS.test(choice.label) || PRICE.some((price) => price.test(choice.label));
}

/** A row that plainly declines to spend: it stops, waits, cancels, says no or leaves. Only these stand beside a paying
 *  row as buttons (see `requestButtons`). */
const DECLINES = /^(?:stop|wait|keep waiting|cancel|no\b|not now|exit|quit|skip|dismiss|close|later|do nothing)/i;

/** A row the reading cannot judge: no words at all (blank, or only marks and numbers). */
function unreadable(choice: DialogChoice): boolean {
  return !/\p{L}/u.test(choice.label);
}

/**
 * THE ROWS THE CARD DRAWS AS BUTTONS, or none. Each one sends its own digit through the app's one key sender.
 *
 *  - No pane to press, no proven rows, or any row without a one key answer (above nine): none, as before.
 *  - Any row the reading cannot judge (no words): none. The reading cannot tell, so the card offers nothing.
 *  - No row spends: every row, unchanged.
 *  - Some rows spend: the rows that spend nothing, each paying row left out, but only when every one of those rows
 *    plainly declines to spend (stops, waits, cancels, says no). A chooser that offers money also holds the rows most
 *    likely to spend in words the list above does not know ("Continue with extra" cut by a narrow pane), so a row there
 *    that is neither paying nor a plain decline means the reading cannot tell, and the card draws none.
 *  - Every row spends: none.
 *
 * SIMUX never offers a press that spends.
 */
export function requestButtons(ptyId: string | null, choices: readonly DialogChoice[]): readonly DialogChoice[] {
  if (ptyId === null || choices.length === 0 || !choices.every(choicePressable)) return [];
  if (choices.some(unreadable)) return [];
  const free = choices.filter((choice) => !choiceSpends(choice));
  if (free.length === choices.length) return choices;
  if (!free.every((choice) => DECLINES.test(choice.label.trim()))) return [];
  return free;
}

/** Whether the card offers any button at all for these rows. */
export function requestPressable(ptyId: string | null, choices: readonly DialogChoice[]): boolean {
  return requestButtons(ptyId, choices).length > 0;
}

interface RequestCardProps {
  ptyId: string | null;
  /** The lane's name as the chat says it. */
  who: string;
  sentence: string;
  lines: readonly string[];
  choices: readonly DialogChoice[];
}

/** The card itself, drawn from what the reader below found. A new request mounts a new card (the reader keys it by the
 *  request's own words and rows), so a press made on one request never stands on the next. */
export function RequestCard({ ptyId, who, sentence, lines, choices }: RequestCardProps): JSX.Element {
  const [pressed, setPressed] = useState<number | null>(null);
  const drawn = requestButtons(ptyId, choices);
  const buttons = drawn.length > 0;
  /* Rows left out because they spend: the card then says, in one quiet line, where the upgrade is made. */
  const leftOut = buttons && drawn.length < choices.length;
  const press = useCallback((choice: DialogChoice) => {
    if (ptyId === null || pressed !== null) return;
    setPressed(choice.n);
    void sendLaneAnswer(ptyId, choice).then((failed) => {
      if (!failed) return;
      setPressed(null);
      reportFailure(REQUEST_WORDS.failed(who), failureText(failed.error));
    });
  }, [ptyId, pressed, who]);
  return (
    <section
      className={css.askCard}
      data-lane-chat-request={buttons ? 'choices' : 'terminal'}
      role="group"
      aria-label={sentence}
    >
      <p className={css.askQuestion} data-lane-chat-request-words="">{sentence}</p>
      {lines.length > 0 && (
        <p className={css.askFoot} data-lane-chat-request-lines="">
          {lines.map((line, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              {line}
            </Fragment>
          ))}
        </p>
      )}
      {buttons ? (
        <ol className={css.askOptions}>
          {drawn.map((choice) => {
            const picked = pressed === choice.n;
            const off = pressed !== null && !picked;
            return (
              <li key={choice.n}>
                <button
                  type="button"
                  className={cx(css.askOption, css.requestChoice, picked && css.askPicked, off && css.askOff)}
                  data-lane-chat-request-choice={String(choice.n)}
                  aria-label={REQUEST_WORDS.choice(choice)}
                  disabled={pressed !== null}
                  onClick={() => press(choice)}
                >
                  <span className={css.askKey}>{choice.n}</span>
                  <span className={css.askWords}>{choice.label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className={css.askFoot} data-lane-chat-request-pointer="">{REQUEST_WORDS.pointer}</p>
      )}
      {leftOut && <p className={css.askFoot} data-lane-chat-request-paying="">{REQUEST_WORDS.paying}</p>}
    </section>
  );
}

export interface LaneRequestProps {
  agentId: string;
  /** The lane terminal's pty, read for a chooser on its screen and pressed only by his press on a button. */
  ptyId: string | null;
  /** The lane's name as the chat says it. */
  who: string;
  /** The transcript holds the lane's own question, which the chat already draws as its card. */
  chatAsks: boolean;
}

/**
 * IS THE LANE ASKING HIM SOMETHING, AND WHAT. The same reading PaneChat used to uncover the terminal on: the one
 * attention reading every flashing surface reads (lib/attention `agentAsking`), or a chooser on the pane's own screen
 * (lib/laneAnswer `paneChoices`). Re-read when the attention index moves, which it does only when the combined answer
 * changes. Nothing here presses anything by itself.
 */
export default function LaneRequest({ agentId, ptyId, who, chatAsks }: LaneRequestProps): JSX.Element | null {
  useStore((s) => s.attentionVersion);
  useLaneNames();
  const workspace = useStore((s) => s.projects
    .flatMap((project) => project.agents).find((agent) => agent.id === agentId)?.workspace);
   
  if (!isAssistantLane(workspace)) return null;
  const choices = paneChoices(ptyId);
  const asking = agentAsking(agentId) || choices.length > 0;
  if (!asking || chatAsks) return null;
  const marker = attentionSnapshot().bySeat.get(agentId)?.marker ?? null;
  const lines = paneDialogLines(ptyId);
  const sentence = `${who} ${askSentence(marker)}.`;
  const key = [...lines, ...choices.map((c) => `${c.n}. ${c.label}`)].join('\u0001');
  return <RequestCard key={key} ptyId={ptyId} who={who} sentence={sentence} lines={lines} choices={choices} />;
}
