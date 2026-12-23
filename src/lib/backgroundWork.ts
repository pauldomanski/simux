


import type {
  BackgroundBlock, BgBarItem, BgBuild, BgDetailKey, BgGroup, BgInput, BgKind, BgLedger, BgMemory,
  BgModel,
  BgRemembered, BgRow, BgRuleContext, BgRules, BgRunRecord, BgSource, BgState, BgSubagentSource, BgVerdict,
  BgWaiting, BgWorkerLike, BgWorkerSource, BgWorkflow, BgWorkflowSource, BgWorkSource,
} from './backgroundTypes';
import {
  BG_DETAIL_KEY_RE, BG_ENDED_MAX, BG_FAILED_WORD, BG_FOOT, BG_HUB_KIND_KEY, BG_KINDS, BG_MONITORS_KEY,
  BG_STATE_ORDER, BG_WORKFLOWS_KEY, DONE_PILL_MS, DONE_SHEET_MS, STUCK_HOLD_MS, bgStuckWordOf,
} from './backgroundTypes';
import {
  BG_KIND_SENTENCES, backgroundVerdict, bgPanelWhy, bgSpanWords, ledgerRelic, plainPanelClause, rowModelOf,
  sourcePurpose, workflowTeam,
} from './backgroundStates';
import { hubPills, type HubBarFeed, type HubPillRead } from './hubPill';
import type { LaneJobsPillRead } from './laneJobsPill';
import { waitingOn } from './waitingOn';
import {
  isWorkflowDisplay, stripDeclaration, subagentLaneKey, WORK_JOIN_WINDOW_S, WORK_STRINGS, workRowTitles,
} from './subagentList';
import type { TaskRead } from './chrome';
import type { LaneItem, LaneSubagentGone, LaneSubagentItem, LaneWorkItem } from './laneIntel';

/** The rules the dock runs with. */
export const DEFAULT_BG_RULES: BgRules = {
  verdict: backgroundVerdict,
  relic: ledgerRelic,
  waiting: waitingOn,
};

/* ------------------------------------------------------------------------------------------------
 * WORDS
 * --------------------------------------------------------------------------------------------- */

/** Words for a piece of work whose records carry no name at all. A row's PURPOSE no longer reads
 *  these: when no source passes, the plain sentence rule's kind sentence stands in
 *  (lib/backgroundStates `BG_KIND_SENTENCES`). A workflow's NAME, which the detail lists under
 *  "Named", still falls back to `workflow`; the rest stay exported for callers that name a kind. */
export const BG_UNNAMED = {
  subagent: 'A sub-agent with no description on record',
  workflow: 'A workflow with no name on record',
  codex: 'A Codex round with no label on record',
  job: 'A job with no label on record',
} as const;

/** The why of a row that left every record while it was working or waiting (design 2.1): it
 *  becomes done at the first read that found it gone. */
export const BG_VANISHED_WHY = "It has left this lane's records, so it has ended.";

/** The why of a row whose rule threw. The row waits (no motion: only proven work pulses) and says
 *  so, rather than the throw taking the whole bar with it. */
export const BG_RULE_FAILED_WHY = 'Its state could not be read.';

/** The ledger's pending placeholder label for a workflow agent (measured on three dmux items,
 *  design 1.6). It folds into its run like any workflow agent. */
export const BG_WORKFLOW_PLACEHOLDER = 'workflow-subagent';

/** Does this text read as words rather than a code? Design 0.1 rule 2 names a code as one token or
 *  a few joined by dashes, underscores or dots with NO space, so anything with a space between two
 *  characters reads as words. This only PICKS among sources; it rewrites nothing. */
function readsAsWords(text: string): boolean {
  return /\S\s+\S/u.test(text);
}

/** Design 0.1 rule 1: the first candidate that reads as words, else the first that says anything
 *  (a code, handed on for `purposeSentence` to move off the pill face), else null. */
function bestWords(candidates: ReadonlyArray<string | null | undefined>): string | null {
  const said = candidates.map((c) => (c ?? '').trim()).filter((c) => c !== '');
  return said.find(readsAsWords) ?? said[0] ?? null;
}

/** A title or a label flattened for a join: lowercase, one space, a trailing ellipsis cut off. The
 *  same rule as lib/subagentList's private `joinStem`, so a join here and a join there agree. */
function joinStem(text: string | null | undefined): string {
  return (text ?? '').toLowerCase().replace(/(?:…|\.\.\.)\s*$/u, '').replace(/\s+/g, ' ').trim();
}

/** Do two stems name the same thing? lib/subagentList's private `stemsMeet`, unchanged: the
 *  shorter is the head of the longer, and under four characters is too little on either side. */
function stemsMeet(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

/* ------------------------------------------------------------------------------------------------
 * KEYS
 * --------------------------------------------------------------------------------------------- */

/** An id that may stand in a key as it is: it is safe inside `[data-bg-key="..."]`. */
const SAFE_ID = /^[A-Za-z0-9_.-]{1,64}$/;

/** FNV-1a, 32 bit, in base 36: a short digest so a long or unsafe name keys the same row every read. */
function digest(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** One id made safe for the DOM and stable across reads: a safe id as it is, anything else as a
 *  short slug and the digest of the whole. */
function keyId(text: string): string {
  if (SAFE_ID.test(text)) return text;
  const slug = text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+/u, '').slice(0, 24).replace(/-+$/u, '');
  return `${slug === '' ? 'x' : slug}-${digest(text)}`;
}

/** The row key, `<kind>:<id>` (the contract, BgRow.key). */
function rowKey(kind: BgKind, id: string): string {
  return `${kind}:${keyId(id)}`;
}

/** The detail key when the id fits the grammar Rust whitelists, else no detail read. */
function detailKey(kind: 'task' | 'agent' | 'run' | 'codex', id: string | number | null): BgDetailKey | null {
  if (id === null) return null;
  const key = `${kind}:${id}`;
  return BG_DETAIL_KEY_RE.test(key) ? key as BgDetailKey : null;
}

/** Two sources of one read may never share a key: a repeat takes `#2`, `#3` in source order. */
function uniqueKeys<T extends BgSource>(sources: T[]): T[] {
  const seen = new Map<string, number>();
  return sources.map((source) => {
    const n = (seen.get(source.key) ?? 0) + 1;
    seen.set(source.key, n);
    return n === 1 ? source : { ...source, key: `${source.key}#${n}` };
  });
}

/* ------------------------------------------------------------------------------------------------
 * STAMPS
 * --------------------------------------------------------------------------------------------- */

/** Wire and ledger stamps are epoch seconds; the model's are epoch ms (the contract's units). */
function ms(seconds: number | null | undefined): number | null {
  return seconds === null || seconds === undefined || !Number.isFinite(seconds) ? null : seconds * 1000;
}

/** The TUI's elapsed spelling (`17m 19s`, `2h 3m 4s`, `45s`, `1d 2h 3m`) in ms, or null. */
function elapsedMs(elapsed: string | null): number | null {
  if (elapsed === null) return null;
  const units: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 };
  const parts = elapsed.trim().split(/\s+/u);
  let total = 0;
  for (const part of parts) {
    const m = /^(\d+(?:\.\d)?)([dhms])$/u.exec(part);
    if (m === null) return null;
    total += Number(m[1]) * units[m[2]];
  }
  return parts.length > 0 ? total : null;
}

/* ------------------------------------------------------------------------------------------------
 * SOURCES (design 1.6)
 * --------------------------------------------------------------------------------------------- */

type LedgerItems = Extract<BgLedger, { kind: 'items' }>;

