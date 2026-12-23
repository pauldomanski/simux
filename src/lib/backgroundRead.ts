/* THE BACKGROUND BLOCK'S PARSER (design 1.5), pure: text in, records out.
 *
 * WHAT IT READS. The text is the DECODED block (the laneIntel reader has already undone the far
 * side's outer base64). Records are newline separated, one tag and its fields per line, fields
 * separated by one space; free text fields are base64 of UTF-8 and `-` means none.
 * tests/fixtures/background-block.txt and tests/fixtures/background-detail.txt are the canonical
 * texts both sides test against, and design 1.2 and 1.3 are the grammar.
 *
 * FOUR LAWS, each one the design's:
 *
 *   - A LAST LINE THAT DOES NOT END IN A NEWLINE IS THE CAP'S CUT. The far side pipes the block
 *     through `head -c`, so a record cut in half is always the last one. It is dropped, and
 *     `truncated` says one was, because a half record read as a whole one would carry a number
 *     that was never measured.
 *   - A TAG THIS BUILD DOES NOT KNOW IS KEPT WHOLE, in `unknown`. A newer far side costs this dock
 *     a reading, never the records it does know.
 *   - A FIELD THAT DOES NOT PARSE MAKES ITS RECORD AN ABSENCE, with the record's own tag and a
 *     sentence naming the field. Never a silent drop: the sheet's foot can say what it could not
 *     read.
 *   - EXTRA TRAILING FIELDS ARE FREE. The ledger's additive law, applied to a line grammar: the
 *     fields this build reads are fixed by position, and a far side that appends one more costs
 *     nothing. That is how the `W` record's two trailing fields (S0's choice 3) and its tenth, the
 *     script's description, are read: a seven, a nine and a ten field `W` are all valid.
 *
 * THE AGENT FIELD LISTS (`A`, `E`, `JA`). The far side runs one `grep -n -o` over the tail of an
 * agent record and sends the matches, `<line>:<match>` per line (design 1.2). The shape of those
 * lines was measured on this server on 28 Sep 2026 over the 40 newest agent records of the dmux
 * lane, grouped per record line:
 *
 *   2490  "type":"attachment"                                   not a message
 *   1867  "type":"user" "type":"tool_result"                    user, top level type FIRST
 *   1302  "type":"tool_use" name desc stop_reason desc "type":"assistant"
 *   1223  "type":"thinking" "type":"assistant"                  assistant, top level type LAST
 *    193  "type":"tool_use" name desc timeout stop_reason desc timeout "type":"assistant"
 *    116  "type":"tool_use" name "type":"assistant"             a tool call with no stop reason yet
 *      5  "type":"thinking"                                     a line the 64 KiB cut shortened
 *
 * So the CLI writes ONE CONTENT BLOCK PER LINE (thinking, text and each tool call on lines of their
 * own), a user line names its top level type before its content and an assistant line after it,
 * and the description and timeout after `stop_reason` are a second copy from `wireToolInputs`, so
 * a tool call's own fields are the FIRST of each after its `tool_use`. A line cut before its top
 * level type is still read as an assistant line when it carries assistant content, because the
 * user line's type sits near the start of the line where no cut reaches.
 *
 * THE OUTPUT MARKERS. Measured the same day on the 400 newest task outputs under /tmp: 178 end
 * `\n\n[killed]\n`, 49 `\n\n[exited with code N]\n`, 94 and 12 end `\n[killed]\n` and
 * `\n[exited with code N]\n` (every one of those an output that was otherwise EMPTY), and 67 carry
 * no marker. So the marker is read as the last non blank line, whole, and a blank line before it
 * is not required.
 */

import {
  BG_GRAMMAR_VERSION, BG_MODEL_LIST_ROWS, BG_NONE,
  type BackgroundBlock, type BackgroundDetailRead, type BgAbsence, type BgAgentMeta,
  type BgAgentModel, type BgAgentRecord, type BgCodexSetting, type BgDeskRecord, type BgModelList,
  type BgModelListRow, type BgDetailAgent,
  type BgDetailTail, type BgLogModel, type BgLogRecord,
  type BgOutputGone, type BgOutputRecord, type BgPendingTool, type BgPidRecord,
  type BgProgressAgent, type BgRunRecord, type BgSession, type BgStartedLine, type BgTaskCounts,
  type BgTaskRecord, type BgTerminalRecord, type LastEntry, type OutputEnd,
} from './backgroundTypes';
import { displayNameUsable } from './modelName';
import type { LaneSleepWord } from './laneWake';

/** The name a pending tool carries when the far side's grep saw the call and no name it could
 *  read. The design's pattern is `"name":"[A-Za-z_]+"`, which cannot match a tool name with a
 *  digit or a dash in it, and most MCP tool names have one (`mcp__claude_ai_Microsoft_365__...`).
 *  Plain words, because a pill face may say it (design 0.1). */
export const BG_UNNAMED_TOOL = 'a tool';

/** A block with nothing in it: the answer for an empty text. */
export function emptyBackgroundBlock(): BackgroundBlock {
  return {
    kind: 'block',
    version: null,
    session: null,
    unbound: null,
    pids: [],
    tasks: [],
    taskCounts: null,
    outputs: [],
    outputsGone: [],
    runs: [],
    agents: [],
    logs: [],
    desks: [],
    agentModels: [],
    logModels: [],
    codexSetting: null,
    modelList: null,
    absences: [],
    unknown: [],
    truncated: false,
  };
}

