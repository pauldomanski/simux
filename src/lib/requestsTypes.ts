


import type { ReadableLocation } from '../types/estate';

/**
 * The `localStorage` key a browser page reads its asks fixture from, NDJSON text
 * exactly as the estate file holds it. Only a page outside Tauri reads it, so
 * the contrast audit and the Playwright checks can draw the tray; the shipped
 * app never looks. The pattern is `ANSWERS_HARNESS_KEY` in lib/answers.
 */
export const REQUESTS_HARNESS_KEY = 'dmux.requests.harness';

/**
 * The project bucket for an ask that names no project on the rail and whose
 * owner maps to no seat. It is the same string as the inbox's own OTHER bucket
 * (`OTHER_PROJECT` in components/terminal/AnswersPane.tsx), so the two filters
 * file an unplaced item under the same chip. Change both or neither.
 */
export const REQUESTS_OTHER = 'other:no-project';

/** Browser fixtures for the two files that sit beside the list (labels.ndjson as
 *  NDJSON text, topics.json as JSON text), read only outside Tauri. */
export const REQUESTS_LABELS_HARNESS_KEY = 'dmux.requests.labels.harness';
export const REQUESTS_TOPICS_HARNESS_KEY = 'dmux.requests.topics.harness';



export const AMEND_SCHEMA = 'operator_ask_amend@1';

/** One line of the file that parsed as a JSON object. */
export interface RequestsWireRow {
  /** The line's number in the file, counting from 1. */
  line: number;
  /** The object verbatim. The reducer checks every field it uses, because a
   *  line that parses is not yet a line that is an ask. */
  row: Record<string, unknown>;
}

/** One line that could not be used, named by number and never by content. */
export interface RequestsWireSkip {
  /** The line's number in the file, counting from 1. */
  line: number;
  /** Why, in a few words: `not a JSON object`, `partial last line`, or the
   *  field the reducer found missing. Never drawn; the tray shows a count. */
  why: string;
}

/**
 * A read of the request list, as lib/requestsFeed answers it: the app keeps no
 * shared list and answers `absent`; a browser page reads its fixture.
 *
 * - `transportMissing`: no link to the workspace server yet.
 * - `absent`: the server said the file does not exist.
 * - `unavailable`: the read was refused, `detail` says why (over the size
 *   ceiling, a permission, a dropped link).
 * - `read`: every line that parsed as an object, every line that did not, and
 *   the file's size. One bad line never voids the read.
 */
export type RequestsWire =
  | { kind: 'transportMissing' }
  | { kind: 'absent' }
  | { kind: 'unavailable'; detail: string }
  | {
    kind: 'read';
    rows: readonly RequestsWireRow[];
    skipped: readonly RequestsWireSkip[];
    bytes: number;
    /** The rows of labels.ndjson beside the list (a written title and topic
     *  per ask), verbatim. Absent or empty when the file is not there. */
    labels?: readonly RequestsWireRow[];
    /** The lane topic lists of topics.json, lane name to its short list. */
    topics?: Readonly<Record<string, readonly string[]>>;
  };

/**
 * The five status words the estate's writer accepts. A row may still carry
 * another word, written by hand; the reducer keeps it lowercased, the tray
 * draws it as written with a capital, and it counts as open.
 */
export type RequestStatus = 'asked' | 'taken' | 'building' | 'landed' | 'stuck';



export const CLOSED_WORDS = ['cancelled', 'removed'] as const;

/** The optional `proof` field of a row: where the proof of a landed ask is. */
export interface RequestProof {
  /** `file` is a server path, `card` is `<lane>/<slug>`, `receipt` is a file
   *  name under `~/.dmux/receipts/`. */
  kind: 'file' | 'card' | 'receipt';
  ref: string;
}



export interface RequestAsk {
  /** `${id}@${askedAt}`, the one key every surface uses for this ask. */
  key: string;
  /** Opaque: hand ids (`ask-YYYYMMDD-NN`) and writer ids sit side by side. */
  id: string;
  /** The `asked_at` stamp exactly as written (UTC), and it in ms. */
  askedAt: string;
  askedAtMs: number;
   
  words: string;
  /** The earliest row's channel, or null when it carries none. */
  channel: string | null;
  /** The latest row's status, lowercased. One of {@link RequestStatus} or a
   *  word written by hand. This is what was WRITTEN; the judged word is
   *  {@link RequestView.effective}. */
  status: string;
  /** The lane that owns the ask, from the latest row, as written. */
  owner: string;
  /** The latest row's evidence prose, or null. */
  evidence: string | null;
  /** The latest row's `updated_at` exactly as written (UTC), and it in ms. */
  updatedAt: string;
  updatedAtMs: number;
  /** Who wrote the latest row, or null. */
  updatedBy: string | null;
  

