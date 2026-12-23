

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Agent, Project } from '../../types/estate';
import { useStore } from '../../store/useStore';
import type { AskItem } from '../../lib/ask';
import { askGeneration } from '../../lib/askMemory';
import { feedRows, groupKey, noteRowOf, rowAnswerHeadline, rowHost, rowId, type AnswerRowRead } from '../../lib/answers';
import { chatEchoesFor, useChatEchoVersion } from '../../lib/chatEcho';
import { focusComposer, releaseComposerStandIn, trackComposerStandIn } from '../../lib/composer';
import { seatForAddress } from '../../lib/laneMap';
import { secondWord, useLaneNames } from '../../lib/laneNames';
import { waitingInTerminal, type LaneChatModel } from '../../lib/laneChat';
import { projectHost } from '../../lib/lanes';
import { useLivePage, type LivePageState } from '../../lib/livePage';
import {
  notePageVersion, noteSay, PAGE_CHAT_WORDS, pageChatFoot, pageChatLines, type PageChatFoot, type PageChatLine, type PageVersion,
} from '../../lib/pageChat';
import { keepPageChatDraft, pageChatFold, pageChatKey, seePageChat, usePageChatFold } from '../../lib/pageChatFold';
import { leaveProtoStage, useDesignItem, useProtoSheetUp } from '../../lib/protoStage';
import { lanePane } from '../../lib/reply';
import { takeNoteOffStage, takeNoteOffWhereItStands, type StageNote } from '../../lib/stageNote';
import {
  heardThreadTalk, heardThreadTurns, rawAnswers, threadKey, threadSent, threadWatchMounted, useThreadsWatched, type ThreadNote,
} from '../../lib/noteThread';
import Plate from '../avatar/Plate';
import SetGlyph from '../avatar/SetGlyph';
import { useTip } from '../../lib/tips';
import { useMediaDoor } from '../inbox/GalleryQuestion';
import type { ReplyTarget } from '../inbox/AskCard';
import { LiveWords, useLaneDisplayName, type LivePageDoor } from '../media/LivePage';
import { rowTitle } from '../../lib/inboxPanelLook';
import { PointTags } from '../media/PagePoints';
import { dayTime } from '../simple/chatTime';
import {
  CHAT_WORDS, focusPressed, LiveLine, PictureView, Say, THINKING_AHEAD_MS, useSimpleChatSource, WaitingLine,
} from '../simple/LaneChat';
import type { ChatPicture } from '../../lib/laneChat';
import laneCss from '../simple/LaneChat.module.css';
import scopeCss from './InboxScope.module.css';
import css from './PageChat.module.css';

/** THE NEW VERSIONS SEEN for one note, as the page the stage runs swaps (lib/pageChat `notePageVersion`). */
function usePageVersions(key: string, sha: string, written: number | null): readonly PageVersion[] {
  /* A page with no sha yet (or none at all) is no version: it is never taken for the one the window opened on, so the
   * first real sha is that one, not a new version. */
  const [versions, setVersions] = useState<readonly PageVersion[]>(() => (sha === '' ? NO_VERSIONS : notePageVersion(key, sha, written ?? Date.now())));
  useEffect(() => {
    setVersions(sha === '' ? NO_VERSIONS : notePageVersion(key, sha, written ?? Date.now()));
  }, [key, sha, written]);
  return versions;
}

/** The newest of the lane's own lines: what lights the tab when it is new to him (lib/pageChatFold `seen`). */
export function newestSay(lines: readonly PageChatLine[]): string | null {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i]!.kind === 'say') return lines[i]!.key;
  }
  return null;
}

export interface PageChatRead {
  /** The chat's lines, the note first. */
  lines: PageChatLine[];
  /** The lane's transcript has been read, so the lines are the whole of the talk so far. */
  ready: boolean;
  /** The note's inbox row, held after it leaves the inbox; null for a note never found. */
  row: AnswerRowRead | null;
  door: LivePageDoor;
  live: LivePageState;
  /** The lane's name as he knows it. */
  lane: string;
   
  foot: PageChatFoot | null;
}

/** WHAT THE LANE HAS SAID, as its own chat reads it (lib/laneChatFollow, so no second follower is started): its name as
 *  he knows it, its chat's model once its transcript is read, and his sends the transcript has not caught up with. Read
 *  by both faces of the chat. */
