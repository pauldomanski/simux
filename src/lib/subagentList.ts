


import { isWorkflowRow, taskLivenessRank, type TaskRead } from './chrome';
import {
  LANE_AGENT_MAX_DEPTH,
  subagentTally,
  type LaneItem,
  type LaneSubagentItem,
  type LaneWorkItem,
  type SubagentsRead,
} from './laneIntel';

/** A workflow on the surface, including its statusless launch frame.
 *
 * `isWorkflowRow` remains the evidence for status fields. The launching lane
 * now supplies workflow names as three to five words, which is the evidence a
 * title-only launch frame carries before its first tally arrives. */
export function isWorkflowDisplay(task: TaskRead): boolean {
  if (isWorkflowRow(task)) return true;
  if (task.title === null) return false;
  const words = task.name.trim().split(/\s+/u);
  return words.length >= 3 && words.length <= 5;
}

/** One row of the sub-agent list: everything the lane can say about one round.
 *
 *  The screen's own row where the TUI listed it, the lane's own ledger item
 *  where the ledger holds it, and NEITHER on a round the count knows about and
 *  nothing has named, which draws as unknown rather than going missing. */
export interface AgentSheetRow {
  task: TaskRead | null;
  item: LaneSubagentItem | null;
  /** The model word the ledger recorded for a screen row, joined by title. */
  model: string | null;
  /** The direct ledger parent, or null for a child of the lane session. */
  parentId: string | null;
  /** Zero for a direct lane child, then one per helper level. */
  depth: number;
  /** Stable structural identity used only for row continuity across reads. */
  treeKey: string | null;
  /** THE LEDGER ITEM A SCREEN ROW'S TITLE CLAIMED in the join, kept beside the
   *  row and never drawn. A title joined row draws the screen's own words, so
   *  its `item` stays null, but the item it claimed is still the lane's proof
   *  that the round runs, and a reader asking whether the seat is working must
   *  be able to see it (dmux, 4 Oct 2026: a docked seat whose running sub-agent
   *  was listed on its screen read idle, because the row carried no item). Set
   *  only by the title join; a screen row that claimed nothing has none. */
  joined?: LaneSubagentItem;
}

/** The ledger item behind one row: its own, or the one its title claimed. Null
 *  for a screen row the ledger holds nothing for, and for a row nothing named. */
export function subagentRowLedgerItem(row: AgentSheetRow): LaneSubagentItem | null {
  return row.item ?? row.joined ?? null;
}

/** A title or a label, flattened for the join: lowercase, one space, the
 *  TUI's own ellipsis cut off the end. */
function joinStem(text: string): string {
  return text.toLowerCase().replace(/(?:…|\.\.\.)\s*$/u, '').replace(/\s+/g, ' ').trim();
}

/** Do two flattened stems name the same thing? The shorter must be the head
 *  of the longer, and a stem under four characters is too little to be
 *  anyone's ON EITHER SIDE (round four review, SHEETJOIN): a three character
 *  label would otherwise claim every row that opens with its letters. */