/** A detail with nothing in it. */
export function emptyBackgroundDetail(): BackgroundDetailRead {
  return {
    version: null,
    tail: null,
    agent: null,
    journal: null,
    resultIds: [],
    agents: [],
    terminal: null,
    terminalGone: null,
    absences: [],
    unknown: [],
    truncated: false,
  };
}

/* ------------------------------------------------------------------------------------------------
 * FIELDS
 * --------------------------------------------------------------------------------------------- */

/** A record field that did not parse. The message completes a sentence that starts with the
 *  record's own words ("an output record for bbadf07 has an mtime that is not a whole number"). */
class FieldError extends Error {}

function fail(what: string): never {
  throw new FieldError(what);
}

/** Each tag's words, the subject of an absence's sentence. */
const RECORD_WORDS: Readonly<Record<string, string>> = {
  V: 'the version record',
  S: 'the session record',
  'S-': 'the no session record',
  SL: 'the sleep record',
  P: 'a shell pid record',
  K: 'a checklist record',
  KC: 'the checklist count record',
  O: 'an output record',
  'O-': 'a missing output record',
  W: 'a workflow run record',
  WS: "a workflow run's started lines",
  WR: "a workflow run's result ids",
  A: 'an agent record',
  AM: "an agent's model record",
  L: 'a Codex log record',
  LM: "a Codex log's model record",
  CM: 'the Codex model setting record',
  MF: 'the model list record',
  ML: 'a model list row',
  MS: "the model list's switch word",
  D: 'a desk receipt record',
  X: 'an absence record',
  T: 'the log tail record',
  M: "the agent's meta record",
  E: "the agent's entries record",
  J: 'the journal record',
  JR: "the journal's result ids",
  JA: 'a journal agent record',
  JT: 'the terminal record',
  'JT-': 'the missing terminal record',
};

/** Tags whose first field names the thing, so the sentence can say which one failed. */
const ID_FIRST = new Set(['P', 'O', 'O-', 'W', 'WS', 'WR', 'A', 'AM', 'L', 'LM', 'D', 'X', 'JA']);

function absenceOf(tag: string, fields: readonly string[], err: unknown): BgAbsence {
  const words = RECORD_WORDS[tag] ?? `a ${tag} record`;
  const id = ID_FIRST.has(tag) && fields[0] ? ` for ${fields[0].slice(0, 64)}` : '';
  const what = err instanceof FieldError ? err.message : 'could not be read';
  return { tag, reason: `${words}${id} ${what}` };
}

/** A required token. */
function need(fields: readonly string[], i: number, name: string): string {
  const token = fields[i];
  if (token === undefined || token === '') fail(`has no ${name}`);
  return token;
}

/** A whole number at or above `min`. */
function whole(token: string, name: string, min = 0): number {
  if (!/^-?\d+$/.test(token)) fail(`has ${article(name)} that is not a whole number`);
  const n = Number(token);
  if (!Number.isSafeInteger(n) || n < min) fail(`has ${article(name)} out of range`);
  return n;
}

/** A whole number or `-`. */
function wholeOrNone(token: string | undefined, name: string): number | null {
  return isNone(token) ? null : whole(token as string, name);
}

/** A plain token or `-`. */
function tokenOrNone(token: string | undefined): string | null {
  return isNone(token) ? null : (token as string);
}

function isNone(token: string | undefined): boolean {
  return token === undefined || token === '' || token === BG_NONE;
}

/** base64 of UTF-8, required. */
function b64(token: string, name: string): string {
  const text = decodeB64(token);
  if (text === null) fail(`has ${article(name)} that is not base64 text`);
  return text;
}

/** base64 of UTF-8 or `-`. */
function b64OrNone(token: string | undefined, name: string): string | null {
  return isNone(token) ? null : b64(token as string, name);
}

/** A workflow's `meta.description`, the `W` record's optional tenth field: its text with the
 *  whitespace collapsed; null for `-`, for a field an older far side never sent, and for one that
 *  is not base64, which costs the description alone and never the run. */
function descriptionOf(token: string | undefined): string | null {
  if (isNone(token)) return null;
  /* The far side cuts at 300 bytes, which can split a character: its remnant is dropped. */
  const text = decodeB64(token as string)?.replace(/\uFFFD+$/u, '').replace(/\s+/gu, ' ').trim() ?? '';
  return text === '' ? null : text;
}

/** "an mtime", "a size": the sentence's article, by the name's first letter. */
function article(name: string): string {
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
}

/** base64 to TEXT through the bytes, the laneIntel reader's own rule: `atob` gives one character
 *  per byte, and these fields are UTF-8 (the estate's labels carry U+2019 and U+2026). Null for
 *  anything that is not base64. */
