/* The middle band's one decision: which surface a project is showing.
 *
 * CHAT_WIRING step A4, and the plan's section 4. App.tsx used to assume the
 * middle region is always `Console`; it now mounts this host, which reads the
 * surface selection and shows the matching surface. `Console` is composed
 * unchanged and keeps its own presence gate.
 *
 * CONSOLE STAYS MOUNTED, ALWAYS. Switching surfaces is a VIEW change, and the
 * plan's section 39.2 is explicit that terminal sessions stay logically
 * available across it. Unmounting `Console` would tear down the terminal
 * column and every PTY hook in it, so when another surface is up the console
 * is HIDDEN with `display: none` on a wrapper and never removed from the
 * tree. The wrapper, not `Console` itself, wears the visibility, so nothing
 * about the console's own markup changes with the surface.
 *
 * WHAT THE OTHER SURFACES ARE IN THIS BUILD: placeholders that prove the
 * navigation, per BUILD_ORDER Phase 1. Chat and tasks are real; activity and
 * files say plainly that they have not landed, and activity says so because
 * decision D4 put it inside the tasks surface as a filter rather than here.
 * A selection pointing at a project that no longer exists falls back to the
 * console. An empty selected project also owns the console regardless of the
 * previous surface selection, because its Add Agent blank state lives there.
 * The ids in a selection are resolved here, at render time, which is what lets
 * a stale selection cost a view and never a crash.
 */

import AttentionBanner from '../attention/AttentionBanner';
import AccountsWarning from '../attention/AccountsWarning';
import Console from '../terminal/Console';
import { lazyView, useIdlePreload } from '../LazyView';
import { ProjectChatView } from '../chat/ProjectChatView';
import { useStore } from '../../store/useStore';
import { useSurfaceStore } from '../../store/useSurfaceStore';
import type { Project } from '../../types/estate';
import HqView from '../hq/HqView';
import { useHqStanding } from '../../lib/hq';
import css from './ProjectSurfaceHost.module.css';

/* THE CHAT AND TASKS SURFACES ARE THEIR OWN CHUNKS (PERF, 2026-09-24). The
 * console is what stands at start; both are fetched when the webview is idle.
 * See components/chat/ProjectChatView and components/LazyView. */
export const ProjectTasksView = lazyView(() => import('../tasks/ProjectTasks').then((m) => m.default));

/** Activity and files, before their PRs land: the surface exists, the seam
 *  works, and the panel says exactly that rather than drawing dead furniture.
 *  Chat's placeholder retired at D8 and tasks' retired at PR F; both are
 *  real. Activity is reachable as a kind and is drawn as a FILTER inside the
 *  tasks surface (decision D4), so this panel names where it went. */
function ComingPlaceholder({ project, kind }: { project: Project; kind: string }) {
  const label = kind === 'activity' ? 'PROJECT ACTIVITY' : 'PROJECT FILES';
  const noun = kind;
  return (
    <section className={css.panel} data-surface-panel={kind} aria-label={`${label.toLowerCase()}, ${project.name}`}>
      <span className={css.eyebrow}>{label}</span>
      <h2 className={css.title}>{project.name}</h2>
      <p className={css.sentence}>
        {kind === 'activity'
          ? 'Project activity is a filter inside the tasks surface, not a surface of its own.'
          : `Project ${noun} has not landed in this build yet.`}
      </p>
    </section>
  );
}

export default function ProjectSurfaceHost() {
  const surface = useSurfaceStore((s) => s.surface);
  const selectedProject = useStore((s) => s.projects.find((p) => p.id === s.proj) ?? null);
  const project = useStore((s) => s.projects.find((p) => p.id === surface.projectId) ?? null);
  /* The console shows for the agent surface, for any selection this render
   * cannot resolve, and for the selected project's zero-agent state. The last
   * clause prevents a previous project's chat, tasks, or browser surface from
   * covering the new project's Add Agent door. */
  useIdlePreload(ProjectChatView, ProjectTasksView);
  

  const hq = useHqStanding();
  const consoleUp = !hq && (selectedProject?.agents.length === 0
    || surface.kind === 'agent'
    || project === null);
  return (
    <div className={css.host}>
      {
}
      {
}
      <AccountsWarning />
      <AttentionBanner />
      <div
        className={consoleUp ? css.pane : css.paneHidden}
        data-surface-console=""
        data-surface-console-hidden={consoleUp ? undefined : ''}
      >
        <Console />
      </div>
      {hq && <HqView />}
      {!hq && !consoleUp && project && surface.kind === 'chat' && (
        <ProjectChatView key={project.id} project={project} threadId={surface.threadId} />
      )}
      {!hq && !consoleUp && project && surface.kind === 'tasks' && (
        <ProjectTasksView project={project} taskId={surface.taskId} />
      )}
      {!hq && !consoleUp && project && surface.kind !== 'chat' && surface.kind !== 'tasks' && (
        <ComingPlaceholder project={project} kind={surface.kind} />
      )}
    </div>
  );
}
