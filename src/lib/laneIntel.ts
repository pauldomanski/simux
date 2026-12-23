


import { invoke } from '@tauri-apps/api/core';
import { readHubStamp, readHubWaiting, type HubServerClock, type HubWaitingJob } from './hubWaiting';
import { isTauri } from './pty';
/* A lane read is a chat read: eval media waits behind it (lib/chatReads). */
import { countedChatRead } from './chatReads';
import { noteBoot } from './bootJournal';
import { noteLaneIntelSession } from './laneRestart';
import { isPublicEdition } from './edition';
import { keptAgeWord } from './laneKeptReading';
import { askOnce, NOT_AVAILABLE } from './machineLacks';
import type { HostKey } from './presence';
import { firstLaneWait } from './waitingOnLane';
import { readLaneJobsJson, type LaneJob, type LaneJobsRead } from './laneJobs';
import { emptyBackgroundDetail, readBackgroundBlock, readBackgroundDetail } from './backgroundRead';
import { noteModelCatalog } from './modelCatalog';
import {
  BG_DETAIL_KEY_RE, BG_DETAIL_LINE_TAG,
  type BackgroundDetailRead, type BackgroundRead,
} from './backgroundTypes';
import {
  subagentProofLive,
  subagentProofWord,
  workerProofMark,
  workerProofSentence,
} from './workerStrings';



export type LaneItemKind = 'shell' | 'monitor' | 'codex' | 'subagent' | 'python' | 'worker' | 'dispatcher';

/** The kinds the Codex chip counts: a Codex round or a python process running
 * one. A generic worker is the Claude wrapper that dispatched the round, so
 * it belongs with the Claude sub-agent and never inside this population. */
export const WORKER_KINDS: readonly LaneItemKind[] = ['codex', 'python'];

/** WHICH WORKERS ARE CODEX ROUNDS, for every surface that counts them (dmux, 2026-09-19).
 *  codex, python and the Astra desk count as Codex; `job` and any word this build has not
 *  been taught do not, and an item with no kind word is a codex round, as it always was.
 *  The dock's two chips and the rail row's words split on this one predicate, so the rail
 *  can never call a job a Codex agent while the dock beside it calls it a job. */
export const CODEX_CHIP_KINDS: readonly string[] = [...WORKER_KINDS, 'desk'];
export function isCodexKindWord(kind: string | null | undefined): boolean {
  return CODEX_CHIP_KINDS.includes(kind ?? 'codex');
}

/** Is this sidecar item one the WORKERS chip draws? */
export function isWorkerKind(kind: LaneItemKind | null): boolean {
  return kind !== null && WORKER_KINDS.includes(kind);
}

/** A Claude wrapper that launches another runtime is a dispatcher, not the
 * runtime it launched. Both estate spellings live under the Claude heading. */
export function isDispatcherKind(kind: LaneItemKind | null): boolean {
  return kind === 'worker' || kind === 'dispatcher';
}



export interface LaneItem {
  /** Null when the estate wrote a word this app does not know. The item is
   *  still here: unplaced is not the same as absent, and only one of those two
   *  is safe to draw as nothing. */
  kind: LaneItemKind | null;
  /** The estate's word for this item, exactly as written, whatever it was.
   *  Present even when `kind` resolved, so a relay is always checkable. */
  kindWord: string | null;
  /** The one-to-three-word label the ROW shows. */
  label: string | null;
  /** The STE sentence the UNFOLD shows. */
  purpose: string | null;
  /** How the estate came by that sentence: `declared`, `known` or `raw`.
   *  Relayed as written - an unrecognised word is shown, never mapped. */
  source: string | null;
  /** The same question asked of the PURPOSE alone, which the live file carries
   *  beside `source` and the stated schema does not name. Read because it is
   *  there; absent on a file that does not write it. */
  purposeSource: string | null;
  /** A pid a probe on the lane host could signal, or null. THE PID LAW
   *  (WORKERBAR, 2026-08-23): the estate writes `pid: 0` for a row whose
   *  process it could not prove on the lane host, because the row runs on
   *  another machine or was registered without one, and zero addresses the
   *  caller's own process group rather than any worker. So zero, one and any
   *  unsafe number read as NO pid here, never as a figure to draw, and the
   *  row's own {@link LaneItem.proof} says what stands in its place. */
  pid: number | null;
  /** The command, as the estate elided it. Never re-elided here. */
  command: string | null;
  /** Epoch SECONDS, the estate's own stamp. */
  startedAt: number | null;
  /** HOW THE ESTATE KNOWS THIS ROW IS RUNNING, in its own word (WORKERBAR,
   *  dmux's contract of 2026-08-23 19:10Z): `observed` (the lane host saw the
   *  pid in its own process table), `heartbeat` (the row runs on another
   *  machine and a heartbeat file on the lane host was fresh at the bar's
   *  last render), or `declared` (registered, and unprovable from the lane
   *  host; the bar claims such a row for ten minutes and then stops). Null on
   *  a row written before the word existed, which is every row the bar's own
   *  process walk found, and reads as observed. Relayed as written, never
   *  mapped: the surface draws the three words it knows and shows any other
   *  as it came. */
  proof: string | null;
}

/** The three words a proof may be, and what each one draws. */
export type ProofWord = 'observed' | 'heartbeat' | 'declared';

/** How long a declared worker claims before the estate stops drawing it,
 *  in SECONDS from its own start stamp: the contract's 600, the bar's own
 *  number. The worker file reader applies the same bound to a registry
 *  entry it cannot prove, so the app's own read of the registry never
 *  outlives the bar's. */
export const WORKER_DECLARED_TTL_S = 600;

/** One Codex worker, as `codex_workers@1` describes it. */
export interface CodexWorkerItem {
  label: string | null;
  /** The worker's log on the lane host, for the operator who wants to read it. */
  log: string | null;
  /** The account assigned to this worker, when its writer knows it. */
  account: string | null;
  

  accountKind: 'apikey' | 'unattributed' | null;
  accountNote: string | null;
  codexHome: string | null;
  /** The pid the registry recorded, AS RECORDED. It is a fact about `host`
   *  and about nothing else: a foreign pid is carried for the detail line
   *  and is never the figure the row draws, because the lane host's probe
   *  never ran against it (the pid law). Null when unrecorded or unsafe. */
  pid: number | null;
  /** THE CLOCK THAT BOUNDS A DECLARED CLAIM, and only that. A writer with no
   *  pid this host can signal is trusted for {@link WORKER_DECLARED_TTL_S}
   *  from this stamp, so a writer whose worker outlives ten minutes REFRESHES
   *  it every beat to stay inside the bound. The desk writer does exactly
   *  that and says so. It is therefore NOT the run's age: read
   *  {@link CodexWorkerItem.runSince} for that. */
  startedAt: number | null;
  /** WHEN THE RUN ACTUALLY BEGAN, for a writer that carries a stamp its own
   *  beats do not refresh. Today that is the desk alone, whose `taken_at` is
   *  written at the take. Null everywhere else, and a surface with no value
   *  here falls back to {@link CodexWorkerItem.startedAt}, which is what
   *  every row did before this field existed.
   *
   *  WHY IT IS A SECOND FIELD AND NOT A CORRECTION OF THE FIRST: `startedAt`
   *  is load bearing for the ten minute bound above, and a desk running three
   *  hours would VANISH from the dock if its writer stopped refreshing it.
   *  One stamp cannot answer both questions, so there are two. */
  runSince: number | null;
  /** THE JOB'S OWN ID ON THE HUB, the desk block's `take_id` (ship L item 9, CONTRACT-9.md 9h): the
   *  key the worker file's `hub_slots` names this job's computer by. Present only on a row whose
   *  desk block carries one, so every other row reads exactly as it did. */
  deskTakeId?: string;
  /** The machine the registry says the worker runs on, verbatim
   *  (`Example-MacBook.local` for the sales lane's Mac build). Null when the
   *  registry did not say, which by the registry's own contract means the
   *  lane host. */
  host: string | null;
  /** The registry's own word for what the worker is (`python`, `codex`,
   *  `worker`), null when it did not say. Drawn as the row's own word; a
   *  file called codex_workers carries codex rounds by default. */
  kind: string | null;
  /** What the worker is doing, in the registry's words (`purpose`, or the
   *  `command` older writers recorded). */
  purpose: string | null;
  /** THE SESSION'S CPU SECONDS, the ACTIVITY reading that stands BESIDE the
   *  attribution pid and never in place of it.
   *
   *  WHY THERE ARE TWO NUMBERS AND NOT ONE (steward, 2026-09-09 02:5xZ, and the
   *  constraint is theirs). {@link CodexWorkerItem.pid} is CORRECT for
   *  attribution, which is what rule 15 built it for, and MISLEADING for
   *  activity: the auditor's row named pid 392512, comm MainThread, cpu
   *  00:00:00, while its child 392534 was the round carrying 3h43m. Two lanes
   *  read that row as activity within one hour and both were wrong. The fix is
   *  a quantity ADDED beside the pid, never the busiest descendant swapped in,
   *  because a row that swapped identity would read better and attribute worse.
   *
   *  IT IS A SUM OVER A SESSION, not over a process tree, and that is what makes
   *  the writer cheap: descendants need a pid to ppid table, sessions need one
   *  flat pass. The measured round had four processes in one session summing to
   *  3.73 hours, including a child that had its OWN process group, which is why
   *  the key is the session and not the group.
   *
   *  NULL IS THE ORDINARY VALUE TODAY and this surface draws nothing for it. The
   *  writer half is the estate's and has not landed; a row without the field
   *  reads exactly as it read before the field existed.
   *
   *  A MISS UNDERCOUNTS AND CANNOT LIE ABOUT IDENTITY. A child that calls
   *  setsid leaves the session and is not counted, so the worst case is a figure
   *  that is too small. Nothing here can produce a wrong pid, break the row, or
   *  lose attribution, because it never touches the attribution path. */
  sessionCpuSeconds: number | null;
  /** THE READER'S VERDICT (WORKERBAR). `observed` when the lane host's
   *  `kill -0` proved the recorded pid and the entry names no other host;
   *  `declared` when the entry runs on another machine or recorded no pid
   *  the lane host could signal, so no local probe applies and the registry
   *  entry stands on its own word for {@link WORKER_DECLARED_TTL_S}. The
   *  reader never answers `heartbeat`: a heartbeat is a file the BAR checks
   *  at render and carries on the shells sidecar's rows. */
  proof: ProofWord;
}

/** The deepest helper level this reader keeps. Direct lane children are depth
 *  zero, so a value of eight keeps nine visible levels while bounding work on
 *  an untrusted sidecar file. */
export const LANE_AGENT_MAX_DEPTH = 8;

/** One running subagent, as the lane's own ledger (`lane_subagents@1`, written
 *  by the estate's subagent hook) describes it.
 *
 *  THE LABELS ARE FIFO APPROXIMATE AND THE HOOK SAYS SO: SubagentStop carries
 *  no link to the tool call that started the finishing subagent, so the hook
 *  removes the oldest item. The COUNT is exact (starts minus stops, saturating
 *  at the hook's cap of 12); a label can stand for a sibling when several
 *  finish out of order, which is why the tip lists them as what is running
 *  rather than claiming an order. */
export interface LaneAgentNode {
  /** The CLI's own agent id, which is also the id the lane's transcript
   *  writes. Corrected 2026-08-23: this said `<session_id:seq>`, copied from a
   *  header the hook itself has since corrected against a measured payload. */
  id: string | null;
  /** The Task tool call's own description, or the head of its prompt. */
  label: string | null;
  /** The explicit model override recovered by the writer's transcript-tail
   *  lift. Null means the writer captured no model claim. A bounded miss or a
   *  parallel sibling association can also produce null, so it never proves
   *  inheritance. */
  model: string | null;
  startedAt: number | null;
  /** THE WRITER'S OWN VERDICT ON THIS ITEM (LEDGERPID, 2026-08-23; PILLS,
   *  2026-08-24). `open` means the lane's transcript names this sub-agent and
   *  has not ended it; `ledger` means the CLI's own agent records beside the
   *  transcript hold it and have not ended it (a workflow agent, which the
   *  transcript never names); `pending` means nothing has named it yet and
   *  something explains that; `unproven` means nothing names it and nothing
   *  does. Null on a ledger written before the reconciler existed, which
   *  reads exactly as it always did: counted, unqualified. Relayed as
   *  written: a word this build has not met travels as it came. */
  proof: string | null;
  /** The writer's one sentence for a `proof` that is not `open`. */
  why: string | null;
  /** Which record proved it, in the hook's word: `agent` for a plain Agent
   *  call's record, `workflow` for a workflow agent's. Null when the hook
   *  found no record, or wrote before it read them. */
  harness: string | null;
  /** The workflow run this agent belongs to, when it is a workflow agent. */
  workflow: string | null;
  /** The agent's own transcript on the lane host, when the record names it,
   *  so an operator can open what the agent is doing. */
  record: string | null;
  /** True when the hook never saw this agent's start and added it off the
   *  record instead (the sweep, PILLS). */
  swept: boolean;
  /** Direct helpers decoded from the writer's `helpers` list. Optional only
   *  for callers still assembling the legacy flat item shape in memory. */
  children?: readonly LaneAgentNode[];
  

  lens?: string | null;
  /** THE HELPER'S ICON, a glyph name of the app's own set (components/avatar/glyphSet), as the lane named it at the
   *  start; absent or null: the icon of the lens it serves (lib/projectHelpers `helperGlyph`). Additive, as `lens`. */
  icon?: string | null;
}

/** The old item name stays as an alias while flat callers migrate naturally. */
export type LaneSubagentItem = LaneAgentNode;

/** Counts derived from one decoded lane tree. `descendants` includes direct
 *  children because every item descends from the lane session root. */
export interface LaneAgentTotals {
  directChildren: number;
  descendants: number;
  active: number;
  unproven: number;
}

