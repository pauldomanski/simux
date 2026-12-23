


import type { CodexWorkerRead, TaskRead } from './chrome';
import type { LaneSleepWord } from './laneWake';
import type {
  CodexWorkerItem, LaneItem, LaneSubagentGone, LaneSubagentItem, LaneWorkItem,
} from './laneIntel';

/* ------------------------------------------------------------------------------------------------
 * KINDS AND STATES
 * --------------------------------------------------------------------------------------------- */

/** The six kinds of background work (design 0, item 1). The id is what the DOM carries
 *  (`data-bg-pill`, `data-bg-detail`, `data-bg-group`); the word is what a person reads. */
export type BgKind = 'shell' | 'monitor' | 'subagent' | 'workflow' | 'codex' | 'job';

/** The sheet's group order, which is also the order a kind is listed in anywhere (design 5, item 3). */
export const BG_KINDS: readonly BgKind[] = ['workflow', 'subagent', 'shell', 'monitor', 'codex', 'job'];

/** The kind word on the pill face and the group head (design 3, item 2). */
export const BG_KIND_WORDS: Readonly<Record<BgKind, string>> = {
  shell: 'Shell',
  monitor: 'Monitor',
  subagent: 'Sub-agent',
  workflow: 'Workflow',
  codex: 'Codex',
  job: 'Job',
};



export type BgState = 'working' | 'waiting' | 'done' | 'stuck' | 'paused';

/** The sort order of pills and of rows inside a group: stuck, working, waiting, paused, done, then
 *  newest start first (design 3, "Order and fit", and design 5, item 3). Paused needs nothing of
 *  him, so it sorts after the work that is still moving. */
export const BG_STATE_ORDER: readonly BgState[] = ['stuck', 'working', 'waiting', 'paused', 'done'];



export type BgBarItem =
  | { kind: 'row'; key: string; row: BgRow }
  | { kind: 'monitors'; key: string; rows: readonly BgRow[]; state: BgState }
  | { kind: 'count'; key: string; of: BgCountKind; rows: readonly BgRow[]; state: BgState }
  

  | { kind: 'hub'; key: string; hub: import('./hubPill').HubPillRead; state: BgState }
  

  | { kind: 'running'; key: string; running: import('./laneJobsPill').LaneJobsPillRead; state: BgState }
  

  | { kind: 'workflows'; key: string; rows: readonly BgRow[]; state: BgState };

/** The workflows pill's `data-bg-key`: no row key has this form (a row key is `<kind>:<id>` and no
 *  kind is `workflows`), so the fit and the departures keep it apart from every row. */
export const BG_WORKFLOWS_KEY = 'workflows:all';

 
export const BG_HUB_KIND_KEY = 'hub:all';

/** The kinds the bar folds into one count pill each, beside the monitors pill. */
export type BgCountKind = 'shell' | 'job';

/** A count pill's `data-bg-key`: like {@link BG_MONITORS_KEY}, no row key has this form. */
export const BG_COUNT_KEYS: Readonly<Record<BgCountKind, string>> = {
  shell: 'shells:all',
  job: 'jobs:all',
};

/** A count pill's noun, one and many: "1 shell", "2 shells", "1 job", "3 jobs". */
export const BG_COUNT_NOUNS: Readonly<Record<BgCountKind, readonly [string, string]>> = {
  shell: ['shell', 'shells'],
  job: ['job', 'jobs'],
};

/** The monitors pill's noun, one and many, as its face reads it: "4 monitors". */
export const BG_MONITOR_NOUNS: readonly [string, string] = ['monitor', 'monitors'];

/** The word a count pill says, in clay, for its members that have stopped: "4 monitors, 1 stopped".
 *  One constant, so the face, the accessible name and the tip say it the same way. */
export const BG_STOPPED_WORD = 'stopped';



export const BG_FAILED_WORD = 'failed';

/** The clay word for a stuck row: "failed" for a workflow whose why says a part failed or the run
 *  ended without finishing, else "stopped". */
export function bgStuckWordOf(kind: BgKind | undefined, why: string): string {
  return kind === 'workflow' && /\bfailed\b|ended without finishing/u.test(why) ? BG_FAILED_WORD : BG_STOPPED_WORD;
}

/** The state word, as the aria label and the sheet row's second line say it. */
export const BG_STATE_WORDS: Readonly<Record<BgState, string>> = {
  working: 'working',
  waiting: 'waiting',
  done: 'done',
  stuck: 'stuck',
  paused: 'paused',
};

/** ONE KIND'S OWN STATE WORD, small: {@link BG_STATE_WORDS}, except that a monitor that waits is
 *  "watching", which is its job (TRANSPARENCY.md section 1, part 3: "Watching for a monitor"), so
 *  its accessible name, its tip and its detail never say "waiting" beside a facts line that says
 *  "Watching" (the Wave 3a check, 29 Sep). */
export function bgStateWordOf(kind: BgKind | undefined, state: BgState, why = ''): string {
  if (state === 'stuck' && kind === 'workflow' && bgStuckWordOf(kind, why) === BG_FAILED_WORD) return BG_FAILED_WORD;
  return kind === 'monitor' && state === 'waiting' ? 'watching' : BG_STATE_WORDS[state];
}

/* ------------------------------------------------------------------------------------------------
 * THE WIRE: two optional lines on the one `lane_intel` answer (design 1.1)
 * --------------------------------------------------------------------------------------------- */

/** The tag of the background block's line, on every read. Match it WITH its trailing space, since
 *  `DMUX-BG` is a prefix of {@link BG_DETAIL_LINE_TAG}. The payload after the tag is an ordinary
 *  sidecar line (`DMUX-B64 <base64>`, `DMUX-ABSENT <words>`, `DMUX-UNREADABLE <words>`). */
export const BG_LINE_TAG = 'DMUX-BG';
/** The tag of the detail block's line, printed only when the dock asked for one item's detail. */
export const BG_DETAIL_LINE_TAG = 'DMUX-BGD';

/** The grammar version the first record names (`V 1`). */
export const BG_GRAMMAR_VERSION = 1;

