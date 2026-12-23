


import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { presenceOf, showAgent, useStore } from '../../store/useStore';
import { agentAccount, agentAsking, laneAttention } from '../../lib/attention';
import { accountTroubleSaid } from '../../lib/accountTrouble';
import {
  GLANCE_NO_LANES,
  glanceGroups,
  glanceInboxSentence,
  type GlanceRow,
} from '../../lib/glance';
import { useModalFocus } from '../../lib/modalFocus';
import { useTip } from '../../lib/tips';
import { useLaneNames } from '../../lib/laneNames';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import Plate from '../avatar/Plate';
import StatusDot from '../rail/StatusDot';
import { OneDot } from '../rail/RailMarks';
import { ONE_DOT_SAID } from '../rail/oneDot';
import PresenceDot, { PRESENCE_SAID } from '../rail/PresenceDot';
import { SLOT_WORD } from '../rail/AgentRow';
import ov from '../dialogs/overlay.module.css';
import palette from '../palette/CommandPalette.module.css';
import css from './GlanceOverlay.module.css';

export function GlanceOverlay(): JSX.Element | null {
  const open = useStore((s) => s.glance);
  return open ? <GlanceDialog /> : null;
}

/** The row's state in the rail slot's own words: account trouble outranks everything (the account blocks the work, as
 *  on the rail's one dot), then the ask; a seat whose lane is not proven present says its presence, and a present
 *  seat says its activity. */
export function glanceStateWord(row: Pick<GlanceRow, 'asking' | 'presence' | 'status'> & { account?: GlanceRow['account'] }): string {
  if (row.account) return ONE_DOT_SAID.account;
  if (row.asking) return 'waiting on you';
  if (row.presence !== 'PRESENT') return PRESENCE_SAID[row.presence].toLowerCase();
  return SLOT_WORD[row.status];
}

function GlanceDialog(): JSX.Element {
  const projects = useStore((s) => s.projects);
  const answers = useStore((s) => s.answers);
  const subagentsFeed = useStore((s) => s.subagentsFeed);
  const hostPresence = useStore((s) => s.hostPresence);
  const absentFacts = useStore((s) => s.absentFacts);
  const sessions = useStore((s) => s.sessions);
  const attentionVersion = useStore((s) => s.attentionVersion);
  const selected = useStore((s) => s.agent);
  const namer = useLaneNames();

  const groups = useMemo(() => {
    void attentionVersion;
    const facts = { hostPresence, absentFacts, sessions };
    return glanceGroups({
      projects,
      answers,
      subagentsFeed,
      presence: (project, agent) => presenceOf(facts, project, agent),
      asking: agentAsking,
      account: agentAccount,
      marker: laneAttention,
      now: Date.now(),
    }, namer);
  }, [projects, answers, subagentsFeed, hostPresence, absentFacts, sessions, attentionVersion, namer]);

  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  

  const [holding, setHolding] = useState(selected);
  const found = rows.findIndex((r) => r.agentId === holding);
  const index = rows.length === 0 ? -1 : Math.max(0, found);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const tip = useTip();

  const panel = useModalFocus(true);
  const close = () => useStore.getState().setGlance(false);
  const backdrop = useBackdropDismiss(close);

  /* THE RING IS THE FOCUS. Every move hands the keyboard to the row it lands
   * on, so Enter, Tab and a screen reader all agree about which row is held. */
  const heldId = index >= 0 ? rows[index].agentId : null;
  useEffect(() => {
    if (heldId === null) return;
    const el = buttons.current.get(heldId);
    if (!el) return;
    el.focus();
    el.scrollIntoView?.({ block: 'nearest' });
  }, [heldId]);

  const openLane = (agentId: string) => {
    close();
    showAgent(agentId);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    if (rows.length === 0) return;
    const move = (to: number) => {
      event.preventDefault();
      setHolding(rows[Math.max(0, Math.min(rows.length - 1, to))].agentId);
    };
    switch (event.key) {
      case 'j': case 'ArrowDown': move(index + 1); break;
      case 'k': case 'ArrowUp': move(index - 1); break;
      case 'Home': move(0); break;
      case 'End': move(rows.length - 1); break;
      case 'Enter':
        event.preventDefault();
        if (index >= 0) openLane(rows[index].agentId);
        break;
      default: break;
    }
  };

  const inboxSentence = glanceInboxSentence(answers);

  return <div className={ov.overlay} role="presentation" {...backdrop}>
    <section ref={panel} className={`${ov.panel} ${ov.clip} ${css.panel}`} role="dialog"
      aria-modal="true" aria-label="Every agent at a glance" onKeyDown={onKeyDown}
      data-glance="">
      <div className={css.head}>
        <h2 className={css.title}>Every agent at a glance</h2>
        <span className={css.keys}>j and k move, Enter opens</span>
        <button type="button" className={palette.esc} aria-label="Close the glance view" onClick={close}>ESC</button>
      </div>
      <div className={css.list}>
        {inboxSentence && <p className={css.sentence} role="status" data-glance-inbox="">{inboxSentence}</p>}
        {rows.length === 0 && <p className={css.sentence} role="status" data-glance-empty="">{GLANCE_NO_LANES}</p>}
        {groups.map((group) => <section key={group.projectId} className={css.group}
          aria-label={group.name} data-glance-group={group.projectId}>
          <h3 className={css.groupHead}>
            <Plate kind="project" id={group.projectId} size={24} />
            <span className={css.groupName} data-glance-group-name="">{group.name}</span>
          </h3>
          {group.rows.map((row) => {
            const held = row.agentId === heldId;
            const state = glanceStateWord(row);
            return <button key={row.agentId} type="button"
              ref={(el) => { if (el) buttons.current.set(row.agentId, el); else buttons.current.delete(row.agentId); }}
              className={`${css.row} ${held ? css.held : ''}`}
              tabIndex={held ? 0 : -1}
              data-glance-row={row.agentId}
              aria-current={held ? 'true' : undefined}
              onClick={() => openLane(row.agentId)}>
              <Plate kind="agent" id={row.agentId} size={26} />
              <span className={css.who}>
                <span className={css.name}>{row.name}</span>
                <span className={`${css.task} ${row.taskRunning ? '' : css.quiet}`} data-glance-task=""
                  data-tip={tip(row.task)}>{row.task}</span>
              </span>
              <span className={css.update}>
                <span className={css.updateLine} data-glance-update={row.updateSource}
                  data-tip={tip(row.update)}>{row.update ?? ''}</span>
                {row.updateAge && <span className={css.age} data-glance-age="">{row.updateAge}</span>}
              </span>
              <span className={css.state} data-glance-state={state}>
                {/* The rail slot's own rule: activity inside PRESENT, the
                    presence mark otherwise. The word beside it speaks. */}
                <span className={css.dot} aria-hidden={row.account ? undefined : 'true'}
                  {...(row.account ? {
                    role: 'img', 'aria-label': accountTroubleSaid(row.account, row.asking ? 'question' : null),
                    'data-account-trouble': row.account,
                  } : {})}>
                  {/* ACCOUNT TROUBLE IS THE RAIL'S RED DOT (ask 7e7c2e): the same 5 px dot and ping, from the same reading. */}
                  {row.account ? <OneDot tone="account" slot motion="row" />
                    : row.presence === 'PRESENT'
                    ? <StatusDot status={row.status} bare asking={row.asking} />
                    : <PresenceDot presence={row.presence} asking={row.asking} />}
                </span>
                <span className={css.stateWord}>{state}</span>
              </span>
            </button>;
          })}
        </section>)}
      </div>
    </section>
  </div>;
}