function useLaneTalk(project: Project, agent: Agent): {
  lane: string;
  model: LaneChatModel | null;
  lastLineAt: number | null;
  echoes: ReturnType<typeof chatEchoesFor>;
} {
  const host = projectHost(project);
  const namer = useLaneNames();
  const lane = namer.name(agent.workspace, agent.name, host);
  const source = useSimpleChatSource(project, agent);
  useChatEchoVersion();
  const read = source.kind === 'chat' && source.read?.kind === 'ready' ? source.read : null;
  /* Read fresh on every draw: the echoes are a new list at each wake of their version, and the walk is short. */
  const echoes = chatEchoesFor(host, agent.workspace);
  return { lane, model: read === null ? null : read.model, lastLineAt: read === null ? null : read.lastLineAt, echoes };
}



function useChatFoot(lines: readonly PageChatLine[], model: LaneChatModel | null, lastLineAt: number | null, agent: Agent): PageChatFoot | null {
  const now = Date.now();
  const waiting = model !== null && waitingInTerminal({
    asking: false, pressable: false, status: agent.status, model, lastLineAt, now,
  });
  const foot = pageChatFoot({ lines, model, waiting, now, aheadMs: THINKING_AHEAD_MS });
  const footUp = foot !== null;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!footUp) return undefined;
    const timer = window.setInterval(() => tick((n) => n + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [footUp]);
  return foot;
}

/** THE NOTE'S ROW, the one last found held, so a note that leaves the inbox while it is open still opens its chat. */
function useHeldRow(note: Pick<StageNote, 'host' | 'lane' | 'file'>): AnswerRowRead | null {
  const found = useStore((s): AnswerRowRead | null => noteRowOf(s.answers, note) ?? null);
  const held = useRef<AnswerRowRead | null>(null);
  if (found !== null) held.current = found;
  return held.current;
}



function useEarlierFilings(note: Pick<StageNote, 'host' | 'lane' | 'file'>, row: AnswerRowRead | null): string[] {
  const answers = useStore((s) => s.answers);
  return useMemo((): string[] => {
    if (row === null) return [];
    const key = groupKey(row);
    return feedRows(answers)
      .filter((r) => r.lane === note.lane && rowHost(r) === note.host && r.file !== note.file && groupKey(r) === key)
      .map((r) => r.file);
  }, [answers, row, note.lane, note.host, note.file]);
}

/**
 * WHAT THE CHAT ABOUT ONE PAGE SAYS, read for the chat and for its tab alike: the lane's own transcript as its chat reads
 * it, his sends it has not caught up with, the page the stage runs (its version now, and each new one seen) and the note.
 */
export function usePageChatRead(note: StageNote, page: AskItem, project: Project, agent: Agent): PageChatRead {
  const { lane, model, lastLineAt, echoes } = useLaneTalk(project, agent);
  const turns = model === null ? null : model.turns;
  const ready = turns !== null;
  const door = useMediaDoor();
  const live = useLivePage(page, door.state === 'open' ? door.origin : null);
  const versions = usePageVersions(`${note.host}\u0000${note.lane}\u0000${note.file}`, live.sha, live.written);
  const row = useHeldRow(note);
  const opener = useMemo(() => noteSay(row, page.alt), [row, page.alt]);
  

  const earlier = useEarlierFilings(note, row);
  const lines = pageChatLines({
    turns: turns ?? [], echoes, versions, since: Number.POSITIVE_INFINITY, note: note.file, opener, aboutOnly: true,
    ...(earlier.length === 0 ? {} : { also: earlier }),
  });
  const foot = useChatFoot(lines, model, lastLineAt, agent);
  return { lines, ready, row, door, live, lane, foot };
}

/** The one line at the chat's foot: the lane chat's own live line, or its quiet waiting line. */
function Foot({ foot }: { foot: PageChatFoot }): JSX.Element {
  return (
    <div className={css.line} data-page-chat-foot={foot.kind}>
      {foot.kind === 'live' ? <LiveLine words={foot.words} since={foot.since} /> : <WaitingLine question={foot.question} />}
    </div>
  );
}

