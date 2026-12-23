


import { appDataDir, join } from '@tauri-apps/api/path';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { readLifecycleReceipt, type LifecycleReceipt } from './lanes';

export const PANE_CAPTURE_SCHEMA = 'dmux-pane-capture/2';

/** Records the ring holds before the oldest is overwritten. */
export const CAPTURE_RING_CAPACITY = 1024;

/** Characters of any one payload a record retains WHILE ARMED. */
export const CAPTURE_TEXT_CAP = 160;

/** Characters of one DOM row, one viewport row or one textarea value. */
export const CAPTURE_ROW_TEXT_CAP = 512;

/** Characters of any error message or fault word the instrument keeps. */
export const CAPTURE_ERROR_CAP = 200;

/** Characters of any short label: an event type, an inputType, an element id. */
export const CAPTURE_LABEL_CAP = 64;

/** Outstanding xterm write ids retained by number. Beyond this the count is
 *  kept and an overflow flag is raised; the ids are not. */
export const CAPTURE_OUTSTANDING_CAP = 64;

/** Composition and cursor geometry samples kept while armed. */
export const CAPTURE_GEOMETRY_SAMPLES = 64;

/** The slow timer's period for geometry samples while armed. */
export const CAPTURE_GEOMETRY_INTERVAL_MS = 1000;

/** Frozen evidence slots per pane; the oldest is dropped past this. */
export const CAPTURE_FROZEN_SLOTS = 4;

/** The bytes every frozen slot may hold together (Astra re-review item 4):
 *  a freeze that would pass this drops the oldest slot first, and one slot
 *  larger than the whole ceiling is refused with its size named. */
export const CAPTURE_FROZEN_BYTES = 262_144;

/** Viewport rows whose text a snapshot copies from the buffer. */
export const CAPTURE_VIEWPORT_ROWS_CAP = 80;

/** DOM rows a snapshot copies. */
export const CAPTURE_DOM_ROWS_CAP = 200;

/** Bytes of JSON one export may hold before the reader trims it and says so. */
export const CAPTURE_EXPORT_BUDGET = 1_048_576;

/** Nesting depth beyond which a detached copy stops and says so. */
export const CAPTURE_DETACH_DEPTH = 12;

/** The name the door is reachable under on `window`. */
export const PANE_CAPTURE_DOOR = '__DMUX_PANE_CAPTURE__';

/** A text cut at a cap, with the cut stated beside it. */
export interface BoundedText {
  text: string;
  length: number;
  truncated: boolean;
  cap: number;
}

export function boundText(text: string, cap: number): BoundedText {
  const length = text.length;
  return length > cap
    ? { text: text.slice(0, cap), length, truncated: true, cap }
    : { text, length, truncated: false, cap };
}

/** A short label cut at the label cap, as a bare string. */
export function cutLabel(value: unknown, cap = CAPTURE_LABEL_CAP): string {
  const s = typeof value === 'string' ? value : String(value ?? '');
  return s.length > cap ? s.slice(0, cap) : s;
}

/** A payload the instrument was not allowed to keep: its length is a fact,
 *  its characters are not retained. */
export interface WithheldText {
  retained: false;
  length: number;
  reason: 'not armed' | 'disarmed';
}

export type Payload = (BoundedText & { retained: true }) | WithheldText;

/** A fixed capacity ring. Pushing past capacity overwrites the oldest entry and
 *  counts it in `dropped`; nothing here can grow. */
export class BoundedRing<T> {
  private readonly slots: (T | undefined)[];
  private head = 0;
  private count = 0;
  dropped = 0;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new Error('a bounded ring needs a positive whole capacity');
    }
    this.slots = new Array<T | undefined>(capacity);
  }

  get length(): number {
    return this.count;
  }

  push(item: T): void {
    if (this.count === this.capacity) this.dropped += 1;
    this.slots[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) this.count += 1;
  }

  /** Oldest first. The items themselves, for the owner to walk in place. */
  toArray(): T[] {
    const out: T[] = [];
    const start = (this.head - this.count + this.capacity) % this.capacity;
    for (let i = 0; i < this.count; i += 1) {
      const item = this.slots[(start + i) % this.capacity];
      if (item !== undefined) out.push(item);
    }
    return out;
  }

  clear(): void {
    this.slots.fill(undefined);
    this.head = 0;
    this.count = 0;
  }
}

export interface CaptureRecord {
  /** The record's own order. Gaps against `history.dropped` name overwrites. */
  seq: number;
  /** Monotonic milliseconds on the capture's clock. */
  at: number;
  kind: string;
  /** Retained characters, present only on a record made while armed and
   *  removed by disarm. Null on an ordinary mode record. */
  payload: Record<string, BoundedText> | null;
  [field: string]: unknown;
}

export interface CaptureIdentity {
  schema: string;
  id: string;
  /** How many captures this page has built before this one, from 1. */
  generation: number;
  /** `performance.now()` at construction. */
  startedAt: number;
  startedWall: string;
  /** Whether the monotonic clock was available; false means `at` is wall time. */
  monotonic: boolean;
  /** The bundle's own script name, the one artifact identity the shipped app
   *  exposes without a build stamp. Null when no module script is in the page. */
  bundle: string | null;
  /** What the page says about the artifact and the process it runs in. Each
   *  field is null with its source named when the page exposes nothing. */
  artifact: ArtifactIdentity;
  /** Was the walk flag on when this terminal was built? Recorded so a reader
   *  can tell this instrument's counts from the walk's. */
  walkFlagAtStart: boolean;
  /** Payload retention state, stated where a reader looks first. */
  armed: { token: string; since: number; sinceWall: string } | null;
}

export interface ArtifactIdentity {
  /** The app version, when the page exposes one, and where it was read. */
  version: string | null;
  versionSource: 'window' | 'meta' | 'unexposed';
  /** The page's own address, which on the shipped bundle names the webview. */
  origin: string | null;
  userAgent: string | null;
  /** The webview does not expose a pid; that is stated, not zero. */
  pid: null;
  pidReason: string;
}

/** The pids a snapshot came from, as the core reported them. `pane` is null
 *  where the core has no such session or the platform gave no pid, and the
 *  core's own comment says neither is evidence that anything died. */
export interface ProcessIdentity {
  app: number;
  pane: number | null;
}

/** What the core's own camera did, as it measured it. `bytes` is what landed
 *  on disk, so a status of exit 0 over zero bytes is still a shot that failed
 *  and a reader can see it. */
export interface Shot {
  rect: { x: number; y: number; width: number; height: number };
  path: string;
  status: string;
  bytes: number;
  /** THE CORE'S OWN VERDICT, and the only thing a caller should branch on.
   *
   *  True only when the command succeeded AND a regular file still stands at
   *  the name the core reserved AND it has bytes AND those bytes open like a
   *  PNG. Astra's VERDICT-5 item 6 found exit 0 over an empty file reaching
   *  callers as an apparently successful save, so the conjunction is derived
   *  once, in the core, beside the file it is about. Absent on a build older
   *  than that fix, and an absent verdict is not a passing one: read it as
   *  `shot.ok === true` and never as `!shot.ok === false`. */
  ok?: boolean;
}

/** WHAT ONE BRACKET DID, kept so the export carries it rather than the caller.
 *
 *  It links the two frozen states to the exact image or to the exact refusal,
 *  which is what makes the picture corroboration rather than decoration: a
 *  reader can tell whether the shot beside these two states is the shot that
 *  was taken between them.
 */
export interface BracketRecord {
  /** The label the caller braced under, which is also the stem of the two
   *  slots' names and of the image's file name. */
  label: string;
  /** Capture clock at the bracket, so it can be placed against the log. */
  at: number;
  /** The two states, by slot number and label, or the reason each one is
   *  missing. A bracket over a pane the door cannot see still records the
   *  attempt, because an attempt that failed is evidence too. */
  before: { slot: number; label: string } | { error: string };
  after: { slot: number; label: string } | { error: string };
  /** THE CAMERA'S OWN ACCOUNT, verbatim, including a failure.
   *
   *  `unavailable` is a build with no camera or a camera that threw. A `Shot`
   *  is the core's measured answer and carries its own `ok`, which is the only
   *  field to branch on: a status of exit 0 over zero bytes is a Shot that
   *  FAILED and it reads as one here. */
  shot: Shot | { unavailable: string };
  /** THE ONE WORD FOR WHETHER THE VISUAL SAMPLE IS USABLE, derived once here
   *  so three surfaces cannot each derive it differently. True only when a
   *  Shot came back and the core's own verdict on it was true. */
  pictured: boolean;
}

export type HookState = 'pending' | 'installed' | 'unsupported';

export interface InputHookState {
  state: 'pending' | 'attached' | 'unsupported';
  /** Capture clock at attachment. */
  at: number | null;
  reason: string | null;
  /** How many writes had already been submitted when the listeners went on.
   *  Anything above zero means input before that point went unobserved. */
  writesBefore: number;
  target: ElementIdentity | null;
}

export interface ElementIdentity {
  tag: string;
  id: string;
  classList: string[];
}

export interface CaptureSequences {
  record: number;
  writeSubmitted: number;
  writeCompleted: number;
  parsed: number;
  rendered: number;
  input: number;
  key: number;
  data: number;
  ptyWrite: number;
  queue: number;
  geometry: number;
}

/** What `pty.ts` reports about one queued input write. Mirrored here so this
 *  module depends on nothing but the DOM and the file door. */
export interface PtyInputTrace {
  id: string;
  input: number;
  phase: 'queued' | 'dispatched' | 'answered' | 'failed';
  at: number;
  behind: boolean;
  /** The serial of the write this one queued behind, or null when none. */
  predecessor?: number | null;
  /** The native ticket, once the core has handed one out. */
  ticket?: string | null;
  error?: string;
}

/** The instrument's own faults: how many observers threw and the last word. */
export interface CaptureFaults {
  count: number;
  lastSeam: string | null;
  lastError: BoundedText | null;
  lastAt: number | null;
}

export const INPUT_EVENT_TYPES = [
  'keydown', 'beforeinput', 'input', 'compositionstart', 'compositionupdate',
  'compositionend', 'paste', 'focus', 'blur',
] as const;

function nowMs(): { at: number; monotonic: boolean } {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return { at: performance.now(), monotonic: true };
  }
  return { at: Date.now(), monotonic: false };
}

function randomId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function errorWord(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err);
}

export function identityOf(el: Element | null | undefined): ElementIdentity | null {
  if (!el) return null;
  return {
    tag: cutLabel(el.tagName ?? '').toLowerCase(),
    id: cutLabel(el.id ?? ''),
    classList: Array.from(el.classList ?? []).slice(0, 16).map((c) => cutLabel(c)),
  };
}

/** The bundle's script name, read off the document. Vite names the entry with
 *  a content hash, so on the shipped app this is the artifact. */
export function bundleIdentity(doc: Document | null = typeof document === 'undefined' ? null : document): string | null {
  if (!doc) return null;
  const script = doc.querySelector('script[type="module"][src]');
  return script?.getAttribute('src') ?? null;
}