/** Every record tag of the background block, in the order the far side prints them (design 1.2). */
export const BG_BLOCK_TAGS = [
  'V', 'MF', 'ML', 'MS', 'S', 'S-', 'P', 'K', 'KC', 'O', 'O-', 'W', 'WS', 'WR', 'A', 'AM', 'L', 'LM', 'CM', 'D', 'X',
] as const;
export type BgBlockTag = typeof BG_BLOCK_TAGS[number];

/** Every record tag of the detail block (design 1.3). The detail block opens with `V 1` too. */
export const BG_DETAIL_TAGS = ['V', 'T', 'M', 'E', 'J', 'JR', 'JA', 'JT', 'JT-', 'X'] as const;
export type BgDetailTag = typeof BG_DETAIL_TAGS[number];

/** A field the far side had nothing for. Free text fields are base64 and `-` means none. */
export const BG_NONE = '-';

/* The far side's caps, mirrored from crates/dmux-pty/src/lane_background.rs (S1) so a TypeScript
 * test can build a block at the edge. The Rust constants decide; these must equal them. */
/** The background block's raw cap before base64, 128 KiB (design 1.2). */
export const BG_BLOCK_MAX = 131_072;
/** The detail block's raw cap, 384 KiB (design 1.3). */
export const BG_DETAIL_MAX = 393_216;
/** Open checklist files sent, at most (design 1.2, `K`). */
export const BG_TASK_FILES_MAX = 40;
/** Bytes of one checklist file sent, at most (design 1.2, `K`). */
export const BG_TASK_FILE_BYTES = 8_192;
/** Bytes of an output's tail on the block (design 1.2, `O`). */
export const BG_WORK_TAIL = 320;
/** Output records sent, newest first, at most (design 1.2, `O`). */
export const BG_WORK_MAX = 16;
/** Workflow runs sent, by journal mtime, at most (design 1.2, `W`). */
export const BG_RUNS_MAX = 4;
/** A run whose terminal record is older than this is skipped, in seconds (design 1.2, `W`), unless
 *  its status is `killed`: a run the lane stopped is paused and stays for as long as its session. */
export const BG_RUN_ENDED_MAX_S = 1_800;
/** Started lines sent per run on the block (design 1.2, `WS`). */
export const BG_STARTED_LINES = 96;
/** Open agents sent, at most (design 1.2, `A`). */
export const BG_AGENTS_MAX = 12;
/** An agent record written within this many seconds is working and sends no fields (design 1.2). */
export const BG_AGENT_FRESH_S = 90;
/** Lines of an agent record the field grep reads, from its tail (design 1.2, `A`). */
export const BG_AGENT_TAIL_LINES = 8;
/** Bytes of each of those lines the grep sees (design 1.2, `A`: `cut -c 1-65536`). */
export const BG_AGENT_LINE_CUT = 65_536;
/** Records of the model list section read, at most (`ML` and `MS` together). */
export const BG_MODEL_LIST_ROWS = 64;
/** Codex worker log paths read, at most (design 1.2, `L`). */
export const BG_LOGS_MAX = 8;
/** Desk receipts read, newest first (design 1.2, `D`). */
export const BG_DESKS_MAX = 4;
/** Bytes of a log's tail on a detail (design 1.3, `T`). */
export const BG_DETAIL_TAIL = 8_192;
/** Started lines sent on a run's detail (design 1.3, `J`). */
export const BG_JOURNAL_LINES = 256;
/** Agents described on a run's detail, at most (design 1.3, `JA`). */
export const BG_RUN_AGENTS_MAX = 16;
/** A terminal record is sent whole only under this many bytes (design 1.3, `JT`). */
export const BG_TERMINAL_MAX = 262_144;

/* ------------------------------------------------------------------------------------------------
 * THE DETAIL KEY (design 1.3)
 * --------------------------------------------------------------------------------------------- */

/** What a detail asks about: a background task's output, one agent, one workflow run, or the nth
 *  log the Codex worker file names. */
export type BgDetailKind = 'task' | 'agent' | 'run' | 'codex';
export type BgDetailKey = `${BgDetailKind}:${string}`;
/** The key grammar. Rust whitelists the same pattern before any shell is built; the webview never
 *  sends a path. No `g` flag, so `.test` carries no state between calls. */
export const BG_DETAIL_KEY_RE = /^(task|agent|run|codex):[A-Za-z0-9_-]{1,64}$/;

/* ------------------------------------------------------------------------------------------------
 * THE BLOCK, PARSED (design 1.2 and 1.5). lib/backgroundRead fills these.
 * --------------------------------------------------------------------------------------------- */

/** `S <pid> <sid> <b64 cfg> <b64 tasksDir|-> <b64 transcript|->`: the lane's live claude, bound
 *  through Claude Code's own session registry and never through the sub-agent ledger. */
export interface BgSession {
  pid: number;
  sessionId: string;
  /** The live claude's CLAUDE_CONFIG_DIR, read off /proc/<pid>/environ. */
  configDir: string;
  /** `${TMPDIR:-/tmp}/claude-<uid>/<slug>/<sid>/tasks`, where each `<taskId>.output` lives. */
  tasksDir: string | null;
  /** `<cfg>/projects/<slug>/<sid>.jsonl`. */
  transcript: string | null;
  /** `SP <b64 transcript>`, one per file: the other session transcripts beside the live one, newest first, where the
   *  lane's earlier sessions are when it handed off to a fresh one (chat his messages, 9 Oct 2026). Not proved the
   *  lane's: the chat reads one only when its own head names the same lane (lib/laneChatFollow). Absent from a far
   *  side that prints none. */
  previous?: string[];
}

/** `P <pid> <0|1> <taskId|->`: one lane-shells pid, alive now or not, and for a shell the task id
 *  read off its fd 1. A monitor's stdout is a socket, so a monitor answers `-`. */
export interface BgPidRecord {
  pid: number;
  alive: boolean;
  taskId: string | null;
}

/** `K <b64 task file>`: one OPEN checklist item, the JSON file the lane's own task tools write.
 *  Every field is the file's own; a field the file did not carry is null or empty. */
export interface BgTaskRecord {
  id: string;
  subject: string | null;
  description: string | null;
  /** The present continuous form the task tools may carry ("Waiting for the walk sleep"). */
  activeForm: string | null;
  /** `pending`, `in_progress` or `completed`, as written; an unknown word travels as written. */
  status: string | null;
  blocks: readonly string[];
  blockedBy: readonly string[];
  owner: string | null;
}