/** Count one lane tree under the same depth bound as the decoder. */
export function laneAgentTotals(items: readonly LaneAgentNode[]): LaneAgentTotals {
  let descendants = 0;
  let active = 0;
  let unproven = 0;
  const pending = items.map((node) => ({ node, depth: 0 }));
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || current.depth > LANE_AGENT_MAX_DEPTH) continue;
    descendants += 1;
    if (subagentProofLive(current.node.proof)) active += 1;
    else unproven += 1;
    if (current.depth === LANE_AGENT_MAX_DEPTH) continue;
    for (const child of current.node.children ?? []) {
      pending.push({ node: child, depth: current.depth + 1 });
    }
  }
  return { directChildren: items.length, descendants, active, unproven };
}



export interface LaneWorkItem {
  /** The tool use id of the call that started it, or the hook's own stable
   *  hash of the command where the payload carried no id. */
  id: string | null;
  /** `shell` for a Bash call with `run_in_background`, `monitor` for a
   *  Monitor call. Null when the hook wrote a word this build has not met,
   *  which travels in {@link LaneWorkItem.kindWord} rather than being
   *  dropped, for the reason the shells reader keeps an unknown kind. */
  kind: 'shell' | 'monitor' | null;
  /** The hook's own word for the kind, verbatim, so a relay is checkable. */
  kindWord: string | null;
  

  label: string | null;
  /** The command as the call wrote it, one line. This is the JOIN KEY to the
   *  estate sidecar's own elided command, and it is the row's quiet second
   *  line once a description has taken the title. */
  command: string | null;
  /** Epoch SECONDS at the tool call, which is within seconds of the process
   *  start the estate sidecar records for the same work. That closeness is
   *  what tells two shells sharing a command head apart. */
  startedAt: number | null;
  /** Whether the hook has seen this work end. See the class note above: true
   *  is not a proof of running, and false IS a proof of finished. */
  alive: boolean;
  /** The CLI's own background task id, once the launch result landed. */
  task: string | null;
}

/** One sub-agent the ledger ENDED and said why: the transcript's ending, the
 *  workflow journal's result, the user's stop, or the end of the workflow it
 *  ran in. The chip's word for it is `gone`, and the sheet's foot names it so
 *  a count that fell can say what it lost. */
export interface LaneSubagentGone {
  id: string | null;
  label: string | null;
  at: number | null;
  why: string | null;
  /** WHAT THE HELPER FOUND, in one plain sentence, written when it ended (the lead and helpers view, 17 Nov 2026:
   *  a helper that finishes folds into the Agents panel's Landed today with its result line). Additive: absent on every
   *  ledger written before the field, null for a key that is not a string. */
  landed?: string | null;
  /** The lens and icon the item carried while it ran (see {@link LaneAgentNode}); additive the same way. */
  lens?: string | null;
  icon?: string | null;
}

/** A sidecar read, or the named reason there is nothing to read.
 *
 *  `items` with an EMPTY list is a real answer and the opposite of `absent`:
 *  the bar rewrites the file after the last shell exits, so an empty list is
 *  the estate saying "none are running", dated. */
export type SidecarRead<T> =
  | { kind: 'absent'; detail: string; sidecarDirectory?: boolean }
  | { kind: 'items'; lane: string | null; at: number | null; items: T[] };

/** The subagent ledger's read. Its own type rather than a third
 *  {@link SidecarRead}, because this file alone carries a WRITER PID and a
 *  `dead` outcome the other two cannot have.
 *
 *  NO FRESHNESS RULE APPLIES TO THIS FILE, and that is a law, not an
 *  oversight: the hook rewrites it on EVENTS (a subagent starting, one
 *  stopping, the session ending) and never on a clock, so on a lane whose
 *  subagents simply run quietly the stamp ages without the ledger being one
 *  word wrong. `sidecarFresh`'s minute would throw that true ledger away.
 *  Liveness is the PID instead: the reader here cannot signal a pid on the
 *  lane host, so the remote loop runs `kill -0` far side and answers
 *  DMUX-DEAD for a ledger whose writer is gone, and that arrives as `dead`
 *  below. */
export type SubagentsRead =
  | { kind: 'absent'; detail: string }
  | {
      kind: 'items';
      lane: string | null;
      /** The claude process that wrote the file, already proven alive by the
       *  lane host when `dead` is null: bytes only cross the link after its
       *  far-side `kill -0` succeeded. */
      pid: number | null;
      /** The RUNNING COUNT, starts minus stops, exact past the 12 label cap
       *  (Codex sidecar round 1, P2-1: fifteen starts and one stop must read
       *  14, not 11). Null on a file from before the field existed; the
       *  consumer then falls back to the capped list's length, which is the
       *  old behaviour and the old undercount. */
      active: number | null;
      /** THE COUNT'S OWN UNCERTAINTY (LEDGERPID, 2026-08-23). `active` counts
       *  only the items the lane's transcript has not refused; this is how many
       *  it could not prove. Null on a ledger from before the field, where
       *  there was no uncertainty to name because nothing was checked. The dock
       *  draws it beside the count and never as a live pulse: SUBRAILMINI's law
       *  is motion only on proven alive. */
      unproven: number | null;
      /** How many of the counted items stand on the CLI's own records alone
       *  (PILLS): live by the ledger, which the transcript could not name.
       *  Null on a file from before the field. */
      byLedger: number | null;
      at: number | null;
      items: LaneSubagentItem[];
      /** WHAT THIS LANE'S BACKGROUND SHELLS AND MONITORS WERE STARTED TO DO,
       *  in the words their tool calls wrote (SHELLTITLES, 2026-08-25).
       *
       *  OPTIONAL BY THE LEDGER'S OWN ADDITIVE LAW, which the hook states in
       *  its header: "readers that do not know it ignore it", and every field
       *  added to this file since 2026-08-19 has arrived that way. A ledger
       *  written before the field, a lane whose hook has no PreToolUse wiring
       *  yet, and a reading assembled by a test that is not about titles all
       *  carry no list at all, and every row then wears the head of its own
       *  command, which is what it wore before this field existed. Absence
       *  here is never an assertion that a lane started no background work. */
      work?: readonly LaneWorkItem[];
      /** The items the writer ENDED since it last cleared, newest last, each
       *  with its sentence. Empty when it dropped none or wrote before the
       *  field. */
      dropped: LaneSubagentGone[];
      /** Null on a live read. When the lane host answered DMUX-DEAD this is
       *  its sentence, and `items` is empty by construction: the hook's crash
       *  reaping rule says a dead writer's subagents died with it, so its
       *  relic items may never be counted. */
      dead: string | null;
      /** THE SESSION TRANSCRIPT THE LEDGER IS BOUND TO, as the hook wrote it
       *  (bottom bar design 1.5). Read and dropped until 28 Sep 2026; the
       *  Background sheet compares its basename with the session the lane host
       *  bound through Claude Code's own registry, and a ledger bound to an
       *  older session is a relic whose rows take no state (design 2.1).
       *  OPTIONAL by the ledger's additive law: a file without the key leaves
       *  it absent, and a key that is not a string reads null. */
      transcript?: string | null;
    };

/** The Codex worker file's read. Its own type since RUNLAWS/WORKERBREATH,
 *  for the reason the subagent ledger has one: this file's items carry PIDS,
 *  and the far side now probes every recorded pid before the bytes cross
 *  (r18's WORKPULSE finding: a crashed worker's relic file pulsed forever,
 *  because file existence was the whole liveness condition). `items` holds
 *  the workers whose recorded pid the lane host's `kill -0` proved running,
 *  each marked `observed`, AND SINCE WORKERBAR the workers that probe could
 *  never have reached, each marked `declared`: an entry on another machine,
 *  or one that recorded no pid the lane host could signal. `gone` names every
 *  entry that was neither, one sentence each, so the count can be honest and
 *  the reason still reachable. This reader runs no probe of its own:
 *  membership in the far side's proven set is the only liveness question it
 *  answers, and it answers that question ONLY for an entry whose pid lives
 *  on the lane host. The pid law: a pid is meaningless without its host, and
 *  the sales lane's Mac worker was dropped for nine hours on 2026-08-23 by a
 *  reader that called a Mac pid dead because the server did not have it. */
export type WorkersRead =
  | {
    kind: 'absent';
    detail: string;
    sidecarDirectory?: boolean;
    

    fault?: true;
  }
  | {
    kind: 'items';
    lane: string | null;
    at: number | null;
    items: CodexWorkerItem[];
    

    gone: string[];
    /** THE SUBSET OF `gone` WHOSE DROP PROVED NOTHING (Astra VERDICT-5, P2
     *  item 9, "keep uncertain rejected entries inspectable").
     *
     *  A pid the lane host probed and did not find is PROVEN dead, and drawing
     *  nothing for it is WORKERBREATH's deliberate rule, so it is absent here.
     *  An entry nobody named, one with no start stamp to bound it, and one
     *  whose declaration expired without ever being probed are all UNKNOWN
     *  rather than dead: the reader looked and could not say. Only those are
     *  in this list, and only this list may raise a mark on a lane that draws
     *  no worker, because a mark over a corpse is exactly the confident wrong
     *  reading the instrument exists to prevent. */
    unproven: string[];
    /** The complement: drops the lane host's probe PROVED dead. `gone` is
     *  exactly `proven` and `unproven` together, and each sentence is pushed to
     *  its arrays at the branch that decided it, so the three cannot drift.
     *  Exposed because a surface that promises a complete account has to show
     *  both kinds WITHOUT telling them apart by their wording (Astra VERDICT-6
     *  item 4). See `gone` for the order the union is built in.
     *
     *  NOTE WHAT `unproven` DOES AND DOES NOT MEAN. It is every drop that is
     *  not a proof of death, which includes an entry the probe proved RUNNING
     *  and this dock may not draw because nothing named it. So `unproven` is
     *  "not settled as dead", never "nothing is known": a surface that renders
     *  it must read each sentence rather than assert that the host settled
     *  nothing (Astra VERDICT-7 item 6). */
    proven: string[];
    /** THE JOBS THIS LANE HAS WAITING FOR THE HUB (ship L item 9): the file's `hub_waiting` list,
     *  in the writer's order. Absent when the file carries none, which is every file an older
     *  writer wrote. They are never `items`, so nothing that counts workers counts them. */
    hubWaiting?: HubWaitingJob[];
    /** The writer's own stamp of the pass that wrote `hub_waiting`, `hub_waiting_at`, epoch ms, or
     *  null when it is missing or does not parse. The pill's places are fresh against it. */
    hubWaitingAt?: number | null;
    /** WHICH OF THE HUB'S COMPUTERS EACH LIVE JOB OF THIS LANE RUNS ON (CONTRACT-9.md 9h): the
     *  file's `hub_slots`, a job's take id to the value the hub gives that computer
     *  (`browser-2`, `desktop-1`, `vm-3`). Absent when the file has no such object. A value is
     *  named on screen only through lib/hubComputers, never shown as written. */
    hubSlots?: Record<string, string>;
  };

export interface LaneIntelRead {
  shells: SidecarRead<LaneItem>;
  workers: WorkersRead;
  /** THE SERVER'S OWN TIME AT THIS READ, beside this Mac's time when it asked (ship L item 9,
   *  contract 9b). Present only when the far side said its time (`serverNow`, epoch seconds). The
   *  core does not send it yet, so today this key is absent and the hub pill shows no place. */
  serverClock?: HubServerClock;
  subagents: SubagentsRead;
  /** THE BACKGROUND BLOCK (bottom bar design 1.2), parsed by
   *  lib/backgroundRead: the live session binding, the checklist, the task
   *  outputs, the workflow runs, the open agents, the Codex logs and the desk
   *  receipts, all from the same one read. UNDEFINED when the lane host
   *  printed no `DMUX-BG` line at all (a far side from before the block, or a
   *  read that failed whole), never an absence; `absent` when it printed the
   *  line and could not read the block, with its sentence. OPTIONAL so every
   *  reading a test builds by hand still type checks. */
  background?: BackgroundRead;
  /** THE DETAIL BLOCK (design 1.3), present only when the read asked for one
   *  item's detail and the lane host answered a `DMUX-BGD` line. A line that
   *  answered no block reads as an empty detail whose one absence carries the
   *  far side's sentence under the tag `DMUX-BGD`. Null is the dock's own
   *  "asked and not yet landed"; this reader never answers it. */
  detail?: BackgroundDetailRead | null;
}

/** The shape the Rust command answers with. Optional everywhere: a far side
 *  that changed costs a reading, never the caller (lib/seats' law). */
interface RawSidecar {
  kind?: string;
  detail?: string;
  base64?: string;
  sidecarDirectory?: boolean;
  /** The workers line only: the pids the far side's probe proved live. */
  live?: unknown;
}
interface RawIntel {
  kind?: string;
  /** A sentence on every answer but `read`; on `read`, the detail block's
   *  part (bottom bar design 1.4: `LaneIntel::Read` gains a field named
   *  `detail`, one word so serde's variant renaming cannot touch it). */
  detail?: string | RawSidecar;
  shells?: RawSidecar;
  workers?: RawSidecar;
  subagents?: RawSidecar;
  /** The lane host's own name, as its `uname -n` printed it (WORKERBAR). */
  host?: unknown;
  /** The background block's part, on `read` only (design 1.4). */
  background?: RawSidecar;
}



export const SIDECAR_MAX_AGE_MS = 60_000;

/** How often the dock re-asks. Three reads inside the freshness window, so a
 *  fresh sidecar is never drawn as stale merely because nobody asked lately,
 *  and one ssh per read rather than two - the command answers both files. */
export const INTEL_REFRESH_MS = 20_000;

/** How long one read may be left on the link before the dock asks again: the core's clock for it (24 s, crates/dmux-pty
 *  LANE_INTEL_TIMEOUT) and a margin. */
export const INTEL_READ_CLOCK_MS = 30_000;

/** Is this reading of NOW? `at` is epoch SECONDS, the estate's own stamp. */
export function sidecarFresh(at: number | null, now: number): boolean {
  if (at === null) return false;
  const age = now - at * 1000;
  /* A stamp from the FUTURE is not fresh evidence, it is a clock disagreement
   * between this Mac and the lane host, and a surface that treated it as fresh
   * would draw an unbounded age as a reading. ANY future stamp refuses (dock
   * intel round one, R1-P1-3: the first build tolerated a minute of future
   * skew while this comment claimed it refused). */
  if (age < 0) return false;
  return age <= SIDECAR_MAX_AGE_MS;
}

