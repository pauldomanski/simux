

import {
  lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type MouseEvent,
  type RefObject,
} from 'react';
import { documentKey, type Agent, type Pane, type Project } from '../../types/estate';
import { presenceOf, useStore } from '../../store/useStore';
import { useTerminalShown } from '../../lib/chatView';
import { returnToChat } from '../../lib/chatHome';
import { agentAccount, agentAsking } from '../../lib/attention';
import { chatEchoesFor, useChatEchoVersion } from '../../lib/chatEcho';
import { useLaneHelpersLive } from '../../lib/laneHelpers';
import { noteStageRoom, stageFold, stageSize, useLaneStage, type StageRoom, type StageState } from '../../lib/laneStage';
import { stripNewest } from '../../lib/laneStageStrip';
import { projectHost } from '../../lib/lanes';
import { hostKey, type Presence } from '../../lib/presence';
import { onRuntimeExitChange, paneRuntimeExit, runtimeExitVersion, type RuntimeExit } from '../../lib/runtimeExit';
import { useSeatReading } from '../../lib/useSeatReading';
import { laneWaitFor, laneWaitVersion, onLaneWaitChange } from '../../lib/waitingOnLane';
import SetGlyph from '../avatar/SetGlyph';
import { LANE_STAGE_MOVE_MS, type SheetHead, type StageSide } from '../lanestage/LaneStage';
import LaneStageStrip, { type StripTone } from '../lanestage/LaneStageStrip';
import StageDocument from '../lanestage/StageDocument';
import StageWeb from '../lanestage/StageWeb';
import { askStillForFold } from '../../lib/browserStill';
import { webTabStill } from '../../lib/webTab';
import { useBrowserName } from '../lanestage/browser/useBrowserName';
import ProjectMarker from '../lanestage/browser/ProjectMarker';
import { browserProjectOf } from '../../lib/browserPage';
import { headerState, metaWord } from '../terminal/AgentHeader';
import LaneChat, { useSimpleChatSource } from './LaneChat';
import { takeNoteOffStage, useStageNote } from '../../lib/stageNote';
import {
  noteStageNoteListed, STAGE_NOTE_SENT_MS, stageNoteGoneLine, stageNoteLeftList, stageNoteStanding, stageNoteWasListed,
} from '../../lib/stageNoteListed';
import { prototypedOn } from '../../lib/prototypeThis';
import { isWebPageMedia } from '../../lib/protoAddress';
import { focusComposer } from '../../lib/composer';
import { filingStampTime, noteRowOf, type AnswerRowRead } from '../../lib/answers';
import { rowKind } from '../../lib/noteKind';
import { openWordOf } from '../kinds/fold';
import { kindSlugOf } from '../kinds/slug';
import NoteKindMark from '../inbox/NoteKindMark';
import Plate from '../avatar/Plate';
import { dayTime } from './chatTime';
import { rowTitle } from '../../lib/inboxPanelLook';
import {
  docKeep, keptId, keptKindOf, keptNoteTitle, keptPageOf, keptTitle, webThing, type KeepSpec, type KeptRef,
} from '../../lib/laneSaved';
import { handedPageRead, prototypeControlsShown, useHandedPageRead } from '../kinds/page/pageDoc';
import css from './LaneChat.module.css';
import { useLaneNames } from '../../lib/laneNames';
import { useLaneWords } from '../../lib/laneWords';
import { keepChat } from '../../lib/keptChat';
import { liftCover } from '../../lib/coveredGrid';

/** The mark in the card's head for a held document: the set's document mark, the page with three lines state 2 of the
 *  passed stage set draws in a document's tile, at the 16 points it draws it (the lane's ruling of 10 Oct 2026,
 *  18:10Z, on wave one's look). The command palette's rows for what a lane holds wear the set's mark for that. */
const LANE_STAGE_DOCUMENT_MARK = <SetGlyph name="ctl-document" size={16} />;
/** A page's mark in the one sheet's head (the Hairline way, 14 Oct 2026): the set's web mark, as the header's browser
 *  key wears it. A file keeps the document mark. */
