/* S15. The agent starts: the new agent coming up, told honestly (DESIGN.md S15).
 *
 * The setup sheet has closed and the app shows the agent's terminal. From here
 * the agent's state is a MEASUREMENT of that terminal, read by the app's own
 * pane readers and nothing else:
 *
 *   Ready        the pane reader (lib/veil `paneScan`, published by the
 *                terminal's own scan of its rendered grid through
 *                lib/chrome's scanner for the runtime) proves the CLI's
 *                prompt box on screen. Never a timer: this file arms none.
 *   asking       the same scan proves a dialog on screen (`actionable`).
 *                DMUX never answers an unknown question for the person.
 *   sign in      the pane's sign in reader (lib/loginLink `loginScreenOn`)
 *                sees the CLI's own sign in screen.
 *   didn't start the pane's runtime reader (lib/runtimeExit) read the pane's
 *                processes with the tool not among them, and the screen it read
 *                carries dmux-agent-boot's own last line, DMUX-AGENT-EXITED.
 *   Starting     anything else.
 *
 * The coach card above the dock says the state in the design's words, and the
 * agent's row and the dock read the same word from `useAgentStartWord`. Once
 * the prompt is on screen the card goes, setup moves to Say hello, and the
 * watch ends.
 */

import type { ChromeScan } from '../../../lib/chrome';
import { loginScreenOn, type LoginScreen } from '../../../lib/loginLink';
import { writePty } from '../../../lib/pty';
import { onRuntimeExitChange, paneRuntimeExit, type RuntimeExit } from '../../../lib/runtimeExit';
import { onPaneScanChange, paneScan } from '../../../lib/veil';
import { agentBootVerb, TOOL_NAME, type RuntimeId } from '../../../lib/agentCreate';
import { useOnboardingStore, type CoachState } from '../../../store/onboardingStore';
import { useStore } from '../../../store/useStore';
import { paneHasComposer } from '../../../types/estate';
import { onCoachAction } from '../CoachCard';
import * as copy from './copy';
import { useAgentStart } from './startWord';

export type StartState = 'starting' | 'ready' | 'asking' | 'signin' | 'failed';

/** The `data-coach-anchor` the card sits above: the composer dock. */
export const DOCK_ANCHOR = 'dock';

/** The line dmux-agent-boot always ends with when the tool stops or never
 *  starts (host-runtime/agents/dmux-agent-boot, `hold`). */
export const EXIT_MARKER = 'DMUX-AGENT-EXITED';

/** How many of the terminal's last lines the "didn't start" card carries. */
export const LAST_LINES = 6;

/** Is the CLI's prompt box on screen, by the pane reader's own proof? A scan
 *  that proved nothing about the box (`unknown`) or shows a dialog is not a
 *  prompt. */
export function promptOnScreen(scan: ChromeScan | null): boolean {
  return !!scan && scan.actionable !== true && scan.composer !== 'unknown';
}

/** Did the agent's tool stop, by the runtime reader's receipt? */
export function bootExited(exit: RuntimeExit): boolean {
  return exit.kind === 'ended' && (exit.receipt.screen ?? []).some((line) => line.includes(EXIT_MARKER));
}

export function startState(o: { scan: ChromeScan | null; login: LoginScreen; exit: RuntimeExit }): StartState {
  if (bootExited(o.exit)) return 'failed';
  if (o.login !== 'none') return 'signin';
  if (o.scan?.actionable === true) return 'asking';
  if (promptOnScreen(o.scan)) return 'ready';
  return 'starting';
}

/** The terminal's last lines, as the runtime reader read them. */
export function lastLines(exit: RuntimeExit): string[] {
  if (exit.kind !== 'ended') return [];
  const lines = (exit.receipt.screen ?? []).map((l) => l.trimEnd()).filter((l) => l.trim());
  return lines.slice(-LAST_LINES);
}

export interface CardAction {
  label: string;
  id: string;
}

/** Everything S15's card says for a state: the sentence, the terminal's last
 *  lines when it didn't start, and its actions in order. Null once Ready. */
export interface StartCard {
  sentence: string;
  lines: string[];
  actions: CardAction[];
}

export const ACTION = {
  showMe: 'agent-start:show-me',
  showTerminal: 'agent-start:show-terminal',
  tryAgain: 'agent-start:try-again',
  signIn: 'agent-start:sign-in',
} as const;

export function startCard(state: StartState, runtime: RuntimeId, lines: string[] = []): StartCard | null {
  const tool = TOOL_NAME[runtime];
  switch (state) {
    case 'ready':
      return null;
    case 'asking':
      return { sentence: copy.ASKING, lines: [], actions: [{ label: copy.SHOW_ME, id: ACTION.showMe }] };
    case 'signin':
      return { sentence: copy.needsSignIn(tool), lines: [], actions: [{ label: copy.SIGN_IN, id: ACTION.signIn }] };
    case 'failed':
      return {
        sentence: copy.didNotStart(tool),
        lines,
        actions: [{ label: copy.TRY_AGAIN, id: ACTION.tryAgain }, { label: copy.SHOW_TERMINAL, id: ACTION.showTerminal }],
      };
    default:
      return { sentence: copy.COACH_STARTING, lines: [], actions: [] };
  }
}

/**
 * The card as the coach card draws it (components/onboarding/CoachCard): the
 * sentence, the first action, and for "didn't start" the second action (SHOW
 * TERMINAL) and the terminal's last lines.
 *
 * ITS STEP IS `say-hello`, not `agent-starting`, because the card draws its
 * eyebrow from its step and S15's card reads `// STEP 5 OF 5 · SAY HELLO`
 * (DESIGN.md S15): the card already points at the step that comes next. The
 * setup record's own step stays `agent-starting` until the prompt is on
 * screen, which is what a relaunch resumes from.
 */
