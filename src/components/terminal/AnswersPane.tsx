


import {
  Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { followNoteLane, showAgent, useStore } from '../../store/useStore';
import { threadKey, threadNoteOf, useThreadGold } from '../../lib/noteThread';
import { tickSendsDraft } from '../../lib/pageChatFold';
import { pinJustPressed, pinKey, useNotePinned, usePinnedNotes } from '../../lib/notePin';
import { useRosterProjects } from '../../lib/rosterKey';
import {
  answerBody, answerCategory, answerDelivers, answerGroups, answerOptions, currentGroup,
  answerPill, answerQuestion, answerType,
  answerPath, answersFooter, faultMarkRead, feedRows,
  filedToday, filingStampTime, foldOvernightGroups, rowArrivedAt,
  rowAnswerHeadline, rowAnswerSubheadline, rowQuestionLine, rowHost, rowId, rowQaQuestion,
  struckAnswers,
  groupFilings, groupCleared, groupFinished, groupRead, isRead, laneAddressesIn, laneRows, lanesIn,
  notifies, notifyCount,
  deliverySubline, isRecommendation, leadingDelivery, pathPointedAt, remainingDelivers,
  rowCategory, rowHeadText, rowMatchesSearch, rowType, searchTerms, typeAsksHim,
  answerImportant, answerOffer, rowByHelper, rowImportant, rowOffer,
  answerDeadline, answerDefault, answerDefaultTaken, rowDeadline, rowDefault, rowDefaultTaken,
  type AnswerCategory,
  type AnswerFileFault, type AnswerGroup, type AnswerRowRead,
  type AnswerType, type Delivery,
} from '../../lib/answers';
import { noteRowId, overnightFoldId, type NoteRouteSurface } from '../../lib/noteRouteId';
import { createKeyArm, keyArmShown, paintKeyArm, unpaintKeyArm, type KeyArm } from '../../lib/inboxKeyArm';
import { unmarkCut } from '../../lib/cutMark';
import { lanePane } from '../../lib/reply';
import { answerAsk, type AskForm } from '../../lib/ask';
import AskCard, {
  DECISION_KEY_EVENT, DECISION_KEYS, DecisionOptions, ReplyBox, ReplyScope, type ReplyTarget,
} from '../inbox/AskCard';
import EvalOpenCard, { EvalRowButton } from '../eval/EvalOpenCard';
import { isEvalForm } from '../../lib/evalReview';
import {
  archivedLanes, laneAddressKey, normalizeLaneAddress, seatForAddress,
} from '../../lib/laneMap';
import { sweptOf } from '../../lib/laneAdoptRecord';
import { replyAttemptSnapshot } from '../../lib/replyRetry';
import { offerAnswerOf } from '../../lib/yesNote';
import { YesNoteCardBox, YesNoteCardOffer } from '../inbox/YesNoteOffer';
import { timelineOf, type TimelineEntry } from '../../lib/answerTimeline';
import { writeClipboard } from '../../lib/clipboard';
import { loadDoc } from '../../lib/doc';
import { readBounded } from '../../lib/boundedRead';
import { type Block, type Inline, type ListItem } from '../../lib/markdown';
import { detailsRowsOf, parseWithDetails } from '../../lib/detailsBlock';
import DetailsBlock from '../details/DetailsBlock';
import { docKind, isWebUrl } from '../../lib/openTarget';
import { hostLabel } from '../../lib/lanes';
import { hostKey } from '../../lib/presence';
import {
  deliveryPath, deliveryTarget, handedDeliveryPath, inboxHostLabel, macDeliveryPath,
} from '../../lib/artifactDelivery';
import {
  DOOR_ORDER, DOOR_WORDS, deliveredName,
  downloadDeliveryTarget,
  type DoorName,
} from '../../lib/deliveryDownload';
import {
  openAnswerLink, pressDelivery, pressDeliveryDoor, type DeliveryPressStep, type DoorSaid,
} from '../../lib/deliveryPress';
import { hasNativeShell, openExternal, probeReveal } from '../../lib/reveal';
import { failureText, reportFailure } from '../../lib/alert';
import { FINDER_WORDS, finderCouldNotShow, showPathInFinder } from '../../lib/actWords';
import { sayFileSaved } from '../../lib/savedLine';
import FaultMark from '../FaultMark';
import Plate from '../avatar/Plate';
import SetGlyph from '../avatar/SetGlyph';
import FaultList from '../inbox/FaultList';
import MediaTile from '../media/MediaTile';
import type { MediaItem } from '../../lib/media';
import type { ReadableLocation } from '../../types/estate';
import { primaryAction, primaryDeliveryIndex } from '../../lib/primaryAction';
import { useInboxAutoClose } from '../../lib/inboxAutoOpen';
import { InboxSeenWhileInView } from '../AnswersBadge';
import { snoozeOf } from '../../lib/inboxSnooze';
import { laneInboxDone, listedByDefault } from '../../lib/laneInboxList';
import { PANEL_WORDS, panelRowTime, rowTitleAsks, rowWaitsOnHim, useInboxColumnLook, useInboxPanelLook } from '../../lib/inboxPanelLook';
import { noteStands, useStageNote } from '../../lib/stageNote';
import { useChatNote } from '../../lib/chatNote';
import { answerInboxNote, useInboxNoteAsk } from '../../lib/inboxNote';
import { useColumnBeside, useInboxColumn } from '../../lib/inboxFold';
import { keepUnreadOnly, useUnreadOnly } from '../../lib/inboxColumn';
import { chatHoldsRow, replayInChat } from '../../lib/chatNoteKeys';
import NoteRowGlyph from '../inbox/NoteRowGlyph';
import { RowDeadlineTag } from '../inbox/RowDeadlineTag';
import WholeLine from '../inbox/WholeLine';
import { passGrip, passNoteOf } from '../inbox/notePassGrip';
import EarlierFilings from '../inbox/EarlierFilings';
import KindDropdown, { kindDropdownId } from '../kinds/KindDropdown';
import { NoteStepsOverForm } from '../kinds/action';
import { CardMoreHost, Fold } from '../kinds/CardMore';
import { evalPlacement, notePlacement, placementBeforeStage } from '../kinds/placement';
import { kindSlugOf, type KindSlug } from '../kinds/slug';
import { askPageDoorAhead } from '../kinds/page/askAhead';
import { pressPageOf, rereadStandingPageOf } from '../kinds/page/pageDoc';
import look from './InboxPanelLook.module.css';
import ChatAskRow from '../inbox/ChatAskRow';
import { isChatAsk, type ChatAskItem } from '../../lib/inboxChatAsks';
import { useWaitingList } from '../../lib/inboxSharesLive';
import { waitingOwner } from '../../lib/inboxShares';
import { bundleHeading, bundleUpdates, liftPinned } from '../../lib/inboxBundle';
import { useAlertMarks } from '../../lib/useAlertMarks';
import { SnoozedList, SnoozeMenu } from '../inbox/SnoozeMenu';
import {
  DEPARTING_CLASS, departingProps, EXIT_BELT_MS, useDepartures,
} from '../../lib/departures';
import css from './AnswersPane.module.css';
import DocPane from './DocPaneView';
import type { Pane } from '../../types/estate';

/** The pill for lanes the rail names in no project. The colon keeps it clear of a project id,
 *  which is a workspace name; if one ever collided, those lanes would share a pill and nothing
 *  would be lost from the list. */
const OTHER_PROJECT = 'other:no-project';
import { useTip } from '../../lib/tips';
import { isPublicEdition } from '../../lib/edition';
import InboxTabs, { InboxCount } from './InboxTabs';
import InboxScope from './InboxScope';
import { useRequestsView } from '../../lib/useLaneRequests';
import { askSearchRows, type AskSearchRow } from '../../lib/askSearch';
import { isTakenIn, sentReplyFacts } from '../../lib/takenIn';
import { sastClock } from '../../lib/requestsQueue';
import { ASK_SENTENCES, ATTACHMENT_LABELS, attachmentCount } from '../../lib/askWords';
import { askGeneration } from '../../lib/askMemory';
import { isComposingKey, pickDigit } from '../../lib/keyMap';
import { useLaneWords } from '../../lib/laneWords';
import { withThe } from '../../lib/theWord';

interface Props {
  paneIndex: number;
  multi: boolean;
  focused: boolean;
  span: boolean;
}

/** One note's body, through its whole life on this surface. `reading` is a real
 *  state and not a spinner's excuse: the file is on the estate host, one ssh
 *  away, and a row that said nothing while it waited would read as a row that
 *  had nothing to say. */
type BodyState =
  | { kind: 'reading' }
  | {
    kind: 'blocks';
    blocks: Block[];
    delivers?: Delivery[];
    category?: AnswerCategory;
    options?: string[];
    ask?: AskForm | null;
    type?: AnswerType | null;
    question?: string | null;
    /** The note's `offer:` question, read with the body (lib/answers answerOffer). */
    offer?: string | null;
    /** The note's `important: true`, read with the body. */
    important?: boolean;
    /** The decision's `default:` as an index from 0, read with the body (fix 10). */
    defaultIndex?: number | null;
    /** The decision's `deadline:` as epoch ms, read with the body (fix 10). */
    deadline?: number | null;
    /** When the note records the agent took its default (`defaulted:`), as epoch ms, read with the body. */
    taken?: number | null;
  }
  | { kind: 'failed'; detail: string };

type DeliveryBodyState =
  | { kind: 'reading' }
  | { kind: 'text'; text: string }
  | { kind: 'failed'; detail: string };



type DeliveryPictureState =
  | { kind: 'reading'; from: string }
  | { kind: 'image'; from: string; src: string }
  | { kind: 'failed'; from: string; detail: string };



interface DoorRow {
  working: Partial<Record<DoorName, true>>;
  saved: string | null;
  said: DoorSaid | null;
}

const NO_DOOR_ROW: DoorRow = { working: {}, saved: null, said: null };



type SideDoor = Extract<DoorName, 'download' | 'finder'>;

/** A row's unfolded note, inside its type's dropdown when the type opens inline (components/kinds/KindDropdown), else
 *  exactly as it is. */
function inlineDropdown(open: boolean, rowKey: string, slug: KindSlug, row: AnswerRowRead, onClose: () => void,
  note: JSX.Element): JSX.Element {
  if (!open) return note;
  return <KindDropdown rowKey={rowKey} slug={slug} row={row} onClose={onClose}>{note}</KindDropdown>;
}

const SIDE_DOORS: readonly SideDoor[] = ['download', 'finder'];

/** What each one does, in the words the app's other doors use. A file that is
 *  not on this Mac is saved to Downloads first, which the Finder tip says. */
function sideDoorTip(door: SideDoor, onThisMac: boolean): string {
  if (door === 'download') return 'Download to this Mac, into Downloads';
  return onThisMac ? FINDER_WORDS.door : FINDER_WORDS.saveThenShow;
}



function isUrlRow(item: Delivery): boolean {
  return item.kind === 'url' || item.href !== null;
}

/** Where one delivery's read went, as a string, so a picture's state can say
 *  which file it describes (see `DeliveryPictureState`). */
function locationKey(target: ReadableLocation): string {
  return target.kind === 'remote' ? `remote|${target.host}|${target.path}` : `local|${target.path}`;
}



function DeliveryPicture({ id, from, state, alt, onNeed }: {
  id: string;
  from: string;
  state: DeliveryPictureState | undefined;
  alt: string;
  onNeed: () => void;
}): JSX.Element {
  /* The newest closure, called once per location. The row is redrawn on every
     store tick with fresh closures, so an effect keyed on the closure would ask
     again on every tick. */
  const need = useRef(onNeed);
  need.current = onNeed;
  useEffect(() => { need.current(); }, [id, from]);
  const current = state && state.from === from ? state : undefined;
  const item: MediaItem = current?.kind === 'image'
    ? { id, alt, kind: 'image', src: current.src }
    : current?.kind === 'failed'
      ? { id, alt, kind: 'image', error: current.detail }
      : { id, alt, kind: 'image' };
  return (
    <div
      className={css.deliveryPicture}
      data-answer-delivery-picture={id}
      data-answer-delivery-picture-state={current?.kind ?? 'reading'}
    >
      <div className={css.deliveryPictureFrame}>
        <MediaTile item={item} surface="answers-delivery" />
      </div>
    </div>
  );
}

/** Answer notes use estate HOME as their explicit link base. This belongs to
 *  the answer-file convention, not to lane terminals, whose base comes from
 *  their own project host directory. */
const ANSWER_LINK_ROOT = '~';

/** The inline block is a quick copy surface, not a second document pane. A
 *  larger text file still has its path door and opens through the full reader. */
const INLINE_DELIVERY_BYTES = 128 * 1024;

function groupHasPendingReply(group: AnswerGroup): boolean {
  return groupFilings(group).some((row) => {
    const attempt = replyAttemptSnapshot({
      host: rowHost(row), lane: row.lane, note: row.file,
    });
    return attempt.state === 'submitting'
      || attempt.state === 'queued'
      || attempt.state === 'delivering';
  });
}



function LinkCopyButton({ href }: { href: string }): JSX.Element {
  const tip = useTip();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className={`mono ${css.deliveryCopy}`}
      data-answer-link-copy=""
      aria-label={copied ? 'Link copied' : 'Copy this link'}
      data-tip={tip('Copy this link')}
      onClick={(event) => {
        /* The chip beside this one opens the link; a press meant for the copy
           must never also open his browser. */
        event.stopPropagation();
        writeClipboard(href).then(
          () => setCopied(true),
          () => reportFailure('Could not copy this link.'),
        );
      }}
    >
      {copied ? 'COPIED' : 'COPY'}
    </button>
  );
}

function DeliveryCopyBlock({ text }: { text: string }): JSX.Element {
  const tip = useTip();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className={css.deliveryReader} data-answer-delivery-copy-block="">
      <div className={css.deliveryReaderTools}>
        <span className={`mono ${css.deliveryReaderKind}`}>TEXT</span>
        <button
          type="button"
          className={`mono ${css.deliveryCopy}`}
          data-answer-delivery-copy=""
          data-tip={tip('Copy this delivery')}
          onClick={(event) => {
            event.stopPropagation();
            writeClipboard(text).then(
              () => setCopied(true),
              () => reportFailure('Could not copy this delivery.'),
            );
          }}
        >
          {copied ? 'COPIED' : 'COPY'}
        </button>
      </div>
      <pre className={css.deliveryText}><code>{text}</code></pre>
    </div>
  );
}



const FLASH_BELT_MS = EXIT_BELT_MS;

/** The row's relative stamp: minutes under an hour, hours under a day, days
 * past that. A value outside the filing convention draws nothing. */
