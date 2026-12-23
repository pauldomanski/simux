

import { memo, useCallback, type KeyboardEvent, type ReactNode } from 'react';
import type { Agent, Project } from '../../types/estate';
import HeadGlyph from '../avatar/HeadGlyph';
import keys from '../lanestage/HeadKey.module.css';
import { AGENTS_PANEL_WORDS, FoldRightGlyph } from './AgentsPanel';
import { setAgentsPanel } from '../../lib/projectChatPlace';
import { RailFace } from '../rail/RailMarks';
import { HeaderLiveLine } from '../simple/LiveLineLook';
import { WaitMark } from './WaitMark';
import { markEscapeSpent } from '../../lib/escapeLayer';
import { useLaneNames } from '../../lib/laneNames';
import { projectHost } from '../../lib/lanes';
import { crewLine, foldCrewSide, useCrewModel } from '../../lib/projectChat';
import { useSeatReading } from '../../lib/useSeatReading';
import { useTip } from '../../lib/tips';
import stage from '../lanestage/LaneStage.module.css';
import { CrewSideBox } from './CrewSideBox';
import css from './CrewSide.module.css';

export const CrewSide = memo(function CrewSide({ project, agent, body }: {
  project: Project;
  agent: Agent;
  /** The agent's own chat, drawn bare (LaneChat draws it, so this file never imports the chat it sits beside). */
  body: ReactNode;
}): JSX.Element {
  const tip = useTip();
  const host = projectHost(project);
  const namer = useLaneNames();
  const name = namer.name(agent.workspace, agent.name, host);
  const status = useSeatReading(agent) ?? agent.status;
  const line = crewLine(useCrewModel(host, agent), status === 'working');
  const fold = useCallback(() => foldCrewSide(project.id), [project.id]);
  /* The panel's own fold: this chat and the panel go together, and the head's Agents key brings the panel back. */
  const foldAll = useCallback(() => {
    foldCrewSide(project.id);
    setAgentsPanel(project.id, 'folded');
  }, [project.id]);
  const back = AGENTS_PANEL_WORDS.back;
  const said = AGENTS_PANEL_WORDS.fold;
  /* ESCAPE WHILE THE KEYBOARD IS ON THE CARD folds it and goes no further, as the side card's own Escape does
   * (components/lanestage/LaneStage `LaneStageCard`). A chord, a held key and a composing press are not this key. */
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    markEscapeSpent();
    fold();
  }, [fold]);
  return (
    <section
      className={`${stage.card} ${css.side}`}
      data-crew-side={agent.id}
      aria-label={name}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <header className={stage.head} data-crew-side-head="">
        <button
          type="button"
          className={keys.key}
          data-crew-side-back=""
          aria-label={back}
          data-tip={tip(back)}
          onClick={fold}
        >
          <HeadGlyph name="back" className={keys.glyph} />
        </button>
        <span className={stage.tile} aria-hidden="true"><RailFace agentId={agent.id} /></span>
        <span className={stage.words}>
          <span className={stage.name}>{name}</span>
          <span className={`${stage.source} ${css.line}`} data-crew-side-line={line.tone}>
            {line.tone === 'waiting' && line.words !== null ? (
              <>
                <span className={css.wait} aria-hidden="true"><WaitMark /></span>
                <span className={css.waitWords}>{line.words}</span>
              </>
            ) : (
              <HeaderLiveLine host={host} lane={agent.workspace} runtime={agent.runtime} />
            )}
          </span>
        </span>
        <span className={stage.keys}>
          <button
            type="button"
            className={keys.key}
            data-crew-side-close=""
            aria-label={said}
            data-tip={tip(said)}
            onClick={foldAll}
          >
            <FoldRightGlyph />
          </button>
        </span>
      </header>
      <div className={stage.body} data-crew-side-body="">
        <div className={css.thread}>{body}</div>
        <CrewSideBox agentId={agent.id} name={name} />
      </div>
    </section>
  );
});