/** What the page exposes about the artifact. Null fields say where they were
 *  looked for; nothing here is guessed. */
export function artifactIdentity(): ArtifactIdentity {
  let version: string | null = null;
  let versionSource: ArtifactIdentity['versionSource'] = 'unexposed';
  if (typeof window !== 'undefined') {
    const exposed = (window as Window & { __DMUX_APP_VERSION__?: unknown }).__DMUX_APP_VERSION__;
    if (typeof exposed === 'string' && exposed.length > 0) {
      version = cutLabel(exposed);
      versionSource = 'window';
    }
  }
  if (version === null && typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="dmux-version"]');
    const content = meta?.getAttribute('content');
    if (typeof content === 'string' && content.length > 0) {
      version = cutLabel(content);
      versionSource = 'meta';
    }
  }
  return {
    version,
    versionSource,
    origin: typeof location === 'undefined' ? null : cutLabel(location.href, 256),
    userAgent: typeof navigator === 'undefined' ? null : cutLabel(navigator.userAgent, 256),
    pid: null,
    pidReason: 'the webview exposes no process id; the boot journal names the process',
  };
}

function walkFlag(): boolean {
  if (typeof window === 'undefined') return false;
  return (window as Window & { __DMUX_REAL_WALK__?: boolean }).__DMUX_REAL_WALK__ === true;
}

/* ---------- detaching ---------- */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** A deep copy that holds no reference to its source and can always be
 *  serialised: plain objects and arrays are copied, class instances are named
 *  and not copied (so a live xterm buffer can never ride along), functions are
 *  dropped, and depth stops at the cap and says so. */
export function detach<T>(value: T, depth = CAPTURE_DETACH_DEPTH): T {
  return detachValue(value, depth) as T;
}

function detachValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value as number) ? value : null;
  if (t === 'bigint') return String(value);
  if (t === 'function' || t === 'symbol') return undefined;
  if (depth <= 0) return { detached: false, reason: 'depth cap' };
  if (Array.isArray(value)) {
    return value.map((item) => {
      const copy = detachValue(item, depth - 1);
      return copy === undefined ? null : copy;
    });
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      const copy = detachValue(value[key], depth - 1);
      if (copy !== undefined) out[key] = copy;
    }
    return out;
  }
  const name = (value as { constructor?: { name?: string } }).constructor?.name ?? 'object';
  return { detached: false, reason: `live ${cutLabel(name)} not copied` };
}

/* ---------- the exception boundary ---------- */

/** What a seam needs from a capture to count a fault. A stub without it still
 *  gets the boundary; only the count is lost. */
export interface FaultSink {
  noteFault?(seam: string, err: unknown): void;
}

/** Run one observation at a seam so that a throwing observer costs the
 *  operation nothing. Returns whether the observer completed. */
export function observeCapture<C extends FaultSink>(
  capture: C | null | undefined,
  seam: string,
  observe: (capture: C) => void,
): boolean {
  if (!capture) return false;
  try {
    observe(capture);
    return true;
  } catch (err) {
    try {
      capture.noteFault?.(seam, err);
    } catch {
      // The fault counter itself failed; the operation still runs once.
    }
    return false;
  }
}

/* ---------- geometry samples ---------- */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GeometrySample {
  seq: number;
  at: number;
  trigger: 'input' | 'timer' | 'arm';
  composition: { present: boolean; active: boolean; verdict: string; rect: Rect | null } | null;
  cursor: { rect: Rect | null; screenRow: number | null } | null;
  textarea: { rect: Rect | null; focused: boolean; valueLength: number } | null;
  host: Rect | null;
}

export interface FrozenSlot {
  slot: number;
  label: string;
  frozenAt: number;
  frozenWall: string;
  /** The serialized size of the slot when it was frozen. */
  bytes: number;
  /** Detached; disarm withholds its payloads. */
  snapshot: PaneSnapshot;
}

export interface PaneCaptureOptions {
  capacity?: number;
  textCap?: number;
  bundle?: string | null;
  walkFlagAtStart?: boolean;
  outstandingCap?: number;
  geometrySamples?: number;
  frozenSlots?: number;
  /** The byte ceiling for every frozen slot together. */
  frozenBytes?: number;
}

let generationCounter = 0;

export class PaneCapture {
  readonly identity: CaptureIdentity;
  readonly ring: BoundedRing<CaptureRecord>;
  readonly geometry: BoundedRing<GeometrySample>;
  readonly frozen: BoundedRing<FrozenSlot>;
  readonly textCap: number;
  readonly outstandingCap: number;
  readonly frozenBytesCap: number;
  readonly seq: CaptureSequences = {
    record: 0, writeSubmitted: 0, writeCompleted: 0, parsed: 0, rendered: 0,
    input: 0, key: 0, data: 0, ptyWrite: 0, queue: 0, geometry: 0,
  };
  readonly hooks: { parse: HookState; render: HookState; input: InputHookState } = {
    parse: 'pending',
    render: 'pending',
    input: { state: 'pending', at: null, reason: null, writesBefore: 0, target: null },
  };
  readonly faults: CaptureFaults = { count: 0, lastSeam: null, lastError: null, lastAt: null };
  /** The highest completed write, and the writes submitted but not completed. */
  lastCompletedWrite = 0;
  private readonly open = new Set<number>();
  /** Outstanding writes whose ids could not be retained past the cap. */
  private openUnretained = 0;
  private openOverflowed = false;
  lastRenderRange: { start: number; end: number } | null = null;
  lastParsedAt: number | null = null;
  lastRenderAt: number | null = null;
  /** Set by the door while armed, so an input event can take a sample. */
  geometrySampler: ((trigger: GeometrySample['trigger']) => void) | null = null;
  /** How many times payload retention was turned off, so a reader can tell a
   *  never armed history from a cleared one. */
  disarmed = 0;

  constructor(opts: PaneCaptureOptions = {}) {
    const clock = nowMs();
    generationCounter += 1;
    this.identity = {
      schema: PANE_CAPTURE_SCHEMA,
      id: randomId(),
      generation: generationCounter,
      startedAt: clock.at,
      startedWall: new Date().toISOString(),
      monotonic: clock.monotonic,
      bundle: opts.bundle === undefined ? bundleIdentity() : opts.bundle,
      artifact: artifactIdentity(),
      walkFlagAtStart: opts.walkFlagAtStart ?? walkFlag(),
      armed: null,
    };
    this.ring = new BoundedRing<CaptureRecord>(opts.capacity ?? CAPTURE_RING_CAPACITY);
    this.geometry = new BoundedRing<GeometrySample>(opts.geometrySamples ?? CAPTURE_GEOMETRY_SAMPLES);
    this.frozen = new BoundedRing<FrozenSlot>(opts.frozenSlots ?? CAPTURE_FROZEN_SLOTS);
    this.textCap = opts.textCap ?? CAPTURE_TEXT_CAP;
    this.outstandingCap = opts.outstandingCap ?? CAPTURE_OUTSTANDING_CAP;
    this.frozenBytesCap = opts.frozenBytes ?? CAPTURE_FROZEN_BYTES;
  }

  /** Milliseconds since this capture began, on its own clock. */
  now(): number {
    return nowMs().at - this.identity.startedAt;
  }

  get armed(): boolean {
    return this.identity.armed !== null;
  }

  /* ---------- arming ---------- */

  /** Turn payload retention on. Returns the token the snapshot identity will
   *  carry. Arming twice returns the existing token. */
  arm(reason = ''): string {
    if (this.identity.armed) return this.identity.armed.token;
    const token = randomId();
    this.identity.armed = { token, since: this.now(), sinceWall: new Date().toISOString() };
    this.record('armed', { token, reason: cutLabel(reason, 128) });
    return token;
  }

  /** Turn payload retention off and withhold every payload already kept: in
   *  the ring, in every frozen slot, and the geometry history goes too. */
  disarm(): void {
    if (!this.identity.armed) return;
    this.identity.armed = null;
    this.disarmed += 1;
    for (const rec of this.ring.toArray()) withholdRecord(rec);
    for (const slot of this.frozen.toArray()) withholdSnapshot(slot.snapshot);
    this.geometry.clear();
    this.geometrySampler = null;
    this.record('disarmed', { disarmed: this.disarmed });
  }

  /** A payload as this record may keep it: the characters while armed, only
   *  the length otherwise. */
  payload(text: string, cap = this.textCap): Payload {
    if (this.identity.armed) return { ...boundText(text, cap), retained: true };
    return { retained: false, length: text.length, reason: this.disarmed > 0 ? 'disarmed' : 'not armed' };
  }

  private record(kind: string, fields: Record<string, unknown> = {}, payload: Record<string, string> | null = null): CaptureRecord {
    this.seq.record += 1;
    const rec: CaptureRecord = { seq: this.seq.record, at: this.now(), kind, payload: null, ...fields };
    if (payload && this.identity.armed) {
      const kept: Record<string, BoundedText> = {};
      for (const key of Object.keys(payload)) kept[key] = boundText(payload[key], this.textCap);
      rec.payload = kept;
    }
    this.ring.push(rec);
    return rec;
  }

  /* ---------- faults ---------- */

  /** An observer at `seam` threw. The operation it observed still ran. */
  noteFault(seam: string, err: unknown): void {
    this.faults.count += 1;
    this.faults.lastSeam = cutLabel(seam);
    this.faults.lastError = boundText(errorWord(err), CAPTURE_ERROR_CAP);
    this.faults.lastAt = this.now();
  }

  /* ---------- output path ---------- */

  /** An xterm write was handed to the parser. Returns its sequence number so
   *  the completion callback can name it. */
  noteWriteSubmitted(chunk: string): number {
    this.seq.writeSubmitted += 1;
    const write = this.seq.writeSubmitted;
    if (this.open.size < this.outstandingCap) {
      this.open.add(write);
    } else {
      this.openUnretained += 1;
      this.openOverflowed = true;
    }
    this.record('write.submitted', { write, bytes: chunk.length }, { head: chunk });
    return write;
  }

  noteWriteCompleted(write: number): void {
    this.seq.writeCompleted += 1;
    if (this.open.has(write)) this.open.delete(write);
    else if (this.openUnretained > 0) this.openUnretained -= 1;
    if (write > this.lastCompletedWrite) this.lastCompletedWrite = write;
    this.record('write.completed', { write, outstanding: this.open.size + this.openUnretained });
  }

  markParseHook(state: HookState): void {
    this.hooks.parse = state;
  }

  markRenderHook(state: HookState): void {
    this.hooks.render = state;
  }

  noteParsed(): void {
    this.seq.parsed += 1;
    this.lastParsedAt = this.now();
    this.record('parse', { parse: this.seq.parsed, writesCompleted: this.seq.writeCompleted });
  }

  noteRender(range: { start: number; end: number } | null): void {
    this.seq.rendered += 1;
    this.lastRenderAt = this.now();
    this.lastRenderRange = range ? { start: range.start, end: range.end } : null;
    this.record('render', { render: this.seq.rendered, range: this.lastRenderRange, parsed: this.seq.parsed });
  }

