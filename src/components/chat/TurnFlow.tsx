


import { useEffect, useState } from 'react';
import {
  elapsedWords, flowActivity, flowAgents, flowRows, flowSteps, flowSummary,
} from '../../lib/turnFlow';
import type { ChatContentBlock, FlowIcon } from '../../types/chat';
import { useTip } from '../../lib/tips';
import css from './ProjectChat.module.css';

/** How often the foot's clock reads the wall clock. Four times a second is
 *  under the eye's own threshold for a number that changes once a second, and
 *  the number itself only ever moves by whole seconds. */
const CLOCK_TICK_MS = 250;



const LIVE_ROWS = 5;

/** DMUX's own clay ring, turning. The same ring the model door runs while a
 *  pick is in flight, which is this app's one spelling of "something is
 *  happening and it is ours". */
export function FlowSpinner(): JSX.Element {
  return <span className={css.flowSpinner} data-flow-spinner="" aria-hidden="true" />;
}

/** One timeline glyph, drawn as line work at the row's own size.
 *
 *  Each is a picture of the OUTCOME rather than of the tool: a scroll for a
 *  skill, a prompt for a command, a page for a page, a sheet for a file. They
 *  are the same weight and the same box, so a column of them reads as one
 *  gutter and not as a row of different objects. */
function StepGlyph({ icon }: { icon: FlowIcon }): JSX.Element {
  const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 7, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  const art = (): JSX.Element => {
    switch (icon) {
      case 'command':
        return (
          <>
            <rect x="10" y="18" width="80" height="64" rx="10" style={stroke} />
            <path d="M28 42 L44 52 L28 62" style={stroke} />
            <path d="M54 64 H72" style={stroke} />
          </>
        );
      case 'skill':
        return (
          <>
            <path d="M22 16 H78 V84 H22 Z" style={stroke} />
            <path d="M36 36 H64" style={stroke} />
            <path d="M36 52 H64" style={stroke} />
            <path d="M36 68 H54" style={stroke} />
          </>
        );
      case 'search':
        return (
          <>
            <circle cx="44" cy="44" r="26" style={stroke} />
            <path d="M64 64 L84 84" style={stroke} />
          </>
        );
      case 'tasks':
        return (
          <>
            <path d="M16 30 L26 40 L42 22" style={stroke} />
            <path d="M56 32 H86" style={stroke} />
            <path d="M16 66 L26 76 L42 58" style={stroke} />
            <path d="M56 68 H86" style={stroke} />
          </>
        );
      case 'agents':
        return (
          <>
            <circle cx="30" cy="32" r="14" style={stroke} />
            <circle cx="70" cy="32" r="14" style={stroke} />
            <path d="M14 82 C14 62 46 62 46 82" style={stroke} />
            <path d="M54 82 C54 62 86 62 86 82" style={stroke} />
          </>
        );
      case 'page':
        return (
          <>
            <circle cx="50" cy="50" r="34" style={stroke} />
            <path d="M16 50 H84" style={stroke} />
            <path d="M50 16 C64 34 64 66 50 84 C36 66 36 34 50 16" style={stroke} />
          </>
        );
      case 'failure':
        return (
          <>
            <circle cx="50" cy="50" r="36" style={stroke} />
            <path d="M34 34 L66 66 M66 34 L34 66" style={stroke} />
          </>
        );
      case 'thought':
        return (
          <>
            <path d="M30 20 C14 20 14 44 28 46 C18 60 34 74 46 66 C56 80 78 74 76 58 C90 52 88 28 72 28 C68 14 42 10 30 20" style={stroke} />
            <circle cx="34" cy="84" r="6" style={stroke} />
          </>
        );
      case 'file':
      default:
        return (
          <>
            <path d="M26 12 H60 L78 32 V88 H26 Z" style={stroke} />
            <path d="M58 12 V34 H78" style={stroke} />
          </>
        );
    }
  };
  return (
    <svg
      className={css.flowGlyph}
      width="13"
      height="13"
      viewBox="0 0 100 100"
      focusable="false"
      aria-hidden="true"
    >
      {art()}
    </svg>
  );
}

/** The foot's clock, counting from when the turn was taken. It reads the wall
 *  clock rather than counting its own ticks, so a frame the browser skipped
 *  never costs the number a second. */
function FlowClock({ since }: { since: number }): JSX.Element {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className={css.flowElapsed} data-flow-elapsed="">
      {elapsedWords(Math.max(0, now - since))}
    </span>
  );
}

/**
 * THE LIVE FOOT LINE, and the receipt is its first state.
 *
 * It is drawn by the thread rather than by the block above it, because it
 * belongs to the TURN and not to any run of steps: it has to stand under his
 * message in the frame the send is taken, when there is no block yet and
 * nothing at all has happened, which is the first line of his acceptance
 * list. `lib/turnFlow.flowActivity` answers `Received, starting` for exactly
 * that state, so the receipt and the running foot are one component wearing
 * one dress and there is no second thing to keep in step.
 */
export function FlowFoot({ blocks, since }: {
  blocks: readonly ChatContentBlock[];
  since: number;
}): JSX.Element {
  return (
    <div className={css.flowFoot} data-flow-foot="">
      <FlowSpinner />
      <span className={css.flowDoing} data-flow-doing="">{flowActivity(blocks)}</span>
      <span className={css.flowDot} aria-hidden="true" />
      <FlowClock since={since} />
    </div>
  );
}

/** The agents card: the count, then one tile per worker.
 *
 *  The tiles are keyed by the worker, so a chip that changes its word changes
 *  nothing else: the tile is the same element it was, in the same place, and
 *  the card does not grow. The count reads as a sentence and never as a
 *  figure with a label. */