function decodeB64(token: string): string | null {
  let binary: string;
  try {
    binary = atob(token);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** JSON to an object, or null. */
function jsonObject(text: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : null;
}

function strOf(o: Record<string, unknown>, key: string): string | null {
  const v = o[key];
  return typeof v === 'string' ? v : null;
}

function numOf(o: Record<string, unknown>, key: string): number | null {
  const v = o[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** An id the checklist tools write as a string, read as one whether it came as a string or a
 *  number. */
function idOf(v: unknown): string | null {
  if (typeof v === 'string' && v !== '') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

function idsOf(o: Record<string, unknown>, key: string): string[] {
  const v = o[key];
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const entry of v) {
    const id = idOf(entry);
    if (id !== null) out.push(id);
  }
  return out;
}

/** An id list, `a,b,c`, or `-` for none. */
function idList(token: string | undefined): string[] {
  if (isNone(token)) return [];
  return (token as string).split(',').filter((id) => id !== '');
}

/* ------------------------------------------------------------------------------------------------
 * RECORDS
 * --------------------------------------------------------------------------------------------- */

interface Records {
  /** Every complete line, the cap's cut removed. */
  lines: string[];
  truncated: boolean;
}

/** Split into records, dropping a last line that does not end in a newline (the cap's cut). */
function records(text: string): Records {
  if (text === '') return { lines: [], truncated: false };
  const parts = text.split('\n');
  const last = parts.pop() as string;
  return { lines: parts, truncated: last !== '' };
}

/** One record's tag and fields, or null for a blank line. */
function fieldsOf(line: string): { tag: string; fields: string[] } | null {
  const trimmed = line.replace(/\r$/, '').trim();
  if (trimmed === '') return null;
  const [tag, ...fields] = trimmed.split(/ +/);
  return { tag: tag as string, fields };
}

/** The workflow journal's started lines, oldest first: whole JSON lines, `{"type":"started",
 *  "key","agentId","label","phase"}` (measured on the dmux lane's live run). A line that is not
 *  a JSON object is counted in `bad`, never read. A line with another type is not a started line
 *  and is skipped: the far side sends started lines only, so meeting one is its concern. */
function startedLines(text: string): { lines: BgStartedLine[]; bad: number } {
  const lines: BgStartedLine[] = [];
  let bad = 0;
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') continue;
    const o = jsonObject(raw);
    if (o === null) {
      bad += 1;
      continue;
    }
    if ('type' in o && o.type !== 'started') continue;
    lines.push({
      key: strOf(o, 'key'),
      agentId: strOf(o, 'agentId'),
      label: strOf(o, 'label'),
      phase: strOf(o, 'phase'),
    });
  }
  return { lines, bad };
}

/** A checklist file (`K`), the JSON the lane's task tools write. */
function taskRecord(json: string): BgTaskRecord {
  const o = jsonObject(json);
  if (o === null) fail('has a file that is not a JSON object');
  const id = idOf(o.id);
  if (id === null) fail('has a file with no id');
  return {
    id,
    subject: strOf(o, 'subject'),
    description: strOf(o, 'description'),
    activeForm: strOf(o, 'activeForm'),
    status: strOf(o, 'status'),
    blocks: idsOf(o, 'blocks'),
    blockedBy: idsOf(o, 'blockedBy'),
    owner: strOf(o, 'owner'),
  };
}

/** An agent's `meta.json`. Measured: `{"agentType":"workflow-subagent","description":"...",
 *  "workflowPhase":"Build",...}`, and a plain sub-agent's carries `"model":"opus"` when its call
 *  named one. */
function agentMeta(json: string): BgAgentMeta {
  const o = jsonObject(json);
  if (o === null) fail('has meta that is not a JSON object');
  return {
    agentType: strOf(o, 'agentType'),
    description: strOf(o, 'description'),
    workflowPhase: strOf(o, 'workflowPhase'),
    model: strOf(o, 'model'),
  };
}

/** A workflow's terminal record (`JT`). Measured on 12 records on 28 Sep: every one carries
 *  runId, taskId, workflowName, status, agentCount, durationMs, totalTokens, phases and
 *  workflowProgress; nine read `completed` and three `killed`. The progress list mixes
 *  `workflow_phase` rows with `workflow_agent` rows, and only the agent rows are read. */
function terminalRecord(json: string): BgTerminalRecord {
  const o = jsonObject(json);
  if (o === null) fail('has a record that is not a JSON object');
  const phases: { title: string; detail: string | null }[] = [];
  if (Array.isArray(o.phases)) {
    for (const entry of o.phases) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const p = entry as Record<string, unknown>;
      const title = strOf(p, 'title');
      if (title === null) continue;
      phases.push({ title, detail: strOf(p, 'detail') });
    }
  }
  const progress: BgProgressAgent[] = [];
  if (Array.isArray(o.workflowProgress)) {
    for (const entry of o.workflowProgress) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const a = entry as Record<string, unknown>;
      if (a.type !== 'workflow_agent') continue;
      progress.push({
        index: numOf(a, 'index'),
        label: strOf(a, 'label'),
        phaseIndex: numOf(a, 'phaseIndex'),
        phaseTitle: strOf(a, 'phaseTitle'),
        agentId: strOf(a, 'agentId'),
        model: strOf(a, 'model'),
        state: strOf(a, 'state'),
        lastToolName: strOf(a, 'lastToolName'),
        lastToolSummary: strOf(a, 'lastToolSummary'),
        tokens: numOf(a, 'tokens'),
        toolCalls: numOf(a, 'toolCalls'),
        durationMs: numOf(a, 'durationMs'),
      });
    }
  }
  return {
    runId: strOf(o, 'runId'),
    taskId: strOf(o, 'taskId'),
    workflowName: strOf(o, 'workflowName'),
    status: strOf(o, 'status'),
    agentCount: numOf(o, 'agentCount'),
    durationMs: numOf(o, 'durationMs'),
    totalTokens: numOf(o, 'totalTokens'),
    phases,
    progress,
  };
}

/** A log tail (`T` on a detail): `<mtime> <size> <b64 tail|->`. */
function tailRecord(fields: readonly string[]): BgDetailTail {
  const mtime = whole(need(fields, 0, 'modified time'), 'modified time');
  const size = whole(need(fields, 1, 'size'), 'size');
  const tail = b64OrNone(fields[2], 'tail') ?? '';
  return { mtime, size, tail, end: readOutputEnd(tail) };
}

/* ------------------------------------------------------------------------------------------------
 * THE BLOCK
 * --------------------------------------------------------------------------------------------- */

/** `SL <state> <record pane|-> <live pane|-> <sleeper 0|1> <request 0|1> <waker age s|->`: a lane the estate put to
 *  sleep (crates/dmux-pty lane_background `BG_SLEEP_BLOCK`). A field that does not read refuses the record, and an
 *  unknown state is refused too: a far side that changed its words costs the fact, never invents one. */
function sleepRecord(f: readonly string[]): LaneSleepWord {
  const state = need(f, 0, 'state');
  if (state !== 'asleep' && state !== 'waking' && state !== 'failed') fail('names a sleep state this app does not know');
  const pane = (field: string, what: string): string | null => {
    if (field === BG_NONE) return null;
    if (!/^%\d+$/.test(field)) fail(`has a ${what} that is not a tmux pane id`);
    return field;
  };
  const flag = (field: string, what: string): boolean => {
    if (field !== '0' && field !== '1') fail(`has a ${what} flag that is neither 0 nor 1`);
    return field === '1';
  };
  const age = need(f, 5, 'waker age');
  return {
    state,
    pane: pane(need(f, 1, 'record pane'), 'record pane'),
    livePane: pane(need(f, 2, 'live pane'), 'live pane'),
    sleeper: flag(need(f, 3, 'sleeper'), 'sleeper'),
    request: flag(need(f, 4, 'request'), 'request'),
    wakerAgeS: age === BG_NONE ? null : whole(age, 'waker age'),
  };
}

/** The background block (design 1.2), parsed. */
export function readBackgroundBlock(text: string): BackgroundBlock {
  const { lines, truncated } = records(text);
  const block = emptyBackgroundBlock();
  let version: number | null = null;
  let session: BgSession | null = null;
  let unbound: string | null = null;
  let sleep: LaneSleepWord | null = null;
  const codexSessions: string[] = [];
  let taskCounts: BgTaskCounts | null = null;
  const pids: BgPidRecord[] = [];
  const tasks: BgTaskRecord[] = [];
  const outputs: BgOutputRecord[] = [];
  const outputsGone: BgOutputGone[] = [];
  const runs: BgRunRecord[] = [];
  const agents: BgAgentRecord[] = [];
  const logs: BgLogRecord[] = [];
  const desks: BgDeskRecord[] = [];
  const agentModels: BgAgentModel[] = [];
  const logModels: BgLogModel[] = [];
  let codexSetting: BgCodexSetting | null = null;
  /* THE HOST'S MODEL LIST: `MF` opens it, then its rows. A row that fails a check is skipped in silence, never
   * trusted and never said on the background foot, because a list row is not background work. */
  let modelListMtime: number | null = null;
  const modelRows: BgModelListRow[] = [];
  let switchWord: string | null = null;
  let modelRecords = 0;
  const absences: BgAbsence[] = [];
  const unknown: string[] = [];
  /* `WS` and `WR` fold into their run by id AFTER the loop, so their order against `W` on the
   * wire does not matter, and one that names no listed run is named rather than dropped. */
  const started = new Map<string, BgStartedLine[]>();
  const results = new Map<string, string[]>();

  for (const line of lines) {
    const record = fieldsOf(line);
    if (record === null) continue;
    const { tag, fields: f } = record;
    try {
      switch (tag) {
        case 'V':
          version = whole(need(f, 0, 'version'), 'version');
          break;
        case 'S': {
          if (session !== null || unbound !== null) fail('repeats the session, and the first one is kept');
          const pid = whole(need(f, 0, 'pid'), 'pid');
          if (pid <= 1) fail('has a pid no probe can trust');
          const sessionId = need(f, 1, 'session id');
          if (sessionId === BG_NONE) fail('has no session id');
          const configDir = b64OrNone(need(f, 2, 'config folder'), 'config folder');
          if (configDir === null) fail('has no config folder');
          session = {
            pid,
            sessionId,
            configDir,
            tasksDir: b64OrNone(f[3], 'tasks folder'),
            transcript: b64OrNone(f[4], 'transcript path'),
          };
          break;
        }
        case 'SP': {
          /* An earlier session transcript beside the live one, after its `S`. */
          if (session === null) fail('names an earlier session before the live one');
          const path = b64OrNone(need(f, 0, 'transcript path'), 'transcript path');
          if (path !== null) session.previous = [...(session.previous ?? []), path];
          break;
        }
        case 'CX': {
          /* A session the lane's own record says it ran on Codex. */
          const path = b64OrNone(need(f, 0, 'session path'), 'session path');
          if (path !== null) codexSessions.push(path);
          break;
        }
        case 'SL':
          sleep = sleepRecord(f);
          break;
        case 'S-':
          if (session !== null || unbound !== null) fail('repeats the session, and the first one is kept');
          unbound = b64OrNone(f[0], 'reason') ?? 'no live session for this lane on this host';
          break;
        case 'P': {
          const pid = whole(need(f, 0, 'pid'), 'pid');
          if (pid <= 1) fail('has a pid no probe can trust');
          const flag = need(f, 1, 'alive flag');
          if (flag !== '0' && flag !== '1') fail('has an alive flag that is neither 0 nor 1');
          pids.push({ pid, alive: flag === '1', taskId: tokenOrNone(f[2]) });
          break;
        }
        case 'K':
          tasks.push(taskRecord(b64(need(f, 0, 'file'), 'file')));
          break;
        case 'KC':
          taskCounts = {
            open: whole(need(f, 0, 'open count'), 'open count'),
            completed: whole(need(f, 1, 'completed count'), 'completed count'),
          };
          break;
        case 'O': {
          const taskId = need(f, 0, 'task id');
          const mtime = whole(need(f, 1, 'modified time'), 'modified time');
          const size = whole(need(f, 2, 'size'), 'size');
          const tail = b64OrNone(f[3], 'tail') ?? '';
          outputs.push({ taskId, mtime, size, tail, end: readOutputEnd(tail) });
          break;
        }
        case 'O-':
          outputsGone.push({
            taskId: need(f, 0, 'task id'),
            reason: b64OrNone(f[1], 'reason') ?? 'its output file is gone or not yet written',
          });
          break;
        case 'W': {
          const runId = need(f, 0, 'run id');
          if (runs.some((r) => r.runId === runId)) fail('repeats a run already listed, and the first one is kept');
          runs.push({
            runId,
            journalMtime: whole(need(f, 1, 'journal modified time'), 'journal modified time'),
            started: whole(need(f, 2, 'started count'), 'started count'),
            results: whole(need(f, 3, 'result count'), 'result count'),
            status: tokenOrNone(need(f, 4, 'status')),
            terminalMtime: wholeOrNone(need(f, 5, 'terminal time'), 'terminal time'),
            name: b64OrNone(need(f, 6, 'name'), 'name'),
            taskId: tokenOrNone(f[7]),
            journal: b64OrNone(f[8], 'journal path'),
            description: descriptionOf(f[9]),
            startedLines: [],
            resultIds: [],
          });
          break;
        }
        case 'WS': {
          const runId = need(f, 0, 'run id');
          const read = startedLines(b64(need(f, 1, 'started line list'), 'started line list'));
          started.set(runId, [...(started.get(runId) ?? []), ...read.lines]);
          if (read.bad > 0) {
            absences.push({
              tag,
              reason: `${RECORD_WORDS.WS} for ${runId} have ${read.bad === 1 ? 'a line that is' : `${read.bad} lines that are`} not JSON`,
            });
          }
          break;
        }
        case 'WR': {
          const runId = need(f, 0, 'run id');
          results.set(runId, [...(results.get(runId) ?? []), ...idList(f[1])]);
          break;
        }
        case 'A': {
          const agentId = need(f, 0, 'agent id');
          const mtime = whole(need(f, 1, 'modified time'), 'modified time');
          const size = whole(need(f, 2, 'size'), 'size');
          const fieldText = b64OrNone(f[3], 'field list');
          agents.push({
            agentId,
            mtime,
            size,
            fields: fieldText,
            last: fieldText === null ? null : readLastEntry(fieldText),
          });
          break;
        }
        case 'AM': {
          

          const agentId = need(f, 0, 'agent id');
          const model = modelToken(need(f, 1, 'model'));
          if (!agentModels.some((m) => m.agentId === agentId)) agentModels.push({ agentId, model });
          break;
        }
        case 'LM': {
          const n = whole(need(f, 0, 'position'), 'position');
          const model = modelToken(need(f, 1, 'model'));
          if (!logModels.some((m) => m.n === n)) logModels.push({ n, model });
          break;
        }
        case 'MF':
          if (modelListMtime === null) modelListMtime = whole(need(f, 0, 'modified time'), 'modified time');
          break;
        case 'ML': {
          if (modelListMtime === null || ++modelRecords > BG_MODEL_LIST_ROWS) break;
          const row = modelListRowOf(f);
          if (row !== null && !modelRows.some((r) => r.id === row.id)) modelRows.push(row);
          break;
        }
        case 'MS':
          if (modelListMtime === null || ++modelRecords > BG_MODEL_LIST_ROWS) break;
          if (switchWord === null && /^[a-z0-9-]{1,32}$/.test(f[0] ?? '') && f.length === 1) switchWord = f[0];
          break;
        case 'CM':
          codexSetting = {
            model: modelToken(need(f, 0, 'model')),
            mtime: whole(need(f, 1, 'modified time'), 'modified time'),
          };
          break;
        case 'L': {
          const n = whole(need(f, 0, 'position'), 'position');
          const mtime = whole(need(f, 1, 'modified time'), 'modified time');
          const size = whole(need(f, 2, 'size'), 'size');
          const path = b64OrNone(need(f, 3, 'log path'), 'log path');
          if (path === null || path === '') fail('has no log path');
          const last = b64OrNone(f[4], 'last line');
          const lastLine = last === null ? null : last.replace(/[\r\n]+$/, '');
          logs.push({ n, mtime, size, path, lastLine: lastLine === '' ? null : lastLine });
          break;
        }
        case 'D': {
          const takeId = need(f, 0, 'take id');
          const outcome = need(f, 1, 'outcome');
          if (outcome !== 'finished' && outcome !== 'gone') fail('has an outcome that is neither finished nor gone');
          desks.push({ takeId, outcome });
          break;
        }
        case 'X':
          absences.push({
            tag: need(f, 0, 'section tag'),
            reason: b64OrNone(f[1], 'reason') ?? 'the lane host could not read this section and gave no reason',
          });
          break;
        default:
          unknown.push(line.replace(/\r$/, ''));
      }
    } catch (err) {
      absences.push(absenceOf(tag, f, err));
    }
  }

  for (const run of runs) {
    run.startedLines = started.get(run.runId) ?? [];
    run.resultIds = results.get(run.runId) ?? [];
    started.delete(run.runId);
    results.delete(run.runId);
  }
  for (const runId of started.keys()) {
    absences.push({ tag: 'WS', reason: `${RECORD_WORDS.WS} for ${runId} name a run no workflow run record lists` });
  }
  for (const runId of results.keys()) {
    absences.push({ tag: 'WR', reason: `${RECORD_WORDS.WR} for ${runId} name a run no workflow run record lists` });
  }
  if (version !== null && version !== BG_GRAMMAR_VERSION) {
    absences.push({
      tag: 'V',
      reason: `the block speaks grammar version ${version} and this dock reads version ${BG_GRAMMAR_VERSION}, so some records may be misread`,
    });
  }

  return {
    ...block,
    version,
    session,
    ...(codexSessions.length > 0 ? { codexSessions } : {}),
    unbound,
    /* A lane asleep by the kit's record is one with no live session: an `SL` beside an `S` is not believed. */
    ...(sleep !== null && session === null ? { sleep } : {}),
    pids,
    tasks,
    taskCounts,
    outputs,
    outputsGone,
    runs,
    agents,
    logs,
    desks,
    agentModels,
    logModels,
    codexSetting,
    modelList: modelListMtime === null ? null : { mtime: modelListMtime, rows: modelRows, switchWord } as BgModelList,
    absences,
    unknown,
    truncated,
  };
}

/** One `ML` row checked again on this side, or null to skip it: the far side shapes the row and this side never
 *  trusts that it did. An id is a letter then `a-z 0-9 . -`, at most 48; a family is `a-z`, at most 24; a display is
 *  printable and at most 40 characters (lib/modelName); a date is `YYYY-MM-DD` or none. */
function modelListRowOf(f: readonly string[]): BgModelListRow | null {
  if (f.length !== 4) return null;
  const [id, family, shown, added] = f;
  if (!/^[a-z][a-z0-9.-]{0,47}$/.test(id) || !/^[a-z]{1,24}$/.test(family)) return null;
  const display = isNone(shown) ? null : decodeB64(shown)?.trim() ?? null;
  if (!displayNameUsable(display) || display.includes('\uFFFD')) return null;
  return { id, family, display, added: /^\d{4}-\d{2}-\d{2}$/.test(added) ? added : null };
}

/** A model id as the far side prints it: letters, digits, dots, dashes, underscores and colons,
 *  at most 64 characters (`claude-opus-5-5`, `gpt-6-astra`). Anything else is a field that did not
 *  parse, named, never shown. */
function modelToken(token: string): string {
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(token) || token === BG_NONE) fail('has a model that is not a model id');
  return token;
}