/** One string field, by name, or null. Nothing here coerces: a number where a
 *  label belongs is the far side saying something this app does not understand,
 *  and turning it into text would hide that. */
function str(body: Record<string, unknown>, key: string): string | null {
  const v = body[key];
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/** One number field, by name, or null. Finite only: `NaN` and the infinities
 *  are JSON's way of saying the writer had nothing. */
function num(body: Record<string, unknown>, key: string): number | null {
  const v = body[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** A finite number at `key` that is not negative, or null.
 *
 *  SEPARATE FROM {@link num} BECAUSE THE FAIL DIRECTION DIFFERS. `num` reads
 *  stamps and counts where a caller decides what an odd value means; this reads
 *  a quantity that has no meaningful negative, so a negative is a writer fault
 *  and the honest answer is "no reading" rather than a figure. */
function nonNegative(body: Record<string, unknown>, key: string): number | null {
  const v = num(body, key);
  return v !== null && v >= 0 ? v : null;
}

/**
 * CPU seconds as the compact figure the dock draws.
 *
 * IT LIVES BESIDE THE FIELD IT FORMATS rather than in the component, so the
 * rounding can be pinned without rendering a dock. The shape is
 * `ComposerDock.elapsedFigure`'s on purpose: the two figures sit on one row and
 * a reader comparing wall time against CPU time should not have to translate
 * between two grammars to do it.
 *
 * NO DAYS ARM, and that is a judgement rather than an omission. A round with
 * over a day of CPU in one session is a reading worth seeing in hours, because
 * the number a reader wants there is how far past a day it went.
 */
export function cpuSecondsFigure(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor(total % 3_600 / 60);
  const rest = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${rest}s`;
  return `${rest}s`;
}

/** The object at `key`, or null - the same defensive read `lib/seats` uses. */
function obj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** A pid a probe could signal, or null: zero addresses the caller's own
 *  process group, one is init, and neither is a worker (the pid-altitude
 *  rule). The estate writes zero on purpose for a row it could not prove on
 *  the lane host, so zero is read as "no pid offered" and never drawn. */
function signalablePid(body: Record<string, unknown>, key: string): number | null {
  const pid = num(body, key);
  return pid !== null && Number.isSafeInteger(pid) && pid > 1 ? pid : null;
}

/** A start stamp in epoch SECONDS, from either spelling the estate uses:
 *  the bar writes an integer, the worker registry writes ISO text
 *  (`2026-08-23T18:55:02Z`, sales-mac-worker.sh). An unparseable stamp is a
 *  missing one, never a guess. */
function stamp(body: Record<string, unknown>, key: string): number | null {
  const asNumber = num(body, key);
  if (asNumber !== null) return asNumber;
  const text = str(body, key);
  if (text === null) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** The take stamp out of a row's desk block, which is the one clock on a desk
 *  row that its own beats never move. Null for every row that carries no desk
 *  block, and null for a block whose stamp will not parse: this field can only
 *  ever REPLACE a display of `started_at`, so a miss must read as "no better
 *  answer" and never as "no start time". */
function deskTakenAt(item: Record<string, unknown>): number | null {
  const desk = obj(item['desk']);
  return desk === null ? null : stamp(desk, 'taken_at');
}

/** The take id out of a row's desk block, as a key of the item, or nothing: a row with no desk
 *  block, or a block with no id, adds no key at all (ship L item 9, CONTRACT-9.md 9h). */
function deskTakeIdPart(item: Record<string, unknown>): { deskTakeId?: string } {
  const desk = obj(item['desk']);
  const id = desk === null ? null : str(desk, 'take_id');
  return id === null ? {} : { deskTakeId: id.trim() };
}

/** A host name cut to the form two machines can be compared by: lowercase,
 *  everything before the first dot. `Example-MacBook.local` and
 *  `example-macbook` are one machine; `estate-host` is another. */
export function shortHost(name: string | null): string | null {
  if (name === null) return null;
  const short = name.trim().toLowerCase().split('.')[0];
  return short === '' ? null : short;
}

/**
 * Parse the shells sidecar.
 *
 * SCHEMA IS CHECKED BY NAME AND BY FAMILY. `lane_shells@1` is the contract; a
 * file announcing some other schema is a different contract and is refused with
 * that word on the surface, because reading a shape by name out of a document
 * that never promised those names is exactly how a surface comes to relay
 * something it invented. A file carrying no schema line at all is read anyway:
 * the path is the estate's own and the fields are checked one by one below.
 */
export function readLaneShellsJson(text: string): SidecarRead<LaneItem> {
  const body = parseBody(text);
  if ('detail' in body) return { kind: 'absent', detail: body.detail };
  /* EXACTLY VERSION 1 (dock intel rounds one and two, R1-P1-1 and R2-P1-1).
   * The locked contract is `lane_shells@1`; a future version is a contract
   * this dock has not read and may not outrank the row off a family
   * resemblance. The documented tolerance covers a file with NO schema key at
   * all and nothing else: a PRESENT schema of any other value or shape, a
   * blank, a number, an array, is the far side saying something this dock
   * does not understand, which round two proved slid through as the
   * tolerance. */
  if ('schema' in body.value) {
    const schema = str(body.value, 'schema');
    if (schema !== 'lane_shells@1') {
      return {
        kind: 'absent',
        detail: schema === null
          ? 'the sidecar carries a schema this dock cannot read'
          : `the sidecar names schema ${schema}, which this dock does not read`,
      };
    }
  }
  const rawItems = body.value.items;
  if (!Array.isArray(rawItems)) {
    return { kind: 'absent', detail: 'the sidecar carries no items list' };
  }
  const items: LaneItem[] = [];
  for (const entry of rawItems) {
    const item = obj(entry);
    if (!item) continue;
    const kindWord = str(item, 'kind');
    

    /* SILENCE IS NOT AN UNKNOWN WORD, and the difference decides whether the
     * item is kept. An entry that NAMED a kind this build has not heard of is
     * a writer speaking a word we have yet to learn: real work, keep it. An
     * entry with no kind field at all told us nothing, and a list of those is
     * a sidecar this dock cannot read - which is the case the authoritative
     * zero rule below exists for. Treating the two the same would let a
     * garbled file be reported as a confident "0 shells, 0 monitors". */
    if (!kindWord) continue;
    const kind: LaneItemKind | null = kindWord === 'shell' || kindWord === 'monitor'
      || kindWord === 'codex' || kindWord === 'subagent'
      || kindWord === 'python' || kindWord === 'worker' || kindWord === 'dispatcher'
      ? kindWord
      : null;
    items.push({
      kind,
      kindWord,
      label: str(item, 'label'),
      purpose: str(item, 'purpose'),
      source: str(item, 'source'),
      purposeSource: str(item, 'purpose_source'),
      /* THE PID LAW, at the reader (WORKERBAR). The bar writes `pid: 0` for
       * a worker it could not prove on the lane host, and a zero is not a
       * pid anyone can draw or signal. Read as no pid; the row's `proof`
       * word, below, says why there is none. */
      pid: signalablePid(item, 'pid'),
      command: str(item, 'command'),
      startedAt: num(item, 'started_at'),
      proof: str(item, 'proof'),
    });
  }
  /* ONLY A LITERALLY EMPTY LIST PROVES ZERO (dock intel round one, R1-P1-2).
   * A nonempty list whose every entry matched no shape this dock reads is a
   * sidecar this dock cannot read, not a proof that nothing runs: answering
   * an authoritative empty off it would suppress the row fallback with a
   * number nobody measured. */
  /* AND A LIST THIS DOCK CAN KEEP BUT CANNOT FILE IS STILL NOT A COUNT.
   * Keeping unrecognised items means `items` can be nonempty while every one of
   * them belongs to neither count. Reporting that as a reading would draw
   * "0 shells, 0 monitors" over a lane that is plainly busy, and suppress the
   * row fallback that would have said so - the exact authoritative zero this
   * reader is forbidden to manufacture. So it is an absence, and the absence
   * names the words the estate used, which is the one thing that makes it
   * fixable rather than mysterious. */
  if (items.length > 0 && items.every((i) => i.kind === null)) {
    const words = Array.from(new Set(items.map((i) => i.kindWord))).join(', ');
    return {
      kind: 'absent',
      detail: `the sidecar's ${items.length} item(s) are all of kinds this dock `
        + `cannot file (${words}), so it has no shell or monitor count to give`,
    };
  }
  if (rawItems.length > 0 && items.length === 0) {
    return {
      kind: 'absent',
      detail: `the sidecar's ${rawItems.length} item(s) match no shape this dock reads`,
    };
  }
  return { kind: 'items', lane: str(body.value, 'lane'), at: num(body.value, 'at'), items };
}

/** Parse the Codex worker file. Same laws as the shells sidecar, one schema
 *  word apart: `codex_workers@1`, items of
 *  `{pid, label, log, started_at, account?, host?, kind?, purpose?}`. The
 *  account is optional, so a worker written by an older producer remains a
 *  valid worker; so are the host, the kind and the purpose, which the sales
 *  lane's Mac dispatcher writes and the dmux writer does not.
 *
 *  `live` is the far side's proven-pid set (WORKERBREATH), and it decides
 *  which LOCAL items are observed: an item whose pid lives on the lane host
 *  is a running worker while that pid is in the set, and a relic when it is
 *  not. THE PID LAW (WORKERBAR, 2026-08-23) decides which items the set may
 *  speak about at all: an entry that names another machine as its host, or
 *  that recorded no pid the lane host could signal, was never probed, so it
 *  is neither proven nor dead. It is `declared`, on the registry's own word,
 *  for {@link WORKER_DECLARED_TTL_S} from its start stamp, and `gone` after
 *  that with the bound named. `laneHost` is the lane host's own name off the
 *  wire; when the far side did not say, a named host cannot be placed and
 *  is treated as foreign, because the one thing this reader must never do
 *  is call a pid dead on a machine it did not look at. `now` is the wall
 *  clock in milliseconds, a parameter so the bound is pinnable. */
export function readCodexWorkersJson(
  text: string,
  live: number[],
  laneHost: string | null = null,
  now: number = Date.now(),
): WorkersRead {
  const body = parseBody(text);
  if ('detail' in body) return { kind: 'absent', detail: body.detail, fault: true };
  /* Exactly version 1, missing key tolerated, present malformed refused, for
   * the reasons the shells reader states. */
  if ('schema' in body.value) {
    const schema = str(body.value, 'schema');
    if (schema !== 'codex_workers@1') {
      return {
        kind: 'absent',
        fault: true,
        detail: schema === null
          ? 'the worker file carries a schema this dock cannot read'
          : `the worker file names schema ${schema}, which this dock does not read`,
      };
    }
  }
  const rawItems = body.value.items;
  if (!Array.isArray(rawItems)) {
    return { kind: 'absent', detail: 'the worker file carries no items list', fault: true };
  }
  const items: CodexWorkerItem[] = [];
  /** How many of the file's own entries this reader could not read as objects
   *  at all. Nothing was probed about them and nothing can be, so they are a
   *  FAILED READING and not an absence (Astra VERDICT-6 item 3: a file mixing
   *  malformed entries with a dead one used to look like a fully accounted for
   *  dead file, because these were skipped before either list existed). */
  let malformed = 0;
  /** How many entries carry a name, which is the only thing that decides
   *  whether a row may be DRAWN. */
  let named = 0;
  for (const entry of rawItems) {
    const item = obj(entry);
    if (!item) { malformed += 1; continue; }
    // The estate keeps the lane's resident for inspection, not worker counts.
    // Only a boolean true is evidence; older and malformed markers stay visible.
    if (item.resident === true) continue;
    

    /* THE LABEL DECIDES WHAT MAY BE DRAWN, NEVER WHAT WAS PROBED (Astra
     * VERDICT-6 item 2). The rule that a row with no name may not be drawn is
     * unchanged and is enforced below. What changed is WHEN it applies: this
     * loop used to drop an unnamed entry right here, throwing away its pid and
     * its host before anything classified it, and the drop was then counted as
     * uncertain. That was wrong. A probe that ran on that pid and did not find
     * it is a COMPLETED PROOF, so the old path put a mark over a corpse, which
     * is the one reading this instrument exists to prevent. Every object entry
     * now reaches the classification below with its evidence intact, and only
     * there does namelessness decide its fate. */
    if (str(item, 'label') !== null) named += 1;
    items.push({
      label: str(item, 'label'),
      log: str(item, 'log'),
      account: str(item, 'account'),
      accountKind: item.account_kind === 'apikey' || item.account_kind === 'unattributed'
        ? item.account_kind : null,
      accountNote: str(item, 'account_note'),
      codexHome: str(item, 'codex_home'),
      /* The pid AS RECORDED when it is one a probe could signal, whatever
       * host it is on; the verdict below decides whether the lane host's
       * probe was ever about it. Zero and one never were. */
      pid: signalablePid(item, 'pid'),
      startedAt: stamp(item, 'started_at'),
      /* THE DESK'S OWN TAKE STAMP, which its beats leave alone. The writer
       * refreshes `started_at` every pass so a live desk stays inside the ten
       * minute declared bound, and the cost was that a desk running three
       * hours drew seconds. `taken_at` sits in the row's desk block already,
       * so nothing in the desk contract has to change for the dock to tell
       * the run apart from the beat. A row with no desk block, or a desk
       * block whose stamp will not parse, keeps null and reads as it did. */
      runSince: deskTakenAt(item),
      ...deskTakeIdPart(item),
      host: str(item, 'host'),
      kind: str(item, 'kind'),
      purpose: str(item, 'purpose') ?? str(item, 'command'),
      /* THE ACTIVITY READING, ADDED AND NEVER SUBSTITUTED. Absent is the
       * ordinary case until the estate's writer half lands, and a negative is
       * refused rather than drawn: CPU seconds cannot run backwards, so a
       * negative is a broken writer and a row that drew it would be teaching
       * the operator to read a fault as a measurement. */
      sessionCpuSeconds: nonNegative(item, 'session_cpu_seconds'),
      proof: 'declared',
    });
  }
  /* THERE IS NO EARLY EXIT FOR A FILE THAT NAMES NOBODY, and removing it is
   * Astra VERDICT-7 item 5. This used to return a fault as soon as `named` was
   * zero, BEFORE any evidence was classified, so a file of one unnamed pid the
   * lane host had probed and proved DEAD came back as "Codex, no reading". That
   * threw away a completed proof and called a corpse a failed reading, which is
   * the same error as the mark over a corpse, one door further back. The
   * previous round fixed only the mixed case because a named entry kept `named`
   * above zero and this branch never fired.
   *
   * Every entry is classified below. A file of nothing but proved dead workers
   * ends with no kept items and nothing uncertain, which is silence, and that
   * is right: a corpse draws nothing whether or not anybody named it. */
  const here = shortHost(laneHost);
  const nowS = Math.floor(now / 1000);
  const kept: CodexWorkerItem[] = [];
  const gone: string[] = [];
  const proven: string[] = [];
  /* THE UNCERTAIN SUBSET IS BUILT BESIDE `gone`, NOT FILTERED OUT OF IT LATER.
   * The branch that drops an entry is the only place that knows whether the
   * drop rested on a proof; a later pass over the finished sentences would be
   * inferring that from their wording, which is how the first attempt at this
   * read a proven corpse as an open question. */
  const unproven: string[] = [];
  /** Counted, not drawn, and NOTHING proved it dead: the reader looked and
   *  could not say. These may raise a mark. */
  const dropUnproven = (line: string) => { gone.push(line); unproven.push(line); };
  /** Counted, not drawn, BECAUSE the lane host's probe proved the pid dead.
   *  Silence is the right drawing for these (WORKERBREATH), so they join the
   *  foot's account and nothing else. */
  const dropProven = (line: string) => { gone.push(line); proven.push(line); };
  if (malformed > 0) {
    /* NOT AN ABSENCE, A FAILED READING. No probe could speak about an entry
     * this reader could not even read, so it is uncertain by construction. */
    dropUnproven(malformed === 1
      ? 'the file lists one entry this reader could not read as an item, so nothing about it was probed or proved'
      : `the file lists ${malformed} entries this reader could not read as items, so nothing about them was probed or proved`);
  }
  for (const item of items) {
    /* NAMELESSNESS DECIDES ONLY WHETHER THE ROW MAY BE DRAWN. It never
     * shortens the evidence, so an unnamed entry runs the same probe branches
     * as a named one and lands in the same list its evidence earns. */
    const drawable = item.label !== null;
    const name = item.label ?? 'an item with no name';
    const there = shortHost(item.host);
    /* WHERE THE PID LIVES decides whether the probe applies. No host named
     * is the lane host, by the registry's own contract. A host named that
     * is the lane host is local. A host named that is another machine, or
     * one the far side gave no name to compare with, is foreign: the probe
     * ran on the wrong box for this entry and its answer is not evidence. */
    const foreign = there !== null && (here === null || there !== here);
    if (!foreign && item.pid !== null) {
      if (live.includes(item.pid)) {
        if (drawable) {
          kept.push({ ...item, proof: 'observed' });
          continue;
        }
        

        dropUnproven(`an item with no name, recorded pid ${item.pid}, is running on the lane host, and a row with no name is a row this dock may not draw`);
        continue;
      }
      /* PROVED DEAD BY THE PROBE, named or not. Silence is the right drawing
       * (WORKERBREATH), so this is the ONLY branch that is certain. */
      dropProven(drawable
        ? `${name}'s recorded pid ${item.pid} is not running on the lane host`
        : `an item with no name, recorded pid ${item.pid}, is not running on the lane host`);
      continue;
    }
    /* NO LOCAL PROOF APPLIES: the entry stands on its own word, bounded.
     * The bar's own rule for the same registry is ten minutes from the
     * start stamp; an entry with no stamp cannot be bounded and is not
     * claimed, which is the bar's rule too. */
    const where = item.host ?? 'the lane host';
    if (item.startedAt === null) {
      dropUnproven(`${name} on ${where} records no start time, so nothing bounds its claim and it is not counted`);
      continue;
    }
    const age = nowS - item.startedAt;
    if (age > WORKER_DECLARED_TTL_S) {
      const minutes = Math.floor(age / 60);
      dropUnproven(`${name} on ${where} was declared ${minutes}m ago and never proven from the lane host; a declaration claims for ten minutes`);
      continue;
    }
    if (!drawable) {
      /* A LIVE CLAIM NOBODY NAMED. Inside its bound, so not expired, and never
       * probed, so not dead: the reader cannot say, and cannot draw it either. */
      dropUnproven(`an item with no name on ${where} claims to be running, and a row with no name is a row this dock may not draw`);
      continue;
    }
    kept.push({ ...item, proof: 'declared' });
  }
  return {
    kind: 'items',
    lane: str(body.value, 'lane'),
    at: num(body.value, 'at'),
    items: kept,
    gone,
    unproven,
    proven,
    ...hubWaitingPart(body.value),
  };
}

/** The file's `hub_waiting` list and its stamp (lib/hubWaiting), as keys of the read. A file with
 *  neither key adds nothing, so every reading of an older writer's file is what it was. */
function hubWaitingPart(
  body: Record<string, unknown>,
): { hubWaiting?: HubWaitingJob[]; hubWaitingAt?: number | null; hubSlots?: Record<string, string> } {
  const slots = readHubSlots(body.hub_slots);
  const waiting = !('hub_waiting' in body) && !('hub_waiting_at' in body)
    ? {} : { hubWaiting: readHubWaiting(body.hub_waiting), hubWaitingAt: readHubStamp(body.hub_waiting_at) };
  return slots === null ? waiting : { ...waiting, hubSlots: slots };
}

/** The file's `hub_slots` (CONTRACT-9.md 9h): an object of take id to a non empty value, read on
 *  its own, because a file may name computers with no job waiting. Anything but such an object is
 *  no key; an entry whose value is not a non empty string is left out, never guessed. */
function readHubSlots(value: unknown): Record<string, string> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  for (const [take, slot] of Object.entries(value as Record<string, unknown>)) {
    if (take.trim() === '' || typeof slot !== 'string' || slot.trim() === '') continue;
    out[take.trim()] = slot.trim();
  }
  return out;
}