function relStamp(asked: string, now: number): string | null {
  const at = filingStampTime(asked);
  if (at === null) return null;
  const mins = Math.max(0, Math.round((now - at) / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}






function AskResult({ row }: { row: AskSearchRow }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <div className={`${css.row} ${css.card}${open ? ` ${css.rowOpen}` : ''}`} data-answer-ask-row={row.key}>
      <div className={css.summary}>
        <button
          type="button"
          className={css.disclose}
          aria-expanded={open}
          aria-label={`${open ? 'Collapse' : 'Expand'} your ask: ${row.headline}. ${row.state}.`}
          onClick={() => setOpen((was) => !was)}
        >
          <span className={css.arrow} aria-hidden="true">›</span>
          <span className={`mono ${css.category}`} data-category="ask" data-answer-ask-chip="">ASK</span>
          <span className={css.headlineStack}>
            <span className={css.question} data-answer-ask-title="">{row.headline}</span>
            <span className={`${css.para} ${css.answer}`} data-answer-ask-state="">{row.state}</span>
          </span>
          <span className={css.meta}>
            <span className={css.stamp} data-answer-ask-age="">{row.age}</span>
          </span>
        </button>
      </div>
      {open && (
        <div className={css.note} data-answer-ask-detail="">
          <p className={`${css.para} ${css.askWords}`} data-answer-ask-words="">{row.words}</p>
          {row.latest !== null && <p className={css.para} data-answer-ask-latest="">{row.latest}</p>}
        </div>
      )}
    </div>
  );
}



function YourReply({ row }: { row: AnswerRowRead }): JSX.Element | null {
  const estate = !isPublicEdition();
  const view = useRequestsView(estate);
  const facts = useMemo(() => sentReplyFacts(row.reply), [row.reply]);
  const taken = useMemo(() => estate && facts !== null && isTakenIn(view.asks, {
    lane: row.lane, at: facts.at, channel: 'inbox', note: facts.note ?? row.file,
  }), [estate, facts, view.asks, row.lane, row.file]);
  if (facts === null) return null;
  return (
    <div className={css.yourReply} data-answer-your-reply="">
      <p className={css.yourReplyEyebrow} data-answer-your-reply-eyebrow="">
        {facts.at === null ? 'YOU' : `YOU · ${sastClock(facts.at)}`}
      </p>
      <p className={css.yourReplyWords} data-answer-your-reply-words="">{facts.words}</p>
      {taken && (
        <p className={css.takenIn} data-answer-taken-in="">
          <span className={css.takenInTick} aria-hidden="true">✓</span>
          <span data-answer-taken-in-words="">Taken in</span>
        </p>
      )}
    </div>
  );
}

/* WHERE A LINK IN AN ANSWER GOES is lib/deliveryPress's `openAnswerLink` since simple mode (5 Oct 2026), moved
 * unchanged so the island's press and this pane's links take one reader. */



function TextWithDoors(
  { said, onLink }: { said: string; onLink: (href: string) => void },
): JSX.Element {
  const parts: JSX.Element[] = [];
  let rest = said;
  let key = 0;
  for (;;) {
    const path = pathPointedAt(rest);
    if (!path) break;
    const at = rest.indexOf(path);
    if (at > 0) parts.push(<span key={key++}>{rest.slice(0, at)}</span>);
    parts.push(
      <button
        key={key++}
        type="button"
        className={`mono ${css.door}`}
        data-answer-door={path}
        onClick={() => onLink(path)}
      >
        {path}
      </button>,
    );
    rest = rest.slice(at + path.length);
  }
  if (rest !== '') parts.push(<span key={key++}>{rest}</span>);
  return <>{parts}</>;
}

/** The estate's own inline markdown, drawn. Every node `lib/markdown` can
 *  produce has a case here, because a node with no case is a sentence that
 *  silently loses a word. An IMAGE is drawn as its own link text rather than
 *  fetched: this pane reads notes, and a picture inside one is a file to open. */
function InlineRun(
  { body, onLink, doors }: {
    body: readonly Inline[];
    onLink: (href: string) => void;
    

    doors?: boolean;
  },
): JSX.Element {
  return (
    <>
      {body.map((node, i) => {
        if (node.t === 'text') {
          if (!doors) return <span key={i}>{node.v}</span>;
          return <TextWithDoors key={i} said={node.v} onLink={onLink} />;
        }
        if (node.t === 'code') return <code key={i} className={css.code}>{node.v}</code>;
        if (node.t === 'strong') return <strong key={i}><InlineRun body={node.v} onLink={onLink} doors={doors} /></strong>;
        if (node.t === 'em') return <em key={i}><InlineRun body={node.v} onLink={onLink} doors={doors} /></em>;
        if (node.t === 'strike') return <s key={i}><InlineRun body={node.v} onLink={onLink} doors={doors} /></s>;
        if (node.t === 'image') {
          const imageLabel = linkText(node.alt, node.src);
          return (
            <button key={i} type="button" className={css.link} data-answer-link={node.src} onClick={() => onLink(node.src)}>
              {imageLabel}
            </button>
          );
        }
        const label = plain(node.v).trim();
        const bare = linkText(label, node.href) === 'LINK';
        return (
          <button
            key={i}
            type="button"
            className={`${css.link} ${css.linkChip}`}
            data-answer-link={node.href}
            data-answer-link-chip=""
            aria-label={bare ? 'Open link' : undefined}
            onClick={() => onLink(node.href)}
          >
            {bare ? 'LINK' : <InlineRun body={node.v} onLink={onLink} />}
          </button>
        );
      })}
    </>
  );
}

/** A human link name, or the one closed fallback when none was supplied. */
function linkText(label: string | null | undefined, href: string): string {
  const named = label?.trim();
  return named && named !== href && !isWebUrl(named) ? named : 'LINK';
}



function pairsOf(items: readonly ListItem[]): { key: Inline[]; rest: Inline[] }[] | null {
  if (items.length === 0) return null;
  const out: { key: Inline[]; rest: Inline[] }[] = [];
  for (const item of items) {
    const [lead, ...rest] = item.body;
    if (!lead || lead.t !== 'strong' || item.children.length > 0) return null;
    /* The separator the grid replaces: the descriptor's leading whitespace
     * and one leading colon or dash, and the colon many notes carry INSIDE
     * the bold ("**Band:** ..." is the six-colon list the page's grid stands
     * where). The words themselves are never touched. */
    const trimmed = [...rest];
    if (trimmed[0]?.t === 'text') {
      const v = trimmed[0].v.replace(/^\s*[:-]?\s*/, '');
      if (v === '') trimmed.shift();
      else trimmed[0] = { t: 'text', v };
    }
    const key = [...lead.v];
    const last = key[key.length - 1];
    if (last?.t === 'text' && last.v.endsWith(':')) {
      const v = last.v.slice(0, -1);
      if (v === '') key.pop();
      else key[key.length - 1] = { t: 'text', v };
    }
    out.push({ key, rest: trimmed });
  }
  return out;
}

function Items(
  { items, ordered, onLink }: {
    items: readonly ListItem[];
    ordered: boolean;
    onLink: (href: string) => void;
  },
): JSX.Element {
  /* THE STEPS: an ordered list is a walk-through, and the page numbers it in
   * the accent instead of dotting it. */
  if (ordered) {
    return (
      <ol className={css.steps} data-answer-steps="">
        {items.map((item, i) => (
          <li key={i} className={css.step}>
            <span className={`mono ${css.stepNum}`} aria-hidden="true">{i + 1}</span>
            <span className={css.said}>
              <InlineRun body={item.body} onLink={onLink} />
              {item.children.length > 0 && <AnswerBlocks blocks={item.children} onLink={onLink} />}
            </span>
          </li>
        ))}
      </ol>
    );
  }
  /* THE PAIRS: see `pairsOf`. Drawn as the page's grid so the eye reads the
   * bold anchor as a label and the descriptor as its value. */
  const pairs = pairsOf(items);
  if (pairs) {
    return (
      <div className={css.pairs} data-answer-pairs="">
        {pairs.map((pair, i) => (
          <Fragment key={i}>
            <span className={css.pairKey}><InlineRun body={pair.key} onLink={onLink} /></span>
            <span className={css.pairVal}><InlineRun body={pair.rest} onLink={onLink} /></span>
          </Fragment>
        ))}
      </div>
    );
  }
  return (
    <ul className={css.list}>
      {items.map((item, i) => (
        <li key={i} className={css.item}>
          <span className={css.said}>
            <InlineRun body={item.body} onLink={onLink} />
            {item.children.length > 0 && <AnswerBlocks blocks={item.children} onLink={onLink} />}
          </span>
        </li>
      ))}
    </ul>
  );
}



function Timeline(
  { entries, onLink }: {
    entries: readonly TimelineEntry[];
    onLink: (href: string) => void;
  },
): JSX.Element {
  return (
    <ol className={css.timeline} data-answer-timeline={String(entries.length)}>
      {entries.map((entry, i) => (
        <li
          key={i}
          className={css.beatRow}
          data-answer-beat={entry.beat ?? ''}
          data-answer-at={entry.at}
        >
          <span className={css.rail} aria-hidden="true">
            <span className={css.dot} />
          </span>
          <span className={css.beat}>{entry.beat ?? ''}</span>
          <span className={css.beatBody}>
            <InlineRun body={entry.body} onLink={onLink} />
            {entry.children.length > 0 && (
              <AnswerBlocks blocks={entry.children} onLink={onLink} />
            )}
          </span>
          <span className={css.beatAt}>{entry.at}</span>
        </li>
      ))}
    </ol>
  );
}



function AnswerBlocks(
  { blocks, onLink }: { blocks: readonly Block[]; onLink: (href: string) => void },
): JSX.Element {
  return (
    <>
      {blocks.map((block, i) => {
        if (block.t === 'para') {
          return <p key={i} className={css.para}><InlineRun body={block.body} onLink={onLink} /></p>;
        }
        if (block.t === 'heading') {
          return (
            <p key={i} className={css.subhead} data-answer-heading={String(block.level)}>
              <InlineRun body={block.body} onLink={onLink} />
            </p>
          );
        }
        if (block.t === 'list') {
          

          const entries = timelineOf(block);
          if (entries) return <Timeline key={i} entries={entries} onLink={onLink} />;
          return <Items key={i} items={block.items} ordered={block.ordered} onLink={onLink} />;
        }
        if (block.t === 'code') {
           
          const rows = detailsRowsOf(block);
          return rows !== null ? <DetailsBlock key={i} rows={rows} /> : <pre key={i} className={css.pre}>{block.text}</pre>;
        }
        if (block.t === 'quote') return <AnswerBlocks key={i} blocks={block.body} onLink={onLink} />;
        if (block.t === 'table') {
          return (
            <p key={i} className={css.para}>
              {block.rows.map((row) => row.map((cell, c) => (
                <InlineRun key={c} body={cell} onLink={onLink} />
              )))}
            </p>
          );
        }
        return <span key={i} className={css.rule} aria-hidden="true" />;
      })}
    </>
  );
}




/** A run of inlines as the words it says, for a reading that has to look at the
 *  sentence rather than at its dress. */
function plain(body: readonly Inline[]): string {
  return body.map((node) => {
    if (node.t === 'text' || node.t === 'code') return node.v;
    if (node.t === 'image') return node.alt;
    if (node.t === 'strong' || node.t === 'em' || node.t === 'strike' || node.t === 'link') {
      return plain(node.v);
    }
    return '';
  }).join('');
}



function withoutRepeatedAnswer(blocks: readonly Block[], answer: string): readonly Block[] {
  const index = blocks.findIndex((block) => block.t !== 'heading');
  const first = blocks[index];
  if (first?.t !== 'para') return blocks;
  const text = plain(first.body);
  const sentence = (text.match(/^([\s\S]*?[.!?])(?:\s|$)/)?.[1] ?? text).trim();
  

  const said = unmarkCut(answer).trim();
  /* Where the row's words end in the paragraph, each run of blanks read as one (the row folds them, the paragraph
   * keeps them), or -1 when the paragraph does not open with them. */
  const saidEnd = ((): number => {
    let i = text.length - text.trimStart().length;
    let j = 0;
    while (j < said.length && i < text.length) {
      if (/\s/.test(said[j]!)) {
        if (!/\s/.test(text[i]!)) return -1;
        while (i < text.length && /\s/.test(text[i]!)) i += 1;
        while (j < said.length && /\s/.test(said[j]!)) j += 1;
      } else if (text[i] === said[j]) {
        i += 1;
        j += 1;
      } else {
        return -1;
      }
    }
    return said !== '' && j === said.length && !/\S/.test(text.charAt(i)) ? i : -1;
  })();
  const wholeLine = saidEnd >= 0;
  if (!wholeLine && (!sentence || sentence !== said)) return blocks;
  const without = (upTo: number): readonly Block[] | null => {
    let remaining = upTo;
    let crossesImage = false;
    const isDoor = (node: Inline): node is Extract<Inline, { t: 'image' | 'link' }> =>
      node.t === 'image' || node.t === 'link';
    const hasImage = (nodes: readonly Inline[]): boolean => nodes.some((node) =>
      isDoor(node) || (node.t !== 'text' && node.t !== 'code' && hasImage(node.v)));
    const trim = (nodes: readonly Inline[]): Inline[] => nodes.flatMap((node): Inline[] => {
      if (remaining === 0) return [node];
      const length = plain([node]).length;
      if (isDoor(node) || (remaining >= length && hasImage([node]))) {
        crossesImage = true;
        remaining = 0;
        return [node];
      }
      if (remaining >= length) {
        remaining -= length;
        return [];
      }
      if (node.t === 'text' || node.t === 'code') {
        const v = node.v.slice(remaining);
        remaining = 0;
        return [{ ...node, v }];
      }
      return [{ ...node, v: trim(node.v) }];
    });
    const body = trim(first.body);
    if (crossesImage) return null;
    return [
      ...blocks.slice(0, index),
      ...(plain(body).trim() || hasImage(body) ? [{ ...first, body }] : []),
      ...blocks.slice(index + 1),
    ];
  };
  /* The whole line first; a line holding a door keeps it, and gives up only its first sentence when that is door free. */
  const lineGone = wholeLine ? without(saidEnd) : null;
  if (lineGone !== null) return lineGone;
  if (!sentence || !said.startsWith(sentence)) return blocks;
  return without(text.indexOf(sentence) + sentence.length) ?? blocks;
}

/** The first file a note points at, anywhere in it, or null. Read off the
 *  note's WHOLE body rather than off what is drawn, so a lead sentence that
 *  leaves the screen cannot take the file it named with it. */
function pointerIn(blocks: readonly Block[]): string | null {
  for (const block of blocks) {
    if (block.t === 'para') {
      const found = pathPointedAt(plain(block.body));
      if (found) return found;
    }
    if (block.t === 'list') {
      for (const item of block.items) {
        const found = pathPointedAt(plain(item.body));
        if (found) return found;
      }
    }
  }
  return null;
}

/** THE STATEMENT: one line, and the pane's own reading face around it. */
function Statement(
  { blocks, onLink }: { blocks: readonly Block[]; onLink: (href: string) => void },
): JSX.Element {
  return (
    <>
      {blocks.map((block, i) => (block.t === 'para' ? (
        <p key={i} className={css.stmt} data-answer-statement="">
          <InlineRun body={block.body} onLink={onLink} />
        </p>
      ) : (
        <AnswerBlocks key={i} blocks={[block]} onLink={onLink} />
      )))}
    </>
  );
}



function Points(
  { blocks, onLink }: { blocks: readonly Block[]; onLink: (href: string) => void },
): JSX.Element {
  return (
    <>
      {blocks.map((block, i) => {
        if (block.t === 'para') {
          return (
            <p key={i} className={css.head} data-answer-head="">
              <InlineRun body={block.body} onLink={onLink} />
            </p>
          );
        }
        if (block.t === 'list') {
          /* A TIMELINE IF THE LANE SAID SO, exactly as the generic drawing
             decides it: a bullets note whose points carry the timeline marker
             is progress, and progress is drawn as progress under every type. */
          const entries = timelineOf(block);
          if (entries) return <Timeline key={i} entries={entries} onLink={onLink} />;
          return (
            <ul key={i} className={css.list} data-answer-rows={String(block.items.length)} data-answer-dots="">
              {block.items.map((item, j) => (
                <li key={j} className={css.item} data-answer-row-item="">
                  {/* ONE BOX FOR THE POINT'S BODY, the law every other marked
                      row in this pane already keeps and this one did not. See
                      `.said` in the stylesheet: the row is a two column grid,
                      so a body drawn straight into it hands the grid one cell
                      per inline node, and a bullet of "link, then prose" put
                      the link alone in the text column and the prose down the
                      dot column one letter per line. */}
                  <span className={css.said}>
                    <InlineRun body={item.body} onLink={onLink} />
                    {item.children.length > 0 && <AnswerBlocks blocks={item.children} onLink={onLink} />}
                  </span>
                </li>
              ))}
            </ul>
          );
        }
        return <AnswerBlocks key={i} blocks={[block]} onLink={onLink} />;
      })}
    </>
  );
}

/** THE QUESTION AND ITS ANSWER: the answer is a statement or a set of points,
 *  and the note itself says which by what it carries. His question is not drawn
 *  here at all, because it is already the row's own headline one line above and
 *  the whole of this round is saying a thing once. */
function Answered(
  { blocks, onLink }: { blocks: readonly Block[]; onLink: (href: string) => void },
): JSX.Element {
  return blocks.some((b) => b.t === 'list')
    ? <Points blocks={blocks} onLink={onLink} />
    : <Statement blocks={blocks} onLink={onLink} />;
}

/** A decision body stays prose. Only its front matter options are controls. */
function Decision(
  { blocks, onLink }: { blocks: readonly Block[]; onLink: (href: string) => void },
): JSX.Element {
  const lead = blocks.find((b) => b.t === 'para');
  const facts = blocks.find((b) => b.t === 'list');
  const call = blocks.find((b) => b.t === 'para' && isRecommendation(plain(b.body)));
  const rest = blocks.filter((b) => b !== lead && b !== facts && b !== call);
  return (
    <div className={css.decision} data-answer-decision="">
      {lead && lead !== call && lead.t === 'para' && (
        <p className={css.decides} data-answer-decides="">
          <InlineRun body={lead.body} onLink={onLink} />
        </p>
      )}
      {facts && <Points blocks={[facts]} onLink={onLink} />}
      {rest.length > 0 && <AnswerBlocks blocks={rest} onLink={onLink} />}
      {call && call.t === 'para' && (
        <p className={css.recommend} data-answer-recommend="">
          <InlineRun body={call.body} onLink={onLink} />
        </p>
      )}
    </div>
  );
}

/**
 * THE READING: ONE paragraph, held to the measure a paragraph is read on.
 *
 * The catalogue keeps this type for "a cause, a mechanism, a judgement", which
 * is the one shape bullets would chop, and it makes the body "a single
 * paragraph of three to six sentences". So the drawing is one paragraph, and a
 * note carrying several is drawn as the one paragraph the type is.
 *
 * NOTHING IS DROPPED BY THAT, only the blank lines between: the sentences keep
 * the note's own order and its own words, and a path inside them is still a
 * door. A note filed before the catalogue existed is the case this meets, and
 * the honest alternative, three separately dressed paragraphs under a type
 * whose whole definition is one, is what read Z refused.
 */
function Reading(
  { blocks, onLink }: { blocks: readonly Block[]; onLink: (href: string) => void },
): JSX.Element {
  const paras = blocks.filter((b) => b.t === 'para');
  const others = blocks.filter((b) => b.t !== 'para');
  return (
    <>
      {paras.length > 0 && (
        <p className={css.reading} data-answer-reading="">
          {paras.map((block, i) => (
            <Fragment key={i}>
              {i > 0 ? ' ' : null}
              {block.t === 'para' && <InlineRun body={block.body} onLink={onLink} doors />}
            </Fragment>
          ))}
        </p>
      )}
      {others.length > 0 && <AnswerBlocks blocks={others} onLink={onLink} />}
    </>
  );
}

/** THE LIST: one item per row, wearing the marker the note itself wrote.
 *
 *  The catalogue keeps this type for "names, paths and figures" with "no
 *  sentence rule", so nothing here reflows an item into prose: a number stays a
 *  number, a dash stays a dash, and a path becomes a door where it stands.
 *
 *  THE POINTER SURVIVES A DROPPED LEAD. A list note whose lead sentence names
 *  the file the long set lives in loses that sentence when the note's delivers
 *  label is already the headline; the FILE may not be lost with it, which is
 *  the delivers rule's own reason for existing, so it is drawn as one door
 *  under the rows instead. */
function Listing(
  { blocks, onLink, pointer }: {
    blocks: readonly Block[];
    onLink: (href: string) => void;
    pointer: string | null;
  },
): JSX.Element {
  const drawn = blocks.map((block, i) => {
    if (block.t === 'para') {
      return (
        <p key={i} className={css.head} data-answer-head="">
          <InlineRun body={block.body} onLink={onLink} doors />
        </p>
      );
    }
    if (block.t === 'list') {
      return (
        <ul key={i} className={css.items} data-answer-items={String(block.items.length)}>
          {block.items.map((item, j) => (
            <li key={j} className={css.listItem} data-answer-list-item="">
              <span className={`mono ${css.marker}`} data-answer-marker="">
                {block.ordered ? `${j + 1}.` : '-'}
              </span>
              <span className={css.listSaid}>
                <InlineRun body={item.body} onLink={onLink} doors />
                {item.children.length > 0 && <AnswerBlocks blocks={item.children} onLink={onLink} />}
              </span>
            </li>
          ))}
        </ul>
      );
    }
    return <AnswerBlocks key={i} blocks={[block]} onLink={onLink} />;
  });
  const said = blocks.map((b) => (b.t === 'para' ? plain(b.body)
    : b.t === 'list' ? b.items.map((it) => plain(it.body)).join(' ') : '')).join(' ');
  const orphan = pointer !== null && !said.includes(pointer) ? pointer : null;
  return (
    <>
      {drawn}
      {orphan && (
        <button
          type="button"
          className={`mono ${css.door} ${css.doorRow}`}
          data-answer-door={orphan}
          onClick={() => onLink(orphan)}
        >
          {orphan}
        </button>
      )}
    </>
  );
}

/** The note's body, drawn for the type the note declared. */
function TypedNote(
  { type, blocks, onLink, pointer }: {
    type: AnswerType | null;
    blocks: readonly Block[];
    onLink: (href: string) => void;
    pointer: string | null;
  },
): JSX.Element {
  if (type === 'statement') return <Statement blocks={blocks} onLink={onLink} />;
  if (type === 'bullets') return <Points blocks={blocks} onLink={onLink} />;
  if (type === 'qa') return <Answered blocks={blocks} onLink={onLink} />;
  if (type === 'decision') return <Decision blocks={blocks} onLink={onLink} />;
  if (type === 'reading') return <Reading blocks={blocks} onLink={onLink} />;
  if (type === 'list') return <Listing blocks={blocks} onLink={onLink} pointer={pointer} />;
  /* AN ASK BODY AND AN UNTYPED NOTE BOTH STAY PROSE. Category rules decide
     whether any reply control appears below them. */
  return <AnswerBlocks blocks={blocks} onLink={onLink} />;
}

/** Shared card state and actions for the pane and top bar drop. */
export function useAnswerCards(
  openRows: Record<string, true>,
  setOpenRows: React.Dispatch<React.SetStateAction<Record<string, true>>>,
  drawn: AnswerRowRead[],
) {
  const tip = useTip();
  const projects = useRosterProjects();
  const sessions = useStore((s) => s.sessions);
  const markAnswerRead = useStore((s) => s.markAnswerRead);
  const clearAnswerGroup = useStore((s) => s.clearAnswerGroup);
  const struck = useMemo(() => struckAnswers(drawn), [drawn]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  

  const [viewing, setViewing] = useState<ReadableLocation | null>(null);
  const openDoc = useCallback((location: ReadableLocation): { ok: true } => {
    /* A PAGE OPENS FULL ON THE STAGE in the stage prototype (change e, lib/stageProto), in the one sheet over the
     * chat, as a page the lane opens does; the inbox keeps its list. */
    const st = useStore.getState();
    if (st.stageProto.openOnStage) {
      const opened = st.openDoc(location);
      if (opened.ok) return { ok: true };
    }
    if (live.current) setViewing(location);
    return { ok: true };
  }, []);
  const back = useCallback(() => { setViewing(null); }, []);
  const toggleUnread = (id: string) => {
    const row = drawn.find((candidate) => rowId(candidate) === id);
    if (!row) return;
    if (!isRead(useStore.getState().answerDispositions, row)) {
      markAnswerRead(row.lane, row.file, rowHost(row));
    } else {
      useStore.getState().markAnswerUnread(row.lane, row.file, rowHost(row));
    }
  };
  const [bodies, setBodies] = useState<Record<string, BodyState>>({});
  const bodiesRef = useRef(bodies);
  bodiesRef.current = bodies;
  const bodyFlight = useRef<Set<string>>(new Set());
  /** Delivery readers belong to the note that showed them. Both the fold and
   *  the bytes stay in this pane, so closing the note does not spend a reread. */
  const [openDeliveries, setOpenDeliveries] = useState<Record<string, true>>({});
  

  const [downloads, setDownloads] = useState<Record<string, 'working' | 'done'>>({});
  

  const [doorRows, setDoorRows] = useState<Record<string, DoorRow>>({});
  const [deliveryBodies, setDeliveryBodies] = useState<Record<string, DeliveryBodyState>>({});
  

  const [deliveryPictures, setDeliveryPictures] = useState<Record<string, DeliveryPictureState>>({});
  /** Which card feet have exposed their optional delivery material. The key is
   *  the filed note, so closing its message row never forgets the choice. */
  const [openAttachments, setOpenAttachments] = useState<Record<string, true>>({});
  

  const preloaded = useMemo(() => {
    const out: Record<string, Block[]> = {};
    for (const row of drawn) {
      const id = rowId(row);
      if (openRows[id] === true && typeof row.body === 'string') {
        out[id] = parseWithDetails(answerBody(row.body));
      }
    }
    return out;
  }, [drawn, openRows]);

  /* The moment the relative stamps are read against: one reading per render,
   * so every row on one paint agrees about now. The forty five second sweep
   * and every store move refresh it; it is presentation, never a mark. */
  const nowStamp = Date.now();

  

  const unfold = useCallback((row: AnswerRowRead) => {
    const id = rowId(row);
    /* THE FOLD IS DECIDED HERE, NOT INSIDE THE UPDATER. A state updater must be
     * pure - React may run it twice - and the read mark below is a write to the
     * estate's own state, so the direction of the toggle is worked out once,
     * outside, and both halves follow from it. */
    const opening = openRows[id] !== true;
    setOpenRows((was) => {
      if (!opening) {
        const next = { ...was };
        delete next[id];
        return next;
      }
      return { ...was, [id]: true };
    });
    if (opening) {
      

      markAnswerRead(row.lane, row.file, rowHost(row));
      /* AN UNFOLD THAT OPENS THE NOTE IS A PRESS (components/kinds/page/pageDoc, the one freshness rule): its page, if it
       * hands one, is read behind what is held. A fold reads nothing. Opening again a note that still stands on the stage,
       * its chat folded under its row, keeps the frame it has and reads its page once, silently, behind it. */
      if (!noteStands({ host: rowHost(row), lane: row.lane, file: row.file })) pressPageOf(row);
      else rereadStandingPageOf(row);
    }
    if (typeof row.body === 'string') return;
    

    if (bodyFlight.current.has(id)) return;
    const was = bodiesRef.current[id];
    if (was && was.kind !== 'failed') return;
    bodyFlight.current.add(id);
    setBodies((now) => ({ ...now, [id]: { kind: 'reading' } }));
    void readBounded(() => loadDoc({
      kind: 'remote', host: rowHost(row), path: answerPath(row.lane, row.file),
    }, 'text')).then((load) => {
      bodyFlight.current.delete(id);
      if (!live.current) return;
      setBodies((now) => ({
        ...now,
        [id]: load.kind === 'text'
          ? {
            kind: 'blocks',
            blocks: parseWithDetails(answerBody(load.text)),
            delivers: answerDelivers(load.text),
            category: answerCategory(load.text, row.file, row.lane),
            options: answerOptions(load.text),
            ask: answerAsk(load.text),
            type: answerType(load.text),
            question: answerQuestion(load.text),
            offer: answerOffer(load.text, row.category ?? answerCategory(load.text, row.file, row.lane)),
            important: answerImportant(load.text),
            defaultIndex: answerDefault(load.text, answerOptions(load.text).length),
            deadline: answerDeadline(load.text),
            taken: answerDefaultTaken(load.text),
          }
          : { kind: 'failed', detail: 'This answer did not open.' },
      }));
    });
  }, [openRows, markAnswerRead]);

  const onLink = useCallback((href: string) => openAnswerLink(href, openDoc), [openDoc]);

  const openDocument = useCallback((location: ReadableLocation) => {
    const opened = openDoc(location);
    if (!opened.ok) reportFailure(ASK_SENTENCES.imageOpenFailed);
  }, [openDoc]);

  

  const openDeliveryDocument = useCallback((target: ReadableLocation) => {
    const opened = openDoc(target);
    if (!opened.ok) reportFailure('There was nowhere to open that delivery.');
  }, [openDoc]);

  const openDeliveryOnMac = useCallback(async (path: string, target: ReadableLocation) => {
    let isFolder = false;
    try {
      isFolder = (await probeReveal(path)).repoExists;
    } catch {
      isFolder = false;
    }
    if (!isFolder) {
      openDeliveryDocument(target);
      return;
    }
    try {
      await openExternal(path);
    } catch (err) {
      reportFailure(finderCouldNotShow(path), failureText(err));
    }
  }, [openDeliveryDocument]);

  const openDelivery = useCallback((item: Delivery, host: string) => {
    const target = deliveryTarget(item, ANSWER_LINK_ROOT, host);
    if (!target) {
      reportFailure('SIMUX could not open that delivery.');
      return;
    }
    const onMac = macDeliveryPath(item, host);
    if (onMac && hasNativeShell()) {
      void openDeliveryOnMac(onMac, target);
      return;
    }
    openDeliveryDocument(target);
  }, [openDeliveryDocument, openDeliveryOnMac]);

  const deliveryFlight = useRef<Set<string>>(new Set());
  const toggleDelivery = useCallback((key: string, item: Delivery, host: string) => {
    const opening = openDeliveries[key] !== true;
    setOpenDeliveries((was) => {
      if (opening) return { ...was, [key]: true };
      const next = { ...was };
      delete next[key];
      return next;
    });
    if (!opening || deliveryFlight.current.has(key)) return;
    const heldBody = deliveryBodies[key];
    if (heldBody && heldBody.kind !== 'failed') return;
    const target = deliveryTarget(item, ANSWER_LINK_ROOT, host);
    if (!target) {
      setDeliveryBodies((was) => ({
        ...was,
        [key]: { kind: 'failed', detail: 'This delivery could not be read.' },
      }));
      return;
    }
    deliveryFlight.current.add(key);
    setDeliveryBodies((was) => ({ ...was, [key]: { kind: 'reading' } }));
    void readBounded(() => loadDoc(target, 'text')).then((load) => {
      deliveryFlight.current.delete(key);
      if (!live.current) return;
      let next: DeliveryBodyState;
      if (load.kind === 'failed') {
        next = { kind: 'failed', detail: 'This delivery could not be read.' };
      } else if (load.kind !== 'text') {
        next = { kind: 'failed', detail: 'This delivery could not be read.' };
      } else {
        const bytes = new TextEncoder().encode(load.text).byteLength;
        next = bytes <= INLINE_DELIVERY_BYTES
          ? { kind: 'text', text: load.text }
          : {
            kind: 'failed',
            detail: `This file is ${Math.ceil(bytes / 1024)} KB, too large to read here. Use ${DOOR_WORDS.dmux} or ${DOOR_WORDS.download} instead.`,
          };
      }
      setDeliveryBodies((was) => ({ ...was, [key]: next }));
    });
  }, [deliveryBodies, openDeliveries]);

  

  const pictureAsked = useRef<Record<string, string>>({});
  const readDeliveryPicture = useCallback((
    key: string,
    from: string,
    target: ReadableLocation | null,
  ) => {
    if (pictureAsked.current[key] === from) return;
    pictureAsked.current[key] = from;
    if (!target) {
      setDeliveryPictures((was) => ({
        ...was,
        [key]: {
          kind: 'failed',
          from,
          detail: 'This picture could not be shown. SIMUX could not tell which file this row names.',
        },
      }));
      return;
    }
    setDeliveryPictures((was) => ({ ...was, [key]: { kind: 'reading', from } }));
    void readBounded(() => loadDoc(target, 'image')).then((load) => {
      if (!live.current) return;
      const next: DeliveryPictureState = load.kind === 'image'
        ? { kind: 'image', from, src: load.src }
        : {
          kind: 'failed',
          from,
          /* ONE SENTENCE, NEVER THE READER'S OWN REASON (polish item 6, 2026-09-25): that reason
           * carries the path it looked for and the machine it asked, which is operator text. */
          detail: load.kind === 'failed'
            ? 'This picture could not be shown.'
            : 'This picture could not be shown. The file is not a picture.',
        };
      setDeliveryPictures((was) => ({ ...was, [key]: next }));
    });
  }, []);

  

  /* THE ROW'S STATUS LINE, which is all of the press this pane still owns: the press itself is
   * lib/deliveryPress's since simple mode (5 Oct 2026), moved unchanged, so the island's "Ready to
   * open" opens a delivery exactly as this card does. The door is marked working, and when it ends
   * the row says ONE sentence; a pane that has gone keeps no settle. */
  const doorReport = useCallback((key: string) => (step: DeliveryPressStep): void => {
    const put = (next: (was: DoorRow) => DoorRow) => {
      setDoorRows((all) => ({ ...all, [key]: next(all[key] ?? NO_DOOR_ROW) }));
    };
    if (step.kind === 'refused') {
      put((was) => ({ ...was, said: step.said }));
      return;
    }
    if (step.kind === 'working') {
      put((was) => ({
        ...was,
        working: { ...was.working, [step.door]: true },
        said: step.said ?? was.said,
      }));
      return;
    }
    if (!live.current) return;
    put((was) => {
      const working = { ...was.working };
      delete working[step.door];
      return { working, saved: step.saved ?? was.saved, said: step.said };
    });
  }, []);
  const pressDoor = useCallback((
    door: DoorName, key: string, item: Delivery, host: string,
    inTab = false,
  ) => {
    void pressDeliveryDoor(door, item, host, { openDoc, inTab, report: doorReport(key) });
  }, [openDoc, doorReport]);
  /* THE CARD FACE'S ONE PRESS, through the one press the island shares (lib/deliveryPress), on the
   * list this card drew and with this pane's own place, links and status line. */
  const pressRowDelivery = useCallback((
    row: AnswerRowRead, index: number, delivers: readonly Delivery[], key: string, inTab: boolean,
  ) => {
    void pressDelivery(row, index, { delivers, openDoc, inTab, onLink, report: doorReport(key) });
  }, [openDoc, onLink, doorReport]);

  /* THE TICK CLEARS THE WHOLE ANSWER, which is every filing in the group.
   * Clearing only the newest would leave the group unread, so the row he just
   * ticked would stay exactly where it was: a control that appears inert is the
   * defect this app refuses to ship, and the three filings were one answer to
   * him whatever the estate's directory holds. The files are untouched, as they
   * always are, and ARCHIVE brings the row back whole. */
  const tickGroup = useCallback((group: AnswerGroup, fold = true) => {
    const filings = groupFilings(group);
    /* A ROW ALREADY CLEARED IS NOT WRITTEN AGAIN. The tick runs twice for a
     * reply that queued: once when the card closed on the queue and once when
     * the delivery was accepted, so a filing that arrived in between leaves
     * with its group. The second pass must touch only what the first missed,
     * or the receipt writer counts one archive as two. The store owns that
     * write (clearAnswerGroup), so a reply sent from an eval's tab files the
     * answer by the same rule. */
    clearAnswerGroup(group);
    

    if (fold && live.current) {
      setOpenRows((was) => {
        const next = { ...was };
        for (const row of filings) delete next[rowId(row)];
        return next;
      });
    }
  }, [clearAnswerGroup]);
  return {
    tickGroup, tip, projects, sessions, openRows, openAttachments, struck,
    preloaded, bodies, openDeliveries, deliveryBodies, downloads, setDownloads,
    live, openDelivery, toggleDelivery, doorRows, deliveryPictures,
    readDeliveryPicture, pressDoor, pressRowDelivery, nowStamp, setOpenAttachments, unfold,
    onLink, openDocument, open, viewing, back, toggleUnread,
  };
}



export function ImportantMark({ id }: { id: string }) {
  const tip = useTip();
  return (
    <span
      className={css.important}
      role="img"
      aria-label="Important"
      data-answer-important={id}
      data-tip={tip('Important')}
    />
  );
}

export type AnswerCardOptions = {
      /** Whether this row draws as read. The head takes its GROUP's state. */
      read: boolean;
      /** THE CARD IS THE UNREAD STATE (the page's treatment): an answer still
       *  owed draws raised, a filed one and a report draw as the bare line. */
      card: boolean;
      /** THE CARD'S EXTRAS FOLD UNDER ITS MORE ROW WHERE IT STANDS, though it is not a dropdown under its row: a note
       *  opened on the right side (components/terminal/StageNote draws the fold around it, as KindDropdown does). */
      folds?: boolean;
      /** A lane reporting on an order wears the page's REPORT badge. */
      report?: boolean;
      

      away?: boolean;
      /** The lane word appears only on the estate view with more than one
       *  lane, the page's own rule: scoped to a lane, the bar already says. */
      showLane?: boolean;
      /** Whether the tick's flash is running over this row right now. The
       *  sweep is drawn behind the row's own content, and its END is what
       *  files the message. */
      flashing?: boolean;
      /** The flash has ended, so file the message. */
      onFlashEnd?: () => void;
      /** The tick, or null for a filing that clears with its group. */
      onTick: (() => void) | null;
      /** A delivered reply takes the same whole group as its tick. */
      onDelivered?: () => boolean;
       
      onAnswerHold?: (holding: boolean) => void;
      tickTip?: string;
      tickWhat?: string;
      /** The pile control, drawn between the summary and the tick. */
      more?: JSX.Element | null;
      /** An earlier filing, inside an open pile. */
      repeat?: boolean;
      /** IN THE INBOX PANEL, the note's earlier versions, drawn inside the row once it is open (on the stage or
       *  unfolded), never stacked in the list (components/inbox/EarlierFilings). */
      earlier?: JSX.Element | null;
      /** The answer key whose snooze menu the `s` key opens on this row, or
       *  nothing for a note with nothing to snooze. The row carries no Snooze
       *  button since 4 Oct 2026 (audit cut 3); the key is the way in. */
      snoozeKey?: string;
      /** The snooze menu, drawn in the flow under the row's head line. */
      snoozeMenu?: JSX.Element | null;
      /** The note is back from a snooze: a quiet mark on its line. */
      back?: boolean;
      /** A filed note a search found: it says so, since no drawer does. */
      filed?: boolean;
      /** Where this row is drawn, for the stable element id a hub round finds the note by (lib/noteRouteId). A card
       *  drawn elsewhere (the chat, the stage) leaves it out and carries no id. */
      routeSurface?: NoteRouteSurface;
    };



function wantsTab(event: React.MouseEvent): boolean {
  return event.metaKey || event.ctrlKey;
}

type AnswerCards = ReturnType<typeof useAnswerCards>;
type AnswerCardProps = { row: AnswerRowRead; opts: AnswerCardOptions; cards: AnswerCards };
type CardLatest = { current: { opts: AnswerCardOptions; cards: AnswerCards } };

/** THE CARD DRAWS AGAIN ONLY WHEN SOMETHING IT DRAWS HAS CHANGED (speed wave 2, cards: the inbox drew all 486 rows
 *  again on one note press). The pane hands every card the same shared state and a fresh options object, so the card
 *  cannot compare those by identity; it compares what it reads of them: its own row, its own entries in each shared
 *  map (a key is the row's id or starts with it), its own flags, and the two stamps it prints. A function or an
 *  element in the options is not compared, since a closure is new on every pane render: the callbacks are read at the
 *  press from the latest render (`latest`), and an element (the pile control, the earlier filings, the snooze menu)
 *  makes the card draw again whenever one stands. */
const CARD_FLAGS = ['read', 'card', 'report', 'away', 'showLane', 'flashing', 'tickTip', 'tickWhat', 'repeat', 'snoozeKey', 'back', 'filed', 'routeSurface'] as const;
const CARD_MAPS = ['openRows', 'openAttachments', 'bodies', 'preloaded', 'openDeliveries', 'deliveryBodies', 'downloads', 'doorRows', 'deliveryPictures'] as const;
export function sameAnswerCard(was: AnswerCardProps, now: AnswerCardProps): boolean {
  if (was.row !== now.row) return false;
  const a = was.opts; const b = now.opts;
  for (const flag of CARD_FLAGS) if (a[flag] !== b[flag]) return false;
  if (Boolean(a.onTick) !== Boolean(b.onTick) || Boolean(a.onFlashEnd) !== Boolean(b.onFlashEnd) || Boolean(a.onDelivered) !== Boolean(b.onDelivered)
    || Boolean(a.onAnswerHold) !== Boolean(b.onAnswerHold)) return false;
  if (a.more || b.more || a.earlier || b.earlier || a.snoozeMenu || b.snoozeMenu) return false;
  const x = was.cards; const y = now.cards;
  if (x === y) return true;
  if (x.tip !== y.tip || x.projects !== y.projects) return false;
  const id = rowId(now.row);
  if (x.struck.has(id) !== y.struck.has(id)) return false;
  for (const name of CARD_MAPS) {
    const m = x[name] as Record<string, unknown>; const n = y[name] as Record<string, unknown>;
    if (m === n) continue;
    for (const key of Object.keys(m)) if (key.startsWith(id) && m[key] !== n[key]) return false;
    for (const key of Object.keys(n)) if (key.startsWith(id) && m[key] !== n[key]) return false;
  }
  if (x.sessions !== y.sessions) {
    const host = rowHost(now.row);
    if (lanePane(x.projects, x.sessions, { host, lane: now.row.lane }) !== lanePane(y.projects, y.sessions, { host, lane: now.row.lane })) return false;
  }
  if (x.nowStamp !== y.nowStamp) {
    if (relStamp(now.row.asked, x.nowStamp) !== relStamp(now.row.asked, y.nowStamp)) return false;
    const at = rowArrivedAt(now.row);
    if (panelRowTime(at, x.nowStamp) !== panelRowTime(at, y.nowStamp)) return false;
  }
  return true;
}

/** One filing, including its note, controls, and delivery doors. */
export function AnswerCard({ row, opts, cards }: AnswerCardProps) {
  const latest = useRef({ opts, cards });
  latest.current = { opts, cards };
  return <AnswerCardBody row={row} opts={opts} cards={cards} latest={latest} />;
}

const AnswerCardBody = memo(function AnswerCardBody({ row, opts, cards, latest }: AnswerCardProps & { latest: CardLatest }) {
  const {
    tip, projects, sessions, openRows, openAttachments, struck, preloaded,
    bodies, openDeliveries, deliveryBodies, downloads, setDownloads, live,
    doorRows, deliveryPictures, nowStamp, setOpenAttachments,
  } = cards;
  /* The handlers read the latest render's, so a card that did not draw again still presses the current ones. */
  const { openDelivery, toggleDelivery, readDeliveryPicture, pressDoor, pressRowDelivery, unfold, onLink, openDocument, onTick, onFlashEnd, onDelivered, onAnswerHold } = useMemo(() => ({
    openDelivery: ((...a: Parameters<AnswerCards['openDelivery']>) => latest.current.cards.openDelivery(...a)) as AnswerCards['openDelivery'],
    toggleDelivery: ((...a: Parameters<AnswerCards['toggleDelivery']>) => latest.current.cards.toggleDelivery(...a)) as AnswerCards['toggleDelivery'],
    readDeliveryPicture: ((...a: Parameters<AnswerCards['readDeliveryPicture']>) => latest.current.cards.readDeliveryPicture(...a)) as AnswerCards['readDeliveryPicture'],
    pressDoor: ((...a: Parameters<AnswerCards['pressDoor']>) => latest.current.cards.pressDoor(...a)) as AnswerCards['pressDoor'],
    pressRowDelivery: ((...a: Parameters<AnswerCards['pressRowDelivery']>) => latest.current.cards.pressRowDelivery(...a)) as AnswerCards['pressRowDelivery'],
    unfold: ((...a: Parameters<AnswerCards['unfold']>) => latest.current.cards.unfold(...a)) as AnswerCards['unfold'],
    onLink: ((...a: Parameters<AnswerCards['onLink']>) => latest.current.cards.onLink(...a)) as AnswerCards['onLink'],
    openDocument: ((...a: Parameters<AnswerCards['openDocument']>) => latest.current.cards.openDocument(...a)) as AnswerCards['openDocument'],
    open: ((...a: Parameters<AnswerCards['open']>) => latest.current.cards.open(...a)) as AnswerCards['open'],
    onTick: () => latest.current.opts.onTick?.(),
    onFlashEnd: () => latest.current.opts.onFlashEnd?.(),
    onDelivered: () => latest.current.opts.onDelivered?.() ?? false,
    onAnswerHold: (holding: boolean) => latest.current.opts.onAnswerHold?.(holding),
  }), [latest]);
  const laneNames = useLaneWords();
  /* A NOTE'S ATTACHMENTS ARE NEVER FOLDED (the stage prototype, change f, lib/stageProto): the file rows and their
   * three doors always show, wherever the note is drawn, and the fold's own key is not drawn. */
  const attachmentsShown = useStore((s) => s.stageProto.attachmentsShown);
  /* WHETHER THE STAGE IS ON (lib/stageProto change e): every note's own place is the stage's (components/kinds/placement). */
  const stageOn = useStore((s) => s.stageProto.openOnStage);
  /* IN THE INBOX PANEL THE ROW IS THE FIRST PROTOTYPE'S (lib/inboxPanelLook), and the note on the stage is the open row. */
  const panelLook = useInboxPanelLook();
  

  const columnOpens = useInboxColumn() && panelLook;
  const seatInFront = useStore((s) => s.agent);
  /* Whether he has read this note, for the unread look (12 Nov 2026): one yes or no off the marks. */
  const rowUnread = useStore((s) => panelLook && !isRead(s.answerDispositions, row));
  

  const threadAnswered = useThreadGold(threadKey(threadNoteOf(row)));
  /* A PINNED NOTE'S TICK STANDS ASIDE (ask 83673e, lib/notePin): unpin first to put it away. A pinned note already filed
   * (by another of his doors) keeps its tick, which puts it back. Only in the inbox column, the one place its pin is drawn
   * (./RowChat): anywhere else a pinned note is a plain row with its tick. */
  const pinsDrawn = useInboxColumnLook();
  const pinnedNote = useNotePinned(threadNoteOf(row)) && pinsDrawn;
  

  const pressTick = (): void => {
    if (opts.read) { onTick(); return; }
    tickSendsDraft(threadKey(threadNoteOf(row)), onTick);
  };
  const onStage = useStageNote(seatInFront);
  /* The note open in the lane's chat is the open row too (the lead's ruling R4): its row wears the same clay edge. */
  const inChat = useChatNote(useStore((s) => s.agent));
    const id = rowId(row);
    const host = rowHost(row);
    /* IN THE PANEL EVERY NAME IS THE ONE THE RAIL DRAWS (lib/laneWords), never the lane's address. */
     
    const laneWord = panelLook ? laneNames.withProject(row.lane, host) : laneNames.words(row.lane, host);
    const unfolded = openRows[id] === true;
    const attachmentsOpen = attachmentsShown || openAttachments[id] === true;
    /* REPLACED BY A LATER FILING: drawn struck so two live-looking deliveries
     * never stand for one thing, and changed in NO other way. */
    const superseded = struck.has(id);
    /* THE PRELOADED NOTE WINS, and the order is the whole rule. A row whose body
     * came with the listing never asks for a read, so it normally has no
     * `bodies` entry at all; a row that was read before a later sweep brought
     * its body along has both, and the bytes off the newer listing are the ones
     * to draw. `reading` is the floor rather than an absence, because a row can
     * only be open at all after `unfold` has either parsed it or started the
     * read that will land in `bodies`. */
    const ready = preloaded[id];
    const note: BodyState = ready
      ? { kind: 'blocks', blocks: ready }
      : bodies[id] ?? { kind: 'reading' };
    /* WHAT THIS NOTE HANDED OVER. Read off the listing's own bytes when it
     * carried them, and off the read that landed otherwise; those are the same
     * two sources the body itself comes from, so a delivery can never be drawn
     * from a different copy of the note than the words above it. */
    const type = typeof row.body === 'string'
      ? rowType(row)
      : note.kind === 'blocks' ? note.type ?? null : null;
    /* THE NOTE'S OWN QUESTION, when it is one of the two types that lead with
     * it. `typeAsksHim` is the one reader of that rule, so this pane, the drop
     * and the cluster cannot disagree about whether a question stands. */
    const qaQuestion = typeAsksHim(type)
      ? typeof row.body === 'string'
        ? rowQaQuestion(row)
        : note.kind === 'blocks' ? note.question ?? null : null
      : null;
    const allDelivers: Delivery[] = typeof row.body === 'string'
      ? answerDelivers(row.body)
      : (note.kind === 'blocks' ? note.delivers ?? [] : []);
    

    const headline = rowAnswerHeadline(row);
    const promoted = qaQuestion ? null : leadingDelivery(allDelivers, headline);
    const delivers = remainingDelivers(allDelivers, promoted);
    const indexedDelivers = delivers.map((item, index) => ({ item, index }));
    

    /* HANDED TO HIM, NOT ONLY ON THIS DISK, since rule 16 (2026-09-11) moved
       the estate's files for him onto the hub: a `mac` or `hub` row is still
       his and still stands at rest, while its doors pull from the hub. See
       `artifactDelivery.handedDeliveryPath`. */
    const standsAtRest = (item: Delivery): boolean =>
      Boolean(item.kind === 'url' && item.href) || handedDeliveryPath(item, host) !== null;
    const restingDelivers = indexedDelivers.filter(({ item }) => standsAtRest(item));
    const foldedDelivers = indexedDelivers.filter(({ item }) => !standsAtRest(item));
    /* THE COUNT NAMES WHAT ACTUALLY FOLDS, which is the two things this region
       can hold: the promoted delivery's detail, and the delivery rows that did
       not stand at rest.

       IT USED TO BE `allDelivers.length - restingDelivers.length`, which counted
       a row that draws NOWHERE. `remainingDelivers` DROPS a promoted row
       carrying no door, so a note whose first delivery is a labelled status row
       with no path, no href and no detail offered "1 attached" over an empty
       region. Proved 2026-09-09 in a test before it was changed: the count read
       "1 attached" and opening it showed no subline and no list.

       The old arithmetic was already wrong, and this file's own change of the
       same day made it far easier to reach, because more rows now stand at rest
       so the folded list empties more often. Counting the two things the region
       renders cannot drift from what it renders. The count itself is taken
       below, once the card knows whether its button already is the fold. */
    const attachmentRegion = `answer-attachments-${id}`;
    const deliveryParts = (item: Delivery, key: string) => {
      const path = deliveryPath(item);
      const target = path ? deliveryTarget(item, ANSWER_LINK_ROOT, host) : null;
      /* The machine the tip names: the hub in words for a hub row, else the
         row's own word, else the note's box. */
      const where = inboxHostLabel(item, host) ?? (host ? hostLabel(host, projects) : null);
      const inlineKind = path ? docKind(path) : null;
      const canRead = target !== null
        && (inlineKind === 'markdown' || inlineKind === 'text');
      const readerOpen = openDeliveries[key] === true;
      const reader = deliveryBodies[key];
      const actions = path ? (
        <div className={css.deliveryActions}>
          <button
            type="button"
            className={`mono ${css.deliveryPath}`}
            data-answer-deliver={key}
            data-tip={tip(`Open ${path}${where ? ` on ${where}` : ''}`)}
            onClick={() => openDelivery(item, host)}
          >
            {path}
          </button>
          {target !== null && (
            <button
              type="button"
              className={`mono ${css.readerToggle}${downloads[key] === 'done' ? ` ${css.readerToggleOn}` : ''}`}
              data-answer-delivery-download={key}
              data-answer-delivery-download-state={downloads[key] ?? 'idle'}
              aria-label={target.kind === 'local'
                ? showPathInFinder(path)
                : `Download ${path} to this Mac`}
              data-tip={tip(target.kind === 'local'
                ? FINDER_WORDS.door
                : 'Download to this Mac, into Downloads')}
              disabled={downloads[key] === 'working'}
              onClick={(event) => {
                event.stopPropagation();
                if (downloads[key] === 'working') return;
                setDownloads((was) => ({ ...was, [key]: 'working' }));
                void downloadDeliveryTarget(target).then((got) => {
                  if (!got.local) sayFileSaved(got.path);
                  if (!live.current) return;
                  setDownloads((was) => ({ ...was, [key]: 'done' }));
                }).catch((err: unknown) => {
                  if (!live.current) return;
                  setDownloads((was) => { const next = { ...was }; delete next[key]; return next; });
                  reportFailure(`Could not download ${path}.`, failureText(err));
                });
              }}
            >
              {downloads[key] === 'working' ? 'SAVING' : downloads[key] === 'done' ? 'SAVED' : 'DOWNLOAD'}
            </button>
          )}
          {canRead && (
            <button
              type="button"
              className={`mono ${css.readerToggle}${readerOpen ? ` ${css.readerToggleOn}` : ''}`}
              data-answer-delivery-reader-toggle={key}
              aria-label={`${readerOpen ? 'Hide' : 'Read'} ${path} inline`}
              aria-pressed={readerOpen}
              onClick={() => toggleDelivery(key, item, host)}
            >
              {readerOpen ? 'HIDE' : 'READ'}
            </button>
          )}
        </div>
      ) : null;
      const inline = readerOpen ? (
        <div className={css.deliveryInline} data-answer-delivery-reader={key}>
          {!reader || reader.kind === 'reading' ? (
            <p className={css.deliveryReadState}>Loading this file.</p>
          ) : reader.kind === 'failed' ? (
            <p className={css.deliveryReadState}>{reader.detail}</p>
          ) : (
            <DeliveryCopyBlock text={reader.text} />
          )}
        </div>
      ) : null;
      return { path, actions, inline };
    };
    

    const deliveryDoors = (item: Delivery, key: string, label: string) => {
      const row = doorRows[key] ?? NO_DOOR_ROW;
      const said = row.said;
      

      const path = deliveryPath(item);
      const pictured = path !== null && docKind(path) === 'image';
      const pictureTarget = pictured ? deliveryTarget(item, ANSWER_LINK_ROOT, host) : null;
      const pictureFrom = pictureTarget ? locationKey(pictureTarget) : `none|${path ?? ''}`;
      return (
        <>
          {pictured && (
            <DeliveryPicture
              id={key}
              from={pictureFrom}
              state={deliveryPictures[key]}
              alt={label}
              onNeed={() => readDeliveryPicture(key, pictureFrom, pictureTarget)}
            />
          )}
          {
}
          <div className={css.doorBar}>
          <div
            className={`${css.deliveryDoors}${attachmentsShown ? ` ${css.doorsAccent}` : ''}`}
            data-answer-delivery-doors={key}
            role="group"
            aria-label={label}
          >
            {DOOR_ORDER.map((door) => (
              <button
                key={door}
                type="button"
                className={css.deliveryDoor}
                data-answer-delivery-door={door}
                data-answer-delivery-door-state={row.working[door] ? 'working' : 'idle'}
                aria-label={`${DOOR_WORDS[door]}: ${label}`}
                aria-busy={row.working[door] === true}
                disabled={row.working[door] === true}
                onClick={(event) => {
                  event.stopPropagation();
                  pressDoor(door, key, item, host, door === 'dmux' && wantsTab(event));
                }}
                onAuxClick={door === 'dmux' ? (event) => {
                  if (event.button !== 1) return;
                  event.preventDefault();
                  event.stopPropagation();
                  pressDoor(door, key, item, host, true);
                } : undefined}
              >
                {DOOR_WORDS[door]}
              </button>
            ))}
          </div>
          {said && (
            <p
              className={`${css.deliveryLine}${said.tone === 'fault' ? ` ${css.deliveryLineFault}` : ''}`}
              data-answer-delivery-line={said.tone}
              {...(said.kind ? { 'data-answer-delivery-fault': said.kind } : {})}
              {...(said.detail ? { 'data-tip': tip(said.detail) } : {})}
              

              role="status"
            >
              {said.text}
            </p>
          )}
          </div>
        </>
      );
    };
    

    const primaryIndex = primaryDeliveryIndex(delivers);
    const primaryItem = primaryIndex >= 0 ? delivers[primaryIndex] : null;
    const primary = primaryItem ? primaryAction(primaryItem) : null;
    const primaryKey = `${id}-${primaryIndex}`;
    const primaryRow = doorRows[primaryKey] ?? NO_DOOR_ROW;
    const primaryDoor: DoorName = primary?.route === 'outside' ? 'app' : 'dmux';
    const pressPrimary = (inTab = false): void => {
      if (!primaryItem || !primary) return;
      pressRowDelivery(row, primaryIndex, delivers, primaryKey, inTab && primaryDoor === 'dmux');
    };
    // The first line is the bold header; a distinct answer uses body prose.
    const subheadline = rowAnswerSubheadline(row);
    const questionFirst = rowQuestionLine(row) !== null;
    /* WHICH SHAPE THIS NOTE DECLARED, off its own bytes. Null for a note filed
     * before the catalogue existed and for a word this app does not know, and
     * both of those draw exactly as they drew yesterday. */
    const category = row.category
      ?? (typeof row.body === 'string'
        ? rowCategory(row)
        : note.kind === 'blocks'
          ? note.category ?? answerCategory('', row.file, row.lane)
          : answerCategory('', row.file, row.lane));
    const options = category === 'DECISION'
      ? typeof row.body === 'string'
        ? answerOptions(row.body)
        : note.kind === 'blocks'
          ? note.options ?? []
          : []
      : [];
    const decision = category === 'DECISION' && options.length > 0;
    

    const decisionDefault = !decision ? null
      : typeof row.body === 'string' ? rowDefault(row)
        : note.kind === 'blocks' ? note.defaultIndex ?? null : null;
    const decisionDeadline = !decision ? null
      : typeof row.body === 'string' ? rowDeadline(row)
        : note.kind === 'blocks' ? note.deadline ?? null : null;
    const decisionTaken = !decision ? null
      : typeof row.body === 'string' ? rowDefaultTaken(row)
        : note.kind === 'blocks' ? note.taken ?? null : null;
    

    const headText = rowHeadText(row);
    const ask = headText !== null
      ? answerAsk(headText)
      : note.kind === 'blocks'
        ? note.ask ?? null
        : null;
    /* AN EVAL NOTE (a round of media or a single picture verdict) is reviewed
     * in its own tab, so its row draws the one Open Eval card. */
    const evalNote = isEvalForm(ask);
    

    const pill = answerPill(evalNote ? 'EVAL' : category);
    

    const kindSlug = kindSlugOf(row);
    /* The inbox as it was before the stage (the stage switched off) keeps the inbox's own card under every row. The
     * note's own place, not only its type's: an action of more than five steps opens on the stage (law 7, placement
     * `notePlacement`), so this press and the store's doors open it in the same place. */
    const opensInline = pill === 'EVAL'
      ? evalPlacement(row) === 'inline'
      : (stageOn ? notePlacement(row, columnOpens) : placementBeforeStage(kindSlug)) === 'inline';
    const inlineOpen = opensInline && unfolded;
    /* WHERE THE CARD'S EXTRAS FOLD UNDER ITS MORE ROW: under its row in the inbox, and on the right side, where the
     * stage draws the same fold around the card (opts.folds). Everything else about the dropdown stays the dropdown's. */
    const foldsHere = inlineOpen || opts.folds === true;
    

    const primaryPath = primaryItem ? deliveryPath(primaryItem) : null;
    

    const buttonIsTheFold = !foldsHere && !ask && !decision && primary !== null
      && allDelivers.length === 1 && primaryItem !== null && primaryPath !== null
      && !standsAtRest(primaryItem) && !isUrlRow(primaryItem) && docKind(primaryPath) !== 'image';
    const subline = buttonIsTheFold ? null : deliverySubline(promoted);
    const attached = buttonIsTheFold ? 0 : foldedDelivers.length + (subline ? 1 : 0);
    /* The row's status rides on the button while the row is out of sight,
       which is always when the button is the fold, and always under its row in
       the inbox, where the row stands under the card's More row. */
    const primaryHidden = primaryItem !== null && !standsAtRest(primaryItem)
      && (buttonIsTheFold || foldsHere || !attachmentsOpen);
    

    const foldFiles = (files: JSX.Element): JSX.Element => (foldsHere ? <Fold slot="files">{files}</Fold> : files);
    /* THE OFFER AND THE IMPORTANT MARK, off the same two sources the body comes
     * from: the listing's own bytes when they travelled, the read that landed
     * otherwise. A card that draws decision options or an ask form never
     * carries an offer, because its recommendation already is one. */
    /* A STRUCK NOTE OFFERS NOTHING: a later filing replaced it, the reply API
     * refuses a reply to it, and its Yes would only bounce (the struck
     * one line question drew one on ship I). A moot note is the same,
     * decided in lib/answers answerOffer. */
    const offer = ask || decision || superseded
      ? null
      : typeof row.body === 'string'
        ? rowOffer(row)
        : note.kind === 'blocks' ? note.offer ?? null : null;
    const hasOffer = note.kind === 'blocks' && offer !== null && !evalNote;
    const important = typeof row.body === 'string'
      ? rowImportant(row)
      : note.kind === 'blocks' && note.important === true;
    /* WHERE A REPLY TO THIS MESSAGE GOES: the lane that filed it, on the box it
     * was filed on, and that lane's own pane if one is mounted here. */
    const target: ReplyTarget = {
      host,
      lane: row.lane,
      note: row.file,
      ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
      id,
      /* WHICH FILING: a digest of the body, so a note refiled under the same
       * name is a different memory (lib/askMemory). A row over the preload
       * ceiling travels with no body and keys on its asked stamp instead. */
      generation: typeof row.body === 'string' ? askGeneration(row.body) : (row.asked ?? ''),
      

      headline,
    };
    const flashing = opts.flashing === true;
    const laneSeat = opts.showLane !== false ? seatForAddress(projects, { host, lane: row.lane }) : null;
    const stamp = relStamp(row.asked, nowStamp);
    const cls = [
      css.row,
      opts.card ? css.card : css.line,
      unfolded ? css.rowOpen : '',
      opts.repeat ? css.repeat : '',
      superseded ? css.superseded : '',
    ].join(' ');
    const setAttachmentOpen = (opening: boolean): void => {
      setOpenAttachments((was) => {
        if (opening) return { ...was, [id]: true };
        if (!was[id]) return was;
        const next = { ...was };
        delete next[id];
        return next;
      });
    };
    const toggleAttachments = (): void => setAttachmentOpen(!attachmentsOpen);
    

    

    const titleAsks = rowTitleAsks(row);
    const [panelTitle, panelLine] = titleAsks
      ? (subheadline !== '' ? [subheadline, headline] : [headline, ''])
      : [headline, subheadline];
    const subheadlineIn = subheadline === '' ? null : titleAsks ? 'title' : 'line';
    const panelTime = panelLook ? panelRowTime(rowArrivedAt(row), nowStamp) : null;
    const panelStamp = panelTime === null ? null : (
      <span className={look.time} data-tip={tip(row.asked)} data-answer-stamp={row.asked}>{panelTime}</span>
    );
    const openOnStage = panelLook && ((onStage !== null && onStage.host === host && onStage.lane === row.lane
      && onStage.file === row.file) || (inChat !== null && inChat.host === host && inChat.lane === row.lane
      && inChat.file === row.file));
    

    const expanded = panelLook && inlineOpen;
    const pressKeys = !inlineOpen ? undefined : (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      unfold(row);
    };
    /* THE ROW'S PRESS. A note that opens under its row unfolds here, and when the press OPENS it (never when it folds
     * it) a note from another lane first takes the rail and the stage to that lane, as every other door does through
     * the store's `openNoteOnStage` (InboxScope's header; ship BT, journey J7). The panel stands at the window's level
     * and is never drawn again for a lane, so the note it opens stays open under its row. Any other note goes to the
     * store's door, and unfolds here when that door does not take it. */
    const pressRow = (): void => {
      if (opensInline) {
        /* ON THIS PROJECT THE PROJECT STAYS FOLDED (12 Nov 2026): the note opens under its row and the rail stays on the
         * project's one chat, since taking the rail to the note's lane would unfold the project under him. */
        const st = useStore.getState();
        const onProject = panelLook && st.answersLane === null && st.inboxProject !== null;
        if (!unfolded && !onProject) followNoteLane({ host, lane: row.lane });
        unfold(row);
        return;
      }
      if (!useStore.getState().openNoteOnStage({ host, lane: row.lane, file: row.file }, pill === 'EVAL' ? 'eval' : 'card')) unfold(row);
    };
    const foldInline = (): void => {
      const press = document.getElementById(kindDropdownId(id))?.closest('[data-answer-row]')
        ?.querySelector<HTMLButtonElement>('[data-answer-arrow]') ?? null;
      unfold(row);
      press?.focus();
    };
    const panelTick = opts.onTick !== null && (!pinnedNote || opts.read);
    const panelSummary = !panelLook ? null : (
      <div className={look.summary}>
        <button
          type="button"
          className={look.press}
          aria-expanded={unfolded}
          aria-controls={inlineOpen ? kindDropdownId(id) : undefined}
          onKeyDown={pressKeys}
          aria-label={`${unfolded ? 'Collapse' : 'Expand'} the message from ${laneWord}: ${important ? 'Important. ' : ''}${questionFirst ? `${subheadline}. ` : ''}${headline}`}
          data-answer-arrow={id}
          {...(opts.routeSurface === undefined ? null : { id: noteRowId(opts.routeSurface, row.lane, row.file) })}
          /* PASS IT ON: drag the note onto a lane's row on the rail (inbox/notePassGrip). */
          {...passGrip(() => passNoteOf(row))}
          data-tip={tip(headline)}
          onClick={(e) => {
            e.stopPropagation();
            pressRow();
          }}
        >
          {
}
          {expanded && <span className={look.kicker} data-answer-kicker={id}>
            <span data-answer-kicker-name="" aria-hidden="true">{laneWord}</span>
            {panelTime !== null && <>{' · '}{panelStamp}</>}
          </span>}
          {
}
          <span
            className={look.dot}
            data-answer-wait={rowWaitsOnHim(row) || threadAnswered ? '' : undefined}
            data-answer-thread={threadAnswered ? '' : undefined}
            data-answer-unread={rowUnread ? '' : undefined}
            aria-hidden="true"
          />
          <span className={look.glyph} data-answer-face="" aria-hidden="true">
            <NoteRowGlyph row={row} />
          </span>
          <span className={look.words}>
            {
}
            {!expanded && (opts.showLane === true || panelTime !== null) && (
              <span className={look.from} data-row-words="from">
                {opts.showLane === true && `${laneWord}${rowByHelper(row) ? ', by its helper' : ''}`}
                {opts.showLane === true && panelTime !== null && ' · '}
                {panelStamp}
              </span>
            )}
            { }
            <WholeLine
              className={look.title}
              text={panelTitle}
              struck={superseded && !opts.repeat && panelTitle === headline ? id : undefined}
              data-row-words="title"
              data-answer-subheadline={subheadlineIn === 'title' ? id : undefined}
            />
            {panelLine !== '' && (
              <WholeLine
                className={look.line}
                text={panelLine}
                struck={superseded && !opts.repeat && panelLine === headline ? id : undefined}
                data-row-words="line"
                data-answer-subheadline={subheadlineIn === 'line' ? id : undefined}
              />
            )}
            {
}
            {decision && !ask && (
              <RowDeadlineTag
                id={id}
                className={look.deadline}
                defaultIndex={decisionDefault}
                deadline={decisionDeadline}
                answered={row.reply !== undefined || superseded}
              />
            )}
          </span>
          {
}
          <span className={`${look.side}${panelTick ? ` ${look.ticked}` : ''}`}>
            {important && <ImportantMark id={id} />}
          </span>
        </button>
        {opts.more ?? null}
        {panelTick && (
          <button
            type="button"
            className={look.tick}
            data-answer-tick={id}
            aria-label={opts.tickWhat ?? `Mark the message from ${laneWord} read: ${row.question}`}
            data-tip={tip(opts.tickTip)}
            aria-pressed={opts.read}
            /* A PIN JUST PRESSED (lib/notePin `pinJustPressed`): the tick that comes back where the pin stood files
             * nothing for a moment, so a double press never puts the note away. */
            onClick={(e) => { e.stopPropagation(); if (!pinJustPressed(threadNoteOf(row))) pressTick(); }}
          >
            <SetGlyph name="state-done" size={12} />
          </button>
        )}
      </div>
    );
    return (
      <div
        key={id}
        className={panelLook ? look.row : cls}
        data-answer-unread={rowUnread ? '' : undefined}
        data-open={openOnStage || expanded ? 'true' : undefined}
        data-answer-expanded={expanded ? '' : undefined}
        /* A PINNED NOTE (lib/notePin, ask 83673e): the way home leaves it open (lib/escapeHome). */
        data-note-pinned={panelLook && pinnedNote && !opts.read ? '' : undefined}
        data-answer-row={id}
        /* For the interaction meter only (lib/interactionMeter): another lane's note, which All lanes lists. Draws nothing. */
        data-answer-other-lane={laneSeat !== null && laneSeat.id !== seatInFront ? '' : undefined}
        data-inbox-key-row={id}
        data-inbox-snooze={opts.snoozeKey}
        data-answer-derived-category={category}
        data-decision-keys={!ask && decision ? String(Math.min(options.length, DECISION_KEYS)) : undefined}
        tabIndex={-1}
        /* A PAGE NOTE'S DOOR IS ASKED THE MOMENT HE POINTS AT ITS ROW, or the keys stand on it (components/kinds/page/
           askAhead), so the View on its card under the row reads a read only page at once. */
        onPointerEnter={kindSlug === 'page' ? () => { askPageDoorAhead(row); } : undefined}
        onFocus={kindSlug === 'page' ? () => { askPageDoorAhead(row); } : undefined}
      >
        {flashing && (
          /* THE FLASH, AND ITS END IS THE FILE. One clay sweep, scaleX off a
             left origin, run by the stylesheet on the estate's exit token:
             no transform is computed here, because a fill this file stepped
             would be a second opinion about how long the flash is.
             THE SWEEP IS A LEAF, which is why this handler needs no target
             check: the only animation that can reach it is its own. The
             departures' own settle guards its target because a ghost row has
             children with animations of their own; this element has none, and
             a check against a case that cannot happen is a claim no test could
             ever hold. */
          <span
            className={css.sweep}
            data-answer-sweep={id}
            aria-hidden="true"
            onAnimationEnd={onFlashEnd}
          />
        )}
        {panelSummary ?? (
        <div className={css.summary}>
          {/* THE DROPDOWN ARROW, and the whole summary line is its hit target:
              a small chevron is a thing to aim at, and the row is what he is
              pointing at anyway. The lane and the stamp ride the question's
              own line, at the far end of it; the whole question is in the
              accessible name and the tooltip either way. */}
          <button
            type="button"
            className={css.disclose}
            aria-expanded={unfolded}
            aria-controls={inlineOpen ? kindDropdownId(id) : undefined}
            onKeyDown={pressKeys}
            aria-label={`${unfolded ? 'Collapse' : 'Expand'} the message from ${laneWord}: ${important ? 'Important. ' : ''}${questionFirst ? `${subheadline}. ` : ''}${headline}`}
            data-answer-arrow={id}
          {...(opts.routeSurface === undefined ? null : { id: noteRowId(opts.routeSurface, row.lane, row.file) })}
          /* PASS IT ON: drag the note onto a lane's row on the rail (inbox/notePassGrip). */
          {...passGrip(() => passNoteOf(row))}
            data-tip={tip(headline)}
            onClick={(e) => {
              e.stopPropagation();
              /* THE STAGE PROTOTYPE (changes d and e, lib/stageProto): a note from another lane takes the rail to its
               * lane, and with e a note that is not opened under its row opens on its lane's stage (`pressRow`). */
              pressRow();
            }}
          >
            <span className={css.arrow} aria-hidden="true">›</span>
            {/* THE NOTE'S FACE, its lane's face from the set on the quiet ground (tile 4 of the nine screens, passed
                8 Oct 2026 at 03:53Z). Decoration: the button's own label names the lane. */}
            <span className={css.face} data-answer-face="" aria-hidden="true">
              <Plate kind="lane" id={row.lane} size={22} />
            </span>
            {/* NO PILL ON THE UPDATE CLASS (audit cut 6, 4 Oct 2026): a pill
                means the note needs him, so a report draws none. */}
            {pill !== null && (
              <span
                className={`mono ${css.category}`}
                data-category={pill.toLowerCase()}
                data-answer-category={pill}
              >
                {pill}
              </span>
            )}
            <span className={css.headlineStack}>
              {/* THE MARK NAMES THE QUESTION, NOT THE WORD `qa`. Both types
                  that lead with a question carry it, so a reader looking for
                  the line he is being asked finds it on an ask as well. */}
              {questionFirst && <span className={css.question}
                data-row-words="title"
                data-answer-subheadline={id}
                data-answer-qa-label={typeAsksHim(type) ? id : undefined}
                data-tip={tip(subheadline)}>{subheadline}</span>}
              <span className={questionFirst ? `${css.para} ${css.answer}` : css.question} data-row-words={questionFirst ? 'line' : 'title'}>
                {superseded ? <s data-answer-superseded={id}>{headline}</s> : headline}
              </span>
              {!questionFirst && subheadline !== '' && <span className={css.subheadline}
                data-row-words="line"
                data-answer-subheadline={id}
                data-answer-qa-label={typeAsksHim(type) ? id : undefined}
                data-tip={tip(subheadline)}>{subheadline}</span>}
            </span>
            <span className={css.meta}>
              {opts.report ? (
                <span className={`mono ${css.reportBadge}`} data-answer-report-badge={id}>REPORT</span>
              ) : null}
              {opts.away ? (
                <span className={`mono ${css.reportBadge}`} data-answer-archived-lane={id}>ARCHIVED</span>
              ) : null}
              {opts.back ? (
                <span className={`mono ${css.reportBadge}`} data-answer-back={id}>BACK FROM SNOOZE</span>
              ) : null}
              {opts.filed ? (
                <span className={`mono ${css.reportBadge}`} data-answer-filed={id}>ARCHIVED</span>
              ) : null}
              {
}
              {/* IMPORTANT, as one quiet clay dot beside the stamp and never a
                  word (ANSWERS-CONVENTION.md, item 4 of the offer block). */}
              {important && <ImportantMark id={id} />}
              {/* The estate's own stamp text rides the tip, the app's one
                  tooltip door; the row shows the page's relative reading. */}
              {decision && !ask && (
                <RowDeadlineTag
                  id={id}
                  defaultIndex={decisionDefault}
                  deadline={decisionDeadline}
                  answered={row.reply !== undefined || superseded}
                />
              )}
              {stamp !== null && (
                <span className={css.stamp} data-tip={tip(row.asked)} data-answer-stamp={row.asked}>
                  {stamp}
                </span>
              )}
            </span>
          </button>
          {
}
          {ask && evalNote && !unfolded && (
            <EvalRowButton
              form={ask}
              target={target}
              headline={headline}
              className={css.primaryDoor}
              primary
              {...(row.reply === undefined ? {} : { sentReply: row.reply })}
            />
          )}
          {opts.showLane !== false && (laneSeat ? (
            

            <button
              type="button"
              className={`${css.lane} ${css.laneDoor}`}
              data-answer-lane-door={id}
              aria-label={`Open ${withThe(laneWord)} terminal`}
              data-tip={tip(`Open ${withThe(laneWord)} terminal`)}
              onClick={(e) => { e.stopPropagation(); showAgent(laneSeat.id); }}
            >
              {laneWord}
            </button>
          ) : (
            <span className={css.lane}>{laneWord}</span>
          ))}
          {opts.more ?? null}
          {/* THE TICK, AND IT NEVER LEAVES ITS BOX. On an unread card it files
              the message behind the flash, and on a filed line it puts the
              message back; the file on the estate is not touched by it and
              never is. It used to swap for a countdown digit while the file
              was armed; there is no countdown now, so the control he pressed
              is still under his pointer when the flash ends. */}
          {opts.onTick && (
            <button
              type="button"
              className={css.tick}
              data-answer-tick={id}
              aria-label={opts.tickWhat ?? `Mark the message from ${laneWord} read: ${row.question}`}
              data-tip={tip(opts.tickTip)}
              aria-pressed={opts.read}
              onClick={(e) => { e.stopPropagation(); pressTick(); }}
            >
              {/* The set's done mark (tiles 3 and 4 of the nine screens), in place of the font's tick. */}
              <SetGlyph name="state-done" size={12} />
            </button>
          )}
        </div>
        )}
        {opts.snoozeMenu ?? null}
        {unfolded && (
          <ReplyScope key={target.generation ?? ''} target={target} onDelivered={opts.onDelivered ? onDelivered : undefined}
            onHold={opts.onAnswerHold ? onAnswerHold : undefined}>
            {inlineDropdown(inlineOpen, id, kindSlug, row, foldInline, <div
              className={css.note}
              data-answer-note={id}
              data-answer-loading={note.kind === 'reading' ? '' : undefined}
              data-answer-type={type ?? undefined}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || inlineOpen || !attachmentsOpen || attachmentsShown) return;
                event.preventDefault();
                event.stopPropagation();
                const toggle = event.currentTarget.querySelector<HTMLButtonElement>(
                  '[data-answer-attachments-toggle]',
                );
                toggle?.focus();
                setAttachmentOpen(false);
              }}
            >
            {note.kind === 'reading' ? (
              <p className={css.state}>Loading this message.</p>
            ) : note.kind === 'failed' ? (
              <p className={css.state}>{note.detail}</p>
            ) : evalNote ? null : (() => {
              const said = withoutRepeatedAnswer(note.blocks, headline);
              const words = <TypedNote type={type} blocks={said} onLink={onLink} pointer={pointerIn(note.blocks)} />;
              

              return words;
            })()}
            {/* THE NOTE'S LAST LINE IS ITS OFFER, when it carries one: the
                question in the body's own type, and the Yes that files his
                answer for the lane. */}
            {note.kind === 'blocks' && offer !== null && !evalNote && (
              <YesNoteCardOffer offer={offer} target={target} reply={row.reply} />
            )}
            {
}
            {primary && primaryItem && !evalNote && (
              <div className={css.primaryBar} data-answer-primary-row={id}>
                <button
                  type="button"
                  className={css.primaryDoor}
                  data-answer-primary={primary.kind}
                  data-answer-primary-route={primary.route}
                  aria-label={`${primary.word}: ${primaryItem.label ?? deliveredName(deliveryPath(primaryItem) ?? '')}`}
                  aria-busy={primaryRow.working[primaryDoor] === true}
                  disabled={primaryRow.working[primaryDoor] === true}
                  onClick={(event) => { event.stopPropagation(); pressPrimary(wantsTab(event)); }}
                  onAuxClick={(event) => {
                    if (event.button !== 1 || primaryDoor !== 'dmux' || primary.route === 'browser') return;
                    event.preventDefault();
                    event.stopPropagation();
                    pressPrimary(true);
                  }}
                >
                  {primary.word}
                </button>
                {/* THE TWO DOORS THE BUTTON DOES NOT COVER, beside it, when the
                    button is the whole fold (audit cut 9): the same presses,
                    the same key and the same status line as the row in the fold
                    had, in the fold's own door dress. */}
                {buttonIsTheFold && (
                  <div
                    className={css.sideDoors}
                    data-answer-primary-doors={id}
                    role="group"
                    aria-label={`More ways to open ${primaryItem.label ?? deliveredName(primaryPath ?? '')}`}
                  >
                    {SIDE_DOORS.map((door) => (
                      <button
                        key={door}
                        type="button"
                        className={css.sideDoor}
                        data-answer-primary-door={door}
                        data-answer-delivery-door-state={primaryRow.working[door] ? 'working' : 'idle'}
                        aria-label={`${DOOR_WORDS[door]}: ${primaryItem.label ?? deliveredName(primaryPath ?? '')}`}
                        aria-busy={primaryRow.working[door] === true}
                        disabled={primaryRow.working[door] === true}
                        data-tip={tip(sideDoorTip(door, deliveryTarget(primaryItem, ANSWER_LINK_ROOT, host)?.kind === 'local'))}
                        onClick={(event) => {
                          event.stopPropagation();
                          pressDoor(door, primaryKey, primaryItem, host);
                        }}
                      >
                        {DOOR_WORDS[door]}
                      </button>
                    ))}
                  </div>
                )}
                {/* The row's status rides here only while the row itself is
                    out of sight in the fold, so it is never said twice. */}
                {primaryHidden && primaryRow.said && (
                  <p
                    className={`${css.deliveryLine}${primaryRow.said.tone === 'fault' ? ` ${css.deliveryLineFault}` : ''}`}
                    data-answer-primary-line={primaryRow.said.tone}
                    role="status"
                  >
                    {primaryRow.said.text}
                  </p>
                )}
              </div>
            )}
            {
}
            {ask && evalNote && (
              <EvalOpenCard
                form={ask}
                target={target}
                headline={headline}
                shown={[subheadline]}
                {...(row.reply === undefined ? {} : { sentReply: row.reply })}
              />
            )}
            {
}
            {ask && !evalNote && <NoteStepsOverForm body={row.body} />}
            {ask && !evalNote && (
              <AskCard
                form={ask}
                target={target}
                headline={headline}
                head={{ lines: [subheadline, headline], filed: rowArrivedAt(row) }}
                openDocument={openDocument}
                {...(row.reply === undefined ? {} : { sentReply: row.reply })}
              />
            )}
            {!ask && decision && (
              <DecisionOptions
                options={options}
                target={target}
                terms={{
                  defaultIndex: decisionDefault,
                  deadline: decisionDeadline,
                  taken: decisionTaken,
                  /* A STRUCK CARD SAYS NOTHING ABOUT ITS DEADLINE: the lane
                     acted on it and filed the line that replaced it. */
                  answered: row.reply !== undefined || superseded,
                }}
              />
            )}
            {!ask && !decision && row.reply !== undefined
              && !(hasOffer && offerAnswerOf(row.reply) !== null) && <YourReply row={row} />}
            {!ask && !decision && (hasOffer
              ? <YesNoteCardBox target={target} reply={row.reply} />
              : <ReplyBox target={target} />)}
            {(() => {
              

              const restingRow = ({ item: link, index }: { item: Delivery; index: number }): JSX.Element => {
                const key = `${id}-${index}`;
                

                if (!isUrlRow(link)) {
                  const label = link.label ?? deliveredName(deliveryPath(link) ?? '');
                  return (
                    <div key={key} className={css.urlDelivery} data-answer-delivery-row={key}>
                      <span className={css.deliveryTitle}>
                        <span className={css.deliveryLabel} data-answer-delivery-label={key}>
                          {label}
                        </span>
                      </span>
                      {deliveryDoors(link, key, label)}
                    </div>
                  );
                }
                /* A URL ROW IS AS IT WAS, his order of 2026-09-10 leaving url
                   rows alone. A url opens in his browser. A url row that also
                   names a path on his Mac goes through `openDelivery`, which
                   probes at the press and opens Finder at a folder or the doc
                   pane at a file. The `!` assertions that used to stand here
                   were safe only while this list was url ONLY; a Mac row
                   carries a null href and would have put null through both of
                   them. */
                const href = link.href;
                const macPath = href ? null : macDeliveryPath(link, host);
                const label = href
                  ? linkText(link.label, href)
                  : link.label ?? handedDeliveryPath(link, host) ?? 'delivered';
                const { actions, inline } = deliveryParts(link, key);
                return (
                  <div key={key} className={css.urlDelivery}>
                    <button
                      type="button"
                      className={css.linkChip}
                      data-answer-delivery-url={key}
                      data-answer-link-chip=""
                      data-tip={tip(macPath ? `Open ${macPath} on your Mac` : `Open ${label}`)}
                      onClick={() => (href ? onLink(href) : openDelivery(link, host))}
                    >
                      {label}
                    </button>
                    {/* A PATH IS NOT ENOUGH, and lifting a row must not cost
                        him the thing that made it enough. The same path names
                        two machines, which is why the folded row has carried
                        `item.host` since it was asked for; a Mac delivery that
                        rises above the fold carries the SAME marker with the
                        same class rather than becoming a bare chip. */}
                    {/* A url row has no `path`, so `deliveryParts` gives it no
                        actions at all: that is why the pill stood alone with
                        nothing to press but itself. The copy rides only on a
                        real href, so a Mac path row is untouched and keeps its
                        own door. */}
                    {href && <LinkCopyButton href={href} />}
                    {inboxHostLabel(link, host) && (
                      <span className={`mono ${css.deliverHost}`}>{inboxHostLabel(link, host)}</span>
                    )}
                    {actions}
                    {inline}
                  </div>
                );
              };
              const presses = foldsHere ? restingDelivers.filter(({ item }) => isUrlRow(item)) : restingDelivers;
              const files = foldsHere ? restingDelivers.filter(({ item }) => !isUrlRow(item)) : [];
              return (
                <>
                  {presses.length > 0 && (
                    <div className={css.linkRow} data-answer-link-row={id} data-answer-actions-above-fold="">
                      {presses.map(restingRow)}
                    </div>
                  )}
                  {files.length > 0 && (
                    <Fold slot="files">
                      <div className={css.linkRow} data-answer-link-row={id}>{files.map(restingRow)}</div>
                    </Fold>
                  )}
                </>
              );
            })()}
            {attached > 0 && (
              <>
                {/* UNDER ITS ROW THE CARD HAS ONE FOLD, its More row (lib/cardFold), so this one is not drawn there. */}
                {!attachmentsShown && !foldsHere && <button
                  type="button"
                  className={css.attachmentsToggle}
                  data-answer-attachments-toggle={id}
                  data-answer-attached-count={String(attached)}
                  aria-controls={attachmentRegion}
                  aria-expanded={attachmentsOpen}
                  aria-label={`${attachmentsOpen ? ATTACHMENT_LABELS.hide : ATTACHMENT_LABELS.show}: ${attachmentCount(attached)}`}
                  data-tip={tip(attachmentsOpen ? ATTACHMENT_LABELS.hide : ATTACHMENT_LABELS.show)}
                  onClick={toggleAttachments}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    event.stopPropagation();
                    toggleAttachments();
                  }}
                >
                  <span className={css.attachmentArrow} aria-hidden="true">›</span>
                  <span data-answer-attachments-count="">{attachmentCount(attached)}</span>
                </button>}
                {(attachmentsOpen || foldsHere) && foldFiles(
                  <div
                    id={attachmentRegion}
                    className={`${css.attachments}${attachmentsShown ? ` ${css.attachmentsShown}` : ''}`}
                    data-answer-attachments={id}
                    data-answer-attachments-shown={attachmentsShown ? '' : undefined}
                  >
                    {/* The promoted delivery's detail belongs to its attached
                        receipt, not to the required card body. */}
                    {subline && (
                      <p className={css.subline} data-answer-subline="">{subline}</p>
                    )}
            {
}
            {foldedDelivers.length > 0 && (
              <ul className={css.delivers} data-answer-delivers={id}>
                {foldedDelivers.map(({ item, index: i }) => {
                  const key = `${id}-${i}`;
                  

                  const urlRow = isUrlRow(item);
                  const { path, actions, inline } = urlRow
                    ? deliveryParts(item, key)
                    : { path: deliveryPath(item), actions: null, inline: null };
                  const name = item.href
                    ? linkText(item.label, item.href)
                    : item.label ?? (path
                      ? (urlRow ? null : deliveredName(path))
                      : item.detail ?? item.kindWord ?? 'delivered');
                  const doors = !urlRow && path ? deliveryDoors(item, key, name ?? deliveredName(path)) : null;
                  const rowMark = doors ? { 'data-answer-delivery-row': key } : {};
                  const nameMark = doors ? { 'data-answer-delivery-label': key } : {};
                  const detail = item.detail && item.detail !== path && item.detail !== name
                    ? item.detail : null;
                  if (item.kind === 'deploy') {
                    return (
                      <li
                        key={`${id}-d${i}`}
                        className={css.deployBox}
                        data-answer-deploy={`${id}-${i}`}
                        {...rowMark}
                      >
                        <div className={css.deployHead}>
                          <span className={`mono ${css.deployKind}`}>
                            {item.kindWord ?? 'deploy'}
                          </span>
                        </div>
                        <div className={css.deployBody}>
                          {name && <span className={css.deployName} {...nameMark}>{name}</span>}
                          {actions}
                          {doors}
                          {/* The shipped fact itself, a hash or a place, in the
                              receipt's own quiet mono line. */}
                          {detail && (
                            <span className={`mono ${css.deployWhere}`}>{detail}</span>
                          )}
                          {inline}
                        </div>
                      </li>
                    );
                  }
                  return (
                    <li key={`${id}-d${i}`} className={css.deliver} {...rowMark}>
                      <div className={css.deliverLine}>
                        <span className={`mono ${css.deliverKind}`}>
                          {item.kindWord ?? 'delivered'}
                        </span>
                        <div className={css.deliverMatter}>
                          {name && <span className={css.deliverName} {...nameMark}>{name}</span>}
                          {
}
                          {doors && detail && <span className={`mono ${css.deliverDetail}`}>{detail}</span>}
                          {actions}
                          {doors}
                          {!doors && detail && <span className={`mono ${css.deliverDetail}`}>{detail}</span>}
                          {!doors && inboxHostLabel(item, host) && <span className={`mono ${css.deliverHost}`}>{inboxHostLabel(item, host)}</span>}
                        </div>
                      </div>
                      {inline}
                    </li>
                  );
                })}
              </ul>
            )}
            {/* THE FILE ITSELF stays with the attached material for the reader
                who wants the note whole in a pane of its own. It is the only
                door to the doc pane left on this surface, and it is deliberately
                not the row's own gesture: "not opening up a third window to show
                me the answer". */}
            {
}
                  </div>,
                )}
              </>
            )}
            {/* Under its row the card's More row stands here, last in its column (../kinds/CardMore). */}
            <CardMoreHost />
            </div>)}
          </ReplyScope>
        )}
        {panelLook && (unfolded || openOnStage) ? opts.earlier ?? null : null}
      </div>
    );
}, sameAnswerCard);

