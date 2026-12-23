

import { useEffect, useMemo } from 'react';
import { useStore } from '../../store/useStore';
import { projectHost } from '../../lib/lanes';
import { useLaneNames } from '../../lib/laneNames';
import { useLaneWords } from '../../lib/laneWords';
import type { LaneAddress } from '../../lib/laneMap';
import { STAGE_PROTO_WORDS } from '../../lib/stageProto';
import { PANEL_WORDS, useInboxColumnLook, useInboxPanelLook } from '../../lib/inboxPanelLook';
import { FOLD_WORDS, pressInboxFold } from '../../lib/inboxFold';
import { isAssistantLane } from '../../lib/assistantLane';
import Plate from '../avatar/Plate';
import SetGlyph from '../avatar/SetGlyph';
import tabs from './InboxTabs.module.css';
import css from './InboxScope.module.css';
import { useTip } from '../../lib/tips';
import { takeHeadScope } from '../../lib/inboxDoor';

/* THIS LANE IS THE LANE IN FRONT. The inbox opens on This lane the first time it is drawn in a run of the app, and while
 * it stands on This lane it follows the lane in front however he gets there (the rail, a key, a link, a note from
 * another lane). All lanes stays All lanes until he presses This lane or a lane in the rail. */
let opened = false;

/** The first drawing of the run again, for a test. */
export function resetInboxScopeForTest(): void {
  opened = false;
}