  /* ---------- input path ---------- */

  /** Observe xterm's textarea. Never prevents, never stops, never re-dispatches.
   *  Returns the teardown. A missing textarea is recorded as unsupported. */
  attachInput(textarea: HTMLTextAreaElement | null): () => void {
    if (!textarea) {
      this.hooks.input = {
        state: 'unsupported', at: this.now(), reason: 'no textarea to observe',
        writesBefore: this.seq.writeSubmitted, target: null,
      };
      return () => undefined;
    }
    const listener = (e: Event): void => {
      observeCapture(this, 'input', (c) => c.noteInputEvent(e, textarea));
      if (this.geometrySampler) observeCapture(this, 'geometry', () => this.geometrySampler?.('input'));
    };
    for (const type of INPUT_EVENT_TYPES) textarea.addEventListener(type, listener);
    this.hooks.input = {
      state: 'attached', at: this.now(), reason: null,
      writesBefore: this.seq.writeSubmitted, target: identityOf(textarea),
    };
    this.record('input.attached', { writesBefore: this.seq.writeSubmitted });
    return () => {
      for (const type of INPUT_EVENT_TYPES) textarea.removeEventListener(type, listener);
      if (this.hooks.input.state === 'attached') {
        this.hooks.input = { ...this.hooks.input, state: 'pending', reason: 'detached' };
      }
    };
  }

  noteInputEvent(e: Event, textarea: HTMLTextAreaElement): void {
    this.seq.input += 1;
    const fields: Record<string, unknown> = {
      input: this.seq.input,
      type: cutLabel(e.type),
      target: identityOf(e.target as Element | null),
      onTextarea: e.target === textarea,
      defaultPrevented: e.defaultPrevented,
      valueLength: textarea.value.length,
      selection: [textarea.selectionStart, textarea.selectionEnd],
    };
    const payload: Record<string, string> = {};
    const any = e as Partial<InputEvent & CompositionEvent & KeyboardEvent & ClipboardEvent & FocusEvent>;
    if ('isComposing' in any) fields.isComposing = any.isComposing === true;
    if (typeof any.inputType === 'string') fields.inputType = cutLabel(any.inputType);
    if (typeof any.data === 'string') {
      fields.dataLength = any.data.length;
      payload.data = any.data;
    }
    if (e.type === 'keydown') {
      fields.keyClass = keyClass(any.key);
      fields.repeat = any.repeat === true;
      fields.modifiers = {
        alt: any.altKey === true, ctrl: any.ctrlKey === true,
        meta: any.metaKey === true, shift: any.shiftKey === true,
      };
      if (typeof any.key === 'string') payload.key = any.key;
      if (typeof any.code === 'string') payload.code = any.code;
    }
    if (e.type === 'paste') {
      const clip = any.clipboardData;
      fields.clipboardTypes = clip ? Array.from(clip.types ?? []).slice(0, 16).map((t) => cutLabel(t)) : null;
      const text = clip?.getData?.('text/plain');
      fields.textLength = typeof text === 'string' ? text.length : null;
      if (typeof text === 'string') payload.text = text;
    }
    if (e.type === 'focus' || e.type === 'blur') {
      fields.relatedTarget = identityOf(any.relatedTarget as Element | null);
    }
    this.record('input', fields, payload);
  }

  /** The key handler's one decision, recorded beside the press it decided. */
  noteKey(e: KeyboardEvent, forwarded: boolean): void {
    this.seq.key += 1;
    this.record('key', {
      key: this.seq.key,
      type: cutLabel(e.type),
      keyClass: keyClass(e.key),
      modifiers: { alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey },
      isComposing: e.isComposing === true,
      forwardedToXterm: forwarded,
      defaultPrevented: e.defaultPrevented,
    }, { key: e.key ?? '', code: e.code ?? '' });
  }

  /** What xterm emitted and what the gate let through. */
  noteData(emitted: string, forwarded: string, binary = false): void {
    this.seq.data += 1;
    this.record('data', {
      data: this.seq.data,
      binary,
      emittedLength: emitted.length,
      forwardedLength: forwarded.length,
      suppressed: forwarded.length === 0,
      changed: emitted !== forwarded,
    }, { emitted, forwarded });
  }

  /** A write handed to the PTY transport, synthetic when DMUX made it up. */
  notePtyWrite(data: string, synthetic: boolean, binary = false): void {
    this.seq.ptyWrite += 1;
    this.record('pty.write', {
      ptyWrite: this.seq.ptyWrite, synthetic, binary, bytes: data.length,
    }, { head: data });
  }

  noteQueue(trace: PtyInputTrace): void {
    this.seq.queue += 1;
    this.record('pty.queue', {
      input: trace.input,
      phase: cutLabel(trace.phase),
      behind: trace.behind,
      predecessor: trace.predecessor ?? null,
      ticket: trace.ticket === undefined || trace.ticket === null ? null : cutLabel(trace.ticket),
      error: trace.error === undefined ? null : boundText(trace.error, CAPTURE_ERROR_CAP),
      transportAt: trace.at,
    });
  }

  /* ---------- geometry history and frozen evidence ---------- */

  noteGeometry(sample: Omit<GeometrySample, 'seq'>): void {
    this.seq.geometry += 1;
    this.geometry.push({ seq: this.seq.geometry, ...detach(sample) });
  }

  /** Keep a detached snapshot in a slot later events cannot rewrite. */
  /** Bytes held by every frozen slot together. */
  frozenBytes(): number {
    return this.frozen.toArray().reduce((sum, slot) => sum + slot.bytes, 0);
  }

  freeze(snapshot: PaneSnapshot, label: string): FrozenSlot | { refused: string } {
    const copy = detach({ ...snapshot, frozen: { capacity: this.frozen.capacity, length: 0, dropped: 0, slots: [], nested: false } });
    const bytes = byteLength(JSON.stringify(copy));
    if (bytes > this.frozenBytesCap) {
      const refused = `a ${bytes} byte slot is over the ${this.frozenBytesCap} byte ceiling for every frozen slot together`;
      this.record('frozen.refused', { bytes, cap: this.frozenBytesCap });
      return { refused };
    }
    /* ADMISSION BY BYTES, NOT ONLY BY COUNT (Astra re-review item 4): the
     * oldest slot goes first until the newcomer fits under the ceiling. */
    while (this.frozen.length > 0 && this.frozenBytes() + bytes > this.frozenBytesCap) {
      const kept = this.frozen.toArray().slice(1);
      const dropped = this.frozen.dropped + 1;
      this.frozen.clear();
      for (const k of kept) this.frozen.push(k);
      this.frozen.dropped = dropped;
      this.record('frozen.dropped', { forBytes: bytes, cap: this.frozenBytesCap });
    }
    const slot: FrozenSlot = {
      slot: this.frozen.dropped + this.frozen.length + 1,
      label: cutLabel(label, 128),
      frozenAt: this.now(),
      frozenWall: new Date().toISOString(),
      bytes,
      snapshot: copy,
    };
    this.frozen.push(slot);
    return detach(slot);
  }

  /** The bookkeeping half of a snapshot: identity, hooks, counts and history.
   *  Everything returned is a copy; writing to it changes nothing here. */
  read(): CaptureLog {
    return {
      identity: detach(this.identity),
      hooks: {
        parse: this.hooks.parse,
        render: this.hooks.render,
        input: detach(this.hooks.input),
      },
      sequences: { ...this.seq },
      faults: detach(this.faults),
      writes: {
        lastCompleted: this.lastCompletedWrite,
        outstanding: Array.from(this.open).sort((a, b) => a - b),
        outstandingTotal: this.open.size + this.openUnretained,
        retainedCap: this.outstandingCap,
        overflow: this.openOverflowed,
      },
      lastParsedAt: this.lastParsedAt,
      lastRenderAt: this.lastRenderAt,
      lastRenderRange: this.lastRenderRange ? { ...this.lastRenderRange } : null,
      history: {
        capacity: this.ring.capacity,
        length: this.ring.length,
        dropped: this.ring.dropped,
        records: this.ring.toArray().map((r) => detach(r)),
      },
      geometry: {
        capacity: this.geometry.capacity,
        length: this.geometry.length,
        dropped: this.geometry.dropped,
        samples: this.geometry.toArray().map((s) => detach(s)),
      },
      disarmed: this.disarmed,
    };
  }
}

function keyClass(key: unknown): 'printable' | 'named' | 'unknown' {
  if (typeof key !== 'string' || key.length === 0) return 'unknown';
  return key.length === 1 ? 'printable' : 'named';
}

function withholdRecord(rec: CaptureRecord): void {
  if (rec.payload) {
    rec.payload = null;
    rec.payloadWithheld = 'disarmed';
  }
}

/** Remove every retained payload from a snapshot in place. */
function withheld(p: Payload): Payload {
  return p.retained ? { retained: false, length: p.length, reason: 'disarmed' } : p;
}

/** Remove every retained payload from a snapshot in place: records, the
 *  textarea's value and text, the composition text, every DOM row, every
 *  viewport cell, the caret, and every nested frozen slot (Astra re-review
 *  item 1: rows, cells and the textarea text survived a disarm). */
export function withholdSnapshot(snapshot: PaneSnapshot): void {
  for (const rec of snapshot.log.history.records) withholdRecord(rec);
  if (snapshot.log.identity.armed) snapshot.log.identity.armed = null;
  if (snapshot.textarea.present) {
    snapshot.textarea.value = withheld(snapshot.textarea.value);
    snapshot.textarea.text = withheld(snapshot.textarea.text);
  }
  if (snapshot.compositionView.present) snapshot.compositionView.text = withheld(snapshot.compositionView.text);
  if (snapshot.rows.present) {
    snapshot.rows.container.text = withheld(snapshot.rows.container.text);
    for (const row of snapshot.rows.rows) row.text = withheld(row.text);
  }
  if (snapshot.cells.present) for (const row of snapshot.cells.rows) row.text = withheld(row.text);
  if (snapshot.caret.present) snapshot.caret.text = withheld(snapshot.caret.text);
  if (snapshot.composer.state === 'scanned') {
    /* A scanner reading that is a bare string projects to a payload at the
     * root, so the root is withheld too (fourth verdict, item 1). */
    if (isPayloadShaped(snapshot.composer.scan)) snapshot.composer = { state: 'scanned', scan: withheld(snapshot.composer.scan) };
    else withholdDeep(snapshot.composer.scan);
  }
  for (const slot of snapshot.frozen.slots) withholdSnapshot(slot.snapshot);
}

function isPayloadShaped(value: unknown): value is Payload {
  return isPlainObject(value) && typeof (value as { retained?: unknown }).retained === 'boolean'
    && typeof (value as { length?: unknown }).length === 'number';
}