/** `KC <open> <completed>`: how many checklist files are open and how many completed. */
export interface BgTaskCounts {
  open: number;
  completed: number;
}

/** How a background task's output ends (design 1.5). The two markers were measured: a line
 *  `[exited with code N]` or `[killed]`, each on its own line after a blank line. */
export interface OutputEnd {
  marker: 'exit' | 'killed' | null;
  /** N of `[exited with code N]`; null for `[killed]` and for no marker. */
  code: number | null;
  /** The last non blank line BEFORE the marker, which is the row's last event. */
  lastLine: string | null;
}

/** `O <taskId> <mtime> <size> <b64 last 320 bytes>`: a task the live ledger's work rows name. */
export interface BgOutputRecord {
  taskId: string;
  mtime: number;
  size: number;
  tail: string;
  end: OutputEnd;
}

/** `O- <taskId> <b64 reason>`: its output file is gone, or not yet written. */
export interface BgOutputGone {
  taskId: string;
  reason: string;
}

/** One started line of a workflow journal: `{"type":"started","key","agentId","label","phase"}`. */
export interface BgStartedLine {
  key: string | null;
  agentId: string | null;
  label: string | null;
  phase: string | null;
}

/** `W`, with its `WS` and `WR` folded in by run id: one workflow run of the live session.
 *
 *  `W <runId> <journalMtime> <started> <results> <status|-> <terminalMtime|-> <b64 name|->
 *  [<taskId|-> <b64 journal path|-> [<b64 description|->]]`
 *
 *  THE TWO TRAILING FIELDS ARE S0'S ADDITION to the design's seven, because a workflow row's link
 *  needs them and nothing else on the block carries them: while it runs the row opens its journal,
 *  and once done it opens `<tasksDir>/<taskId>.output` (design 1.6). The far side knows the journal
 *  path (it is iterating the run dirs) and reads the task id with one bounded grep of the terminal
 *  record or the launch result it already greps for the name. A seven field `W` is still valid and
 *  reads both as null, so a far side that prints neither costs a link, never the row.
 *
 *  THE TENTH FIELD, the script's `meta.description`, is the Wave 2 fix round's (design 0.1, rule 4:
 *  "The workflow pill reads as a sentence too: its description"). The far side reads it off the
 *  run's script copy, which it already globbed for the name, else the `summary` the Workflow tool
 *  wrote from that same meta.description on the run's final record or on the launch record in this
 *  session's transcript. The second source is what a resumed run needs: after a session handoff
 *  the journal is read under the new session while the copy stays under the one that launched it,
 *  and a run launched from a script path has no copy at all (the Wave 3a check, 29 Sep). A nine
 *  field `W` reads it as null. */
export interface BgRunRecord {
  runId: string;
  journalMtime: number;
  /** Started lines in the journal (M of "N of M"). */
  started: number;
  /** Result lines in the journal (N of "N of M"). */
  results: number;
  /** The terminal record's status (`completed` in every one measured), null while it runs. */
  status: string | null;
  terminalMtime: number | null;
  /** The workflow's name: the terminal record's, the inline script copy's, or the launch result's. */
  name: string | null;
  /** The script's own `meta.description` (`W`, the tenth field): off the run's script copy, else
   *  the summary its final record or its launch record carries; null when no source names one, or
   *  an older far side sent nine fields. */
  description?: string | null;
  taskId: string | null;
  journal: string | null;
  /** `WS`: the last started lines, oldest first. Empty when no `WS` came for this run. */
  startedLines: readonly BgStartedLine[];
  /** `WR`: agent ids that have a result line. Empty for `-` or no `WR`. */
  resultIds: readonly string[];
}

/** A pending tool call on an agent's last assistant entry. */
export interface BgPendingTool {
  /** The tool's name, `Bash`, `Agent`, `Workflow`, `Monitor` and so on. */
  name: string;
  /** The call's own description, when it wrote one. */
  description: string | null;
  /** A Bash call's `timeout` in ms, when it set one; the rule applies the default when null. */
  timeoutMs: number | null;
}

/** One message entry of an agent record, from the far side's field grep (design 1.2, `A`).
 *  `readLastEntry` returns the LAST line whose top level type is assistant or user. */
export interface LastEntry {
  role: 'assistant' | 'user' | null;
  /** An assistant entry that asked for a tool and has no result yet. */
  pendingTool: BgPendingTool | null;
  /** `end_turn`, `tool_use` and so on, as written. */
  stopReason: string | null;
  /** A user entry that carries a tool result, so the model is producing. */
  toolResult: boolean;
}

/** `A <agentId> <mtime> <size> <b64 fields|->`: one open agent. The fields come only when the
 *  record has been silent over {@link BG_AGENT_FRESH_S}; a fresher record is working by itself. */
export interface BgAgentRecord {
  agentId: string;
  mtime: number;
  size: number;
  /** The decoded grep output, `<line>:<match>` per line; null for `-`. */
  fields: string | null;
  last: LastEntry | null;
}

/** `L <n> <mtime> <size> <b64 log path> <b64 last line>`: the nth log the Codex worker file names. */
export interface BgLogRecord {
  n: number;
  mtime: number;
  size: number;
  path: string;
  lastLine: string | null;
}

/** `D <takeId> <finished|gone>`: one of the newest Astra desk receipts. */
export interface BgDeskRecord {
  takeId: string;
  outcome: 'finished' | 'gone';
}



export interface BgAgentModel {
  agentId: string;
  /** The model id as written, `claude-opus-5-5`; `modelName` in lib/backgroundStates says it. */
  model: string;
}

/** `LM <n> <model>`: the model the nth Codex log's own header names (`model: gpt-6-astra`, the line
 *  the Codex command line prints at the top of every round). */
export interface BgLogModel {
  n: number;
  model: string;
}

/** `CM <model> <mtime>`: the estate's Codex model setting (`CODEX_MODEL=` in
 *  ~/.dmux/estate/codex-model.conf) and when that file last changed, epoch seconds. A Codex round
 *  whose log names no model ran on this setting only when the file has not changed since the round
 *  started; otherwise its model is not reported, never guessed. */
