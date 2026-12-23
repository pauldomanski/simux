


import { noteBoot } from './bootJournal';
import { paneKind, type Session } from '../types/estate';

/** How many frames of each stack a journal line carries. */
export const JOURNAL_FRAMES = 12;

/** How many frames of each stack a JS error line carries: the top of the stack
 *  names the throwing line, and the rest is React's own machinery. */
export const JOURNAL_JS_FRAMES = 4;

/** Whitespace, newlines included, collapsed to single spaces. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The frames of a stack, one per entry, trimmed, with a leading `at ` dropped.
 *  Takes React's component stack and a JS `Error.stack` alike. */
export function stackFrames(stack: string | null | undefined): string[] {
  if (typeof stack !== 'string' || stack === '') return [];
  return stack
    .split('\n')
    .map((line) => line.trim().replace(/^at\s+/, ''))
    .filter((line) => line !== '');
}

/** A thrown value as one readable sentence, `TypeError: x is undefined` for an
 *  Error, the value itself otherwise. */
export function errorMessage(error: unknown): string {
  try {
    if (error instanceof Error) {
      const name = error.name || 'Error';
      return oneLine(error.message ? `${name}: ${error.message}` : name);
    }
    if (typeof error === 'string') return oneLine(error);
    return oneLine(String(error));
  } catch {
    return 'an error that could not be read';
  }
}

/** The JS stack of a thrown value, minus the message line V8 puts first. */
function jsFrames(error: unknown): string[] {
  try {
    if (!(error instanceof Error) || typeof error.stack !== 'string') return [];
    const frames = stackFrames(error.stack);
    /* V8 opens the stack with `Name: message`; WebKit does not. Drop a first
     * line that is the message, so the frames are frames on both engines. */
    const head = frames[0] ?? '';
    const message = errorMessage(error);
    if (head !== '' && oneLine(head) === message) frames.shift();
    return frames.slice(0, JOURNAL_JS_FRAMES);
  } catch {
    return [];
  }
}

/** The render-error journal word: region, message, component stack, JS stack. */
export function renderErrorWord(region: string, error: unknown, componentStack: string | null | undefined): string {
  const component = stackFrames(componentStack).slice(0, JOURNAL_FRAMES).map(oneLine).join(' < ');
  const js = jsFrames(error).map(oneLine).join(' < ');
  return `${region} | ${errorMessage(error)} | component: ${component || 'none'} | js: ${js || 'none'}`;
}

/** Journals one caught render error. Never throws. */
export function noteRenderError(region: string, error: unknown, componentStack: string | null | undefined): void {
  try {
    noteBoot('render-error', renderErrorWord(region, error, componentStack));
  } catch {
    // The journal is best effort; the fallback still draws.
  }
}

/* ------------------------------------------------------------ page errors */

/** The page-error word for a window "error" event. */
export function pageErrorWord(event: ErrorEvent): string {
  const error: unknown = event.error;
  const message = error !== undefined && error !== null
    ? errorMessage(error)
    : oneLine(event.message || 'an error with no message');
  const where = event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : 'unknown';
  const js = jsFrames(error).map(oneLine).join(' < ');
  return `error | ${message} | at: ${where} | js: ${js || 'none'}`;
}

/** The page-error word for a window "unhandledrejection" event. */
export function rejectionWord(reason: unknown): string {
  const js = jsFrames(reason).map(oneLine).join(' < ');
  return `unhandledrejection | ${errorMessage(reason)} | js: ${js || 'none'}`;
}

/**
 * Journals every window "error" and "unhandledrejection" event as a page-error
 * line. Returns the disarm. Listens only: it never prevents the default, so the
 * console and every other listener hear exactly what they heard before.
 */
export function startPageErrorJournal(target: Window = window): () => void {
  const onError = (event: Event): void => {
    try {
      noteBoot('page-error', pageErrorWord(event as ErrorEvent));
    } catch {
      // Best effort.
    }
  };
  const onRejection = (event: Event): void => {
    try {
      noteBoot('page-error', rejectionWord((event as PromiseRejectionEvent).reason));
    } catch {
      // Best effort.
    }
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}

/* ------------------------------------------------------------- boot state */

/** What the launch restored: the selected lane and where its inbox pane is. */
export interface BootStateInput {
  proj: string;
  agent: string;
  sessions: Record<string, Session>;
}

/**
 * The boot-state journal word. `inbox` is `open` when the active tab holds the
 * lane's inbox pane, `other-tab` when only another tab does, and `closed` when
 * no tab does. `focus` is the kind of the active tab's focused pane.
 */
export function bootStateWord(state: BootStateInput): string {
  try {
    const session = state.sessions[state.agent];
    const tabs = session?.tabs ?? [];
    const active = session ? tabs[session.active] : undefined;
    const holdsInbox = (tab: Session['tabs'][number] | undefined): boolean =>
      !!tab && tab.panes.some((pane) => paneKind(pane) === 'answers');
    const inbox = holdsInbox(active) ? 'open' : tabs.some(holdsInbox) ? 'other-tab' : 'closed';
    const focusPane = active ? active.panes[active.focus] : undefined;
    const focus = focusPane ? paneKind(focusPane) : 'none';
    const tab = session && active ? `${session.active + 1}/${tabs.length}` : 'none';
    return `lane=${state.agent || 'none'} project=${state.proj || 'none'} inbox=${inbox} tab=${tab} focus=${focus}`;
  } catch {
    return `lane=${state.agent || 'none'} project=${state.proj || 'none'} inbox=unknown`;
  }
}

/** Journals the one boot-state line. Never throws. */
export function noteBootState(state: BootStateInput): void {
  try {
    noteBoot('boot-state', bootStateWord(state));
  } catch {
    // Best effort.
  }
}