/** Parse the subagent ledger. Same laws as the two readers above, one schema
 *  word apart: `lane_subagents@1`, exactly version 1, a missing schema key
 *  tolerated, a present malformed one refused with its own name, every field
 *  read by name so additions are free by construction. That tolerance is
 *  measured here too: the hook's live file carries `seq` beside the stated
 *  fields, and a reader that refused the longer object would have been broken
 *  by the first real file it saw.
 *
 *  EVERY OBJECT ENTRY JOINS THE COUNT. The count is the ledger's whole point
 *  (starts minus stops), so an item whose label or id the hook could not fill
 *  still counts one running subagent; there is no kind to sort by and no
 *  honest bucket to drop it into. Only an entry that is not an object at all
 *  is skipped, and a nonempty list of only those is refused rather than read
 *  as an authoritative zero (the shells reader's own R1-P1-2 law). A pid the
 *  ledger carries must be an integer above 1 (the remote probes' own rule);
 *  a ledger with no pid field is still read, because liveness is the far
 *  side's question and the chip's own-session trust is its own law. */
export function readLaneSubagentsJson(text: string): SubagentsRead {
  const body = parseBody(text);
  if ('detail' in body) return { kind: 'absent', detail: body.detail };
  if ('schema' in body.value) {
    const schema = str(body.value, 'schema');
    if (schema !== 'lane_subagents@1') {
      return {
        kind: 'absent',
        detail: schema === null
          ? 'the subagent ledger carries a schema this dock cannot read'
          : `the subagent ledger names schema ${schema}, which this dock does not read`,
      };
    }
  }
  const rawItems = body.value.items;
  if (!Array.isArray(rawItems)) {
    return { kind: 'absent', detail: 'the subagent ledger carries no items list' };
  }
  const readAgent = (entry: unknown, depth: number): LaneAgentNode | null => {
    const item = obj(entry);
    if (!item) return null;
    const children: LaneAgentNode[] = [];
    if (depth < LANE_AGENT_MAX_DEPTH && Array.isArray(item.helpers)) {
      for (const helper of item.helpers) {
        const child = readAgent(helper, depth + 1);
        if (child !== null) children.push(child);
      }
    }
    return {
      id: str(item, 'id'),
      label: str(item, 'label'),
      model: str(item, 'model'),
      startedAt: num(item, 'started_at'),
      proof: str(item, 'proof'),
      why: str(item, 'why'),
      harness: str(item, 'harness'),
      workflow: str(item, 'workflow'),
      record: str(item, 'record'),
      swept: item.swept === true,
      children,
      /* The lens and icon the lane named at the start, by the additive law: no key, no field. */
      ...('lens' in item ? { lens: str(item, 'lens') } : null),
      ...('icon' in item ? { icon: str(item, 'icon') } : null),
    };
  };
  const items: LaneAgentNode[] = [];
  for (const entry of rawItems) {
    const item = readAgent(entry, 0);
    if (item !== null) items.push(item);
  }
  if (rawItems.length > 0 && items.length === 0) {
    return {
      kind: 'absent',
      detail: `the subagent ledger's ${rawItems.length} item(s) match no shape this dock reads`,
    };
  }
  /* The ended items, by name, for the sheet's foot. A malformed entry is
   * skipped, never invented: a `gone` line with no words is nothing to say. */
  const dropped: LaneSubagentGone[] = [];
  const rawDropped = body.value.dropped;
  if (Array.isArray(rawDropped)) {
    for (const entry of rawDropped) {
      const gone = obj(entry);
      if (!gone) continue;
      dropped.push({
        id: str(gone, 'id'),
        label: str(gone, 'label'),
        at: num(gone, 'at'),
        why: str(gone, 'why'),
        /* What it found, and the lens and icon it ran under, by the additive law: no key, no field. */
        ...('landed' in gone ? { landed: str(gone, 'landed') } : null),
        ...('lens' in gone ? { lens: str(gone, 'lens') } : null),
        ...('icon' in gone ? { icon: str(gone, 'icon') } : null),
      });
    }
  }
  /* A pid the file CARRIES must be one a probe could signal: zero addresses
   * the caller's own process group and one is init, so a ledger naming
   * either is a forgery or a corruption, never a proof (r18 finding). A
   * ledger with NO pid field stays readable: this reader never signals,
   * liveness is the far side's probe, and the lane's own chip trusts its
   * own session's ledger by a different law than the estate sweep. */
  const pid = num(body.value, 'pid');
  if (pid !== null && (!Number.isSafeInteger(pid) || pid <= 1)) {
    return { kind: 'absent', detail: 'the subagent ledger names a writer pid no probe can trust' };
  }
  const active = num(body.value, 'active');
  const unproven = num(body.value, 'unproven');
  const byLedger = num(body.value, 'by_ledger');
  /* THE WORK ROWS, read by name off the same document and counted by nothing.
   *
   * A ROW WITH NO COMMAND IS SKIPPED, and that is the only entry this reader
   * refuses. The command is the join key: a row that cannot be joined to a
   * sidecar item can never title one, so keeping it would be carrying a
   * sentence to a surface with no row to put it on. Everything else is kept as
   * written, an unknown kind word included, for the reason the shells reader
   * gives about a kind it has not met.
   *
   * A LEDGER WITH NO `work` KEY IS NOT AN EMPTY LIST OF WORK. It is a writer
   * that has not been asked the question, so the field stays absent rather
   * than being filled with a zero nobody measured. */
  const rawWork = body.value.work;
  const work: LaneWorkItem[] = [];
  if (Array.isArray(rawWork)) {
    for (const entry of rawWork) {
      const row = obj(entry);
      if (!row) continue;
      const command = str(row, 'command');
      if (command === null) continue;
      const kindWord = str(row, 'kind');
      work.push({
        id: str(row, 'id'),
        kind: kindWord === 'shell' || kindWord === 'monitor' ? kindWord : null,
        kindWord,
        label: str(row, 'label'),
        command,
        startedAt: num(row, 'started_at'),
        /* THE WRITER SAYS ALIVE OR IT SAYS NOTHING. A row with no `alive`
         * field is a row the hook never ended, which is what true means
         * here; only an explicit false is a proof of finished. */
        alive: row.alive !== false,
        task: str(row, 'task'),
      });
    }
  }
  return {
    kind: 'items',
    lane: str(body.value, 'lane'),
    pid,
    at: num(body.value, 'at'),
    active: active !== null && active >= 0 ? active : null,
    unproven: unproven !== null && unproven >= 0 ? unproven : null,
    byLedger: byLedger !== null && byLedger >= 0 ? byLedger : null,
    items,
    ...(Array.isArray(rawWork) ? { work } : null),
    dropped,
    dead: null,
    /* The bound transcript, by the same absent-stays-absent rule as `work`:
     * a ledger that never wrote the key carries no field at all. */
    ...('transcript' in body.value ? { transcript: str(body.value, 'transcript') } : null),
  };
}

/** THE COUNT LINE'S FOUR NUMBERS, from one reading (PILLS, 2026-08-24).
 *
 *  `live` is what the lane vouches for as running (the hook's `active`: open,
 *  ledger and pending), `unproven` what it recorded and cannot vouch for,
 *  `total` is the two together and is what the chip COUNTS, `byLedger` how
 *  many of the live ones stand on the CLI's records alone. The ledger's own
 *  figures are taken where it wrote them (exact past the item cap) and the
 *  list is counted where it did not, and the two halves are never mixed: a
 *  file that wrote `active` and not `unproven` is a file from before
 *  uncertainty existed, and reads zero unproven rather than a count of
 *  items no writer ever qualified.
 *
 *  THE DISPLAY LAW IS ABOUT ONE GENERATION OF WRITER, not every object a
 *  caller can assemble. The current hook writes `active` and `unproven`
 *  together from the same item list, so `total` is their sum and cannot read
 *  zero beside a positive NOT PROVEN count. A file with neither field derives
 *  both halves from its items. An active-only file is deliberately exempt: it
 *  predates uncertainty, so its written active count is trusted and unproven
 *  stays zero even if stale items remain. Deriving the missing half there
 *  would mix the old writer's count with proof words it never wrote and turn
 *  compatibility into a new claim. */