/** The ledger this read may take states and joins from: a live ledger that is neither dead nor a
 *  relic of an earlier session. Anything else gives work and sub-agent rows NOTHING (design 2.1). */
function trustedLedger(ledger: BgLedger, relic: string | null): LedgerItems | null {
  if (ledger.kind !== 'items' || ledger.dead !== null || relic !== null) return null;
  return ledger;
}

/** The pending placeholder, with no run id of its own. */
function isPlaceholder(item: LaneSubagentItem): boolean {
  return item.workflow === null && (item.label ?? '').trim() === BG_WORKFLOW_PLACEHOLDER;
}

/** Is this ledger item one of a workflow's agents? Design 1.6: harness `workflow`, a run id, or
 *  the pending placeholder label. */
function isWorkflowAgent(item: LaneSubagentItem): boolean {
  return item.harness === 'workflow' || item.workflow !== null
    || (item.label ?? '').trim() === BG_WORKFLOW_PLACEHOLDER;
}

/** The parsed block, or null for no block (an older far side) and a named absence alike. */
function blockOf(input: BgInput): BackgroundBlock | null {
  return input.background !== undefined && input.background.kind === 'block' ? input.background : null;
}

/** Every agent id a run's journal names, started or resulted. */
function runAgentIds(run: BgRunRecord): Set<string> {
  const ids = new Set<string>(run.resultIds);
  for (const line of run.startedLines) if (line.agentId !== null) ids.add(line.agentId);
  return ids;
}

/** Shells and monitors (design 1.6): the sidecar's rows joined to the trusted ledger's work rows
 *  by `workRowTitles` (its tie refused), then the ledger's ended work rows whose output carries a
 *  marker. A host with no sidecar lists none, and the foot says so. */
function workSources(
  input: BgInput, block: BackgroundBlock | null, ledger: LedgerItems | null,
): BgWorkSource[] {
  if (input.shells === null) return [];
  const items = input.shells.filter((item) => item.kind === 'shell' || item.kind === 'monitor');
  const work = ledger === null ? undefined : ledger.work;
  const titles = workRowTitles(items, work);
  const pid = (item: LaneItem) => (item.pid === null ? undefined : block?.pids.find((p) => p.pid === item.pid));
  /* The task id: the joined work row's, else the far side's fd 1 reading for this pid. A monitor's
   * stdout is a socket, so the `P` record answers none for it and only the ledger can. */
  const joinedTask = (item: LaneItem): string | null => titles.get(item)?.work?.task ?? pid(item)?.taskId ?? null;
  const carried = new Set(items.map(joinedTask).filter((t): t is string => t !== null));
  /* ENDED WORK KNOWN ONLY FROM THE LEDGER (design 1.6, Monitor): a shell or monitor whose output
   * ends in a marker and that no sidecar row carries. Only a marker admits one: a work row with no
   * marker and no sidecar row may be live work the join missed, and listing it would draw one piece
   * of work twice. `workRowTitles` joins live work rows only, so an ended row is offered here to the
   * one sidecar row that can be its own: one with no task id, whose pid the far side found DEAD in
   * this same read (the sidecar lagging its own process), of the same kind and started within the
   * join window with meeting words or commands. A live row is never offered one, which is what
   * keeps a re-armed monitor from wearing its predecessor's end. */
  const ended: LaneWorkItem[] = [];
  if (ledger !== null && work !== undefined && block !== null) {
    const outputs = new Map(block.outputs.map((o) => [o.taskId, o]));
    for (const record of work) {
      if (record.kind !== 'shell' && record.kind !== 'monitor') continue;
      if (record.task === null || carried.has(record.task)) continue;
      if (ended.some((e) => e.task === record.task)) continue;
      const output = outputs.get(record.task);
      if (output !== undefined && output.end.marker !== null) ended.push(record);
    }
  }
  const spent = new Set<LaneWorkItem>();
  const out: BgWorkSource[] = [];
  for (const item of items) {
    const kind = item.kind as 'shell' | 'monitor';
    const title = titles.get(item);
    let joined = title?.work ?? null;
    let taskId = joinedTask(item);
    if (taskId === null && joined === null && pid(item)?.alive === false) {
      const own = ended.find((record) => !spent.has(record) && endedMeets(item, record));
      if (own !== undefined) {
        spent.add(own);
        joined = own;
        taskId = own.task;
      }
    }
    /* Design 0.1 rule 1 for a shell or monitor: SHELL_PURPOSE (the sidecar's purpose), then the
     * call's own description (the work row's label), then the estate's short label; the defect
     * words only when nobody wrote any. */
    const words = bestWords([
      item.purpose, joined?.label, title?.source === 'estate' ? title.title : null,
    ]);
    const id = taskId ?? (item.pid !== null ? `pid-${item.pid}` : `at-${item.startedAt ?? ''}-${item.label ?? item.command ?? ''}`);
    out.push({
      kind, key: rowKey(kind, id), item, work: joined, taskId, title: words ?? title?.title ?? null,
    });
  }
  /* The rest stand alone. The key is the task id, the key their sidecar row carried, so a row
   * keeps its identity as it ends. */
  for (const record of ended) {
    if (spent.has(record) || record.task === null) continue;
    const kind = record.kind === 'monitor' ? 'monitor' : 'shell';
    out.push({
      kind,
      key: rowKey(kind, record.task),
      item: null,
      work: record,
      taskId: record.task,
      title: bestWords([record.label]) ?? defectTitle(record),
    });
  }
  return out;
}

/** Could this ended work row be this sidecar row's own? lib/subagentList's join (`workMeets`) with
 *  its live-only test left out: same kind, starts within WORK_JOIN_WINDOW_S, and meeting words or
 *  commands. The caller offers it only to a dead, unjoined row. */
function endedMeets(item: LaneItem, record: LaneWorkItem): boolean {
  if (item.kind !== record.kind || item.startedAt === null || record.startedAt === null) return false;
  if (Math.abs(item.startedAt - record.startedAt) > WORK_JOIN_WINDOW_S) return false;
  const commands = item.command !== null && record.command !== null
    && stemsMeet(joinStem(stripDeclaration(item.command)), joinStem(stripDeclaration(record.command)));
  return commands || stemsMeet(joinStem(item.label), joinStem(record.label))
    || stemsMeet(joinStem(item.purpose), joinStem(record.label));
}

/** The canon's defect words for a ledger work row nobody described, with its command's first word
 *  so it stays identifiable (the rule `workRowTitles` applies to a sidecar row). */
function defectTitle(record: LaneWorkItem): string {
  const lead = record.kind === 'monitor' ? WORK_STRINGS.unlabelled.monitor : WORK_STRINGS.unlabelled.shell;
  const head = stripDeclaration(record.command ?? '').trim().split(/\s+/u)[0] ?? '';
  const word = head.split('/').filter((part) => part !== '').pop() ?? '';
  return word === '' ? lead : `${lead}: ${word.slice(0, 32)}`;
}

/** Sub-agents (design 1.6): the trusted ledger's own items, each joined to its TUI row by title
 *  where that is provable; the TUI rows no item claimed; and the items the ledger has ended. With a
 *  relic, dead or absent ledger, the TUI rows alone, exactly as the dock falls back today. */