function stemsMeet(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

/** The ledger's items for the run a workflow row on screen names. The hook
 *  writes a workflow agent's label as the run's own name, a colon, then the
 *  head of its prompt, so the row's name is the head of each child's label;
 *  the run field is what proves the item is a child at all. */
function workflowChildren(
  task: TaskRead,
  items: readonly LaneSubagentItem[],
): LaneSubagentItem[] {
  if (!isWorkflowDisplay(task)) return [];
  const name = joinStem(task.name);
  return items.filter((item) => (
    item.workflow !== null && stemsMeet(joinStem(item.label ?? ''), name)
  ));
}

/** One row's place in the checklist order the band keeps everywhere: work in
 *  progress, work waiting to start, then work that is done. A screen row asks
 *  `taskLivenessRank`; a ledger row asks the hook's own proof word, where only
 *  `unproven` is not work in progress; a row nothing has named is waiting,
 *  because a round the count knows and nobody has described has not been shown
 *  to be doing anything yet. */
function subagentRowRank(row: AgentSheetRow): 0 | 1 | 2 {
  if (row.task !== null) return taskLivenessRank(row.task);
  if (row.item === null) return 1;
  return row.item.proof === 'unproven' ? 2 : 0;
}

/** One row's identity across renders, so a finished round departs composed and
 *  a living one is never faked into leaving. A screen row is its type and its
 *  position among rows of that type (the TUI ticks a row's title while the
 *  round runs, so a title in the key would fake a departure every time its
 *  words moved); a ledger row is the id the hook keyed it by; a row nothing
 *  named is its place in the list, which is all it has. */
function subagentRowKey(row: AgentSheetRow, index: number): string {
  if (row.treeKey !== null) return `ledger:${row.treeKey}`;
  if (row.task !== null) return `agent:${row.task.name}`;
  if (row.item !== null) {
    return `ledger:${row.depth}:${row.parentId ?? ''}:${row.item.id ?? `${row.item.label ?? ''}:${row.item.startedAt ?? ''}`}`;
  }
  return `unknown:${index}`;
}



export function keySubagentRows(
  rows: readonly AgentSheetRow[],
): Array<{ row: AgentSheetRow; n: number; key: string }> {
  const seen = new Map<string, number>();
  return rows.map((row, i) => {
    const base = subagentRowKey(row, i);
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    return { row, n: i + 1, key: nth === 0 ? base : `${base}#${nth}` };
  });
}

/** One node's stable segment. The start separates duplicate ids without making
 *  a later label backfill look like a different running agent. */
function laneAgentSegment(item: LaneSubagentItem): string {
  return item.id === null
    ? JSON.stringify([null, item.label, item.startedAt])
    : JSON.stringify([item.id, item.startedAt]);
}

/** One ledger node and all helpers below it, kept next to their parent. */
function laneAgentBlock(
  item: LaneSubagentItem,
  depth: number,
  parentId: string | null,
  parentKey: string,
  root?: Pick<AgentSheetRow, 'task' | 'item' | 'model'>,
): AgentSheetRow[] {
  const treeKey = `${parentKey}/${laneAgentSegment(item)}`;
  const row: AgentSheetRow = {
    task: root === undefined ? null : root.task,
    item: root === undefined ? item : root.item,
    model: root === undefined ? item.model : root.model,
    parentId,
    depth,
    treeKey: root?.task ? null : treeKey,
    /* A root is the title join's screen row standing in for `item`, so `item`
     * is the one it claimed: kept for its proof, never drawn. */
    ...(root === undefined ? {} : { joined: item }),
  };
  const children = (depth >= LANE_AGENT_MAX_DEPTH ? [] : item.children ?? []).map((child, born) => ({
    block: laneAgentBlock(child, depth + 1, item.id, treeKey),
    born,
  }));
  children.sort((a, b) => (
    subagentRowRank(a.block[0]) - subagentRowRank(b.block[0]) || a.born - b.born
  ));
  return [row, ...children.flatMap(({ block }) => block)];
}

/** How many flattened rows are direct children of the lane session. */
export function subagentDirectCount(rows: readonly AgentSheetRow[]): number {
  return rows.filter((row) => row.depth === 0).length;
}



export function subagentOneList(
  reads: readonly TaskRead[],
  items: readonly LaneSubagentItem[],
  claimed: number | null,
): AgentSheetRow[] {
  const spent = new Set<LaneSubagentItem>();
  /** How many rows on screen no item in the ledger could be matched to. */
  let unmatched = 0;
  const blocks: AgentSheetRow[][] = [];
  for (const task of reads) {
    const children = workflowChildren(task, items);
    if (children.length > 0) {
      for (const child of children) {
        spent.add(child);
        blocks.push(laneAgentBlock(child, 0, null, ''));
      }
      continue;
    }
    /* THE TITLE JOIN, as it has been since SHEETJOIN: the TUI prints the Agent
     * tool's description as the row's title and cuts it at the column with its
     * own ellipsis, and the hook writes the same description as the item's
     * label, STE-scrubbed and capped at 80 characters, so a title's stem is
     * the head of its label. A label is claimed at most once. */
    const stem = task.title === null ? '' : joinStem(task.title);
    const matches = items.filter((candidate) => (
      stemsMeet(joinStem(candidate.label ?? ''), stem)
    ));
    /* AMBIGUITY JOINS ONLY WHAT IT CAN PROVE, and it asks EVERY candidate, not
     * only the ones a sibling row has left. Two candidates sharing this stem
     * cannot be told apart by title, and array order is not evidence: when
     * every candidate carries the SAME model word the word is proven whichever
     * sibling this row is; when they differ, drawing either would be a
     * sibling's model on a guess, and the row falls back to its own honest
     * type word instead. Asking only the unclaimed ones would let the second
     * of two ambiguous rows read as unambiguous and print exactly that guess.
     * PROVEN ITEMS ONLY CARRY A MODEL: a claim on an item the writer could not
     * prove is not a fact about any row on this screen. */
    const proven = matches.filter((candidate) => candidate.proof !== 'unproven');
    const model = proven.length > 0
      && proven.every((candidate) => candidate.model === proven[0].model)
      ? proven[0].model
      : null;
    /* CLAIMED FOR THE ACCOUNTING EVEN WHEN THE MODEL IS REFUSED: the row IS one
     * of its candidates, whichever one, so an item it matched may not also be
     * handed to a surplus row and be listed twice. */
    const claim = matches.find((candidate) => !spent.has(candidate));
    if (claim !== undefined) {
      spent.add(claim);
      blocks.push(laneAgentBlock(claim, 0, null, '', { task, item: null, model }));
    } else {
      unmatched += 1;
      blocks.push([{ task, item: null, model, parentId: null, depth: 0, treeKey: null }]);
    }
  }
  

  const spare = unmatched > 0 ? [] : items.filter((item) => !spent.has(item));
  const short = claimed === null ? 0 : Math.max(0, claimed - blocks.length);
  for (let i = 0; i < short; i += 1) {
    const item = spare[i] ?? null;
    blocks.push(item === null
      ? [{ task: null, item: null, model: null, parentId: null, depth: 0, treeKey: null }]
      : laneAgentBlock(item, 0, null, ''));
  }
  /* LIVENESS ORDER, NOT THE SOURCE'S INCIDENTAL ORDER: work in progress, work
   * waiting to start, then work that is done, which is the checklist order
   * every other list on this band keeps. A ledger row ranks by the hook's own
   * proof word and a row nothing has named ranks as waiting, because that is
   * what it is. Stable, so rows of one rank keep the order their source gave
   * them.
   *
   * SORTED HERE RATHER THAN AT THE CALLER since RAILONELIST (2026-08-25): the
   * list one surface counts and the list another surface draws are now the same
   * array down to its order, and an ordering step left at one caller would be a
   * second list again for every caller that forgot it. */
  return blocks
    .map((block, born) => ({ block, born }))
    .sort((a, b) => subagentRowRank(a.block[0]) - subagentRowRank(b.block[0]) || a.born - b.born)
    .flatMap(({ block }) => block);
}

/** A ledger reading that ANSWERED, which is the only kind either count is built
 *  from. A `dead` reading arrives with its items already emptied by the reader
 *  (the hook's crash reaping rule), so a caller's own dead gate is the only
 *  thing standing between a relic ledger and this function. */
export type SubagentLedgerRead = Extract<SubagentsRead, { kind: 'items' }>;



export function subagentLedgerRows(read: SubagentLedgerRead): AgentSheetRow[] {
  return subagentOneList([], read.items, subagentLedgerClaim(read));
}

/**
 * WHAT ONE LEDGER CLAIMS IS ON ITS BOOKS, and it can never read below what the
 * rail read before this repair (SWEEPREPAIR, 2026-08-25).
 *
 * The claim is `subagentTally(read).total`, `active` plus `unproven`, which is
 * the figure the chip prints. The floor is the figure the rail printed before
 * SWEEPCOUNT, `active ?? items.length`, and it is here for one corner: the
 * reader REFUSES a negative `active` and nulls it (`laneIntel`, the ledger
 * parse) while a written `unproven` beside it is still read. The tally then
 * takes one half from the item proofs and the other half from the file, and a
 * corrupt ledger (`active: -1`, `unproven: 0`, two items nothing proved) totals
 * ZERO while holding two items, which is FEWER than the same file drew before.
 * A repair may not read below what it replaced, so the two figures are ranked
 * rather than one being trusted over the other.
 *
 * IT CHANGES NOTHING FOR A WRITER A READER ACCEPTS. Where `active` was written
 * and read, the floor IS `active`, which the total already covers; a ledger
 * carrying neither figure floors on its own item list, which is what both
 * halves derive from anyway; and the active-only exemption keeps its stale
 * items uncounted exactly as it did, because its floor is its own `active`.
 */
function subagentLedgerClaim(read: SubagentLedgerRead): number {
  return Math.max(subagentTally(read).total, read.active ?? read.items.length);
}

/** How many direct rounds one lane's ledger has on its books. This is the
 *  number an undocked seat's rail row and pill print. It is measured from the
 *  depth zero rows, so nested helpers remain listed without changing it. */
export function subagentLedgerCount(read: SubagentLedgerRead): number {
  return subagentDirectCount(subagentLedgerRows(read));
}

/**
 * HOW MANY OF {@link subagentLedgerCount}'S ROUNDS NOBODY VOUCHED FOR: the NOT
 * PROVEN qualifier, on the chip and on the rail row alike.
 *
 * IT IS THE WRITER'S OWN FIGURE ON EVERY SOUND LEDGER. Where the file's halves
 * add up, `total` is `live` plus `unproven` and the count is that total, so
 * `count - live` IS `unproven` and this returns exactly what the writer wrote,
 * exact past the item cap, zero on a ledger from before the reconciler.
 *
 * AND IT COVERS WHAT THE FLOOR ADDS (SWEEPREPAIR round 2, 2026-08-25). The
 * floor in {@link subagentLedgerRows} lifts a corrupt ledger's claim back to
 * what the old arm read, and the rows it adds are precisely the ones the tally
 * could NOT vouch for: a file carrying `active: -1`, `unproven: 0` and two items
 * nothing proved draws two rows off a written qualifier of zero, which on both
 * surfaces is a bare `2 sub-agents` over rounds nobody can account for. So the
 * qualifier is at least the part of the count the lane does not vouch for as
 * live, and is clamped to the count, which no writer's own figure can exceed
 * either. A floored row can never print without its doubt beside it.
 */
export function subagentLedgerUnproven(read: SubagentLedgerRead): number {
  const tally = subagentTally(read);
  const count = subagentLedgerCount(read);
  return Math.min(count, Math.max(tally.unproven, count - tally.live));
}

/**
 * WHAT ONE LANE'S DOCK IS SHOWING FOR ITS SUB-AGENTS, right now.
 *
 * The count is the number the CHIP PRINTS, and the rows are the list that chip
 * opens. They are one length wherever the chip counted the list; they differ in
 * exactly one state, and it is the weakest source: a DECLARED count is the
 * lane's own claim about itself, listed on its own sheet, so `rows` is empty
 * under a positive count and `source` says which kind of fact this is. Any
 * reader printing a number prints `count`.
 */
export interface SubagentListRead {
  /** The number the chip prints, or null where no source could answer at all.
   *  Null is not zero: the dock draws no count in that state either, so a
   *  reader with another source of its own may still use it. */
  count: number | null;
  /** The direct rows the chip counted plus nested helpers for the sheet. */
  rows: readonly AgentSheetRow[];
  /** How many of `count` this lane cannot vouch for: the chip's own NOT PROVEN
   *  qualifier, published so the rail row for this seat says the same split the
   *  chip says rather than an unqualified `n sub-agents working` over rounds
   *  nobody proved (SWEEPREPAIR, 2026-08-25). Zero where the source has no
   *  uncertainty to name at all, which a screen count and a declaration never
   *  do, and zero is drawn as no qualifier. */
  unproven: number;
  /** Which source answered: the lane's own ledger, the rows on its screen, or
   *  the lane's own declaration. */
  source: 'ledger' | 'screen' | 'declared';
}

/** The key one lane's reading is filed under: its host and its lane name, the
 *  pair the dock already keys its own per lane state by. A same-named lane on
 *  a client box is a DIFFERENT lane, and the estate's own presence, questions
 *  and subagent feeds all draw that line the same way. */
export function subagentLaneKey(host: string, lane: string): string {
  return `${host}\u0000${lane}`;
}



let published: Record<string, SubagentListRead> = {};
let version = 0;
const subs = new Set<() => void>();

/** What the dock last said about one lane, or null when no dock is drawing it.
 *
 *  Read at the point of use rather than copied: a reader holding an old object
 *  would be a fourth number. Readers must subscribe through
 *  {@link onSubagentListChange} or their answer goes stale in their own render,
 *  which is the rule `lib/attention` states about the veil. */
export function subagentListFor(host: string, lane: string): SubagentListRead | null {
  return published[subagentLaneKey(host, lane)] ?? null;
}

/** Which rounds a list holds, as one string: the row keys, which are the
 *  identities the sheet's own departures are keyed by. */
function listSignature(rows: readonly AgentSheetRow[]): string {
  return keySubagentRows(rows).map((entry) => entry.key).join('\u0000');
}

/** What the ledger says of each direct row, as one string: the proof word of
 *  the item behind it, or nothing. A title joined row keeps its key while its
 *  claimed item moves from pending to open, or leaves the ledger as the round
 *  ends, and the seat's word on the rail and in the header reads this (lib/
 *  seatReading), so a move here is one a reader can see. */
function listProofs(rows: readonly AgentSheetRow[]): string {
  return rows
    .filter((row) => row.depth === 0)
    .map((row) => subagentRowLedgerItem(row)?.proof ?? '')
    .join('\u0000');
}

/**
 * The dock publishes its lane's reading here, and withdraws it with null.
 *
 * THE NEWEST READING IS ALWAYS STORED, and subscribers are woken only when
 * something a reader can SEE has moved: the count, the source, which rounds
 * the list holds, or what the ledger proves of them (the seat's working word
 * reads that). The TUI ticks a row's elapsed figure and its title while the
 * round runs, and waking every rail row for a figure the rail does not draw
 * would be a repaint a second for nothing.
 */
export function publishSubagentList(
  host: string,
  lane: string,
  read: SubagentListRead | null,
): void {
  const key = subagentLaneKey(host, lane);
  const before = published[key] ?? null;
  if (read === null) {
    if (before === null) return;
    const next = { ...published };
    delete next[key];
    published = next;
    version += 1;
    subs.forEach((cb) => cb());
    return;
  }
  const moved = before === null
    || before.count !== read.count
    || before.unproven !== read.unproven
    || before.source !== read.source
    || listSignature(before.rows) !== listSignature(read.rows)
    || listProofs(before.rows) !== listProofs(read.rows);
  published = { ...published, [key]: read };
  if (!moved) return;
  version += 1;
  subs.forEach((cb) => cb());
}

/** Subscribe to changes. Returns the unsubscribe. */
export function onSubagentListChange(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

/** The counter a `useSyncExternalStore` reader compares. It moves when a
 *  reading arrives, changes or is withdrawn, and never for a ticking figure. */
export function subagentListVersion(): number {
  return version;
}

/** Test seam: back to a fresh module without a re-import. */
export function resetSubagentListsForTest(): void {
  published = {};
  version = 0;
  subs.clear();
}




/** HOW FAR APART TWO STAMPS FOR ONE PIECE OF WORK MAY BE, in seconds.
 *
 *  The estate sidecar records the process's own start; the lane hook records
 *  the moment of the tool call that started it. On the same work those are the
 *  same second or the next one. The window is wide because the cost of being
 *  wide is nil: a record still has to match the kind and either the command or
 *  the label, and two DIFFERENT pieces of work that share all of those inside
 *  two minutes are two runs of one command, which one sentence describes. The
 *  cost of being narrow is a title lost to a slow-starting process. */
export const WORK_JOIN_WINDOW_S = 120;



export const WORK_STRINGS = {
  /** The lead of an undescribed row's title, by kind. */
  unlabelled: { shell: 'Unlabelled shell (lane defect)', monitor: 'Unlabelled monitor (lane defect)' },
  /** A row the estate listed with no command, no label and no kind at all. */
  unlabelledPlain: 'Unlabelled background work (lane defect)',
} as const;

/** THE ESTATE HOOK'S OWN PROLOGUE, REMOVED BEFORE ANYTHING READS A COMMAND.
 *
 *  `shell-purpose-hook.py` rewrites a background command to
 *  `export SHELL_KIND=<kind> SHELL_LABEL='...' SHELL_PURPOSE='...'; <command>`,
 *  and the statusline writes that whole string into the sidecar elided at 300
 *  characters. A purpose may be 200 of those on its own, so a stamped row's
 *  `command` field is regularly ALL prologue and an ellipsis. Two things follow
 *  and both are drawn from here: the quiet line must never show a reader his
 *  own declaration back, and a first word must never be the word `export`.
 *
 *  THE SCAN PARSES POSIX SINGLE QUOTED WORDS, AND A TOGGLER WILL NOT DO. The
 *  hook single quotes each value and spells an apostrophe `'\''`, which is
 *  THREE quote characters: the word closes, the apostrophe is escaped with a
 *  backslash outside the quotes, and the word reopens. A flag flipped on every
 *  quote therefore ends up at the opposite parity to the shell's on any ODD
 *  number of apostrophes, reads the terminating semicolon as quoted, finds no
 *  unquoted semicolon at all and answers empty (round two review, 2026-08-25,
 *  measured on strings the hook itself produced; apostrophes are ordinary in
 *  this estate's purposes and the live `house-ops` and `umbrella-sales` rows
 *  both carry them).
 *
 *  The rule is the shell's own: INSIDE a single quoted word nothing escapes
 *  and a quote ENDS the word; OUTSIDE one a backslash escapes the character
 *  after it and a quote opens a word. The first semicolon reached outside a
 *  quoted word is the end of the declaration. Finding none means the elision
 *  cut inside it, and then nothing of the real command survived: the answer is
 *  empty, never a half declaration dressed as a command. */
export function stripDeclaration(command: string): string {
  if (!/^\s*(?:export\s+)?SHELL_(?:KIND|LABEL|PURPOSE)=/u.test(command)) return command;
  let quoted = false;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quoted) {
      if (ch === "'") quoted = false;
      continue;
    }
    if (ch === '\\') { i += 1; continue; }
    if (ch === "'") { quoted = true; continue; }
    if (ch === ';') return command.slice(i + 1).trim();
  }
  return '';
}

