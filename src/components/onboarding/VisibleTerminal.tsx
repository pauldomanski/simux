/* A real terminal inside the setup sheet, for anything only the person knows:
 * a server password, a sudo password, a code the CLI asks for (DESIGN.md
 * section 4, "Visible terminal").
 *
 * The app's own xterm, framed at 10 rows, with one sentence above it saying what
 * to type and that DMUX does not see or save it. DMUX draws the PTY and passes
 * keystrokes to it; it never reads the typed bytes for meaning and never stores
 * them. Shared by both tracks; Track 1 owns it.
 *
 * The PTY comes from `runtimePty` (client.ts). Until one is open, the frame
 * says so rather than drawing an empty box that looks ready.
 *
 * A screen that reads the PTY itself from its start (the sign in reads its
 * marker line) receives the output that arrived before anyone listened, because
 * `onPtyData` hands that to the first subscriber only. Such a screen passes
 * `replay`, and the terminal draws what the screen has read before it draws
 * live output, so a terminal opened late still shows the whole run.
 *
 * ONE TERMINAL FOR ONE PTY (onboarding T1.5b). The terminal lives exactly as
 * long as its `ptyId`. It used to follow `onExit` too. S7 hands it a new
 * onExit on every draw, and the machines tray's card hands it an arrow and is
 * drawn again by the tray's 30 s clock, so each draw closed the terminal and
 * opened a blank one: the output held for a first subscriber, the password
 * prompt, had gone to the one just closed. `onExit` is now read when the PTY
 * ends, from the latest draw.
 */

import { useEffect, useRef } from 'react';
import type { Terminal } from '@xterm/xterm';
import { isTauri, onPtyData, onPtyExit, writePty } from '../../lib/pty';
import css from './SetupSheet.module.css';

export const TERMINAL_ROWS = 10;

/* THE PRESS WALK'S READ (onboarding press P5, 2026-09-29). The press app's
 * window is parked at -32000,-32000, where WebKit holds the page hidden and
 * runs no animation frame, and xterm paints its rows only in one. So the walk
 * read ten empty rows 600 times at S7 while the PTY sat at its password
 * prompt. In a real walk only (`__DMUX_REAL_WALK__`, which the app sets for
 * DMUX_REAL_WALK=1, as TerminalPane's walk reads do), the terminal's frame
 * answers this event with the rows xterm holds in its viewport: the rows a
 * visible window paints. Outside a walk the event is ignored, and nothing
 * else reads them. */
export const WALK_READ_EVENT = 'dmux-real-walk-read';

export interface WalkRead {
  ptyId?: string;
  rows?: string[];
}

function realWalkEnabled(): boolean {
  return (window as Window & { __DMUX_REAL_WALK__?: boolean }).__DMUX_REAL_WALK__ === true;
}

function viewportRows(term: Terminal): string[] {
  const buffer = term.buffer.active;
  const rows: string[] = [];
  for (let y = buffer.viewportY; y < buffer.viewportY + term.rows; y += 1) {
    rows.push(buffer.getLine(y)?.translateToString(true) ?? '');
  }
  return rows;
}

export function VisibleTerminal({
  ptyId,
  sentence,
  onExit,
  label = 'Terminal',
  replay,
}: {
  /** The PTY to draw, or null while it is opening. */
  ptyId: string | null;
  /** What to type, and that DMUX does not see or save it. */
  sentence: string;
  onExit?: (code: number | null) => void;
  label?: string;
  /** What this PTY printed before the terminal subscribed, from the screen
   *  that was reading it. Asked once, in the same tick the terminal
   *  subscribes, and written before live output, so no byte is lost or drawn
   *  twice. Without it the terminal draws only what its own subscription
   *  receives, as it always has. */
  replay?: (ptyId: string) => string;
}): JSX.Element {
  const frame = useRef<HTMLDivElement>(null);
  const replayRef = useRef(replay);
  replayRef.current = replay;
  const exitRef = useRef(onExit);
  exitRef.current = onExit;

  useEffect(() => {
    if (!ptyId || !frame.current || !isTauri()) return undefined;
    let disposed = false;
    const stops: (() => void)[] = [];
    const host = frame.current;
    void (async () => {
      const [{ Terminal }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/xterm/css/xterm.css'),
      ]);
      if (disposed) return;
      const term = new Terminal({
        rows: TERMINAL_ROWS,
        cols: 80,
        fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace",
        fontSize: 12,
        cursorBlink: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        scrollback: 1000,
      });
      term.open(host);
      const walkRead = (event: Event): void => {
        const detail = (event as CustomEvent<WalkRead>).detail;
        if (!realWalkEnabled() || !detail) return;
        detail.ptyId = ptyId;
        detail.rows = viewportRows(term);
      };
      host.addEventListener(WALK_READ_EVENT, walkRead);
      stops.push(() => host.removeEventListener(WALK_READ_EVENT, walkRead));
      term.focus();
      const input = term.onData((data) => { void writePty(ptyId, data); });
      stops.push(() => input.dispose());
      const earlier = replayRef.current?.(ptyId) ?? '';
      if (earlier) term.write(earlier);
      stops.push(onPtyData(ptyId, (chunk) => term.write(chunk)));
      stops.push(onPtyExit(ptyId, (code) => exitRef.current?.(code)));
      stops.push(() => term.dispose());
    })();
    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, [ptyId]);

  return (
    <div className={css.terminal}>
      <p className={css.terminalSentence}>{sentence}</p>
      <div className={css.terminalFrame} ref={frame} role="group" aria-label={label} data-visible-terminal="">
        {!ptyId && <span className={css.terminalWaiting}>Opening the terminal</span>}
      </div>
    </div>
  );
}