function subagentSources(
  input: BgInput, block: BackgroundBlock | null, ledger: LedgerItems | null,
): BgSubagentSource[] {
  const screen = input.agentReads.filter((task) => !isWorkflowDisplay(task));
  const own = ledger === null ? [] : ledger.items.filter((item) => !isWorkflowAgent(item));
  const spent = new Set<LaneSubagentItem>();
  const tasks = new Map<LaneSubagentItem, TaskRead>();
  const screenOnly: TaskRead[] = [];
  for (const task of screen) {
    const stem = joinStem(task.title);
    const matches = own.filter((item) => !spent.has(item) && stemsMeet(joinStem(item.label), stem));
    if (matches.length === 0) {
      screenOnly.push(task);
      continue;
    }
    /* AMBIGUITY JOINS ONLY WHAT IT CAN PROVE (lib/subagentList's own rule): the row is one of its
     * candidates, so the first is claimed and the row is never listed twice, but two candidates
     * cannot be told apart by title, so the screen's figures ride only a unique match. */
    spent.add(matches[0]);
    if (matches.length === 1) tasks.set(matches[0], task);
  }
  const out: BgSubagentSource[] = own.map((item) => ({
    kind: 'subagent',
    key: rowKey('subagent', item.id ?? `at-${item.startedAt ?? ''}-${item.label ?? ''}`),
    item,
    task: tasks.get(item) ?? null,
    gone: null,
  }));
  /* A screen row's identity is its type and its place among rows of that type, never its title,
   * which the TUI ticks while the round runs (lib/subagentList `subagentRowKey`). */
  const nth = new Map<string, number>();
  for (const task of screenOnly) {
    const n = (nth.get(task.name) ?? 0) + 1;
    nth.set(task.name, n);
    out.push({
      kind: 'subagent',
      key: rowKey('subagent', `screen-${task.name}${n === 1 ? '' : `-${n}`}`),
      item: null,
      task,
      gone: null,
    });
  }
  /* A SUB-AGENT THE LANE ONLY DECLARED is listed where the ledger and the screen both answered
   * nothing, which is the one place the sub-agents count reads it too (ComposerDock
   * `subFromDeclared`): a declaration is a claim, so it never mixes with a reading. */
  /* THE KEY IS WHAT A RE-READ CANNOT CHANGE (ship L, ruling P2): the declaring process and the
   * label, with a count for a repeat, never the start time, which a sidecar may write again on
   * every read. A key that moved on a re-read drew one running round twice, once live and once
   * as done. */
  const declaredNth = new Map<string, number>();
  for (const item of declaredListed(input, ledger)) {
    const stem = `declared-${item.pid ?? ''}-${item.label ?? ''}`;
    const nth = (declaredNth.get(stem) ?? 0) + 1;
    declaredNth.set(stem, nth);
    out.push({
      kind: 'subagent',
      key: rowKey('subagent', nth === 1 ? stem : `${stem}-${nth}`),
      item: null,
      task: null,
      gone: null,
      declared: item,
    });
  }
  /* THE ITEMS THE LEDGER ENDED keep their key (the agent id), so a finished round ends where it
   * stood. A workflow agent's ending belongs to its run, never to a sub-agent row. */
  if (ledger !== null) {
    const present = new Set(own.map((item) => item.id).filter((id): id is string => id !== null));
    const runIds = new Set((block?.runs ?? []).flatMap((run) => [...runAgentIds(run)]));
    const runNames = (block?.runs ?? []).map((run) => joinStem(run.name)).filter((n) => n.length >= 4);
    const allWorkflowIds = new Set(ledger.items.filter(isWorkflowAgent).map((item) => item.id));
    for (const gone of ledger.dropped) {
      if (gone.id === null && (gone.label ?? '').trim() === '') continue;
      if (gone.id !== null && (present.has(gone.id) || runIds.has(gone.id) || allWorkflowIds.has(gone.id))) continue;
      if (goneIsWorkflowAgent(gone, runNames)) continue;
      out.push({
        kind: 'subagent',
        key: rowKey('subagent', gone.id ?? `at-${gone.at ?? ''}-${gone.label ?? ''}`),
        item: null,
        task: null,
        gone,
      });
    }
  }
  return out;
}

/** The sidecar's declared sub-agents the model lists: every one, where neither the trusted
 *  ledger nor the screen names a sub-agent; none otherwise, and then the foot says they are not
 *  listed. */
function declaredListed(input: BgInput, ledger: LedgerItems | null): LaneItem[] {
  const declared = (input.shells ?? []).filter(isDeclaredSubagent);
  if (declared.length === 0) return [];
  const screen = input.agentReads.filter((task) => !isWorkflowDisplay(task));
  const own = ledger === null ? [] : ledger.items.filter((item) => !isWorkflowAgent(item));
  return screen.length === 0 && own.length === 0 ? declared : [];
}

/** An ended item that was a workflow agent: the placeholder label, or a label the hook wrote as
 *  its run's name, a colon, then the head of its prompt (lib/subagentList `workflowChildren`). */
function goneIsWorkflowAgent(gone: LaneSubagentGone, runNames: readonly string[]): boolean {
  const label = (gone.label ?? '').trim();
  if (label === BG_WORKFLOW_PLACEHOLDER) return true;
  const stem = joinStem(label);
  return runNames.some((name) => stem.startsWith(`${name}:`));
}

interface WorkflowDraft {
  key: string;
  runId: string | null;
  run: BgRunRecord | null;
  task: TaskRead | null;
  items: LaneSubagentItem[];
}

/** Workflows (design 1.6 and 2.5): one per run of the live session on the block, the TUI's
 *  workflow row joined by name, and every trusted ledger workflow agent folded into its run. */
function workflowSources(
  input: BgInput, block: BackgroundBlock | null, ledger: LedgerItems | null,
): BgWorkflowSource[] {
  const drafts: WorkflowDraft[] = (block?.runs ?? []).map((run) => ({
    key: rowKey('workflow', run.runId), runId: run.runId, run, task: null, items: [],
  }));
  const byRun = (runId: string): WorkflowDraft | undefined => drafts.find((d) => d.runId === runId);
  const addRun = (runId: string): WorkflowDraft => {
    const draft: WorkflowDraft = { key: rowKey('workflow', runId), runId, run: null, task: null, items: [] };
    drafts.push(draft);
    return draft;
  };
  /* The placeholder names no run, so it is folded last, once every run the others name exists. */
  const agents = ledger === null ? [] : [
    ...ledger.items.filter((item) => isWorkflowAgent(item) && !isPlaceholder(item)),
    ...ledger.items.filter((item) => isWorkflowAgent(item) && isPlaceholder(item)),
  ];
  /* THE TUI'S WORKFLOW ROW joins the run whose name it carries, else the run its ledger agents
   * name, else stands as a run of its own that the records have not named yet. */
  for (const task of input.agentReads.filter(isWorkflowDisplay)) {
    const name = joinStem(task.name);
    let draft = drafts.find((d) => d.task === null && d.run !== null && stemsMeet(joinStem(d.run.name), name));
    if (draft === undefined) {
      const child = agents.find((item) => item.workflow !== null && stemsMeet(joinStem(item.label), name));
      if (child !== undefined && child.workflow !== null) {
        const found = byRun(child.workflow);
        draft = found !== undefined && found.task === null ? found : found === undefined ? addRun(child.workflow) : undefined;
      }
    }
    /* A run the far side could not name (no terminal record, no script copy, no launch result in
     * the transcript) cannot meet a row by name. When it is the ONE open run nothing has claimed,
     * it is this row's run, and pairing them is what keeps one run from drawing twice. Two or
     * more cannot be told apart, and each then stands as it is. */
    if (draft === undefined) {
      const unnamed = drafts.filter((d) => d.task === null && d.run !== null && d.run.name === null && d.run.status === null);
      if (unnamed.length === 1) draft = unnamed[0];
    }
    if (draft === undefined) {
      draft = { key: rowKey('workflow', `screen-${task.name}`), runId: null, run: null, task: null, items: [] };
      drafts.push(draft);
    }
    draft.task = task;
  }
  /* THE FOLD (design 1.6): by the run id the item carries, else by the journal naming its agent
   * id, else a run of its own for that id, else (the placeholder, which names no run) the newest
   * run still open. */
  for (const item of agents) {
    let draft = item.workflow !== null ? byRun(item.workflow) : undefined;
    if (draft === undefined && item.id !== null) {
      draft = drafts.find((d) => d.run !== null && runAgentIds(d.run).has(item.id as string));
    }
    if (draft === undefined && item.workflow !== null) draft = addRun(item.workflow);
    if (draft === undefined) draft = newestOpen(drafts);
    if (draft === undefined) {
      draft = { key: rowKey('workflow', 'pending'), runId: null, run: null, task: null, items: [] };
      drafts.push(draft);
    }
    draft.items.push(item);
  }
  return drafts.map((d) => ({ kind: 'workflow', key: d.key, runId: d.runId, task: d.task, items: d.items }));
}