/** A RAW LABEL THAT IS NOTHING BUT THE HOOK'S OWN PROLOGUE.
 *
 *  The statusline derives a raw label from the leaf argv where the subtree has
 *  one and otherwise from the DESCRIPTOR's first command word, capped at 35
 *  characters and an ellipsis. A stamped background shell whose subtree names
 *  nothing is described by its own declaration, so that word is `export`, or
 *  `SHELL_KIND=...` and `SHELL_LAB…` if the leading word is ever dropped. None
 *  of those is a name anybody chose, and none may stand after the defect lead
 *  (round two review, 2026-08-25). Lower case is deliberate: `shell` is the
 *  statusline's own honest fallback label and names the thing correctly. */
const DECLARATION_WORD = /^(?:export|SHELL_[A-Z_]*(?:[=…].*)?)$/u;

/** THE SCANNER'S OWN FIRST WORD, which is the thing the canon calls a defect.
 *
 *  The estate's raw label IS that word: the statusline's last fallback is the
 *  command's own basename under `source: "raw"`, which is where `ugrep` and `[`
 *  came from. It is taken PAST THE DECLARATION on both sides, because the raw
 *  label of a stamped shell is drawn from the declaration itself and reads
 *  `export`: a label that survives the strip as the hook's own prologue names
 *  nothing, and the row asks its command instead. Where the row carries no
 *  usable raw label the command's first token stands in, past the declaration
 *  and as its own basename, because a directory was never the name of
 *  anything. Where neither survives the answer is empty, and the caller draws
 *  the defect lead alone rather than a colon with nothing behind it. */