export function subagentTally(
  read: Extract<SubagentsRead, { kind: 'items' }>,
): { live: number; unproven: number; total: number; byLedger: number } {
  const liveItems = read.items.filter((i) => subagentProofLive(i.proof)).length;
  const unprovenItems = read.items.length - liveItems;
  const live = read.active ?? liveItems;
  const unproven = read.active !== null && read.unproven === null
    ? 0
    : read.unproven ?? unprovenItems;
  const byLedger = read.byLedger ?? read.items.filter((i) => i.proof === 'ledger').length;
  return { live, unproven, total: live + unproven, byLedger };
}

/** The state word one item wears, for the sheet's detail line and the tip. */
export function subagentStateWord(item: Pick<LaneSubagentItem, 'proof'>): string {
  return subagentProofWord(item.proof);
}

/** JSON to an object, or the sentence for why not. */
function parseBody(text: string): { value: Record<string, unknown> } | { detail: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { detail: 'the sidecar did not answer in JSON' };
  }
  const value = obj(parsed);
  if (!value) return { detail: 'the sidecar answered with nothing usable' };
  return { value };
}

/**
 * base64 to TEXT, through the bytes, and the second step is the whole point.
 *
 * `atob` gives one CHARACTER PER BYTE, which is what `lib/doc` wants (it hands
 * the bytes to a `Uint8Array` and never treats them as text) and is exactly
 * wrong here: this file is UTF-8 and its `command` values carry the estate's own
 * elision mark, U+2026, in three bytes. Read as characters, `ship…` reaches the
 * card as `shipâ¦` - the estate's text corrupted by the transport, which is the
 * one thing a relay may never do. Caught at the point of use by the unfold's own
 * test, which asks for the ellipsis the measured file carries.
 */
function utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** The absence every file carries when the read itself failed. One sentence,
 *  one cause: an ssh that did not answer says nothing about any file. */
function allAbsent(detail: string): LaneIntelRead {
  return {
    shells: { kind: 'absent', detail },
    workers: { kind: 'absent', detail },
    subagents: { kind: 'absent', detail },
  };
}

/** Decode one part of the command's answer. Generic over the read type with an
 *  `absent` factory, because the subagent ledger's read is not a
 *  {@link SidecarRead} and its transport handling is this same ladder. */
function readPart<R>(
  part: RawSidecar | undefined,
  parse: (text: string) => R,
  absent: (detail: string, sidecarDirectory?: boolean) => R,
): R {
  if (!part || typeof part !== 'object') {
    return absent('the lane host answered without this file');
  }
  if (part.kind === 'absent') {
    return absent(part.detail ?? 'the lane host gave no reason', part.sidecarDirectory);
  }
  /* A FAILED READING KEEPS ITS OWN REASON. These two legs have no fault flag
   * to raise the way the workers leg does, so the least this can do is carry
   * the far side's sentence through instead of replacing it with the generic
   * shape complaint below. Named explicitly so the marker added for Astra's
   * VERDICT-5 item 9 does not quietly lose detail on the other two files. */
  if (part.kind === 'unreadable') {
    return absent(part.detail ?? 'the lane host could not read this file and gave no reason');
  }
  if (part.kind !== 'file' || typeof part.base64 !== 'string') {
    return absent(part.detail ?? 'the lane host answered in a shape this dock cannot read');
  }
  let text: string;
  try {
    text = utf8(part.base64);
  } catch {
    return absent('the lane host answered with something that was not base64');
  }
  return parse(text);
}

/** The absent arm both {@link SidecarRead} parsers share. */
function absentPart<T>(detail: string, sidecarDirectory?: boolean): SidecarRead<T> {
  return typeof sidecarDirectory === 'boolean'
    ? { kind: 'absent', detail, sidecarDirectory }
    : { kind: 'absent', detail };
}

/** One lane's waits file (lane_waits@1): the lane it names and its in progress "Waiting on"
 *  candidates by id and subject only; nothing else the file carries is read. */
export type LaneWaitsRead =
  | { kind: 'absent'; detail: string }
  | { kind: 'items'; lane: string | null; items: { id: string; subject: string }[] };

/** Parse the lane waits feed file. Exactly schema lane_waits@1 (a missing schema key is
 *  tolerated, a present other one refused by name); items read by name, id and subject only, and
 *  an item without both as strings is skipped. */
export function readLaneWaitsJson(text: string): LaneWaitsRead {
  const body = parseBody(text);
  if ('detail' in body) return { kind: 'absent', detail: body.detail };
  if ('schema' in body.value) {
    const schema = str(body.value, 'schema');
    if (schema !== 'lane_waits@1') {
      return { kind: 'absent', detail: `the lane waits file names schema ${schema ?? 'nothing'}, which this app does not read` };
    }
  }
  const rawItems = body.value.items;
  if (!Array.isArray(rawItems)) return { kind: 'absent', detail: 'the lane waits file carries no items list' };
  const items: { id: string; subject: string }[] = [];
  for (const entry of rawItems) {
    const item = obj(entry);
    if (!item) continue;
    const id = str(item, 'id');
    const subject = str(item, 'subject');
    if (id !== null && subject !== null) items.push({ id, subject });
  }
  return { kind: 'items', lane: str(body.value, 'lane'), items };
}

/**
 * Decode the subagent ledger's part, which has the one answer the other two
 * files cannot give: `dead`.
 *
 * THE READER'S HALF OF THE CRASH REAPING RULE. This side cannot run `kill -0`
 * on a pid that lives on the lane host, so the remote loop did it and answered
 * DMUX-DEAD when the writer was gone. That maps to an EMPTY ledger with the
 * reason named, never to the relic items and never to a bare absence: a dead
 * writer's subagents died with it, so zero is what the ledger can still prove,
 * and the sentence in `dead` lets the dock say WHY it is answering off the
 * rows instead.
 */
function readSubagentsPart(part: RawSidecar | undefined): SubagentsRead {
  if (part && typeof part === 'object' && part.kind === 'dead') {
    return {
      kind: 'items',
      lane: null,
      pid: null,
      at: null,
      active: null,
      unproven: null,
      byLedger: null,
      items: [],
      dropped: [],
      dead: part.detail ?? 'the ledger\'s writer pid is gone',
    };
  }
  return readPart(part, readLaneSubagentsJson, (detail) => ({ kind: 'absent', detail }));
}

/**
 * Decode the workers part, which since WORKERBREATH answers `fileProbed`:
 * the bytes PLUS the pids the far side proved. A plain `file` on this slot
 * is a far side without the probe, and it is refused BY NAME rather than
 * read: bytes alone are exactly the unproven "running" the probe exists to
 * prevent, and a far side that changed costs a reading, never the caller.
 */
function readWorkersPart(part: RawSidecar | undefined, laneHost: string | null): WorkersRead {
  if (!part || typeof part !== 'object') {
    /* NOT A FAULT. A reply that omits this part is an estate host whose
     * `lane_intel` predates it, and every lane on such a host would wear a
     * mark saying a reading failed when none was ever sent. The three arms
     * below are faults because BYTES EXIST and this app could not use them. */
    return { kind: 'absent', detail: 'the lane host answered without this file' };
  }
  

  if (part.kind === 'unreadable') {
    return {
      kind: 'absent',
      detail: part.detail ?? 'the lane host could not read this file and gave no reason',
      fault: true,
    };
  }
  if (part.kind === 'absent') {
    return typeof part.sidecarDirectory === 'boolean'
      ? { kind: 'absent', detail: part.detail ?? 'the lane host gave no reason', sidecarDirectory: part.sidecarDirectory }
      : { kind: 'absent', detail: part.detail ?? 'the lane host gave no reason' };
  }
  if (part.kind !== 'fileProbed' || typeof part.base64 !== 'string') {
    return {
      kind: 'absent',
      detail: 'the lane host sent worker bytes without a liveness probe, and an unproven worker is not a running one',
      fault: true,
    };
  }
  const live = part.live;
  if (!Array.isArray(live) || live.some((n) => typeof n !== 'number' || !Number.isSafeInteger(n))) {
    return { kind: 'absent', detail: 'the lane host answered a worker probe this app cannot read', fault: true };
  }
  let text: string;
  try {
    text = utf8(part.base64);
  } catch {
    return { kind: 'absent', detail: 'the lane host answered with something that was not base64', fault: true };
  }
  return readCodexWorkersJson(text, live as number[], laneHost);
}

/* ---- THE LANE SWEEP, DECLARED BY THE BROWSER HARNESS (PILLSETTLE r2) ----
 *
 * WHY IT EXISTS. The dock's pills row waits for two sources and draws nothing
 * until both have answered. One of them is this sweep, and in a browser it
 * cannot answer anything at all: the line above refuses outside Tauri, so the
 * row's wait, its staggered arrival and the words it settles on are three
 * states no reviewer, no gate and no walk could ever put on screen. Read AN
 * refused round one on exactly that: the built app proof did not stagger the
 * two production sources, and the row it settled on carried the harness's own
 * long sentence instead of plain worker words.
 *
 * THE RULES ARE `lib/chromeHarness`'S, whole, because this is the same kind of
 * fixture for the same kind of hole:
 *
 *   - THE BRANCH THAT APPLIES IT IS ON THE HARNESS SIDE OF `isTauri()`, so no
 *     shipped app can take a lane reading from a storage key.
 *   - IT DECLARES WHAT THE READER READS, NEVER WHAT THE SURFACE DRAWS. A
 *     declared reply is the wire shape `lane_intel` answers, base64 payloads
 *     and all, and it is parsed by the very same readers a real reply is. A
 *     fixture that named a count would prove nothing about the code that
 *     decides one.
 *   - A MANGLED FIXTURE IS NO FIXTURE. Anything this cannot read as the wire
 *     shape leaves the browser's ordinary absence standing, never an empty
 *     reading.
 *
 * AND IT CAN HOLD THE REPLY. `INTEL_HARNESS_HOLD` says the lane host has been
 * asked and has not answered, which is the state the whole round is about; the
 * dock does not ask while it stands, so nothing is pending and nothing leaks.
 * The row's own two second bound still ends the wait, because a fixture may
 * stage a state and may not repeal a law.
 *
 * A PUBLISHER RATHER THAN A STORAGE READ, for the reason the chrome fixture is
 * re-read on a beat: a walk seeds the key after the page is up, and a fetch
 * that read storage itself would put a `localStorage` call on every sweep tick
 * of the shipped app. App.tsx reads the key inside its own harness arm and
 * publishes here; the dock subscribes for the version.
 */

/** Where the harness leaves the sweep's reply. Read by App.tsx and by nothing
 *  else. */
export const INTEL_HARNESS_KEY = 'dmux.intel.harness';

/** The one value that means "asked, and the lane host has not answered". */
export const INTEL_HARNESS_HOLD = 'hold';

/** How often the harness re-reads its own key. Faster than the chrome
 *  fixture's beat because what this stages is a MOMENT rather than a frame: a
 *  walk photographing the wait at 0, 100 and 300 ms cannot spend a whole
 *  chrome beat waiting for the key to be noticed. */
export const INTEL_HARNESS_TICK_MS = 120;

let intelFixture: string | null = null;
let intelFixtureAt = 0;
const intelFixtureSubs = new Set<() => void>();

/** App.tsx's beat, on the harness side of `isTauri()`. */
export function publishIntelFixture(raw: string | null): void {
  const next = raw === null || raw.trim() === '' ? null : raw;
  if (next === intelFixture) return;
  intelFixture = next;
  intelFixtureAt += 1;
  for (const cb of intelFixtureSubs) cb();
}

/** The dock's snapshot: a counter, because what the dock needs to know is that
 *  the declared reply CHANGED and this lane must be asked again. */
export function intelFixtureVersion(): number {
  return intelFixtureAt;
}

/** The dock's subscription, in `useSyncExternalStore`'s own shape. */
export function onIntelFixtureChange(cb: () => void): () => void {
  intelFixtureSubs.add(cb);
  return () => { intelFixtureSubs.delete(cb); };
}

/** Is the harness holding the reply? False in the shipped app, always. */
export function intelFixtureHolds(): boolean {
  return intelFixture !== null && intelFixture.trim() === INTEL_HARNESS_HOLD;
}

/** Drop the fixture. The suites drive it and a held reply carried between them
 *  would hold a row the next test meant to watch settle. */
export function resetIntelFixtureForTest(): void {
  publishIntelFixture(null);
}

/** The declared reply as the wire shape, or null for every ordinary page and
 *  for a fixture this cannot read. Never throws. */
