


import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useMemo, useState } from 'react';
import { OBSERVATION_TICK_MS } from './estateInstruments';
import { laneNextAsks, mergedNextAsks, type NextAsks } from './nextAsks';
import { harnessRequests, readAsksText, readLabelsText, REQUESTS_HARNESS_TICK_MS } from './requestsFeed';
import type { RequestsView, RequestsWire } from './requestsTypes';
import { sweepCadence } from './viewVisibility';

/** The box's record, at the same paths as the server's. */
export const BOX_ASKS_PATH = '~/.dmux/state/operator-asks/asks.ndjson';
export const BOX_LABELS_PATH = '~/.dmux/state/operator-asks/labels.ndjson';

/** The browser fixture key for a box's record, followed by `:<host>`. */
export const BOX_ASKS_HARNESS_KEY = 'dmux.requests.box.harness';

/** The far side's words for a file that is not there (crates/dmux-pty, `DMUX-ERR no such file on this host`). */
const NO_SUCH_FILE = /no such file/i;

type BoxDoc = { kind: 'file'; text: string } | { kind: 'absent' } | { kind: 'unavailable'; detail: string };

function decodeBase64(base64: string): string {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

async function readBoxDoc(host: string, path: string): Promise<BoxDoc> {
  try {
    const raw = await invoke<{ kind?: string; base64?: string; detail?: string } | null>('read_doc', { host, path });
    if (raw?.kind === 'file' && typeof raw.base64 === 'string') return { kind: 'file', text: decodeBase64(raw.base64) };
    const detail = typeof raw?.detail === 'string' ? raw.detail : 'the box record was not read';
    return NO_SUCH_FILE.test(detail) ? { kind: 'absent' } : { kind: 'unavailable', detail };
  } catch (error) {
    return { kind: 'unavailable', detail: error instanceof Error ? error.message : String(error) };
  }
}

/** A box's record, read once. NEVER THROWS: a failed read is an `unavailable` answer. */
export async function fetchBoxAsks(host: string): Promise<RequestsWire> {
  if (!isTauri()) {
    let raw: string | null = null;
    try {
      raw = typeof window === 'undefined' ? null : window.localStorage.getItem(`${BOX_ASKS_HARNESS_KEY}:${host}`);
    } catch {
      raw = null;
    }
    return harnessRequests(raw);
  }
  const asks = await readBoxDoc(host, BOX_ASKS_PATH);
  if (asks.kind === 'absent') return { kind: 'absent' };
  if (asks.kind === 'unavailable') return { kind: 'unavailable', detail: asks.detail };
  const labels = await readBoxDoc(host, BOX_LABELS_PATH);
  const labelRows = labels.kind === 'file' ? readLabelsText(labels.text) : [];
  return { ...readAsksText(asks.text), ...(labelRows.length > 0 ? { labels: labelRows } : {}) };
}

/** A box's record, kept current while `host` names a box; null before the first answer. */
function useBoxAsksWire(host: string | null): RequestsWire | null {
  const [wire, setWire] = useState<RequestsWire | null>(null);
  useEffect(() => {
    setWire(null);
    if (host === null) return undefined;
    let live = true;
    const stop = sweepCadence({
      every: isTauri() ? OBSERVATION_TICK_MS : REQUESTS_HARNESS_TICK_MS,
      run: async () => {
        const next = await fetchBoxAsks(host);
        if (live) setWire((prior) => (prior !== null && JSON.stringify(prior) === JSON.stringify(next) ? prior : next));
      },
    });
    return () => {
      live = false;
      stop();
    };
  }, [host]);
  return wire;
}

/**
 * His open asks to this lane for the Now card, or undefined in the public edition (the card then draws Next as it
 * always did). `view` is the judged view LaneChat already holds; `seatId` is the lane's own seat.
 */
export function useNextAsks(
  view: Pick<RequestsView, 'state' | 'asks'>,
  host: string,
  lane: string,
  seatId: string | null,
  estate: boolean,
): NextAsks | undefined {
  const box = estate && host !== '' ? host : null;
  const wire = useBoxAsksWire(box);
  return useMemo(() => {
    if (!estate) return undefined;
    if (box !== null) return mergedNextAsks(view, { host, lane }, seatId, wire);
    return laneNextAsks(view, { host, lane }, seatId);
  }, [estate, box, wire, lane, view, host, seatId]);
}