/** How many cards the inbox draws on its first paint. */
export const INBOX_FIRST_PAINT = 40;

/**
 * THE INBOX OPENS AT ONCE AND FILLS IN BEHIND (perf round 1, 2026-09-24).
 *
 * The listing is up to 120 notes a host, and the pane used to mount every card
 * in one commit before anything was painted: measured at 189 cards for 300
 * notes, all of it between the press and the first frame. Now the first forty
 * cards paint, and the rest land in ONE commit after that frame (after the next
 * animation frame, then a timer turn, so the first paint is never skipped).
 * Nothing is left out: the order is the same, the list is whole a frame later
 * and stays whole for the pane's life, and a list of forty or fewer is drawn
 * exactly as before. One follow-up commit rather than forty at a time, because
 * the cards above a chunk re-render with it, and small chunks would triple the
 * work. tests/perfRenders.test.tsx pins the first paint.
 */
export function useProgressiveCount(total: number): number {
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    if (whole || total <= INBOX_FIRST_PAINT) return undefined;
    let timer: number | null = null;
    const later = () => { timer = window.setTimeout(() => setWhole(true), 0); };
    const frame = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame(later) : null;
    if (frame === null) later();
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [whole, total]);
  return whole ? total : INBOX_FIRST_PAINT;
}

