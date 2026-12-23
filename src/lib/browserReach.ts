


/** How long a page may take to commit before the probe is asked why, in milliseconds. */
export const REACH_WAIT_MS = 10000;
/** How often a pending pane's state is read, in milliseconds. */
export const REACH_POLL_MS = 1000;
/** After a read says WebKit gave up, how long the commit event is given to arrive before the probe is asked: the event
 *  crosses from the native half to this page, so a very fast page can finish before its Started is heard. */
export const REACH_GRACE_MS = 400;
/** The probe is bounded at 8 s in the native half; this half also stops waiting, in case that half never answers. */
export const REACH_PROBE_MS = 9000;

/** What the native probe answers (src-tauri/src/webtab.rs `webtab_reach`). */
export type ReachKind = 'name' | 'slow' | 'refused' | 'unreachable' | 'timeout' | 'connected' | 'bad';
export interface ReachAnswer { kind: ReachKind; host: string; port: number }

/** Why the probe was asked: WebKit stopped loading with no commit, or the wait ran out with the page still loading. */
export type ReachWhy = 'gaveUp' | 'stall';

/**
 * THE SHORT HOST: remove the private network suffix, keeping the machine name.
 * An ordinary hostname such as example.com stays whole.
 */
export function shortHost(host: string): string {
  const m = /^(.+)\.[^.]+\.ts\.net$/i.exec(host.trim());
  return m ? m[1] : host.trim();
}

/** Whether `url` is a secure (https) address. */
function isSecure(url: string): boolean {
  return /^https:/i.test(url.trim());
}

/**
 * THE SENTENCE, one function for every kind. Plain words, no code words, no dash.
 *   refused:     Nothing is answering at {host} port {port} yet.
 *   name:        No address called {host} could be found.
 *   slow:        Looking up {host} is taking longer than 3 seconds, so the network on this Mac is slow right now.
 *   unreachable: There is no way through to {host} from this Mac.
 *   timeout:     {host} port {port} did not answer.
 *   connected:   https and WebKit gave up: The secure connection to {host} did not work.
 *                the wait ran out:         {host} took too long to send the page.
 *                http and WebKit gave up:  {host} closed the connection before it sent a page.
 *   bad:         That address has no host in it.
 */
export function reachLine(answer: ReachAnswer, why: ReachWhy, secure: boolean): string {
  const host = shortHost(answer.host);
  switch (answer.kind) {
    case 'refused': return `Nothing is answering at ${host} port ${answer.port} yet.`;
    case 'name': return `No address called ${host} could be found.`;
    case 'slow': return `Looking up ${host} is taking longer than 3 seconds, so the network on this Mac is slow right now.`;
    case 'unreachable': return `There is no way through to ${host} from this Mac.`;
    case 'timeout': return `${host} port ${answer.port} did not answer.`;
    case 'bad': return 'That address has no host in it.';
    case 'connected':
    default:
      if (why === 'stall') return `${host} took too long to send the page.`;
      return secure ? `The secure connection to ${host} did not work.` : `${host} closed the connection before it sent a page.`;
  }
}

/** The host and port an address names, for the sentence when the native probe cannot be reached. */
function hostOf(url: string): ReachAnswer {
  try {
    const u = new URL(url);
    const port = u.port !== '' ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80);
    return { kind: 'connected', host: u.hostname, port };
  } catch {
    return { kind: 'bad', host: '', port: 0 };
  }
}

