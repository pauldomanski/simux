

import { memo, useEffect, useMemo, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import type { Agent } from '../../types/estate';
import type { LaneAddress } from '../../lib/laneMap';
import { useStore } from '../../store/useStore';
import { laneInboxOpen } from '../AnswersBadge';
import { inCommas, PLATE_LINE_FALLBACK, useAssistantLine } from '../../lib/assistantLineFeed';
import { feedRows, laneRows, rowId } from '../../lib/answers';
import { ASSISTANT_DEFAULT_NAME } from '../../lib/onboarding/types';
import { useOnboardingStore } from '../../store/onboardingStore';
import { ASSISTANT_WORDS, assistantMode } from './assistantCornerState';
import AssistantSilk from './AssistantSilk';
import { useAssistantWake } from './assistantWake';
import { useWindowAway } from './assistantWindow';
import { OneDot } from './RailMarks';
import { ONE_DOT_SAID, oneDot } from './oneDot';
import { agentAccount } from '../../lib/attention';
import { accountTroubleSaid } from '../../lib/accountTrouble';
import { railState } from './railState';
import { useLaneProto } from '../../lib/laneProto';
import ProtoIcon from './ProtoIcon';
import css from './AssistantCorner.module.css';

/** The words her label says after her name for each ladder state, for the reader of the page. */
const STATE_WORD = {
  fault: 'has a fault',
  needs: 'needs you',
  inbox: 'inbox open',
  working: 'working',
  waiting: 'waiting',
} as const;

interface Props {
  /** Her seat. */
  seat: Agent;
  /** Her lane's address, for her inbox. */
  address: LaneAddress;
  /** Her locked name (the estate's table of lane names). */
  name: string;
  /** Her seat is the open one. */
  open: boolean;
  /** The readings the rail holds for her seat: a need, work, a wait. Her inbox she reads herself. */
  needs: boolean;
  working: boolean;
  waiting: boolean;
  /** Her notes for him (rail/railNotes.ts): any of them turns her one dot gold; `noteQuestion` while one is a question. */
  noteCount?: number;
  noteQuestion?: boolean;
  /** The bar card's height and gap under it: her row keeps the bar's gap under it, so its foot stands level with the bar's. */
  space?: { height: number; foot: number } | null;
  /** Select her seat: the act her row's press called. */
  onPress: () => void;
  /** Open her row's menu at the pointer. */
  onMenu: (e: MouseEvent) => void;
}

/** Her row keeps the same readings and actions as her quiet line, with her face drawn larger beside her name. */
function AssistantCornerBody({
  seat, address, name, open, needs, working, waiting, noteCount, noteQuestion, space, onPress, onMenu,
}: Props): JSX.Element {
  const inboxOpen = useStore((s) => laneInboxOpen(s, address, seat.id));
  const state = railState({ fault: false, needs, inboxOpen, working, waiting });
  /* HER ONE MARK, as a row's (rail/oneDot.ts): her fault, then what is for him (her notes, and a need with none counted),
     then her work, else nothing; no number. */
  const noteN = Math.max(noteCount ?? 0, needs ? 1 : 0);
  const noteAsks = needs || noteQuestion === true;
  /* Her account's trouble is red on her plate as on any row (lib/accountTrouble, ask 7e7c2e). */
  const account = agentAccount(seat.id);
  /* HER COUNT AND HER CALL, AS A HEAD'S (the SIMUX lead's second pass, 12 Nov 2026): the plain number of her share of the
   * one waiting list after her name, and the gold only while one of her rows waits on him; a note only to read is said
   * by the number, so it draws no gold of its own. Her glow still says she has something for him. */
  const tone = oneDot({ fault: false, account: account !== null, question: noteN > 0 && noteAsks, read: false, working });
  const forHim = tone === 'question' || noteN > 0;
  const mode = assistantMode({ fault: false, forHim, working: state === 'working', open });
  const daily = useAssistantLine();
  const { offScreen, away } = useWindowAway();
  /* HER PROTOTYPE, ONE PRESS AWAY, as any lane's row draws it (components/rail/ProtoIcon, lib/laneProto). */
  const proto = useLaneProto(address);
  /* HER NAME: Assistant whenever setup has kept her (the setup record's `assistant`), whatever name it holds; her locked name
     when there is none. */
  const kept = useOnboardingStore((s) => (s.record?.assistant ?? s.createdAssistant ?? null) !== null);
  const shown = kept ? ASSISTANT_DEFAULT_NAME : name;
  

  const words = mode === 'something' ? ASSISTANT_WORDS.something
    : mode === 'talking' ? ASSISTANT_WORDS.talking
      : mode === 'fault' ? ASSISTANT_WORDS.fault
        : daily;
  /* HER CALL (rail/assistantWake): a new line of her own while her row shows it, or a new note from her lane in his inbox,
     read from the one listing the inbox reads. Her fallback words are not a line of hers. */
  const answers = useStore((s) => s.answers);
  const herNotes = useMemo(
    () => (answers.kind === 'read' ? laneRows(feedRows(answers), { host: address.host, lane: address.lane }).map(rowId) : null),
    [answers, address.host, address.lane],
  );
  const herLine = mode === 'rest' && daily !== inCommas(PLATE_LINE_FALLBACK) ? daily : null;
  const waking = useAssistantWake({ line: herLine, notes: herNotes }, away);
  /* Her message box keeps its one point colour line while her chat is open. */
  useEffect(() => {
    if (!open) return undefined;
    document.documentElement.setAttribute('data-assistant-talking', '');
    return () => document.documentElement.removeAttribute('data-assistant-talking');
  }, [open]);
  /* The message box pauses its fade with her mark only while the view is off screen; a click into another app does not. */
  useEffect(() => {
    document.documentElement.toggleAttribute('data-assistant-held', offScreen);
    return () => document.documentElement.removeAttribute('data-assistant-held');
  }, [offScreen]);
  /* She says what her mark means; with no mark she keeps the ladder's own word (an open inbox, a wait) or her name. */
  const said = tone === 'account' && account !== null
    ? accountTroubleSaid(account, noteN > 0 ? (noteAsks ? 'question' : 'read') : null)
    : tone !== null ? ONE_DOT_SAID[tone] : noteN > 0 ? ONE_DOT_SAID.read : state === 'quiet' ? null : STATE_WORD[state];
  /* Enter and Space open her chat, as they did on the raised plate. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPress();
    }
  };
  const style = space ? ({ '--assistant-foot': `${space.foot}px` } as CSSProperties) : undefined;
  return (
    <div
      className={[css.line, open ? css.open : ''].filter(Boolean).join(' ')}
      role="button"
      tabIndex={0}
      aria-pressed={open}
      aria-label={said === null ? shown : `${shown}, ${said}`}
      data-assistant-corner=""
      data-assistant-top=""
      data-assistant-mode={mode}
      data-assistant-still={offScreen ? '' : undefined}
      {...(tone !== null ? { 'data-one-dot-tone': tone } : {})}
      data-assistant-seat={seat.id}
      style={style}
      onClick={onPress}
      onKeyDown={onKeyDown}
      onContextMenu={onMenu}
    >
      {
}
      <span className={css.rim} data-assistant-rim="" aria-hidden="true">
        <i className={css.warmth} />
        <span className={css.halo}><i className={css.edge} /></span>
        <i className={css.edge} />
      </span>
      <span className={css.face}>
        <AssistantSilk mode={mode} held={offScreen} away={away} wake={waking} />
      </span>
      <span className={css.text}>
        <span className={css.name} data-assistant-name="">{shown}
          <span className={css.state} data-rail-state={state} aria-hidden="true">
            {tone === null || tone === 'working' ? null : <OneDot tone={tone} slot />}
          </span>
        </span>
        <span
          className={css.words}
          data-assistant-line=""
          data-assistant-quoted={words.startsWith('\u201c') ? '' : undefined}
        >{words}</span>
      </span>
      {/* THE PROTOTYPE'S ICON at her row's end, keyed by the note so a newer one comes up too. */}
      {proto !== null && <ProtoIcon key={proto.file} proto={proto} place="assistant" />}
    </div>
  );
}

export default memo(AssistantCornerBody);