/**
 * THE WAY BACK TO WHERE HE WAS, for either host of the inbox's own document
 * view (this pane and the top bar tray). The list stays MOUNTED under the view,
 * so every fold, pile and half written reply survives untouched; what a hidden
 * list can lose is its scroll offset, because WebKit drops the scroll box of an
 * element that is not displayed, and the keyboard, because the door he pressed
 * left the screen with the list. So the scroll is followed as he reads and the
 * last focused control is remembered, and both are put back the moment the view
 * closes, before the frame is painted.
 */
export function useInPlaceReturn(
  viewing: ReadableLocation | null,
  scroller: React.RefObject<HTMLElement | null>,
): { onScroll: () => void; onFocusCapture: (event: React.SyntheticEvent) => void; viewPane: Pane | null } {
  const scroll = useRef(0);
  const focus = useRef<HTMLElement | null>(null);
  const was = useRef<ReadableLocation | null>(null);
  const onScroll = useCallback(() => {
    if (was.current === null && scroller.current) scroll.current = scroller.current.scrollTop;
  }, [scroller]);
  /* A PRESS COUNTS AS WELL AS A FOCUS, because WebKit on the Mac does not
     focus a button it clicks, and the door he pressed is the one to return to. */
  const onFocusCapture = useCallback((event: React.SyntheticEvent) => {
    if (was.current !== null || !(event.target instanceof Element)) return;
    const control = event.type === 'click' ? event.target.closest('button') : event.target;
    if (control instanceof HTMLElement) focus.current = control;
  }, []);
  useLayoutEffect(() => {
    const opening = viewing !== null && was.current === null;
    const closing = viewing === null && was.current !== null;
    if (opening && scroller.current) scroll.current = Math.max(scroll.current, scroller.current.scrollTop);
    was.current = viewing;
    if (!closing) return;
    if (scroller.current) scroller.current.scrollTop = scroll.current;
    const back = focus.current;
    if (back && back.isConnected) back.focus({ preventScroll: true });
  }, [viewing, scroller]);
  const viewPane = useMemo<Pane | null>(() => (viewing
    ? { id: 'inbox-view', label: 'INBOX VIEW', ptyId: '', kind: 'doc', location: viewing }
    : null), [viewing]);
  return { onScroll, onFocusCapture, viewPane };
}