/** The newest run with no terminal record, by journal time; a run the records have not named yet
 *  (a TUI row or a ledger run id alone) is open by definition and counts as newest. */
function newestOpen(drafts: readonly WorkflowDraft[]): WorkflowDraft | undefined {
  const open = drafts.filter((d) => d.run === null || d.run.status === null);
  const unnamed = open.find((d) => d.run === null);
  if (unnamed !== undefined) return unnamed;
  return open.reduce<WorkflowDraft | undefined>(
    (best, d) => (best === undefined || (d.run?.journalMtime ?? 0) > (best.run?.journalMtime ?? 0) ? d : best),
    undefined,
  ) ?? drafts[drafts.length - 1];
}

/** Codex rounds and jobs (design 1.6): the dock's own entries, unchanged, each numbered by the
 *  far side's `L` record for its log so its detail can ask `codex:<n>`. */
function workerSources(
  entries: readonly BgWorkerLike[], kind: 'codex' | 'job', block: BackgroundBlock | null,
): BgWorkerSource[] {
  return entries.map((entry) => {
    const log = entry.item?.log ?? null;
    const n = log === null ? null : block?.logs.find((l) => l.path === log)?.n ?? null;
    const id = entry.item?.label ?? entry.row?.label ?? entry.read?.worker ?? entry.read?.name ?? log ?? 'unnamed';
    return { kind, key: rowKey(kind, id), entry, n };
  });
}

/** Every source of one read, in the sheet's kind order, keys unique. */
function collectSources(input: BgInput, block: BackgroundBlock | null, relic: string | null): BgSource[] {
  const ledger = trustedLedger(input.ledger, relic);
  const sources: BgSource[] = [
    ...workflowSources(input, block, ledger),
    ...subagentSources(input, block, ledger),
    ...workSources(input, block, ledger),
    ...workerSources(input.codexEntries, 'codex', block),
    ...workerSources(input.jobEntries, 'job', block),
  ];
  return uniqueKeys(sources);
}

/** The relic verdict, from the rules, never throwing. A dead ledger is a relic even when a rule
 *  set forgets it, because a dead ledger must never draw as an empty list (design 5, item 5). */
function relicOf(input: BgInput, block: BackgroundBlock | null, rules: BgRules): string | null {
  let said: string | null = null;
  try {
    said = rules.relic(input.ledger, block);
  } catch {
    said = null;
  }
  if (said !== null) return said;
  return input.ledger.kind === 'items' && input.ledger.dead !== null ? BG_FOOT.relic : null;
}

/** One source per piece of the lane's background work (design 1.6). The relic verdict is the
 *  dock's own rule's (DEFAULT_BG_RULES); `backgroundModel` passes its injected one. */
export function backgroundSources(input: BgInput): BgSource[] {
  const block = blockOf(input);
  return collectSources(input, block, relicOf(input, block, DEFAULT_BG_RULES));
}

/* ------------------------------------------------------------------------------------------------
 * ROWS: a verdict and the words, stamps and keys this model owns
 * --------------------------------------------------------------------------------------------- */

function failedVerdict(): BgVerdict {
  return {
    state: 'waiting', why: BG_RULE_FAILED_WHY, lastEvent: null, lastAt: null, endedAt: null,
    link: { kind: 'gone', reason: BG_RULE_FAILED_WHY },
  };
}

function runOf(source: BgWorkflowSource, block: BackgroundBlock | null): BgRunRecord | null {
  if (source.runId === null || block === null) return null;
  return block.runs.find((run) => run.runId === source.runId) ?? null;
}

/** The name a ledger agent's label implies: the head before `<name>: ` when the hook wrote it so. */
function nameFromItems(items: readonly LaneSubagentItem[]): string | null {
  for (const item of items) {
    const m = /^([^:\s][^:]{2,80}):\s/u.exec(item.label ?? '');
    if (m !== null) return m[1].trim();
  }
  return null;
}

function workflowOf(
  source: BgWorkflowSource, run: BgRunRecord | null, block: BackgroundBlock | null, now: number,
): BgWorkflow {
  /* Phase (design 2.5): the phases of the OPEN agents, started with no result, in journal order. */
  const results = new Set(run?.resultIds ?? []);
  const phases: string[] = [];
  for (const line of run?.startedLines ?? []) {
    if (line.agentId !== null && results.has(line.agentId)) continue;
    const phase = (line.phase ?? '').trim();
    if (phase !== '' && !phases.includes(phase)) phases.push(phase);
  }
  const task = source.task;
  return {
    runId: source.runId,
    name: bestWords([run?.name, task?.name, nameFromItems(source.items)])
      ?? source.runId ?? BG_UNNAMED.workflow,
    phases,
    /* N of M: the TUI's own `n/m agents done` wins when on screen (the harness's own count), else
     * result lines over started lines, else what the ledger holds open. */
    done: task?.agents?.done ?? run?.results ?? 0,
    started: task?.agents?.total ?? run?.started ?? source.items.length,
    failed: task?.failed ?? null,
    elapsed: task?.elapsed ?? null,
    tokens: task?.tokens ?? null,
    taskId: run?.taskId ?? null,
    queued: task?.queued ?? null,
    /* THE WHOLE TEAM (TRANSPARENCY.md section 3): every agent the journal started, its state and
     * the model its own transcript names. A run the records have not named yet has none. */
    agents: run === null ? [] : workflowTeam(run, block, now),
  };
}

/** THE ROW'S PURPOSE (design 0.1): S3's one rule over S3's candidate order, so a bare code never
 *  reaches a row when a plain source sits behind it, and the kind sentence stands in when none does
 *  (a Codex round's own `purpose` is a candidate too; a command there is refused as a command). */
function purposeOf(source: BgSource, block: BackgroundBlock | null): string {
  return sourcePurpose(source, block).sentence;
}

function commandOf(source: BgSource): string | null {
  if (source.kind !== 'shell' && source.kind !== 'monitor') return null;
  /* The lane hook's whole command first, else the estate's past its declaration; never a reader's
   * own declaration back (lib/subagentList `workRowTitles`, the same order). */
  const lane = stripDeclaration(source.work?.command ?? '').trim();
  if (lane !== '') return lane;
  const bare = stripDeclaration(source.item?.command ?? '').trim();
  return bare === '' ? null : bare;
}