export interface BgCodexSetting {
  model: string;
  mtime: number;
}

/** `ML <id> <family> <b64 display> <added or ->`: one row of the host's model list file, every field checked again on
 *  this side (lib/backgroundRead). A row that fails is skipped, never trusted. */
export interface BgModelListRow {
  /** A letter, then `a-z 0-9 . -`, at most 48: `claude-opus-6`. */
  id: string;
  /** `a-z` only: `opus`. */
  family: string;
  /** The list's own name for it, printable, at most 40 characters: `Opus 6`. */
  display: string;
  /** The day the row was added, `2026-11-11`, or null when the row gave none this side can read. */
  added: string | null;
}

/** `MF <mtime>` and the rows after it: the host's model list file, read whole (the owner, 11 Nov 2026: a new model
 *  shows with no app build). Absent from a block when the host has no such file. */
export interface BgModelList {
  mtime: number;
  rows: readonly BgModelListRow[];
  /** `MS <word>`: the word the host's lane switch answers to (`ids-1` once it takes an explicit id), or null. */
  switchWord: string | null;
}

/** `X <tag> <b64 reason>`: a section the far side could not read, or a record the parser could
 *  not use (then `tag` is that record's own tag and `reason` says which field failed). Named,
 *  never dropped. */
export interface BgAbsence {
  tag: string;
  reason: string;
}

/** The background block, parsed. */
export interface BackgroundBlock {
  kind: 'block';
  /** `V`'s number; null when the block carried no `V`. */
  version: number | null;
  /** `S`; null when the block carried `S-` or neither. */
  session: BgSession | null;
  /** `CX <b64 rollout>`, one per session: what the lane's own record says it ran on Codex, newest first. Absent on a lane
   *  that never did, and from a far side that prints none (lib/laneThread). */
  codexSessions?: string[];
  /** `S-`'s reason: no live claude for this lane on this host. */
  unbound: string | null;
  /** `SL`, on a block with `S-` only: the estate put this lane to sleep (lib/laneWake). Absent on every lane that is not
   *  asleep, waking or failing a wake by the sleep kit's own record, and from a far side that prints none. */
  sleep?: LaneSleepWord;
  pids: readonly BgPidRecord[];
  tasks: readonly BgTaskRecord[];
  taskCounts: BgTaskCounts | null;
  outputs: readonly BgOutputRecord[];
  outputsGone: readonly BgOutputGone[];
  runs: readonly BgRunRecord[];
  agents: readonly BgAgentRecord[];
  logs: readonly BgLogRecord[];
  desks: readonly BgDeskRecord[];
  /** `AM`: the model each listed agent's own transcript names. Optional so a block built by hand
   *  in a test before the transparency ask still type checks; absent reads as none. */
  agentModels?: readonly BgAgentModel[];
  /** `LM`: the model each Codex log's own header names. */
  logModels?: readonly BgLogModel[];
  /** `CM`: the estate's Codex model setting, when the lane host has one. */
  codexSetting?: BgCodexSetting | null;
  /** `MF`, `ML` and `MS`: the host's model list, or null when the block carried none (the host has no list file, or
   *  could not read it: then an `X ML` absence says why). Optional so a block built by hand still type checks. */
  modelList?: BgModelList | null;
  absences: readonly BgAbsence[];
  /** Whole lines whose tag this build does not know, verbatim. */
  unknown: readonly string[];
  /** True when the last line did not end in a newline (the cap cut it) and was dropped. */
  truncated: boolean;
}

/** The block, or the named reason there is none: the far side answered `DMUX-ABSENT` or
 *  `DMUX-UNREADABLE` for it. A far side that printed no `DMUX-BG` line at all (an older build)
 *  reads as `undefined` on `LaneIntelRead.background`, never as absent. */
export type BackgroundRead =
  | { kind: 'absent'; detail: string }
  | BackgroundBlock;

/* ------------------------------------------------------------------------------------------------
 * THE DETAIL, PARSED (design 1.3)
 * --------------------------------------------------------------------------------------------- */

/** `T <mtime> <size> <b64 last 8192 bytes>`: a task's output, or the nth Codex log. */
export interface BgDetailTail {
  mtime: number;
  size: number;
  tail: string;
  end: OutputEnd;
}

/** An agent's `meta.json`, the fields this build reads. Measured on a workflow agent:
 *  `{"agentType":"workflow-subagent","description":"...","workflowPhase":"Build","spawnDepth":1,...}`. */
export interface BgAgentMeta {
  agentType: string | null;
  description: string | null;
  workflowPhase: string | null;
  model: string | null;
}

/** `M` and `E` for `agent:<id>`, or one `JA` for `run:<id>`. */
export interface BgDetailAgent {
  /** Null for the `agent:` shape, whose key already names it. */
  agentId: string | null;
  mtime: number | null;
  size: number | null;
  meta: BgAgentMeta | null;
  fields: string | null;
  /** One entry per record line that has a message type, oldest first: the last eight entries a
   *  sub-agent's detail reads out in words. */
  entries: readonly LastEntry[];
  last: LastEntry | null;
}

/** One agent row of a terminal record's `workflowProgress` (measured shape, `type` workflow_agent). */
export interface BgProgressAgent {
  index: number | null;
  label: string | null;
  phaseIndex: number | null;
  phaseTitle: string | null;
  agentId: string | null;
  model: string | null;
  state: string | null;
  lastToolName: string | null;
  lastToolSummary: string | null;
  tokens: number | null;
  toolCalls: number | null;
  durationMs: number | null;
}

/** `JT <b64 terminal record>`: the fields of `<cfg>/projects/<slug>/<sid>/workflows/<runId>.json`
 *  this build reads. Measured keys: runId, taskId, workflowName, status, agentCount, durationMs,
 *  totalTokens, phases[{title, detail}], workflowProgress[]. */
export interface BgTerminalRecord {
  runId: string | null;
  taskId: string | null;
  workflowName: string | null;
  status: string | null;
  agentCount: number | null;
  durationMs: number | null;
  totalTokens: number | null;
  phases: readonly { title: string; detail: string | null }[];
  progress: readonly BgProgressAgent[];
}

