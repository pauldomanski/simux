/* What DMUX is allowed to ask CMUX.
 *
 * Control mode, read only, machine-readable output only. Neither reader here
 * ever invents an answer: `cmuxVersion` returns `null` when there is no `cmux`
 * on `PATH` or nothing usable came back, and the status bar prints CMUX with an
 * em dash where the number goes.
 * `sessionsOn` hands back the LISTING, unparseable variant included, so the one
 * place allowed to decide what an answer proves is `lib/presence` and not a
 * caller - an empty name list means tmux said there are none, and it may only
 * ever come from tmux saying so.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';

/** Mirrors `dmux_pty::WorkspaceListing`. The tags are serde's camelCase of the
 *  Rust variant names, so a rename there must be made here in the same commit.
 *
 *  Exported because `lib/presence` applies the receipt law to EVERY variant and
 *  has to be able to name them. The three variants are not interchangeable and
 *  collapsing them is the failure they exist to prevent: `unparseable` is "we
 *  could not read the answer", `workspaces: []` is "tmux says there are none",
 *  and only the second of those proves a seat gone. */
export type Listing =
  | { kind: 'transportMissing' }
  | { kind: 'unparseable'; probed: string[]; detail: string }
  /** `tookMs`: how long the server took to answer, from the read's place on the held connection (fix 606). Absent
   *  from an older core and from the harness. */
  | { kind: 'workspaces'; names: string[]; tookMs?: number };

let harnessListing: Listing | null = null;

/** Browser design harness only. Native reads never consult this value. */
export function publishSessionsForTest(listing: Listing | null): void {
  harnessListing = listing;
}

/** `cmux --version`, trimmed to the number. Null renders as `CMUX —`. */
export async function cmuxVersion(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    return (await invoke<string | null>('cmux_version')) ?? null;
  } catch {
    return null;
  }
}

/**
 * Which sessions exist on ONE host, exactly as tmux named them. Blank host means
 * the workspace server, which is what every project without one means.
 *
 * The presence sweep's whole transport. It hands back the LISTING rather than a
 * verdict, because deciding what an answer proves is `lib/presence`'s single
 * job and a reader that pre-digested it would be a second copy of the receipt
 * law. An exception on the way out is a transport failure like any other and
 * becomes `unparseable`; it must never become an empty name list, which would
 * be a receipt that every seat on that host is gone.
 */
export async function sessionsOn(host: string): Promise<Listing> {
  if (!isTauri()) {
    if (harnessListing) return harnessListing;
    return { kind: 'unparseable', probed: [], detail: 'no estate link in the browser harness' };
  }
  let raw: Listing;
  try {
    raw = await invoke<Listing>('cmux_sessions_on', { host });
  } catch (err) {
    return {
      kind: 'unparseable',
      probed: [],
      detail: err instanceof Error ? err.message : String(err),
    };
  }
  /* A REPLY THAT IS NOT A REPLY IS BLINDNESS, never a throw. This used to hand
   * back whatever `invoke` resolved with, so a core that answered `null` - or a
   * harness that mocks `invoke` and does - reached {@link readListing}, which
   * switches on `listing.kind`, and crashed it with a TypeError instead of
   * answering. The probe fires unattended on every pty exit and every sweep, so
   * the throw lands in a floating promise inside a zustand `set` with nowhere
   * to go, and it takes down a pane teardown over a question that had an honest
   * answer available: we do not know. `lanes.invokeLifecycle` was hardened for
   * exactly this shape on the lifecycle channel and this is the same guard on
   * the listing channel. It is NOT an empty name list, which the doc above
   * forbids, because that would be a receipt that every seat on the host is
   * gone. */
  if (!raw || typeof raw !== 'object') {
    return { kind: 'unparseable', probed: [], detail: 'the lane host answered with nothing usable' };
  }
  return raw;
}