/** One line of the chat. */
function Line({ line, onOpenPicture }: { line: PageChatLine; onOpenPicture: (picture: ChatPicture) => void }): JSX.Element {
  if (line.kind === 'update') {
    return (
      <p className={css.update} data-page-chat-update="">
        <span className={css.updateWords}>{PAGE_CHAT_WORDS.updated(dayTime(line.at))}</span>
      </p>
    );
  }
  if (line.kind === 'say') {
    return <div className={css.line} data-page-chat-say={line.key.startsWith('note:') ? 'note' : ''}><Say row={line.row} /></div>;
  }
  

  const pictures = line.images ?? [];
  const points = line.points ?? [];
  return (
    <div className={css.line} data-page-chat-you={line.echo ? 'echo' : ''}>
      <section className={laneCss.you}>
        <div className={pictures.length > 0 ? `${laneCss.bubble} ${laneCss.bubblePictures} ${css.withPictures}` : laneCss.bubble}>
          {pictures.length > 0 && (
            <div className={laneCss.pictures} data-page-chat-pictures={String(pictures.length)}>
              {pictures.map((picture, i) => (
                <button
                  key={picture.key}
                  type="button"
                  className={laneCss.pictureKey}
                  aria-label={`${CHAT_WORDS.openPicture}: ${CHAT_WORDS.picture(i + 1, pictures.length)}`}
                  data-page-chat-picture=""
                  onClick={(event) => { focusPressed(event); onOpenPicture(picture); }}
                >
                  <img className={laneCss.picture} src={picture.src} alt={CHAT_WORDS.picture(i + 1, pictures.length)} draggable={false} />
                </button>
              ))}
            </div>
          )}
          {points.length > 0 && <PointTags points={points} underPictures={pictures.length > 0} />}
          {line.text !== '' && <p className={css.his}>{line.text}</p>}
        </div>
        {line.at !== null && <span className={`${laneCss.sayTime} ${css.hisTime}`}>{dayTime(line.at)}</span>}
      </section>
    </div>
  );
}