function startedAtOf(source: BgSource, now: number): number | null {
  switch (source.kind) {
    case 'shell':
    case 'monitor':
      return ms(source.item?.startedAt ?? source.work?.startedAt ?? null);
    case 'subagent': {
      const own = ms(source.item?.startedAt ?? source.declared?.startedAt ?? null);
      if (own !== null) return own;
      const elapsed = elapsedMs(source.task?.elapsed ?? null);
      return elapsed === null ? null : now - elapsed;
    }
    case 'workflow': {
      const stamps = source.items.map((item) => item.startedAt).filter((s): s is number => s !== null && Number.isFinite(s));
      if (stamps.length > 0) return Math.min(...stamps) * 1000;
      const elapsed = elapsedMs(source.task?.elapsed ?? null);
      return elapsed === null ? null : now - elapsed;
    }
    case 'codex':
    case 'job': {
      const { item, row } = source.entry;
      /* The desk's take stamp first: its `started_at` is refreshed every beat (laneIntel
       * `runSince`), so it is not the run's age. */
      return ms(item?.runSince ?? item?.startedAt ?? row?.startedAt ?? null);
    }
  }
}

function detailOf(source: BgSource): BgDetailKey | null {
  switch (source.kind) {
    case 'shell':
    case 'monitor': return detailKey('task', source.taskId);
    case 'subagent': return detailKey('agent', source.item?.id ?? source.gone?.id ?? null);
    case 'workflow': return detailKey('run', source.runId);
    case 'codex':
    case 'job': return detailKey('codex', source.n);
  }
}

/** One source decided: the rule's verdict plus the words, stamps and keys the model owns. */
function rowOf(source: BgSource, ctx: BgRuleContext, rules: BgRules): BgRow {
  let verdict: BgVerdict;
  try {
    verdict = rules.verdict(source, ctx);
  } catch {
    verdict = failedVerdict();
  }
  const run = source.kind === 'workflow' ? runOf(source, ctx.block) : null;
  const workflow = source.kind === 'workflow' ? workflowOf(source, run, ctx.block, ctx.now) : null;
  return {
    state: verdict.state,
    why: verdict.why,
    lastEvent: verdict.lastEvent,
    lastAt: verdict.lastAt,
    endedAt: verdict.endedAt,
    link: verdict.link,
    key: source.key,
    kind: source.kind,
    purpose: purposeOf(source, ctx.block),
    command: commandOf(source),
    startedAt: startedAtOf(source, ctx.now),
    detail: detailOf(source),
    workflow,
    source,
    /* THE MODEL, AS ITS OWN RECORD PROVES IT (TRANSPARENCY.md section 2): never the name asked for,
     * and "Model not reported" rather than a guess. */
    model: rowModelOf(source, ctx.block, workflow?.agents ?? []),
  };
}

/* ------------------------------------------------------------------------------------------------
 * MEMORY (design 2.1)
 * --------------------------------------------------------------------------------------------- */

/** A memory that holds nothing, for a lane read for the first time. */
export function emptyBackgroundMemory(): BgMemory {
  return { rows: new Map(), at: null };
}

/** Identity tokens a row keeps if its key moves (a monitor keyed by pid until its task id lands,
 *  a TUI workflow row keyed by name until its journal is on the block): a vanished key whose token
 *  a live row now carries is that row, not an ending. `strong` leaves out the one weak token, a
 *  workflow's name, which may only rescue a row the records never gave a run id. */
function aliases(row: BgRow, strong: boolean): string[] {
  const source = row.source;
  const out: string[] = [];
  const add = (token: string | number | null | undefined): void => {
    if (token !== null && token !== undefined && `${token}` !== '') out.push(`${row.kind}|${token}`);
  };
  switch (source.kind) {
    case 'shell':
    case 'monitor':
      add(source.taskId === null ? null : `task:${source.taskId}`);
      add(source.item?.pid === null || source.item?.pid === undefined ? null : `pid:${source.item.pid}`);
      add(source.work?.id === null || source.work?.id === undefined ? null : `tool:${source.work.id}`);
      break;
    case 'subagent':
      add(source.item?.id ?? source.gone?.id ?? null);
      break;
    case 'workflow': {
      if (source.runId !== null) add(`run:${source.runId}`);
      const name = joinStem(row.workflow?.name ?? source.task?.name ?? '');
      if (name !== '' && (!strong || source.runId === null)) add(`name:${name}`);
      break;
    }
    case 'codex':
    case 'job':
      add(source.entry.item?.log ? `log:${source.entry.item.log}` : null);
      break;
  }
  return out;
}

/** A done row's end stamp only ever moves EARLIER: the rule's own, the one remembered, and never
 *  later than the read that first saw it done (which also absorbs a far side clock ahead of ours). */
function settle(row: BgRow, was: BgRemembered | undefined, now: number): BgRow {
  if (row.state !== 'done') return row;
  const stamps = [row.endedAt, was !== undefined && was.row.state === 'done' ? was.row.endedAt : null, now]
    .filter((s): s is number => s !== null && Number.isFinite(s));
  const endedAt = Math.min(...stamps);
  return endedAt === row.endedAt ? row : { ...row, endedAt };
}

/** A row that left every record: done at the first read that found it gone when it was live; a
 *  done, stuck or paused row keeps its own verdict and stamp. */
function vanished(row: BgRow, now: number): BgRow {
  if (row.state === 'done' || row.state === 'stuck' || row.state === 'paused') return row;
  return { ...row, state: 'done', why: BG_VANISHED_WHY, endedAt: now };
}

/** When a stuck row's hold began: its own end stamp, else the last read that saw it live. */
function holdStart(entry: BgRemembered, now: number): number {
  return Math.min(entry.row.endedAt ?? entry.lastSeenAt, now);
}

/** A workflow that failed: stuck, with a why that says a part failed or the run ended without finishing. */
function failedWorkflow(row: BgRow): boolean {
  return row.kind === 'workflow' && row.state === 'stuck' && bgStuckWordOf(row.kind, row.why) === BG_FAILED_WORD;
}



function stuckHoldEnd(
  entry: BgRemembered, now: number, opened: ReadonlyMap<string, number>, superseded: ReadonlyMap<string, number>,
): number {
  const base = holdStart(entry, now) + STUCK_HOLD_MS;
  if (!failedWorkflow(entry.row)) return base;
  return opened.get(entry.row.key) ?? superseded.get(entry.row.key) ?? Infinity;
}

/** A SAME WORDS SUCCESSOR ENDS A FAILED WORKFLOW'S HOLD FOR GOOD (check Y3, 6 Oct 2026: the failure
 *  came back on the bar once its successor's done row was forgotten, 30 minutes after it ended). The
 *  end it writes into the memory: the read that first saw the successor, or the hour any stuck row is
 *  held, whichever is sooner. */
function supersededAt(entry: BgRemembered, now: number): number {
  return Math.min(now, holdStart(entry, now) + STUCK_HOLD_MS);
}

/** Is a gone row past every window it could still be drawn in? A stuck row is not until
 *  DONE_SHEET_MS after its hold ends ({@link stuckHoldEnd}), which an unopened failed workflow's
 *  never does while no successor has been read. */
function expired(
  entry: BgRemembered, now: number, opened: ReadonlyMap<string, number>, superseded: ReadonlyMap<string, number>,
): boolean {
  if (entry.row.state === 'done') return now - (entry.row.endedAt ?? entry.goneAt ?? now) >= DONE_SHEET_MS;
  if (entry.row.state === 'stuck') return now >= stuckHoldEnd(entry, now, opened, superseded) + DONE_SHEET_MS;
  if (entry.row.state === 'paused') return now - pausedEnd(entry) >= DONE_SHEET_MS;
  return false;
}

/** When a paused row's half hour in the Ended group began: its own stop stamp, else the read that
 *  found it gone, else the first read that saw it paused. */
function pausedEnd(entry: BgRemembered): number {
  return entry.row.endedAt ?? entry.goneAt ?? entry.lastSeenAt;
}