function firstWord(item: LaneItem): string {
  if (item.source === 'raw' && item.label !== null && item.label.trim() !== '') {
    const raw = stripDeclaration(item.label.trim()).trim();
    if (raw !== '' && !DECLARATION_WORD.test(raw)) return raw;
  }
  const bare = item.command === null ? '' : stripDeclaration(item.command).trim();
  if (bare === '') return '';
  return base(bare.split(/\s+/u)[0] ?? '');
}

/** A path's last segment, which is the name of the thing being run. A token
 *  that is not a path comes back as it was. */
function base(token: string): string {
  const parts = token.split('/').filter((part) => part !== '');
  return parts.length > 0 ? parts[parts.length - 1] : token;
}


/** WHAT ONE SHELL OR MONITOR ROW IS CALLED, and where those words came from.
 *
 *  `source` is on the record because the honesty order is the whole idiom of
 *  these sheets: DECLARED, KNOWN and RAW already travel beside every purpose,
 *  and a title is not exempt from saying where it came from. */
export interface WorkRowTitle {
  /** The words the row wears on its first line. Never empty. */
  title: string;
  /** `estate` is the statusline's own deliberate label, which is where the
   *  estate hook's stamp and the declared-watchers file both arrive; `lane` is
   *  the lane hook's own record of the call that started the work; `defect` is
   *  a row nobody has written words for, named as the canon requires. */
  source: 'estate' | 'lane' | 'defect';
  /** The command to draw on the quiet second line: the lane hook's own full
   *  one where a record joined, and otherwise the estate's, past the estate
   *  hook's declaration. Null where nothing readable survives, and the row then
   *  draws its lane there rather than an empty line. */
  command: string | null;
  /** The lane hook's record that answered, when one did. */
  work: LaneWorkItem | null;
}