/* ------------------------------------------------------------------------------------------------
 * THE DETAIL
 * --------------------------------------------------------------------------------------------- */

/** The detail block (design 1.3), parsed. Which fields are set depends on the key it answered:
 *  `task:` and `codex:` give `tail`, `agent:` gives `agent`, `run:` gives `journal`, `resultIds`,
 *  `agents` and `terminal` or `terminalGone`. */
export function readBackgroundDetail(text: string): BackgroundDetailRead {
  const { lines, truncated } = records(text);
  const detail = emptyBackgroundDetail();
  let version: number | null = null;
  let tail: BgDetailTail | null = null;
  let journal: BgStartedLine[] | null = null;
  let terminal: BgTerminalRecord | null = null;
  let terminalGone: string | null = null;
  const resultIds: string[] = [];
  const agents: BgDetailAgent[] = [];
  const absences: BgAbsence[] = [];
  const unknown: string[] = [];
  /* `M` and `E` describe ONE agent, the one the `agent:` key named, and either may come alone. */
  let agentSeen = false;
  let meta: BgAgentMeta | null = null;
  let agentFields: string | null = null;
  let agentMtime: number | null = null;
  let agentSize: number | null = null;

  for (const line of lines) {
    const record = fieldsOf(line);
    if (record === null) continue;
    const { tag, fields: f } = record;
    try {
      switch (tag) {
        case 'V':
          version = whole(need(f, 0, 'version'), 'version');
          break;
        case 'T':
          tail = tailRecord(f);
          break;
        case 'M': {
          const json = b64OrNone(need(f, 0, 'meta file'), 'meta file');
          meta = json === null ? null : agentMeta(json);
          agentSeen = true;
          break;
        }
        case 'E':
          /* The design's `E` is the field list alone. A far side that also sends the record's
           * mtime and size, `E <mtime> <size> <b64 fields>`, is read too, so S1 may add them. */
          if (f.length >= 3) {
            agentMtime = whole(need(f, 0, 'modified time'), 'modified time');
            agentSize = whole(need(f, 1, 'size'), 'size');
            agentFields = b64OrNone(f[2], 'field list');
          } else {
            agentFields = b64OrNone(f[0], 'field list');
          }
          agentSeen = true;
          break;
        case 'J': {
          const read = startedLines(b64(need(f, 0, 'started line list'), 'started line list'));
          journal = [...(journal ?? []), ...read.lines];
          if (read.bad > 0) {
            absences.push({
              tag,
              reason: `${RECORD_WORDS.J} has ${read.bad === 1 ? 'a line that is' : `${read.bad} lines that are`} not JSON`,
            });
          }
          break;
        }
        case 'JR':
          resultIds.push(...idList(f[0]));
          break;
        case 'JA': {
          const agentId = need(f, 0, 'agent id');
          const mtime = whole(need(f, 1, 'modified time'), 'modified time');
          const size = whole(need(f, 2, 'size'), 'size');
          const metaJson = b64OrNone(f[3], 'meta file');
          const fieldText = b64OrNone(f[4], 'field list');
          agents.push({
            agentId,
            mtime,
            size,
            meta: metaJson === null ? null : agentMeta(metaJson),
            fields: fieldText,
            entries: fieldText === null ? [] : readEntries(fieldText),
            last: fieldText === null ? null : readLastEntry(fieldText),
          });
          break;
        }
        case 'JT':
          terminal = terminalRecord(b64(need(f, 0, 'record'), 'record'));
          break;
        case 'JT-':
          terminalGone = b64OrNone(f[0], 'reason') ?? 'the terminal record could not be sent';
          break;
        case 'X':
          absences.push({
            tag: need(f, 0, 'section tag'),
            reason: b64OrNone(f[1], 'reason') ?? 'the lane host could not read this section and gave no reason',
          });
          break;
        default:
          unknown.push(line.replace(/\r$/, ''));
      }
    } catch (err) {
      absences.push(absenceOf(tag, f, err));
    }
  }

  if (version !== null && version !== BG_GRAMMAR_VERSION) {
    absences.push({
      tag: 'V',
      reason: `the detail speaks grammar version ${version} and this dock reads version ${BG_GRAMMAR_VERSION}, so some records may be misread`,
    });
  }

  return {
    ...detail,
    version,
    tail,
    agent: agentSeen
      ? {
        agentId: null,
        mtime: agentMtime,
        size: agentSize,
        meta,
        fields: agentFields,
        entries: agentFields === null ? [] : readEntries(agentFields),
        last: agentFields === null ? null : readLastEntry(agentFields),
      }
      : null,
    journal,
    resultIds,
    agents,
    terminal,
    terminalGone,
    absences,
    unknown,
    truncated,
  };
}