export default function InboxScope({ scope }: { scope: LaneAddress | null }): JSX.Element {
  const tip = useTip();
  const seat = useStore((s) => s.agent);
  const projects = useStore((s) => s.projects);
  const setAnswersLane = useStore((s) => s.setAnswersLane);
  const setInboxProject = useStore((s) => s.setInboxProject);
  const inboxProject = useStore((s) => s.inboxProject);
  const namer = useLaneNames();
  const laneNames = useLaneWords();
  const panelLook = useInboxPanelLook();
  const columnLook = useInboxColumnLook();
  const here = useMemo(() => {
    const project = projects.find((p) => p.agents.some((a) => a.id === seat));
    const agent = project?.agents.find((a) => a.id === seat);
    if (!project || !agent) return null;
    const host = projectHost(project);
    return {
      id: agent.id, address: { host, lane: agent.workspace }, name: namer.name(agent.workspace, agent.name, host),
      projectId: project.id,
    };
  }, [projects, seat, namer]);
  const hereHost = here?.address.host ?? null;
  const hereLane = here?.address.lane ?? null;
  /* THE PROJECT IN FRONT IS FOLDED: its head on the left side is folded (its one chat, lib/projectChat). */
  const folded = useStore((s) => here !== null && s.collapsed[here.projectId] === true);
  /* The inbox panel alone lists by project (components/terminal/AnswersPane `scopeProject`); an inbox in a tab keeps its
   * two keys as before. */
  const foldedProject = panelLook && folded && here !== null ? here.projectId : null;
  useEffect(() => {
    if (hereHost === null || hereLane === null) return;
    const st = useStore.getState();
    const was = st.answersLane;
    const onProject = was === null && st.inboxProject !== null;
    /* A FOLDED HEAD'S PRESS CHOSE ITS PROJECT: keep it, whichever project the lane in front belongs to. */
    if (onProject && takeHeadScope()) { opened = true; return; }
    if (!opened) {
      opened = true;
      if (was === null && !onProject) {
        if (foldedProject !== null) st.setInboxProject(foldedProject);
        else st.setAnswersLane({ host: hereHost, lane: hereLane });
        return;
      }
    }
    /* FOLDED, IT OPENS ON THIS PROJECT, from This lane or from another project; unfolded, This project gives way to This
     * lane. All lanes stays All lanes, as before. */
    if (foldedProject !== null) {
      if ((was !== null || onProject) && st.inboxProject !== foldedProject) st.setInboxProject(foldedProject);
      return;
    }
    if (onProject) { st.setAnswersLane({ host: hereHost, lane: hereLane }); return; }
    if (was !== null && (was.host !== hereHost || was.lane !== hereLane)) st.setAnswersLane({ host: hereHost, lane: hereLane });
  }, [hereHost, hereLane, foldedProject]);
  const onProjectScope = panelLook && scope === null && inboxProject !== null;
  const thisLane = scope !== null || onProjectScope;
  /* THE FIRST KEY: This project while the project in front is folded, else This lane. */
  const firstWord = foldedProject !== null ? STAGE_PROTO_WORDS.thisProject : STAGE_PROTO_WORDS.thisLane;
  const pressFirst = (): void => {
    if (here === null) return;
    if (foldedProject !== null) setInboxProject(foldedProject);
    else setAnswersLane(here.address);
  };
  const scopeWord = onProjectScope ? 'project' : scope !== null ? 'lane' : 'all';
  /* A renamed agent's inbox may be scoped by either of its addresses (lib/laneNames `sameAgent`); both name this lane. */
  const projectShown = onProjectScope ? (projects.find((p) => p.id === inboxProject)?.name ?? null) : null;
  const shown = scope === null ? projectShown : (here !== null && here.address.host === scope.host && namer.sameAgent(here.address.lane, scope.lane, scope.host)
    ? here.name
    : laneNames.name(scope.lane, scope.host));
  

  if (panelLook && columnLook) {
    const owner = scope === null ? null : projects.find((p) => projectHost(p) === scope.host
      && p.agents.some((a) => a.workspace === scope.lane || namer.sameAgent(a.workspace, scope.lane, scope.host))) ?? null;
    const laneWords = shown ?? '';
    const title = onProjectScope ? (projectShown ?? PANEL_WORDS.everyone)
      : scope === null ? PANEL_WORDS.everyone
        : isAssistantLane(scope.lane) ? 'Assistant'
          : owner !== null && !laneWords.toLowerCase().startsWith(owner.name.toLowerCase()) ? `${owner.name} ${laneWords}` : laneWords;
    

    return (
      <div className={`${css.panelHead} ${css.columnHead}`} data-inbox-scope={scopeWord} data-inbox-head="column">
        <span className={css.columnTitle} data-inbox-scope-whose="">{title}</span>
      </div>
    );
  }
  /* IN THE PANEL, THE FIRST PROTOTYPE'S HEAD (lib/inboxPanelLook): the title Inbox on the left and the one switch on the
   * right, This lane first. Whose notes the list shows is said to the screen reader only: the rail and the stage's
   * header already name the lane in front, and the first prototype draws no second name here. */
  if (panelLook) {
    return (
      <div className={css.panelHead} data-inbox-scope={scopeWord}>
        <span className={css.panelTitle}>{PANEL_WORDS.title}</span>
        <span className={css.unseen} data-inbox-scope-whose="">
          <span>{thisLane ? shown : STAGE_PROTO_WORDS.everyLane}</span>
        </span>
        <div className={css.seg} role="group" aria-label={STAGE_PROTO_WORDS.scope}>
          <button
            type="button"
            className={css.segKey}
            aria-pressed={thisLane}
            data-inbox-scope-key={foldedProject !== null ? 'project' : 'lane'}
            onClick={pressFirst}
          >
            {firstWord}
          </button>
          <button
            type="button"
            className={css.segKey}
            aria-pressed={!thisLane}
            data-inbox-scope-key="all"
            onClick={() => setAnswersLane(null)}
          >
            {STAGE_PROTO_WORDS.allLanes}
          </button>
        </div>
        {/* FOLD IT AWAY BY HAND (lib/inboxFold): the panel folds to its rail on the right, held until the stage next
            changes. A press from the keys leaves them on the rail, one press from opening it again. */}
        <button
          type="button"
          className={css.foldKey}
          data-inbox-fold-key=""
          aria-label={FOLD_WORDS.fold}
          data-tip={tip(FOLD_WORDS.fold)}
          onClick={(event) => { pressInboxFold(true, event.detail === 0 ? 'rail' : null); }}
        >
          <SetGlyph name="compose-chevron" size={16} />
        </button>
      </div>
    );
  }
  return (
    <div className={css.scope} data-inbox-scope={scopeWord}>
      <span className={css.whose} data-inbox-scope-whose="">
        {scope !== null && here !== null && (
          <span className={css.face} aria-hidden="true"><Plate kind="lane" id={scope?.lane ?? here.address.lane} size={18} /></span>
        )}
        <span className={css.name}>{thisLane ? shown : STAGE_PROTO_WORDS.everyLane}</span>
      </span>
      <div className={`${tabs.tabs} ${css.keys}`} role="group" aria-label={STAGE_PROTO_WORDS.scope}>
        <button
          type="button"
          className={`${tabs.tab} ${css.key} ${thisLane ? tabs.on : ''}`}
          aria-pressed={thisLane}
          data-inbox-scope-key={foldedProject !== null ? 'project' : 'lane'}
          onClick={pressFirst}
        >
          {firstWord}
        </button>
        <button
          type="button"
          className={`${tabs.tab} ${css.key} ${thisLane ? '' : tabs.on}`}
          aria-pressed={!thisLane}
          data-inbox-scope-key="all"
          onClick={() => setAnswersLane(null)}
        >
          {STAGE_PROTO_WORDS.allLanes}
        </button>
      </div>
    </div>
  );
}