/** The detail block, parsed. Which fields are set depends on the key the dock asked with. */
export interface BackgroundDetailRead {
  version: number | null;
  /** `T`, for `task:` and `codex:`. */
  tail: BgDetailTail | null;
  /** `M` and `E` together, for `agent:`. */
  agent: BgDetailAgent | null;
  /** `J`, for `run:`: every started line sent, oldest first. Null when no `J` came. */
  journal: readonly BgStartedLine[] | null;
  /** `JR`, for `run:`. */
  resultIds: readonly string[];
  /** `JA`, for `run:`, one per started agent. */
  agents: readonly BgDetailAgent[];
  /** `JT`, for `run:`, once the run has ended. */
  terminal: BgTerminalRecord | null;
  /** `JT-`'s reason: the terminal record is too large or unreadable. */
  terminalGone: string | null;
  absences: readonly BgAbsence[];
  unknown: readonly string[];
  truncated: boolean;
}

/* ------------------------------------------------------------------------------------------------
 * THE MODEL'S INPUT: the arrays the dock already holds (design 7, S7), plus the block
 * --------------------------------------------------------------------------------------------- */

/** One Codex or job worker as the dock's own `WorkerEntry` holds it (ComposerDock.tsx). Structural
 *  on purpose: the dock's local type satisfies it without being exported. */
export interface BgWorkerLike {
  read: CodexWorkerRead | null;
  item: CodexWorkerItem | null;
  row: LaneItem | null;
}

/** The lane's sub-agent ledger as `LaneIntelRead.subagents` holds it, structurally, so the dock
 *  passes its own read. `transcript` is optional because S2 adds it to the read (design 1.5); the
 *  relic test compares its basename with the bound session id. */
export type BgLedger =
  | { kind: 'absent'; detail: string }
  | {
    kind: 'items';
    pid: number | null;
    items: readonly LaneSubagentItem[];
    dropped: readonly LaneSubagentGone[];
    work?: readonly LaneWorkItem[];
    /** DMUX-DEAD's sentence; its items are empty by construction. */
    dead: string | null;
    transcript?: string | null;
  };

/** Everything the model is built from. */
export interface BgInput {
  host: string;
  lane: string;
  /** Epoch ms. */
  now: number;
  /** `LaneIntelRead.background`: undefined when the far side printed no `DMUX-BG` line. */
  background: BackgroundRead | undefined;
  /** The dock's `sidecarItems` (lane-shells, the bar's job copies removed); null when the host
   *  writes no shell sidecar, which the sheet's foot names. */
  shells: readonly LaneItem[] | null;
  /** The dock's `intelState.subagents`. */
  ledger: BgLedger;
  /** The dock's `codexEntries` and `jobEntries`, split by its own `isCodexEntry`. */
  codexEntries: readonly BgWorkerLike[];
  jobEntries: readonly BgWorkerLike[];
  /** The dock's `agentReads`: the TUI's sub-agent and workflow rows, the session row removed. */
  agentReads: readonly TaskRead[];
  /** What the previous read left, so a vanished row can end at its own stamp (design 2.1). */
  memory: BgMemory;
}

/* ------------------------------------------------------------------------------------------------
 * SOURCES: one piece of background work, joined from its inputs, before any state is decided
 * --------------------------------------------------------------------------------------------- */

/** A shell or a monitor: the estate sidecar's row joined to the ledger's work row. */
export interface BgWorkSource {
  kind: 'shell' | 'monitor';
  /** The row key, stable across reads (see {@link BgRow.key}). */
  key: string;
  /** The sidecar's row; null for an ended row known only from the ledger's work list. */
  item: LaneItem | null;
  /** The ledger's work row `workRowTitles` joined to it; null on a relic ledger or no join. */
  work: LaneWorkItem | null;
  /** The background task id: `work.task`, else the `P` record's fd 1 reading. */
  taskId: string | null;
  /** The words the join chose for it: the sidecar's purpose, else the work row's title. */
  title: string | null;
}

/** A sub-agent: a live ledger item, or a TUI row when the ledger is a relic, or an ended item. */
export interface BgSubagentSource {
  kind: 'subagent';
  key: string;
  item: LaneSubagentItem | null;
  task: TaskRead | null;
  /** The ledger's `dropped[]` entry, once the ledger has ended it. */
  gone: LaneSubagentGone | null;
  /** A sub-agent (or a dispatcher the sidecar files as `worker`) the lane only DECLARED in its
   *  shells sidecar. A declaration is a claim, so it is listed only where the ledger and the screen
   *  both answered nothing, exactly as the sub-agents count reads it (bottom bar Wave 2). */
  declared?: LaneItem | null;
}

/** A workflow run: `W` for runs of the live session, the TUI's workflow row when it is on screen,
 *  and every ledger item folded into it (harness `workflow`, or the `workflow-subagent`
 *  placeholder label, design 1.6). Workflow agents never get pills of their own. */
export interface BgWorkflowSource {
  kind: 'workflow';
  key: string;
  runId: string | null;
  task: TaskRead | null;
  items: readonly LaneSubagentItem[];
}

/** A Codex round or a job. */
export interface BgWorkerSource {
  kind: 'codex' | 'job';
  key: string;
  entry: BgWorkerLike;
  /** The entry's position among the worker file's log paths: `L`'s n and the `codex:<n>` key. */
  n: number | null;
}

export type BgSource = BgWorkSource | BgSubagentSource | BgWorkflowSource | BgWorkerSource;

/* ------------------------------------------------------------------------------------------------
 * RULES (design 2). lib/backgroundStates holds them.
 * --------------------------------------------------------------------------------------------- */

/** Where a press takes the reader: a file on the lane host, which the doc pane opens through
 *  `openDoc({kind: 'remote', host, path})`, or the reason there is nothing to open. `what` picks
 *  the button's words ({@link BG_OPEN_WORDS}). */
export type BgLink =
  | { kind: 'remote'; host: string; path: string; what: BgLinkWhat }
  | { kind: 'gone'; reason: string };
export type BgLinkWhat = 'log' | 'record' | 'journal' | 'result';

/** What every rule returns (design 2): the state and the one sentence why, the last event in
 *  words and when, when it ended, and where a press goes. Stamps are epoch ms. */