const LANE_SHEET_PAGE_MARK = <SetGlyph name="face-web" size={16} />;

/** A note on the stage (the stage prototype, change e) is drawn by the inbox's own parts, fetched with them. */
const StageNote = lazy(() => import('../terminal/StageNote'));
/** The mark in the sheet's head for a note: the set's inbox mark, as the header's inbox key wears it. */
const LANE_SHEET_NOTE_MARK = <SetGlyph name="top-inbox" size={16} />;
/** Where a note on the stage stood against his list the first time this drawing read it, or not read yet. */
type StageNoteStandingSeen = ReturnType<typeof stageNoteStanding> | null;

/** What the lane header's subline says of this seat, as the strip needs it: the header's own word, and the strip's tone
 *  for the header's own state. */
interface LaneStageStripSays {
  word: string;
  tone: StripTone;
}

/**
 * THE LANE HEADER'S OWN READING, FOR THE STRIP. Every reader here is one components/terminal/AgentHeader itself
 * subscribes to, and the presence and the runtime's exit are found where components/terminal/TerminalColumn finds them
 * for the header, so the strip and the header can never say two things about one seat.
 */
function useLaneStageStripSays(project: Project, agent: Agent): LaneStageStripSays {
  /* The seat's presence on its own host, derived from the evidence at read time, as `useSeatStage` derives it. */
  const presence = useStore((s): Presence => presenceOf(s, project, agent));
  /* What the lane host said is running in the focused pane of the tab in front: the pane the header is told about. */
  const focusedPty = useStore((s): string => {
    const session = s.sessions[agent.id];
    const tab = session?.tabs[session.active];
    return tab?.panes[tab.focus]?.ptyId ?? '';
  });
  useSyncExternalStore(onRuntimeExitChange, runtimeExitVersion, runtimeExitVersion);
  const runtimeExit: RuntimeExit | undefined = focusedPty ? paneRuntimeExit(focusedPty) : undefined;
  /* The seat's status as it reads, his question on its screen, and a wait on another lane. The attention reading is
   * subscribed by `useSeatReading`; the wait channel is subscribed here, as the header subscribes it. */
  const status = useSeatReading(agent, presence) ?? agent.status;
  useSyncExternalStore(onLaneWaitChange, laneWaitVersion, laneWaitVersion);
  const asking = agentAsking(agent.id);
  /* Account trouble says itself first, in red (lib/accountTrouble, ask 7e7c2e). */
  const account = agentAccount(agent.id);
  const waitsOnLane = laneWaitFor(hostKey(project), agent.workspace) !== null;
  const word = metaWord({ status }, presence, runtimeExit, { asking, waitsOnLane, account });
  const state = presence === 'PRESENT' && runtimeExit?.kind !== 'mismatch' && runtimeExit?.kind !== 'ended'
    ? headerState(status, asking, waitsOnLane, account)
    : null;
  const tone: StripTone = state === 'working' ? 'working' : state === 'needs' ? 'asking' : state === 'account' ? 'account' : 'quiet';
  return { word, tone };
}

export interface PaneChatProps {
  project: Project;
  agent: Agent;
  /** The lane terminal's pty, handed to the chat's request card; null before it attaches. */
  ptyId: string | null;
  /** The pane's grid host, the one element the cover hides and makes inert. Its parent is the pane's body. */
  hostRef: RefObject<HTMLDivElement | null>;
  /** This pane's index in its tab, so a press in the chat makes it the focused pane, as a press on the terminal does. */
  paneIndex: number;
  /** The terminal's reattach card's own line while its attach is down, for the chat's one quiet line (speed pass S1); null
   *  while the attach is well. Never the frozen card's sentence (17 Oct 2026: the chat's one live line says the lane is
   *  working; TerminalPane `linkQuiet`). */
  linkQuiet?: string | null;
}

