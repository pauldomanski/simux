

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';
import { canonicalHost } from './lanes';
import { hisSendsList, hisSendsSince, hisSendsVersion, onHisSends } from './hisSends';
import type { ChatProofs, HeardProof, SendProof } from './chatProvenance';

/** How far back the heard lines are asked for, and the most the host returns (the newest kept). */
export const PROOFS_DAYS = 30;
export const PROOFS_MOST = 1500;

interface RawChatProofs {
  kind?: string;
  detail?: string;
  since?: unknown;
  sends?: unknown;
  heard?: unknown;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The host's answer read field by field: anything malformed is left out, never guessed at. Null for no answer. */
export function parseChatProofs(raw: unknown): ChatProofs | null {
  if (!raw || typeof raw !== 'object') return null;
  const answer = raw as RawChatProofs;
  if (answer.kind !== 'proofs') return null;
  const since = finite(answer.since);
  if (since === null) return null;
  const sends: SendProof[] = (Array.isArray(answer.sends) ? answer.sends : []).flatMap((item): SendProof[] => {
    const o = item as Record<string, unknown> | null;
    if (!o || typeof o.text !== 'string' || o.text === '') return [];
    return [{ at: finite(o.at), text: o.text, origin: typeof o.origin === 'string' ? o.origin : null }];
  });
  const heard: HeardProof[] = (Array.isArray(answer.heard) ? answer.heard : []).flatMap((item): HeardProof[] => {
    const o = item as Record<string, unknown> | null;
    const at = finite(o?.at);
    if (!o || at === null || typeof o.words !== 'string' || o.words === '') return [];
    return [{ at, words: o.words, channel: typeof o.channel === 'string' ? o.channel : 'pane' }];
  });
  return { sends, heard, since };
}

/** One read through the core. Never throws; null for anything but a whole answer. */
export async function readChatProofs(host: string, lane: string): Promise<ChatProofs | null> {
  if (!isTauri()) return null;
  try {
    return parseChatProofs(await invoke<unknown>('chat_proofs', { host, lane, days: PROOFS_DAYS, most: PROOFS_MOST }));
  } catch {
    return null;
  }
}

interface Held {
  proofs: ChatProofs | null;
  /** A read is on its way. */
  reading: boolean;
  /** The newest unproved row a read was asked for, so each such row asks once. */
  askedFor: number | null;
  asked: boolean;
}

const held = new Map<string, Held>();
const subs = new Set<(host: string, lane: string) => void>();
const keyOf = (host: string, lane: string): string => `${host}\u0000${lane}`;

/** The origin SIMUX's own record carries as a send proof (lib/chatProvenance reads every origin but "hub"). */
export const OWN_ORIGIN = 'simux';

/** The last joined proofs per lane, kept while neither half changed, so the chat's caches (keyed on the proofs) hold. */
const joined = new Map<string, { host: ChatProofs | null; version: number; proofs: ChatProofs }>();

/** The host's proofs for a lane joined with SIMUX's own record of his sends to it, or the host's alone while the
 *  record has not been read. */
function withOwnRecord(host: string, lane: string, fromHost: ChatProofs | null): ChatProofs | null {
  const since = hisSendsSince();
  if (since === null) return fromHost;
  const key = keyOf(canonicalHost(host), lane);
  const version = hisSendsVersion();
  const was = joined.get(key);
  if (was !== undefined && was.host === fromHost && was.version === version) return was.proofs;
  const where = canonicalHost(host);
  const own: SendProof[] = hisSendsList()
    .filter((send) => send.lane === lane && canonicalHost(send.host) === where)
    .map((send) => ({ at: send.at, text: send.text, origin: OWN_ORIGIN }));
  const proofs: ChatProofs = fromHost === null
    ? { sends: own, heard: [], since }
    : { sends: [...fromHost.sends, ...own], heard: fromHost.heard, since: Math.min(fromHost.since, since) };
  joined.set(key, { host: fromHost, version, proofs });
  return proofs;
}

/** The proofs held for a lane, SIMUX's own record of his sends included (lib/hisSends), or null while neither could be
 *  read. */
export function chatProofsFor(host: string, lane: string | null): ChatProofs | null {
  if (lane === null) return null;
  return withOwnRecord(host, lane, held.get(keyOf(host, lane))?.proofs ?? null);
}

/* A send recorded, or the record read at launch: every lane it names is judged again. */
onHisSends(() => {
  const lanes = new Set<string>();
  for (const send of hisSendsList()) lanes.add(keyOf(send.host, send.lane));
  for (const key of held.keys()) lanes.add(key);
  for (const key of lanes) {
    const [host, lane] = key.split('\u0000');
    subs.forEach((cb) => cb(host, lane));
  }
});

/**
 * ASK FOR A LANE'S PROOFS when none were asked for yet, or when `unproved` names a row newer than the last one asked
 * for. One read at a time per lane; its answer replaces what was held only when it is whole.
 */
export function askChatProofs(
  host: string, lane: string | null, unproved: number | null, read: typeof readChatProofs = readChatProofs,
): void {
  if (lane === null || lane === '' || !isTauri()) return;
  const key = keyOf(host, lane);
  const was = held.get(key) ?? { proofs: null, reading: false, askedFor: null, asked: false };
  held.set(key, was);
  if (was.reading) return;
  const fresh = !was.asked;
  const newer = unproved !== null && (was.askedFor === null || unproved > was.askedFor);
  if (!fresh && !newer) return;
  was.asked = true;
  if (unproved !== null) was.askedFor = Math.max(unproved, was.askedFor ?? unproved);
  was.reading = true;
  void read(host, lane).then((proofs) => {
    was.reading = false;
    if (proofs === null) return;
    was.proofs = proofs;
    subs.forEach((cb) => cb(host, lane));
  });
}

/** Hear a lane's proofs change. */
export function onChatProofs(cb: (host: string, lane: string) => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** For tests: hold these proofs for a lane, as a read would. */
export function setChatProofsForTest(host: string, lane: string, proofs: ChatProofs | null): void {
  held.set(keyOf(host, lane), { proofs, reading: false, askedFor: null, asked: true });
  subs.forEach((cb) => cb(host, lane));
}

export function resetChatProofsForTest(): void {
  held.clear();
  joined.clear();
}