/** The chat for a page on the stage of `agent`, the lane that owns it. */
function ChatFor({ note, page, project, agent, inColumn = false }: {
  note: StageNote; page: AskItem; project: Project; agent: Agent; inColumn?: boolean;
}): JSX.Element {
  const key = pageChatKey(note);
  const fold = usePageChatFold(key);
  const { lines, row, door, lane, foot } = usePageChatRead(note, page, project, agent);
  /* HIS PICTURE OPEN LARGE, or none (./LaneChat `PictureView`, read from the lane's host). */
  const [viewing, setViewing] = useState<ChatPicture | null>(null);

  /* HIS BOX'S TARGET, built as the eval tab builds its own (components/inbox/EvalPane): the note's host, lane and file,
   * the lane's pane, the line the note leads with, and its row's id. */
  const ptyId = useStore((s) => lanePane(s.projects, s.sessions, { host: note.host, lane: note.lane }));
  const target = useMemo<ReplyTarget>(() => ({
    host: note.host,
    lane: note.lane,
    note: note.file,
    ptyId,
    id: row === null ? `${note.lane}/${note.file}` : rowId(row),
    headline: row === null ? page.alt : rowAnswerHeadline(row),
    ...(row !== null && typeof row.body === 'string' ? { generation: askGeneration(row.body) } : {}),
  }), [note.host, note.lane, note.file, ptyId, row, page.alt]);

  /* EVERYTHING ON SCREEN IS SEEN, so the tab lights only for a reply that lands after the chat is folded. */
  const newest = newestSay(lines);
  useEffect(() => {
    if (newest !== null) seePageChat(key, newest);
  }, [key, newest]);

  /* THE NEWEST LINE STAYS IN VIEW while he is at the foot; scrolled up, he stays where he is. */
  const scroller = useRef<HTMLDivElement | null>(null);
  const atFoot = useRef(true);
  const last = lines[lines.length - 1]?.key ?? '';
  const footSays = foot === null ? '' : foot.kind === 'live' ? foot.words : 'waiting';
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el !== null && atFoot.current) el.scrollTop = el.scrollHeight;
  }, [last, lines.length, footSays]);

  

  const root = useRef<HTMLElement | null>(null);
  const answered = useRef(0);
  const stageUp = useProtoSheetUp();
  useLayoutEffect(() => {
    const here = root.current;
    if (here === null || here.closest('[data-proto-stage="coming"]') !== null) return;
    const asked = pageChatFold(key).keys;
    if (asked === answered.current) return;
    answered.current = asked;
    const box = here.querySelector<HTMLTextAreaElement>('[data-live-words-input]');
    if (box === null) return;
    box.focus({ preventScroll: true });
    const end = box.value.length;
    box.setSelectionRange(end, end);
  }, [key, fold.keys, stageUp]);

  /* THE ONE BOX (lib/oneBox): while the design stage stands the lane's message box is gone, and every way back to it
   * (lib/composer `focusComposer`) lands in this box instead. */
  useLayoutEffect(() => {
    const box = root.current?.querySelector<HTMLTextAreaElement>('[data-live-words-input]') ?? null;
    if (box === null) return undefined;
    trackComposerStandIn(box);
    return () => { releaseComposerStandIn(box); };
  }, []);

  /* ESCAPE IS THE WAY BACK, here as on the sheet: the page leaves the stage, the inbox comes back, and the keyboard goes
   * to the lane's message box (lib/stageNote). On the prototype stage the way out plays first (lib/protoStage). */
  const back = (): void => {
    leaveProtoStage(() => {
      /* Off the stage it stands on, which is the project chat's when it was opened over that chat. */
      if (!takeNoteOffWhereItStands(note)) takeNoteOffStage(agent.id);
      focusComposer();
    });
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    back();
  };

  return (
    <section
      ref={root}
      className={`sidePane ${css.chat}`}
      data-page-chat={agent.workspace}
      aria-label={PAGE_CHAT_WORDS.label(lane)}
      onKeyDown={onKeyDown}
    >
      <ChatHead agent={agent} lane={lane} project={project} onBack={back} fold={inColumn} />
      <div
        ref={scroller}
        className={`${laneCss.chat} ${css.thread}`}
        data-page-chat-thread=""
        onScroll={(event) => {
          const el = event.currentTarget;
          atFoot.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {lines.map((line) => <Line key={line.key} line={line} onOpenPicture={setViewing} />)}
        {foot !== null && <Foot foot={foot} />}
      </div>
      <div className={css.foot}>
        <LiveWords
          item={page}
          door={door}
          target={target}
          seed={{ text: fold.draft, seq: fold.keys }}
          onDraft={(text) => { keepPageChatDraft(key, text); }}
          quietWhenSent
        />
      </div>
      {viewing !== null && <PictureView picture={viewing} host={note.host} onClose={() => setViewing(null)} />}
    </section>
  );
}

/** THE CHAT'S HEAD: the lane's face, its name and its project, by the rule the lane's own header names them with
 *  (lib/laneNames `secondWord`: no project when the lane's name already holds it), on the line the stage's slim head
 *  stands on beside it; and at its end, while the chat stands in the column's place, the way back to the list: Inbox,
 *  with its Esc key (the folding inbox page's column head). Back to chat in the stage's head does the same. */
function ChatHead({ agent, lane, project, onBack, fold = false }: {
  agent: Agent; lane: string; project: Project; onBack?: () => void;
  /** It stands in the inbox column's place: the column's own handle ends its head, as it ends the list's head. */
  fold?: boolean;
}): JSX.Element {
  const namer = useLaneNames();
  const tip = useTip();
  const second = secondWord(namer.locked(agent.workspace, projectHost(project)) ?? { name: lane, project: null, box: null }, project.name);
  return (
    <div className={`${scopeCss.panelHead} ${css.head} ${fold ? css.headInColumn : ''}`} data-page-chat-head="">
      <span className={css.face} aria-hidden="true"><Plate kind="lane" id={agent.workspace} size={22} /></span>
      <span className={`${scopeCss.panelTitle} ${css.name}`} data-page-chat-name="">{lane}</span>
      {second !== null && (
        <>
          <span className={css.headRule} aria-hidden="true" />
          <span className={css.project} data-page-chat-project="">{second}</span>
        </>
      )}
      {onBack !== undefined && (
        <button
          type="button"
          className={css.inboxKey}
          aria-label={PAGE_CHAT_INBOX_WORDS.tip}
          data-tip={tip(PAGE_CHAT_INBOX_WORDS.tip)}
          data-page-chat-inbox=""
          onClick={onBack}
        >
          <SetGlyph name="compose-chevron" size={14} className={css.inboxMark} />
          <span>{PAGE_CHAT_INBOX_WORDS.key}</span>
          <kbd className={css.inboxEsc}>Esc</kbd>
        </button>
      )}
      {
}
    </div>
  );
}

/** The chat head's way back to the list, in words. */
export const PAGE_CHAT_INBOX_WORDS = {
  key: 'Inbox',
  tip: 'Back to the inbox (Esc)',
} as const;

/** THE CHAT WHILE THE PAGE'S DOOR IS ASKED: the column stands from the stage's first frame, its head and the note
 *  itself as its first line, so nothing moves when the page starts running and the chat's box comes under it. */
function ChatFrame({ note, project, agent, inColumn = false }: {
  note: StageNote; project: Project; agent: Agent; inColumn?: boolean;
}): JSX.Element {
  const host = projectHost(project);
  const namer = useLaneNames();
  const lane = namer.name(agent.workspace, agent.name, host);
  const row = useStore((s): AnswerRowRead | null => noteRowOf(s.answers, note) ?? null);
  const opener = useMemo(() => noteSay(row, ''), [row]);
  const said = opener.parts.some((part) => part.kind === 'words' && part.text.trim() !== '');
  return (
    <section className={`sidePane ${css.chat}`} data-page-chat={agent.workspace} data-page-chat-frame="" aria-label={PAGE_CHAT_WORDS.label(lane)}>
      <ChatHead agent={agent} lane={lane} project={project} fold={inColumn} />
      <div className={`${laneCss.chat} ${css.thread}`} data-page-chat-thread="">
        {said && <div className={css.line} data-page-chat-say="note"><Say row={opener} /></div>}
      </div>
    </section>
  );
}

/** The seat and project of the lane that owns the page on the stage, or nulls when that lane has no seat here. */
export function usePageSeat(note: StageNote): { agent: Agent | null; project: Project | null } {
  const agent = useStore((s) => seatForAddress(s.projects, { host: note.host, lane: note.lane }));
  const project = useStore((s) => (agent === null ? null : s.projects.find((p) => p.agents.some((a) => a.id === agent.id)) ?? null));
  return { agent, project };
}

/** The chat for what stands on the design stage of the note's lane: the whole chat once it knows what it talks about
 *  (a running page, or the item a held note was put up with, lib/protoStage `designItemOf`), its frame while a page's
 *  door is still asked, and nothing when that lane has no seat here. */
export default function PageChat({ note, inColumn = false }: { note: StageNote; inColumn?: boolean }): JSX.Element | null {
  const { agent, project } = usePageSeat(note);
  const item = useDesignItem(note);
  if (agent === null || project === null) return null;
  if (item === null) return <ChatFrame note={note} project={project} agent={agent} inColumn={inColumn} />;
  return <ChatFor note={note} page={item} project={project} agent={agent} inColumn={inColumn} />;
}

/* ---- THE SAME CHAT UNDER A NOTE'S ROW (./RowChat; ask 67a3c8) ------------------------------------------------------- */

/** The door the box under a note is handed: shut, so nothing of a page is ever asked for a note that hands none. */
const NO_PAGE_DOOR: LivePageDoor = { state: 'shut', origin: null, epoch: 0, reload: 0 };

/** WHAT THE BOX UNDER A NOTE TALKS ABOUT: the note itself, named by its title as its row and the right side's head name it
 *  (lib/inboxPanelLook `rowTitle`), with no file behind it (components/media/LivePage `LiveWords`, `aboutNote`). */
export function noteChatItem(title: string): AskItem {
  return {
    id: 'note', media: '', sha256: '', thumbSha256: '', posterSha256: null, w: 0, h: 0, kind: 'text', duration: null,
    alt: title, compare: null, compareSha256: null, checks: [], refusal: null,
  };
}



function useNoteTalk(
  note: StageNote, project: Project, agent: Agent, earlier?: readonly string[], versions: readonly PageVersion[] = NO_VERSIONS,
): { lines: PageChatLine[]; foot: PageChatFoot | null } {
  const { model, lastLineAt, echoes } = useLaneTalk(project, agent);
  const lines = pageChatLines({
    turns: model === null ? [] : model.turns, echoes, versions, since: Number.POSITIVE_INFINITY, note: note.file, aboutOnly: true,
    ...(earlier === undefined || earlier.length === 0 ? {} : { also: earlier }),
  });
  const foot = useChatFoot(lines, model, lastLineAt, agent);
  return { lines, foot };
}

const NO_VERSIONS: readonly PageVersion[] = [];

/** The chat under a row, with the talk its lane has had about the note. */
function NoteChatWithLane({ note, project, agent, onLeave, onSentClose, earlier, noBox }: {
  note: StageNote; project: Project; agent: Agent; onLeave?: () => void; onSentClose?: () => void;
  earlier?: readonly string[]; noBox?: boolean;
}): JSX.Element | null {
  const talk = useNoteTalk(note, project, agent, earlier);
  return <NoteChatBody note={note} talk={talk} onLeave={onLeave} onSentClose={onSentClose} noBox={noBox} />;
}

/** What the chat under a row talks about when the note's page runs on the design stage: the page itself (or null while
 *  its door is still asked), and the media door its box sends by. */
interface RowPage {
  item: AskItem | null;
  door: LivePageDoor;
}



function PageNoteChat({ note, item, door, project, agent, onLeave }: {
  note: StageNote; item: AskItem | null; door: LivePageDoor; project: Project; agent: Agent; onLeave?: () => void;
}): JSX.Element {
  const live = useLivePage(item ?? noteChatItem(''), item !== null && door.state === 'open' ? door.origin : null);
  const versions = usePageVersions(pageChatKey(note), live.sha, live.written);
  const row = useHeldRow(note);
  const earlier = useEarlierFilings(note, row);
  /* No version line before the page itself is known: the first sha seen is the one the window opened on. */
  const talk = useNoteTalk(note, project, agent, earlier, item === null || live.sha === '' ? NO_VERSIONS : versions);
  return <NoteChatBody note={note} talk={talk} onLeave={onLeave} page={{ item, door }} />;
}



export function markNoteThread(el: HTMLElement): void {
  if (el.scrollHeight > el.clientHeight + 1) el.setAttribute('data-scrolls', '');
  else el.removeAttribute('data-scrolls');
  if (el.scrollTop > 1) el.setAttribute('data-scrolled', '');
  else el.removeAttribute('data-scrolled');
}

/** THE CHAT UNDER A ROW ITSELF: the talk, only while there is some, then the one calm box. */
function NoteChatBody({ note, talk, onLeave, onSentClose, page, noBox = false }: {
  note: StageNote;
  /** The talk about the note, or null when its lane has no seat here: the box alone, and the send says where it went. */
  talk: { lines: PageChatLine[]; foot: PageChatFoot | null } | null;
  /** Escape in its box: the keyboard goes back to its row (./RowChat); the note stays open on the right, and the next
   *  Escape, from the row, is the app's own way back, which takes the note off and folds the chat away. */
  onLeave?: () => void;
  /** Command Return in its box, once the send has gone: the chat folds away and the note closes (ask fa3e2f). */
  onSentClose?: () => void;
  /** The note's page runs on the design stage ({@link PageNoteChat}): the box is the page's own, the one box to the lane,
   *  and takes the keyboard as the page's chat's box did. Its box waits while the page's door is still asked. */
  page?: RowPage;
  /** The talk alone, no box: the right side is a kind with its own reply (lib/threadFollow). */
  noBox?: boolean;
}): JSX.Element | null {
  /* HIS PICTURE OPEN LARGE from the chat under the row too (ask d34d03, ./LaneChat `PictureView`). */
  const [viewing, setViewing] = useState<ChatPicture | null>(null);
  const key = pageChatKey(note);
  

  const fold = usePageChatFold(key);
  const row = useHeldRow(note);
  const lane = useLaneDisplayName({ host: note.host, lane: note.lane });
  /* HIS BOX'S TARGET, built as the page's chat builds its own (ChatFor): the note's host, lane and file, the lane's pane,
   * the line the note leads with, and its row's id. */
  const ptyId = useStore((s) => lanePane(s.projects, s.sessions, { host: note.host, lane: note.lane }));
  const target = useMemo<ReplyTarget>(() => ({
    host: note.host,
    lane: note.lane,
    note: note.file,
    ptyId,
    id: row === null ? `${note.lane}/${note.file}` : rowId(row),
    headline: row === null ? '' : rowAnswerHeadline(row),
    ...(row !== null && typeof row.body === 'string' ? { generation: askGeneration(row.body) } : {}),
  }), [note.host, note.lane, note.file, ptyId, row]);
  const title = row === null ? '' : rowTitle(row);
  const noteItem = useMemo(() => noteChatItem(title), [title]);
  const pageItem = page === undefined ? null : page.item;
  const item = page === undefined ? (noBox ? null : noteItem) : pageItem;

  

  const root = useRef<HTMLElement | null>(null);
  const newest = page === undefined ? null : newestSay(talk?.lines ?? []);
  useEffect(() => {
    if (newest !== null) seePageChat(key, newest);
  }, [key, newest]);
  const hasPageBox = pageItem !== null;
  useLayoutEffect(() => {
    const box = hasPageBox ? root.current?.querySelector<HTMLTextAreaElement>('[data-live-words-input]') ?? null : null;
    if (box === null) return undefined;
    trackComposerStandIn(box);
    return () => { releaseComposerStandIn(box); };
  }, [hasPageBox]);
  const answered = useRef(0);
  useLayoutEffect(() => {
    if (!hasPageBox || fold.keys === answered.current) return undefined;
    const asked = fold.keys;
    let tries = 0;
    let timer = 0;
    const take = (): void => {
      const box = root.current?.querySelector<HTMLTextAreaElement>('[data-live-words-input]') ?? null;
      if (box !== null && box.isConnected && box.closest('[inert]') === null) {
        box.focus({ preventScroll: true });
        if (document.activeElement === box) {
          answered.current = asked;
          const end = box.value.length;
          box.setSelectionRange(end, end);
          return;
        }
      }
      tries += 1;
      if (tries < 6) timer = window.setTimeout(take, 0);
    };
    take();
    return () => { window.clearTimeout(timer); };
  }, [hasPageBox, fold.keys]);

  /* THE NEWEST LINE STAYS IN VIEW while he is at the foot of the talk; scrolled up, he stays where he is. The talk's own
   * edge is read again each time (markNoteThread): its bar standing aside widens the words, so the newest line is put in
   * view once more where they then stand. */
  const lines = talk?.lines ?? [];
  const foot = talk?.foot ?? null;
  const scroller = useRef<HTMLDivElement | null>(null);
  const atFoot = useRef(true);
  const last = lines[lines.length - 1]?.key ?? '';
  const footSays = foot === null ? '' : foot.kind === 'live' ? foot.words : 'waiting';
  const settleThread = (el: HTMLElement): void => {
    if (atFoot.current) el.scrollTop = el.scrollHeight;
    markNoteThread(el);
    if (atFoot.current) el.scrollTop = el.scrollHeight;
    markNoteThread(el);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el !== null) settleThread(el);
  }, [last, lines.length, footSays]);
  /* AND AS ITS BOX FIRST MEETS THE PAGE OR CHANGES SIZE: the chat is drawn into its place under the row after the talk
   * first measures itself (./RowChat), and the window can change the calm height (42 percent of it). One frame later,
   * so the marks never move a box the browser is still measuring. */
  const talking = lines.length > 0 || foot !== null;
  useEffect(() => {
    const el = scroller.current;
    if (el === null || typeof ResizeObserver !== 'function') return undefined;
    let frame = 0;
    const watch = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => { settleThread(el); });
    });
    watch.observe(el);
    for (const line of el.children) watch.observe(line);
    return () => {
      watch.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [talking, last, lines.length, footSays]);

  /* ESCAPE IN THE BOX GIVES THE KEYBOARD BACK FIRST (polish F6, the lead's call: as c9bc5d01f did; the fold of ask f613e3
   * went with its Send and Close): the keyboard goes back to the row it stands under and the note stays open on the right.
   * The next Escape, from the row, is the app's own way back (lib/shortcuts), which takes the note off and folds the chat
   * away. A press inside an open menu or a word being composed is not this key. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    event.stopPropagation();
    event.target.blur();
    onLeave?.();
  };

  /* A READ ONLY TALK WITH NO EARLIER LINES DRAWS NOTHING (lib/threadFollow): a followed note he never chatted under that
   * became a steps card or a question has no words to read, so no empty section stands under its row. */
  if (noBox && page === undefined && lines.length === 0 && foot === null) return null;
  return (
    <section
      ref={root}
      className={css.noteChat}
      data-note-chat={note.lane}
      data-note-chat-page={page === undefined ? undefined : ''}
      aria-label={PAGE_CHAT_WORDS.label(lane)}
      onKeyDown={onKeyDown}
    >
      {(lines.length > 0 || foot !== null) && (
        <div
          ref={scroller}
          className={`${laneCss.chat} ${css.thread} ${css.noteThread}`}
          data-page-chat-thread=""
          onScroll={(event) => {
            const el = event.currentTarget;
            atFoot.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
            markNoteThread(el);
          }}
        >
          {lines.map((line) => <Line key={line.key} line={line} onOpenPicture={setViewing} />)}
          {foot !== null && <Foot foot={foot} />}
        </div>
      )}
      {item !== null && (
        <div className={css.noteFoot}>
          {
}
          <LiveWords
            item={item}
            door={page === undefined ? NO_PAGE_DOOR : page.door}
            target={target}
            seed={{ text: fold.draft, seq: page === undefined ? 0 : fold.keys }}
            onDraft={(text) => { keepPageChatDraft(key, text); }}
            quietWhenSent
            aboutNote={page === undefined}
            asksThoughts
            onSentClose={onSentClose}
            onSending={() => { threadSent(note); }}
            sendsFor={key}
          />
        </div>
      )}
      {viewing !== null && <PictureView picture={viewing} host={note.host} onClose={() => setViewing(null)} />}
    </section>
  );
}

 