/** The estate's label, where the estate MEANT it. A `raw` label is the
 *  command's own first token by the statusline's own fallback ladder, so it is
 *  not a name anybody chose. Every other source word, `declared` from the
 *  estate hook's stamp, `declared-file` from the declared watchers registry,
 *  `known` from the estate dictionary, and any word this build has not met, is
 *  a writer that decided something, and a decision beats a derivation. */
function estateLabel(item: LaneItem): string | null {
  if (item.label === null || item.label.trim() === '') return null;
  return item.source === 'raw' ? null : item.label.trim();
}

/** One flattened stem for a join: lowercase, one space, a trailing ellipsis
 *  from either writer's elision cut off the end. */
function workStem(text: string | null): string {
  return text === null ? '' : joinStem(text);
}

/** Does this lane record describe this sidecar row?
 *
 *  KIND AND CLOCK ALWAYS, THEN EITHER WORDS OR COMMAND. The command was the
 *  only key until the estate hook began rewriting commands: a stamped row's
 *  sidecar command is its own declaration, elided, so the two commands no
 *  longer share a head. The LABEL then proves it instead, and proving it that
 *  way is the sub-agent list's own rule, where a screen row's title is joined
 *  to a ledger item's label by the same stem test. Both writers copy the same
 *  `description`, so the two labels are one sentence at two caps. */