/* ------------------------------------------------------------------------------------------------
 * AGENT ENTRIES
 * --------------------------------------------------------------------------------------------- */

type Hit =
  | { kind: 'type'; value: string }
  | { kind: 'stop'; value: string }
  | { kind: 'name'; value: string }
  | { kind: 'description'; value: string }
  | { kind: 'timeout'; value: number };

/* The five match shapes of the far side's grep. The name pattern is WIDER than the grep's own
 * (`[A-Za-z_]+`), so a far side that widens its grep to reach MCP tool names is read unchanged. */
const TYPE_HIT = /^"type":"([a-z_]+)"$/;
const STOP_HIT = /^"stop_reason":"([a-z_]*)"$/;
const NAME_HIT = /^"name":"([A-Za-z0-9_.:-]+)"$/;
const DESCRIPTION_HIT = /^"description":"(.*)"$/;
const TIMEOUT_HIT = /^"timeout":(\d+)$/;

/** Content types an assistant line carries, which read a line cut before its top level type. */
const ASSISTANT_CONTENT = new Set(['thinking', 'tool_use', 'text']);

/** The grep's lines grouped by record line, in record line order. */
function hitLines(fields: string): Hit[][] {
  const byLine = new Map<number, Hit[]>();
  for (const raw of fields.split('\n')) {
    const m = /^(\d+):(.*)$/.exec(raw.replace(/\r$/, ''));
    if (!m) continue;
    const n = Number(m[1]);
    const match = m[2] as string;
    let hit: Hit | null = null;
    let g: RegExpExecArray | null;
    if ((g = TYPE_HIT.exec(match))) hit = { kind: 'type', value: g[1] as string };
    else if ((g = STOP_HIT.exec(match))) hit = { kind: 'stop', value: g[1] as string };
    else if ((g = NAME_HIT.exec(match))) hit = { kind: 'name', value: g[1] as string };
    else if ((g = DESCRIPTION_HIT.exec(match))) hit = { kind: 'description', value: g[1] as string };
    else if ((g = TIMEOUT_HIT.exec(match))) hit = { kind: 'timeout', value: Number(g[1]) };
    if (hit === null) continue;
    const list = byLine.get(n);
    if (list) list.push(hit);
    else byLine.set(n, [hit]);
  }
  return [...byLine.keys()].sort((a, b) => a - b).map((n) => byLine.get(n) as Hit[]);
}