const NO_FILES: readonly string[] = [];



function ThreadWatchFor({ note, project, agent, was }: { note: ThreadNote; project: Project; agent: Agent; was: readonly string[] }): null {
  const { model } = useLaneTalk(project, agent);
  const turns = model === null ? null : model.turns;
  /* This lane's record is read here, so a fresh stop note of its may wait for that read after a restart (lib/noteThread
   * `threadWatchMounted`, F8); a lane with no seat, or no watch mounted, never holds one. */
  useEffect(() => threadWatchMounted(note.host, note.lane), [note.host, note.lane]);
  const newest = useMemo(() => (turns === null ? undefined : newestSay(pageChatLines({
    turns, echoes: [], versions: [], since: Number.POSITIVE_INFINITY, note: note.file, aboutOnly: true,
    ...(was.length === 0 ? {} : { also: was }),
  }))), [turns, note.file, was]);
  useEffect(() => {
    if (newest !== undefined) heardThreadTalk(note, newest);
  }, [note.host, note.lane, note.file, newest]);
  useEffect(() => {
    if (turns === null || !heardThreadTurns(note.host, note.lane, turns)) return;
    const raw = rawAnswers();
    if (raw !== null) useStore.getState().setAnswers(raw);
  }, [note.host, note.lane, turns]);
  return null;
}