function PaneChat({ project, agent, ptyId, hostRef, paneIndex, linkQuiet = null }: PaneChatProps): JSX.Element | null {
  const source = useSimpleChatSource(project, agent);
  const namer = useLaneNames();
  const laneWords = useLaneWords();
  const laneHost = projectHost(project);
  

  const helpersLive = useLaneHelpersLive(projectHost(project), agent.workspace);
  const shown = useTerminalShown(agent.id);
  /* THE PIECE ON THIS SEAT'S STAGE, and the held pane it names. The pane is read by its own id, as one value of the
   * store, so this pane repaints when that pane changes and for no other move of the session. */
  const laneStagePiece = useLaneStage(agent.id);
  const webPiece = laneStagePiece !== null && laneStagePiece.kind === 'web';
  /* A WEB PIECE NAMES A BROWSER, NOT A PANE (browser build 1, step A2): the project's browser is a record in the store,
   * never a tab of this seat. The record is read as one value, whether it stands, so a page that moves repaints nothing
   * here (the body reads the address itself). */
  const browserView = laneStagePiece !== null && laneStagePiece.kind === 'web' ? laneStagePiece.paneId : null;
  const browserHeld = useStore((s) => browserView !== null && s.browserPages[browserView] !== undefined);
  /* The sheet's name for the browser is the page's own: its title, else its host, else "New tab" (step A4, 14 Oct 2026). */
  const browserName = useBrowserName(browserView);
  /* THE LANE'S OWN PROJECT, for the sheet's link line (step A5): the browser the line offers when a link from another
   * project opened this one. Read as one value, so a lane switch inside a project repaints nothing. */
  const ownProject = useStore((s) => browserProjectOf(s.projects, agent.id));
  const heldPaneId = laneStagePiece === null || laneStagePiece.kind === 'web' ? null : laneStagePiece.paneId;
  const heldPane = useStore((s): Pane | null => {
    if (heldPaneId === null) return null;
    for (const tab of s.sessions[agent.id]?.tabs ?? []) {
      for (const pane of tab.panes) if (pane.id === heldPaneId) return pane;
    }
    return null;
  });
  /* THE FOLDED CHAT, AS ONE LIVE LINE (the note above): the lane header's own word and tone, and the newest thing said,
   * his or the lane's. His sends wake this pane (`useChatEchoVersion`), so his message stands in the strip at once. The
   * line is read as its three plain values, because `stripNewest` answers a new object at every call. */
  const says = useLaneStageStripSays(project, agent);
  useChatEchoVersion();
  const chatTurns = source.kind === 'chat' && source.read?.kind === 'ready' ? source.read.model.turns : null;
  const newest = stripNewest(chatTurns ?? [], chatEchoesFor(projectHost(project), agent.workspace));
  const newestText = newest === null ? null : newest.text;
  const newestAt = newest === null ? null : newest.at;
  const newestMine = newest !== null && newest.mine;
  /* One press on the strip and the card's close mark are the stage's one fold, which also hands the keyboard to the
   * message box. The size control's act is his own choice, which the stage's memory keeps. */
  const foldLaneStage = useCallback(() => { stageFold(agent.id); }, [agent.id]);
  

  const escapeLaneStage = useCallback(() => {
    if (!returnToChat(useStore.getState())) stageFold(agent.id);
  }, [agent.id]);
  const sizeLaneStage = useCallback((to: StageState) => { stageSize(agent.id, to); }, [agent.id]);
  const laneStageStrip = useMemo(() => (
    <LaneStageStrip
      word={says.word}
      tone={says.tone}
      newest={newestText === null ? null : { text: newestText, at: newestAt, mine: newestMine }}
      onPress={foldLaneStage}
    />
  ), [says.word, says.tone, newestText, newestAt, newestMine, foldLaneStage]);
  /* The stage's memory is told the room the chat measured, for this seat. */
  const onLaneStageRoom = useCallback((room: StageRoom) => { noteStageRoom(agent.id, room); }, [agent.id]);
  /* WHAT THE CHAT IS HANDED: the same object for as long as the piece (its size with it), its pane, the lane's two
   * names and the strip's words are the same, so a repaint of this pane for any other reason redraws nothing of the
   * card (tests/perfRenders holds the cap). */
  const laneStageSide = useMemo<StageSide | null>(() => {
    if (laneStagePiece === null) return null;
    if (laneStagePiece.kind === 'web') {
      if (!browserHeld) return null;
      const view = laneStagePiece.paneId;
      const project = laneStagePiece.projectId ?? null;
      const cameFrom = laneStagePiece.cameFrom;
      /* THE PICTURE OF THE PAGE, asked while the page is still shown (lib/browserStill, which waits 120 ms at most): for the
       * way down, for a change of size and for his drag of the divider, each of which hides the native view while the
       * page's place moves. The address is read at the ask, from the record. */
      const askStill = () => askStillForFold(view, useStore.getState().browserPages[view]?.address ?? '', webTabStill);
      return {
        key: view,
        

        mark: <ProjectMarker project={project} />,
        name: browserName,
        source: namer.name(agent.workspace, `${agent.name}, ${agent.title}`, laneHost),
        /* A web piece is a live page, with no document key for a file door to match. In the one sheet it waits out the
         * sheet's own rise before its native view is shown (StageWeb `enterMs`). The sheet's head draws no address for it:
         * the page bar under the head reads the page (wave A, step A4). */
        /* THE INERT KEYS (step B2): the head's doors slot for the saved places key, and the lane's id and the name its header
         * draws (AgentHeader's first word) for the send to the lane key. */
        body: (doorsSlot, motion) => <StageWeb view={view} project={project} motion={motion} enterMs={LANE_STAGE_MOVE_MS.in} ownProject={ownProject} cameFrom={cameFrom} doorsSlot={doorsSlot} laneId={agent.id} laneName={namer.name(agent.workspace, agent.name, laneHost)} />,
        /* THE PICTURE ON THE WAY DOWN: asked for before the card's first frame of leaving. */
        beforeLeave: askStill,
        onClose: foldLaneStage,
        onEscape: escapeLaneStage,
        state: laneStagePiece.state,
        

        split: true,
        onSize: (to) => { void askStill().then(() => { stageSize(agent.id, to); }); },
        beforeSize: askStill,
        strip: laneStageStrip,
        /* KEEP (ask eac10a): the page the browser stands at when he presses, named by its own title (lib/laneSaved). */
        keep: {
          host: laneHost,
          lane: agent.workspace,
          id: null,
          browser: view,
          thing: () => {
            const page = useStore.getState().browserPages[view];
            return page === undefined ? null : webThing(page.address, page.title);
          },
        },
      };
    }
    if (heldPane === null) return null;
    return {
      key: heldPane.id,
      /* A page, an HTML one or a live web one, wears the web mark; a file keeps the document mark. */
      mark: laneStagePiece.kind === 'doc' ? LANE_STAGE_DOCUMENT_MARK : LANE_SHEET_PAGE_MARK,
      name: laneStagePiece.name,
      source: namer.name(agent.workspace, `${agent.name}, ${agent.title}`, laneHost),
      /* The sheet's address: a file's path, or an HTML page's own. */
      address: laneStagePiece.location?.path ?? heldPane.url ?? '',
      body: (doorsSlot) => <StageDocument pane={heldPane} doorsSlot={doorsSlot} />,
      onClose: foldLaneStage,
      onEscape: escapeLaneStage,
      state: laneStagePiece.state,
      onSize: sizeLaneStage,
      strip: laneStageStrip,
      ...(laneStagePiece.location === undefined ? {} : { documentKey: documentKey(laneStagePiece.location) }),
      /* KEEP (ask eac10a): the file or page by the place the chat's door named, named by its file's name in words. */
      ...(laneStagePiece.location === undefined ? {} : {
        keep: docKeep({ host: laneHost, lane: agent.workspace }, laneStagePiece.location, laneStagePiece.name, laneStagePiece.kind === 'html'),
      }),
    };
  }, [laneStagePiece, heldPane, browserHeld, browserName, ownProject, agent.id, agent.name, agent.title, agent.workspace, namer, laneHost, foldLaneStage, escapeLaneStage, sizeLaneStage, laneStageStrip]);
  /* A NOTE ON THE STAGE (the stage prototype, change e, lib/stageNote): the note he pressed in the inbox, in the one
   * sheet over the chat card, in place of any page. Its head names the note and the lane, never a path. */
  const notesOnStage = useStore((s) => s.stageProto.openOnStage);
  const stageNote = useStageNote(agent.id);
  const noteRow = useStore((s) => (stageNote === null ? null : noteRowOf(s.answers, stageNote) ?? null));
  /* THE RULE'S WORD ON THE PAGE IT HANDS (kinds/page/pageDoc), so the head's kind word follows the page's bytes: the
   * estate's own details page saved outside inbox-details/ is a Report, never a Prototype (ask 52dbd4, 16 Nov 2026). */
  const noteReads = useHandedPageRead(noteRow);
  /* THE SHEET'S HEAD NAMES THE NOTE AS ITS INBOX ROW DOES (lib/inboxPanelLook `rowTitle`), whatever its type, a page
   * included: its question only when it asks him something, else its own news, never his ask (17 Oct 2026). */
  const noteName = noteRow === null ? '' : rowTitle(noteRow);
  const closeNote = useCallback(() => { takeNoteOffStage(agent.id); focusComposer(); }, [agent.id]);
  

  const answersFeed = useStore((s) => s.answers);
  const answerMarks = useStore((s) => s.answerDispositions);
  const standing = useMemo(
    () => (stageNote === null ? null : stageNoteStanding(stageNote, answersFeed, answerMarks)),
    [stageNote, answersFeed, answerMarks],
  );
  /* What this drawing has seen of the note: its row, as the stage's own drawing keeps it after it leaves the inbox
   * (components/terminal/StageNote `held`), and whether the note was already out of his list when this drawing began. */
  const noteKey = stageNote === null ? '' : `${stageNote.host}\u0000${stageNote.lane}\u0000${stageNote.file}\u0000${stageNote.at}`;
  const seen = useRef<{ key: string; row: boolean; first: StageNoteStandingSeen }>({ key: '', row: false, first: null });
  if (seen.current.key !== noteKey) seen.current = { key: noteKey, row: false, first: null };
  if (noteRow !== null) seen.current.row = true;
  if (seen.current.first === null && standing !== null) seen.current.first = standing;
  /* (a) LEFT HIS LIST, CLOSED BY ITSELF: a card note seen in his list on this stage that is now filed, answered, struck or
   * gone from a fresh listing goes back to the chat, after the inbox's "Sent." when he is looking at it, and at once when
   * he steps back into a lane whose note left while he was away (before the frame paints). An eval keeps its own screen's
   * rule and a note's running page stays his to close. */
  const cardNote = notesOnStage && stageNote !== null && stageNote.kind === 'card';
  const leftList = cardNote && standing !== null && stageNoteLeftList(standing, stageNoteWasListed(stageNote));
  const leftBeforeDrawn = leftList && seen.current.first !== 'listed';
  useLayoutEffect(() => {
    if (stageNote !== null && standing === 'listed') noteStageNoteListed(stageNote);
  }, [stageNote, standing]);
  useLayoutEffect(() => {
    if (!leftList || !leftBeforeDrawn) return;
    takeNoteOffStage(agent.id);
  }, [leftList, leftBeforeDrawn, agent.id]);
  useEffect(() => {
    if (!leftList || leftBeforeDrawn) return undefined;
    const timer = window.setTimeout(() => { takeNoteOffStage(agent.id); }, STAGE_NOTE_SENT_MS);
    return () => { window.clearTimeout(timer); };
  }, [leftList, leftBeforeDrawn, agent.id]);
  /* (b) NEVER A BLANK FRAME: a card note with no row to draw (no listing holds it and this drawing never had it, or the
   * inbox has not been read) says one plain line in a slim sheet over the live chat, never an empty frame. */
  const noteGone = cardNote && noteRow === null && !seen.current.row && prototypedOn(stageNote) === null
    ? stageNoteGoneLine(standing ?? 'unknown', stageNoteWasListed(stageNote))
    : undefined;
  /* KEEP (ask eac10a, lib/laneSaved): the note on the stage as the lane's folder keeps it. Its reference is fixed by the
   * note (and the page, for a page running on the stage), so this is made once per note; its name and what it is are
   * read at the press, from the note as it is then: an eval, a prototype or a page, a document, a picture or a film, or
   * a note. None for a note that cannot be drawn. */
  const noteKeep = useMemo<KeepSpec | undefined>(() => {
    if (!notesOnStage || stageNote === null || noteGone !== undefined) return undefined;
    const page = stageNote.kind === 'page' ? stageNote.page ?? null : null;
    const of = { host: stageNote.host, lane: stageNote.lane, file: stageNote.file };
    const ref: KeptRef = page !== null
      ? { kind: 'page', ...of, page: keptPageOf(page) }
      : { kind: 'note', ...of, as: stageNote.kind === 'eval' ? 'eval' : 'card' };
    /* KEPT IN THE NOTE'S OWN LANE, as it always was: a note from another agent of the project standing over the project's
     * chat (the store's `openNoteOnStage`) is kept where that agent keeps it, never in the Lead's folder. */
    return {
      host: stageNote.host,
      lane: stageNote.lane,
      id: keptId(ref),
      thing: () => {
        const row = noteRowOf(useStore.getState().answers, stageNote) ?? null;
        const option = prototypedOn(stageNote);
        /* A lane's live prototype at its own address is a Prototype whatever its row says (lib/protoAddress). */
        const kind = keptKindOf(row, stageNote.kind, {
          reads: handedPageRead(row), option: option !== null, address: page !== null && isWebPageMedia(page.media),
        });
        /* THE TITLE RULE (lib/laneSaved `keptNoteTitle`): what the note hands him, by its own label, else its lead, so a
         * note saved here and from its card in the inbox is named the same. */
        const title = option !== null
          ? keptTitle(option.title, kind)
          : row !== null ? keptNoteTitle(row, kind) : keptTitle(page?.alt, kind);
        return { kind, title, ref };
      },
    };
  }, [notesOnStage, stageNote, noteGone]);
  const noteSide = useMemo<StageSide | null>(() => {
    if (!notesOnStage || stageNote === null) return null;
    const ownNote = stageNote.lane === agent.workspace && stageNote.host === laneHost;
    /* A NOTE'S PAGE, RUNNING (the prototype window, ask 5cef1f): the head wears the web mark and the note's name (the
     * page's own name only while the list does not hold its row), and the sheet is its own, so it comes up as a page
     * does and takes the keyboard for its Escape. */
    const page = stageNote.kind === 'page' ? stageNote.page ?? null : null;
    return {
      key: `note:${page === null ? '' : 'page:'}${stageNote.host}\u0000${stageNote.lane}\u0000${stageNote.file}`,
      mark: page === null ? LANE_SHEET_NOTE_MARK : LANE_SHEET_PAGE_MARK,
      /* AN OPTION HE CHOSE TO PROTOTYPE is named as itself (lib/prototypeThis), not as the round it came from. */
      name: prototypedOn(stageNote)?.title ?? (page === null || noteName !== '' ? noteName : page.alt),
      source: ownNote ? namer.name(agent.workspace, `${agent.name}, ${agent.title}`, laneHost) : laneWords.name(stageNote.lane, stageNote.host),
      body: (doorsSlot) => (
        <Suspense fallback={null}>
          <StageNote note={stageNote} onClose={closeNote} doorsSlot={doorsSlot} />
        </Suspense>
      ),
      onClose: closeNote,
      onEscape: closeNote,
      ...(noteGone === undefined ? {} : { gone: noteGone }),
      ...(noteKeep === undefined ? {} : { keep: noteKeep }),
      /* THE NOTE'S OWN LANE IN ITS HEAD: a note from another agent of the project standing over the project's chat names
       * that agent, by its picture and its name, never the Lead whose chat it stands over. */
      head: openedHead({
        lane: <Plate kind="lane" id={ownNote ? agent.workspace : stageNote.lane} size={26} />,
        laneName: laneWho(ownNote ? namer.name(agent.workspace, agent.name, laneHost) : laneWords.name(stageNote.lane, stageNote.host), project.name),
        row: noteRow,
        reads: noteReads,
        page: page === null ? null : prototypedOn(stageNote)?.title ?? (noteName !== '' ? noteName : page.alt),
      }),
    };
  }, [notesOnStage, stageNote, noteName, namer, laneWords, agent.workspace, agent.name, agent.title, laneHost, closeNote, noteGone, noteKeep, noteRow, noteReads, project.name]);
  /* A piece whose pane has left the session is folded (the note above). */
  const heldPaneGone = laneStagePiece !== null && (webPiece ? !browserHeld : heldPane === null);
  useEffect(() => {
    if (heldPaneGone) stageFold(agent.id);
  }, [heldPaneGone, agent.id]);
  /* A Claude lane's chat frame covers the grid while it loads, reads, says it could not be read, or carries a request the
   * lane holds; a lane with no chat by nature never covers it. Only the header's terminal key takes it off. */
  const chat = source.kind !== 'none' && !shown;
  /* A press in the chat focuses this pane, exactly as a press on its terminal does in Code (TerminalPane's `take`), and
   * goes no further: `take` would also try to put the keyboard on the hidden grid.
   * FOCUS FOLLOWS HIS CLICK, CHAT OR PAGE (the browser beside the chat, 15 Nov 2026, ask ef3981). The focus the store
   * asserts on that press brings the keyboard back to the message box, which stands while the page is beside the chat. So
   * a press on the page's box beside the chat (../lanestage/LaneSplit: its head, its page bar, its divider) asserts
   * nothing: the keyboard goes where the press put it, and a press in the chat still takes it to the message box. */
  const keep = useCallback((e: MouseEvent) => {
    e.stopPropagation();
    if (e.target instanceof Element && e.target.closest('[data-lane-split-side]') !== null) return;
    useStore.getState().focusPane(paneIndex);
  }, [paneIndex]);

  /* THE CHAT HE LAST SAW IS KEPT WHEN THIS PANE GOES (silk build S2, lib/keptChat): the chat's own drawn nodes, as they
   * stood, under the lane and the conversation it read, so the next press on this lane paints them in its own frame
   * (components/terminal/PaneStage `PaneStageKept`) while the live chat is drawn behind them. Taken as this pane is taken
   * down: React runs this before it removes the nodes, and they are React's no longer once it has. Only what this pane
   * last drew is kept, read from refs the render keeps current; lib/keptChat refuses a chat that was not the lane's
   * whole chat (loading, a sheet or a picture over it, anything that plays). */
  const coverRef = useRef<HTMLDivElement | null>(null);
  const keptAs = useRef({ host: laneHost, lane: agent.workspace, key: '' });
  const keptKey = source.kind === 'chat' && source.read?.kind === 'ready' ? source.read.key ?? '' : '';
  /* What the committed chat reads, kept after every commit (never during a render React may set aside). */
  useLayoutEffect(() => {
    keptAs.current = { host: laneHost, lane: agent.workspace, key: keptKey };
  });
  useLayoutEffect(() => () => {
    const { host, lane, key } = keptAs.current;
    keepChat(host, lane, coverRef.current?.firstElementChild ?? null, key);
  }, []);

  /* The grid's two attributes, set on the nodes themselves so React's own props and jsdom both leave them alone, and
   * taken off whenever the chat stops covering or this goes. */
  useLayoutEffect(() => {
    const grid = hostRef.current;
    const body = grid?.parentElement ?? null;
    if (!grid) return undefined;
    if (chat) {
      grid.setAttribute('inert', '');
      body?.setAttribute('data-chat-cover', 'true');
    } else {
      /* The cover is off (Code view, or a lane with no chat): the fit and the repaint the grid was owed while covered run
       * now, in the frame that shows it (lib/coveredGrid `liftCover`, speed wave two). */
      liftCover(body);
    }
    return () => {
      grid.removeAttribute('inert');
      body?.removeAttribute('data-chat-cover');
      /* A chat that goes while its pane stays (Chat view switched off) lifts the cover with it. A pane that is leaving has
       * taken its grid out of the page by the time this microtask runs, and owes nothing. */
      if (chat) queueMicrotask(() => { if (grid.isConnected) liftCover(body); });
    };
  }, [chat, hostRef]);

  

  if (source.kind === 'none') return null;
  /* The terminal shown: nothing over the grid at all. The header's key, now pressed, brings the chat back. */
  if (shown) return null;
  return (
    <div ref={coverRef} className={css.cover} data-pane-chat="chat" onMouseDown={keep}>
      <LaneChat
        project={project}
        agent={agent}
        ptyId={ptyId}
        read={source.kind === 'chat' ? source.read : null}
        failed={source.kind === 'failed'}
        helpersLive={helpersLive}
        stageSide={noteSide ?? laneStageSide}
        onStageRoom={onLaneStageRoom}
        linkQuiet={linkQuiet}
      />
    </div>
  );
}