/** Withhold every payload shaped value inside a projected structure, in place. */
function withholdDeep(value: unknown, depth = CAPTURE_DETACH_DEPTH): void {
  if (depth <= 0 || !value || typeof value !== 'object') return;
  const rec = value as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    const v = rec[key];
    if (isPayloadShaped(v)) rec[key] = withheld(v);
    else if (v && typeof v === 'object') withholdDeep(v, depth - 1);
  }
}

/** A scanner reading (or any plain structure) with every string turned into a
 *  payload of the capture: the characters while armed, the length otherwise
 *  (Astra third verdict, item 1: the scanner's shell, task and status strings
 *  are terminal content, not metadata). Numbers, booleans and nulls are kept;
 *  live objects are named by detach's own rule. */
export function payloadProjection(value: unknown, capture: PaneCapture, depth = CAPTURE_DETACH_DEPTH): unknown {
  if (typeof value === 'string') return capture.payload(value, CAPTURE_ROW_TEXT_CAP);
  if (value === null || typeof value !== 'object') return value;
  if (depth <= 0) return { unsupported: 'depth cap' };
  if (Array.isArray(value)) return value.map((v) => payloadProjection(v, capture, depth - 1));
  if (!isPlainObject(value)) return detach(value, depth);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) out[key] = payloadProjection((value as Record<string, unknown>)[key], capture, depth - 1);
  return out;
}

export interface CaptureLog {
  identity: CaptureIdentity;
  hooks: { parse: HookState; render: HookState; input: InputHookState };
  sequences: CaptureSequences;
  faults: CaptureFaults;
  writes: {
    lastCompleted: number;
    /** The retained ids, never more than `retainedCap` of them. */
    outstanding: number[];
    /** Every outstanding write, retained or not. */
    outstandingTotal: number;
    retainedCap: number;
    overflow: boolean;
  };
  lastParsedAt: number | null;
  lastRenderAt: number | null;
  lastRenderRange: { start: number; end: number } | null;
  history: { capacity: number; length: number; dropped: number; records: CaptureRecord[] };
  geometry: { capacity: number; length: number; dropped: number; samples: GeometrySample[] };
  disarmed: number;
}

/* ---------- the read only pane snapshot ---------- */

export interface ComputedFacts {
  display: string;
  visibility: string;
  opacity: string;
  transform: string;
  overflow: string;
  overflowX: string;
  overflowY: string;
  clipPath: string;
  position: string;
}

export interface ElementState {
  present: true;
  identity: ElementIdentity;
  /** The text's length always; its characters only while armed. */
  text: Payload;
  /** getBoundingClientRect, so transforms are included. */
  rect: Rect;
  /** The untransformed layout box. */
  layout: Rect;
  computed: ComputedFacts | null;
  /** The rect's intersection with the host's rect, and how much survives. */
  visible: { rect: Rect | null; fraction: number };
  zeroSize: boolean;
}

export interface AbsentElement {
  present: false;
  reason: string;
}

export interface TextareaState extends ElementState {
  value: Payload;
  selection: { start: number | null; end: number | null; direction: string | null };
  focused: boolean;
}

/** One ancestor's part in hiding or clipping an element. */
export interface AncestorClip {
  identity: ElementIdentity;
  /** What this ancestor does: a style that hides, an overflow that clips, or a
   *  clip-path that clips. */
  by: 'display' | 'visibility' | 'opacity' | 'overflow' | 'clip-path';
  value: string;
  /** The rect this ancestor confines its content to, when one is known. */
  clip: Rect | null;
  /** How much of the element survives that clip; null when unknown. */
  fraction: number | null;
}

export interface VisibilityVerdict {
  /** The one answer: hidden beats clipped beats visible; unproven when the
   *  engine laid nothing out. */
  state: 'hidden' | 'clipped' | 'visible' | 'unproven';
  /** Why, in one bounded sentence. */
  reason: string;
  /** Whether rects here mean anything: jsdom returns zeros for everything. */
  geometry: 'measured' | 'unproven';
  hidden: AncestorClip[];
  clipped: AncestorClip[];
  /** Geometry this reader cannot compute (an unparsed clip-path, a transform on
   *  the element or an ancestor): a verdict of visible is never given over it. */
  unsupported: string[];
  /** The rect that survives every known clip, and its fraction of the element. */
  effective: { rect: Rect | null; fraction: number | null };
  /** The nearest positioned ancestor and the terminal's screen, for a reader
   *  placing the element. */
  containing: { offsetParent: { identity: ElementIdentity; rect: Rect } | null; screen: Rect | null; host: Rect };
  /** The text's own client rects, when the engine gives them. */
  textRects: { supported: true; rects: Rect[]; truncated: boolean } | { supported: false; reason: string };
}

export interface CompositionViewState extends ElementState {
  /** xterm adds `active` while a composition is in progress. */
  active: boolean;
  /** One of the answers Astra named, sharpened by the review. */
  verdict: 'inactive' | 'active-empty' | 'active-hidden' | 'active-clipped' | 'active-visible' | 'active-unproven';
  visibility: VisibilityVerdict;
}

export interface CaptureSnapshotSource {
  capture: PaneCapture;
  host: HTMLElement;
  ptyId: string;
  /** DMUX's own drawn caret, the visible cursor mark. */
  caret?: HTMLElement | null;
  term: {
    cols: number;
    rows: number;
    buffer: {
      active: {
        type: string;
        cursorX: number;
        cursorY: number;
        baseY: number;
        viewportY: number;
        length: number;
        getLine?(y: number): { translateToString(trimRight?: boolean): string } | undefined;
      };
    };
  };
  veil?: Record<string, unknown>;
  /** The chrome scanner's own reading, when one exists. Opaque here. */
  composer?: unknown;
  /** The boot journal's last word for the pane, when the pane has one. */
  boot?: string | null;
}

function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function layoutOf(el: Element): Rect {
  const h = el as HTMLElement;
  return {
    left: h.offsetLeft ?? 0, top: h.offsetTop ?? 0,
    width: h.offsetWidth ?? 0, height: h.offsetHeight ?? 0,
  };
}

function zeroRect(r: Rect): boolean {
  return r.left === 0 && r.top === 0 && r.width === 0 && r.height === 0;
}

export function intersect(a: Rect, b: Rect): { rect: Rect | null; fraction: number } {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return { rect: null, fraction: 0 };
  const area = a.width * a.height;
  return {
    rect: { left, top, width, height },
    fraction: area > 0 ? (width * height) / area : 0,
  };
}

function computedOf(el: Element): ComputedFacts | null {
  const view = el.ownerDocument.defaultView;
  if (!view || typeof view.getComputedStyle !== 'function') return null;
  const s = view.getComputedStyle(el);
  const inline = (el as HTMLElement).style;
  /* jsdom computes little; an inline value is the honest fallback where the
   * computed one is empty. */
  const pick = (name: keyof CSSStyleDeclaration, fallback: string): string => {
    const c = s[name];
    if (typeof c === 'string' && c.length > 0) return cutLabel(c, 128);
    const i = inline ? inline[name] : undefined;
    return typeof i === 'string' && i.length > 0 ? cutLabel(i, 128) : fallback;
  };
  return {
    display: pick('display', ''),
    visibility: pick('visibility', ''),
    opacity: pick('opacity', ''),
    transform: pick('transform', ''),
    overflow: pick('overflow', ''),
    overflowX: pick('overflowX', ''),
    overflowY: pick('overflowY', ''),
    clipPath: pick('clipPath', ''),
    position: pick('position', ''),
  };
}

export function elementState(el: Element, hostRect: Rect, text: Payload): ElementState {
  const rect = rectOf(el);
  return {
    present: true,
    identity: identityOf(el) as ElementIdentity,
    text,
    rect,
    layout: layoutOf(el),
    computed: computedOf(el),
    visible: intersect(rect, hostRect),
    zeroSize: rect.width === 0 || rect.height === 0,
  };
}

/** Parse a computed `inset(t r b l)` clip-path with pixel or percent lengths
 *  into the rect it leaves of `box`. Anything else is null: unparsed, stated. */
/** Split an inset's components on whitespace AT THE TOP LEVEL only.
 *
 *  A plain `split` cuts `max(0px, 50%)` into two halves at the space inside
 *  its own parentheses, which is how the veil's computed clip stopped being
 *  readable. Depth counting keeps a function whole. */
function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let token = '';
  for (const ch of text.trim()) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (depth === 0 && /\s/.test(ch)) {
      if (token !== '') out.push(token);
      token = '';
      continue;
    }
    token += ch;
  }
  if (token !== '') out.push(token);
  return out;
}

/** One inset component as pixels along its own axis, or null where this reader
 *  will not claim to know.
 *
 *  IT UNDERSTANDS THE COMPUTED FORM, NOT ONLY THE AUTHORED ONE. The pane's veil
 *  is authored as `max(0px, calc(100% - var(--veil-vis, 100%)))`, and an engine
 *  hands back `max(0px, 50%)` with the variable substituted and the calc
 *  resolved. The old reader took only a bare length or percentage, so in a real
 *  engine the veil's clip was unparsable and every composition under a veiled
 *  pane read `unproven`. Measured in headless Chromium on 2026-09-08: computed
 *  `inset(0px 0px max(0px, 50%))`, which is the string this function now reads.
 *
 *  `max` and `min` are the whole of the arithmetic here on purpose. A `calc`
 *  the engine did not resolve, or any other function, still returns null and
 *  the caller still says unsupported, because guessing at CSS arithmetic in a
 *  diagnostic instrument is how it would come to lie about what he can see. */
function insetLength(token: string, size: number): number | null {
  const text = token.trim();
  const px = /^(-?[\d.]+)px$/.exec(text);
  if (px) return parseFloat(px[1]);
  const pct = /^(-?[\d.]+)%$/.exec(text);
  if (pct) return (parseFloat(pct[1]) / 100) * size;
  if (text === '0') return 0;
  const fn = /^(max|min)\((.*)\)$/.exec(text);
  if (fn) {
    const args = fn[2].split(',').map((part) => insetLength(part, size));
    if (args.length === 0 || args.some((v) => v === null)) return null;
    const numbers = args as number[];
    return fn[1] === 'max' ? Math.max(...numbers) : Math.min(...numbers);
  }
  return null;
}

export function insetClipRect(clipPath: string, box: Rect): Rect | null {
  const m = /^inset\((.*)\)$/.exec(clipPath.trim());
  if (!m) return null;
  const given = splitTopLevel(m[1]);
  const round = given.indexOf('round');
  const parts = (round === -1 ? given : given.slice(0, round));
  if (parts.length === 0 || parts.length > 4) return null;
  /* The CSS shorthand, expanded BEFORE a percent is resolved, because each
   * side resolves against its own axis. */
  const [pt, pr = pt, pb = pt, pl = pr] = parts;
  const sides = [pt, pr, pb, pl];
  const values: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const size = i % 2 === 0 ? box.height : box.width;
    const value = insetLength(sides[i], size);
    if (value === null) return null;
    values.push(value);
  }
  const [t, r, b, l] = values;
  return { left: box.left + l, top: box.top + t, width: Math.max(0, box.width - l - r), height: Math.max(0, box.height - t - b) };
}