/** One thread's lane, found on the rail; nothing for a lane with no seat here. */
function ThreadWatch({ note, was }: { note: ThreadNote; was: readonly string[] }): JSX.Element | null {
  const agent = useStore((s) => seatForAddress(s.projects, { host: note.host, lane: note.lane }));
  const project = useStore((s) => (agent === null ? null : s.projects.find((p) => p.agents.some((a) => a.id === agent.id)) ?? null));
  if (agent === null || project === null) return null;
  return <ThreadWatchFor note={note} project={project} agent={agent} was={was} />;
}

/** EVERY THREAD HE HAS SPOKEN IN WITHIN THE WATCH (lib/noteThread `threadsWatched`), each watched by itself. Mounted once,
 *  by the inbox column (./InboxPanel). */
export function NoteThreadWatch(): JSX.Element {
  const watched = useThreadsWatched();
  return <>{watched.map((one) => <ThreadWatch key={threadKey(one)} note={{ host: one.host, lane: one.lane, file: one.file }} was={one.was ?? NO_FILES} />)}</>;
}



export function NoteChat({ note, onLeave, onSentClose, earlier, page = false, noBox = false }: {
  note: StageNote; onLeave?: () => void; onSentClose?: () => void; earlier?: readonly string[];
  /** The talk alone, no box (lib/threadFollow). */
  noBox?: boolean;
  /** The note's page runs on the design stage: the page's chat, under its row ({@link PageNoteChat}). */
  page?: boolean;
}): JSX.Element | null {
  if (page) return <PageRowChat note={note} onLeave={onLeave} />;
  return <PlainNoteChat note={note} onLeave={onLeave} onSentClose={onSentClose} earlier={earlier} noBox={noBox} />;
}

function PlainNoteChat({ note, onLeave, onSentClose, earlier, noBox }: {
  note: StageNote; onLeave?: () => void; onSentClose?: () => void; earlier?: readonly string[]; noBox?: boolean;
}): JSX.Element | null {
  const { agent, project } = usePageSeat(note);
  if (agent === null || project === null) return <NoteChatBody note={note} talk={null} onLeave={onLeave} onSentClose={onSentClose} noBox={noBox} />;
  return <NoteChatWithLane note={note} project={project} agent={agent} onLeave={onLeave} onSentClose={onSentClose} earlier={earlier} noBox={noBox} />;
}

/** The page's chat under its row, for a note whose page runs on the design stage: its lane's talk when the lane has a
 *  seat here, else the page's box alone. */
function PageRowChat({ note, onLeave }: { note: StageNote; onLeave?: () => void }): JSX.Element {
  const { agent, project } = usePageSeat(note);
  const item = useDesignItem(note);
  const door = useMediaDoor();
  if (agent === null || project === null) return <NoteChatBody note={note} talk={null} onLeave={onLeave} page={{ item, door }} />;
  return <PageNoteChat note={note} item={item} door={door} project={project} agent={agent} onLeave={onLeave} />;
}