export function rememberBackground(prev: BgMemory, rows: readonly BgRow[], now: number): BgMemory {
  const next = new Map<string, BgRemembered>();
  const wasOpened: ReadonlyMap<string, number> = prev.opened ?? new Map<string, number>();
  const marked = new Map<string, number>(prev.superseded ?? []);
  const current = new Set(rows.map((row) => row.key));
  const heirs = new Map<string, string>();
  for (const row of rows) {
    /* AN HEIR IS A KEY THAT IS NEW THIS READ. A row that was already live beside the vanished one
     * is its own piece of work, never the vanished row renamed: two Codex rounds writing one log
     * share the `log:` token, and when one ended it used to read as the other's rename, with no
     * done pill and no exit (bottom bar Wave 2, test hand T1). */
    const before = prev.rows.get(row.key);
    if (before !== undefined && before.goneAt === null) continue;
    for (const token of aliases(row, false)) if (!heirs.has(token)) heirs.set(token, row.key);
  }
  /* What a renamed row hands its heir: when it was first seen. */
  const inherited = new Map<string, number>();
  for (const [key, was] of prev.rows) {
    if (current.has(key)) continue;
    const heir = was.goneAt === null
      ? aliases(was.row, true).map((token) => heirs.get(token)).find((k) => k !== undefined)
      : undefined;
    if (heir !== undefined) {
      inherited.set(heir, Math.min(inherited.get(heir) ?? was.firstSeenAt, was.firstSeenAt));
      continue;
    }
    

    const entry: BgRemembered = was.goneAt !== null
      ? was
      : { row: vanished(was.row, now), firstSeenAt: was.firstSeenAt, lastSeenAt: was.lastSeenAt, goneAt: now };
    next.set(key, entry);
  }
  for (const row of rows) {
    const was = prev.rows.get(row.key);
    const live = row.state === 'working' || row.state === 'waiting';
    next.set(row.key, {
      row: settle(row, was, now),
      firstSeenAt: Math.min(was?.firstSeenAt ?? now, inherited.get(row.key) ?? now),
      /* The last read that saw it working or waiting; a row first seen ended is stamped with the
       * read that first saw it, which is also where its stuck hold starts. */
      lastSeenAt: live ? now : (was !== undefined && was.goneAt === null ? was.lastSeenAt : now),
      goneAt: null,
    });
  }
  /* A failed workflow whose same words successor is read now has its hold ended, and the end is
   * written into the memory, so it stands after the successor is forgotten ({@link supersededAt}).
   * A rerun first read in the same read as the failure counts too ({@link rerunAtFirstRead}).
   * Then a gone row past its windows is forgotten once every row of this read is known, so a
   * successor that started this very read, or a done one about to be forgotten, still counts. */
  const all = [...next.values()];
  for (const entry of all) {
    if (failedWorkflow(entry.row) && !marked.has(entry.row.key)
      && (succeeded(entry, all) || rerunAtFirstRead(entry, all))) {
      marked.set(entry.row.key, supersededAt(entry, now));
    }
  }
  for (const [key, entry] of [...next]) {
    if (entry.goneAt !== null && expired(entry, now, wasOpened, marked)) next.delete(key);
  }
  /* A mark stands only on a failed workflow still remembered: a line opened while its work still ran
   * does not count as opening a failure that comes later, nor does a successor of an earlier run. */
  const kept = (marks: ReadonlyMap<string, number>): Map<string, number> => new Map([...marks].filter(([key]) => {
    const entry = next.get(key);
    return entry !== undefined && failedWorkflow(entry.row);
  }));
  const opened = kept(wasOpened);
  const superseded = kept(marked);
  return {
    rows: next,
    at: now,
    ...(opened.size > 0 ? { opened } : {}),
    ...(superseded.size > 0 ? { superseded } : {}),
  };
}



export function openedBackground(memory: BgMemory, key: string, at: number): BgMemory {
  if (memory.opened?.has(key) === true) return memory;
  return { ...memory, opened: new Map([...(memory.opened ?? []), [key, at]]) };
}

/* ------------------------------------------------------------------------------------------------
 * THE MODEL
 * --------------------------------------------------------------------------------------------- */

/** A model that draws nothing. */
export function emptyBackgroundModel(): BgModel {
  return {
    pills: [],
    groups: [],
    ended: [],
    waiting: null,
    foot: [],
    total: 0,
    relic: null,
    nextExpiry: null,
    readAt: null,
    codexSetting: null,
  };
}

const STATE_RANK: Readonly<Record<string, number>> = Object.fromEntries(
  BG_STATE_ORDER.map((state, i) => [state, i]),
);

/** Rows in the bar's and the sheet's order: stuck, working, waiting, done, then newest start
 *  first. Stable, and a row with no start stamp sorts after those with one. */
export function sortBackground(rows: readonly BgRow[]): BgRow[] {
  return rows
    .map((row, born) => ({ row, born }))
    .sort((a, b) => (
      (STATE_RANK[a.row.state] ?? BG_STATE_ORDER.length) - (STATE_RANK[b.row.state] ?? BG_STATE_ORDER.length)
      || (b.row.startedAt ?? -Infinity) - (a.row.startedAt ?? -Infinity)
      || a.born - b.born
    ))
    .map(({ row }) => row);
}

/** THE WORDS A SUCCESSOR MUST SHARE: the row's purpose when a source passed the plain sentence rule;
 *  when the kind sentence stands in, the first code the rule refused (or a workflow's name), so two
 *  unnamed pieces of work of one kind never read as one re-run; with no code at all, the row's key,
 *  which no other row shares. */
function successorWords(row: BgRow): string {
  /* A trailing full stop is not a word: the sidecar's purpose ends in one and the ledger's label of
   * the same call does not, so a re-armed watcher must not read as new work over one dot. */
  if (row.purpose !== BG_KIND_SENTENCES[row.kind]) return `words:${joinStem(row.purpose).replace(/\.+$/u, '')}`;
  const code = sourcePurpose(row.source, null).refused[0]
    ?? (row.kind === 'workflow' ? row.workflow?.name : null) ?? null;
  return code === null ? `key:${row.key}` : `code:${joinStem(code)}`;
}

/** A stuck row's hold ends early when a successor with the same words starts after it (design
 *  2.1, STUCK_HOLD_MS): the lane re-armed or re-ran it, so the new one carries the bar. */
function succeeded(entry: BgRemembered, all: readonly BgRemembered[]): boolean {
  const words = successorWords(entry.row);
  const start = entry.row.startedAt ?? entry.firstSeenAt;
  return all.some((other) => (
    other.row.key !== entry.row.key
    && other.row.kind === entry.row.kind
    && successorWords(other.row) === words
    && (other.row.startedAt ?? other.firstSeenAt) > start
  ));
}



function rerunAtFirstRead(entry: BgRemembered, all: readonly BgRemembered[]): boolean {
  const end = entry.row.endedAt;
  if (entry.row.kind !== 'workflow' || end === null) return false;
  const start = entry.row.startedAt ?? entry.firstSeenAt;
  if (end > start) return false;
  const words = successorWords(entry.row);
  return all.some((other) => {
    if (other.row.key === entry.row.key || other.row.kind !== 'workflow') return false;
    if ((other.row.startedAt ?? other.firstSeenAt) !== start || successorWords(other.row) !== words) return false;
    const live = other.row.state === 'working' || other.row.state === 'waiting';
    const otherEnd = live ? other.lastSeenAt : other.row.endedAt;
    return otherEnd !== null && otherEnd > end;
  });
}