export interface BgVerdict {
  state: BgState;
  why: string;
  lastEvent: string | null;
  lastAt: number | null;
  endedAt: number | null;
  link: BgLink;
}

/** What every rule may consult beyond its own source. */
export interface BgRuleContext {
  /** Epoch ms. */
  now: number;
  host: string;
  /** The parsed block; null when there is none, and every rule still answers. */
  block: BackgroundBlock | null;
  /** The relic sentence when the ledger cannot be trusted (design 2.1); work and sub-agent rows
   *  then take NO state from the ledger. */
  relic: string | null;
  /** Every source of this read, for the rules that look sideways (a monitor's same label
   *  successor, a pending Agent tool taking its child's state). */
  peers: readonly BgSource[];
}

/** The rules as one injectable set, so the model's tests run on stub rules (design 7, S5). */
export interface BgRules {
  verdict: (source: BgSource, ctx: BgRuleContext) => BgVerdict;
  relic: (ledger: BgLedger, block: BackgroundBlock | null) => string | null;
  waiting: (block: BackgroundBlock) => BgWaiting | null;
}

/* Every constant below carries its measured source from the design. The rules read them from
 * here; lib/backgroundStates re-exports them so a reader of the rules finds them beside the rules. */

/** A done pill stays one minute after its OWN end stamp, then leaves through the existing
 *  departure (design 2.1). A done learned more than a minute late goes straight to the sheet. */
export const DONE_PILL_MS = 60_000;
/** Done rows stay in the sheet's Ended group for 30 minutes, so their receipt is one press away. */
export const DONE_SHEET_MS = 1_800_000;
/** A stuck pill holds until a same label successor starts, or for 60 minutes (design 2.1). */
export const STUCK_HOLD_MS = 3_600_000;
/** A label or purpose leading with one of these waits rather than works (design 2.2; measured
 *  examples: "Wait for the TikTok signature mail", "Clock wait"). */