/** The veil's own clip line, from the host's applied `--veil-vis` when the
 *  computed clip-path cannot be parsed: the css at TerminalPane.module.css
 *  clips the host to `inset(0 0 max(0px, 100% - vis) 0)`. */
function veilClipRect(host: HTMLElement, hostRect: Rect, clipPath: string): Rect | null {
  /* ONLY THE VEIL'S OWN EXPRESSION, MATCHED WHOLE.
   *
   * The authored clip is exactly
   *   inset(0 0 max(0px, calc(100% - var(--veil-vis, 100%))) 0)
   * (TerminalPane.module.css line 313), and this borrow exists because jsdom
   * hands back the AUTHORED value with the variable unresolved, so nothing can
   * compute it from the string alone. A real engine returns the COMPUTED value
   * with the variable already substituted, which the inset parser handles, so
   * this path does not fire there at all.
   *
   * IT USED TO MATCH A PREFIX, `^inset\([^)]*var\(--veil-vis`, and Astra's
   * VERDICT-5 item 2 walked straight through it: `inset(calc(var(--veil-vis) *
   * 0 + 100%) 0 0 0)` has that prefix, removes the WHOLE HEIGHT by putting
   * 100% in the top inset, and was answered `visible`. A guard that admits a
   * family and then computes as if it had one member is worse than no guard,
   * because it reports confidently. So the whole expression is matched, with
   * whitespace free and the variable's fallback optional, and anything else on
   * the host stays unsupported and reads as unproven. */
  const VEIL_CLIP =
    /^inset\(\s*0\s+0\s+max\(\s*0px\s*,\s*calc\(\s*100%\s*-\s*var\(\s*--veil-vis\s*(?:,[^)]*)?\)\s*\)\s*\)\s+0\s*\)$/;
  if (!VEIL_CLIP.test(clipPath.trim())) return null;
  const vis = host.style.getPropertyValue('--veil-vis').trim();
  const pct = /^([\d.]+)%$/.exec(vis);
  if (!pct) return null;
  const fraction = Math.min(1, Math.max(0, parseFloat(pct[1]) / 100));
  return { ...hostRect, height: hostRect.height * fraction };
}

/** THE VISIBILITY VERDICT (verdict item 5). Hidden facts come from computed
 *  style on the element and every ancestor to the document; clip facts from
 *  every ancestor whose overflow is not visible and from any clip-path,
 *  including the host's veil clip. Geometry is only trusted when the engine
 *  laid something out; jsdom's zero rects are reported as unproven. */
export function visibilityOf(el: Element, host: HTMLElement): VisibilityVerdict {
  const rect = rectOf(el);
  const hostRect = rectOf(host);
  const hidden: AncestorClip[] = [];
  const clipped: AncestorClip[] = [];
  const unsupported: string[] = [];
  const geometry: VisibilityVerdict['geometry'] = zeroRect(rect) && zeroRect(hostRect) ? 'unproven' : 'measured';
  let effective: Rect | null = rect;
  let effectiveFraction: number | null = geometry === 'measured' ? 1 : null;
  const narrow = (clip: Rect | null): { clip: Rect | null; fraction: number | null } => {
    if (!clip || geometry !== 'measured') return { clip, fraction: null };
    const hit = intersect(rect, clip);
    if (effective) {
      const both = intersect(effective, clip);
      effective = both.rect;
    }
    effectiveFraction = effective ? intersect(rect, effective).fraction : 0;
    return { clip, fraction: hit.fraction };
  };
  let node: Element | null = el;
  /* Up to and including the document element: a transform or clip on the
   * root moves the pixels as surely as one on the host. */
  while (node) {
    const facts = computedOf(node);
    const identity = identityOf(node) as ElementIdentity;
    if (facts) {
      if (facts.display === 'none') hidden.push({ identity, by: 'display', value: facts.display, clip: null, fraction: null });
      if (facts.visibility === 'hidden' || facts.visibility === 'collapse') {
        hidden.push({ identity, by: 'visibility', value: facts.visibility, clip: null, fraction: null });
      }
      if (facts.opacity !== '' && Number(facts.opacity) === 0) {
        hidden.push({ identity, by: 'opacity', value: facts.opacity, clip: null, fraction: null });
      }
      if (node !== el) {
        const clips = [facts.overflow, facts.overflowX, facts.overflowY].some((v) => v !== '' && v !== 'visible');
        if (clips) {
          const box = rectOf(node);
          const { clip, fraction } = narrow(box);
          clipped.push({ identity, by: 'overflow', value: cutLabel(`${facts.overflow}|${facts.overflowX}|${facts.overflowY}`), clip, fraction });
        }
      }
      const tag = `${identity.tag}${identity.classList.length ? '.' + identity.classList[0] : ''}`;
      if (facts.transform !== '' && facts.transform !== 'none') {
        /* A transform moves pixels the rect arithmetic below knows nothing
         * about (Astra re-review item 5: insets applied to a scaled rect). */
        unsupported.push(`transform ${cutLabel(facts.transform, 48)} on ${tag}`);
      }
      if (facts.clipPath !== '' && facts.clipPath !== 'none') {
        const box = rectOf(node);
        let clip = insetClipRect(facts.clipPath, box);
        if (!clip && node === host) clip = veilClipRect(host, box, facts.clipPath);
        if (!clip) unsupported.push(`clip-path ${cutLabel(facts.clipPath, 48)} on ${tag}`);
        const { fraction } = narrow(clip);
        clipped.push({ identity, by: 'clip-path', value: facts.clipPath, clip, fraction });
      }
    }
    node = node.parentElement;
  }
  const textRects = textRectsOf(el);
  const offsetParent = (el as HTMLElement).offsetParent;
  const screen = host.querySelector<HTMLElement>('.xterm-screen');
  const containing: VisibilityVerdict['containing'] = {
    offsetParent: offsetParent ? { identity: identityOf(offsetParent) as ElementIdentity, rect: rectOf(offsetParent) } : null,
    screen: screen ? rectOf(screen) : null,
    host: hostRect,
  };
  const geometricallyClipped = clipped.some((c) => c.fraction !== null && c.fraction < 0.999)
    || (geometry === 'measured' && (rect.width === 0 || rect.height === 0));
  let state: VisibilityVerdict['state'];
  let reason: string;
  if (hidden.length > 0) {
    state = 'hidden';
    reason = `${hidden[0].by} ${hidden[0].value} on ${hidden[0].identity.tag}${hidden[0].identity.classList.length ? '.' + hidden[0].identity.classList[0] : ''}`;
  } else if (geometry === 'unproven') {
    state = 'unproven';
    reason = 'the engine laid nothing out; every rect is zero';
  } else if (geometricallyClipped) {
    state = 'clipped';
    const by = clipped.find((c) => c.fraction !== null && c.fraction < 0.999);
    reason = by
      ? `${by.by} on ${by.identity.tag}${by.identity.classList.length ? '.' + by.identity.classList[0] : ''} leaves ${Math.round((by.fraction ?? 0) * 100)} percent`
      : 'the element has a zero sized rect';
  } else if (unsupported.length > 0) {
    /* NOT VISIBLE BY DEFAULT: a clip this reader cannot parse or a transform
     * it cannot apply may remove every pixel, so the answer is unproven. */
    state = 'unproven';
    reason = `cannot judge ${unsupported[0]}`;
  } else {
    state = 'visible';
    reason = 'no hiding style and every known clip leaves the whole rect';
  }
  return {
    state, reason: cutLabel(reason, CAPTURE_ERROR_CAP), geometry, hidden, clipped, unsupported,
    effective: { rect: effective, fraction: effectiveFraction },
    containing, textRects,
  };
}

function textRectsOf(el: Element): VisibilityVerdict['textRects'] {
  const doc = el.ownerDocument;
  if (typeof doc.createRange !== 'function') return { supported: false, reason: 'no Range in this engine' };
  try {
    const range = doc.createRange();
    range.selectNodeContents(el);
    const fn = (range as Range & { getClientRects?: () => DOMRectList }).getClientRects;
    if (typeof fn !== 'function') return { supported: false, reason: 'Range.getClientRects is not implemented here' };
    const list = Array.from(fn.call(range) as ArrayLike<DOMRect>);
    const rects = list.slice(0, 32).map((r) => ({ left: r.left, top: r.top, width: r.width, height: r.height }));
    if (rects.length > 0 && rects.every(zeroRect)) return { supported: false, reason: 'Range.getClientRects returned only zero rects' };
    return { supported: true, rects, truncated: list.length > 32 };
  } catch (err) {
    return { supported: false, reason: cutLabel(errorWord(err), CAPTURE_ERROR_CAP) };
  }
}

function textareaState(src: CaptureSnapshotSource, hostRect: Rect): TextareaState | AbsentElement {
  const host = src.host;
  const el = host.querySelector<HTMLTextAreaElement>('textarea.xterm-helper-textarea')
    ?? host.querySelector<HTMLTextAreaElement>('textarea');
  if (!el) return { present: false, reason: 'no textarea under the host' };
  return {
    ...elementState(el, hostRect, src.capture.payload(el.textContent ?? '')),
    value: src.capture.payload(el.value),
    selection: { start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection },
    focused: el.ownerDocument.activeElement === el,
  };
}

function compositionState(src: CaptureSnapshotSource, hostRect: Rect): CompositionViewState | AbsentElement {
  const host = src.host;
  const el = host.querySelector<HTMLElement>('.composition-view');
  if (!el) return { present: false, reason: 'no .composition-view under the host' };
  const state = elementState(el, hostRect, src.capture.payload(el.textContent ?? ''));
  const active = el.classList.contains('active');
  const visibility = visibilityOf(el, host);
  let verdict: CompositionViewState['verdict'] = 'inactive';
  if (active) {
    if (state.text.length === 0) verdict = 'active-empty';
    else if (visibility.state === 'hidden') verdict = 'active-hidden';
    else if (visibility.state === 'unproven') verdict = 'active-unproven';
    else if (visibility.state === 'clipped') verdict = 'active-clipped';
    else verdict = 'active-visible';
  }
  return { ...state, active, verdict, visibility };
}

interface RowsState {
  present: true;
  container: ElementState;
  count: number;
  /** Rows copied; the count above says how many the DOM had. */
  copied: number;
  truncated: boolean;
  /** Text is a payload: the characters only while armed, the length always. */
  rows: { index: number; text: Payload; rect: Rect; visible: number }[];
}

function rowsState(src: CaptureSnapshotSource, hostRect: Rect): RowsState | AbsentElement {
  const host = src.host;
  const el = host.querySelector<HTMLElement>('.xterm-rows');
  if (!el) return { present: false, reason: 'no .xterm-rows under the host (webgl renderer or not opened)' };
  const children = Array.from(el.children);
  const rows = children.slice(0, CAPTURE_DOM_ROWS_CAP).map((row, index) => {
    const rect = rectOf(row);
    return {
      index,
      text: src.capture.payload(row.textContent ?? '', CAPTURE_ROW_TEXT_CAP),
      rect,
      visible: intersect(rect, hostRect).fraction,
    };
  });
  return {
    present: true,
    container: elementState(el, hostRect, { retained: false, length: 0, reason: 'not armed' }),
    count: children.length,
    copied: rows.length,
    truncated: children.length > rows.length,
    rows,
  };
}

