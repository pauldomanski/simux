/* THE MACHINES DMUX CANNOT REACH, said once in the notice area.
 *
 * The rail's quiet dot says it per project, on hover. This says it once for the
 * whole estate, as one grouped line: "DMUX can't reach 2 of your machines right
 * now. It keeps trying." Each machine is a source under the line, so the
 * details name them, and the line resolves once when the last one answers.
 *
 * It waits the same few seconds the dot waits (lib/heldFor), per machine, so a
 * blip on the link says nothing at all.
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { CONNECTION_SETTLE_MS } from './heldFor';
import { estateWatchActive, subscribeEstateWatch } from './estateServerWatch';
import { raiseNotice, resolveNotice, withdrawNotice } from './notices';

export const HOST_REACH_KEY = 'host-unreached';

export function hostReachSentence(n: number): string {
  return n === 1
    ? "SIMUX can't reach one of your machines right now. It keeps trying."
    : `SIMUX can't reach ${n} of your machines right now. It keeps trying.`;
}

export const HOST_REACH_RESOLVED = 'Your machines are reachable again.';

export interface BlindHost {
  /** The presence key of the host. */
  host: string;
   
  label: string;
  /** The read's own reason, verbatim. */
  detail: string;
  /** Failed reads in a row, off the host's own record (presence `failures`). Absent reads as one. */
  failures?: number;
  /** Whether the host answered a read earlier in this run (presence `lastProven` is set). */
  answeredBefore?: boolean;
}

/** The app's own deadline, as the crate words it (dmux-pty `TIMED_OUT`): the read went out and no whole answer came
 *  back in time. A refused or unknown host says something else, and is said at once. */
const DEADLINE_WORDS = /^timed out after /;
/** tmux answering for itself: ssh reached the machine and only tmux had nothing to list (the estate watch's rule). */
const TMUX_WORDS = /no server running|error connecting to \/tmp\/tmux/i;
/** The core's wire gate answering (fix 606): the server answered and refused a session ("server busy", also inside a
 *  cut's words), or a call waited out its place on the held connection ("never started"). Both mean the machine is up. */
const UP_BUT_BUSY_WORDS = /^never started: |^server busy: |\(server busy: /;



export function saysUnreachable(b: BlindHost): boolean {
  if (TMUX_WORDS.test(b.detail)) return false;
  if (UP_BUT_BUSY_WORDS.test(b.detail)) return false;
  const slowOnce = b.answeredBefore === true && (b.failures ?? 1) < 2 && DEADLINE_WORDS.test(b.detail);
  return !slowOnce;
}

/** Keep the grouped line in step with the hosts whose read has failed. */
export function useHostReachNotice(allBlind: readonly BlindHost[]): void {
  /* ONE FACT, ONE LINE: while the workspace server watch is mounted it alone tells the estate host's reach (a blank host),
   * so this line never raises, resolves or withdraws for it, whatever presence reads. */
  const watched = useSyncExternalStore(subscribeEstateWatch, estateWatchActive);
  const blind = (watched ? allBlind.filter((b) => b.host !== '') : allBlind).filter(saysUnreachable);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const raised = useRef(new Set<string>());
  const latest = useRef(new Map<string, BlindHost>());
  const signature = blind.map((b) => `${b.host}\u0000${b.label}\u0000${b.detail}`).join('\u0001');

  useEffect(() => {
    const now = new Map(blind.map((b) => [b.host, b]));
    latest.current = now;
    for (const [host, t] of timers.current) {
      if (!now.has(host)) {
        clearTimeout(t);
        timers.current.delete(host);
      }
    }
    for (const host of [...raised.current]) {
      if (!now.has(host)) {
        raised.current.delete(host);
        /* The estate host left only because the watch took it over: that is not "reachable again", so withdraw. */
        if (host === '' && watched) withdrawNotice(HOST_REACH_KEY, host);
        else resolveNotice(HOST_REACH_KEY, host, HOST_REACH_RESOLVED);
      }
    }
    const raise = (b: BlindHost): void => {
      raiseNotice({
        key: HOST_REACH_KEY,
        tone: 'problem',
        persistent: true,
        source: b.host,
        label: b.label,
        detail: b.detail,
        text: hostReachSentence,
        resolvedText: HOST_REACH_RESOLVED,
      });
    };
    for (const b of now.values()) {
      if (raised.current.has(b.host)) {
        raise(b);
        continue;
      }
      if (timers.current.has(b.host)) continue;
      timers.current.set(b.host, setTimeout(() => {
        timers.current.delete(b.host);
        const current = latest.current.get(b.host);
        if (!current) return;
        raised.current.add(b.host);
        raise(current);
      }, CONNECTION_SETTLE_MS));
    }
    // `signature` is `blind` in a form that compares by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  /* LEAVING IS NOT RESOLVING. A rail that unmounts has not seen any machine
   * come back, so its lines are withdrawn without a "reachable again". */
  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    timers.current.clear();
    raised.current.forEach((host) => withdrawNotice(HOST_REACH_KEY, host));
    raised.current.clear();
  }, []);
}