export const START_COACH_STEP = 'say-hello';

export function coachFor(card: StartCard): CoachState {
  const [first, second] = card.actions;
  return {
    step: START_COACH_STEP,
    anchor: DOCK_ANCHOR,
    text: card.sentence,
    ...(first ? { action: { label: first.label, id: first.id } } : {}),
    ...(second ? { secondary: { label: second.label, id: second.id } } : {}),
    ...(card.lines.length ? { lines: [...card.lines] } : {}),
  };
}

function sameCoach(a: CoachState, b: CoachState): boolean {
  return a.step === b.step && a.anchor === b.anchor && a.text === b.text
    && a.action?.id === b.action?.id && a.action?.label === b.action?.label
    && a.secondary?.id === b.secondary?.id && a.secondary?.label === b.secondary?.label
    && (a.lines ?? []).join('\n') === (b.lines ?? []).join('\n');
}

/* ---------- the word the row and the dock say ---------- */

export { agentStartWord, useAgentStart, useAgentStartWord } from './startWord';

/* ---------- the watch ---------- */

export interface StartWatch {
  agentId: string;
  lane: string;
  host: string;
  /** The seat folder's name, for SIGN IN. */
  seat: string;
  runtime: RuntimeId;
}

/** The agent's own terminal: the first lane terminal in its session. */
export function agentPty(agentId: string): string {
  const session = useStore.getState().sessions[agentId];
  if (!session) return '';
  const tabs = [session.tabs[session.active], ...session.tabs].filter(Boolean);
  for (const tab of tabs) {
    const pane = tab!.panes.find((p) => paneHasComposer(p) && !!p.ptyId);
    if (pane) return pane.ptyId;
  }
  return '';
}

/** Put the agent on screen and its terminal's keyboard in front, as the app's
 *  own focusTerminal does (App.tsx): the xterm in the middle band. */
function showTerminal(agentId: string): void {
  const store = useStore.getState();
  if (store.agent !== agentId) store.selectAgent(agentId);
  requestAnimationFrame(() => {
    const band = document.getElementById('dmux-middle');
    const s = useStore.getState();
    const session = s.sessions[s.agent];
    const index = session ? session.tabs[session.active]?.focus ?? 0 : 0;
    const areas = band?.querySelectorAll<HTMLTextAreaElement>('.xterm-helper-textarea');
    (areas?.[index] ?? areas?.[0])?.focus();
  });
}

let active: (() => void) | null = null;

/** Stop the watch that is running, if any. */
export function stopAgentStart(): void {
  active?.();
}

/** Whether a watch is running, so a resume does not start a second one. */
export function agentStartWatching(): boolean {
  return active !== null;
}

/**
 * Watch one new agent until its prompt is on screen. Re-reads on every pane
 * scan, runtime read and store change, and never on a clock. Returns the stop.
 */
export function watchAgentStart(watch: StartWatch): () => void {
  stopAgentStart();
  let done = false;
  /** A TRY AGAIN makes every earlier runtime receipt old news. */
  let retriedAt = 0;

  const setWord = (word: string): void => {
    useAgentStart.setState((s) => ({ words: { ...s.words, [watch.agentId]: word } }));
  };

  const exitNow = (pty: string): RuntimeExit => {
    const exit = pty ? paneRuntimeExit(pty) : { kind: 'unread' } as RuntimeExit;
    return exit.kind === 'ended' && exit.receipt.at <= retriedAt ? { kind: 'unread' } : exit;
  };

  /** The card this watch put up, so finishing takes down its own card and
   *  never Say hello's. */
  let mine: CoachState | null = null;

  const evaluate = (): void => {
    if (done) return;
    const pty = agentPty(watch.agentId);
    const exit = exitNow(pty);
    const state = startState({
      scan: pty ? paneScan(pty) : null,
      login: pty ? loginScreenOn(pty) : 'none',
      exit,
    });
    if (state === 'ready') {
      finish();
      return;
    }
    const card = startCard(state, watch.runtime, lastLines(exit));
    if (!card) return;
    const next = coachFor(card);
    const shown = useOnboardingStore.getState().coach;
    if (shown && mine && shown === mine && sameCoach(shown, next)) return;
    mine = next;
    useOnboardingStore.getState().setCoach(next);
  };

  const offs: Array<() => void> = [];
  const stop = (): void => {
    done = true;
    offs.splice(0).forEach((off) => off());
    if (active === stop) active = null;
  };

  const finish = (): void => {
    setWord(copy.READY);
    const onboarding = useOnboardingStore.getState();
    if (mine && onboarding.coach === mine) onboarding.setCoach(null);
    if (onboarding.record?.step === 'agent-starting') onboarding.goTo('say-hello');
    stop();
  };

  const tryAgain = (): void => {
    const pty = agentPty(watch.agentId);
    if (!pty) return;
    retriedAt = Date.now();
    void writePty(pty, `${agentBootVerb(watch.lane)}\r`).catch(() => undefined);
    evaluate();
  };

  const signIn = (): void => {
    useOnboardingStore.getState().openAddSeat(true, { host: watch.host, seat: watch.seat });
  };

  setWord(copy.STARTING);
  active = stop;
  offs.push(
    onPaneScanChange(evaluate),
    onRuntimeExitChange(evaluate),
    useStore.subscribe(evaluate),
    onCoachAction(ACTION.showMe, () => showTerminal(watch.agentId)),
    onCoachAction(ACTION.showTerminal, () => showTerminal(watch.agentId)),
    onCoachAction(ACTION.tryAgain, tryAgain),
    onCoachAction(ACTION.signIn, signIn),
  );
  evaluate();
  return stop;
}
