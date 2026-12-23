


import {
  useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent,
} from 'react';
import type { ChatArtifact, ChatArtifactSource, ChatThread } from '../../types/chat';
import { fileCardKind, fileCardName, fileCardTag } from '../../lib/fileCard';
import { useArtifactsOpen } from '../../lib/artifactFold';
import {
  artifactGroupKey, groupThreadArtifacts, splitArtifactName,
} from '../../lib/chatArtifacts';
import { useTip } from '../../lib/tips';
import { listThreadArtifacts } from '../../services/chat/ChatService';
import {
  CHAT_WINDOW_DOM_EVENT, type ChatWindowEvent,
} from '../../services/chat/DetachedChatProtocol';
import { threadAge } from './ThreadList';
import css from './DetachedWorkspace.module.css';

export interface ThreadMenuAsk {
  x: number;
  y: number;
  kind: 'thread' | 'archived';
  id: string;
  name: string;
}

interface Props {
  

  open: boolean;
  threads: ChatThread[];
  currentId: string | null;
  unread: ReadonlySet<string>;
  archiveOpen: boolean;
  onToggleArchive: () => void;
  onPick: (threadId: string) => void;
  onNewThread: () => void;
  onMenu: (ask: ThreadMenuAsk) => void;
  pinnedThreadIds: ReadonlySet<string>;
  pinnedArtifacts: ChatArtifact[];
  /** The path standing in the viewer's active tab, for the group's open mark. */
  openArtifactPath?: string | null;
  onToggleThreadPin: (threadId: string, pinned: boolean) => void;
  onOpenPinnedArtifact: (artifact: ChatArtifact) => void;
  onToggleArtifactPin: (artifact: ChatArtifact, pinned: boolean) => void;
  /** The thread whose name is being typed, or null. The window owns it, so a
   *  rename asked for from the right-click menu lands in the same box the
   *  double-click opens. */
  renaming: string | null;
  renameDraft: string;
  onRenameDraft: (text: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onStartRename: (threadId: string, name: string) => void;
}

export function threadName(thread: ChatThread): string {
  return thread.title ?? 'Untitled';
}

function PinGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true" focusable="false">
      <path d="M5 2.5h6l-1 4 2 2H4l2-2-1-4zM8 8.5v5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function ThreadPinMark({ thread, onToggle }: {
  thread: ChatThread;
  onToggle: (threadId: string, pinned: boolean) => void;
}): JSX.Element {
  const name = threadName(thread);
  return (
    <button
      type="button"
      className={css.railPinned}
      data-thread-pinned={thread.id}
      aria-label={`Unpin ${name}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(thread.id, false);
      }}
    >
      <span className={css.railPinnedGlyph}><PinGlyph /></span>
      <span className={`mono ${css.railPinnedWord}`}>Pinned</span>
    </button>
  );
}

function PinnedArtifactRows({ artifacts, onOpen, onToggle }: {
  artifacts: ChatArtifact[];
  onOpen: (artifact: ChatArtifact) => void;
  onToggle: (artifact: ChatArtifact, pinned: boolean) => void;
}): JSX.Element | null {
  const tip = useTip();
  if (artifacts.length === 0) return null;
  return (
    <div className={css.railArtifacts} data-thread-artifacts={artifacts[0].threadId}>
      {artifacts.map((artifact) => {
        const path = artifact.source.kind === 'file' ? artifact.source.path : undefined;
        const artifactName = path ? fileCardName(path) : artifact.title;
        return (
          <div key={artifact.id} className={css.railArtifact}>
            <button
              type="button"
              className={css.railArtifactPick}
              data-pinned-artifact={artifact.id}
              data-tip={tip(path)}
              onClick={(event) => {
                event.stopPropagation();
                onOpen(artifact);
              }}
            >
              <span className={css.railArtifactGlyph} aria-hidden="true">
                <svg viewBox="0 0 16 16" width="11" height="11" focusable="false">
                  <path d="M3.5 2.5h5l4 4v7h-9zM8.5 2.5v4h4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                </svg>
              </span>
              <span className={css.railArtifactName}>{artifactName}</span>
            </button>
            <button
              type="button"
              className={css.railArtifactUnpin}
              data-pinned-artifact-unpin={artifact.id}
              aria-label={`Unpin ${artifactName}`}
              onClick={(event) => {
                event.stopPropagation();
                onToggle(artifact, false);
              }}
            >
              <PinGlyph />
            </button>
          </div>
        );
      })}
    </div>
  );
}

async function allThreadArtifacts(projectId: string, threadId: string): Promise<ChatArtifact[]> {
  const artifacts: ChatArtifact[] = [];
  let cursor: string | undefined;
  do {
    const page = await listThreadArtifacts(projectId, threadId, { cursor, limit: 100 });
    if (page.kind !== 'ready') return [];
    artifacts.push(...page.artifacts);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return artifacts;
}




function ArtifactKindGlyph({ artifact }: { artifact: ChatArtifact }): JSX.Element {
  const path = artifact.source.kind === 'file' ? artifact.source.path : null;
  const kind = path === null ? artifact.source.kind : fileCardKind(path);
  return (
    <span className={css.railArtifactGlyph} data-artifact-kind={kind} aria-hidden="true">
      {kind === 'image' ? (
        <svg viewBox="0 0 16 16" width="11" height="11" focusable="false">
          <rect x="2.5" y="3.5" width="11" height="9" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M3.5 11.5l3.2-3.2 2.1 2.1 1.7-1.7 2 2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" width="11" height="11" focusable="false">
          <path d="M3.5 2.5h5l4 4v7h-9zM8.5 2.5v4h4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

/** The kind tag on the meta line: the extension, or the source kind's word. */
function artifactTag(artifact: ChatArtifact): string {
  return artifact.source.kind === 'file' ? fileCardTag(artifact.source.path) : KIND_TAGS[artifact.source.kind];
}

/** The tag beside the glyph for a source with no file extension to read. */
const KIND_TAGS: Record<ChatArtifactSource['kind'], string> = {
  file: 'TXT', web: 'WEB', inline: 'TXT', comparison: 'DIFF',
};

/** A name drawn as two runs: a head that may give way to an ellipsis and a
 *  tail that never does, so five rows cannot all read the same cut. */
function ArtifactNameRuns({ name }: { name: string }): JSX.Element {
  const { head, tail } = splitArtifactName(name);
  return (
    <span className={css.railArtifactName} data-artifact-name="">
      <span className={css.railArtifactNameHead}>{head}</span>
      {tail !== '' && <span className={css.railArtifactNameTail}>{tail}</span>}
    </span>
  );
}

/** The attached strip and detached rail share this read and these exact rows. */
export function ThreadArtifactList({
  projectId, threadId, variant, onOpen, openPath = null, pinnedArtifacts = NO_PINNED,
}: {
  projectId: string;
  threadId: string;
  variant: 'attached' | 'rail';
  onOpen: (artifact: ChatArtifact) => void;
  /** The path standing in the viewer's active tab, so its row wears the mark. */
  openPath?: string | null;
  /** The pinned records, so a pinned path's row wears the pin. Pins keep
   *  their own rows above the group; this only marks. */
  pinnedArtifacts?: readonly ChatArtifact[];
}): JSX.Element | null {
  const [artifacts, setArtifacts] = useState<ChatArtifact[]>([]);
  const [open, toggleOpen] = useArtifactsOpen(threadId);
  const [histories, setHistories] = useState<ReadonlySet<string>>(() => new Set());
  const tip = useTip();
  const readGeneration = useRef(0);
  const reload = useCallback((): void => {
    const generation = ++readGeneration.current;
    void allThreadArtifacts(projectId, threadId).then((rows) => {
      if (readGeneration.current === generation) setArtifacts(rows);
    }, () => {
      if (readGeneration.current === generation) setArtifacts([]);
    });
  }, [projectId, threadId]);

  useEffect(() => {
    reload();
    const onSettled = (raw: Event): void => {
      const event = (raw as CustomEvent<ChatWindowEvent>).detail;
      if (event?.kind === 'settled'
        && event.projectId === projectId
        && event.threadId === threadId) reload();
    };
    window.addEventListener(CHAT_WINDOW_DOM_EVENT, onSettled);
    return () => {
      readGeneration.current += 1;
      window.removeEventListener(CHAT_WINDOW_DOM_EVENT, onSettled);
    };
  }, [projectId, threadId, reload]);

  const groups = useMemo(() => groupThreadArtifacts(artifacts), [artifacts]);
  const pinnedKeys = useMemo(
    () => new Set(pinnedArtifacts.map((artifact) => artifactGroupKey(artifact.source))),
    [pinnedArtifacts],
  );
  if (groups.length === 0) return null;
  const now = Date.now();
  const newest = groups[0];
  const toggleHistory = (key: string): void => {
    setHistories((held) => {
      const next = new Set(held);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  return (
    <div
      className={css.railArtifacts}
      data-artifact-list={variant}
      data-thread-artifacts={threadId}
      data-artifacts-open={open ? '' : undefined}
    >
      <button
        type="button"
        className={css.railArtifactsHead}
        data-artifacts-head=""
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          toggleOpen();
        }}
      >
        <span className={`mono ${css.railWord}`}>Artifacts</span>
        <span className={css.railCount} data-artifacts-count="">{groups.length}</span>
        {!open && <ArtifactNameRuns name={newest.name} />}
        <span className={css.railArtifactsCaret} aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className={css.railArtifactRows} data-artifact-rows="">
          {groups.map((group) => {
            const isOpen = group.path !== null && group.path === openPath;
            const pinned = pinnedKeys.has(group.key);
            const historyOpen = histories.has(group.key);
            return (
              <div key={group.key} className={css.railArtifactGroup}>
                <div
                  className={`${css.railArtifact} ${isOpen ? css.railArtifactOpen : ''}`}
                  data-artifact-row={group.newest.id}
                >
                  <button
                    type="button"
                    className={css.railArtifactPick}
                    data-thread-artifact={group.newest.id}
                    data-tip={tip(group.path)}
                    aria-current={isOpen ? 'true' : undefined}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(group.newest);
                    }}
                  >
                    <ArtifactKindGlyph artifact={group.newest} />
                    <span className={css.railArtifactBody}>
                      <ArtifactNameRuns name={group.name} />
                      <span className={css.railArtifactMeta}>
                        <span className={`mono ${css.railArtifactTag}`}>{artifactTag(group.newest)}</span>
                        <span className={`mono ${css.railArtifactAge}`}>
                          {threadAge(group.newest.createdAt, now)}
                        </span>
                        {pinned && (
                          <span className={css.railArtifactPinMark} data-artifact-pinned="" aria-label="Pinned">
                            <PinGlyph />
                          </span>
                        )}
                        {isOpen && (
                          <span className={`mono ${css.railArtifactOpenWord}`} data-artifact-open="">Open</span>
                        )}
                      </span>
                    </span>
                  </button>
                  {group.writes.length > 1 && (
                    <button
                      type="button"
                      className={`mono ${css.railArtifactCount}`}
                      data-artifact-count={group.newest.id}
                      aria-expanded={historyOpen}
                      aria-label={`${group.writes.length} writes of ${group.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleHistory(group.key);
                      }}
                    >
                      {group.writes.length}
                    </button>
                  )}
                </div>
                {historyOpen && (
                  <div className={css.railArtifactHistory} data-artifact-history={group.newest.id}>
                    {group.writes.map((write, index) => (
                      <button
                        key={write.id}
                        type="button"
                        className={css.railArtifactWrite}
                        data-artifact-write={write.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpen(write);
                        }}
                      >
                        <span className={`mono ${css.railArtifactWriteOrder}`}>
                          {index === 0 ? 'Newest' : `${group.writes.length - index} of ${group.writes.length}`}
                        </span>
                        <span className={`mono ${css.railArtifactAge}`}>
                          {threadAge(write.createdAt, now)}
                        </span>
                      </button>
                    ))}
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

const NO_PINNED: readonly ChatArtifact[] = [];

export default function WorkspaceThreadRail({
  open, threads, currentId, unread, archiveOpen, onToggleArchive, onPick, onNewThread,
  onMenu, renaming, renameDraft, onRenameDraft, onCommitRename, onCancelRename,
  onStartRename, pinnedThreadIds, pinnedArtifacts, openArtifactPath = null, onToggleThreadPin,
  onOpenPinnedArtifact, onToggleArtifactPin,
}: Props): JSX.Element {
  const live = threads.filter((thread) => !thread.archivedAt);
  const orderedLive = [
    ...live.filter((thread) => pinnedThreadIds.has(thread.id)),
    ...live.filter((thread) => !pinnedThreadIds.has(thread.id)),
  ];
  const archived = threads.filter((thread) => thread.archivedAt);
  const orderedArchived = [
    ...archived.filter((thread) => pinnedThreadIds.has(thread.id)),
    ...archived.filter((thread) => !pinnedThreadIds.has(thread.id)),
  ];
  const renameRef = useRef<HTMLInputElement>(null);
  /* The box takes the caret and the whole name the moment it opens, because a
   * rename that starts with the cursor somewhere in the middle of the old
   * title is a rename nobody asked for. */
  useEffect(() => {
    if (renaming === null) return;
    const box = renameRef.current;
    if (!box) return;
    box.focus();
    box.select();
  }, [renaming]);

  const askMenu = (
    event: ReactMouseEvent,
    kind: 'thread' | 'archived',
    thread: ChatThread,
  ): void => {
    event.preventDefault();
    onMenu({ x: event.clientX, y: event.clientY, kind, id: thread.id, name: threadName(thread) });
  };

  return (
    <nav
      aria-label="Threads"
      className={`${css.rail} ${open ? css.railOpen : css.railShut}`}
      data-threads-rail=""
      data-rail-open={open ? '' : undefined}
    >
      {/* The nav's own 244px of content, held at that width inside the box
        * that moves, so no row reflows while the rail travels. */}
      <div className={css.railInner}>
        <div className={css.railHead}>
          <span className={`mono ${css.railWord}`}>Threads</span>
          <span className={`mono ${css.railCount}`} data-thread-count="">{live.length}</span>
          <span className={css.railSpacer} />
          <button
            type="button"
            className={css.railNew}
            aria-label="New thread"
            data-thread-new=""
            onClick={onNewThread}
          >
            {/* The plus is drawn, not typed: two 1.6px round-capped strokes,
             * 11px, the reference's own path. */}
            <svg
              viewBox="0 0 16 16"
              width={11}
              height={11}
              aria-hidden="true"
              focusable="false"
              className={css.railNewGlyph}
            >
              <path d="M8 3.4V12.6M3.4 8h9.2" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className={css.railList}>
          {orderedLive.map((thread) => {
            const here = thread.id === currentId;
            const name = threadName(thread);
            const editing = renaming === thread.id;
            const fresh = unread.has(thread.id) && !here;
            const pinned = pinnedThreadIds.has(thread.id);
            const artifacts = pinnedArtifacts.filter((artifact) => artifact.threadId === thread.id);
            return (
              <div key={thread.id} className={css.railGroup} data-thread-group={thread.id}>
                <div
                  className={`${css.railRow} ${here ? css.railRowHere : ''}`}
                  data-thread-shell={thread.id}
                  onContextMenu={(event) => askMenu(event, 'thread', thread)}
                >
                  {fresh && (
                    <span
                      className={css.railStub}
                      aria-hidden="true"
                      data-thread-stub={thread.id}
                    />
                  )}
                  {editing ? (
                    <input
                      ref={renameRef}
                      className={css.railRename}
                      aria-label="Thread name"
                      data-thread-rename={thread.id}
                      value={renameDraft}
                      onChange={(event) => onRenameDraft(event.target.value)}
                      onBlur={onCommitRename}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          onCommitRename();
                        }
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          onCancelRename();
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className={css.railPick}
                      aria-pressed={here}
                      data-thread-row={thread.id}
                      onClick={() => onPick(thread.id)}
                      onDoubleClick={() => onStartRename(thread.id, name)}
                    >
                      <span className={`${css.railName} ${here ? css.railNameHere : ''}`}>{name}</span>
                      <span className={css.railMeta} data-thread-meta={thread.id}>
                        <span className={`mono ${css.railAge}`}>
                          {threadAge(thread.updatedAt, Date.now())}
                        </span>
                        {fresh && (
                          <span
                            className={css.railUnread}
                            aria-label="Unread reply"
                            data-thread-unread={thread.id}
                          >
                            <span className={css.railUnreadDot} aria-hidden="true" />
                            <span className={`mono ${css.railUnreadWord}`}>New</span>
                          </span>
                        )}
                      </span>
                    </button>
                  )}
                  {pinned && !editing && (
                    <ThreadPinMark thread={thread} onToggle={onToggleThreadPin} />
                  )}
                </div>
                <PinnedArtifactRows
                  artifacts={artifacts}
                  onOpen={onOpenPinnedArtifact}
                  onToggle={onToggleArtifactPin}
                />
                <ThreadArtifactList
                  projectId={thread.projectId}
                  threadId={thread.id}
                  variant="rail"
                  onOpen={onOpenPinnedArtifact}
                  openPath={here ? openArtifactPath : null}
                  pinnedArtifacts={artifacts}
                />
              </div>
            );
          })}
          {live.length === 0 && <div className={css.railArchivedName}>No open threads</div>}
        </div>
        {archived.length > 0 && (
          <div className={css.railArchive}>
            <button
              type="button"
              className={`mono ${css.railArchiveToggle}`}
              aria-expanded={archiveOpen}
              data-thread-archive-toggle=""
              onClick={onToggleArchive}
            >
              <span className={css.railArchiveWord}>Archive</span>
              <span className={css.railArchiveCount} data-thread-archive-count="">
                {archived.length}
              </span>
              <span className={css.railArchiveCaret} aria-hidden="true">
                {archiveOpen ? '▴' : '▾'}
              </span>
            </button>
            {archiveOpen && orderedArchived.map((thread) => {
              const name = threadName(thread);
              const pinned = pinnedThreadIds.has(thread.id);
              const artifacts = pinnedArtifacts.filter((artifact) => artifact.threadId === thread.id);
              return (
                <div key={thread.id} className={css.railGroup}>
                  <div
                    className={css.railArchivedRow}
                    data-thread-archived={thread.id}
                    onContextMenu={(event) => askMenu(event, 'archived', thread)}
                  >
                    <span className={css.railArchivedName}>{name}</span>
                    {pinned && (
                      <ThreadPinMark thread={thread} onToggle={onToggleThreadPin} />
                    )}
                  </div>
                  <PinnedArtifactRows
                    artifacts={artifacts}
                    onOpen={onOpenPinnedArtifact}
                    onToggle={onToggleArtifactPin}
                  />
                  <ThreadArtifactList
                    projectId={thread.projectId}
                    threadId={thread.id}
                    variant="rail"
                    onOpen={onOpenPinnedArtifact}
                    pinnedArtifacts={artifacts}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </nav>
  );
}