/** Keyboard gestures use the rendered controls, including their disabled state
 * and the pane's filing animation. Folded and departing notes are not targets. */
export function useInboxKeyboard<T extends HTMLElement>(
  root: React.RefObject<T>,
  enabled: boolean,
  toggleUnread: (id: string) => void,
  onSelect?: (id: string) => void,
  /** Open the snooze menu of the answer this key names (the row's
   *  `data-inbox-snooze`). */
  onSnooze?: (key: string) => void,
  /** The inbox panel's search key, /, which its help names (lib/inboxPanelLook). */
  searchKey = false,
) {
  const selection = useRef<{ id: string; index: number } | null>(null);
  const pending = useRef<{ id: string; selector: string; pick?: number } | null>(null);
  const [help, setHelp] = useState(false);
  /* THE KEY e ASKS TWICE (src/lib/inboxKeyArm.ts): the first press arms the row, the second files it. The look goes
   * on the very row the keys act on (`rows()`, never a nested or a leaving copy of it), it comes off every node that
   * wears it, and a second e files only a row that still shows it. */
  const rowById = (id: string) => rows().find((row) => row.dataset.inboxKeyRow === id);
  const arm = useRef<KeyArm | null>(null);
  if (!arm.current) {
    arm.current = createKeyArm({
      onArm: (id) => { const row = rowById(id); if (row) paintKeyArm(row); },
      onDisarm: () => { root.current?.querySelectorAll<HTMLElement>('[data-key-armed]').forEach(unpaintKeyArm); },
      shows: (id) => { const row = rowById(id); return row !== undefined && keyArmShown(row); },
    });
  }
  const rows = () => Array.from(root.current?.querySelectorAll<HTMLElement>('[data-inbox-key-row]') ?? [])
    .filter((row) => !row.parentElement?.closest('[data-inbox-key-row]')
      && !row.closest('[data-departing], [hidden], [inert]'));
  const clearSelection = () => {
    root.current?.querySelectorAll('[data-inbox-selected]').forEach((item) => {
      item.removeAttribute('data-inbox-selected');
      item.removeAttribute('aria-current');
    });
  };
  const choose = (row: HTMLElement, focus = false, scroll = focus) => {
    const list = rows();
    const changed = selection.current?.id !== row.dataset.inboxKeyRow;
    if (changed) arm.current?.disarm();
    selection.current = { id: row.dataset.inboxKeyRow!, index: list.indexOf(row) };
    if (changed) onSelect?.(row.dataset.inboxKeyRow!);
    

    const held = row.hasAttribute('data-inbox-selected') && row.getAttribute('aria-current') === 'true'
      && root.current?.querySelectorAll('[data-inbox-selected]').length === 1;
    if (!held) {
      clearSelection();
      row.setAttribute('data-inbox-selected', '');
      row.setAttribute('aria-current', 'true');
    }
    if (focus) row.focus({ preventScroll: true });
    if (scroll) row.scrollIntoView?.({ block: 'nearest' });
  };
  const selected = () => {
    const list = rows();
    return list.find((row) => row.dataset.inboxKeyRow === selection.current?.id)
      ?? list[Math.min(selection.current?.index ?? 0, list.length - 1)];
  };
  const controlFor = (row: HTMLElement, selector: string) => row.querySelector<HTMLElement>(selector)
    ?? (selector === '[data-answer-tick]'
      ? row.closest('[data-answer-group]')?.querySelector<HTMLElement>(selector) : null);
  /** A filed row's tick is drawn pressed, and pressing it puts the note back: it files nothing, so it is never armed. */
  const putsBack = (tick: HTMLElement) => tick.getAttribute('aria-pressed') === 'true';
  /* DISARM on a click anywhere, and on the list losing the keyboard. */
  useEffect(() => {
    const node = root.current;
    if (!enabled || !node) { arm.current?.disarm(); return undefined; }
    const drop = () => arm.current?.disarm();
    const onFocusOut = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !node.contains(event.relatedTarget)) drop();
    };
    node.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', drop, true);
    document.addEventListener('click', drop, true);
    return () => {
      node.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', drop, true);
      document.removeEventListener('click', drop, true);
      arm.current?.disarm();
    };
  }, [enabled]);
  useLayoutEffect(() => {
    if (!enabled) return;
    const row = selected();
    /* THE LIST DREW AGAIN WHILE A ROW WAS ARMED (the inbox polls). React leaves the armed look alone on a row it
     * keeps, so the row stays armed and still says so. A row that left, lost the selection, or came back as a new
     * node without the look is disarmed here, silently: a second e never files a row that no longer shows it. */
    const armedId = arm.current?.armedId();
    if (armedId && (!row || row.dataset.inboxKeyRow !== armedId || !keyArmShown(row))) arm.current?.disarm();
    if (!row) { clearSelection(); selection.current = null; pending.current = null; return; }
    const replaced = selection.current !== null && selection.current.id !== row.dataset.inboxKeyRow;
    /* A FIELD HE IS TYPING IN KEEPS THE KEYBOARD: a search that filters the chosen row away chooses the next one, and
     * never takes the keyboard out of the field to hand it to that row. */
    const typing = document.activeElement instanceof Element
      && document.activeElement.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
    /* A SELECTION THAT MOVES ON BECAUSE ITS ROW IS DEPARTING DOES NOT SCROLL (walk A ta209341, 27 Oct 2026). The
     * departing row keeps its whole height until its exit ends, and the next row then takes its place, in view; a
     * scroll to the next row now would move the list once for the scroll and again when the departing row unmounts. */
    const was = selection.current?.id;
    const leaving = replaced && Array.from(root.current?.querySelectorAll<HTMLElement>('[data-departing] [data-inbox-key-row]') ?? [])
      .some((node) => node.dataset.inboxKeyRow === was);
    const focus = replaced && !typing && (root.current?.contains(document.activeElement) || document.activeElement === document.body);
    choose(row, focus, focus && !leaving);
    const action = pending.current;
    if (!action || action.id !== row.dataset.inboxKeyRow) { pending.current = null; return; }
    if (!root.current?.contains(document.activeElement)) { pending.current = null; return; }
    if (row.querySelector('[data-answer-loading]')) return;
    const control = controlFor(row, action.selector);
    if (!control) {
      pending.current = null;
      row.focus({ preventScroll: true });
      return;
    }
    pending.current = null;
    control.focus({ preventScroll: true });
    if (action.pick !== undefined) pickDecision(control, action.pick);
    /* THE KEY e ON A ROW WHOSE TICK WAS NOT DRAWN YET: his e (the only writer of this pending act, in the key handler
     * below) unfolded the row, and this is that same press landing once the tick exists. It arms and never clicks:
     * what the press returns is not read here, so this path cannot file. */
    else if (action.selector === '[data-answer-tick]') { if (!putsBack(control)) arm.current?.press(action.id); }
    else if (action.selector !== '[data-reply-input]') control.click();
  });
  const capture = (event: React.SyntheticEvent) => {
    if (!(event.target instanceof Element)) return;
    const row = rows().find((item) => item.contains(event.target as Node));
    if (row) choose(row);
  };
  /* A NUMBER KEY ON A DECISION: the option's own card takes the pick, holds
   * the send for its undo, and sends when the hold lapses (AskCard). */
  const pickDecision = (option: HTMLElement, pick: number) => {
    option.dispatchEvent(new CustomEvent(DECISION_KEY_EVENT, { bubbles: true, detail: pick }));
  };
  /* THE PRESS OPENED THE NOTE IN ITS LANE'S CHAT (components/kinds/placement 'chat'; the lead's ruling R4): the row did
   * not unfold, so the pending act is dropped, and the same press is handed to the note there once it stands
   * (lib/chatNoteKeys), so one press picks. */
  const handToChat = (id: string, selector: string, act?: (control: HTMLElement) => void) => {
    const seat = useStore.getState().agent;
    if (!chatHoldsRow(seat, id)) return;
    pending.current = null;
    replayInChat(seat, id, selector, act);
  };
  const onKeyDownCapture = (event: React.KeyboardEvent) => {
    /* ANY KEY BUT e DISARMS the key e silently, whatever else the key does. */
    if (event.key !== 'e') arm.current?.disarm();
    const editing = (node: EventTarget | null) => node instanceof Element
      && node.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], .xterm, [data-terminal], [data-snooze-menu]');
    if (!enabled || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
        || isComposingKey(event.nativeEvent) || editing(event.target) || editing(document.activeElement)) return;
    if (help) {
      if (!['Escape', '?', 'j', 'k', 'ArrowDown', 'ArrowUp', 'o', 'r', 'e', 's', 'u'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape' || event.key === '?') { setHelp(false); selected()?.focus(); }
      return;
    }
    // Explicit controls retain native Enter activation, such as attachments
    // and send buttons. The selected row and its disclosure open the note.
    if (event.key === 'Enter' && event.target instanceof Element) {
      const button = event.target.closest('button, a, [role="button"]');
      if (button && !button.matches('[data-answer-arrow], [data-inbox-unfold], [data-answer-primary]')) return;
    }
    const pick = pickDigit(event) ?? 0;
    if (pick > 0) {
      /* ONLY ON A DECISION, and only a number it has an option for: anywhere
       * else the key is left alone. */
      const row = selected();
      if (!row || pick > Number(row.getAttribute('data-decision-keys') ?? '0')) return;
      event.preventDefault();
      event.stopPropagation();
      pending.current = null;
      if (event.repeat) return;
      choose(row);
      const selector = `[data-decision-key="${pick}"]`;
      const option = row.querySelector<HTMLElement>(selector);
      if (option) {
        option.focus({ preventScroll: true });
        pickDecision(option, pick);
        return;
      }
      const unfold = row.querySelector<HTMLButtonElement>('[data-inbox-unfold], [data-answer-arrow]');
      if (unfold?.getAttribute('aria-expanded') === 'false') {
        pending.current = { id: row.dataset.inboxKeyRow!, selector, pick };
        unfold.click();
        handToChat(row.dataset.inboxKeyRow!, selector, (option) => pickDecision(option, pick));
      }
      return;
    }
    if (!['j', 'k', 'ArrowDown', 'ArrowUp', 'Enter', 'o', 'r', 'e', 's', 'u', '?'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    pending.current = null;
    if (event.key === '?') { setHelp(true); return; }
    const row = selected();
    if (!row) return;
    if (['j', 'k', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
      const list = rows();
      const step = event.key === 'j' || event.key === 'ArrowDown' ? 1 : -1;
      choose(list[Math.max(0, Math.min(list.length - 1, list.indexOf(row) + step))], true);
      return;
    }
    if (event.repeat) return;
    choose(row);
    if (event.key === 'u') { toggleUnread(row.dataset.inboxKeyRow!); return; }
    /* SNOOZE opens the row's own snooze menu, and only that: a note with
     * nothing to snooze (a filed one, a repeat filing) carries no key and is
     * left as it is. THE KEY IS THE WAY IN since 4 Oct 2026 (audit cut 3: the
     * "Snooze" button left every row, and "s" opens the same menu). */
    if (event.key === 's') {
      const key = row.getAttribute('data-inbox-snooze');
      if (key !== null && key !== '') onSnooze?.(key);
      return;
    }
    const selector = event.key === 'r' ? '[data-reply-input]'
      : event.key === 'e' ? '[data-answer-tick]' : '[data-answer-primary]';
    const control = controlFor(row, selector);
    if (control) {
      control.focus({ preventScroll: true });
      if (event.key === 'e') {
        /* THE SECOND PRESS FILES: the first only arms the row. A FILED row's tick files nothing, it puts the note
         * back, and that stays one press as it always was (the tick's own rule: undoing is not a thing to wait for). */
        if (putsBack(control)) { arm.current?.disarm(); control.click(); }
        else if (arm.current?.press(row.dataset.inboxKeyRow!) === 'file') control.click();
      } else if (event.key !== 'r') control.click();
      return;
    }
    const unfold = row.querySelector<HTMLButtonElement>('[data-inbox-unfold], [data-answer-arrow]');
    if (unfold?.getAttribute('aria-expanded') === 'false') {
      pending.current = { id: row.dataset.inboxKeyRow!, selector };
      unfold.click();
      /* In the chat, Enter and o have done their work by opening it; r puts him in its reply box. */
      if (event.key === 'r') handToChat(row.dataset.inboxKeyRow!, selector);
      else if (chatHoldsRow(useStore.getState().agent, row.dataset.inboxKeyRow!)) pending.current = null;
    }
  };
  return {
    props: {
      ref: root, tabIndex: 0, onKeyDownCapture,
      'data-inbox-keys-open': help ? '' : undefined,
    },
    capture,
    help: help ? (
      <div className={css.keyHelpSlot}>
      <div className={css.keyHelp} role="dialog" aria-label="Inbox keyboard shortcuts">
        <p>j / Down: Next note · k / Up: Previous note</p>
        <p>Enter / o: Open · r: Reply · e: Tick (press e twice) · s: Snooze · u: Toggle unread</p>
        <p>1 to 4: Send that option on a decision, with a moment to undo</p>
        {searchKey && <p>/: Search this inbox</p>}
        <p>?: Show keys · Escape: Close keys</p>
        <button autoFocus type="button" onClick={() => { setHelp(false); selected()?.focus(); }}>Close keys</button>
      </div>
      </div>
    ) : null,
    className: css.keyboard,
  };
}

function AnswersPane({ paneIndex, multi, focused, span }: Props) {
  /* Native tooltips, through the one preference switch. `title` only: every
   * aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  /* THE INBOX PANEL ON THE RIGHT OF THE STAGE draws the first prototype's panel (lib/inboxPanelLook). It is never the
   * focused pane of a tab, so its keys are on while the keyboard is inside it. */
  const panelLook = useInboxPanelLook();
  const [panelKeys, setPanelKeys] = useState(false);
  const focusPane = useStore((s) => s.focusPane);
  const closePane = useStore((s) => s.closePane);
  const answers = useStore((s) => s.answers);
  /* WHAT HE HAS PUT AWAY off the fault strip. It is a store value rather than
   * this pane's own state because it is written to estate.json and read by the
   * mark, and a copy here would be a second memory of one fact. */
  const faultsCleared = useStore((s) => s.answerFaultsCleared);
  const clearAnswerFault = useStore((s) => s.clearAnswerFault);
  const clearAnswerFaults = useStore((s) => s.clearAnswerFaults);
  const projects = useRosterProjects();
  const laneMap = useStore((s) => s.laneMap);
  const laneNames = useLaneWords();
  

  const answerMarks = useStore((s) => s.answerDispositions);
  /* WHICH LANE THIS INBOX SHOWS: its own pane's lane (`Pane.inboxLane`, 8 Oct
   * 2026), so a walk to another seat never changes what an inbox he left
   * shows; a pane that carries none shows the app wide scope. The raw value is
   * selected and normalised here, so the selection compares by identity. */
  const answersLaneRaw = useStore((s) => {
    const session = s.sessions[s.agent];
    const pane = session?.tabs[session.active]?.panes[paneIndex];
    return pane && pane.inboxLane !== undefined ? pane.inboxLane : s.answersLane;
  });
  const answersLane = useMemo(
    () => normalizeLaneAddress(answersLaneRaw),
    [answersLaneRaw],
  );
  const setAnswersLane = useStore((s) => s.setAnswersLane);
  const scopeKeys = useStore((s) => s.stageProto.inboxThisLane);
  const unclearAnswer = useStore((s) => s.unclearAnswer);
  const openDoc = useStore((s) => s.openDoc);
  /* THE SNOOZES, and the clock they are decided against (lib/inboxSnooze). A
   * snoozed note is off this list until its time, then back at its top with a
   * quiet mark; SNOOZED lists every one of them meanwhile. */
  const snoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  const [snoozing, setSnoozing] = useState<string | null>(null);
  const [snoozedOpen, setSnoozedOpen] = useState(false);
  /* THE MARKS THE UNREAD NUMBER READS, in which a snoozed note is filed and a
   * quiet one back from a snooze is read, so the number and the badges agree. */
  const alertMarks = useAlertMarks();

  /** Which rows are unfolded, and the bodies READ for the few that needed a
   *  read. Kept in the PANE and not in the store: an unfold is a thing he is
   *  looking at right now, and the store is the estate's own state, which is
   *  persisted. `bodies` holds ONLY the over-ceiling notes the listing could not
   *  carry; a preloaded note never enters it, because there is nothing to
   *  remember about bytes that are already in hand. */
  const [openRows, setOpenRows] = useState<Record<string, true>>({});
  const cards = useAnswerCards(openRows, setOpenRows, feedRows(answers));
  /** The list's own scroller, which the way back puts where it was. */
  const rowsRef = useRef<HTMLDivElement>(null);
  const inPlace = useInPlaceReturn(cards.viewing, rowsRef);
  const { back: backToInbox } = cards;
  /* ESCAPE IS THE OTHER WAY BACK, while this pane is the one he is in. A key
     typed into a field outside the view is that field's own, so it is left
     alone: a terminal's Escape belongs to the terminal. */
  const viewingDoc = cards.viewing !== null;
  const keyboardRoot = useRef<HTMLElement>(null);
  const keyboard = useInboxKeyboard(
    keyboardRoot, (focused || (panelLook && panelKeys)) && !viewingDoc, cards.toggleUnread, undefined,
    (key) => setSnoozing((was) => (was === key ? null : key)),
    panelLook,
  );
  const focusSeq = useStore((state) => state.focusSeq);
  const lastFocusSeq = useRef(focusSeq);
  useEffect(() => {
    const asserted = focusSeq !== lastFocusSeq.current;
    lastFocusSeq.current = focusSeq;
    // A quiet auto-open may replace the focused chooser while the composer
    // owns the keyboard. Only a fresh focus assertion may interrupt it.
    if (focused && !viewingDoc && (asserted || document.activeElement === document.body)
        && !keyboardRoot.current?.contains(document.activeElement)) {
      keyboardRoot.current?.focus({ preventScroll: true });
    }
  }, [focused, focusSeq, viewingDoc]);
  useEffect(() => {
    if (!viewingDoc || !focused) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && !target.closest('[data-doc-in-place]')
          && target.matches('input, textarea, [contenteditable="true"], [contenteditable=""]')) return;
      event.preventDefault();
      backToInbox();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewingDoc, focused, backToInbox]);
  

  const noteAsk = useInboxNoteAsk();
  const { unfold: unfoldRow } = cards;
  useLayoutEffect(() => {
    if (!panelLook || noteAsk === null) return undefined;
    const row = feedRows(answers).find((r) => r.lane === noteAsk.lane && r.file === noteAsk.file && rowHost(r) === noteAsk.host);
    if (row === undefined) return undefined;
    const id = rowId(row);
    const node = [...(keyboardRoot.current?.querySelectorAll<HTMLElement>('[data-answer-row]') ?? [])]
      .find((el) => el.getAttribute('data-answer-row') === id);
    if (node === undefined) return undefined;
    answerInboxNote(noteAsk.seq);
    if (openRows[id] !== true) unfoldRow(row);
    const frame = window.requestAnimationFrame(() => {
      node.querySelector<HTMLElement>('[data-answer-arrow]')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [panelLook, noteAsk, answers, openRows, unfoldRow]);
  /** Which piles are open, keyed by the group's own identity rather than by its
   *  newest file: a sweep that brings a fourth filing of the same answer must
   *  not close a pile he is reading. */
  const [openPiles, setOpenPiles] = useState<Record<string, true>>({});
  /** Which lane folds are open. The groups inside them stay in the estate's
   *  newest-first order and keep their ordinary row gestures. */
  const [openOvernight, setOpenOvernight] = useState<Record<string, true>>({});
  /** Whether the archive is open, which is whether the ones he has ticked are
   *  on show. Closed by default, which is his ruling: a ticked answer leaves
   *  the list. */
  const [archiveOpen, setArchiveOpen] = useState(false);
  /** Whether the reports drawer is open: the notes that are lanes telling him
   *  how an order he gave is going, rather than answers to something he asked.
   *  Closed by default, which is the whole of "select what it shows as
   *  answers"; one press and they are all here. */
  const [reportsOpen, setReportsOpen] = useState(false);
  

  const [projectFilter, setProjectFilter] = useState<string | null>(null);
  

  const [search, setSearch] = useState('');
  /* IN THE PANEL THE SEARCH FIELD SHOWS ONLY WHILE HE SEARCHES: the key / or Search at the foot opens it, and Escape in
   * an empty field puts it away. */
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const terms = useMemo(() => searchTerms(search), [search]);
  const searching = terms.length > 0;
  

  const asksKept = !isPublicEdition();
  const searchWords = asksKept ? 'Search messages and your asks' : 'Search messages';
  const requests = useRequestsView(asksKept && searching);
  const askSeat = useMemo(
    () => (answersLane === null ? null : seatForAddress(projects, answersLane)?.id ?? null),
    [projects, answersLane],
  );
  const askRows = useMemo(
    () => (asksKept && searching
      ? askSearchRows(requests.asks, terms, {
        address: answersLane, seatId: askSeat, project: answersLane === null ? projectFilter : null,
      }, Date.now())
      : []),
    [asksKept, searching, requests.asks, terms, answersLane, askSeat, projectFilter],
  );
  /* A read that lands after the pane has gone is a `setState` on nothing. The
   * flag is the same one every async surface in this app keeps. */
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const rows = useMemo(() => feedRows(answers), [answers]);
  const estateAddresses = useMemo(
    () => projects.flatMap((project) => project.agents.map((agent) => ({
      host: hostKey(project),
      lane: agent.workspace,
    }))),
    [projects],
  );
  /* WHICH PROJECT EACH LANE BELONGS TO, read off the same rail the sidebar
   * draws from, so the two groupings cannot disagree about where a seat lives.
   * A lane the rail does not name has no project and stands under OTHER. */
  const laneProject = useMemo(() => {
    const map = new Map<string, string>();
    for (const project of projects) {
      for (const agent of project.agents) {
        map.set(laneAddressKey({ host: hostKey(project), lane: agent.workspace }), project.id);
      }
    }
    return map;
  }, [projects]);
  const today = useMemo(
    () => filedToday(rows, estateAddresses),
    [rows, estateAddresses],
  );
  /* ONE PILL PER PROJECT, counting what its agents filed today. A project with
   * nothing new is not drawn, which is the whole of what he asked for: the
   * strip is what is happening, not a register of every seat that exists. The
   * project he has open is kept even at zero, because a control that vanishes
   * under the press that set it strands him. */
  const projectsToday = useMemo(() => {
    const counts = new Map<string, { id: string; name: string; count: number; rows: number }>();
    for (const project of projects) {
      counts.set(project.id, { id: project.id, name: project.name, count: 0, rows: 0 });
    }
    /* A LANE NO PROJECT CLAIMS STILL HAS A DOOR. An archived project's seat, or a lane made outside
     * the rail, would otherwise have messages on this list and no pill that reaches them, which is
     * worse than the wall of pills this replaced. */
    counts.set(OTHER_PROJECT, { id: OTHER_PROJECT, name: 'OTHER', count: 0, rows: 0 });
    for (const { address, count } of today) {
      const entry = counts.get(laneProject.get(laneAddressKey(address)) ?? OTHER_PROJECT);
      if (entry !== undefined) entry.count += count;
    }
    for (const row of rows) {
      const entry = counts.get(
        laneProject.get(laneAddressKey({ host: rowHost(row), lane: row.lane })) ?? OTHER_PROJECT,
      );
      if (entry !== undefined) entry.rows += 1;
    }
    /* IT DRAWS WHAT HE HAS AND DIMS WHAT IS QUIET. A project with nothing filed today still holds
     * messages he may want, and a strip that emptied itself at midnight would take his way of
     * finding them with it; the zero wears the quiet dress the lane pills used to wear. What is
     * gone is the pill for a project with no messages at all, which is the wall he called a mess. */
    return [...counts.values()]
      .filter((entry) => entry.rows > 0 || entry.count > 0 || entry.id === projectFilter)
      .sort((a, b) => b.count - a.count || b.rows - a.rows || a.name.localeCompare(b.name));
  }, [projects, rows, today, laneProject, projectFilter]);
  /** The lanes of the project he has open, for the second row of pills. */
  const projectLanes = useMemo(
    () => (projectFilter === null
      ? []
      : today.filter(({ address }) => (laneProject.get(laneAddressKey(address)) ?? OTHER_PROJECT) === projectFilter)),
    [today, laneProject, projectFilter],
  );
  /* A PROJECT THAT GOES QUIET LETS HIM GO, rather than leaving him inside an
   * empty filter he cannot see the cause of. Same rule as the category filter
   * above, and for the same reason. */
  useEffect(() => {
    if (projectFilter !== null
      && projectFilter !== OTHER_PROJECT
      && !projects.some((project) => project.id === projectFilter)) {
      setProjectFilter(null);
    }
  }, [projects, projectFilter]);
  

  const struck = useMemo(() => struckAnswers(rows), [rows]);
  

  const laned = useMemo(() => laneRows(rows, answersLane), [rows, answersLane]);
  

  const inboxProject = useStore((s) => s.inboxProject);
  const scopeProject = panelLook && answersLane === null ? inboxProject : null;

  const inScopeProject = useMemo(() => {
    if (scopeProject === null) return laned;
    const owners = new Map<string, boolean>();
    return laned.filter((row) => {
      const address = { host: rowHost(row), lane: row.lane };
      const key = laneAddressKey(address);
      let mine = owners.get(key);
      if (mine === undefined) {
        const owner = waitingOwner(projects, laneMap, address);
        mine = owner.kind === 'project' && owner.projectId === scopeProject;
        owners.set(key, mine);
      }
      return mine;
    });
  }, [laned, scopeProject, projects, laneMap]);
  /* THE PROJECT NARROWS THE ESTATE VIEW AND NOTHING ELSE. In a lane's own
   * inbox the scope is already one seat, so a project filter there could only
   * empty it. */
  const inProject = useMemo(
    () => (projectFilter === null || answersLane !== null || scopeProject !== null
      ? inScopeProject
      : laned.filter((row) => (laneProject.get(laneAddressKey({ host: rowHost(row), lane: row.lane })) ?? OTHER_PROJECT) === projectFilter)),
    [laned, inScopeProject, scopeProject, projectFilter, answersLane, laneProject],
  );
  

  const laneView = answersLane !== null;
  /* THE SEARCH NARROWS WHAT THE SCOPE AND THE PROJECT ALREADY SHOW. It sits
   * after both so it searches the inbox he has open: a lane's inbox searches
   * that lane, the estate view searches the estate. `lib/answers` carries what
   * a match is and what it cannot see. */
  const searched = useMemo(
    () => (searching ? inProject.filter((row) => rowMatchesSearch(row, terms)) : inProject),
    [inProject, searching, terms],
  );
  const allGroups = useMemo(() => answerGroups(rows), [rows]);
  

  const groups = useMemo(() => answerGroups(searched), [searched]);
  /* EVERY GROUP A PENDING REPLY CAN STILL NEED, for an action that can land
   * after this render. The key survives a lane or category change, and a fresh
   * filing joins the same tick before an accepted delivery archives it. An
   * absent sweep proves nothing about the filings. A partial multi-host read
   * can omit them too, so a missing group stays only while one of its filings
   * still owns an unsettled attempt. */
  const groupsNow = useRef<AnswerGroup[]>(allGroups);
  useLayoutEffect(() => {
    if (answers.kind !== 'read') return;
    const current = new Set(allGroups.map((group) => group.key));
    const pending = groupsNow.current.filter((group) => (
      !current.has(group.key) && groupHasPendingReply(group)
    ));
    groupsNow.current = [...allGroups, ...pending];
  }, [allGroups, answers.kind]);
  

  /* A SEAT THE LEAVE RULE ARCHIVED IS NOT ONE OF THEM (10 Oct 2026). Its lane was destroyed by the estate, and a
   * note it filed first stays on the main list, unmarked, as a live lane's does (lib/laneMap `laneArchived`). */
  const swept = useStore((s) => sweptOf(s.laneAdopt));
  const awayLanes = useMemo(
    () => archivedLanes(projects, laneMap, lanesIn(rows), swept),
    [projects, laneMap, rows, swept],
  );
  const splitArchived = answersLane === null;
  /** Is any filing of this group unfolded right now? A group he is READING must
   *  not be taken out from under him by the read mark the unfold just wrote, so
   *  this keeps it on the list until he folds it again. */
  const isOpenNow = useCallback(
    (group: AnswerGroup) => groupFilings(group)
      .some((row) => openRows[rowId(row)] === true),
    [openRows],
  );
  const openRowsNow = useRef(openRows);
  openRowsNow.current = openRows;
  /* AN ANSWERED ROW LEAVES IN ONE MOTION, ITS OPEN NOTE WITH IT (walk A ta209341 step 04, 27 Oct 2026: answering an
   * open offer moved the rows below it twice, minus 226 and then minus 107, because the filing folded the note first and
   * the row departed folded). The note he answered under its row stays open while the row departs: the group he files
   * here is named in this map (group key to the open filings' ids) before its filing lands, so the open hold below lets
   * it go and the departure takes the row as it stands, note and all; the fold is written once the departure has ended
   * (the effect after `shownRun`). Every other filing and every other surface folds at once, as before. */
  const leavingOpen = useRef<Map<string, string[]>>(new Map());
  /* WHAT THE LIST SHOWS, in one pass over the estate's own order.
   *
   * THE TICKED ONES LEAVE, which is the whole of what the tick is for: "I should
   * be able to clear the answers like markers read". They are never deleted and
   * never unreachable - `ARCHIVE` brings them back and the file on the estate is
   * untouched either way. A group leaves only when EVERY filing in it is read,
   * so a pile cannot take an unread answer with it.
   *
   * AND THE REPORTS LEAVE TOO, ruled 2026-08-21: "All it needs to do is select
   * what it shows as answers... instead of just randomly spitting everything out
   * like this." A lane reporting on an order he gave is filed, listed behind
   * REPORTS and one press away; it is not an answer to a question and does not
   * stand in the way of one. `lib/answers` carries the rule and the evidence.
   *
   * WHAT IS UNFOLDED STAYS, whatever either of those says about it. */
  const onList = useCallback(
    (group: AnswerGroup) => {
      /* A SNOOZED NOTE IS OFF THE LIST UNTIL ITS TIME, even open: the snooze
       * is the press that sends it away. A search still finds it. */
      if (snoozeOf(snoozes, group, snoozeClock) === 'snoozed') return searching;
      if (isOpenNow(group) && !leavingOpen.current.has(group.key)) return true;
      /* A SEARCH LOOKS BEHIND BOTH DRAWERS. He searches to find a note again,
       * and the note he is most likely hunting is one he already ticked, so a
       * search that stopped at the archive door would miss exactly that one.
       * Every match in the scope is listed, read or not, report or answer. */
      if (searching) return true;
      

      

      

      if (listedByDefault(group, answerMarks, struck, snoozes, snoozeClock)) return true;
      if (groupFinished(answerMarks, group, struck)) return archiveOpen;
      /* THE COLUMN'S REPORTS KEY opens them in a lane's inbox too: the column has no other way in (the old pane's lane
       * inbox keeps its one drawer, the archive). */
      return reportsOpen && (!laneView || panelLook);
    },
    [answerMarks, archiveOpen, reportsOpen, isOpenNow, struck, searching, snoozes, snoozeClock, laneView, panelLook],
  );
  /* ONE GATE DECIDES BOTH LISTS. The archived lanes' section is the same page
   * under a heading, not a second grammar: a report from an archived lane is
   * behind REPORTS exactly as a live lane's is, and a ticked one is behind
   * ARCHIVE. Written as one function rather than two copies because a copy is
   * how the two halves come to disagree about what is filed. */
  const shownAll = useMemo(
    () => {
      const listed = groups.filter(
        (group) => !(splitArchived && awayLanes.has(group.head.lane)) && onList(group),
      );
      /* WHAT CAME BACK FROM A SNOOZE STANDS AT THE TOP, in the estate's own
       * order among itself: he asked to see it at this time. */
      const back = listed.filter((group) => snoozeOf(snoozes, group, snoozeClock) === 'back'
        && !groupFinished(answerMarks, group, struck));
      return back.length === 0 ? listed : [...back, ...listed.filter((group) => !back.includes(group))];
    },
    [groups, awayLanes, splitArchived, onList, snoozes, snoozeClock, answerMarks, struck],
  );
  

  const columnBeside = useColumnBeside();
  const unreadKey = panelLook && columnBeside;
  const unreadKept = useUnreadOnly();
  const unreadOnly = unreadKey && unreadKept && !searching;
  const unreadSeen = useRef<{ scope: string; keys: Set<string> }>({ scope: '', keys: new Set() });
  const unreadScope = `${answersLane === null ? '' : laneAddressKey(answersLane)}\u0000${scopeProject ?? ''}\u0000${String(unreadOnly)}`;
  if (unreadSeen.current.scope !== unreadScope) unreadSeen.current = { scope: unreadScope, keys: new Set() };
  /* The note standing on the right, whatever scope he came by, keeps its row: its row is the open row. */
  const noteOnRight = useStageNote(useStore((s) => s.agent));
  const unreadHides = useCallback(
    (group: AnswerGroup) => listedByDefault(group, answerMarks, struck, snoozes, snoozeClock)
      && groupRead(answerMarks, group) && !isOpenNow(group) && !unreadSeen.current.keys.has(group.key)
      && !(noteOnRight !== null && groupFilings(group).some((row) => row.file === noteOnRight.file
        && row.lane === noteOnRight.lane && rowHost(row) === noteOnRight.host)),
    [answerMarks, struck, snoozes, snoozeClock, isOpenNow, noteOnRight],
  );
  const unreadCut = useMemo(() => {
    if (!unreadOnly) return { shown: shownAll, hidden: [] as AnswerGroup[] };
    const hidden = shownAll.filter(unreadHides);
    const kept = hidden.length === 0 ? shownAll : shownAll.filter((group) => !hidden.includes(group));
    for (const group of kept) unreadSeen.current.keys.add(group.key);
    return { shown: kept, hidden };
  }, [shownAll, unreadOnly, unreadHides]);
  const shown = unreadCut.shown;
  /* What the key hides, by the section each note would stand in, so the panel's fold and its count read the inbox as if
   * nothing were hidden (InboxPanel `readInboxHolds`): a list it empties never folds the column, the key with it. */
  const unreadHidden = useMemo(() => ({
    waiting: unreadCut.hidden.filter((group) => rowWaitsOnHim(group.head)).length,
    delivered: unreadCut.hidden.filter((group) => !rowWaitsOnHim(group.head)).length,
  }), [unreadCut]);
  /** Every snoozed note in this scope, soonest back first, for SNOOZED. */
  const snoozedGroups = useMemo(
    () => groups
      .filter((group) => snoozeOf(snoozes, group, snoozeClock) === 'snoozed'
        && !groupFinished(answerMarks, group, struck)
        && !(splitArchived && awayLanes.has(group.head.lane)))
      .sort((a, b) => snoozes[a.key].until - snoozes[b.key].until),
    [groups, snoozes, snoozeClock, answerMarks, struck, splitArchived, awayLanes],
  );
  /* EACH INBOX OPENS WITH ITS ARCHIVE SHUT. The drawer is one state for the
   * estate view and every lane view, so a drawer left open in one would open
   * the next lane's archive by itself. */
  useEffect(() => { setArchiveOpen(false); }, [answersLane?.host, answersLane?.lane]);
  /* A SNOOZED LIST THAT EMPTIES LETS HIM GO, like the other drawers. */
  useEffect(() => {
    if (snoozedOpen && snoozedGroups.length === 0) setSnoozedOpen(false);
  }, [snoozedOpen, snoozedGroups.length]);
   
  const shownAway = useMemo(
    () => {
      if (!splitArchived) return [];
      const away = groups.filter((group) => awayLanes.has(group.head.lane) && onList(group));
      if (!unreadOnly) return away;
      /* Unread only narrows the archived lanes' notes at the foot as it narrows the list. */
      const kept = away.filter((group) => !unreadHides(group));
      for (const group of kept) unreadSeen.current.keys.add(group.key);
      return kept;
    },
    [groups, awayLanes, splitArchived, onList, unreadOnly, unreadHides],
  );
  

  /* ONE AGENT'S UNREAD UPDATES, ONE ROW, in the panel (lib/inboxBundle; the folded inbox, 12 Nov 2026): "3 updates from
   * Site", newest on top, opened as one. Drawing only: every count still counts each note. A note read inside an open
   * bundle stays in it until the bundle is folded (`bundleKeep`), so reading moves no row from under him. */
  const bundleKeep = useRef<ReadonlySet<string>>(new Set());
  /* A PINNED NOTE IS NEVER FOLDED (ask fcc15f, lib/inboxBundle `liftPinned`): in the inbox column, the one place pins are
   * drawn, every pinned answer leaves its overnight fold or updates bundle so `panelPlace` stands it under Pinned. */
  const pinsForFold = usePinnedNotes();
  const pinsFoldDrawn = useInboxColumnLook();
  const shownItems = useMemo(() => {
    const folded = foldOvernightGroups(shown);
    if (!panelLook) return folded;
    const pinnedKeys = new Set(pinsFoldDrawn ? pinsForFold.map(pinKey) : []);
    const isPinned = (group: AnswerGroup): boolean => pinnedKeys.has(pinKey(threadNoteOf(group.head)));
    const items = liftPinned(bundleUpdates(folded, answerMarks, bundleKeep.current), isPinned);
    const keep = new Set<string>();
    for (const item of items) {
      if (item.kind === 'overnight' && item.bundle === 'updates' && openOvernight[item.key] === true) {
        for (const group of item.groups) keep.add(group.key);
      }
    }
    bundleKeep.current = keep;
    return items;
  }, [shown, panelLook, answerMarks, openOvernight, pinsForFold, pinsFoldDrawn]);
  const shownRun = useDepartures(
    shownItems,
    (item) => item.key,
    `${answersLane === null ? '' : laneAddressKey(answersLane)}\u0000${String(archiveOpen)}\u0000${String(reportsOpen)}\u0000${terms.join(' ')}\u0000${projectFilter ?? ''}\u0000${scopeProject ?? ''}\u0000${String(unreadOnly)}`,
  );
  useInboxAutoClose(paneIndex, shownRun.rows.some((row) => row.departing));
  /* THE FOLD AFTER THE DEPARTURE (see `leavingOpen`): a group that left with its note open is folded once no departing
   * row holds it, whether it is gone, or still drawn live (an open archive or a search keeps a filed note on the list,
   * and the tick has always folded it there), or back on the list (put back). Only a render that already knew the group
   * was leaving decides: an effect left over from a render before the filing would read the row as live and fold it
   * before its departure, which is the very collapse this removes. */
  const leavingKnown = leavingOpen.current.size === 0 ? null : [...leavingOpen.current.keys()];
  useEffect(() => {
    if (leavingKnown === null) return;
    const fold: string[] = [];
    for (const key of leavingKnown) {
      const ids = leavingOpen.current.get(key);
      if (ids === undefined) continue;
      if (shownRun.rows.some((candidate) => candidate.key === key && candidate.departing)) continue;
      leavingOpen.current.delete(key);
      fold.push(...ids);
    }
    if (fold.length === 0) return;
    setOpenRows((was) => {
      if (!fold.some((id) => was[id] === true)) return was;
      const next = { ...was };
      for (const id of fold) delete next[id];
      return next;
    });
  });
  

  const [heldHeights, setHeldHeights] = useState<Record<string, number>>({});
  const holdGroup = useCallback((key: string, headId: string, holding: boolean) => {
    if (!holding) {
      setHeldHeights((was) => {
        if (was[key] === undefined) return was;
        const next = { ...was };
        delete next[key];
        return next;
      });
      return;
    }
    const node = Array.from(keyboardRoot.current?.querySelectorAll<HTMLElement>('[data-answer-group]') ?? [])
      .find((candidate) => candidate.getAttribute('data-answer-group') === headId && !candidate.hasAttribute('data-departing'));
    if (!node) return;
    const height = node.getBoundingClientRect().height;
    if (!(height > 0)) return;
    node.style.boxSizing = 'border-box';
    node.style.height = `${height}px`;
    setHeldHeights((was) => (was[key] === height ? was : { ...was, [key]: height }));
  }, []);
  useEffect(() => {
    const keys = Object.keys(heldHeights);
    if (keys.length === 0) return;
    const gone = keys.filter((key) => {
      const run = shownRun.rows.find((candidate) => candidate.key === key);
      if (!run) return true;
      if (run.departing) return false;
      return run.item.kind === 'group' && groupCleared(answerMarks, run.item.group) && flashing[key] !== true;
    });
    if (gone.length === 0) return;
    setHeldHeights((was) => {
      const next = { ...was };
      for (const key of gone) delete next[key];
      return next;
    });
  });
  /* The first paint, then the rest in frames behind it. See useProgressiveCount. */
  const drawnCount = useProgressiveCount(shownRun.rows.length);
  const drawnRows = drawnCount >= shownRun.rows.length ? shownRun.rows : shownRun.rows.slice(0, drawnCount);
  const listWhole = drawnRows === shownRun.rows;
  

  /** How many are behind REPORTS: a gate, never a label. The control says
   *  REPORTS and counts nothing at him. */
  const reports = groups
    .filter((group) => !groupFinished(answerMarks, group, struck) && !notifies(group)).length;
  

  const unread = useMemo(
    () => notifyCount(
      

      splitArchived ? inProject.filter((row) => !awayLanes.has(row.lane)) : inProject,
      alertMarks,
    ),
    [inProject, splitArchived, awayLanes, alertMarks],
  );
  const laneAddresses = useMemo(() => laneAddressesIn(rows), [rows]);
  /* THE FOOTER IS READ THROUGH THE CLEARED MARKS, so the mark's number, this
   * sheet's rows and whether there is a footer at all are one reading. A count
   * taken anywhere else could disagree with the list behind it, which is the
   * one thing a strip built so nothing goes missing may not do. */
  const footer = useMemo(
    () => answersFooter(answers, faultsCleared),
    [answers, faultsCleared],
  );
  /* WHAT THE MARK SAYS AND COUNTS, off that same reading: a machine that can't be
   * reached is named as a machine and never counted as a message (2026-09-28).
   * See `lib/answers.faultMarkRead` for the words. */
  const markRead = footer.kind === 'faults' ? faultMarkRead(footer) : null;
  const scopeLane = answersLane?.lane ?? null;
  /* EVERY NAME IS THE ONE THE RAIL DRAWS (lib/laneWords): the table's, else the rail's, never the lane's address. */
  const headWords = (row: AnswerRowRead): string => (panelLook
    ? laneNames.words(row.lane, rowHost(row))
    : laneNames.words(row.lane, rowHost(row)));
  const scopeWords = answersLane === null ? null : panelLook
    ? laneNames.words(answersLane.lane, answersLane.host)
    : laneNames.words(answersLane.lane, answersLane.host);
  const scopeKey = answersLane === null ? '' : laneAddressKey(answersLane);

  /* THE FAULT LIST, open or shut. The strip is the handle: the mark inside it
   * is what the panel hangs off and what focus goes back to, and it is found by
   * the one DOM hook every fault mark in this app carries. */
  const [faultsOpen, setFaultsOpen] = useState(false);
  const strip = useRef<HTMLElement | null>(null);
  const handedOff = useRef(false);
  const faultMark = (): HTMLElement | null =>
    strip.current?.querySelector<HTMLElement>('[data-fault-mark="inbox"]') ?? null;
  const closeFaults = useCallback(() => {
    setFaultsOpen(false);
    /* FOCUS GOES BACK TO THE MARK on an Escape and on a press outside, and only
     * then. A row press hands focus to the doc pane it just opened, exactly as
     * the delivery door above does, so pulling it back here would take the
     * keyboard off the thing he asked for. */
    if (handedOff.current) handedOff.current = false;
    else faultMark()?.focus();
  }, []);
  /* AND IT CLOSES WHEN THERE IS NOTHING BEHIND IT. The feed is swept every
   * forty five seconds, so the faults under an open panel can go away while it
   * is up: the panel unmounts with them, and an "open" left standing would pop
   * the next listing's faults open under a hand that never asked. */
  useEffect(() => {
    if (footer.kind !== 'faults' && faultsOpen) setFaultsOpen(false);
  }, [footer.kind, faultsOpen]);

  

  const openFault = useCallback((fault: AnswerFileFault) => {
    handedOff.current = true;
    const opened = openDoc(fault.target);
    if (!opened.ok) reportFailure('There was nowhere to open that message.');
  }, [openDoc]);

  const cls = [css.pane, multi && focused ? css.focused : '', span ? css.span : ''].join(' ');
  

  const tabbed = answersLane !== null && !isPublicEdition();

  /* THE PILE, OPENED AND CLOSED. It reads nothing and crosses no boundary: the
   * older filings came down with the same listing the newest one did, so this is
   * a fold over bytes already in hand. */
  const togglePile = useCallback((group: AnswerGroup) => {
    setOpenPiles((was) => {
      if (was[group.key]) {
        const next = { ...was };
        delete next[group.key];
        return next;
      }
      return { ...was, [group.key]: true };
    });
  }, []);

  const tickGroup = cards.tickGroup;
  const tickCurrentGroup = useCallback((key: string) => {
    const group = currentGroup(
      feedRows(useStore.getState().answers), key,
      groupsNow.current.find((candidate) => candidate.key === key),
    );
    if (!group) return false;
    /* An open note leaves with its row (see `leavingOpen`): named before the filing lands, folded after the departure. */
    const open = groupFilings(group).map(rowId).filter((id) => openRowsNow.current[id] === true);
    if (open.length === 0) {
      tickGroup(group);
      return true;
    }
    leavingOpen.current.set(group.key, open);
    tickGroup(group, false);
    return true;
  }, [tickGroup]);

  /* THE PUT BACK: the tick on a filed row, instant, no countdown - undoing is
   * not a thing to arm against. Every filing comes back together, because the
   * group left as one thing and returning a fragment of it would put the list
   * in a state it cannot draw. */
  const unclearGroup = useCallback((group: AnswerGroup) => {
    for (const row of groupFilings(group)) unclearAnswer(row.lane, row.file, rowHost(row));
  }, [unclearAnswer]);

  /* ---- the flash (see FLASH_BELT_MS above for the whole mechanic) ----
   *
   * WHICH MESSAGES ARE MID-FLASH, keyed by the group's own identity so a sweep
   * that brings a fourth filing cannot restart one, and a BELT behind each, so
   * a flash whose animation never ends still files. There is no clock in this
   * pane any more: the flash's length is the stylesheet's, and its end is an
   * event rather than a deadline this file has to keep in step. */
  const [flashing, setFlashing] = useState<Record<string, true>>({});
  const belts = useRef<Map<string, number>>(new Map());
  useEffect(() => () => {
    belts.current.forEach((timer) => window.clearTimeout(timer));
    belts.current.clear();
  }, []);
  /* THE LANDING, AND EXACTLY ONCE. The belt map is the ledger: a key is in it
   * while its flash runs and gone the moment it lands, so the animation's own
   * end and the belt behind it cannot file one message twice. A group the
   * estate no longer lists drops its flash and files nothing: there is nothing
   * left to file. */
  const landFlash = useCallback((key: string) => {
    const belt = belts.current.get(key);
    if (belt === undefined) return;
    window.clearTimeout(belt);
    belts.current.delete(key);
    setFlashing((was) => {
      const next = { ...was };
      delete next[key];
      return next;
    });
    tickCurrentGroup(key);
  }, [tickCurrentGroup]);
  const flash = useCallback((key: string) => {
    /* A SECOND PRESS DURING THE FLASH IS NOT A SECOND FILE. The tick stays
     * where it is for the flash's length rather than swapping for another
     * control, so pressing it again is easy and must be inert. */
    if (belts.current.has(key)) return;
    belts.current.set(key, window.setTimeout(() => landFlash(key), FLASH_BELT_MS));
    setFlashing((was) => ({ ...was, [key]: true }));
  }, [landFlash]);
  

  const sweptOnce = useRef<Set<string>>(new Set());
  const leaveDelivered = useCallback((key: string): boolean => {
    if (!panelLook) return tickCurrentGroup(key);
    if (belts.current.has(key)) return true;
    if (sweptOnce.current.has(key)) return tickCurrentGroup(key);
    sweptOnce.current.add(key);
    flash(key);
    return true;
  }, [panelLook, tickCurrentGroup, flash]);

  const filing = (row: AnswerRowRead, opts: AnswerCardOptions) => (
    <AnswerCard key={rowId(row)} row={row} opts={{ ...opts, routeSurface: 'panel' }} cards={cards} />
  );

  /* SNOOZE ON A CARD: the `s` key on the selected row opens the menu under
   * its head line, for a note still owed. A filed note has nothing to snooze.
   * No button on the row (audit cut 3, 4 Oct 2026): closing the menu puts
   * the keyboard back on the row it came from. */
  const snoozeParts = (group: AnswerGroup, cleared: boolean): Partial<AnswerCardOptions> => {
    if (cleared) return {};
    const back = snoozeOf(snoozes, group, snoozeClock) === 'back';
    const id = rowId(group.head);
    const closeMenu = () => {
      setSnoozing(null);
      [...(keyboardRoot.current?.querySelectorAll<HTMLElement>('[data-inbox-key-row]') ?? [])]
        .find((node) => node.getAttribute('data-inbox-key-row') === id)?.focus({ preventScroll: true });
    };
    return {
      back,
      snoozeKey: group.key,
      snoozeMenu: snoozing === group.key ? (
        <div className={css.snoozeSlot}>
          <SnoozeMenu
            onClose={closeMenu}
            onSnooze={(until) => {
              setSnoozing(null);
              if (isOpenNow(group)) setOpenRows({});
              useStore.getState().snoozeAnswer(group, until);
              keyboardRoot.current?.focus({ preventScroll: true });
            }}
          />
        </div>
      ) : null,
    };
  };

  /* THE CLOSE MARK, drawn at the end of whichever one head row this pane
   * wears: the all messages view's or a lane inbox's. Only while the tab
   * holds another pane, so closing can never empty a tab. */
  const closeButton = multi ? (
    <button
      type="button"
      className={`${css.close} hit-target`}
      aria-label="Close the inbox"
      onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
      onClick={(e) => { e.stopPropagation(); closePane(paneIndex); }}
    >
      <SetGlyph name="ctl-close" size={13} />
    </button>
  ) : null;

  

  const searchField = (
    <span className={css.searchBox}>
    {/* THE SEARCH MARK in the field (tile 4 of the nine screens), the set's own, drawn by the look. */}
    <SetGlyph name="top-search" size={13} className={css.searchMark} />
    <input
      ref={searchRef}
      type="search"
      className={css.searchInput}
      data-answer-search=""
      placeholder={searchWords}
      aria-label={searchWords}
      spellCheck={false}
      autoComplete="off"
      value={search}
      onChange={(event) => setSearch(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && search !== '') {
          event.preventDefault();
          event.stopPropagation();
          setSearch('');
        } else if (event.key === 'Escape' && panelLook && searchOpen) {
          event.preventDefault();
          event.stopPropagation();
          setSearchOpen(false);
          keyboardRoot.current?.focus({ preventScroll: true });
        }
      }}
    />
    </span>
  );

  /* ---------- the inbox panel's own parts (lib/inboxPanelLook) ---------- */
  const searchShown = panelLook && (searchOpen || search !== '');
  const openSearch = (): void => {
    setSearchOpen(true);
    searchRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (searchOpen) searchRef.current?.focus({ preventScroll: true });
  }, [searchOpen]);
  /* DONE AT THE PANEL'S FOOT counts what he has filed: this lane's notes under This lane, every lane's under All lanes. */
  const filedCount = useMemo(() => {
    if (!panelLook) return 0;
    if (answersLane !== null) return laneInboxDone(answers, answerMarks, answersLane);
    return laneAddresses.reduce((sum, address) => sum + laneInboxDone(answers, answerMarks, address), 0);
  }, [panelLook, answers, answerMarks, answersLane, laneAddresses]);
  /* WHERE A ROW STANDS IN THE PANEL: under Waiting on you while it asks him something and is not filed, under Done once
   * filed (only while Done is open), and under Delivered otherwise. A row on its way out keeps its section. */
  const panelPlace = (run: (typeof drawnRows)[number]): 'pinned' | 'waiting' | 'delivered' | 'done' => {
    const item = run.item;
    if (item.kind === 'overnight') {
      return item.groups.some((group) => !groupCleared(answerMarks, group) && rowWaitsOnHim(group.head)) ? 'waiting' : 'delivered';
    }
    if (groupCleared(answerMarks, item.group) && !run.departing) return 'done';
    if (pinOrder.has(pinKey(threadNoteOf(item.group.head)))) return 'pinned';
    return rowWaitsOnHim(item.group.head) ? 'waiting' : 'delivered';
  };
  /* WHERE A PINNED NOTE STANDS: in the order he pinned them (lib/notePin, ask 83673e). */
  const pins = usePinnedNotes();
  const pinsInColumn = useInboxColumnLook();
  const pinOrder = useMemo(() => new Map(pinsInColumn ? pins.map((pin, index) => [pinKey(pin), index]) : []), [pins, pinsInColumn]);
  const pinRank = (run: (typeof drawnRows)[number]): number => (run.item.kind === 'group'
    ? pinOrder.get(pinKey(threadNoteOf(run.item.group.head))) ?? 0 : 0);
  /* A QUESTION IN AN AGENT'S CHAT, AS A ROW OF THIS INBOX (lib/inboxChatAsks; 12 Nov 2026, the folded project's design,
   * section 2): the one waiting list's chat questions that belong to the scope he has open, at the top of Waiting on
   * you. In memory only, never a note: no tick, no mark, no search. */
  const waitingList = useWaitingList();
  const chatAsks = useMemo((): ChatAskItem[] => {
    if (!panelLook || searching) return [];
    const scopeSeat = answersLane === null ? null : seatForAddress(projects, answersLane)?.id ?? null;
    return waitingList.filter(isChatAsk).filter((item) => (answersLane === null
      ? scopeProject === null || item.chat.projectId === scopeProject
      : item.chat.agentId === scopeSeat
        || (item.address.host === answersLane.host && item.address.lane === answersLane.lane)));
  }, [panelLook, searching, answersLane, scopeProject, projects, waitingList]);
  const chatAskNow = Date.now();

  

  const inPanelSections = (runs: typeof drawnRows, drawn: JSX.Element[]): ReactNode => {
    if (!panelLook) return drawn;
    if (answers.kind !== 'read' && runs.length === 0) return null;
    const placed: Record<'pinned' | 'waiting' | 'delivered' | 'done', JSX.Element[]> = { pinned: [], waiting: [], delivered: [], done: [] };
    /* THE PINNED NOTES FIRST, in the order he pinned them, above everything else in the column (ask 83673e). */
    const pinnedRuns: { rank: number; el: JSX.Element }[] = [];
    runs.forEach((run, index) => {
      const place = panelPlace(run);
      if (place === 'pinned') pinnedRuns.push({ rank: pinRank(run), el: drawn[index] });
      else placed[place].push(drawn[index]);
    });
    placed.pinned = pinnedRuns.sort((a, b) => a.rank - b.rank).map((one) => one.el);
    placed.waiting.unshift(...chatAsks.map((item) => <ChatAskRow key={item.key} item={item} panel now={chatAskNow} />));
    

    const nothingAtAll = placed.waiting.length === 0 && placed.delivered.length === 0 && placed.pinned.length === 0 && !searching;
    /* UNDER UNREAD ONLY a list that holds only read notes says so in its own line, never that nothing is there. */
    const hidesAny = unreadHidden.waiting + unreadHidden.delivered > 0;
    const nothingWords = hidesAny
      ? (laneView ? PANEL_WORDS.nothingUnreadLane : PANEL_WORDS.nothingUnread)
      : (laneView ? PANEL_WORDS.nothingLane : PANEL_WORDS.nothingAll);
    const section = (key: 'pinned' | 'waiting' | 'delivered' | 'done', head: string, empty: string | null): ReactNode => {
      const rows = placed[key];
      if (rows.length === 0 && (searching || key === 'pinned')) return null;
      const hides = key === 'done' || key === 'pinned' ? 0 : unreadHidden[key];
      return (
        <section key={key} className={look.section} data-inbox-panel-section={key}
          data-inbox-panel-hides={hides > 0 ? String(hides) : undefined}
          aria-label={rows.length > 0 || empty !== null ? head : undefined}>
          {rows.length > 0 && <h3 className={look.sectionHead}>{head}</h3>}
          {rows.length > 0 ? rows : empty !== null && <p className={look.empty} data-inbox-panel-empty={key}>{empty}</p>}
        </section>
      );
    };
    return (
      <>
        {section('pinned', PANEL_WORDS.pinned, null)}
        {section('waiting', PANEL_WORDS.waiting, nothingAtAll ? nothingWords : null)}
        {section('delivered', PANEL_WORDS.delivered, null)}
        {archiveOpen && section('done', PANEL_WORDS.done, PANEL_WORDS.nothingDone)}
      </>
    );
  };

  return (
    <>
    {/* WHAT HE HAS HAD IN FRONT OF HIM (option A, 11 Oct 2026): this inbox
        records the keys its new dots stand on only while it is the tab he is
        on in the seat he is on. See AnswersBadge.tsx `InboxSeenWhileInView`. */}
    <InboxSeenWhileInView paneIndex={paneIndex} scope={answersLane} />
    {
}
    {inPlace.viewPane && (
      <DocPane
        key="inbox-view"
        pane={inPlace.viewPane}
        paneIndex={paneIndex}
        multi={multi}
        focused={focused}
        span={span}
        back={{ onBack: backToInbox }}
      />
    )}
    <section
      {...keyboard.props}
      className={`${cls} ${keyboard.className}${panelLook ? ` ${look.pane}` : ''}`}
      data-closed-card
      data-inbox-panel-keys={panelLook && panelKeys ? '' : undefined}
      data-answers-in-place={inPlace.viewPane ? 'viewing' : undefined}
      aria-label={scopeLane === null ? undefined : `${scopeWords} inbox`}
      style={inPlace.viewPane ? { display: 'none' } : undefined}
      onMouseDown={() => focusPane(paneIndex)}
      onFocusCapture={(event) => {
        if (!focused) focusPane(paneIndex);
        if (panelLook) setPanelKeys(true);
        keyboard.capture(event);
        inPlace.onFocusCapture(event);
      }}
      onBlurCapture={(event) => {
        if (!panelLook) return;
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setPanelKeys(false);
      }}
      onKeyDown={(event) => {
        if (!panelLook || event.key !== '/' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
        const target = event.target;
        if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
        event.preventDefault();
        openSearch();
      }}
      onClickCapture={(event) => { keyboard.capture(event); inPlace.onFocusCapture(event); }}
    >
      {keyboard.help}
      {/* THE TWO SCOPES (the stage prototype, change d): This lane and All lanes, over the head. */}
      {scopeKeys && <InboxScope scope={answersLane} />}
      {panelLook ? (
        <>
          {/* THE REPORTS KEY, IN THE COLUMN'S HEAD (audit F2, 21 Nov 2026): the notes the app reads as reports on his own
              order (his ruling of 21 Aug: no count, no dot, no sound, no banner) had no way in once the column drew no
              drawers. The key says what the old pane's says and how many there are; it stays while open so it can be shut. */}
          {(reports > 0 || reportsOpen) && (
            <div className={look.reportsRow} data-inbox-panel-reports="">
              <button
                type="button"
                className={`mono ${look.reportsKey} ${reportsOpen ? look.reportsKeyOn : ''}`}
                aria-pressed={reportsOpen}
                data-answer-reports=""
                data-tip={tip(reportsOpen
                  ? 'Hide the progress reports and show messages only'
                  : 'Show the lanes reporting on work you asked for')}
                onClick={() => setReportsOpen((was) => !was)}
              >
                REPORTS
                <span data-answer-reports-count="">{reports}</span>
              </button>
            </div>
          )}
          {searchShown ? (
            <div className={look.searchRow} data-inbox-panel-search="">{searchField}</div>
          ) : null}
        </>
      ) : laneView ? (
        

        <div className={css.laneHead} data-answer-lane-header="" data-answers-scope={scopeKey}>
          {tabbed && answersLane !== null && (
            <InboxTabs address={answersLane} done={{ open: archiveOpen, onToggle: () => setArchiveOpen((was) => !was) }} />
          )}
          <div className={css.laneFind}>
            {searchField}
            {
}
            <button
              type="button"
              className={`${css.laneArchive} ${archiveOpen ? css.laneArchiveOn : ''}`}
              data-answer-lane-archive=""
              aria-pressed={archiveOpen}
              aria-label={archiveOpen ? "Hide this agent's archived messages" : "Show this agent's archived messages"}
              data-tip={tip(archiveOpen ? "Hide this agent's archived messages" : "Show this agent's archived messages")}
              onClick={() => setArchiveOpen((was) => !was)}
            >
              {/* The set's archive mark (tile 4 of the nine screens). */}
              <SetGlyph name="ctl-archive" size={14} />
            </button>
          </div>
          {closeButton}
        </div>
      ) : (
        

        <div className={css.laneHead} data-answer-all-header="" data-answers-scope={scopeKey}>
          <InboxCount count={unread} />
          {(projectsToday.length > 0 || reports > 0 || snoozedGroups.length > 0) && (
            <div className={css.headStrip} data-answer-head-strip="">
              {
}
              {projectsToday.length > 0 && (
                <div className={css.filters} data-answer-project-filters="">
                  <button
                    type="button"
                    className={`mono ${css.filter} ${projectFilter === null ? css.filterOn : ''}`}
                    aria-pressed={projectFilter === null}
                    data-answer-project-chip="ALL"
                    onClick={() => { setProjectFilter(null); setAnswersLane(null); }}
                  >
                    ALL
                  </button>
                  {projectsToday.map(({ id, name, count }) => (
                    <button
                      key={id}
                      type="button"
                      className={`mono ${css.filter}${projectFilter === id ? ` ${css.filterOn}` : ''}${count === 0 ? ` ${css.filterQuiet}` : ''}`}
                      aria-pressed={projectFilter === id}
                      data-answer-project-chip={id}
                      data-tip={tip(projectFilter === id
                        ? 'Show every project'
                        : count === 0
                          ? `Nothing filed today; show ${name} and its agents`
                          : `Show ${name} and its agents`)}
                      onClick={() => setProjectFilter(projectFilter === id ? null : id)}
                    >
                      {name}<span className={css.filterCount}>{count}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* THE PROJECT'S OWN AGENTS, and only while he has that project
                  open. The pills are a project strip until he presses one, and
                  then they are that project's seats too, which is the
                  sidebar's own shape. A seat with nothing filed today is not
                  drawn here either. */}
              {projectFilter !== null && projectLanes.length > 0 && (
                <div className={css.filters} data-answer-lane-filters={projectFilter}>
                  {projectLanes.map(({ address, count }) => (
                    <button
                      key={laneAddressKey(address)}
                      type="button"
                      className={`mono ${css.filter}${count === 0 ? ` ${css.filterQuiet}` : ''}`}
                      aria-pressed={false}
                      data-answer-lane-chip={address.lane}
                      data-answer-lane-host={address.host || undefined}
                      data-tip={tip(count === 0 ? 'nothing filed today' : undefined)}
                      onClick={() => setAnswersLane(address)}
                    >
                      {laneNames.name(address.lane, address.host)}<span className={css.filterCount}>{count}</span>
                    </button>
                  ))}
                </div>
              )}

              {(reports > 0 || snoozedGroups.length > 0) && (
                <div className={css.drawers}>
                  {
}
                  {reports > 0 && (
                    <button
                      type="button"
                      className={`mono ${css.archive} ${reportsOpen ? css.archiveOn : ''}`}
                      aria-pressed={reportsOpen}
                      data-answer-reports=""
                      data-tip={tip(reportsOpen
                        ? 'Hide the progress reports and show messages only'
                        : 'Show the lanes reporting on work you asked for')}
                      onClick={() => setReportsOpen((was) => !was)}
                    >
                      REPORTS
                    </button>
                  )}
                  {/* SNOOZED, on the drawers' own terms: it exists only while
                      something is snoozed, and it counts nothing at him. Open, it
                      lists every snoozed note with when it comes back. */}
                  {snoozedGroups.length > 0 && (
                    <button
                      type="button"
                      className={`mono ${css.archive} ${snoozedOpen ? css.archiveOn : ''}`}
                      aria-pressed={snoozedOpen}
                      data-answer-snoozed=""
                      data-tip={tip(snoozedOpen
                        ? 'Hide the messages you have snoozed'
                        : 'Show the messages you have snoozed and when each comes back')}
                      onClick={() => setSnoozedOpen((was) => !was)}
                    >
                      SNOOZED
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <div className={css.laneFind}>
            {searchField}
            {/* THE ARCHIVE, AS THE LANE'S ONE LITTLE ICON, in its dress and
                with its words less "this lane's": this view is every lane's.
                Always pressable, for the lane's reason. */}
            <button
              type="button"
              className={`${css.laneArchive} ${archiveOpen ? css.laneArchiveOn : ''}`}
              data-answer-archive=""
              aria-pressed={archiveOpen}
              aria-label={archiveOpen ? 'Hide the archived messages' : 'Show the archived messages'}
              data-tip={tip(archiveOpen ? 'Hide the archived messages' : 'Show the archived messages')}
              onClick={() => setArchiveOpen((was) => !was)}
            >
              <SetGlyph name="ctl-archive" size={14} />
            </button>
          </div>
          {closeButton}
        </div>
      )}

      <div className={css.body}>
        {/* BOTH INBOXES DRAW THEIR CONTROLS IN THEIR ONE HEAD ROW above (audit
            cut 10 for a lane, ship W for the all messages view), so the body
            is the list and its foot. */}

        {/* NEWEST FIRST, and the order is the ESTATE'S: the core lists by the
            filesystem's own mtime, which the answers convention never edits, so
            filing order is the order. Nothing here re-sorts, because a sort over
            a stamp an agent typed would be this app second-guessing the one
            authority that cannot be typed wrong. */}
        <div className={css.rows} ref={rowsRef} onScroll={inPlace.onScroll} data-answer-rows="">
            {snoozedOpen && !laneView && snoozedGroups.length > 0 && (
              <div className={css.snoozedList} data-answer-snoozed-list="">
                <SnoozedList
                  rows={snoozedGroups.map((group) => ({
                    key: group.key, headline: rowQuestionLine(group.head) ?? rowAnswerHeadline(group.head), until: snoozes[group.key].until,
                  }))}
                  now={Date.now()}
                  onUnsnooze={(key) => useStore.getState().unsnoozeAnswer(key)}
                />
              </div>
            )}
            {inPanelSections(drawnRows, drawnRows.map((run) => {
              /* A FOLD OF ONE NOTE IS THAT NOTE (anti example 2: one row per thing): in the panel it is drawn as the
               * note's own row, never as a row that only opens onto one other. */
              const item: typeof run.item = panelLook && run.item.kind === 'overnight' && run.item.groups.length === 1
                ? { kind: 'group', key: run.item.groups[0]!.key, group: run.item.groups[0]! }
                : run.item;
              if (item.kind === 'overnight') {
                const opened = openOvernight[item.key] === true;
                const lane = item.address.lane;
                const laneWord = panelLook ? laneNames.withProject(lane, item.address.host) : laneNames.words(lane, item.address.host);
                const notes = `note${item.groups.length === 1 ? '' : 's'}`;
                /* In the panel, the count first and the lane by its own name ("2 overnight notes from Lead, SIMUX"), and no
                 * name at all on This lane, where the lane is the one in front. */
                const heading = item.bundle === 'updates'
                  ? bundleHeading(item.groups.length, laneView ? null : laneWord)
                  : !panelLook
                    ? `Overnight from ${laneWord}, ${item.groups.length} ${notes}`
                    : laneView ? `${item.groups.length} overnight ${notes}` : `${item.groups.length} overnight ${notes} from ${laneWord}`;
                return (
                  <div
                    key={run.key}
                    className={run.departing ? `${css.group} ${DEPARTING_CLASS}` : css.group}
                    data-answer-overnight={lane}
                    data-answer-overnight-count={String(item.groups.length)}
                    data-answer-bundle={item.bundle}
                    aria-expanded={opened}
                    {...(run.departing ? departingProps(() => shownRun.settle(run.key)) : null)}
                  >
                    {/* IN THE PANEL THE FOLD IS ONE ROW LIKE ANY OTHER (anti example 2: one row per thing, never a heading
                        over the rows that follow): the same press and columns, a chevron in the glyph's place, and its
                        notes inset under it on the clay rule only while it is open. */}
                    <div className={panelLook ? look.row : `${css.row} ${css.card} ${opened ? css.rowOpen : ''}`}>
                      <div className={panelLook ? look.summary : css.summary}>
                        <button
                          type="button"
                          className={panelLook ? look.press : css.disclose}
                          data-answer-overnight-press={lane}
                          id={overnightFoldId('panel', item.bundle === 'updates' ? `${lane}-updates` : lane)}
                          aria-expanded={opened}
                          aria-label={item.bundle === 'updates'
                            ? `${opened ? 'Hide' : 'Show'} ${bundleHeading(item.groups.length, laneWord)}.`
                            : `${opened ? 'Hide' : 'Show'} ${item.groups.length} overnight note${item.groups.length === 1 ? '' : 's'} from ${laneWord}.`}
                          onClick={() => setOpenOvernight((was) => {
                            if (!was[item.key]) return { ...was, [item.key]: true };
                            const next = { ...was };
                            delete next[item.key];
                            return next;
                          })}
                        >
                          {panelLook ? (
                            <>
                              <span className={look.dot} aria-hidden="true" />
                              <span className={`${look.glyph} ${look.foldMark}`} data-open={opened ? '' : undefined} aria-hidden="true">
                                <SetGlyph name="compose-chevron" size={12} />
                              </span>
                              <span className={look.words}>
                                <span className={look.title}>{heading}</span>
                              </span>
                            </>
                          ) : (
                            <>
                              <span className={css.arrow} aria-hidden="true">›</span>
                              <span className={css.question}>{heading}</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                    {opened && (
                      <div className={panelLook ? look.groupNotes : css.pile} data-answer-overnight-notes={lane}>
                        {item.groups.map((group) => {
                          const headId = rowId(group.head);
                          const more = group.repeats.length;
                          const pileOpen = openPiles[group.key] === true;
                          const cleared = groupCleared(answerMarks, group);
                          const kindReport = !notifies(group);
                          const card = !cleared && !kindReport;
                          const isFlashing = flashing[group.key] === true;
                          return (
                            <div key={group.key} className={css.group} data-answer-group={headId}>
                              {filing(group.head, {
                                ...snoozeParts(group, cleared || run.departing),
                                read: cleared,
                                card,
                                report: kindReport,
                                showLane: false,
                                flashing: isFlashing,
                                onFlashEnd: () => landFlash(group.key),
                                onTick: () => (cleared ? unclearGroup(group) : flash(group.key)),
                                onDelivered: () => leaveDelivered(group.key),
                                tickTip: more > 0
                                  ? 'File this message, every filing of it. It waits in ARCHIVE, untouched on the estate.'
                                  : 'File this one. It waits in ARCHIVE, untouched on the estate.',
                                tickWhat: more > 0
                                  ? `File the message from ${laneWord}, all ${more + 1} filings of it: ${group.head.question}`
                                  : `File the message from ${laneWord}: ${group.head.question}`,
                                more: !panelLook && more > 0 ? (
                                  <button
                                    type="button"
                                    className={`mono ${css.more} ${pileOpen ? css.moreOn : ''}`}
                                    data-answer-more={headId}
                                    aria-expanded={pileOpen}
                                    aria-label={`${pileOpen ? 'Hide' : 'Show'} ${more} earlier filing${more === 1 ? '' : 's'} of this message from ${laneWord}`}
                                    data-tip={tip(`This message was filed ${more + 1} times. This row is the newest.`)}
                                    onClick={() => togglePile(group)}
                                  >
                                    {`${more} MORE`}
                                  </button>
                                ) : null,
                                /* IN THE PANEL THE EARLIER VERSIONS LIVE INSIDE THE OPEN ROW (anti example 2): no chip, no stack. */
                                earlier: panelLook && more > 0 ? (
                                  <EarlierFilings count={more} open={pileOpen} onToggle={() => togglePile(group)} rowKey={headId}>
                                    {group.repeats.map((row) => filing(row, {
                                      read: isRead(answerMarks, row),
                                      card,
                                      report: kindReport,
                                      showLane: false,
                                      onTick: null,
                                      onDelivered: () => leaveDelivered(group.key),
                                      repeat: true,
                                    }))}
                                  </EarlierFilings>
                                ) : null,
                              })}
                              {!panelLook && more > 0 && pileOpen && (
                                <div className={css.pile} data-answer-pile={headId}>
                                  <p className={css.pileNote}>
                                    {`${laneWord} filed this message ${more + 1} times. The newest is above; these are the earlier ones.`}
                                  </p>
                                  {group.repeats.map((row) => filing(row, {
                                    read: isRead(answerMarks, row),
                                    card,
                                    report: kindReport,
                                    showLane: false,
                                    onTick: null,
                                    onDelivered: () => leaveDelivered(group.key),
                                    repeat: true,
                                  }))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }
              const group = item.group;
              const headId = rowId(group.head);
              const more = group.repeats.length;
              const pileOpen = openPiles[group.key] === true;
              /* WHAT THE ROW WEARS is the page's card law: an answer still
               * OWED - unfiled, or mid-countdown, or departing on its exit -
               * is the raised card, a filed one is the bare line, and a
               * report is never raised at all, because a lane talking about
               * an order is not something owed to him. A departing ghost
               * keeps the card it left as, so the exit animates the thing he
               * ticked and never a row that flashed read first. */
              const cleared = groupCleared(answerMarks, group);
              const kindReport = !notifies(group);
              const card = (run.departing || !cleared) && !kindReport;
              /* A ROW MID-FLASH IS STILL AN UNREAD CARD, the page's own law
               * for the armed row and true for the same reason: it has not
               * been filed yet, and dressing it as filed would answer the
               * question the flash is still asking. */
              const isFlashing = flashing[group.key] === true;
              return (
                <div
                  key={run.key}
                  className={run.departing ? `${css.group} ${DEPARTING_CLASS}` : css.group}
                  data-answer-group={headId}
                  data-answer-held={heldHeights[group.key] !== undefined ? '' : undefined}
                  style={heldHeights[group.key] !== undefined ? { height: heldHeights[group.key], boxSizing: 'border-box' } : undefined}
                  {...(run.departing ? departingProps(() => shownRun.settle(run.key)) : null)}
                >
                  {filing(group.head, {
                    ...snoozeParts(group, cleared || run.departing),
                    onAnswerHold: (holding: boolean) => holdGroup(group.key, headId, holding),
                    read: cleared,
                    card,
                    report: kindReport,
                    showLane: answersLane === null && laneAddresses.length > 1,
                    filed: (searching || archiveOpen) && laneView && groupFinished(answerMarks, group, struck),
                    flashing: isFlashing,
                    onFlashEnd: () => landFlash(group.key),
                    /* THE TICK FILES an owed message, the whole group of it,
                     * behind the flash; and PUTS a filed one back, instantly,
                     * because undoing was never the thing to make him wait
                     * for. */
                    onTick: () => (cleared ? unclearGroup(group) : flash(group.key)),
                    onDelivered: () => leaveDelivered(group.key),
                    tickTip: cleared
                      ? 'Put this back. The note itself is untouched on the estate.'
                      : more > 0
                        ? 'File this message, every filing of it. It waits in ARCHIVE, untouched on the estate.'
                        : 'File this one. It waits in ARCHIVE, untouched on the estate.',
                    tickWhat: cleared
                      ? `Put the message from ${headWords(group.head)} back: ${group.head.question}`
                      : more > 0
                        ? `File the message from ${headWords(group.head)}, all ${more + 1} filings of it: ${group.head.question}`
                        : `File the message from ${headWords(group.head)}: ${group.head.question}`,
                    /* THE PILE IS DECLARED ON THE ROW, ALWAYS, when there is
                     * one. A collapse that said nothing would be this surface
                     * quietly choosing which filing he gets to see. */
                    more: !panelLook && more > 0 ? (
                      <button
                        type="button"
                        className={`mono ${css.more} ${pileOpen ? css.moreOn : ''}`}
                        data-answer-more={headId}
                        aria-expanded={pileOpen}
                        aria-label={`${pileOpen ? 'Hide' : 'Show'} ${more} earlier filing${more === 1 ? '' : 's'} of this message from ${headWords(group.head)}`}
                        data-tip={tip(`This message was filed ${more + 1} times. This row is the newest.`)}
                        onClick={() => togglePile(group)}
                      >
                        {`${more} MORE`}
                      </button>
                    ) : null,
                    /* IN THE PANEL THE EARLIER VERSIONS LIVE INSIDE THE OPEN ROW (anti example 2): no chip, no stack. */
                    earlier: panelLook && more > 0 ? (
                      <EarlierFilings count={more} open={pileOpen} onToggle={() => togglePile(group)} rowKey={headId}>
                        {group.repeats.map((row) => filing(row, {
                          read: isRead(answerMarks, row),
                          /* An earlier filing hangs under its head and wears the
                           * head's own state: the pile is one answer. */
                          card,
                          report: kindReport,
                          showLane: answersLane === null && laneAddresses.length > 1,
                          /* NO TICK DOWN HERE. One answer clears as one thing, and
                           * a second tick that cleared a fragment of it would put
                           * the group in a state the list cannot draw. */
                          onTick: null,
                          onDelivered: () => leaveDelivered(group.key),
                          repeat: true,
                        }))}
                      </EarlierFilings>
                    ) : null,
                  })}
                  {!panelLook && more > 0 && pileOpen && (
                    <div className={css.pile} data-answer-pile={headId}>
                      {/* PLAIN WORDS FOR WHAT HAPPENED, because a pile is
                          usually a lane being told its note was the wrong shape
                          and obeying. Each earlier filing keeps its own stamp,
                          its own body and its own door to the file. */}
                      <p className={css.pileNote}>
                        {`${headWords(group.head)} filed this message ${more + 1} times. The newest is above; these are the earlier ones.`}
                      </p>
                      {group.repeats.map((row) => filing(row, {
                        read: isRead(answerMarks, row),
                        /* An earlier filing hangs under its head and wears the
                         * head's own state: the pile is one answer. */
                        card,
                        report: kindReport,
                        showLane: answersLane === null && laneAddresses.length > 1,
                        /* NO TICK DOWN HERE. One answer clears as one thing, and
                         * a second tick that cleared a fragment of it would put
                         * the group in a state the list cannot draw. */
                        onTick: null,
                        onDelivered: () => leaveDelivered(group.key),
                        repeat: true,
                      }))}
                    </div>
                  )}
                </div>
              );
            }))}
            {/* THE EMPTY LIST SAYS WHY, in the page's own sentences, and only
                when the estate actually ANSWERED: a feed that could not reach
                the tree keeps its named absence in the footer instead, because
                "all caught up" must never dress a failure. */}
            {/* THE ARCHIVE, OPEN AND EMPTY, says so under what is still on the
                list, so an open drawer is never read as one that failed. Both
                inboxes since ship W: the all messages view's icon is always
                pressable now too, and counts the archived lanes' notes below. */}
            {!panelLook && archiveOpen && !searching && shownRun.rows.length > 0 && answers.kind === 'read'
              && ![...shown, ...shownAway].some((group) => groupFinished(answerMarks, group, struck)) && (
              <p className={css.state} data-answer-archive-empty="">Nothing put away yet.</p>
            )}
            {/* A DRAWER OR A SEARCH SPEAKS FOR THE WHOLE PAGE, archived lanes
                included, so its empty sentence waits for both lists. Round 705
                on the hub, 29 Sep: ARCHIVE open read "Nothing put away yet."
                over the ARCHIVED LANES group holding the one note he had put
                away. The inbox's own "All caught up." keeps its old reading:
                an archived lane does not reach him, by his ruling of 25 Aug. */}
            {/* THE ASKS THE SEARCH FOUND, after the messages it found, one row
                each (lib/askSearch). Outside the departures and the keyboard's
                rows: an ask is not a note to tick or file. */}
            {askRows.map((row) => <AskResult key={row.key} row={row} />)}
            {shownRun.rows.length === 0 && askRows.length === 0 && answers.kind === 'read'
              && !(panelLook && !searching && !reportsOpen)
              && !(shownAway.length > 0 && (searching || archiveOpen || reportsOpen)) && (
              <p className={panelLook ? look.empty : css.state} data-answer-empty="">
                {searching
                  ? (asksKept ? `No message or ask matches “${search.trim()}”.` : `No message matches “${search.trim()}”.`)
                  : archiveOpen
                    ? 'Nothing put away yet.'
                    : reportsOpen
                      ? 'No reports to show right now.'
                      : 'All caught up.'}
              </p>
            )}

            {
}
            {listWhole && shownAway.length > 0 && (
              <div className={css.away} data-answer-away-lanes={String(shownAway.length)}>
                <p className={`mono ${css.awayHead}`}>Archived agents</p>
                {shownAway.map((group) => {
                  const headId = rowId(group.head);
                  const more = group.repeats.length;
                  const pileOpen = openPiles[group.key] === true;
                  const cleared = groupCleared(answerMarks, group);
                  return (
                    <div key={group.key} className={css.group} data-answer-group={headId}>
                      {filing(group.head, {
                        read: cleared,
                        

                        card: false,
                        away: true,
                        /* The lane word always shows here, whatever the main
                           list is doing: the heading says these are archived
                           lanes and the row has to say WHICH. */
                        showLane: true,
                        onTick: () => (cleared ? unclearGroup(group) : flash(group.key)),
                        onDelivered: () => leaveDelivered(group.key),
                        tickTip: cleared
                          ? 'Put this back. The note itself is untouched on the estate.'
                          : 'File this one. It waits in ARCHIVE, untouched on the estate.',
                        tickWhat: cleared
                          ? `Put the message from ${headWords(group.head)} back: ${group.head.question}`
                          : `File the message from ${headWords(group.head)}: ${group.head.question}`,
                        more: !panelLook && more > 0 ? (
                          <button
                            type="button"
                            className={`mono ${css.more} ${pileOpen ? css.moreOn : ''}`}
                            data-answer-more={headId}
                            aria-expanded={pileOpen}
                            aria-label={`${pileOpen ? 'Hide' : 'Show'} ${more} earlier filing${more === 1 ? '' : 's'} of this message from ${headWords(group.head)}`}
                            data-tip={tip(`This message was filed ${more + 1} times. This row is the newest.`)}
                            onClick={() => togglePile(group)}
                          >
                            {`${more} MORE`}
                          </button>
                        ) : null,
                        /* IN THE PANEL THE EARLIER VERSIONS LIVE INSIDE THE OPEN ROW (anti example 2): no chip, no stack. */
                        earlier: panelLook && more > 0 ? (
                          <EarlierFilings count={more} open={pileOpen} onToggle={() => togglePile(group)} rowKey={headId}>
                            {group.repeats.map((row) => filing(row, {
                              read: isRead(answerMarks, row),
                              card: false,
                              away: true,
                              showLane: true,
                              onTick: null,
                              onDelivered: () => leaveDelivered(group.key),
                              repeat: true,
                            }))}
                          </EarlierFilings>
                        ) : null,
                      })}
                      {!panelLook && more > 0 && pileOpen && (
                        <div className={css.pile} data-answer-pile={headId}>
                          <p className={css.pileNote}>
                            {`${headWords(group.head)} filed this message ${more + 1} times. The newest is above; these are the earlier ones.`}
                          </p>
                          {group.repeats.map((row) => filing(row, {
                            read: isRead(answerMarks, row),
                            card: false,
                            away: true,
                            showLane: true,
                            onTick: null,
                            onDelivered: () => leaveDelivered(group.key),
                            repeat: true,
                          }))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
        </div>

        {
}
        {footer.kind !== 'none' && (
          <footer className={css.footer} ref={strip}>
            {footer.kind === 'sentence' ? (
              <p className={css.footerLine}>{footer.text}</p>
            ) : (
              <>
              {footer.lastRead !== undefined && (
                <p className={css.footerLine}>{footer.lastRead}</p>
              )}
              <FaultMark
                reason={markRead?.heading ?? ''}
                hint={markRead?.count === 1 && !markRead.countMore
                  ? 'Press to see it.'
                  : 'Press to see them.'}
                count={markRead?.count}
                countMore={markRead?.countMore}
                onPress={() => {
                  if (faultsOpen) closeFaults();
                  else setFaultsOpen(true);
                }}
                expanded={faultsOpen}
                tip={tip}
                where="inbox"
              />
              </>
            )}
          </footer>
        )}
        {
}
        {panelLook && (
          <footer className={look.foot} data-inbox-panel-foot="">
            <button
              type="button"
              className={look.footKey}
              aria-pressed={archiveOpen}
              aria-label={`${archiveOpen ? 'Hide' : 'Show'} ${filedCount === 1 ? '1 filed note' : `${filedCount} filed notes`}`}
              data-inbox-done={String(filedCount)}
              onClick={() => setArchiveOpen((was) => !was)}
            >
              {PANEL_WORDS.done}
              <span className={`mono ${look.footCount}`}>{filedCount}</span>
            </button>
            {
}
            {unreadKey && (
              <button
                type="button"
                className={`${look.footKey} ${look.footPush}`}
                aria-pressed={unreadKept}
                aria-label={PANEL_WORDS.unreadLabel}
                data-tip={tip(unreadKept ? PANEL_WORDS.unreadAll : PANEL_WORDS.unreadOnly)}
                data-inbox-unread-only={unreadKept ? 'on' : 'off'}
                onClick={() => { keepUnreadOnly(!unreadKept); }}
              >
                <span className={look.footDot} aria-hidden="true" />
                {PANEL_WORDS.unread}
              </button>
            )}
            <button
              type="button"
              className={look.footKey}
              aria-expanded={searchShown}
              aria-label={PANEL_WORDS.searchLabel}
              aria-keyshortcuts="/"
              data-inbox-panel-search-key=""
              onClick={() => {
                if (searchShown && search === '') {
                  setSearchOpen(false);
                  return;
                }
                openSearch();
              }}
            >
              {PANEL_WORDS.search}
              <kbd className={`mono ${look.kcap}`} aria-hidden="true">/</kbd>
            </button>
          </footer>
        )}
        {faultsOpen && footer.kind === 'faults' && (
          <FaultList
            faults={footer.faults}
            onOpen={openFault}
            onClear={clearAnswerFault}
            onClearAll={clearAnswerFaults}
            onClose={closeFaults}
            anchor={faultMark()}
          />
        )}
      </div>
    </section>
    </>
  );
}

/* MEMOISED AT THE PANE'S OWN EDGE (perf round 1, 2026-09-24). The pane takes
 * four primitives and reads everything else from the store itself, so a render
 * of the stage above it carries nothing it needs. Before this, every presence
 * tick, attention mark or composer focus that re-rendered the console above
 * re-rendered every card in the inbox too: measured at 189 cards and 189 snooze
 * buttons for ONE presence tick with 300 notes filed, about 50 ms in jsdom,
 * every thirty seconds while he reads. tests/perfRenders.test.tsx pins it. */
export default memo(AnswersPane);
