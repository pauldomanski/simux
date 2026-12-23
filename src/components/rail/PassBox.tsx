/**
 * THE BOX UNDER A LANE'S ROW, AND THE ONE MESSAGE IT SENDS (pass build, 21 Oct 2026; lib/notePass holds the facts).
 *
 * A note dropped on a lane's row opens this box under the row. He writes one line:
 *   - ENTER SENDS. The lane receives one message, his line then the note's headline and its path
 *     (lib/notePass `passNoteText`), through composer/typedSend, the road every line he types in a lane's box takes.
 *   - ESCAPE CANCELS, and the key is eaten, as the rename field eats it, so the rail's search behind it keeps its words.
 *   - BLUR CANCELS and sends nothing: a slip of the pointer is not somebody saying "send this".
 * A lane that cannot take a message now keeps the box open with his line in it and says why in one sentence.
 *
 * THE NOTE IS NOT TOUCHED. Nothing here reads it as answered, files it, ticks it or moves it: it stays in his inbox as
 * it was. The message is his own, never a reply to the note.
 *
 * The box holds the store's `renaming` flag while it is open, as the rename field does, so a slow delivery into a pane
 * behind the rail cannot take the keyboard out of a half typed line.
 */

import { useEffect, useLayoutEffect, useRef, useState, type JSX, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store/useStore';
import { projectHost } from '../../lib/lanes';
import { laneNamer } from '../../lib/laneNames';
import { PRESS_COPY_NOT_SENT, pressCopyClosed } from '../../lib/pressCopy';
import { AGY_PAUSED_WORDS, agyPausedNow } from '../../lib/agyBridge';
import { paneScan } from '../../lib/veil';
import { passNoteText, setPassBox, usePassDrag, type PassNote } from '../../lib/notePass';
import { sendTyped } from '../composer/typedSend';
import { terminalExit } from '../terminal/TerminalPane';
import { paneHasComposer, type Pane, type Session } from '../../types/estate';
import css from './PassBox.module.css';

/** The words the box and its refusals say. Google style: plain sentences, no codes. */
export const PASS_WORDS = {
  /* Short enough to stand whole in the rail's narrowest box: a placeholder cut mid word reads as a wrong sentence. */
  placeholder: 'Add a line, then press Enter to send',
  label: (lane: string) => `Pass this note on to ${lane}. Enter sends, Escape cancels.`,
  noLane: 'That lane is no longer on the rail, so nothing was sent.',
  /* The press copy's own sentence, the one its message box says (lib/pressCopy). */
  pressCopy: PRESS_COPY_NOT_SENT,
  notAttached: (lane: string) => `${lane} is not connected yet, so nothing was sent. Try again in a moment.`,
  stopped: (lane: string) => `${lane} has stopped, so nothing was sent.`,
} as const;

/**
 * THE LANE'S OWN PANE, never the pane he last looked at. The message box types into the pane in front of him, which may
 * be a terminal on this Mac; a pass goes to the lane itself, so it takes the session's MAIN lane pane, else its first
 * lane pane with a message box (types/estate `paneHasComposer`: a terminal on the lane), and none when it has no such pane.
 */
export function passPane(sessions: Readonly<Record<string, Session>>, seat: string): Pane | null {
  const panes = (sessions[seat]?.tabs ?? []).flatMap((tab) => tab.panes)
    .filter((pane) => paneHasComposer(pane));
  return panes.find((pane) => pane.label === 'MAIN') ?? panes[0] ?? null;
}

/** What a pass came to: the queued id of the one message, or the sentence that says why nothing went. */
export type PassOutcome = { sent: string } | { refused: string };

/**
 * SEND THE ONE MESSAGE to the lane whose row the note was dropped on. It refuses where his typing refuses (a press
 * copy's real lane, a lane with no attach, a lane whose terminal stopped) and otherwise hands the message to
 * {@link sendTyped}, exactly as the lane's own box would.
 */
export function passSend(seat: string, note: PassNote, line: string): PassOutcome {
  const s = useStore.getState();
  let found: { host: string; lane: string; name: string; claude: boolean; agyPaused: boolean } | null = null;
  for (const project of s.projects) {
    const agent = project.agents.find((a) => a.id === seat);
    if (agent) {
      const host = projectHost(project);
      found = {
        host, lane: agent.workspace, claude: agent.runtime === 'Claude Code', agyPaused: agyPausedNow(agent.id, agent.runtime),
        name: laneNamer().name(agent.workspace, agent.name, host),
      };
      break;
    }
  }
  if (found === null || found.lane === '') return { refused: PASS_WORDS.noLane };
  if (pressCopyClosed(found.lane)) return { refused: PASS_WORDS.pressCopy };
  /* An Antigravity lane whose bridge is not answering takes nothing passed to it either (lib/agyBridge). */
  if (found.agyPaused) return { refused: AGY_PAUSED_WORDS };
  const pane = passPane(s.sessions, seat);
  if (pane === null || !pane.ptyId) return { refused: PASS_WORDS.notAttached(found.name) };
  if (terminalExit(pane.ptyId) !== null) return { refused: PASS_WORDS.stopped(found.name) };
  const message = passNoteText(line, note);
  /* The message box of the pane the message went to, which is where a message he takes back is put. */
  const box = pane.id;
  const id = sendTyped({
    ptyId: pane.ptyId,
    pane,
    lane: found.lane,
    host: found.host,
    claudeLane: found.claude,
    message,
    /* THE CHAT SHOWS WHAT THE LANE GOT: the whole message, his line and the note under it. */
    words: message,
    boxWasEmpty: paneScan(pane.ptyId)?.composer === 'empty',
    /* A message he takes back before it went lands in that lane's own box, above anything already there. */
    restore: (words) => useStore.getState().setComposerDraft(box, (cur) => (cur ? `${words}\n\n${cur}` : words)),
  });
  return { sent: id };
}

interface Props {
  /** The seat id of the row the note was dropped on. */
  seat: string;
  /** The lane's name as the rail shows it, for the field's label. */
  laneName: string;
  note: PassNote;
}

/** The one line box under a lane's row. */
export default function PassBox({ seat, laneName, note }: Props): JSX.Element {
  const [line, setLine] = useState('');
  const [why, setWhy] = useState<string | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const flag = `pass:${seat}`;

  useEffect(() => {
    useStore.getState().setRenaming(flag);
    return () => {
      if (useStore.getState().renaming === flag) useStore.getState().setRenaming(null);
    };
  }, [flag]);

  useLayoutEffect(() => {
    field.current?.focus();
  }, []);

  const close = (): void => setPassBox(null);

  const send = (): void => {
    const out = passSend(seat, note, line);
    if ('refused' in out) {
      setWhy(out.refused);
      return;
    }
    close();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    /* EVERY key stops here: the row above is a button with its own Enter and Space, and the rail's search takes Escape. */
    e.stopPropagation();
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  return (
    <div className={css.box} data-pass-box={seat}>
      <input
        ref={field}
        className={css.field}
        data-pass-field={seat}
        type="text"
        aria-label={PASS_WORDS.label(laneName)}
        placeholder={PASS_WORDS.placeholder}
        value={line}
        spellCheck
        onChange={(e) => { setLine(e.target.value); if (why !== null) setWhy(null); }}
        onKeyDown={onKeyDown}
        onBlur={close}
        onPointerDown={(e: PointerEvent<HTMLInputElement>) => e.stopPropagation()}
        onMouseDown={(e: MouseEvent<HTMLInputElement>) => e.stopPropagation()}
        onClick={(e: MouseEvent<HTMLInputElement>) => e.stopPropagation()}
        onContextMenu={(e: MouseEvent<HTMLInputElement>) => e.stopPropagation()}
      />
      {why !== null && <p className={css.why} role="alert" data-pass-why="">{why}</p>}
    </div>
  );
}

/** THE NOTE IN THE AIR, drawn beside the pointer while it is dragged. It takes no pointer, so the row under it is what
 *  the pointer finds. */
export function PassGhost(): JSX.Element | null {
  const drag = usePassDrag();
  if (drag === null || typeof document === 'undefined') return null;
  return createPortal(
    <div
      className={css.ghost}
      data-pass-ghost=""
      aria-hidden="true"
      style={{ left: drag.x + 14, top: drag.y + 10 }}
    >
      {drag.note.headline}
    </div>,
    document.body,
  );
}