/** A JSON string's contents, unescaped. The grep's `[^"]{0,200}"` ends at the first quote, so a
 *  description holding an escaped quote arrives cut after its backslash; that backslash is dropped
 *  and the rest kept. */
function unescapeJson(raw: string): string | null {
  const attempt = (s: string): string | null => {
    try {
      const v: unknown = JSON.parse(`"${s}"`);
      return typeof v === 'string' ? v : null;
    } catch {
      return null;
    }
  };
  const text = attempt(raw) ?? attempt(raw.replace(/\\+$/, '')) ?? raw.replace(/\\+$/, '');
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
}

/** One record line's hits as a message entry, or null when the line is not a message. */
function entryOf(hits: readonly Hit[]): LastEntry | null {
  const types = hits.flatMap((h) => (h.kind === 'type' ? [h.value] : []));
  const first = types[0];
  const last = types[types.length - 1];
  const stop = hits.find((h): h is Extract<Hit, { kind: 'stop' }> => h.kind === 'stop');
  let role: 'assistant' | 'user';
  if (last === 'attachment' || last === 'system') return null;
  if (last === 'assistant') role = 'assistant';
  else if (first === 'user') role = 'user';
  else if (types.includes('assistant')) role = 'assistant';
  else if (types.includes('user')) role = 'user';
  else if (types.some((t) => ASSISTANT_CONTENT.has(t)) || stop !== undefined) role = 'assistant';
  else if (types.includes('tool_result')) role = 'user';
  else return null;

  if (role === 'user') {
    return { role, pendingTool: null, stopReason: null, toolResult: types.includes('tool_result') };
  }
  /* The tool call is the LAST `tool_use` on the line, and its name, description and timeout are
   * the FIRST of each after it and before the stop reason: the copies after `stop_reason` are
   * `wireToolInputs` repeating the input (measured). */
  let pendingTool: BgPendingTool | null = null;
  let at = -1;
  hits.forEach((h, i) => { if (h.kind === 'type' && h.value === 'tool_use') at = i; });
  if (at >= 0) {
    let name: string | null = null;
    let description: string | null = null;
    let timeoutMs: number | null = null;
    for (let i = at + 1; i < hits.length; i += 1) {
      const h = hits[i] as Hit;
      if (h.kind === 'stop' || (h.kind === 'type' && h.value === 'tool_use')) break;
      if (h.kind === 'name' && name === null) name = h.value;
      else if (h.kind === 'description' && description === null) description = unescapeJson(h.value);
      else if (h.kind === 'timeout' && timeoutMs === null && Number.isSafeInteger(h.value)) timeoutMs = h.value;
    }
    pendingTool = { name: name ?? BG_UNNAMED_TOOL, description, timeoutMs };
  }
  return { role, pendingTool, stopReason: stop?.value ?? null, toolResult: false };
}