export const WAIT_WORDS = /^(wait|waiting|watch|watching|wake|backstop)\b/i;
/** A command that is a wait loop: sleep, until, while kill -0, tail -F, inotifywait (design 2.2). */
export const WAIT_COMMAND_RE = /(?:^|[\s;&|(])(?:sleep|until|inotifywait)\b|\bwhile\s+kill\s+-0\b|\btail\s+-F\b/;
/** An exit code at or above this is a signal: "stopped by a signal" (design 2.2; exit 144 is
 *  common, measured). */
export const SIGNAL_EXIT_MIN = 128;
/** A killed monitor whose same label successor started within this many seconds of its end was
 *  re-armed (design 2.3; measured on dmux: bvgfvuflm ended `[killed]`, blwybovqi live). */
export const REARM_WINDOW_S = 120;
/** The estate standard Monitor timeout, `timeout_ms` 1800000 (design 2.3, rule 7). */
export const MONITOR_TIMEOUT_S = 1_800;
/** A killed monitor whose run lasted from this many seconds ... */
export const MONITOR_LAPSE_MIN_S = 1_795;
/** ... to this many, with no successor, "lapsed and was not re-armed" (design 2.3). */
export const MONITOR_LAPSE_MAX_S = 1_815;
/** A sub-agent silent past this with no pending tool is stuck. Over 16,256 gaps in 300 agent
 *  transcripts: p50 3.1 s, p99 58.6 s, max 301 s (design 2.4, reader). */
export const SUBAGENT_SILENCE_S = 600;
/** A Bash call with no `timeout` waits this long (design 2.4). */
export const BASH_DEFAULT_TIMEOUT_MS = 120_000;
/** The Bash tool's own cap on `timeout` (design 2.4). */
export const BASH_MAX_TIMEOUT_MS = 600_000;
/** A pending Bash is stuck this long past its timeout (design 2.4). */
export const BASH_GRACE_S = 60;
/** Any other pending tool is stuck past this (design 2.4). */
export const OTHER_TOOL_S = 900;
/** A ledger item with proof `unproven` is stuck past this (design 2.4). */
export const UNPROVEN_S = 600;
/** A started workflow agent with no record file after this long makes its run stuck (design 2.5). */
export const WORKFLOW_RECORD_WAIT_S = 60;
/** An exec Codex row whose log has been silent past this is stuck: the worker writer's own wedge
 *  figure, dmux-codex-worker-writer.py:442 (design 2.6). */
export const CODEX_LOG_SILENCE_S = 1_800;
/** A desk whose liveness reads UNPROVEN or UNKNOWN past this is stuck: writer :504 (design 2.6). */
export const DESK_DEAD_S = 300;

/* ------------------------------------------------------------------------------------------------
 * THE WAITING ON LINE (design 5). lib/waitingOn holds the rule.
 * --------------------------------------------------------------------------------------------- */

/** Which branch of design 5's rule produced the line. `now` draws `data-bg-now`. */
export type BgWaitingRule = 'unbound' | 'wait' | 'blocked' | 'now';

export interface BgWaiting {
  rule: BgWaitingRule;
  /** The line, whole: "Waiting for X", "Waiting on <subject>", "Now: <activeForm>", or
   *  {@link BG_WAITING_UNBOUND}. */
  text: string;
  /** The checklist task the line came from, which the tip names; null for `unbound`. */
  taskId: string | null;
  /** How many further tasks matched the same branch, counted in the tip. */
  more: number;
}

/** Branch 1's line, verbatim from the design. */
export const BG_WAITING_UNBOUND = 'No checklist: this lane has no live session on record.';
/** Branch 3's lead. */
export const BG_WAITING_ON = 'Waiting on ';
/** Branch 4's lead. */
export const BG_WAITING_NOW = 'Now: ';
/** The tip's source clause (design 5, item 2). */
export const BG_WAITING_SOURCE = "from the lane's checklist";

/* ------------------------------------------------------------------------------------------------
 * THE MODEL (design 2.1, 3 and 5). lib/backgroundWork builds it.
 * --------------------------------------------------------------------------------------------- */

/** One workflow run's own readings, on its row. */
export interface BgWorkflow {
  runId: string | null;
   
  name: string;
  /** The phases of its open agents, in journal order. Two at once reads "2 phases" on the pill. */
  phases: readonly string[];
  /** N of "N of M done": result lines, or the TUI's own count when its row is on screen. */
  done: number;
  /** M: started lines so far, or the TUI's own total. */
  started: number;
  /** The TUI row's `n failed`, when it printed one. */
  failed: number | null;
  /** The TUI row's elapsed and tokens clauses, verbatim, when on screen. */
  elapsed: string | null;
  tokens: string | null;
  taskId: string | null;
  /** The TUI row's `n queued`, when it printed one; optional so an older hand built row still
   *  type checks. */
  queued?: number | null;
  /** EVERY AGENT THE RUN HAS STARTED, in the order its journal started them, each with its own
   *  state and the model its transcript proves (TRANSPARENCY.md section 3: "A dynamic workflow
   *  shows its whole team"). The progress strip draws one segment each, and the detail one row
   *  each. Optional so a row built by hand in a test before the transparency ask still type checks;
   *  absent or empty draws no strip. */
  agents?: readonly BgFlowAgent[];
}

/** ONE AGENT OF A WORKFLOW RUN, as the strip and the detail's team list read it. */
export interface BgFlowAgent {
  agentId: string;
  /** The label the run gave it, as written; the surfaces say it through the plain sentence rule. */
  label: string | null;
  /** The phase it was started in, as written; null for none. */
  phase: string | null;
  /** Done when the journal holds its result; else the sub-agent rule over its own record (design
   *  2.4); waiting when no record of it has been written yet. Stuck draws clay on the strip. */
  state: BgState;
  /** The model id its own transcript names; null when not reported. */
  model: string | null;
}

/** WHERE A ROW'S MODEL CAME FROM (TRANSPARENCY.md section 2):
 *  - `record`: the work's own record proves it (a transcript's first assistant message, or a Codex
 *    log's own header);
 *  - `setting`: a Codex round whose log names none, read from the estate's Codex model setting that
 *    was in force when the round started; the detail says so, the pill and the row do not;
 *  - `none`: the work runs no AI model (a shell, a monitor, a scheduled job);
 *  - `unreported`: it runs one and no record says which, so it reads "Model not reported". */
export type BgModelSource = 'record' | 'setting' | 'none' | 'unreported';

/** THE MODEL FACT OF ONE ROW. */
export interface BgRowModel {
  /** The model ids, most used first; empty for `none` and `unreported`. */
  ids: readonly string[];
  /** For a workflow, how many of its agents ran on each id, in the same order; for anything else
   *  one per id. */
  counts: readonly number[];
  source: BgModelSource;
}

/** One piece of background work, decided: a pill on the bar and a row on the sheet. */
export interface BgRow extends BgVerdict {
  /** Stable across reads and unique on the lane: `data-bg-key`, the memory's key, and the anchor
   *  selector of its detail. S5 composes it as `<kind>:<id>`, the id being the task id, pid, agent
   *  id, run id or worker label that names it, so the key survives a row changing state. */
  key: string;
  kind: BgKind;
  /** The purpose sentence, whole (a workflow's name). The pill takes `chipWords` at four words; the
   *  tip and the sheet carry it whole. */
  purpose: string;
  /** The command, for a shell or monitor detail. */
  command: string | null;
  /** When it started, epoch ms, for the run time and the newest first order. */
  startedAt: number | null;
  /** The key the detail asks `lane_intel` with; null when no detail read applies. */
  detail: BgDetailKey | null;
  /** Set on a workflow row only. */
  workflow: BgWorkflow | null;
  /** What it was built from, for the detail's body (a Codex row's worker entry, a sub-agent's
   *  model word). */
  source: BgSource;
  /** The model it runs on, proved by its own record (TRANSPARENCY.md section 2). Optional so a row
   *  built by hand in a test before the transparency ask still type checks; absent reads as the
   *  kind's own default (no AI model for a shell, a monitor or a job, not reported otherwise). */
  model?: BgRowModel;
}

/** One group of the sheet. */
export interface BgGroup {
  kind: BgKind;
  rows: readonly BgRow[];
}

/** Everything the bar and the sheet draw. */
export interface BgModel {
  /** The item pills, sorted by {@link BG_STATE_ORDER} then newest start first: every live row, a
   *  done row inside its {@link DONE_PILL_MS}, a stuck row inside its {@link STUCK_HOLD_MS}. */
  pills: readonly BgRow[];
  /** The sheet's kind groups in {@link BG_KINDS} order; a kind with no rows has no group. */
  groups: readonly BgGroup[];
  

  ended: readonly BgRow[];
  waiting: BgWaiting | null;
  /** The foot's sentences: every named absence, one sentence each (design 5, item 5). */
  foot: readonly string[];
  /** The opener's count: every row in `groups`. */
  total: number;
  /** The relic sentence, when the ledger belongs to an earlier session. */
  relic: string | null;
  /** When the next done pill leaves, epoch ms: the one `setTimeout` the dock sets. */
  nextExpiry: number | null;
  /** When the reading was taken, epoch ms, for the foot's age. */
  readAt: number | null;
  /** The estate's Codex model setting as the lane host read it (`CM`, `CODEX_MODEL=` in
   *  codex-model.conf), for the Codex gauge's name; absent or null when the far side read none. */
  codexSetting?: BgCodexSetting | null;
  

  heldUnopened?: ReadonlyMap<string, number>;
}

/** One row as the memory keeps it. */
export interface BgRemembered {
  row: BgRow;
  /** Epoch ms, the first read that saw it. */
  firstSeenAt: number;
  /** Epoch ms, the last read that saw it live. */
  lastSeenAt: number;
  

  goneAt: number | null;
}

/** What one lane's previous reads left, in app memory only (design 2.1): a module level Map in
 *  lib/backgroundWork keyed by `subagentLaneKey(host, lane)`. */
export interface BgMemory {
  rows: ReadonlyMap<string, BgRemembered>;
  /** Epoch ms of the read that wrote it; null for an empty memory. */
  at: number | null;
  

  opened?: ReadonlyMap<string, number>;
  /** The failed workflows whose hold a same words successor ended, by key, each with that end (epoch
   *  ms: the read that first saw the successor, or the hour any stuck row is held, whichever is
   *  sooner), kept while the row is remembered, so the hold stays ended after the successor itself is
   *  forgotten (check Y3, 6 Oct 2026). Absent when none is. */
  superseded?: ReadonlyMap<string, number>;
}

/** What one build returns: the model to draw and the memory to keep for the next read. */
export interface BgBuild {
  model: BgModel;
  memory: BgMemory;
}

/** The Ended group's cap (design 5, item 4). */
export const BG_ENDED_MAX = 6;




export const BG_ATTR = {
  /** On each item pill; value the kind id. */
  pill: 'data-bg-pill',
  /** On each item pill; value the row key. The detail anchors on it. */
  key: 'data-bg-key',
  /** On each item pill and each sheet row; value the state. */
  state: 'data-state',
  /** The kind word's span; value the kind id, text the kind word. */
  kind: 'data-bg-kind',
  /** The purpose's span, capped at {@link BG_PILL_PURPOSE_CH}. */
  purpose: 'data-bg-purpose',
  /** A workflow pill's phase span, capped at {@link BG_PILL_PHASE_CH}. */
  phase: 'data-bg-phase',
  /** A workflow pill's "4 of 9 done". */
  tally: 'data-bg-tally',
  /** The state mark; value the state. */
  mark: 'data-bg-state',
  /** The one pill all of a lane's monitors share; the monitors sheet anchors on it. */
  monitors: 'data-bg-monitors',
  /** A count pill (shells or jobs); value the kind id. Its sheet anchors on it. */
  count: 'data-bg-count',
  /** A detail's body; value the kind id. */
  detail: 'data-bg-detail',
  /** A detail's last output lines, in mono. */
  detailLines: 'data-bg-detail-lines',
  /** A detail's Open button. */
  openLink: 'data-bg-open-link',
  /** The Waiting on line at the top of the sheet. */
  waiting: 'data-bg-waiting',
  /** On the Waiting on line when it is branch 4, "Now: ...". */
  now: 'data-bg-now',
  /** A sheet group; value the kind id or {@link BG_ENDED_GROUP}. */
  group: 'data-bg-group',
  /** A sheet row; value the row key. */
  row: 'data-bg-row',
  /** ListSheet's own attribute; value {@link BG_SHEET_KIND} or {@link BG_ITEM_SHEET_KIND}. */
  listSheet: 'data-list-sheet',
} as const;

/** The Background sheet's `data-list-sheet` and `ListKind`. */
export const BG_SHEET_KIND = 'background';
/** One pill's detail's `data-list-sheet` and `ListKind`. */
export const BG_ITEM_SHEET_KIND = 'item';
/** The Ended group's `data-bg-group`. */
export const BG_ENDED_GROUP = 'ended';


export const BG_OPENER_WORD = 'Background';


export const BG_MONITORS_WORD = 'Monitors';
/** The monitors pill's `data-bg-key`: no row key has this form (a row key is `<kind>:<id>` and no
 *  kind is `monitors`), so the fit and the departures keep it apart from every row. */
export const BG_MONITORS_KEY = 'monitors:all';
/** The shells sheet's and the jobs sheet's `data-list-sheet` and `ListKind`, which their count
 *  pills open. */
export const BG_COUNT_SHEET_KINDS: Readonly<Record<BgCountKind, 'shells' | 'jobs'>> = {
  shell: 'shells',
  job: 'jobs',
};
/** The Codex sheet's `data-list-sheet` and `ListKind`, which the Codex gauge opens. */
export const BG_CODEX_SHEET_KIND = 'codex';
/** The stuck mark's word, in `--t-accent-2`. */
export const BG_STUCK_WORD = 'stuck';


export const BG_PAUSED_WORD = 'Paused';
/** A removed output file's words; such a row offers no press (design 4). */
export const BG_LOG_REMOVED = 'log removed';
/** The detail's Open button, by what the link opens (design 4). */
export const BG_OPEN_WORDS: Readonly<Record<BgLinkWhat, string>> = {
  log: 'Open log',
  record: 'Open record',
  journal: 'Open journal',
  result: 'Open result',
};
/** The separator of a sheet row's second line, "<state> · <run time> · <last event> · <age>". */
export const BG_ROW_SEPARATOR = ' · ';
/** The Background sheet's width, the shells sheet's (design 5). */
export const BG_SHEET_WIDTH_PX = 460;
/** Words and caps of the pill face (design 3, item 3). */
export const BG_PILL_PURPOSE_WORDS = 4;
export const BG_PILL_PURPOSE_CH = 20;
export const BG_PILL_WORKFLOW_NAME_CH = 18;
export const BG_PILL_PHASE_WORDS = 2;
export const BG_PILL_PHASE_CH = 14;
/** Output lines a shell or monitor detail shows, at most (design 4). */
export const BG_DETAIL_LINES_MAX = 12;
/** Message entries a sub-agent detail reads out, at most (design 4). */
export const BG_DETAIL_ENTRIES_MAX = 8;

/** The foot's fixed sentences (design 5, item 5). */
export const BG_FOOT = {
  relic: "This lane's sub-agent ledger belongs to an earlier session, so its monitors show no last event and its sub-agents come from the screen.",
  noShells: 'This host writes no shell sidecar, so shells and monitors are not listed.',
} as const;

/** The why a stub rule answers until its slice lands, so a stub is never mistaken for a reading. */
export const BG_RULE_NOT_BUILT = 'rule not built';

/** THE ARIA LABEL FORMAT, "<Kind>: <purpose>, <state>" (design 3; for example "Sub-agent: Read the
 *  lane, waiting", and a monitor's own word, "Monitor: Watch the hub for changes, watching"). A pure
 *  format, kept beside the words it joins so the pill, its tests and the walk agree by
 *  construction. */
export function bgAriaLabel(kind: BgKind, purpose: string, state: BgState): string {
  return `${BG_KIND_WORDS[kind]}: ${purpose}, ${bgStateWordOf(kind, state)}`;
}

/** THE TALLY FORMAT, "4 of 9 done" (design 3, item 3). */
export function bgTallyText(done: number, started: number): string {
  return `${done} of ${started} done`;
}

/** The tip function every surface takes (lib/tips `useTip`). */
export type BgTip = (text: string | null | undefined) => string | undefined;