/** A plain noun for each record tag, so a named absence reads as a sentence on the foot. The
 *  model tags have none: the foot never says them ({@link FOOT_UNSAID_TAGS}). */
const ABSENCE_NOUNS: Readonly<Record<string, string>> = {
  S: 'The live session',
  'S-': 'The live session',
  P: 'The list of running shells',
  K: 'The checklist',
  KC: 'The checklist',
  O: 'A shell or monitor output',
  'O-': 'A shell or monitor output',
  W: 'A workflow journal',
  WS: 'A workflow journal',
  WR: 'A workflow journal',
  A: 'A sub-agent record',
  L: 'A Codex log',
  D: 'The computer use receipts',
};



const FOOT_UNSAID_TAGS: ReadonlySet<string> = new Set(['V', 'AM', 'LM', 'CM', 'MF', 'ML', 'MS']);

/** One absence as a foot sentence: its noun, then its reason only when a helper panel may say it
 *  ({@link plainPanelClause}), else the noun alone, so the absence is still said and no id, path,
 *  pid or engineer's word reaches the foot (the sign off check of round 3 measured "agent
 *  a11bea8853cafa61d has no record file yet" and a Codex log's path drawn there raw). */
function absenceSentence(noun: string, reason: string): string {
  const said = plainPanelClause(reason);
  return said === null ? `${noun} could not be read` : `${noun} could not be read: ${said}`;
}

function sentence(text: string): string {
  const t = text.trim();
  return /[.!?]$/u.test(t) ? t : `${t}.`;
}

/** The foot (design 5, item 5): every named absence, one sentence each, never twice. */
function footOf(input: BgInput, block: BackgroundBlock | null, relic: string | null): string[] {
  const out: string[] = [];
  const say = (text: string): void => {
    const s = sentence(text);
    if (!out.includes(s)) out.push(s);
  };
  if (relic !== null) say(relic);
  if (input.shells === null) say(BG_FOOT.noShells);
  if (input.background !== undefined && input.background.kind === 'absent') {
    say(absenceSentence('The background record', input.background.detail));
  }
  if (block !== null && block.truncated) say('The background record was too long, so its last entry was left out.');
  /* WORK THE SIDECAR NAMES AND NO ROW HERE CAN CARRY, said rather than dropped (the dock's own
   * rule for its unplaced items): a kind word this build does not know, and a sub-agent the lane
   * declared, which the model's sub-agent rows (ledger and screen) cannot hold. */
  const shells = input.shells ?? [];
  const unplaced = shells.filter((item) => item.kind === null);
  if (unplaced.length > 0) {
    /* Each kind word only when a helper panel may say it (human words, fix round 5, 5 Oct 2026): the
     * sidecar writes the estate's own word ("round", "desk"), and the foot then says the work alone. */
    const words = Array.from(new Set(unplaced.map((i) => i.kindWord)
      .filter((w): w is string => !!w && bgPanelWhy(w) !== '')));
    const called = words.length > 0 ? `, called ${words.join(' and ')}` : '';
    say(unplaced.length === 1
      ? `One more piece of work is running here${called}, and it is not listed`
      : `${unplaced.length} more pieces of work are running here${called}, and they are not listed`);
  }
  const listed = declaredListed(input, trustedLedger(input.ledger, relic));
  const declared = shells.filter((item) => isDeclaredSubagent(item) && !listed.includes(item));
  if (declared.length > 0) {
    say(declared.length === 1
      ? 'One more sub-agent is declared by this lane and is not listed'
      : `${declared.length} more sub-agents are declared by this lane and are not listed`);
  }
  for (const absence of block?.absences ?? []) {
    if (FOOT_UNSAID_TAGS.has(absence.tag)) continue;
    say(absenceSentence(ABSENCE_NOUNS[absence.tag] ?? 'Part of the background record', absence.reason));
  }
  return out;
}

function isDeclaredSubagent(item: LaneItem): boolean {
  return item.kind === 'subagent' || item.kind === 'worker' || item.kind === 'dispatcher';
}

/** The model to draw and the memory to keep. */
export function backgroundModel(input: BgInput, rules: BgRules = DEFAULT_BG_RULES): BgBuild {
  const now = input.now;
  const block = blockOf(input);
  const relic = relicOf(input, block, rules);
  const sources = collectSources(input, block, relic);
  const ctx: BgRuleContext = { now, host: input.host, block, relic, peers: sources };
  const rows = sources.map((source) => rowOf(source, ctx, rules));
  const memory = rememberBackground(input.memory, rows, now);
  const all = [...memory.rows.values()];
  const opened: ReadonlyMap<string, number> = memory.opened ?? new Map<string, number>();
  const superseded: ReadonlyMap<string, number> = memory.superseded ?? new Map<string, number>();

  const pills: BgRow[] = [];
  const heldUnopened = new Map<string, number>();
  const ended: Array<{ row: BgRow; at: number }> = [];
  let nextExpiry: number | null = null;
  const expireAt = (at: number): void => {
    if (at > now && (nextExpiry === null || at < nextExpiry)) nextExpiry = at;
  };
  for (const entry of all) {
    const row = entry.row;
    if (row.state === 'working' || row.state === 'waiting') {
      pills.push(row);
    } else if (row.state === 'done') {
      /* One minute on the bar after its OWN end stamp, then the Ended group for 30 minutes; a done
       * learned more than a minute late goes straight to the sheet (design 2.1). */
      const end = row.endedAt ?? entry.goneAt ?? now;
      const age = now - end;
      if (age < DONE_PILL_MS) {
        pills.push(row);
        expireAt(end + DONE_PILL_MS);
      } else if (age < DONE_SHEET_MS) {
        ended.push({ row, at: end });
      }
    } else if (row.state === 'stuck') {
      /* Held on the bar until a same words successor starts, or for 60 minutes; then the Ended
       * group, for as long as it is still read, and 30 minutes once it is gone. A FAILED WORKFLOW
       * HAS NO CLOCK: it stays until its line is opened or a same words successor starts, and once
       * opened it moves to the Ended group as any stuck row does past its hold, its half hour there
       * once gone counted from the opening ({@link stuckHoldEnd}). One held with no clock is named
       * in `heldUnopened` with the end of the hour any stuck row is held, past which the bar holds
       * it only because it is unopened. */
      const start = holdStart(entry, now);
      const holdEnd = stuckHoldEnd(entry, now, opened, superseded);
      if (now < holdEnd && !succeeded(entry, all)) {
        pills.push(row);
        if (Number.isFinite(holdEnd)) expireAt(holdEnd);
        else heldUnopened.set(row.key, start + STUCK_HOLD_MS);
      } else if (entry.goneAt === null || now < holdEnd + DONE_SHEET_MS) {
        ended.push({ row, at: start });
      }
    } else if (row.state === 'paused') {
      

      const end = pausedEnd(entry);
      if (now - end < DONE_SHEET_MS) ended.push({ row, at: end });
    }
  }
  const sortedPills = sortBackground(pills);
  const groups: BgGroup[] = BG_KINDS
    .map((kind) => ({ kind, rows: sortedPills.filter((row) => row.kind === kind) }))
    .filter((group) => group.rows.length > 0);
  const endedRows = ended
    .sort((a, b) => (
      (STATE_RANK[a.row.state] ?? 0) - (STATE_RANK[b.row.state] ?? 0) || b.at - a.at
    ))
    .slice(0, BG_ENDED_MAX)
    .map(({ row }) => row);
  let waiting: BgWaiting | null = null;
  if (block !== null) {
    try {
      waiting = rules.waiting(block);
    } catch {
      waiting = null;
    }
  }
  return {
    model: {
      pills: sortedPills,
      groups,
      ended: endedRows,
      waiting,
      foot: footOf(input, block, relic),
      total: sortedPills.length,
      relic,
      nextExpiry,
      readAt: now,
      codexSetting: block?.codexSetting ?? null,
      ...(heldUnopened.size > 0 ? { heldUnopened } : {}),
    },
    memory,
  };
}