function workMeets(item: LaneItem, work: LaneWorkItem): boolean {
  if (work.alive === false) return false;
  if (work.kind === null || item.kind === null || work.kind !== item.kind) return false;
  if (item.startedAt === null || work.startedAt === null) return false;
  if (Math.abs(item.startedAt - work.startedAt) > WORK_JOIN_WINDOW_S) return false;
  const byCommand = item.command !== null && work.command !== null
    && stemsMeet(workStem(stripDeclaration(item.command)),
      workStem(stripDeclaration(work.command)));
  const byLabel = stemsMeet(workStem(item.label), workStem(work.label));
  return byCommand || byLabel;
}

/**
 * TITLE EVERY SHELL AND MONITOR ROW, in the sub-agent style.
 *
 * THE ASSIGNMENT IS NEAREST FIRST AND EACH RECORD IS SPENT ONCE, which is the
 * one thing a per-row loop could not do. Three shells running `while true; do`
 * on one lane share a command stem and a kind, so a loop asking each row for
 * its own best match would hand one record to all three. Every candidate pair
 * is ranked by how far apart the two clocks are and the closest pair is taken
 * first, so each row keeps the record most likely to be its own and no record
 * titles two rows.
 *
 * A TIE IS A REFUSAL, not a coin toss. Two records equally close to one row,
 * with different words, cannot be told apart by any evidence this list holds,
 * and drawing either would put one shell's sentence over another shell.
 *
 * THE LADDER, in the order a row is asked:
 *   - the estate's own label, where the estate declared or knew one, which is
 *     where the estate hook's stamp and the declared watchers file arrive;
 *   - the lane hook's own record of the call that started the work;
 *   - the canon's defect line, naming the lane that owes this row its words.
 */
