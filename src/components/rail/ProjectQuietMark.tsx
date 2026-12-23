/* THE QUIET MARK OF A PROJECT (ask cea239, lib/projectQuiet): a small crescent moon after a quiet project's name, on its
 * head and on the one row a one lane project draws as, until 07:00 (SAST). Its own file so the head (ProjectModule) and
 * the row (AgentRow) share it without importing each other. */
import { useEffect, useState } from 'react';
import { useStore } from '../../store/useStore';
import { PROJECT_QUIET_WORDS, projectQuietUntil, quietEndWords } from '../../lib/projectQuiet';
import css from './ProjectQuietMark.module.css';

/** The longest wait a browser timer takes (about 24.8 days); a later end is reached in steps. */
const QUIET_TIMER_MAX = 2_147_000_000;

/** WHEN THIS PROJECT'S QUIET ENDS, or null while it is not quiet (lib/projectQuiet). Read against the real clock, and
 *  drawn again when the end comes, so the mark leaves by itself at 07:00 (SAST). */
export function useProjectQuietUntil(projectId: string | null): number | null {
  const entry = useStore((s) => (projectId === null ? undefined : s.projectsQuiet[projectId]));
  /* Moved only by the timer, never in the effect's own body, so a draw never asks for another draw. A far end is
   * reached in steps: each step that lands short arms the next. */
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (entry === undefined) return undefined;
    const wait = entry.until - Date.now();
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => { setTick((n) => n + 1); }, Math.min(QUIET_TIMER_MAX, wait + 50));
    return () => { clearTimeout(timer); };
  }, [entry, tick]);
  return entry === undefined || projectId === null ? null : projectQuietUntil({ [projectId]: entry }, projectId, Date.now());
}

/** THE QUIET MARK after a quiet project's name: a small crescent moon, drawn inline (never an emoji), with the end in
 *  his zone as its tip and spoken label. */
export function QuietMark({ until, tip }: { until: number; tip: (words: string) => string | undefined }): JSX.Element {
  const said = PROJECT_QUIET_WORDS.mark(quietEndWords(until));
  return (
    <span className={css.quietMark} data-project-quiet={until} role="img" aria-label={said} data-tip={tip(said)}>
      <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true" focusable="false">
        <path d="M7.6 1.4a4.8 4.8 0 1 0 3 6.9A3.9 3.9 0 0 1 7.6 1.4z" fill="currentColor" />
      </svg>
    </span>
  );
}