interface ViewportCells {
  present: true;
  /** The viewport's first buffer line, and how many lines were copied. */
  from: number;
  copied: number;
  truncated: boolean;
  rows: { index: number; line: number; text: Payload }[];
}

function viewportCells(src: CaptureSnapshotSource): ViewportCells | { present: false; reason: string } {
  const buf = src.term.buffer.active;
  if (typeof buf.getLine !== 'function') return { present: false, reason: 'the buffer exposes no getLine' };
  const want = Math.max(0, src.term.rows);
  const copy = Math.min(want, CAPTURE_VIEWPORT_ROWS_CAP);
  const rows: ViewportCells['rows'] = [];
  for (let i = 0; i < copy; i += 1) {
    const line = buf.viewportY + i;
    const got = buf.getLine(line);
    rows.push({ index: i, line, text: src.capture.payload(got ? got.translateToString(true) : '', CAPTURE_ROW_TEXT_CAP) });
  }
  return { present: true, from: buf.viewportY, copied: copy, truncated: want > copy, rows };
}

type Mismatch =
  | { compared: number; differing: number[]; inconsistent: string | null; withheld: boolean }
  | { unsupported: string };

/** The buffer against the DOM, row by row on the rows both hold. A count that
 *  disagrees with the grid is an inconsistency named, never a silent zero. */
function mismatchOf(cells: ViewportCells | { present: false; reason: string }, rows: RowsState | AbsentElement, termRows: number): Mismatch {
  if (!cells.present) return { unsupported: `no viewport cells: ${cells.reason}` };
  if (!rows.present) return { unsupported: `no DOM rows: ${rows.reason}` };
  const n = Math.min(cells.rows.length, rows.rows.length);
  const differing: number[] = [];
  let withheld = false;
  for (let i = 0; i < n; i += 1) {
    const a = cells.rows[i].text;
    const b = rows.rows[i].text;
    if (!a.retained || !b.retained) { withheld = true; continue; }
    if (a.truncated || b.truncated) continue;
    if (a.text.replace(/\s+$/, '') !== b.text.replace(/[\s ]+$/, '')) differing.push(i);
  }
  let inconsistent: string | null = null;
  if (rows.count !== termRows) inconsistent = `DOM has ${rows.count} rows, the grid has ${termRows}`;
  return { compared: withheld ? 0 : n, differing: differing.slice(0, 64), inconsistent, withheld };
}

interface CursorState {
  buffer: { type: string; cursorX: number; cursorY: number; baseY: number; viewportY: number; length: number; cols: number; rows: number };
  /** The viewport row the cursor stands on, or null when scrolled away. */
  screenRow: number | null;
  cell: { width: number; height: number; source: 'screen' | 'rows' } | { source: 'unavailable'; reason: string };
  /** Where the cursor cell is on the page. */
  rect: Rect | null;
  rectSource: 'dom-row' | 'screen-cell' | 'unavailable';
  reason: string | null;
}

function scalar(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** THE DETACHED BUFFER READING (verdict item 2). xterm's BufferApiView keeps
 *  its coordinates as prototype getters and its private buffer as an own
 *  field, so a spread copies the live buffer and none of the numbers. Each
 *  public scalar is read by name here and nothing else is touched. */
export function bufferScalars(src: CaptureSnapshotSource): CursorState['buffer'] {
  const buf = src.term.buffer.active;
  return {
    type: cutLabel(buf.type),
    cursorX: scalar(buf.cursorX, 0),
    cursorY: scalar(buf.cursorY, 0),
    baseY: scalar(buf.baseY, 0),
    viewportY: scalar(buf.viewportY, 0),
    length: scalar(buf.length, 0),
    cols: scalar(src.term.cols, 0),
    rows: scalar(src.term.rows, 0),
  };
}

function cursorState(src: CaptureSnapshotSource, rows: RowsState | AbsentElement): CursorState {
  const buffer = bufferScalars(src);
  const screenRow = buffer.baseY + buffer.cursorY - buffer.viewportY;
  const onScreen = screenRow >= 0 && screenRow < buffer.rows;
  const screen = src.host.querySelector<HTMLElement>('.xterm-screen');
  let cell: CursorState['cell'] = { source: 'unavailable', reason: 'no .xterm-screen and no rows to measure' };
  if (screen && buffer.cols > 0 && buffer.rows > 0) {
    const w = parseFloat(screen.style.width);
    const h = parseFloat(screen.style.height);
    if (w > 0 && h > 0) cell = { width: w / buffer.cols, height: h / buffer.rows, source: 'screen' };
  }
  if (cell.source === 'unavailable' && rows.present && rows.copied > 0 && buffer.cols > 0) {
    const first = rows.rows[0];
    if (first.rect.width > 0 && first.rect.height > 0) {
      cell = { width: first.rect.width / buffer.cols, height: first.rect.height, source: 'rows' };
    }
  }
  if (!onScreen) {
    return { buffer, screenRow: null, cell, rect: null, rectSource: 'unavailable', reason: 'cursor row is outside the viewport' };
  }
  if (cell.source === 'unavailable') {
    return { buffer, screenRow, cell, rect: null, rectSource: 'unavailable', reason: cell.reason };
  }
  const domRow = rows.present ? rows.rows[screenRow] : undefined;
  if (domRow && domRow.rect.width > 0) {
    return {
      buffer, screenRow, cell,
      rect: { left: domRow.rect.left + buffer.cursorX * cell.width, top: domRow.rect.top, width: cell.width, height: domRow.rect.height },
      rectSource: 'dom-row', reason: null,
    };
  }
  if (screen) {
    const s = rectOf(screen);
    return {
      buffer, screenRow, cell,
      rect: { left: s.left + buffer.cursorX * cell.width, top: s.top + screenRow * cell.height, width: cell.width, height: cell.height },
      rectSource: 'screen-cell', reason: null,
    };
  }
  return { buffer, screenRow, cell, rect: null, rectSource: 'unavailable', reason: 'no element to anchor the cell on' };
}

function offset(a: Rect | null, b: Rect | null): { dx: number; dy: number } | { unavailable: string } {
  if (!a) return { unavailable: 'first rect unavailable' };
  if (!b) return { unavailable: 'second rect unavailable' };
  return { dx: a.left - b.left, dy: a.top - b.top };
}

export interface PaneSnapshot {
  schema: string;
  takenAt: number;
  takenWall: string;
  ptyId: string;
  userAgent: string | null;
  /** The boot journal's last word for this pane, or why there is none. */
  boot: { word: string | null; reason: string | null };
  log: CaptureLog;
  document: {
    hidden: boolean | null;
    visibilityState: string | null;
    hasFocus: boolean | null;
    activeElement: ElementIdentity | null;
    activeInsideHost: boolean;
  };
  host: { rect: Rect; layout: Rect; veilShift: string | null; veilVisible: string | null; computed: ComputedFacts | null };
  textarea: TextareaState | AbsentElement;
  compositionView: CompositionViewState | AbsentElement;
  rows: RowsState | AbsentElement;
  /** The visible rows' text from the buffer, so buffer and DOM can be compared. */
  cells: ViewportCells | { present: false; reason: string };
  mismatch: Mismatch;
  cursor: CursorState;
  caret: ElementState | AbsentElement;
  /** Composition position against the cursor cell and against DMUX's caret. */
  comparison: {
    compositionMinusCursor: { dx: number; dy: number } | { unavailable: string };
    compositionMinusCaret: { dx: number; dy: number } | { unavailable: string };
    caretMinusCursor: { dx: number; dy: number } | { unavailable: string };
  };
  /** The scanner's reading when one exists. Its absence is a stated answer,
   *  not a zero: a composer anchor this app has not proven is 'unproven'. */
  composer: { state: 'scanned'; scan: unknown } | { state: 'unproven'; reason: string };
  veil: Record<string, unknown> | null;
  /** Frozen evidence, copied so a reader cannot rewrite it through here. */
  frozen: { capacity: number; length: number; dropped: number; slots: FrozenSlot[]; nested: boolean };
  /** WHICH PROCESSES THIS CAME FROM (Astra A4, completion 3). Filled on the
   *  WRITE path only, because it costs a round trip to the core and a read
   *  must stay free. Absent where nothing was asked; a stated reason where it
   *  was asked and did not answer, so a reader can tell those two apart. */
  process: ProcessIdentity | { unavailable: string } | null;
  /** THE LAST BRACKET TAKEN OVER THIS PANE, and what its camera actually did.
   *
   *  Astra VERDICT-5 item 6: the bracket returned its evidence to its caller
   *  and nowhere else, the caller discarded it, and so an exit 0 over an empty
   *  file travelled with an apparently successful save and no warning anywhere
   *  in the export. The two frozen states were kept, because they are slots
   *  and slots are exported; the picture, and every way the picture could
   *  fail, were not.
   *
   *  Null where no bracket has been taken over this pane in this run. */
  bracket: BracketRecord | null;
  /** Set by the exporter when it had to trim to fit the budget. */
  export: { budget: number; bytes: number; trimmed: string[]; overBudget: boolean } | null;
  /** Everything a reader must know is missing before trusting the rest. */
  incomplete: string[];
}

export interface ReadSnapshotOptions {
  /** Carry the frozen slots; off when the snapshot is itself being frozen. */
  includeFrozen?: boolean;
}

export function readPaneSnapshot(src: CaptureSnapshotSource, opts: ReadSnapshotOptions = {}): PaneSnapshot {
  const doc = src.host.ownerDocument;
  const hostRect = rectOf(src.host);
  const incomplete: string[] = [];
  const textarea = textareaState(src, hostRect);
  const compositionView = compositionState(src, hostRect);
  const rows = rowsState(src, hostRect);
  const cells = viewportCells(src);
  const cursor = cursorState(src, rows);
  const mismatch = mismatchOf(cells, rows, cursor.buffer.rows);
  const caretEl = src.caret ?? null;
  const caret: ElementState | AbsentElement = caretEl && caretEl.isConnected
    ? elementState(caretEl, hostRect, { retained: false, length: 0, reason: 'not armed' })
    : { present: false, reason: caretEl ? 'caret element is not in the document' : 'no caret element given' };
  const log = src.capture.read();
  if (log.hooks.parse !== 'installed') incomplete.push(`parse hook ${log.hooks.parse}`);
  if (log.hooks.render !== 'installed') incomplete.push(`render hook ${log.hooks.render}`);
  if (log.hooks.input.state !== 'attached') incomplete.push(`input listeners ${log.hooks.input.state}${log.hooks.input.reason ? ` (${log.hooks.input.reason})` : ''}`);
  else if (log.hooks.input.writesBefore > 0) incomplete.push(`input listeners attached after ${log.hooks.input.writesBefore} writes`);
  if (log.history.dropped > 0) incomplete.push(`${log.history.dropped} records overwritten`);
  if (log.faults.count > 0) incomplete.push(`${log.faults.count} observer faults, last at ${log.faults.lastSeam}: ${log.faults.lastError?.text ?? ''}`);
  if (log.writes.overflow) incomplete.push(`outstanding write ids past ${log.writes.retainedCap} not retained`);
  if (!log.identity.armed) incomplete.push('payloads withheld (not armed)');
  if (!textarea.present) incomplete.push('textarea absent');
  if (!rows.present) incomplete.push('DOM rows absent');
  else if (rows.truncated) incomplete.push(`DOM rows cut at ${CAPTURE_DOM_ROWS_CAP} of ${rows.count}`);
  if (!cells.present) incomplete.push(`viewport cells unsupported: ${cells.reason}`);
  else if (cells.truncated) incomplete.push(`viewport cells cut at ${CAPTURE_VIEWPORT_ROWS_CAP}`);
  if ('unsupported' in mismatch) incomplete.push(`buffer against DOM ${mismatch.unsupported}`);
  else {
    if (mismatch.withheld) incomplete.push('buffer against DOM text withheld (not armed)');
    if (mismatch.inconsistent) incomplete.push(`inconsistent: ${mismatch.inconsistent}`);
  }
  if (!cursor.rect) incomplete.push(`cursor rect ${cursor.reason ?? 'unavailable'}`);
  if (compositionView.present && compositionView.visibility.geometry === 'unproven') incomplete.push('composition geometry unproven');
  const compRect = compositionView.present ? compositionView.rect : null;
  const caretRect = caret.present ? caret.rect : null;
  const activeElement = doc.activeElement;
  const includeFrozen = opts.includeFrozen !== false;
  const frozenSlots = includeFrozen ? src.capture.frozen.toArray().map((s) => detach(s)) : [];
  return {
    schema: PANE_CAPTURE_SCHEMA,
    takenAt: src.capture.now(),
    takenWall: new Date().toISOString(),
    ptyId: src.ptyId,
    userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
    boot: src.boot === undefined
      ? { word: null, reason: 'no boot record given for this pane' }
      : { word: src.boot === null ? null : cutLabel(src.boot, CAPTURE_ERROR_CAP), reason: src.boot === null ? 'the pane has no boot word' : null },
    log,
    document: {
      hidden: typeof doc.hidden === 'boolean' ? doc.hidden : null,
      visibilityState: doc.visibilityState ?? null,
      hasFocus: typeof doc.hasFocus === 'function' ? doc.hasFocus() : null,
      activeElement: identityOf(activeElement),
      activeInsideHost: activeElement ? src.host.contains(activeElement) : false,
    },
    host: {
      rect: hostRect,
      layout: layoutOf(src.host),
      veilShift: src.host.style.getPropertyValue('--veil-shift') || null,
      veilVisible: src.host.style.getPropertyValue('--veil-vis') || null,
      computed: computedOf(src.host),
    },
    textarea,
    compositionView,
    rows,
    cells,
    mismatch,
    cursor,
    caret,
    comparison: {
      compositionMinusCursor: offset(compRect, cursor.rect),
      compositionMinusCaret: offset(compRect, caretRect),
      caretMinusCursor: offset(caretRect, cursor.rect),
    },
    composer: src.composer === undefined || src.composer === null
      ? { state: 'unproven', reason: 'no scanner reading for this pane' }
      : { state: 'scanned', scan: payloadProjection(src.composer, src.capture) },
    veil: src.veil ? detach(src.veil) : null,
    frozen: {
      capacity: src.capture.frozen.capacity,
      length: src.capture.frozen.length,
      dropped: src.capture.frozen.dropped,
      slots: frozenSlots,
      nested: includeFrozen,
    },
    /* NOTHING WAS ASKED ON A READ. The write path fills this; a read that
       claimed a process identity it never fetched would be the instrument
       inventing its own provenance. */
    process: null,
    /* THE SAME RULE AS `process` ABOVE: a read claims nothing. The write path
       attaches the bracket this pane actually had, if it had one. */
    bracket: null,
    export: null,
    incomplete,
  };
}

/** A geometry sample off the live DOM, cheap enough for a slow timer. */
export function sampleGeometry(src: CaptureSnapshotSource, trigger: GeometrySample['trigger']): Omit<GeometrySample, 'seq'> {
  const host = src.host;
  const hostRect = rectOf(host);
  const comp = host.querySelector<HTMLElement>('.composition-view');
  const textarea = host.querySelector<HTMLTextAreaElement>('textarea');
  const rows = rowsState(src, hostRect);
  const cursor = cursorState(src, rows);
  let composition: GeometrySample['composition'] = null;
  if (comp) {
    const v = visibilityOf(comp, host);
    composition = { present: true, active: comp.classList.contains('active'), verdict: v.state, rect: rectOf(comp) };
  }
  return {
    at: src.capture.now(),
    trigger,
    composition,
    cursor: { rect: cursor.rect, screenRow: cursor.screenRow },
    textarea: textarea
      ? { rect: rectOf(textarea), focused: textarea.ownerDocument.activeElement === textarea, valueLength: textarea.value.length }
      : null,
    host: hostRect,
  };
}

/* ---------- the export budget ---------- */

function byteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return text.length;
}

