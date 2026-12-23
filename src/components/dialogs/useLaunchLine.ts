


import { useEffect, useRef, useState } from 'react';
import { resolveLane, type LaneResolution } from '../../lib/lanes';
import {
  decideTarget, launchReadout, readLaunchTarget, type LaunchTarget, type Settled,
} from '../../lib/launchTarget';
import { useStore } from '../../store/useStore';

/** How long after the last keystroke the host is asked. */
export const RESOLVE_DEBOUNCE_MS = 400;

export interface LaunchLine {
  /** What the line NAMES, before any host was asked. */
  target: LaunchTarget;
  /** What it means for this seat, given what the host said. */
  settled: Settled;
  /** A resolve is pending or in flight for exactly this line. */
  asking: boolean;
  /** The one sentence both dialogs draw. */
  readout: string;
  /** Ask now, without waiting out the debounce. Blur and submit both use it. */
  ask: () => void;
}

/**
 * Resolve this line on this host, and say what it settles to.
 *
 * `workspace` is the seat's CURRENT workspace where there is one, which is what
 * the free-text readout names; a create dialog has none and says so instead.
 * `exceptSeatId` is the seat being edited, so a seat re-saving its own line is
 * not told it clashes with itself.
 *
 * `runs` IS THE LINE THAT SEAT RUNS TODAY, and it is what keeps this readout the
 * same value as the act (round 5, 2026-08-17). A create is a WRITE that needs a
 * hand behind it (14.15.2), so `saveSeat` creates only on a line the operator
 * really changed; passing that line here is what lets `decideTarget` answer
 * `stays` and the panel say so, instead of drawing WILL CREATE over a save that
 * creates nothing. A create dialog has no such line and passes none, which is
 * why every missing lane there still reads WILL CREATE.
 */
export function useLaunchLine(o: {
  open: boolean;
  line: string;
  host: string;
  workspace?: string;
  exceptSeatId?: string;
  runs?: string;
}): LaunchLine {
  const projects = useStore((s) => s.projects);
  const target = readLaunchTarget(o.line);
  /* KEYED BY THE QUESTION, never by the keystroke. Two different lines can name
   * one target (`online ops` and `  online   ops  `), and a seat that reads
   * ASKING through a whitespace edit is a surface flickering about nothing. The
   * host is part of the key because the same alias means different things on two
   * machines, which is never-must 15. */
  const key = target.kind === 'online' ? `${o.host}\u0000${target.name}` : '';
  const [answer, setAnswer] = useState<{ key: string; resolution: LaneResolution } | null>(null);
  /** The line a hand asked about directly, so blur and submit skip the wait.
   *  Held as the KEY rather than as a flag, so a force on one line does not make
   *  every later keystroke ask at once. */
  const [forced, setForced] = useState('');
  const live = useRef(0);

  useEffect(() => {
    if (!o.open) {
      /* A RESOLUTION BELONGS TO ONE OPENING. The lane can change while the
       * dialog is closed, so cancel drops completed answers as well as replies
       * still in flight. Re-entry must ask the host again. */
      live.current += 1;
      setAnswer(null);
      setForced('');
      return undefined;
    }
    if (!key) return undefined;
    if (answer?.key === key) return undefined;
    const mine = live.current + 1;
    live.current = mine;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = () => {
      void resolveLane({ host: o.host, name: key.split('\u0000')[1] ?? '' })
        .catch((): LaneResolution => ({
          kind: 'refused',
          detail: 'the lane host could not be asked',
        }))
        /* A STALE ANSWER IS DROPPED RATHER THAN FILED. The operator kept typing
         * while an ssh was in the air, so this answer is about a line that is no
         * longer on screen, and drawing it would be a readout about a lane the
         * seat was never going to reach. */
        .then((resolution) => { if (live.current === mine) setAnswer({ key, resolution }); });
    };
    if (forced === key) {
      fire();
    } else {
      timer = setTimeout(fire, RESOLVE_DEBOUNCE_MS);
    }
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      if (live.current === mine) live.current = mine + 1;
    };
    // `answer` is read to avoid re-asking a question already answered, and is
    // deliberately not a dependency: adding it would re-run this effect with the
    // answer it just filed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.open, o.host, key, forced]);

  /* THE ANSWER ONLY COUNTS FOR THE LINE IT WAS ASKED ABOUT. A resolution filed
   * for `online ops` says nothing about `online sales`, and reading it as though
   * it did is exactly the readout-that-lies this whole round exists to remove. */
  const resolution = answer?.key === key ? answer.resolution : null;
  const asking = target.kind === 'online' && resolution === null;
  const settled = decideTarget(target, resolution, {
    projects,
    exceptSeatId: o.exceptSeatId,
    runs: o.runs,
  });
  return {
    target,
    settled,
    asking,
    readout: launchReadout(settled, {
      typed: target.kind === 'online' ? target.name : undefined,
      workspace: o.workspace,
      host: o.host,
      asking,
    }),
    ask: () => setForced(key),
  };
}