export function workRowTitles(
  items: readonly LaneItem[],
  work: readonly LaneWorkItem[] | undefined,
): Map<LaneItem, WorkRowTitle> {
  const joined = new Map<LaneItem, LaneWorkItem>();
  const claimed = new Set<LaneWorkItem>();
  const settled = new Set<LaneItem>();
  if (work !== undefined && work.length > 0) {
    const pairs: Array<{ item: LaneItem; work: LaneWorkItem; gap: number }> = [];
    for (const item of items) {
      for (const record of work) {
        if (!workMeets(item, record)) continue;
        pairs.push({
          item,
          work: record,
          gap: Math.abs((item.startedAt ?? 0) - (record.startedAt ?? 0)),
        });
      }
    }
    pairs.sort((a, b) => a.gap - b.gap);
    for (let i = 0; i < pairs.length; i += 1) {
      const pair = pairs[i];
      if (settled.has(pair.item) || claimed.has(pair.work)) continue;
      /* THE TIE, REFUSED. Another record is exactly as close to this row and
       * says something else, so nothing here knows which sentence is this
       * row's. The row is marked settled so no LATER, further record claims it
       * either: a worse match is not evidence a nearer one could not supply. */
      const tie = pairs.some((other, j) => (
        j !== i && other.item === pair.item && other.gap === pair.gap
        && !claimed.has(other.work) && other.work.label !== pair.work.label
      ));
      settled.add(pair.item);
      if (tie) continue;
      claimed.add(pair.work);
      joined.set(pair.item, pair.work);
    }
  }
  const out = new Map<LaneItem, WorkRowTitle>();
  for (const item of items) {
    const record = joined.get(item) ?? null;
    /* THE COMMAND FOR THE QUIET LINE. The lane hook holds the call's own
     * command, whole and with no declaration in front of it; the estate holds
     * one elided at 300 characters that may be all declaration. Prefer the
     * whole one, fall back to the estate's past its prologue, and draw nothing
     * rather than a reader's own declaration. */
    /* BOTH SIDES ARE STRIPPED, and the lane's side is stripped for a reason
     * that is about hook ordering rather than tidiness. Two PreToolUse hooks
     * watch Bash on this estate: the estate's own, which returns an
     * `updatedInput` carrying the declaration, and the lane's, which records
     * what it is handed. Which input the second one sees is the harness's
     * business and not something this app may assume, so a work record whose
     * command arrived already stamped is stripped here exactly as the estate's
     * own field is. Either ordering draws the same command. */
    const lane = record === null || record.command === null
      ? '' : stripDeclaration(record.command).trim();
    const bare = item.command === null ? '' : stripDeclaration(item.command).trim();
    const command = lane !== '' ? lane : (bare === '' ? null : bare);
    const estate = estateLabel(item);
    if (estate !== null) {
      out.set(item, { title: estate, source: 'estate', command, work: record });
      continue;
    }
    if (record !== null && record.label !== null && record.label.trim() !== '') {
      out.set(item, { title: record.label.trim(), source: 'lane', command, work: record });
      continue;
    }
    /* NOBODY WROTE WORDS FOR THIS ROW. The canon's line, with the scanner's own
     * first word after it so the row stays identifiable, and without it where
     * even that is missing rather than a colon with nothing behind it. */
    const lead = item.kind === 'shell' || item.kind === 'monitor'
      ? WORK_STRINGS.unlabelled[item.kind]
      : WORK_STRINGS.unlabelledPlain;
    const word = firstWord(item);
    out.set(item, {
      title: word === '' ? lead : `${lead}: ${word}`,
      source: 'defect',
      command,
      work: record,
    });
  }
  return out;
}
