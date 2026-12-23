import { useState, type MouseEvent } from 'react';
import { selectTurnRunning, useChatStore } from '../../store/useChatStore';
import type { Project } from '../../types/estate';
import Plate from '../avatar/Plate';
import railCss from '../rail/ProjectModule.module.css';
import ts from '../terminal/TabStrip.module.css';
import css from './DetachedWorkspace.module.css';
import WorkspaceMenu from './WorkspaceMenu';

const DETACHED_CHATS = 'Detached chats';

function ChatTabStatus({ projectId }: { projectId: string }): JSX.Element | null {
  const running = useChatStore((state) => selectTurnRunning(state, projectId));
  const unread = useChatStore((state) => (state.unseenByProject[projectId] ?? 0) > 0);
  const state = running ? 'thinking' : unread ? 'unread' : 'none';
  if (state === 'none') return null;

  return (
    <span
      className={railCss.chatSlot}
      data-chat-tab-status={projectId}
      data-chat-state={state}
      role="img"
      aria-label={state === 'thinking' ? 'thinking' : 'answers unseen'}
    >
      {state === 'thinking' && (
        <span className={railCss.orbit} data-chat-orbit="" aria-hidden="true" />
      )}
      <span
        className={`${railCss.chatDot} ${state === 'thinking' ? railCss.chatDotThinking : railCss.chatDotUnread}`}
        data-chat-dot={state}
        aria-hidden="true"
      />
    </span>
  );
}

interface Props {
  projects: Project[];
  activeId: string;
  dropProjectName: string | null;
  onPick: (projectId: string) => void;
  onClose: (projectId: string) => void;
  onDragStart: (projectId: string, event: MouseEvent<HTMLElement>) => void;
  availableProjects: Project[];
  onAdd: (project: Project) => void;
}

export default function DetachedChatTabStrip({
  projects, activeId, dropProjectName, onPick, onClose, onDragStart,
  availableProjects, onAdd,
}: Props): JSX.Element {
  const [hovered, setHovered] = useState<string | null>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);

  return (
    <div className={`${ts.strip} ${css.strip}`} data-chat-tab-strip="">
      <div className={`${ts.tabs} ${css.tabs}`}>
        <div
          className={`${ts.tabRun} ${css.tabRun}`}
          role="tablist"
          aria-label={DETACHED_CHATS}
          data-chat-tab-run=""
        >
          <span aria-hidden="true" className={css.runLead} />
          {projects.map((project, index) => {
            const active = project.id === activeId;
            const divider = index > 0
              && !active
              && projects[index - 1].id !== activeId;
            return (
              <div
                key={project.id}
                className={`${css.tab} ${active ? css.tabLive : css.tabRest} ${divider ? css.tabDivider : ''}`}
                data-chat-window-tab={project.id}
                data-tab-live={active ? '' : undefined}
                onMouseDown={(event) => onDragStart(project.id, event)}
                onMouseEnter={() => setHovered(project.id)}
                onMouseLeave={() => setHovered((held) => (held === project.id ? null : held))}
              >
                <span className={css.favicon} aria-hidden="true">
                  <Plate kind="project" id={project.id} size={16} />
                </span>
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={css.tabPick}
                  data-chat-tab-pick={project.id}
                  onClick={() => onPick(project.id)}
                >
                  <ChatTabStatus projectId={project.id} />
                  <span className={`${css.tabLabel} ${active ? css.tabLabelLive : ''}`}>
                    {project.name}
                  </span>
                </button>
                <button
                  type="button"
                  className={`${css.tabClose} ${active || hovered === project.id ? css.tabCloseShown : ''}`}
                  aria-label={`Close chat tab ${project.name}`}
                  data-chat-tab-close={project.id}
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(project.id);
                  }}
                >
                  <svg viewBox="0 0 16 16" width="9" height="9" aria-hidden="true" focusable="false">
                    <path
                      d="M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </div>
            );
          })}
          {dropProjectName !== null && (
            <div
              className={`${css.tab} ${css.tabCue}`}
              data-chat-tab-drop-cue=""
              aria-label={`Drop ${dropProjectName} as a tab`}
            >
              <span className={`${css.favicon} ${css.faviconEmblem}`} aria-hidden="true" />
              <span className={`${css.tabLabel} ${css.tabLabelLive}`}>{dropProjectName}</span>
            </div>
          )}
          <span aria-hidden="true" className={css.runTail} />
        </div>
        <div className={css.newWell}>
          <button
            type="button"
            className={css.newTab}
            aria-label={DETACHED_CHATS}
            aria-haspopup="menu"
            aria-expanded={menuAt !== null}
            data-chat-tab-add=""
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setMenuAt({ x: rect.left, y: rect.bottom });
            }}
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
              <path
                d="M8 3v10M3 8h10"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </div>
      {menuAt !== null && (
        <WorkspaceMenu
          heading={DETACHED_CHATS}
          x={menuAt.x}
          y={menuAt.y}
          items={availableProjects.map((project) => ({
            label: project.name,
            note: '',
            mark: 'tab',
            act: () => {
              setMenuAt(null);
              onAdd(project);
            },
          }))}
          onDismiss={() => setMenuAt(null)}
        />
      )}
    </div>
  );
}