/** THE LANE AS THE OPENED HEAD NAMES IT: its project before its name when the name does not already lead with it, as the
 *  inbox column's head names a lane ("SIMUX Lead"). */
function laneWho(lane: string, project: string): string {
  return project !== '' && !lane.toLowerCase().startsWith(project.toLowerCase()) ? `${project} ${lane}` : lane;
}

/** THE OPENED HEAD AS THE FOLDING INBOX PAGE DRAWS IT (components/lanestage/LaneStage `SheetHead`): the lane's picture and
 *  name, then the kind's small mark and its word and time read by SIMUX off the note itself (components/kinds/fold), or
 *  for a page running on the design stage, its own name beside the page's mark. */
function openedHead(o: {
  lane: JSX.Element; laneName: string; row: AnswerRowRead | null; reads?: 'document' | 'page'; page: string | null;
}): SheetHead {
  if (o.page !== null) return { lane: o.lane, laneName: o.laneName, glyph: LANE_SHEET_PAGE_MARK, what: o.page };
  if (o.row === null) return { lane: o.lane, laneName: o.laneName, glyph: LANE_SHEET_NOTE_MARK, what: '' };
  const filed = filingStampTime(o.row.asked);
  /* Its kind's word, read with the page's bytes; a page that may yet be the estate's report says only its time until its
   * word is in (ask 52dbd4, 16 Nov 2026), as its prototype controls wait for it (task 848, kinds/page/pageDoc
   * `prototypeControlsShown`); nothing else waits. */
  const word = o.reads === undefined && !prototypeControlsShown(o.row) && kindSlugOf(o.row) === 'page' ? '' : openWordOf(o.row, o.reads);
  const time = filed === null ? '' : dayTime(filed);
  return {
    lane: o.lane,
    laneName: o.laneName,
    glyph: <NoteKindMark kind={rowKind(o.row)} size={15} ground={false} />,
    what: word !== '' && time !== '' ? `${word} \u00b7 ${time}` : word !== '' ? word : time,
  };
}

/** Memoized: the pane draws again once a second while its lane works (the silence tick), and the chat under it reads
 *  everything it draws from its props and its own hooks, so a pane's tick redraws the pane alone. */
export default memo(PaneChat);