export interface SnapshotExport {
  json: string;
  bytes: number;
  budget: number;
  trimmed: string[];
  overBudget: boolean;
}

/** Serialise one snapshot within a byte budget, trimming the largest optional
 *  parts first and naming every cut on the snapshot itself. Never silent:
 *  a snapshot that cannot fit says `overBudget`. */
export function exportPaneSnapshot(snapshot: PaneSnapshot, budget = CAPTURE_EXPORT_BUDGET): SnapshotExport {
  const trimmed: string[] = [];
  const size = (): { json: string; bytes: number } => {
    snapshot.export = { budget, bytes: 0, trimmed: [...trimmed], overBudget: false };
    const json = JSON.stringify(snapshot);
    return { json, bytes: byteLength(json) };
  };
  let out = size();
  const steps: (() => boolean)[] = [
    () => {
      if (snapshot.frozen.slots.length === 0) return false;
      trimmed.push(`frozen slots dropped (${snapshot.frozen.slots.length})`);
      snapshot.frozen = { ...snapshot.frozen, slots: [], nested: false };
      return true;
    },
    () => {
      if (!snapshot.cells.present || snapshot.cells.rows.length === 0) return false;
      trimmed.push(`viewport cells dropped (${snapshot.cells.rows.length})`);
      snapshot.cells = { present: false, reason: 'dropped to fit the export budget' };
      return true;
    },
    () => {
      const g = snapshot.log.geometry;
      if (g.samples.length === 0) return false;
      trimmed.push(`geometry samples dropped (${g.samples.length})`);
      snapshot.log.geometry = { ...g, samples: [] };
      return true;
    },
    () => {
      const h = snapshot.log.history;
      if (h.records.length <= 1) return false;
      const keep = Math.floor(h.records.length / 2);
      trimmed.push(`history cut to newest ${keep} of ${h.records.length}`);
      snapshot.log.history = { ...h, records: h.records.slice(h.records.length - keep) };
      return true;
    },
    () => {
      if (!snapshot.rows.present || snapshot.rows.rows.length === 0) return false;
      trimmed.push(`DOM rows dropped (${snapshot.rows.rows.length})`);
      snapshot.rows = { present: false, reason: 'dropped to fit the export budget' };
      return true;
    },
    () => {
      if (snapshot.composer.state !== 'scanned') return false;
      trimmed.push('scanner reading dropped');
      snapshot.composer = { state: 'unproven', reason: 'dropped to fit the export budget' };
      return true;
    },
  ];
  let step = 0;
  while (out.bytes > budget && step < steps.length) {
    if (!steps[step]()) { step += 1; continue; }
    /* The history halves repeatedly; every other step runs once. */
    if (step !== 3) step += 1;
    out = size();
  }
  const overBudget = out.bytes > budget;
  for (const cut of trimmed) snapshot.incomplete.push(`export: ${cut}`);
  if (overBudget) snapshot.incomplete.push(`export: still ${out.bytes} bytes over a ${budget} byte budget`);
  /* The byte count rides inside the JSON it counts, so it settles in at most
   * a few passes (a digit more or fewer each time). */
  let bytes = out.bytes;
  let json = '';
  for (let pass = 0; pass < 4; pass += 1) {
    snapshot.export = { budget, bytes, trimmed: [...trimmed], overBudget };
    json = JSON.stringify(snapshot);
    const measured = byteLength(json);
    if (measured === bytes) break;
    bytes = measured;
  }
  /* THE FINAL BYTES ARE THE ONES THAT COUNT (Astra re-review item 4): the
   * metadata added above can carry the document over the line after the
   * trims were judged, so the serialized result is measured once more and an
   * over budget document is replaced by a bounded incomplete result that
   * says what it is. */
  if (bytes > budget) {
    trimmed.push('document replaced by a bounded incomplete result');
    const bounded = {
      schema: snapshot.schema,
      takenAt: snapshot.takenAt,
      takenWall: snapshot.takenWall,
      ptyId: snapshot.ptyId,
      identity: { id: snapshot.log.identity.id, generation: snapshot.log.identity.generation },
      export: { budget, bytes, trimmed: [...trimmed], overBudget: true },
      incomplete: snapshot.incomplete.slice(-6).map((line) => cutLabel(line, CAPTURE_ERROR_CAP)),
    };
    let measured = 0;
    for (let pass = 0; pass < 4; pass += 1) {
      bounded.export = { budget, bytes: measured, trimmed: [...trimmed], overBudget: true };
      json = JSON.stringify(bounded);
      const again = byteLength(json);
      if (again === measured) break;
      measured = again;
    }
    if (measured > budget) {
      /* A budget too small for even the bounded result is refused outright:
       * nothing is written, and the caller is told why. */
      trimmed.push(`refused: a ${budget} byte budget is under the ${measured} byte minimal result`);
      return { json: '', bytes: 0, budget, trimmed, overBudget: true };
    }
    return { json, bytes: measured, budget, trimmed, overBudget: true };
  }
  return { json, bytes, budget, trimmed, overBudget };
}

/* ---------- the door ---------- */