function harnessIntelReply(): RawIntel | null {
  if (intelFixture === null || intelFixtureHolds()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(intelFixture);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed as RawIntel;
}

/**
 * Ask the lane host for both sidecars.
 *
 * NEVER THROWS, and the rule includes a command that RESOLVED with a shape this
 * signature does not promise - the defect `fetchSeatUsage` already paid for,
 * where a `void fetch(...).then(...)` in the dock had nowhere to put a `.catch`
 * and the throw surfaced as an unhandled rejection instead of a named absence.
 *
 * `detail` ASKS FOR ONE ITEM'S DETAIL on the same read (bottom bar design
 * 1.3 and 1.7): the one poll carries it while a pill's detail is open, so a
 * detail costs no call of its own. It is SENT ONLY WHEN SET, and the command's
 * arguments are exactly `{host, lane}` otherwise, as they have always been. A
 * key outside the grammar is never sent: the lane host refuses such a key
 * before any ssh, which would cost the whole reading, so this side makes the
 * ordinary read and names the refusal on `detail` instead.
 */
export function fetchLaneIntel(
  host: string,
  lane: string,
  detail?: string | null,
): Promise<LaneIntelRead> {
  return journalLaneRead(host, lane, () => fetchLaneIntelCore(host, lane, detail)).then((read) => noteHostModels(host, read));
}

/** THE HOST'S MODEL LIST RIDES THIS READ (lib/modelCatalog): every answer tells the host's catalog what its block
 *  said, and an answer with no block says nothing, so the catalog keeps what it had. */
function noteHostModels(host: string, read: LaneIntelRead): LaneIntelRead {
  noteModelCatalog(host, read?.background);
  return read;
}

/** The ordinary read, journaled; the one the refused-key path reuses. */
function readLaneIntelJournaled(host: string, lane: string): Promise<LaneIntelRead> {
  return journalLaneRead(host, lane, () => fetchLaneIntelCore(host, lane)).then((read) => noteHostModels(host, read));
}

/** THE LANE READ'S OWN JOURNAL LINE. A read that failed on the hub copy told
 *  nobody but the monitors sheet's foot; the boot journal said nothing, so a
 *  press and the journal watchers passed it silently. One line is written per
 *  CHANGE of outcome for a host and lane (a failure, a failure with a new
 *  reason, the first good read after one), never for a repeat, and a lane's
 *  lines are capped per boot like the tray-why line. */
export const LANE_READ_JOURNAL_MAX = 40;
const laneReadLast = new Map<string, string>();
const laneReadCount = new Map<string, number>();

export function resetLaneReadJournalForTest(): void {
  laneReadLast.clear();
  laneReadCount.clear();
}

function laneReadFailure(read: LaneIntelRead): string | null {
  if (read.shells.kind !== 'absent' || read.workers.kind !== 'absent' || read.subagents.kind !== 'absent') {
    return null;
  }
  if (laneFeedMissing(read)) return null;
  /* A real answer for a lane with no files: the core always sets sidecarDirectory on a real shells answer; only allAbsent leaves it unset. */
  if (typeof read.shells.sidecarDirectory === 'boolean') return null;
  const said = read.shells.detail;
  return typeof said === 'string' && said !== '' ? said.slice(0, 200) : 'no reason given';
}

/** A lane read that failed on the link, by the journal line's own test: every file absent with the link's reason, and
 *  never a real answer for a lane with no files. */
export function laneReadFailed(read: LaneIntelRead): boolean {
  return laneReadFailure(read) !== null;
}

/** What the dock holds for one lane: the read, the moment it was ASKED, and how many reads in a row have missed since
 *  that read was taken (0 or 1; a held read never outlives a second miss). */
export interface HeldLaneRead { read: LaneIntelRead; readAt: number; missed?: number }



export function holdThroughOneMiss(
  prev: HeldLaneRead | undefined,
  read: LaneIntelRead,
  readAt: number,
  maxAgeMs: number = SIDECAR_MAX_AGE_MS,
): HeldLaneRead {
  if (laneReadFailed(read) && prev !== undefined && (prev.missed ?? 0) === 0 && !laneReadFailed(prev.read)) {
    const age = readAt - prev.readAt;
    if (age >= 0 && age <= maxAgeMs) return { read: prev.read, readAt: prev.readAt, missed: 1 };
  }
  return { read, readAt };
}

/**
 * A SLOW READ IS NOT A DEAD LANE (status word law, 16 Nov 2026).
 *
 * `holdThroughOneMiss` covers one miss. On a slow link (15 s per ssh) every read can miss its clock for minutes while
 * the lane is fine, and the second miss used to blank the lane's work, sub-agent and Codex details. So a read that
 * failed on the link keeps the lane's last good reading, with its own moment, for as long as that reading is younger
 * than `deadAfterMs` (the dock passes the workspace server watch's silent window, the app's one bar for dead). Each
 * further miss only counts. Past the bar, or with no good reading ever, the failure is said as before.
 */
export function holdSlowRead(
  prev: HeldLaneRead | undefined,
  read: LaneIntelRead,
  readAt: number,
  deadAfterMs: number,
): HeldLaneRead {
  if (laneReadFailed(read) && prev !== undefined && !laneReadFailed(prev.read)) {
    const age = readAt - prev.readAt;
    if (age >= 0 && age <= deadAfterMs) {
      return { read: prev.read, readAt: prev.readAt, missed: (prev.missed ?? 0) + 1 };
    }
  }
  return { read, readAt };
}

/** What the dock draws for a lane: the read, and the kept reading's age in the bar's own words when it is a kept one.
 *  `read` null means nothing may be drawn (never read, or past the bar for dead): the caller says it could not read. */
export interface DrawnLaneRead { read: LaneIntelRead | null; keptAge: string | null }

export function drawnLaneRead(held: HeldLaneRead | undefined, now: number, deadAfterMs: number): DrawnLaneRead {
  if (held === undefined) return { read: null, keptAge: null };
  const age = now - held.readAt;
  if (age < 0) return { read: null, keptAge: null };
  const kept = (held.missed ?? 0) > 0;
  if (kept) {
    return age <= deadAfterMs ? { read: held.read, keptAge: keptAgeWord(age) } : { read: null, keptAge: null };
  }
  return age <= SIDECAR_MAX_AGE_MS ? { read: held.read, keptAge: null } : { read: null, keptAge: null };
}

/** The one plain line a kept reading's foot carries. */
export function keptReadSentence(keptAge: string): string {
  return `Showing the last details read, ${keptAge}. The lane was slow to answer.`;
}

/** The caller gets the read's OWN promise, so the journal adds no tick to the
 *  wait the dock's suites count; the line is written beside it. */
function journalLaneRead(
  host: string,
  lane: string,
  read: () => Promise<LaneIntelRead>,
): Promise<LaneIntelRead> {
  const startedAt = Date.now();
  const pending = read();
  void pending.then((result) => {
    noteLaneRead(host, lane, startedAt, result);
    /* THE LANE HOST'S WORD ON THE LANE'S SESSION (task 612, lib/laneRestart): a live Claude bound, or none. A read with
     * no background block says nothing, so a failed or slow read can never make a lane look like it is restarting. */
    try { noteLaneIntelSession(host, lane, result.background, startedAt); } catch { /* never fails the read */ }
  }, () => undefined);
  return pending;
}

function noteLaneRead(host: string, lane: string, startedAt: number, result: LaneIntelRead): void {
  try {
    if (!lane || !isTauri()) return;
    const key = `${host}\u0000${lane}`;
    const ms = Math.max(0, Date.now() - startedAt);
    const failure = laneReadFailure(result);
    const last = laneReadLast.get(key);
    let line: string | null = null;
    if (failure !== null) {
      const state = `failed: ${failure}`;
      if (last !== state) {
        laneReadLast.set(key, state);
        line = `${lane} ${state} after ${ms} ms`;
      }
    } else if (last !== undefined) {
      laneReadLast.delete(key);
      line = `${lane} ok again after ${ms} ms`;
    }
    if (line !== null) {
      const written = laneReadCount.get(key) ?? 0;
      if (written < LANE_READ_JOURNAL_MAX) {
        laneReadCount.set(key, written + 1);
        noteBoot('lane-read', line);
      }
    }
  } catch {
    /* A journal that throws must never fail the read it narrates. */
  }
}

async function fetchLaneIntelCore(
  host: string,
  lane: string,
  detail?: string | null,
): Promise<LaneIntelRead> {
  if (typeof detail === 'string' && detail !== '' && !BG_DETAIL_KEY_RE.test(detail)) {
    const read = await readLaneIntelJournaled(host, lane);
    return {
      ...read,
      detail: detailAbsent(
        `the detail key ${JSON.stringify(detail.slice(0, 80))} is not one this dock may ask for, so it was not sent`,
      ),
    };
  }
  const args = typeof detail === 'string' && detail !== '' ? { host, lane, detail } : { host, lane };
  const askedAt = Date.now();
  let raw: RawIntel;
  if (!isTauri()) {
    /* THE HARNESS MAY DECLARE THIS REPLY (see the fixture below). Where it
     * does not, the browser's answer is the one it has always been. What a
     * declared reply reaches is the SAME parsing every real reply reaches,
     * three lines down: the fixture states the bytes the lane host would have
     * sent and never the readings this app makes of them. */
    const declared = harnessIntelReply();
    if (declared === null) return allAbsent('no estate link in the browser harness');
    raw = declared;
  } else {
    if (!lane) return allAbsent('no lane is selected');
    

    if (isPublicEdition()) {
      return askOnce(host, 'laneFeed', async () => {
        let answer: RawIntel;
        try {
          answer = await countedChatRead(() => invoke<RawIntel>('lane_intel', args));
        } catch (err) {
          return allAbsent(err instanceof Error ? err.message : String(err));
        }
        return readLaneIntel(answer, lane, askedAt);
      }, laneFeedMissing, () => ({
        shells: { kind: 'absent', detail: NOT_AVAILABLE, sidecarDirectory: false },
        workers: { kind: 'absent', detail: NOT_AVAILABLE },
        subagents: { kind: 'absent', detail: NOT_AVAILABLE },
      }));
    }
    try {
      raw = await countedChatRead(() => invoke<RawIntel>('lane_intel', args));
    } catch (err) {
      return allAbsent(err instanceof Error ? err.message : String(err));
    }
  }
  return readLaneIntel(raw, lane, askedAt);
}

/**
 * True for a lane read that proves the machine has no lane feed at all: no
 * estate lane-shells directory, and no worker file or ledger either, with no
 * fault on any of the three. Any file, any refusal and any transport failure
 * is not this proof.
 */
export function laneFeedMissing(read: LaneIntelRead): boolean {
  return read.shells.kind === 'absent' && read.shells.sidecarDirectory === false
    && read.workers.kind === 'absent' && read.workers.fault !== true
    && read.subagents.kind === 'absent';
}

/** The command's answer to a reading, one ladder for the harness and the core. */
function readLaneIntel(raw: RawIntel, lane: string, askedAt: number = Date.now()): LaneIntelRead {
  if (!raw || typeof raw !== 'object') {
    return allAbsent('the lane host answered in a shape this app cannot read');
  }
  if (raw.kind === 'transportMissing') {
    return allAbsent('ssh is not installed on this Mac, so the lane host cannot be reached');
  }
  if (raw.kind !== 'read') {
    return allAbsent(typeof raw.detail === 'string' ? raw.detail : 'the lane host said nothing');
  }
  /* The lane host's own name, when it said one. Anything but a non-empty
   * string is the far side not saying, and the worker reader then places no
   * named host as local (the pid law). */
  const laneHost = typeof raw.host === 'string' && raw.host.trim() !== '' ? raw.host : null;
  /* THE LANE ECHO CHECK, ON THIS PATH TOO.
   *
   * Astra VERDICT-5 item 9: the sweep refuses a worker file that names a
   * different lane than the one it was read under, and this path did not, so
   * the same file drew differently depending on which reader reached it. A
   * file naming another lane is either a copy someone made or a writer aimed
   * at the wrong path, and neither may light this lane's dock. One rule, both
   * readers. */
  const workers = readWorkersPart(raw.workers, laneHost);
  const background = readBackgroundPart(raw.background);
  const detail = readDetailPart(raw.detail);
  /* The server's own time, when the far side said it: epoch seconds above zero. Anything else is
   * the far side not saying, and the hub pill then shows no place (contract 9b). It is paired with
   * this Mac's time BEFORE the ask was sent, so the time counted since is never too short and a
   * place can only be called stale early, never fresh late. */
  const serverNow = (raw as { serverNow?: unknown }).serverNow;
  const serverClock = typeof serverNow === 'number' && Number.isFinite(serverNow) && serverNow > 0
    ? { serverMs: Math.floor(serverNow) * 1000, readMs: askedAt } : undefined;
  return {
    ...(serverClock !== undefined ? { serverClock } : null),
    shells: readPart<SidecarRead<LaneItem>>(raw.shells, readLaneShellsJson, absentPart),
    workers: workers.kind === 'items' && workers.lane !== null && workers.lane !== lane
      ? { kind: 'absent', detail: `the worker file under ${lane} names lane ${workers.lane}`, fault: true }
      : workers,
    subagents: readSubagentsPart(raw.subagents),
    /* Present only when the far side answered the part, so a reading from a
     * far side without the block carries no key at all (design 1.5). */
    ...(background !== undefined ? { background } : null),
    ...(detail !== undefined ? { detail } : null),
  };
}

/** The background block's part: undefined when the lane host printed no
 *  `DMUX-BG` line, the parsed block for its bytes, and the far side's own
 *  sentence as an absence for anything else. The ladder is `readPart`'s, so
 *  this file and the three beside it fail in the same words. */
function readBackgroundPart(part: RawSidecar | undefined): BackgroundRead | undefined {
  if (part === undefined || part === null) return undefined;
  return readPart<BackgroundRead>(part, readBackgroundBlock, (detail) => ({ kind: 'absent', detail }));
}

/** The detail block's part: undefined when no `DMUX-BGD` line came, the
 *  parsed detail for its bytes, and otherwise an empty detail naming why. A
 *  string on this field of a `read` is a far side this dock cannot read. */
function readDetailPart(part: string | RawSidecar | undefined): BackgroundDetailRead | undefined {
  if (part === undefined || part === null) return undefined;
  if (typeof part !== 'object') {
    return detailAbsent('the lane host answered the detail in a shape this dock cannot read');
  }
  return readPart<BackgroundDetailRead>(part, readBackgroundDetail, detailAbsent);
}

/** A detail with nothing in it but the reason, under the detail line's own
 *  tag, so a pill's detail can say why it has no body. */
function detailAbsent(reason: string): BackgroundDetailRead {
  return { ...emptyBackgroundDetail(), absences: [{ tag: BG_DETAIL_LINE_TAG, reason }] };
}

/* ---- THE HOST-KEYED SUBAGENT FEED (DATAFEED, 2026-08-22) ----
 *
 * The rail's orbit rings stayed dark because no per-seat feed existed: the
 * dock reads ONE lane's ledger on its own cadence, and the rail needs every
 * lane's. This is that feed: the `subagents_index` command sweeps
 * `~/.dmux/state/lane-subagents/*.json` on the estate host in one ssh, each
 * file under the same laws as the per-lane read - bytes only after the
 * far-side `kill -0` proved the writer pid alive, DEAD when it is gone, a
 * named refusal for everything else - and this reader parses each lane's
 * bytes through the SAME `readLaneSubagentsJson` the dock trusts, so the ring
 * and the chip can never read one file by two grammars.
 */

/** The estate-wide feed, or the named reason there is nothing to read.
 *
 *  `readAt` is THIS APP'S clock at the fetch, and it is the staleness axis on
 *  purpose: the ledger file itself has NO freshness rule (it is written on
 *  events, not on a clock - see {@link SubagentsRead}), and its liveness proof
 *  is the far-side `kill -0` run AT READ TIME. So what goes stale is the
 *  READING, and a reading past {@link SUBAGENTS_READ_MAX_AGE_MS} goes dark
 *  rather than lying. */
export type HostSubagentsRead =
  | { kind: 'unread' }
  | { kind: 'unavailable'; detail: string; readAt: number }
  | { kind: 'absent'; detail: string; readAt: number }
  | {
    kind: 'read';
    lanes: Record<string, SubagentsRead>;
    /** The same sweep over the estate's Codex worker records (DATAFEED,
     *  2026-08-24): the ring read only the Claude hook's ledger while the
     *  dispatchers record detached Codex work in its own directory, so the
     *  System lane ran real work over a ring reading an honest zero. Keyed
     *  by lane exactly as `lanes` is, parsed through the same probed-file
     *  reader the dock's per-lane worker line takes. */
    workerLanes: Record<string, WorkersRead>;
    /** The lane waits feed (lane_waits@1), the third folder of the same sweep: for each lane the
     *  estate sweep read, the name of the lane it waits on as it wrote it (the first in progress
     *  "Waiting on <lane>: ..." task in id order), or null when it waits on nobody. Optional so a
     *  reading built without it, and a far side that sends none, read as no waits. */
    waitLanes?: Record<string, string | null>;
    /** The lane jobs feed (lane_jobs@1, `DMUX-JOBS` rows), the fourth folder of the same sweep:
     *  for each lane the long jobs its wrapper labelled, only the ones whose pid the far side's
     *  `kill -0` proved live, and a file the writer has not renewed for two minutes as a named
     *  absence (lib/laneJobs). Optional so a reading built without it, and a far side that sends
     *  none, read as no jobs. */
    jobLanes?: Record<string, LaneJobsRead>;
    readAt: number;
  };

/** One independent subagent reading per watched host. */
export type SubagentsFeed = Record<HostKey, HostSubagentsRead>;

/** How old a feed READING may be before the rings it lit go dark.
 *
 *  Three sweep ticks, the sidecar cadence's own proportion: the sweep asks
 *  every {@link INTEL_REFRESH_MS}, so a healthy feed refreshes three times
 *  inside this window and a ring is never dropped merely because one ssh was
 *  slow, while a sweep that has STOPPED answering takes every ring with it
 *  within the minute. The page's law is the reason this exists at all: a
 *  stale ledger reading goes dark rather than lying. */
export const SUBAGENTS_READ_MAX_AGE_MS = 3 * INTEL_REFRESH_MS;

/** At most three host links are open for one subagent sweep. */
export const SUBAGENTS_HOST_CONCURRENCY = 3;

/** The wire shape `subagents_index` answers (dmux_pty::SubagentsIndex). */
interface RawSubagentsIndex {
  kind?: string;
  detail?: string;
  rows?: { lane?: string; file?: RawSidecar }[];
  workers?: { lane?: string; file?: RawSidecar }[];
  /** The lane waits files, rows shaped exactly as `rows`. Absent on an older far side, which
   *  reads as no waits. */
  waits?: { lane?: string; file?: RawSidecar }[];
  /** The lane jobs files, rows shaped exactly as `workers` (the proven live pids beside the bytes).
   *  Absent on an older far side, which reads as no jobs. */
  jobs?: { lane?: string; file?: RawSidecar }[];
  /** THE HOST THE SWEEP RAN EVERY `kill -0` ON (C24-R2, 2026-08-24). The
   *  sweep scans both trees and probes every recorded pid on the estate host,
   *  exactly as the per-lane read does, but its answer used to omit the host,
   *  so this reader placed no host and every worker naming a box read foreign.
   *  A Codex worker recorded on the estate host itself was then never proven
   *  against the live set it belonged to, so a running round read as an
   *  expiring declaration. Optional exactly as the per-lane `host` is: a far
   *  side that did not say leaves the worker reader unable to place a named
   *  host, which is the conservative reading an older reply without this field
   *  keeps. */
  probeHost?: string;
}

/** Parse the sweep's answer. Exported so every arm can be pinned without a
 *  host to ask, exactly as {@link readLaneSubagentsJson} is. */
export function readSubagentsIndex(
  raw: RawSubagentsIndex,
  readAt: number,
  host: HostKey = '',
): HostSubagentsRead {
  const hostName = host === '' ? 'the estate host' : 'that host';
  if (!raw || typeof raw !== 'object') {
    return { kind: 'unavailable', detail: `${hostName} answered in a shape this app cannot read`, readAt };
  }
  if (raw.kind === 'transportMissing') {
    return { kind: 'unavailable', detail: `ssh is not installed on this Mac, so ${hostName} cannot be reached`, readAt };
  }
  if (raw.kind === 'absent') {
    return { kind: 'absent', detail: raw.detail ?? 'no ledgers on this host', readAt };
  }
  if (raw.kind !== 'read' || !Array.isArray(raw.rows)) {
    return { kind: 'unavailable', detail: raw.detail ?? `${hostName} said nothing`, readAt };
  }
  const lanes: Record<string, SubagentsRead> = {};
  for (const row of raw.rows) {
    if (!row || typeof row !== 'object' || typeof row.lane !== 'string' || row.lane === '') continue;
    const read = readSubagentsPart(row.file);
    /* THE LANE ECHO CHECK, per lane: each ledger names its own lane, and a
     * body naming ANOTHER lane is a file that cannot be trusted under this
     * key - the same wrong-lane refusal the dock's intel cache makes. It
     * becomes a named absence, never a reading, so the ring it would have
     * lit stays dark instead of wearing a stranger's count. */
    lanes[row.lane] = read.kind === 'items' && read.lane !== null && read.lane !== row.lane
      ? { kind: 'absent', detail: `the ledger under ${row.lane} names lane ${read.lane}` }
      : read;
  }
  /* THE HOST THE SWEEP RAN ITS PROBES ON (C24-R2), read exactly as the
   * per-lane intel reads its own `host`: anything but a non-empty string is
   * the far side not saying, and the worker reader then places no named host
   * as local, the same conservative reading an older reply without this field
   * gets. Carried into every worker row so a worker whose file records this
   * host is proven against the live set the sweep sent, while a worker naming
   * another box stays foreign, because the `kill -0` above never ran there. */
  const probeHost = typeof raw.probeHost === 'string' && raw.probeHost.trim() !== '' ? raw.probeHost : null;
  const workerLanes: Record<string, WorkersRead> = {};
  for (const row of raw.workers ?? []) {
    if (!row || typeof row !== 'object' || typeof row.lane !== 'string' || row.lane === '') continue;
    const read = readWorkersPart(row.file, probeHost);
    /* The same lane echo check, for the same reason: a worker file naming
     * another lane may not light this lane's ring. */
    workerLanes[row.lane] = read.kind === 'items' && read.lane !== null && read.lane !== row.lane
      ? { kind: 'absent', detail: `the worker file under ${row.lane} names lane ${read.lane}`, fault: true }
      : read;
  }
  const waitLanes: Record<string, string | null> = {};
  for (const row of Array.isArray(raw.waits) ? raw.waits : []) {
    if (!row || typeof row !== 'object' || typeof row.lane !== 'string' || row.lane === '') continue;
    const read = readPart(row.file, readLaneWaitsJson, (detail) => ({ kind: 'absent' as const, detail }));
    /* The same lane echo check: a feed file naming another lane may not turn this lane's row blue. */
    if (read.kind !== 'items' || (read.lane !== null && read.lane !== row.lane)) continue;
    waitLanes[row.lane] = firstLaneWait(read.items)?.lane ?? null;
  }
  const jobLanes: Record<string, LaneJobsRead> = {};
  for (const row of Array.isArray(raw.jobs) ? raw.jobs : []) {
    if (!row || typeof row !== 'object' || typeof row.lane !== 'string' || row.lane === '') continue;
    const read = readLaneJobsPart(row.file);
    /* The same lane echo check: a jobs file naming another lane may not light this lane's row. */
    jobLanes[row.lane] = read.kind === 'items' && read.lane !== null && read.lane !== row.lane
      ? { kind: 'absent', detail: `the jobs file under ${row.lane} names lane ${read.lane}` }
      : read;
  }
  return { kind: 'read', lanes, workerLanes, waitLanes, jobLanes, readAt };
}

/** One `DMUX-JOBS` row's file: bytes only with the far side's probe beside them, the worker
 *  line's law, so a job whose pid was not proven live is never drawn. A refusal (the two minute
 *  rule, an unreadable or oversized file) and any shape this app cannot use are named absences. */
export function readLaneJobsPart(part: RawSidecar | undefined): LaneJobsRead {
  if (!part || typeof part !== 'object') return { kind: 'absent', detail: 'the estate host answered without this file' };
  if (part.kind === 'absent' || part.kind === 'unreadable') {
    return { kind: 'absent', detail: part.detail ?? 'the estate host gave no reason' };
  }
  if (part.kind !== 'fileProbed' || typeof part.base64 !== 'string') {
    return { kind: 'absent', detail: 'the estate host sent lane jobs without a liveness probe, and an unproven job is not a running one' };
  }
  const live = part.live;
  if (!Array.isArray(live) || live.some((n) => typeof n !== 'number' || !Number.isSafeInteger(n))) {
    return { kind: 'absent', detail: 'the estate host answered a job probe this app cannot read' };
  }
  let text: string;
  try {
    text = utf8(part.base64);
  } catch {
    return { kind: 'absent', detail: 'the estate host answered with something that was not base64' };
  }
  return readLaneJobsJson(text, live as number[]);
}

/** A lane's live long jobs off the estate sweep, for the rail row and the dock alike, so the two
 *  can never disagree: none unless the host's sweep answered and is still fresh
 *  ({@link SUBAGENTS_READ_MAX_AGE_MS}), the rule the orbit rings keep. */
export function laneJobsOf(
  read: HostSubagentsRead | undefined, lane: string, now: number,
): readonly LaneJob[] {
  if (!read || read.kind !== 'read' || now - read.readAt > SUBAGENTS_READ_MAX_AGE_MS) return [];
  const jobs = read.jobLanes?.[lane];
  return jobs && jobs.kind === 'items' ? jobs.items : [];
}

/**
 * Ask one watched host for every lane's subagent ledger. NEVER THROWS, the
 * rule {@link fetchLaneIntel} states and for the same reason: a sweep on a
 * store cadence has nowhere to put a catch.
 */
export async function fetchSubagentsIndex(host: HostKey = ''): Promise<HostSubagentsRead> {
  const readAt = Date.now();
  if (!isTauri()) {
    return { kind: 'unavailable', detail: 'no estate link in the browser harness', readAt };
  }
  

  if (isPublicEdition()) {
    return askOnce(host, 'subagentFeed', async (): Promise<HostSubagentsRead> => {
      let answer: RawSubagentsIndex;
      try {
        answer = await invoke<RawSubagentsIndex>('subagents_index', { host });
      } catch (err) {
        return { kind: 'unavailable', detail: err instanceof Error ? err.message : String(err), readAt };
      }
      return readSubagentsIndex(answer, Date.now(), host);
    }, (read) => read.kind === 'absent'
      && read.detail.includes('no lane-subagents directory')
      && read.detail.includes('no codex-workers directory'),
    () => ({ kind: 'absent', detail: NOT_AVAILABLE, readAt: Date.now() }));
  }
  let raw: RawSubagentsIndex;
  try {
    raw = await invoke<RawSubagentsIndex>('subagents_index', { host });
  } catch (err) {
    return {
      kind: 'unavailable',
      detail: err instanceof Error ? err.message : String(err),
      readAt,
    };
  }
  return readSubagentsIndex(raw, Date.now(), host);
}




/** What kind of screen is holding the lane. Closed, and an unknown word is
 *  REFUSED rather than coerced: a marker this build cannot classify must go
 *  dark, because the one thing worse than a missed flash is a flash with
 *  nothing behind it to answer. */
export type AttentionKind = 'permission' | 'question' | 'idle';

/** Which writer made this claim. `hook` is the CLI's own Notification event,
 *  `scan` is the estate's screen reader. Both write the same file. */
export type AttentionSource = 'hook' | 'scan';

/** One lane's marker, every field read BY NAME off the wire. */
export interface AttentionMarker {
  lane: string | null;
  /** The lane's own claude, and the WRITE PERMISSION as well as the liveness
   *  proof: bytes only cross the link after the far side's `kill -0` on this
   *  pid succeeded, so a marker that arrives is one whose writer was alive at
   *  read time. */
  pid: number | null;
  asking: boolean;
  /** The marker's own `kind` field. Renamed here only because `kind` is the
   *  union tag every read in this file carries; the wire spelling is `kind`
   *  and it is read by that name. Null is lawful only on a cleared marker,
   *  which may have been written by a build that never knew the word. */
  askKind: AttentionKind | null;
  /** When the ask BEGAN, epoch seconds, kept across a re-notification of the
   *  same kind so a stall does not look freshly born every minute. */
  since: number | null;
  /** When this file was last written, epoch seconds. What it proves depends
   *  entirely on who wrote it: see ATTENTION_READ_MAX_AGE_MS. */
  at: number | null;
  /** Monotonic per lane. The writers use it to refuse an out of order clear;
   *  the app uses it to announce a transition once rather than per repaint. */
  seq: number | null;
  source: AttentionSource;
  /** The CLI's message or the scanner's matched rows, so a wrong flash is
   *  traceable to the writer that made it. */
  evidence: string | null;
}

/**
 * One lane's reading, or the named reason there is not one.
 *
 * FIVE ARMS AND EACH IS A DIFFERENT FACT. `absent` is a lane with no marker,
 * which means UNKNOWN and never calm. `dead` is a marker whose writer pid the
 * lane host proved gone, which is a relic of a session that crashed with a
 * chooser on screen. `paused` is a lane the estate has stood down, which
 * outranks whatever its marker says. `unreadable` is a file this app will not
 * parse, which the rail must draw as unknown rather than as quiet. Only `read`
 * is a reading, and even a `read` can say `asking: false`.
 */
export type AttentionRead =
  | ({ kind: 'read' } & AttentionMarker)
  | { kind: 'absent'; detail: string }
  | { kind: 'dead'; detail: string }
  | { kind: 'paused'; detail: string }
  | { kind: 'unreadable'; detail: string };



export const ATTENTION_TICK_MS = 3000;

/**
 * How old a feed READING may be before the flashes it lit go dark.
 *
 * Three ticks, the subagent feed's own proportion (SUBAGENTS_READ_MAX_AGE_MS),
 * so a healthy sweep refreshes three times inside the window and one slow ssh
 * never drops a flash, while a sweep that has STOPPED answering takes every
 * flash with it inside ten seconds.
 *
 * WHAT GOES STALE IS THE READING, AND WHAT GOES STALE IN THE FILE DEPENDS ON
 * ITS WRITER. A hook marker is written on EVENTS and never on a clock, so its
 * `at` proves nothing at all and no age test may be spent on it: its liveness
 * is the writer pid, proven far side with `kill -0` before the bytes crossed,
 * exactly as the subagent ledger's is. A scanner marker re-stamps `at` on
 * every one second tick, so it IS datable, and it expires against this same
 * bound. A future stamp is refused outright from either writer, as
 * {@link sidecarFresh} already refuses one: a stamp from ahead of this Mac's
 * clock is a disagreement between two machines, not fresh evidence.
 */
export const ATTENTION_READ_MAX_AGE_MS = 3 * ATTENTION_TICK_MS;



export const ATTENTION_OUTAGE_GRACE_MS = 2 * ATTENTION_TICK_MS;

/**
 * THE MOMENT THIS RUN OF FAILURES BEGAN, carried from one failed sweep to the
 * next, so a grace can be measured against the OUTAGE rather than against the
 * latest miss.
 *
 * WHY IT IS NOT `readAt`. Every failed sweep stamps a fresh `readAt` - it is
 * the moment the app asked and was refused - so a grace measured against that
 * field resets on every tick and a link that had been down for an hour would
 * never once clear the window. The line would have gone from unreadable to
 * unreachable, which is the same defect wearing the fix's clothes.
 *
 * THE RULE IS ONE SENTENCE: a failure that follows a failure keeps the first
 * failure's stamp, and anything else starts a new run. `unread` is not a
 * failure and neither is a `read`, so the first miss after either is the
 * beginning of its own outage.
 *
 * PURE, AND APPLIED IN THE STORE'S ONE WRITER, which is the only place that
 * can see the feed that was there before. A test drives it directly.
 */
export function carryOutageSince(prev: AttentionFeed, next: AttentionFeed): AttentionFeed {
  if (next.kind !== 'unavailable' && next.kind !== 'absent') return next;
  const standing = prev.kind === 'unavailable' || prev.kind === 'absent';
  const since = standing ? prev.since ?? prev.readAt : next.readAt;
  return { ...next, since };
}

/** One host's marker feed, or the named reason there is nothing to read.
 *  Never a silent degradation: when the sweep cannot answer, the app SAYS so
 *  in the named absence idiom the rest of this file keeps. */
export type AttentionFeed =
  | { kind: 'unread' }
  | { kind: 'unavailable'; detail: string; readAt: number; since?: number }
  | { kind: 'absent'; detail: string; readAt: number; since?: number }
  | { kind: 'read'; lanes: Record<string, AttentionRead>; readAt: number };

/** One independent attention reading per watched host. */
export type AttentionFeedsByHost = Record<HostKey, AttentionFeed>;

/** At most three host links are open for one attention sweep. */
export const ATTENTION_HOST_CONCURRENCY = 3;



export function attentionOutage(feed: AttentionFeed, now: number): string | null {
  if (feed.kind === 'unread') return null;
  if (feed.kind === 'unavailable' || feed.kind === 'absent') {
    /* THE GRACE, and it is measured from the first miss of this run rather than
     * from the latest one; see {@link carryOutageSince} for why that is not
     * `readAt` and where the stamp is written. A feed that carries no stamp is
     * one nobody carried, so it answers for itself. */
    const since = feed.since ?? feed.readAt;
    return now - since >= ATTENTION_OUTAGE_GRACE_MS ? feed.detail : null;
  }
  /* THE STALE ARM KEEPS ITS OWN WAIT AND IS NOT GRACED TWICE. A reading is not
   * stale until ATTENTION_READ_MAX_AGE_MS, which is THREE ticks, so this arm
   * already stands longer than the grace before it says a word, and the flashes
   * it lit are dark for that whole window. A second wait stacked on top would
   * leave the rail dark with nothing on it saying why. */
  if (now - feed.readAt > ATTENTION_READ_MAX_AGE_MS) {
    const seconds = Math.max(1, Math.round((now - feed.readAt) / 1000));
    return `the estate has not answered for ${seconds} seconds`;
  }
  return null;
}

/** The wire shape `attention_index` answers (dmux_pty::AttentionIndex). */
interface RawAttentionIndex {
  kind?: string;
  detail?: string;
  rows?: { lane?: string; paused?: unknown; file?: RawSidecar }[];
}

const ATTENTION_KINDS: readonly string[] = ['permission', 'question', 'idle'];
const ATTENTION_SOURCES: readonly string[] = ['hook', 'scan'];

/**
 * One marker's bytes to a reading, every field read BY NAME and nothing
 * coerced.
 *
 * THE SCHEMA IS REFUSED BY NAME, the way {@link readLaneShellsJson} refuses
 * one, and with one difference stated rather than inherited: the shells reader
 * tolerates a file with NO schema key because files older than the key exist
 * on this estate. No file older than `lane_attention@1` exists anywhere, so a
 * marker that does not name it is not a legacy file, it is something else
 * writing into this directory, and it is refused.
 *
 * `now` is a parameter so every arm is pinnable without a clock. It is only
 * ever spent on the future stamp test.
 */
export function readLaneAttentionJson(text: string, now: number = Date.now()): AttentionRead {
  const body = parseBody(text);
  if ('detail' in body) return { kind: 'unreadable', detail: body.detail };
  const schema = str(body.value, 'schema');
  if (schema !== 'lane_attention@1') {
    return {
      kind: 'unreadable',
      detail: schema === null
        ? 'the waiting marker carries a schema this app cannot read'
        : `the waiting marker names schema ${schema}, which this app does not read`,
    };
  }
  const asking = body.value.asking;
  if (typeof asking !== 'boolean') {
    return { kind: 'unreadable', detail: 'the waiting marker does not say whether the lane is asking' };
  }
  const rawKind = body.value.kind;
  /* AN UNKNOWN KIND IS REFUSED, NOT COERCED. A word this build has not met
   * could be anything, and the honest drawing of anything is nothing. A
   * CLEARED marker may carry no kind at all, because a writer that never knew
   * which screen it was ending has nothing true to put there. */
  let askKind: AttentionKind | null = null;
  if (typeof rawKind === 'string' && ATTENTION_KINDS.includes(rawKind)) {
    askKind = rawKind as AttentionKind;
  } else if (rawKind !== null && rawKind !== undefined) {
    return {
      kind: 'unreadable',
      detail: `the waiting marker names a kind this app does not read: ${String(rawKind)}`,
    };
  } else if (asking) {
    return { kind: 'unreadable', detail: 'the waiting marker says a lane is asking and never says what with' };
  }
  const rawSource = str(body.value, 'source');
  if (rawSource === null || !ATTENTION_SOURCES.includes(rawSource)) {
    return {
      kind: 'unreadable',
      detail: rawSource === null
        ? 'the waiting marker names no writer'
        : `the waiting marker names writer ${rawSource}, which this app does not read`,
    };
  }
  const at = num(body.value, 'at');
  /* A STAMP FROM THE FUTURE IS REFUSED, exactly as `sidecarFresh` refuses one
   * and for the same reason: it is a clock disagreement between this Mac and
   * the lane host, and an unbounded age drawn as a reading is the shape of
   * every stale-evidence defect this app has already paid for. */
  if (at !== null && at * 1000 > now) {
    return { kind: 'unreadable', detail: 'the waiting marker is stamped ahead of this app\'s own clock' };
  }
  return {
    kind: 'read',
    lane: str(body.value, 'lane'),
    pid: signalablePid(body.value, 'pid'),
    asking,
    askKind,
    since: num(body.value, 'since'),
    at,
    seq: num(body.value, 'seq'),
    source: rawSource as AttentionSource,
    evidence: str(body.value, 'evidence'),
  };
}



export function readAttentionIndex(
  raw: RawAttentionIndex,
  readAt: number,
  host: HostKey = '',
): AttentionFeed {
  const hostName = host === '' ? 'the estate host' : 'that host';
  if (!raw || typeof raw !== 'object') {
    return { kind: 'unavailable', detail: `${hostName} answered in a shape this app cannot read`, readAt };
  }
  if (raw.kind === 'transportMissing') {
    return { kind: 'unavailable', detail: `ssh is not installed on this Mac, so ${hostName} cannot be reached`, readAt };
  }
  if (raw.kind === 'absent') {
    return { kind: 'absent', detail: raw.detail ?? 'no lane has written a waiting marker', readAt };
  }
  if (raw.kind !== 'read' || !Array.isArray(raw.rows)) {
    return { kind: 'unavailable', detail: raw.detail ?? `${hostName} said nothing`, readAt };
  }
  const lanes: Record<string, AttentionRead> = {};
  for (const row of raw.rows) {
    if (!row || typeof row !== 'object' || typeof row.lane !== 'string' || row.lane === '') continue;
    if (row.paused === true) {
      const place = host === '' ? 'on the estate' : 'on that host';
      lanes[row.lane] = { kind: 'paused', detail: `${row.lane} is paused ${place}, so it is left alone` };
      continue;
    }
    lanes[row.lane] = readAttentionPart(row.file, row.lane, readAt);
  }
  return { kind: 'read', lanes, readAt };
}

/** Decode one row's file, with the arm the marker alone can answer: `dead`,
 *  the far side's `kill -0` verdict on the writer pid. A dead writer's
 *  question died with it, so it is named and never drawn. */
function readAttentionPart(
  part: RawSidecar | undefined,
  lane: string,
  readAt: number,
): AttentionRead {
  if (part && typeof part === 'object' && part.kind === 'dead') {
    return { kind: 'dead', detail: part.detail ?? 'the marker\'s writer pid is gone' };
  }
  const read = readPart<AttentionRead>(
    part,
    (text) => readLaneAttentionJson(text, readAt),
    (detail) => ({ kind: 'absent', detail }),
  );
  /* THE LANE ECHO CHECK, the same refusal `readSubagentsIndex` makes per lane:
   * each marker names its own lane, and a body naming ANOTHER lane is a file
   * that cannot be trusted under this key. It becomes unreadable, never a
   * reading, so the seat it would have flashed stays dark instead of wearing a
   * stranger's question. */
  if (read.kind === 'read' && read.lane !== null && read.lane !== lane) {
    return { kind: 'unreadable', detail: `the marker under ${lane} names lane ${read.lane}` };
  }
  return read;
}

/**
 * Ask one watched host for every lane's waiting marker. NEVER THROWS, the rule
 * {@link fetchLaneIntel} states and for the same reason: a sweep on a store
 * cadence has nowhere to put a catch, and a rejected promise on a three second
 * clock is an unhandled rejection every three seconds.
 */
export async function fetchAttentionIndex(host: HostKey = ''): Promise<AttentionFeed> {
  const readAt = Date.now();
  if (!isTauri()) {
    return { kind: 'unavailable', detail: 'no estate link in the browser harness', readAt };
  }
  

  if (isPublicEdition()) {
    return askOnce(host, 'attentionFeed', async (): Promise<AttentionFeed> => {
      let answer: RawAttentionIndex;
      try {
        answer = await invoke<RawAttentionIndex>('attention_index', { host });
      } catch (err) {
        return { kind: 'unavailable', detail: err instanceof Error ? err.message : String(err), readAt };
      }
      return readAttentionIndex(answer, Date.now(), host);
    }, (feed) => feed.kind === 'absent' && feed.detail.includes('no lane-attention directory'),
    () => ({ kind: 'absent', detail: NOT_AVAILABLE, readAt: Date.now() }));
  }
  let raw: RawAttentionIndex;
  try {
    raw = await invoke<RawAttentionIndex>('attention_index', { host });
  } catch (err) {
    return {
      kind: 'unavailable',
      detail: err instanceof Error ? err.message : String(err),
      readAt,
    };
  }
  return readAttentionIndex(raw, Date.now(), host);
}

/* The work row carries only each kind's exact count. Names, purposes and pids
 * stay in the details card opened by that count. */

/** What one item is called inside its details card. */
export function itemLabel(item: LaneItem): string {
  return item.label ?? 'NO LABEL';
}



export function proofMark(proof: string | null): { word: string; text: string } | null {
  return workerProofMark(proof);
}

/** The sentence behind the marker, for the row's folded facts and tip. */
export function proofSentence(proof: string | null): string {
  return workerProofSentence(proof);
}



export const SUB_LABEL_WORDS = 5;



export function chipWords(label: string, max = SUB_LABEL_WORDS): string {
  const text = label.trim();
  if (text === '' || max <= 0) return label;
  /* Word ENDS, in the original string's own indices: the walk counts runs of
   * non-blanks and remembers where the `max`-th one stopped. Regex-free because
   * the answer has to be an index into this exact string. */
  let words = 0;
  let cut = -1;
  let inWord = false;
  for (let i = 0; i < text.length; i += 1) {
    const blank = /\s/u.test(text[i]);
    if (!blank && !inWord) {
      inWord = true;
      words += 1;
    } else if (blank && inWord) {
      inWord = false;
      if (words === max) { cut = i; break; }
    }
  }
  // Every word fitted, or the label ends inside the last one it is allowed.
  if (cut < 0) return label;
  return `${text.slice(0, cut)}…`;
}