export interface ReachTimers {
  setTimeout: (cb: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  setInterval: (cb: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
}

export interface ReachDeps {
  /** Ask the native half what the view is doing; `loading` is whether WebKit is still loading. */
  readState: (pane: string) => Promise<{ loading: boolean }>;
  /** Ask the native probe why an address does not answer. */
  probe: (url: string) => Promise<ReachAnswer>;
  /** Write the verdict (a sentence) onto the pane's state, or clear it with null. Called with null on every new
   *  navigation and every commit, so the writer ignores a clear when nothing stands. */
  verdict: (pane: string, line: string | null) => void;
  /** The clock; absent: the page's own timers. */
  timers?: ReachTimers;
}

export interface ReachWatch {
  /** A navigation was asked of `pane` for `url`. `asked` settles when the act has reached the native half; the clock
   *  starts then, and a rejection ends the watch with no line (the act's own failure is reported by its caller). */
  begin: (pane: string, url: string, asked: Promise<unknown>) => void;
  /** The page committed: end the watch and clear the line. */
  commit: (pane: string) => void;
  /** End the watch with no verdict (a download, a refusal, a closed tab). The line, if one stands, stays. */
  end: (pane: string) => void;
  /** Whether `pane` is being watched now. */
  pending: (pane: string) => boolean;
}

interface Entry {
  url: string;
  armed: boolean;
  poll: unknown;
  deadline: unknown;
  grace: unknown;
  reading: boolean;
  concluding: boolean;
}

const pageTimers = (): ReachTimers => ({
  setTimeout: (cb, ms) => globalThis.setTimeout(cb, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  setInterval: (cb, ms) => globalThis.setInterval(cb, ms),
  clearInterval: (id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>),
});

export function createReachWatch(deps: ReachDeps): ReachWatch {
  const timers = deps.timers ?? pageTimers();
  const entries = new Map<string, Entry>();

  const stop = (e: Entry): void => {
    if (e.poll !== undefined) timers.clearInterval(e.poll);
    if (e.deadline !== undefined) timers.clearTimeout(e.deadline);
    if (e.grace !== undefined) timers.clearTimeout(e.grace);
    e.poll = undefined; e.deadline = undefined; e.grace = undefined;
  };

  const drop = (pane: string): void => {
    const e = entries.get(pane);
    if (!e) return;
    stop(e);
    entries.delete(pane);
  };

  /** Ask the probe and write the sentence, if this watch is still the pane's current one when it answers. */
  const conclude = (pane: string, e: Entry, why: ReachWhy): void => {
    if (entries.get(pane) !== e || e.concluding) return;
    e.concluding = true;
    stop(e);
    const secure = isSecure(e.url);
    let done = false;
    const finish = (answer: ReachAnswer): void => {
      if (done) return;
      done = true;
      if (entries.get(pane) !== e) return; // a commit, a new navigation or a close got there first
      entries.delete(pane);
      deps.verdict(pane, reachLine(answer, why, secure));
    };
    const cap = timers.setTimeout(() => finish(hostOf(e.url)), REACH_PROBE_MS);
    deps.probe(e.url).then(
      (answer) => { timers.clearTimeout(cap); finish(answer && typeof answer.kind === 'string' ? answer : hostOf(e.url)); },
      () => { timers.clearTimeout(cap); finish(hostOf(e.url)); },
    );
  };

  /** One read of the view's state: if WebKit has stopped loading with no commit, the probe is asked after a short grace. */
  const check = (pane: string, e: Entry): void => {
    if (entries.get(pane) !== e || e.reading || e.grace !== undefined || e.concluding) return;
    e.reading = true;
    deps.readState(pane).then(
      (got) => {
        e.reading = false;
        if (entries.get(pane) !== e || got.loading !== false || e.grace !== undefined) return;
        e.grace = timers.setTimeout(() => {
          e.grace = undefined;
          conclude(pane, e, 'gaveUp');
        }, REACH_GRACE_MS);
      },
      () => { e.reading = false; },
    );
  };

  const arm = (pane: string, e: Entry): void => {
    if (entries.get(pane) !== e || e.armed) return;
    e.armed = true;
    e.deadline = timers.setTimeout(() => { e.deadline = undefined; conclude(pane, e, 'stall'); }, REACH_WAIT_MS);
    e.poll = timers.setInterval(() => check(pane, e), REACH_POLL_MS);
  };

  return {
    begin(pane, url, asked) {
      drop(pane);
      deps.verdict(pane, null);
      const e: Entry = { url, armed: false, poll: undefined, deadline: undefined, grace: undefined, reading: false, concluding: false };
      entries.set(pane, e);
      asked.then(() => arm(pane, e), () => { if (entries.get(pane) === e) drop(pane); });
    },
    commit(pane) {
      drop(pane);
      deps.verdict(pane, null);
    },
    end(pane) {
      drop(pane);
    },
    pending(pane) {
      return entries.has(pane);
    },
  };
}