/** THE WORST STATE OF SEVERAL, in the bar's own order ({@link BG_STATE_ORDER}: stuck, working,
 *  waiting, done), so the one pill that stands for several says the state that most needs him. */
export function worstBgState(rows: readonly BgRow[]): BgState {
  return BG_STATE_ORDER.find((state) => rows.some((row) => row.state === state)) ?? 'waiting';
}

/** THE WORDS ONE KIND'S PILL SAYS FOR ITS JOBS ON THE HUB: "1 hub test", "3 hub tests". */
export function hubKindWords(n: number): string {
  return `${n} ${n === 1 ? 'hub test' : 'hub tests'}`;
}



export function hubKindRead(pills: readonly HubPillRead[], now: number): HubPillRead | null {
  if (pills.length === 0) return null;
  const pieces = pills.reduce((n, pill) => n + Math.max(1, pill.pieces), 0);
  const words = hubKindWords(pieces);
  const state = BG_STATE_ORDER.find((s) => pills.some((pill) => pill.state === s)) ?? 'waiting';
  const starts = pills
    .filter((pill) => pill.state === 'working' && pill.row !== null && pill.row.startedAt !== null
      && now >= pill.row.startedAt)
    .map((pill) => pill.row!.startedAt!);
  const longest = starts.length > 0 ? bgSpanWords(now - Math.min(...starts)) : null;
  const stateWords = state === 'working' ? longest ?? ''
    : state === 'waiting' ? 'waiting' : state === 'done' ? 'done' : '';
  const spoken = state === 'working' ? (longest !== null ? `the longest running ${longest}` : 'running')
    : state === 'stuck' ? 'one has stopped' : state;
  const row = pills.find((pill) => pill.row !== null && pill.state !== 'done')?.row
    ?? pills.find((pill) => pill.row !== null)?.row ?? null;
  return {
    key: BG_HUB_KIND_KEY,
    row,
    words,
    computer: null,
    title: pills[0].title,
    state,
    stateWords,
    spoken,
    tail: null,
    pieces,
    label: `${words}, ${spoken}. ${pills.map((pill) => pill.label.replace(/\.+$/u, '')).join('. ')}`,
    tip: pills.map((pill) => pill.tip).join(' '),
  };
}



export function barItems(
  pills: readonly BgRow[], hub: HubBarFeed | null = null, running: LaneJobsPillRead | null = null,
): BgBarItem[] {
  const work = pills.filter((row) => row.kind !== 'codex' && row.kind !== 'subagent' && row.state !== 'paused');
  const needs = work.filter((row) => row.state === 'stuck' && row.kind !== 'monitor' && row.kind !== 'workflow');
  const flows = work.filter((row) => row.kind === 'workflow' && row.state !== 'done');
  

  const hubs = hubPills(pills, hub);
  const folded = hubs.length > 1 ? hubKindRead(hubs, hub?.now ?? Date.now()) : null;
  const onHub = folded !== null ? [folded] : hubs;
  const out: BgBarItem[] = [
    ...needs.map((row): BgBarItem => ({ kind: 'row', key: row.key, row })),
    ...onHub.map((pill): BgBarItem => ({ kind: 'hub', key: pill.key, hub: pill, state: pill.state })),
    ...(running !== null
      ? [{ kind: 'running', key: running.key, running, state: 'working' } satisfies BgBarItem]
      : []),
    ...(flows.length > 0
      ? [{ kind: 'workflows', key: BG_WORKFLOWS_KEY, rows: flows, state: worstBgState(flows) } satisfies BgBarItem]
      : []),
  ];
  const monitors = work.filter((row) => row.kind === 'monitor');
  if (monitors.some((row) => row.state === 'stuck')) {
    out.push({ kind: 'monitors', key: BG_MONITORS_KEY, rows: monitors, state: worstBgState(monitors) });
  }
  return out;
}

/** HOW MANY OF THE BAR'S ITEMS STAND BEFORE THE SUB-AGENTS COUNT: what needs him, the hub, the long
 *  jobs and the workflows; the monitors follow it. */
export function leadCount(items: readonly BgBarItem[]): number {
  let n = 0;
  while (n < items.length && isLeadItem(items[n])) n += 1;
  return n;
}

/** Is this item one of those that stand before the sub-agents count? */
export function isLeadItem(item: BgBarItem): boolean {
  return item.kind === 'row' || item.kind === 'hub' || item.kind === 'running' || item.kind === 'workflows';
}

/** How many pieces of work one bar item stands for: one for a row's own pill, every member for the
 *  workflows, the monitors and a count pill, every job for the hub and the long jobs. */
export function barItemPieces(item: BgBarItem): number {
  if (item.kind === 'hub') return item.hub.pieces;
  if (item.kind === 'running') return item.running.count;
  return item.kind === 'row' ? 1 : item.rows.length;
}

/** THE SHEET OF ONE KIND'S OWN WORK: the Background model with that kind's rows alone, the live ones
 *  and the ended ones, so each count opens its own rows in the Background sheet's own form. The
 *  Waiting on line is the lane's checklist, not any one kind's, so it stays off; the foot's named
 *  absences and the relic stay, because a reading these rows came from may be one of them. */
export function kindModel(model: BgModel, kind: BgKind): BgModel {
  const groups = model.groups.filter((group) => group.kind === kind);
  return {
    ...model,
    groups,
    ended: model.ended.filter((row) => row.kind === kind),
    waiting: null,
    total: groups.reduce((n, group) => n + group.rows.length, 0),
  };
}

/** How many WHOLE pills fit (design 3, "Order and fit"): `widths` in pill order, `room` the
 *  container's width, `gap` the space between two pills. The rest carry `hidden`. Pills are taken
 *  in order and never skipped for a smaller one behind, because the order is the priority (stuck
 *  first). A hundredth of a pixel absorbs the float noise of measured widths. */
export function fitPills(widths: readonly number[], room: number, gap: number): number {
  const slack = 0.01;
  const space = Number.isFinite(room) ? room : 0;
  const between = Number.isFinite(gap) && gap > 0 ? gap : 0;
  let used = 0;
  let shown = 0;
  for (const width of widths) {
    const w = Number.isFinite(width) && width > 0 ? width : 0;
    const need = used + (shown === 0 ? 0 : between) + w;
    if (need > space + slack) break;
    used = need;
    shown += 1;
  }
  return shown;
}

/* THE MEMORY, in app memory only, keyed by `subagentLaneKey(host, lane)` (design 2.1). */
const memories = new Map<string, BgMemory>();

/** What the previous read of this lane left, or an empty memory. */
export function backgroundMemoryFor(host: string, lane: string): BgMemory {
  return memories.get(subagentLaneKey(host, lane)) ?? emptyBackgroundMemory();
}

/** Keep this read's memory for the lane's next read. */
export function keepBackgroundMemory(host: string, lane: string, memory: BgMemory): void {
  memories.set(subagentLaneKey(host, lane), memory);
}



export function openBackgroundRow(host: string, lane: string, key: string, at: number): void {
  const memory = backgroundMemoryFor(host, lane);
  const next = openedBackground(memory, key, at);
  if (next !== memory) keepBackgroundMemory(host, lane, next);
}

/** Forget every lane's memory between independent test cases. */
export function resetBackgroundMemoryForTest(): void {
  memories.clear();
}
