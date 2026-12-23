

import { memo, useEffect, useMemo, useState } from 'react';
import type { Agent, Project } from '../../types/estate';
import { RailFace, OneDot } from '../rail/RailMarks';
import { TickIcon } from '../simple/NowCard';
import { WaitMark } from './WaitMark';
import { dayTime } from '../simple/chatTime';
import { useLaneNames } from '../../lib/laneNames';
import { projectHost } from '../../lib/lanes';
import { useLiveLine, WORKING_ON_IT } from '../../lib/liveLine';
import {
  crewLine, handoffState, pressCrewChip, PROJECT_CHAT_WORDS, useCrewModel, useCrewPressed, type Handoff,
} from '../../lib/projectChat';
import { stepClock } from '../../lib/turnSteps';
import { useSeatReading } from '../../lib/useSeatReading';
import { useTip } from '../../lib/tips';
import css from './HandoffCard.module.css';

/** The job's running clock, read once a second while it works. */
function RunClock({ since }: { since: number }): JSX.Element {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className={`${css.time} ${css.clock}`} data-handoff-clock="">{stepClock(Math.max(0, now - since))}</span>;
}

/** A still hollow ring: handed over, not started. */
function HollowRing(): JSX.Element {
  return (
    <svg width="9" height="9" viewBox="0 0 9 9" fill="none" stroke="currentColor" strokeWidth="1.1" aria-hidden="true">
      <circle cx="4.5" cy="4.5" r="3.4" />
    </svg>
  );
}

const HandoffCard = memo(function HandoffCard({ project, agent, handoff, newest }: {
  project: Project;
  agent: Agent;
  handoff: Handoff;
  /** This is the agent's newest handoff: the one its live state belongs to. */
  newest: boolean;
}): JSX.Element {
  const tip = useTip();
  const host = projectHost(project);
  const namer = useLaneNames();
  const name = namer.name(agent.workspace, agent.name, host);
  const status = useSeatReading(agent) ?? agent.status;
  const model = useCrewModel(host, agent);
  const line = crewLine(model, status === 'working');
  const state = handoffState(handoff, newest, line);
  /* The agent's own progress line, the one its live line reads (lib/liveLine); asked of the newest handoff only. */
  const address = useMemo(() => ({ host, lane: agent.workspace }), [host, agent.workspace]);
  const live = useLiveLine(address);
  const pressed = useCrewPressed(project.id) === agent.id;
  const act = pressed ? PROJECT_CHAT_WORDS.fold(name) : PROJECT_CHAT_WORDS.show(name);
  const progress = live !== null && live.words !== WORKING_ON_IT ? live.words : line.words ?? WORKING_ON_IT;
  const said = state === 'working' ? progress
    : state === 'waiting' ? line.words ?? ''
      : state === 'done' ? handoff.landed ?? PROJECT_CHAT_WORDS.done
        : PROJECT_CHAT_WORDS.handed;
  return (
    <button
      type="button"
      className={css.card}
      data-handoff={state}
      data-handoff-agent={agent.id}
      aria-pressed={pressed}
      aria-label={`${PROJECT_CHAT_WORDS.card(name, handoff.title)}. ${state === 'done' ? `${PROJECT_CHAT_WORDS.done}: ` : ''}${said}. ${act}`}
      data-tip={tip(act)}
      onClick={() => pressCrewChip(project.id, agent.id)}
    >
      <span className={css.face} aria-hidden="true"><RailFace agentId={agent.id} /></span>
      <span className={css.main}>
        <span className={css.head}>
          <span className={css.what}>
            <span className={css.name}>{name}</span>
            <span className={css.title}>{handoff.title}</span>
          </span>
          <span className={css.time} data-handoff-at="">{dayTime(handoff.at)}</span>
        </span>
        <span className={css.state}>
          <span className={css.mark} data-handoff-mark={state} aria-hidden="true">
            {state === 'working' ? <OneDot tone="working" motion="row" />
              : state === 'waiting' ? <WaitMark />
                : state === 'done' ? <TickIcon />
                  : <HollowRing />}
          </span>
          <span className={css.line} data-handoff-line="">
            {state === 'done' && <span className={css.doneWord}>{PROJECT_CHAT_WORDS.done}</span>}
            {said}
          </span>
          {state === 'working' && <RunClock since={handoff.at} />}
          {state === 'done' && handoff.endedAt !== null && (
            <span className={css.time} data-handoff-ended="">{dayTime(handoff.endedAt)}</span>
          )}
        </span>
      </span>
    </button>
  );
});

/** The cards of one place in the chat, oldest first, standing together under the turn before them. */
export function HandoffStack({ project, handoffs, newest }: {
  project: Project;
  handoffs: readonly Handoff[];
  /** Each agent's newest handoff, by agent id (lib/projectChat `newestHandoffs`). */
  newest: ReadonlyMap<string, string>;
}): JSX.Element | null {
  const cards = handoffs.flatMap((h) => {
    const agent = project.agents.find((a) => a.id === h.agentId);
    return agent === undefined ? [] : [
      <HandoffCard key={h.key} project={project} agent={agent} handoff={h} newest={newest.get(h.agentId) === h.key} />,
    ];
  });
  if (cards.length === 0) return null;
  return <div className={css.stack} data-handoff-stack="">{cards}</div>;
}