/** One agent's field list (the decoded `A`, `E` or `JA` fields, `<line>:<match>` per line), read
 *  down to its LAST entry whose top level type is assistant or user. An assistant entry that
 *  called a tool carries it as `pendingTool`: it is the last message on record, so nothing has
 *  answered it yet. No message line at all reads as the empty entry. */
export function readLastEntry(fields: string): LastEntry {
  const entries = readEntries(fields);
  return entries[entries.length - 1] ?? { role: null, pendingTool: null, stopReason: null, toolResult: false };
}

/** The same field list read into one entry per record line that carries a message type, oldest
 *  first: what a sub-agent's detail reads out in words. EACH LINE IS READ ON ITS OWN, so an
 *  assistant entry's `pendingTool` names the call that entry made; whether a later entry answered
 *  it is the next user entry with `toolResult`. The last entry is exactly `readLastEntry`'s. */
export function readEntries(fields: string): LastEntry[] {
  const out: LastEntry[] = [];
  for (const hits of hitLines(fields)) {
    const entry = entryOf(hits);
    if (entry !== null) out.push(entry);
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * OUTPUT ENDS
 * --------------------------------------------------------------------------------------------- */

const EXIT_MARKER = /^\[exited with code (-?\d+)\]$/;
const KILLED_MARKER = /^\[killed\]$/;
/* A terminal escape: CSI (`ESC [ ... final`), OSC (`ESC ] ... BEL` or `ESC ] ... ESC \`), or a two
 * byte escape. Built from a string so the control character is written as an escape. */
const ESCAPE_SEQUENCE = new RegExp(
  '\\u001b\\[[0-?]*[ -/]*[@-~]|\\u001b\\][^\\u0007\\u001b]*(?:\\u0007|\\u001b\\\\)|\\u001b[@-Z\\\\-_]',
  'g',
);

/** One output line as a terminal would have left it: the text after its last carriage return (a
 *  progress line rewrites itself), escapes removed, a leading replacement character from a UTF-8
 *  sequence the byte tail cut removed, and trimmed. */
function shownLine(raw: string): string {
  let line = raw.replace(/\r+$/, '');
  const cr = line.lastIndexOf('\r');
  if (cr >= 0) line = line.slice(cr + 1);
  return line.replace(ESCAPE_SEQUENCE, '').replace(/^�+/, '').trim();
}

/** How an output tail ends: `[exited with code N]`, `[killed]`, or no marker, and the last non
 *  blank line before it, which is the row's last event. */
export function readOutputEnd(tail: string): OutputEnd {
  const lines = tail.split('\n').map(shownLine);
  let i = lines.length - 1;
  while (i >= 0 && lines[i] === '') i -= 1;
  if (i < 0) return { marker: null, code: null, lastLine: null };
  let marker: OutputEnd['marker'] = null;
  let code: number | null = null;
  const exit = EXIT_MARKER.exec(lines[i] as string);
  if (exit) {
    marker = 'exit';
    const n = Number(exit[1]);
    code = Number.isSafeInteger(n) ? n : null;
    i -= 1;
  } else if (KILLED_MARKER.test(lines[i] as string)) {
    marker = 'killed';
    i -= 1;
  }
  while (i >= 0 && lines[i] === '') i -= 1;
  return { marker, code, lastLine: i >= 0 ? lines[i] as string : null };
}