export interface PaneCaptureDoor {
  /** Read a durable lifecycle receipt without requiring a live pane. */
  lifecycleReceipt(name: string, event: 'create' | 'destroy'): Promise<LifecycleReceipt>;
  /** Every pane the instrument can read, by PTY id, with its capture id. */
  list(): { ptyId: string; captureId: string; focused: boolean; armed: boolean }[];
  /** The snapshot of one pane: by PTY id, by capture id, or the focused pane. */
  read(selector?: string): PaneSnapshot | { error: string; available: { ptyId: string; captureId: string }[] };
  /** The same snapshot written as budgeted JSON into the app data folder.
   *  Resolves to the path, or rejects with the reason. */
  write(selector?: string): Promise<string>;
  /** Turn payload retention and geometry sampling on for ONE pane. Any other
   *  armed pane is disarmed first. Returns the token; throws on no such pane. */
  arm(selector: string, reason?: string): string;
  /** Turn it off and withhold every retained payload at once. */
  disarm(): void;
  /** Which pane is armed, if any. */
  armed(): { ptyId: string; captureId: string; token: string } | null;
  /** Copy this pane's current history and snapshot into a slot later events
   *  cannot rewrite, under the caller's label (a walk step names the
   *  screenshot it took here; nothing here takes one). */
  freeze(selector: string, label?: string): FrozenSlot | { error: string };
  /** THE STATE, SCREENSHOT, STATE BRACKET (Astra A4, completion 2).
   *
   *  Freeze, photograph, freeze, all three under one label, so the picture has
   *  a state on each side of it and a reader can tell what the act itself
   *  changed. Astra's constraint is that the bracket is PASSIVE: no forced
   *  repaint, no resize, no focus restoration and no injected input. Nothing
   *  here does any of those, and a focus change caused by the camera would show
   *  as a difference between the two states rather than being hidden.
   *
   *  The shot is corroboration and never the reading. A door with no camera, or
   *  a camera that refuses, still returns both states with the reason in place
   *  of the picture. */
  bracket(selector: string, label?: string): Promise<{
    before: FrozenSlot | { error: string };
    shot: Shot | { unavailable: string };
    after: FrozenSlot | { error: string };
  }>;
}

export interface CaptureDoorOptions {
  sources: () => CaptureSnapshotSource[];
  writeFile?: (snapshot: PaneSnapshot) => Promise<string>;
  /** WHERE THE PROCESS IDENTITY COMES FROM (Astra A4, completion 3). A seam
   *  rather than a call, so this module never reaches for the core itself and
   *  stays testable without one. The app supplies it at the install site; a
   *  door installed without it writes a snapshot that says nothing was asked,
   *  which is the honest answer for a build that cannot ask. */
  processIdentity?: (ptyId: string) => Promise<ProcessIdentity>;
  /** WHERE THE VISUAL SAMPLE COMES FROM (Astra A4, completion 2), on the same
   *  seam and for the same reason. It photographs DMUX's own window and never
   *  the screen; see src-tauri/src/paneshot.rs. A door without it brackets the
   *  state alone and says there was no camera, which is a bracket worth having:
   *  the two states are the reading, and the picture is corroboration. */
  screenshot?: (name: string) => Promise<Shot>;
  target?: Window | (Record<string, unknown> & object);
  /** The slow sampler's period while armed. */
  intervalMs?: number;
}

function pickSource(sources: CaptureSnapshotSource[], selector: string | undefined): CaptureSnapshotSource | null {
  if (selector) {
    return sources.find((s) => s.ptyId === selector || s.capture.identity.id === selector) ?? null;
  }
  const active = typeof document === 'undefined' ? null : document.activeElement;
  const focused = active ? sources.find((s) => s.host.contains(active)) : undefined;
  if (focused) return focused;
  return sources.length === 1 ? sources[0] : null;
}

export function writePaneSnapshotFile(snapshot: PaneSnapshot): Promise<string> {
  return (async () => {
    const name = `pane-capture-${snapshot.log.identity.id}-${Date.now().toString(36)}.json`;
    const path = await join(await appDataDir(), name);
    await writeTextFile(path, exportPaneSnapshot(snapshot).json);
    return path;
  })();
}

/** Hang the door on `window` (or the given target). Returns the door and a
 *  remover. Reading never mutates a pane; arming only changes what the
 *  instrument keeps. */


let installedDoor: PaneCaptureDoor | null = null;

/** The installed door, or null where none is. */
export function paneCaptureDoor(): PaneCaptureDoor | null {
  return installedDoor;
}

export function installPaneCaptureDoor(opts: CaptureDoorOptions): { door: PaneCaptureDoor; remove: () => void } {
  const target = (opts.target ?? (typeof window === 'undefined' ? {} : window)) as Record<string, unknown>;
  const writeFile = opts.writeFile ?? writePaneSnapshotFile;
  const intervalMs = opts.intervalMs ?? CAPTURE_GEOMETRY_INTERVAL_MS;
  let armedCapture: PaneCapture | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  /* THE LAST BRACKET PER PANE, so the write can carry it (VERDICT-5 item 6).
   * Keyed by PTY id because that is what a snapshot names itself by. One entry
   * per pane: a second bracket replaces the first, which is what a reader
   * wants, since the export is about the state the write was taken over. */
  const brackets = new Map<string, BracketRecord>();

  const sourceOf = (capture: PaneCapture): CaptureSnapshotSource | null =>
    opts.sources().find((s) => s.capture === capture) ?? null;

  const disarm = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
    const was = armedCapture;
    armedCapture = null;
    if (was) {
      was.geometrySampler = null;
      was.disarm();
    }
  };

  const door: PaneCaptureDoor = {
    lifecycleReceipt: readLifecycleReceipt,
    list() {
      const active = typeof document === 'undefined' ? null : document.activeElement;
      return opts.sources().map((s) => ({
        ptyId: s.ptyId,
        captureId: s.capture.identity.id,
        focused: active ? s.host.contains(active) : false,
        armed: s.capture.armed,
      }));
    },
    read(selector) {
      const sources = opts.sources();
      const src = pickSource(sources, selector);
      if (!src) {
        return {
          error: selector
            ? `no pane matches ${selector}`
            : 'no focused pane; pass a PTY id or capture id',
          available: sources.map((s) => ({ ptyId: s.ptyId, captureId: s.capture.identity.id })),
        };
      }
      return readPaneSnapshot(src);
    },
    async write(selector) {
      const snapshot = door.read(selector);
      if ('error' in snapshot) throw new Error(snapshot.error);
      /* THE PROCESS IDENTITY IS FETCHED HERE AND NOWHERE ELSE, because it costs
       * a round trip to the core and a read must stay free. A door with no
       * provider writes `null`, which says nothing was asked; a provider that
       * refuses writes its own sentence, which says it was asked and did not
       * answer. Those two are different facts and the file keeps them apart.
       *
       * IT NEVER STOPS THE WRITE. A snapshot that reached disk without its
       * pids is worth more to him than no snapshot at all, so the failure
       * lands IN the file rather than as a thrown error over it. */
      if (opts.processIdentity) {
        try {
          snapshot.process = await opts.processIdentity(snapshot.ptyId);
        } catch (err) {
          snapshot.process = { unavailable: `the core did not answer: ${errorWord(err)}` };
        }
      }
      

      snapshot.bracket = brackets.get(snapshot.ptyId) ?? null;
      return writeFile(snapshot);
    },
    arm(selector, reason) {
      const src = pickSource(opts.sources(), selector);
      if (!src) throw new Error(`no pane matches ${selector}`);
      if (armedCapture && armedCapture !== src.capture) disarm();
      const capture = src.capture;
      const token = capture.arm(reason);
      if (armedCapture !== capture) {
        armedCapture = capture;
        /* ARMING IS ONE TRANSACTION (Astra re-review item 12): the sampler,
         * its first sample and the timer all land, or the arm is rolled back
         * with the fault recorded and nothing retained. */
        try {
          capture.geometrySampler = (trigger) => {
            const live = sourceOf(capture);
            if (!live) { disarm(); return; }
            capture.noteGeometry(sampleGeometry(live, trigger));
          };
          if (typeof setInterval === 'function') {
            timer = setInterval(() => {
              observeCapture(capture, 'geometry.timer', (c) => c.geometrySampler?.('timer'));
            }, intervalMs);
          }
          capture.geometrySampler('arm');
        } catch (err) {
          capture.noteFault('arm', err);
          disarm();
          throw new Error(`arm rolled back: the first geometry sample failed (${errorWord(err)})`);
        }
      }
      return token;
    },
    disarm,
    armed() {
      if (!armedCapture || !armedCapture.identity.armed) return null;
      const src = sourceOf(armedCapture);
      return { ptyId: src?.ptyId ?? '', captureId: armedCapture.identity.id, token: armedCapture.identity.armed.token };
    },
    freeze(selector, label = '') {
      const src = pickSource(opts.sources(), selector);
      if (!src) return { error: `no pane matches ${selector}` };
      const snapshot = readPaneSnapshot(src, { includeFrozen: false });
      const slot = src.capture.freeze(snapshot, label);
      return 'refused' in slot ? { error: slot.refused } : slot;
    },
    async bracket(selector, label = '') {
      /* WHICH PANE THIS BRACKET IS ABOUT, resolved once so the record can be
       * filed against the same pane the write will later read. A selector that
       * matches nothing files nothing: there is no snapshot for it to ride. */
      const braced = pickSource(opts.sources(), selector);
      const ptyId = braced?.ptyId ?? null;
      /* THE ORDER IS THE CLAIM. The state BEFORE is frozen first, so whatever
       * the camera costs cannot reach it; the picture is taken second; the
       * state AFTER is frozen last, so a focus change or a repaint caused by
       * the act shows up as a difference between two readings rather than as
       * nothing at all. The two states are the evidence and the picture
       * corroborates them, which is why a camera that refuses does not stop
       * the bracket. */
      const before = door.freeze(selector, label === '' ? 'before' : `${label} before`);
      let shot: Shot | { unavailable: string };
      if (!opts.screenshot) {
        shot = { unavailable: 'this build has no camera, so the bracket is the two states alone' };
      } else {
        try {
          shot = await opts.screenshot(label === '' ? 'bracket' : label);
        } catch (err) {
          shot = { unavailable: `the camera refused: ${errorWord(err)}` };
        }
      }
      const after = door.freeze(selector, label === '' ? 'after' : `${label} after`);
      

      const record: BracketRecord = {
        label,
        /* The CAPTURE clock, the same one the log and the slots are stamped
           against, so the bracket can be placed among them. */
        at: braced?.capture.now() ?? Date.now(),
        before: 'error' in before ? { error: before.error } : { slot: before.slot, label: before.label },
        after: 'error' in after ? { error: after.error } : { slot: after.slot, label: after.label },
        shot,
        /* THE CORE'S VERDICT AND NOTHING ELSE. `ok` is absent on a build older
         * than the fix that added it, and an absent verdict is not a passing
         * one, so this asks for `true` rather than for "not false". */
        pictured: !('unavailable' in shot) && shot.ok === true,
      };
      if (ptyId !== null) brackets.set(ptyId, record);
      return { before, shot, after };
    },
  };
  target[PANE_CAPTURE_DOOR] = door;
  installedDoor = door;
  return {
    door,
    remove: () => {
      disarm();
      if (target[PANE_CAPTURE_DOOR] === door) delete target[PANE_CAPTURE_DOOR];
      /* Only this door's own remove clears the accessor. A second install
       * replaced it, and that newer door is the live one. */
      if (installedDoor === door) installedDoor = null;
    },
  };
}