  waitingOn: string | null;
  /** The `due_at` stamp as written and in ms; both null when absent or when it
   *  does not parse. An open ask is not stuck by silence before its due. */
  dueAt: string | null;
  dueAtMs: number | null;
  /** The `expected_at` stamp as written and in ms: the time the owning lane
   *  says it expects to land the ask, which the Queue draws as "expected".
   *  Both null when absent or when it does not parse. No writer sets it yet
   *  (1 Oct); the Queue reads it the moment one does. */
  expectedAt?: string | null;
  expectedAtMs?: number | null;
  /** The row's own `project` field, before it is checked against the rail. */
  project: string | null;
  /** The row's own `proof` field, or null when absent or malformed. */
  proof: RequestProof | null;
  /** A short plain title, three to eight words, when one was written. */
  title?: string;
  /** The topic the ask is grouped under, when one was written. */
  topic?: string;
  /** Where the title came from: `label` (labels.ndjson, written after the ask)
   *  or `row` (the first row's own field). Absent when there is no title. */
  titleSource?: 'label' | 'row';
  

  amendedWords?: string;
  

  ref?: string;
}

/**
 * WHAT A PRESS ON A ROW DOES. A landed ask opens its proof, falling back to its
 * lane; an open ask opens its lane, falling back to its proof; with neither,
 * the row unfolds its evidence in place.
 *
 * - `file`: the tray shows the file in place. `location` is always a remote
 *   location, host `''` (the workspace server). `from` names the rung that found
 *   it: the `proof` field, a path in the evidence, an inbox card slug in the
 *   evidence, or a receipt name in the evidence.
 * - `lane`: the tray closes and the owning lane's seat is shown.
 * - `evidence`: the row folds its evidence line open or shut. No IPC.
 * - `none`: no proof, no seat and no evidence. The press does nothing.
 */
export type PressTarget =
  | {
    kind: 'file';
    location: Extract<ReadableLocation, { kind: 'remote' }>;
    from: 'proof' | 'path' | 'card' | 'receipt';
  }
  | { kind: 'lane'; seatId: string }
  | { kind: 'evidence'; text: string }
  | { kind: 'none' };

/**
 * ONE ROW, as stage two (`judgeAsks`) makes it at render time with a clock and
 * the rail. Everything the tray draws for the row is here, so the tray needs no
 * reducer logic and its tests can hand build a view.
 */
export interface RequestView extends RequestAsk {
  /** The judged word, lowercased. `landed` stays landed; a written `stuck` is
   *  stuck; any other word is `stuck` once 24 hours pass with no new row and no
   *  due stamp still ahead, and otherwise keeps its own word. */
  effective: string;
  /** How the row is dressed: `stuck` when effective is stuck, `landed` when
   *  landed, `open` for everything else, unknown words included. */
  tone: 'stuck' | 'open' | 'landed';
   
  waitsOnOperator: boolean;
  /** `waitingOn` names a person outside the estate: their name as the row
   *  draws it (`outside:sam` reads "Sam"), else null. The row says it
   *  waits on them, never on you, and offers no Nudge, because no lane can
   *  move it. */
  waitsOnOutside: string | null;
  /** The chip this row files under: a project id on the rail, or
   *  {@link REQUESTS_OTHER}. */
  bucket: string;
  /** The owning lane as the row names it: the seat's rail name when the owner
   *  maps to a seat, else the owner exactly as written. */
  lane: string;
  /** The owner's seat, or null when the owner maps to none. */
  seatId: string | null;
  /** What a press on the row does. */
  press: PressTarget;
  title?: string;
  topic?: string;
  titleSource?: 'label' | 'row';
  amendedWords?: string;
}

/**
 * THE WHOLE TRAY, judged: the rows, the counts the door and the headline need,
 * and what the feed last said.
 */
export interface RequestsView {
  /**
   * `loading` before the first read settles; `unreadable` when the last answer
   * was `transportMissing` or `unavailable` and no good rows are kept;
   * `absent` when the file does not exist; `read` when rows are drawn, fresh or
   * kept from an earlier read.
   */
  state: 'loading' | 'unreadable' | 'absent' | 'read';
  /** Why the last read failed, for a tip; null when it did not. */
  detail: string | null;
  /** The rows shown are kept from an earlier read because the latest failed. */
  stale: boolean;
  /** When the rows shown were read, in ms; null before any good read. */
  readAt: number | null;
  /** Every ask, newest asked first, a tie by id. */
  asks: readonly RequestView[];
  

  stuck: number;
  /** Asks that have not landed, stuck ones included. */
  open: number;
   
  waitsOnYou: number;
  /** Each lane's short topic list, from topics.json; absent when the file was
   *  not there. */
  topics?: Readonly<Record<string, readonly string[]>>;
  /** Lines that could not be used: the wire's skips and the reducer's own. The
   *  tray says how many, never which. */
  skipped: number;
}

/**
 * HOW A NUDGE WOULD REACH THE OWNING LANE, decided at press time.
 *
 * - `pane`: the owner's seat has a mounted pane. File on the seat's `host`,
 *   then type into `ptyId`.
 * - `relay`: no mounted pane, or no seat at all. File on the estate tree (host
 *   `''`) with `transport: relay` and the estate delivers it. Nothing is typed.
 * - `none`: the owner is not a lane name the core accepts. `why` says so on
 *   the row.
 */
export type NudgeRoute =
  | { kind: 'pane'; host: string; lane: string; seatId: string; ptyId: string }
  | { kind: 'relay'; host: ''; lane: string }
  | { kind: 'none'; lane: string; why: string };



export type NudgeState =
  | { kind: 'ready' }
  | { kind: 'sending' }
  | { kind: 'queued'; why: string }
  | { kind: 'nudged'; at: number }
  | { kind: 'none'; why: string };
