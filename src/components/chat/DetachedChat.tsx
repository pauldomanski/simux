


import {
  useCallback, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from 'react';
import Plate from '../avatar/Plate';
import dp from '../terminal/DocPane.module.css';
import type { ChatArtifact, ChatThread } from '../../types/chat';
import type { Project } from '../../types/estate';
import { useStore } from '../../store/useStore';
import {
  readChatPins,
  setArtifactPinned,
  setThreadPinned,
  type ChatPins,
} from '../../services/chat/ChatService';
import {
  activeSheet,
  closablePane,
  kindWord,
  railAfterPanes,
  type ArtifactDoor,
  type WorkspacePane,
  type WorkspaceState,
} from '../../lib/detachedWorkspace';
import HeartbeatPulse from './HeartbeatPulse';
import WorkspaceMenu, { type MenuItem } from './WorkspaceMenu';
import WorkspaceStage from './WorkspaceStage';
import WorkspaceThreadRail, { threadName, type ThreadMenuAsk } from './WorkspaceThreadRail';
import { ArtifactPinContext } from './Message';
import ws from './DetachedWorkspace.module.css';
/* The window's own chrome, named at last (design round 7): the veil, the
 * window ground, the 42px head of SPEC-chat-interfaces section 1 and the
 * foot. `css` below is still the chat sheet, and it keeps the chat's
 * placement inside this window (`dConversation`, `dConversationPane`). */
import dw from './DetachedWindow.module.css';
import css from './ProjectChat.module.css';

export {
  CHAT_WINDOW_DOM_EVENT,
  confirmSettledArrival,
  detachedChatLabel,
  detachedProjectFromSearch,
  holdNativeDetachedSurface,
  nativeDetachedProject,
  noteNativeDetachedProjectForTest,
  noteShownThread,
  onDetachedChatGone,
  publishChatWindowEvent,
  shownThreadFor,
} from '../../services/chat/DetachedChatProtocol';
export type { ChatWindowEvent } from '../../services/chat/DetachedChatProtocol';

export type ChatRegister = 'ink' | 'paper';

export {
  closeDetachedChatWindow,
  detachedChatHoldsThread,
  detachedChatIsOpen,
  noteDetachedChatHoldsThread,
  noteDetachedChatOpen,
  openDetachedChatWindow,
  reattachDetachedChatWindow,
  transitionDetachedChatPlacement,
  useDetachedChatHoldsThread,
  useDetachedChatOpen,
} from './detachedChatWindow';


interface Props {
  project: Project;
  register: ChatRegister;
  onRegister: (next: ChatRegister) => void;
  onReattach: () => void;
  /** True after RE-ATTACH while this window is still standing on its other
   *  tabs. The card is drawn over the whole window and DETACH AGAIN undoes
   *  it. */
  reattached: boolean;
  onDetachAgain: () => void;
  threads: ChatThread[];
  currentId: string | null;
  /** Threads whose answer settled while the operator was reading another. */
  unreadThreads: ReadonlySet<string>;
  onPickThread: (threadId: string) => void;
  onNewThread: () => void;
  onArchive: (threadId: string) => void;
  onRestore: (threadId: string) => void;
  onRenameThread: (threadId: string, title: string) => void;
  /** The thread body: the same MessageList the attached pane draws. */
  children: ReactNode;
  /** The composer, band and all. ONE of them, in the first chat pane. */
  composer: ReactNode;
  /** EVERY message in the thread, which is what the card RE-ATTACH raises
   *  counts: it is a sentence about the thread that just went back, not about
   *  his half of it. The away card behind it keeps counting his. */
  messageCount: number;
  workspace: WorkspaceState;
  onAddChatPane: () => void;
  onFocusPane: (at: number) => void;
  onClosePane: (at: number) => void;
  /** A pinned document uses the exact durable artifact door its delivery card
   * uses. The thread row supplies only the record; ProjectChat still owns the read,
   * host resolution and pane placement. */
  onOpenPinnedArtifact: (artifact: ChatArtifact) => void;
  /** The path in the viewer's active tab, for the artifacts group's open mark. */
  openArtifactPath?: string | null;
  /** The browser, the document and the task board: each its own component
   *  with its own reads, so the stage owns geometry and never content. */
  renderSurface: (pane: WorkspacePane) => ReactNode;
  /** The control a non-chat pane's bar carries before its title, when it has
   *  one: a document's COPY, drawn in the doc pane's own bar dress. */
  renderPaneLead?: (pane: WorkspacePane) => ReactNode;
  /** Detached chat tabs recovered from the parked strip, with no browser doors. */
  tabStrip?: ReactNode;
  /** True inside the Tauri child, where the surface fills the OS window. */
  native?: boolean;
}

/** The DOM event a delivered object's right-click raises. The thread draws the
 *  chip and this window owns the doors, so the ask crosses on the window
 *  rather than through a prop threaded down every message renderer. */
export const WORKSPACE_MENU_EVENT = 'dmux-workspace-menu';

export function askWorkspaceMenu(ask: WorkspaceMenuAsk): void {
  window.dispatchEvent(new CustomEvent<WorkspaceMenuAsk>(WORKSPACE_MENU_EVENT, { detail: ask }));
}

/** What the right-click menu is standing on. The artifact ask carries the
 *  pane it would open, so the three doors act on the thing that was clicked
 *  rather than on whatever was delivered last. */
export type WorkspaceMenuAsk =
  | ThreadMenuAsk
  | {
    x: number;
    y: number;
    kind: 'artifact';
    title: string;
    /* THE DOOR IS THE SURFACE'S TO OPEN, not the menu's. Reading the object
     * is `ProjectChat`'s act (it resolves the host, reads the file, and
     * carries the refusal when the file is gone), and only after that read
     * does a pane have anything to name. So the ask carries the act and the
     * menu carries the three words for it. */
    open: (door: ArtifactDoor) => void;
  };

const NO_PINS: ChatPins = { threadIds: [], artifacts: [] };
const PIN_WRITE_FAILURE = 'Pin change was not saved';

function withThreadPin(held: ChatPins, threadId: string, pinned: boolean): ChatPins {
  return {
    ...held,
    threadIds: pinned
      ? [...held.threadIds.filter((id) => id !== threadId), threadId]
      : held.threadIds.filter((id) => id !== threadId),
  };
}

function withArtifactPin(held: ChatPins, artifact: ChatArtifact, pinned: boolean): ChatPins {
  return {
    ...held,
    artifacts: pinned
      ? [...held.artifacts.filter((row) => row.id !== artifact.id), artifact]
      : held.artifacts.filter((row) => row.id !== artifact.id),
  };
}

export default function DetachedChat({
  project, register, onRegister, onReattach, reattached, onDetachAgain,
  threads, currentId, unreadThreads, onPickThread, onNewThread, onArchive,
  onRestore, onRenameThread, children, composer, messageCount, workspace,
  onAddChatPane, onFocusPane, onClosePane,
  onOpenPinnedArtifact, openArtifactPath = null, renderSurface, renderPaneLead, tabStrip = null,
  native = false,
}: Props): JSX.Element {
  /* THE STUDIO LOOK IS THE APP'S, THE REGISTER IS THE WINDOW'S. The window
   * keeps its own PAPER or INK, and wears the app's look beside it (always
   * Studio since 7 Oct 2026, 16:18Z), so its token layer resolves Studio Light or
   * Studio Dark from this scope exactly as the main window's root does. */
  const studio = useStore((s) => s.look === 'studio');
  const [railOpen, setRailOpen] = useState(true);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [menu, setMenu] = useState<WorkspaceMenuAsk | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [pins, setPins] = useState<ChatPins>(NO_PINS);
  const [pinFailure, setPinFailure] = useState<string | null>(null);
  const sheet = activeSheet(workspace);

  const refreshPins = useCallback(async (): Promise<void> => {
    setPins(await readChatPins(project.id));
  }, [project.id]);

  useEffect(() => {
    let live = true;
    setPins(NO_PINS);
    setPinFailure(null);
    void readChatPins(project.id).then((next) => {
      if (live) setPins(next);
    });
    return () => { live = false; };
  }, [project.id]);

  const toggleThreadPin = useCallback((threadId: string, pinned: boolean): void => {
    setPinFailure(null);
    setPins((held) => withThreadPin(held, threadId, pinned));
    void setThreadPinned(project.id, threadId, pinned).then(
      refreshPins,
      () => {
        setPins((held) => withThreadPin(held, threadId, !pinned));
        setPinFailure(PIN_WRITE_FAILURE);
        return refreshPins();
      },
    ).catch(() => undefined);
  }, [project.id, refreshPins]);

  const toggleArtifactPin = useCallback((artifact: ChatArtifact, pinned: boolean): void => {
    setPinFailure(null);
    setPins((held) => withArtifactPin(held, artifact, pinned));
    void setArtifactPinned(project.id, artifact, pinned).then(
      refreshPins,
      () => {
        setPins((held) => withArtifactPin(held, artifact, !pinned));
        setPinFailure(PIN_WRITE_FAILURE);
        return refreshPins();
      },
    ).catch(() => undefined);
  }, [project.id, refreshPins]);

  const artifactPinContext = useMemo(() => ({
    pinned: new Set(pins.artifacts.map((artifact) => artifact.id)),
    onToggle: toggleArtifactPin,
  }), [pins.artifacts, toggleArtifactPin]);
  const pinnedThreadIds = useMemo(() => new Set(pins.threadIds), [pins.threadIds]);

  /* THE SPLIT RETRACTS THE RAIL, WHICHEVER DOOR THE SPLIT CAME THROUGH.
   *
   * The pane menu, an artifact opening beside the thread, a web link from the
   * chat, the strip's own SPLIT RIGHT and SPLIT DOWN: every one of them ends as
   * a change in the tab's pane count, and that count is the one thing all of
   * them share. So the rule is read off the count here rather than written into
   * each door, and a door added later gets it for free.
   *
   * A TAB CHANGE IS NOT A SPLIT. Moving from a whole tab to one that is already
   * divided leaves the rail exactly as the operator left it, so only a count
   * that moved under the SAME tab is put to the rule. */
  const paneCount = sheet.panes.length;
  const lastSplit = useRef(paneCount);
  useEffect(() => {
    const before = lastSplit.current;
    lastSplit.current = paneCount;
    setRailOpen((held) => railAfterPanes(before, paneCount, held));
  }, [paneCount]);

  /* THE MENU IS AN ARTIFACT'S DOOR TOO, and the artifact lives in the thread,
   * which is drawn by MessageList and knows nothing about this window. The
   * right-click reaches here as a DOM event on the window's own root, carrying
   * the pane the chip would open. One listener, so a chip added anywhere in
   * the thread gets the doors without the thread learning about tabs. */
  useEffect(() => {
    const onAsk = (raw: Event): void => {
      const ask = (raw as CustomEvent<WorkspaceMenuAsk>).detail;
      if (ask) setMenu(ask);
    };
    window.addEventListener(WORKSPACE_MENU_EVENT, onAsk);
    return () => window.removeEventListener(WORKSPACE_MENU_EVENT, onAsk);
  }, []);

  /* Escape puts the menu away, and only the menu: the composer's own Escape
   * still pushes a queued turn and stops a live run. */
  useEffect(() => {
    if (menu === null) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenu(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  const startRename = useCallback((threadId: string, name: string) => {
    setMenu(null);
    setRenameDraft(name);
    setRenaming(threadId);
  }, []);

  const commitRename = useCallback(() => {
    if (renaming === null) return;
    const name = renameDraft.trim();
    const held = renaming;
    setRenaming(null);
    /* An empty box is not a rename. The thread keeps the title it had, which
     * is the only reading that cannot lose a name to a stray keystroke. */
    if (name) onRenameThread(held, name);
  }, [renaming, renameDraft, onRenameThread]);

  const menuItems = useCallback((ask: WorkspaceMenuAsk): MenuItem[] => {
    if (ask.kind === 'artifact') {
      const door = (which: ArtifactDoor) => () => {
        setMenu(null);
        ask.open(which);
      };
      return [
        { label: 'A split to the right', note: 'Default', mark: 'right', act: door('right') },
        { label: 'A split below', note: '', mark: 'down', act: door('down') },
      ];
    }
    if (ask.kind === 'archived') {
      return [{
        label: 'Put back',
        note: '',
        mark: 'tab',
        act: () => {
          setMenu(null);
          onRestore(ask.id);
        },
      }];
    }
    return [
      { label: 'Rename', note: '⏎', mark: 'tab', act: () => startRename(ask.id, ask.name) },
      {
        label: 'Open in a split',
        note: '',
        mark: 'right',
        act: () => {
          setMenu(null);
          onPickThread(ask.id);
          /* A SECOND CHAT PANE IS A READING PANE. The composer stays in the
           * first one, because ONE COMPOSER AT A TIME under one thread is the
           * law FAULT 8 wrote (two live instances was most of the detach
           * transition's jank) and two send buttons over one thread would be
           * two ways to lose a draft. */
          onAddChatPane();
        },
      },
      {
        label: 'Archive',
        note: '',
        mark: 'down',
        act: () => {
          setMenu(null);
          onArchive(ask.id);
        },
      },
    ];
  }, [onAddChatPane, onRestore, onPickThread, onArchive, startRename]);

  const threadTitle = currentId === null
    ? 'Untitled'
    : threadName(threads.find((row) => row.id === currentId) ?? { title: undefined } as ChatThread);

  /* Which chat pane carries the composer: the first one in the tab. */
  const composerPane = sheet.panes.find((pane) => pane.kind === 'chat')?.sid ?? null;

  const chatSurface = (pane: WorkspacePane): ReactNode => (
    <div className={ws.paneSurface}>
      {/* THE RAIL STAYS MOUNTED AND CLOSES BY ANIMATING. Unmounting it on a
        * split was the squash: the element left in one frame and the chat
        * column snapped to its new width. It keeps its 244px of content inside
        * a box whose WIDTH moves, so the thread widens as the rail leaves and
        * narrows as it comes back. */}
      <WorkspaceThreadRail
        open={railOpen}
        threads={threads}
        currentId={currentId}
        unread={unreadThreads}
        archiveOpen={archiveOpen}
        onToggleArchive={() => setArchiveOpen((held) => !held)}
        onPick={(id) => {
          setMenu(null);
          onPickThread(id);
        }}
        onNewThread={() => {
          setMenu(null);
          onNewThread();
        }}
        onMenu={setMenu}
        pinnedThreadIds={pinnedThreadIds}
        pinnedArtifacts={pins.artifacts}
        onToggleThreadPin={toggleThreadPin}
        onOpenPinnedArtifact={onOpenPinnedArtifact}
        openArtifactPath={openArtifactPath}
        onToggleArtifactPin={toggleArtifactPin}
        renaming={renaming}
        renameDraft={renameDraft}
        onRenameDraft={setRenameDraft}
        onCommitRename={commitRename}
        onCancelRename={() => setRenaming(null)}
        onStartRename={startRename}
      />
      <div className={`${ws.paneColumn} ${css.dConversation}`}>
        <section className={css.dConversationPane} data-chat-detached-pane="">
          <ArtifactPinContext.Provider value={artifactPinContext}>
            {children}
          </ArtifactPinContext.Provider>
        </section>
        {pane.sid === composerPane && (
          <footer className={dw.dFoot} data-chat-foot="">{composer}</footer>
        )}
      </div>
    </div>
  );

  const backCard = (
    <div className={ws.backCard} data-chat-reattached="">
      <div className={ws.backInner}>
        <span className={ws.backEmblem}>
          <Plate kind="project" id={project.id} size={46} />
        </span>
        <span className={ws.backWords}>
          The chat is back in the main window. This window keeps the document
          splits you opened.
        </span>
        <span className={`mono ${ws.backCount}`}>
          {`${messageCount} ${messageCount === 1 ? 'message' : 'messages'} in this thread`}
        </span>
        <button
          type="button"
          className={`${dp.barButton} ${ws.backButton}`}
          data-chat-detach-again=""
          onClick={onDetachAgain}
        >
          DETACH AGAIN
        </button>
      </div>
    </div>
  );

  /* THE BROWSER HARNESS HAS ONE SCREEN, and that is the whole of this branch.
   *
   * In the app RE-ATTACH with work leaves TWO windows: the card stands in the
   * second one and the composer it handed back stands in the main one, both
   * reachable, neither over the other. In preview both live in one page under a
   * fixed veil, so drawing the workspace here while the thread is home buries
   * the composer that just came back: the operator can read it and cannot type
   * in it.
   *
   * So in preview, while the card is up, this layer IS the card. The
   * arrangement is untouched state on the surface above, and DETACH AGAIN draws
   * every tab and split of it again. A native child keeps drawing its whole
   * window, because that window is its own screen. */
  const cardOnly = reattached && !native;
  if (cardOnly) {
    return (
      <div
        className={`${dw.veil} ${dw.veilThrough} registerScope`}
        data-chat-detached-veil=""
        data-register={register}
        data-look={studio ? 'studio' : undefined}
      >
        {backCard}
      </div>
    );
  }

  return (
    <div className={dw.veil} data-chat-detached-veil="" data-chat-native-window={native ? '' : undefined}>
      <div
        className={`${dw.detachedRoot} ${native ? dw.detachedNativeRoot : ''} registerScope`}
        data-register={register}
        data-look={studio ? 'studio' : undefined}
        data-chat-detached=""
        /* This window takes a file drop over its whole face while it holds
         * the composer, and the veil the composer portals in resolves its
         * tokens from THIS register scope, so the invitation wears the
         * window's own register (lib/chatDrop). */
        data-chat-drop-scope=""
        role="dialog"
        aria-label={`${project.name} chat, detached`}
      >
        <header className={dw.dHead}>
          {/* THE HEAD IS CHROME, NOT A PROJECT ROW (SPEC section 1): the
            * reference hardcodes the register's own emblem and the wordmark,
            * exactly as the main window's top bar wears the brand. The emblem
            * follows THIS window's register through the stylesheet, which is
            * what the project plate could not do: Plate picks its mark off the
            * app's store theme, and this window's register is its own. The
            * project keeps its name on the window's aria-label above. */}
          <span className={dw.dEmblem} data-window-emblem="" aria-hidden="true" />
          <span className={dw.dName}>SIMUX</span>
          <span className={dw.dDivider} aria-hidden="true" />
          <span className={`mono ${dw.dKind}`} data-workspace-kind="">{kindWord(workspace)}</span>
          {pinFailure !== null && (
            <span className={`mono ${dw.dKind}`} data-pin-failure="" role="status">
              {pinFailure}
            </span>
          )}
          <span className={dw.dSpace} />
          <div className={dw.dRegister} role="group" aria-label="Window register">
            <button
              type="button"
              className={`${dw.dRegisterBtn} ${register === 'paper' ? dw.dRegisterOn : ''}`}
              aria-pressed={register === 'paper'}
              onClick={() => onRegister('paper')}
            >
              PAPER
            </button>
            <button
              type="button"
              className={`${dw.dRegisterBtn} ${register === 'ink' ? dw.dRegisterOn : ''}`}
              aria-pressed={register === 'ink'}
              onClick={() => onRegister('ink')}
            >
              INK
            </button>
          </div>
          <span className={`${dw.dDivider} ${dw.dDividerSpaced}`} aria-hidden="true" />
          {/* THE DESIGN GIVES THIS ONE BUTTON THE RING EDGE, and it is the
            * only control in the head that carries it: `dp-barButton` rests on
            * the hairline and the quiet ink, and the design's own style sets
            * `border-color: var(--t-ring); color: var(--t-text-2)` over it, so
            * the act that ends the window reads as the head's landmark. Worn
            * bare it wore the resting dress and said nothing. */}
          <button
            type="button"
            className={`${dp.barButton} ${dw.dReattach}`}
            data-chat-reattach=""
            onClick={onReattach}
          >
            RE-ATTACH
          </button>
        </header>

        {tabStrip}

        <WorkspaceStage
          sheet={sheet}
          subjects={{ thread: threadTitle, project: project.name }}
          onFocus={onFocusPane}
          onClose={onClosePane}
          canClose={(at) => closablePane(sheet, at)}
          barLead={(pane) => (pane.kind === 'chat' ? (
            <>
              {/* THE TOGGLE IS THE DRAWN SIDEBAR GLYPH, not a second THREADS
               * label: the rail's own head already carries the word and the
               * count, and no reading is spelled twice in one window (SPEC
               * sections 0 and 3). A 24px slot on the bar button's own 18px
               * body, holding the reference's 12px sidebar drawing. */}
              <button
                type="button"
                className={`${dp.barButton} ${ws.railToggle} ${railOpen ? ws.barButtonOn : ''}`}
                data-chat-threads=""
                aria-pressed={railOpen}
                aria-label={railOpen ? 'Hide the threads rail' : 'Show the threads rail'}
                onClick={(event) => {
                  event.stopPropagation();
                  setRailOpen((held) => !held);
                }}
              >
                <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
                  <rect x="1.6" y="2.6" width="12.8" height="10.8" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                  <path d="M6.4 2.6V13.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
                  <path d="M1.6 4.6h4.8M1.6 7h4.8" fill="none" stroke="currentColor" strokeWidth="1.1" opacity="0.55" />
                </svg>
              </button>
              {currentId !== null && (
                <button
                  type="button"
                  className={`${dp.barButton} ${ws.railToggle} ${ws.pinToggle} ${pins.threadIds.includes(currentId) ? ws.pinToggleOn : ''}`}
                  data-thread-pin={currentId}
                  aria-pressed={pins.threadIds.includes(currentId)}
                  aria-label={`${pins.threadIds.includes(currentId) ? 'Unpin' : 'Pin'} ${threadTitle}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleThreadPin(currentId, !pins.threadIds.includes(currentId));
                  }}
                >
                  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
                    <path d="M5 2.5h6l-1 4 2 2H4l2-2-1-4zM8 8.5v5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" />
                  </svg>
                </button>
              )}
              {
}
              <HeartbeatPulse projectId={project.id} />
            </>
          ) : renderPaneLead?.(pane) ?? null)}
          renderSurface={(pane) => (
            pane.kind === 'chat' ? chatSurface(pane) : renderSurface(pane)
          )}
        />

        {menu !== null && (
          <WorkspaceMenu
            /* THE ARTIFACT MENU'S HEADING IS THE REFERENCE'S OWN WORDS (read
             * 7, 2026-08-26): `Open baton in`, measured off the reference in
             * both registers. The reference states that heading as a constant
             * beside an object whose file is
             * `baton-20260824T154344Z.md`, so it is not the object's name
             * shortened; it is the word the design put there. The round report
             * carries the question of whether a real artifact's name belongs
             * in this line. */
            heading={
              menu.kind === 'artifact' ? 'Open baton in'
                : menu.name
            }
            x={menu.x}
            y={menu.y}
            items={menuItems(menu)}
            onDismiss={() => setMenu(null)}
          />
        )}

        {reattached && backCard}
      </div>
    </div>
  );
}