function AgentsCard({ agents }: { agents: ReturnType<typeof flowAgents> }): JSX.Element {
  return (
    <div className={css.flowAgents} data-flow-agents="">
      <div className={css.flowAgentsHead}>
        <StepGlyph icon="agents" />
        <span className={css.flowAgentsCount} data-flow-agents-count="">
          {`Running ${agents.length} ${agents.length === 1 ? 'agent' : 'agents'}`}
        </span>
      </div>
      <div className={css.flowAgentGrid}>
        {agents.map((agent) => (
          <div
            key={agent.id}
            className={css.flowAgent}
            data-flow-agent=""
            data-flow-agent-state={agent.done ? 'done' : 'live'}
          >
            <span className={css.flowAgentTop}>
              <span className={css.flowAgentDot} aria-hidden="true" />
              <span className={css.flowAgentTask} data-flow-agent-task="">{agent.task}</span>
            </span>
            <span className={css.flowAgentChip} data-flow-agent-chip="">{agent.status}</span>
          </div>
        ))}
      </div>
    </div>
  );
}



export default function TurnFlow({ blocks, live, onOpenFile }: {
  blocks: readonly ChatContentBlock[];
  live: boolean;
  /** A row about a file the seat read is the door onto that file, which is
   *  what the receipt it replaces was. */
  onOpenFile?: (path: string) => void;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const tip = useTip();
  const steps = flowSteps(blocks);
  const rows = flowRows(blocks);
  const agents = flowAgents(blocks);
  const summary = flowSummary(blocks);
  if (steps.length === 0 && agents.length === 0) return null;

  const showing = live || open;
  

  /* IT COUNTS COMMANDS AND NOT ROWS, because he said commands. The agents card
   * is a different kind of thing that happens to sit on the same rail, and
   * letting it eat one of the five would drop a command he asked to keep. So
   * the window opens at the fifth step from the end, and anything else that
   * happened after that point rides along inside it. */
  const stepAt: number[] = [];
  rows.forEach((row, i) => { if (row.kind !== 'agents') stepAt.push(i); });
  const capped = live && !open && stepAt.length > LIVE_ROWS;
  const offset = capped ? stepAt[stepAt.length - LIVE_ROWS]! : 0;
  const shown = capped ? rows.slice(offset) : rows;
  return (
    <div className={css.flow} data-turn-flow="" data-flow-open={showing ? '' : undefined}>
      {/* THE SUMMARY STANDS IN A BOX OF EXACTLY ONE LINE, because it is the
        * only part of this block whose text is rewritten on every event and
        * therefore the only part that could change size. Codex critic X
        * measured what wrapping costs: 20 to 21 pixels of movement for every
        * row under it and for the whole agents card, against an entrance
        * travel of 7. The sentence itself is not lost, it is the line's own
        * hover, and the fold carries the same one. */}
      {summary !== '' && (live
        ? (
          <div className={css.flowSummary} data-flow-summary="" data-tip={tip(summary)}>
            {summary}
          </div>
        )
        : (
          <button
            type="button"
            className={css.flowFold}
            aria-expanded={open}
            data-flow-disclosure=""
            onClick={() => setOpen(!open)}
          >
            <span className={css.flowSummary} data-flow-summary="" data-tip={tip(summary)}>
              {summary}
            </span>
            <span className={css.flowFoldCaret} aria-hidden="true">{open ? '▲' : '▼'}</span>
          </button>
        ))}
      {showing && (
        <div
          className={capped ? `${css.flowRail} ${css.flowRailCapped}` : css.flowRail}
          data-flow-rule=""
          data-flow-capped={capped ? '' : undefined}
        >
          {shown.map((row, i) => {
            if (row.kind === 'agents') return <AgentsCard key="agents" agents={agents} />;
            const { step } = row;
            const door = step.path !== undefined ? () => onOpenFile?.(step.path!) : null;
            const inside = (
              <>
                <StepGlyph icon={step.icon} />
                <span className={css.flowStepText}>
                  {step.text}
                  {step.action ? <span data-flow-action=""> {step.action}</span> : null}
                </span>
              </>
            );
            /* The index is the identity here on purpose: the rows are an
             * append only log of what happened, so row three is always the
             * third thing the seat did and nothing above it ever moves.
             * IT IS THE INDEX IN THE WHOLE LOG AND NEVER IN THE WINDOW. Once
             * the live rail shows only the last few, a key counted from the
             * window would renumber every visible row each time a new one
             * arrived, so React would tear every one of them down and replay
             * its entrance on every step. Counting from the log keeps each row
             * the same row, and only the new one animates. */
            const rowKey = step.toolId ?? `${offset + i}:${step.text}`;
            /* THE WHOLE PATH IS THE ROW'S HOVER FACT AND NOT ITS WORDS. The
             * sentence names the file by its short name in prose, which is
             * what a reader wants; the path is what a finder wants, and it is
             * one hover away rather than on the row. */
            return door === null ? (
              <div
                key={rowKey}
                className={css.flowStep}
                data-flow-step=""
                data-flow-icon={step.icon}
                data-flow-state={step.state}
                data-tip={tip(step.path)}
              >
                {inside}
              </div>
            ) : (
              <button
                key={rowKey}
                type="button"
                className={`${css.flowStep} ${css.flowStepDoor}`}
                data-flow-step=""
                data-flow-icon={step.icon}
                data-flow-state={step.state}
                data-tip={tip(step.path)}
                onClick={door}
              >
                {inside}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
