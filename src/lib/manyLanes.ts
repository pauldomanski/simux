

import { useSyncExternalStore } from 'react';
import { sendThroughOutbox, type OutboxSend } from './composerOutbox';
import { composerSendProof, subscribeQueuedMessages } from './queuedMessages';
import { canonicalHost, projectHost } from './lanes';
import type { Agent, Project } from '../types/estate';
import { isAssistantLane } from './assistantLane';

/** Assistant's own lane: the rail draws her above its list, never as a project's row (rail/EstateRail, ASSISTANT IS NOT A ROW). */

/** One lane he can send to, as the rail names it. */
export interface ManyLane {
  /** The lane's own address, {@link manyKey}: the record's key. */
  key: string;
  /** The seat in the store, for its pane. */
  agentId: string;
  /** The project's host as lib/lanes folds it ('' is the workspace server). */
  host: string;
  /** The lane's workspace. */
  lane: string;
  /** Its name, as its rail row says it. */
  name: string;
  /** Its project's name and id. */
  project: string;
  projectId: string;
}

/** THE LANE'S OWN ADDRESS, the per lane record's key: the host as lib/lanes `canonicalHost` folds it, and the workspace.
 *  The dock's own `laneKey` is the same string for the lane in front, so the lane he is in is matched by it. */
export function manyKey(host: string, lane: string): string {
  return `${canonicalHost(host)}\u0000${lane}`;
}

/** A project's lanes in the picker. */
export interface PickerGroup {
  projectId: string;
  project: string;
  lanes: ManyLane[];
}

/** What the picker lists: the lane he is in, first, and every project in the rail's order with its own live lanes. */
export interface PickerList {
  first: ManyLane | null;
  groups: PickerGroup[];
}

/** One seat as a lane he can pick. */
export function laneOf(project: Project, agent: Agent, name: string): ManyLane {
  const host = projectHost(project);
  return {
    key: manyKey(host, agent.workspace), agentId: agent.id, host, lane: agent.workspace, name,
    project: project.name, projectId: project.id,
  };
}

/**
 * THE PICKER'S LANES, AS THE RAIL NAMES THEM: every live project in the rail's order, each with its live lanes in the
 * rail's order (archived ones and Assistant's own lane left out, as the rail leaves them out of its rows), each lane under
 * the name its row says (`nameOf`, the rail's own rule, lib/laneNames). The lane he is in stands FIRST, alone, and not
 * again in its project. One address is listed once.
 */
export function pickerLanes(
  projects: readonly Project[],
  nameOf: (project: Project, agent: Agent) => string,
  thisAgentId: string,
): PickerList {
  let first: ManyLane | null = null;
  const seen = new Set<string>();
  const groups: PickerGroup[] = [];
  for (const project of projects) {
    if (project.archived) continue;
    const lanes: ManyLane[] = [];
    for (const agent of project.agents) {
      if (agent.archived || isAssistantLane(agent.workspace) || agent.workspace === '') continue;
      const lane = laneOf(project, agent, nameOf(project, agent));
      if (agent.id === thisAgentId) { first = lane; seen.add(lane.key); continue; }
      if (seen.has(lane.key)) continue;
      seen.add(lane.key);
      lanes.push(lane);
    }
    if (lanes.length > 0) groups.push({ projectId: project.id, project: project.name, lanes });
  }
  /* A lane listed before the lane he is in was found (two seats on one address) is taken out again. */
  if (first !== null) {
    const key = first.key;
    for (const group of groups) group.lanes = group.lanes.filter((lane) => lane.key !== key);
  }
  return { first, groups: groups.filter((group) => group.lanes.length > 0) };
}

/** Fold a word for search: lower case, accents off. */
function fold(words: string): string {
  return words.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/**
 * THE SEARCH: every word he types must start a word of the lane's name or its project's name, so "dom sa" finds
 * Dovetail Co's Sales and "lead" finds every Lead. A project whose name matches keeps all its lanes. Empty finds all.
 */
export function searchLanes(groups: readonly PickerGroup[], query: string): PickerGroup[] {
  const asked = fold(query).split(/[\s.]+/).filter(Boolean);
  if (asked.length === 0) return groups.map((group) => ({ ...group, lanes: [...group.lanes] }));
  const starts = (text: string): string[] => fold(text).split(/[\s.,]+/).filter(Boolean);
  const out: PickerGroup[] = [];
  for (const group of groups) {
    const lanes = group.lanes.filter((lane) => {
      const words = [...starts(lane.name), ...starts(group.project)];
      return asked.every((word) => words.some((have) => have.startsWith(word)));
    });
    if (lanes.length > 0) out.push({ ...group, lanes });
  }
  return out;
}

/** Each picked lane's name for a sentence: its rail name, with its project where another picked lane shares the name
 *  ("Lead in SIMUX"), so two Leads are never one word. */
export function sayNames(lanes: readonly ManyLane[]): string[] {
  const count = new Map<string, number>();
  for (const lane of lanes) count.set(lane.name.toLowerCase(), (count.get(lane.name.toLowerCase()) ?? 0) + 1);
  return lanes.map((lane) => ((count.get(lane.name.toLowerCase()) ?? 0) > 1 ? `${lane.name} in ${lane.project}` : lane.name));
}

/** "Lead", "Lead and Sales", "Lead, Design and Sales". */
function joined(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * THE BOX'S LINE, above the words he types: "To Lead and Sales", "To Lead, Design and Sales", and from four lanes on
 * the first two and the count of the rest, "To Lead, Sales and 2 more", the count held to its word by no-break
 * spaces. The line is itself the press that opens the picker, where every lane is listed whole, and its spoken name
 * names them all ({@link toLineSpoken}).
 */
export function toLine(lanes: readonly ManyLane[]): string {
  const names = sayNames(lanes);
  if (names.length <= 3) return `To ${joined(names)}`;
  const rest = names.length - 2;
  return `To ${names[0]}, ${names[1]} and ${rest} more`;
}

/** The line's spoken name: every lane, whole. */
export function toLineSpoken(lanes: readonly ManyLane[]): string {
  return `Sending to ${joined(sayNames(lanes))}. Change the lanes`;
}

/** THE SEND KEY'S WORDS: "send" for the lane he is in alone, "send to 4 lanes" for several. */
export function sendWord(count: number): string {
  return count > 1 ? `send to ${count} lanes` : 'send';
}

/** The box's placeholder while several lanes are picked. */
export function manyPlaceholder(count: number): string {
  return `Message ${count} lanes`;
}

/* ==========================================================================
 * THE PICK: one per box, the lane he is in first, never sticky
 * ========================================================================== */

interface Pick {
  /** The box it was made in: the lane he is in, by {@link manyKey}. */
  box: string;
  lanes: ManyLane[];
}

let pick: Pick | null = null;
let pickSerial = 0;
const pickListeners = new Set<() => void>();

function pickChanged(): void {
  pickSerial += 1;
  for (const listener of [...pickListeners]) listener();
}

/** Fold a list by the lane's own address, keeping the first of each, and put `box`'s lane first. */
export function foldPick(box: string, lanes: readonly ManyLane[]): ManyLane[] {
  const seen = new Set<string>();
  const out: ManyLane[] = [];
  for (const lane of lanes) {
    if (seen.has(lane.key)) continue;
    seen.add(lane.key);
    out.push(lane);
  }
  const at = out.findIndex((lane) => lane.key === box);
  if (at > 0) out.unshift(...out.splice(at, 1));
  return out;
}

/**
 * PICK THESE LANES FOR THIS BOX. The lane he is in must be among them and stands first; one lane alone, or a list that
 * leaves out the lane he is in, is the box back to this lane alone.
 */
export function setManyPick(box: string, lanes: readonly ManyLane[]): void {
  const folded = foldPick(box, lanes);
  if (folded.length <= 1 || folded[0]!.key !== box) {
    if (pick === null) return;
    pick = null;
  } else {
    pick = { box, lanes: folded };
  }
  pickChanged();
}

/** NEVER STICKY: a pick made in another box goes as soon as the box is another lane's. */
export function keepManyPickFor(box: string): void {
  if (pick === null || pick.box === box) return;
  pick = null;
  pickChanged();
}

/** The box back to the lane he is in alone. */
export function clearManyPick(): void {
  if (pick === null) return;
  pick = null;
  pickChanged();
}

/** The lanes picked in this box, the lane he is in first, or null for this lane alone. A pick made in another box
 *  reads as null here. */
export function manyPick(box: string): readonly ManyLane[] | null {
  return pick !== null && pick.box === box ? pick.lanes : null;
}

export function onManyPickChange(listener: () => void): () => void {
  pickListeners.add(listener);
  return () => { pickListeners.delete(listener); };
}

/** The pick for this box, read by the dock: it repaints when the pick changes. */
export function useManyPick(box: string): readonly ManyLane[] | null {
  useSyncExternalStore(onManyPickChange, () => pickSerial, () => 0);
  return manyPick(box);
}

/* ==========================================================================
 * THE PER LANE SEND RECORD
 * ========================================================================== */

/** What a lane's send is to be: its one OutboxSend, or a refusal with the plain reason nothing went. */
export type LanePlan = { kind: 'send'; send: OutboxSend } | { kind: 'refused'; why: string };

/** How a lane's send is planned: the lane, and the message it is to carry. */
export type LanePlanner = (lane: ManyLane, message: string) => LanePlan;

/** A lane stopped at its usage limit, in plain words: the single send's own reading of the lane's screen
 *  (lib/askWords `usageLimitSentence` reads the same two parts). */
export function limitWhy(limit: { period: string; reset: string | null }): string {
  return `it is stopped at its ${limit.period} limit${limit.reset ? ` until ${limit.reset}` : ''}`;
}



function groupOf(record: ManyRecord, entry: ManyEntry): NonNullable<OutboxSend['group']> {
  return {
    id: record.id, home: entry.key === record.box,
    onUndo: (homeBack) => {
      record.dismissed = true;
      if (!homeBack) record.restore?.(record.words);
      recordsChanged();
    },
  };
}

/** One lane of one send. */
export interface ManyEntry {
  key: string;
  agentId: string;
  /** The lane as the line names it. */
  name: string;
  /** `handed`: its one OutboxSend is in the outbox. `refused`: nothing of it went anywhere. */
  state: 'handed' | 'refused';
  /** The outbox's id for its send, once handed. */
  outboxId: string | null;
  /** Why it was refused, in plain words. */
  why: string | null;
  /** How many times it was planned: the first send, and each Try again. */
  tries: number;
  /** The lane itself, for a Try again's plan. */
  lane: ManyLane;
  /** The message this lane is to carry, for a Try again's plan. */
  message: string;
}

/** One send to many lanes. */
export interface ManyRecord {
  id: string;
  /** The box it was sent from (the lane he was in), by {@link manyKey}. */
  box: string;
  at: number;
  words: string;
   
  restore?: (words: string) => void;
  lanes: ManyEntry[];
  /** He took its lines away. */
  dismissed: boolean;
}

const records: ManyRecord[] = [];
/** The records kept: a send's lines live under the box until they are dealt with, never for ever. */
const RECORDS_KEPT = 20;
let recordSerial = 0;
let recordChanges = 0;
const recordListeners = new Set<() => void>();

function recordsChanged(): void {
  recordChanges += 1;
  for (const listener of [...recordListeners]) listener();
}

/** The one door into the outbox. A test swaps it for a counter. */
let handOff: (send: OutboxSend) => string = sendThroughOutbox;

/** Tests only: count the hand offs instead of making them. */
export function setManyHandOffForTest(next: ((send: OutboxSend) => string) | null): void {
  handOff = next ?? sendThroughOutbox;
}

/**
 * HAND ONE LANE ITS SEND, AT MOST ONCE. A `handed` lane is never handed again, whatever asks; the entry is marked
 * before the outbox answers, so nothing that runs inside the hand off can hand it a second time. A refusal keeps the
 * lane `refused` with the reason, and nothing went.
 */
function handLane(entry: ManyEntry, plan: LanePlan, group: NonNullable<OutboxSend['group']>): boolean {
  if (entry.state === 'handed') return false;
  entry.tries += 1;
  if (plan.kind === 'refused') {
    entry.why = plan.why;
    return false;
  }
  entry.state = 'handed';
  entry.why = null;
  entry.outboxId = '';
  /* ONE PRESS, ONE UNDO: every lane's send of this record shares its group, so Undo takes them all back at once. */
  entry.outboxId = handOff({ ...plan.send, group });
  return true;
}

/**
 * SEND THE SAME WORDS TO EACH PICKED LANE, ONCE. The lanes are folded by their own address first; each is planned by
 * `plan` (its own seat's send, or the reason it cannot be sent) and handed at most once. Returns the record.
 */
export function sendToMany(o: {
  box: string;
  words: string;
  lanes: readonly ManyLane[];
   
  messageFor: (lane: ManyLane) => string;
  plan: LanePlanner;
  now?: number;
   
  restore?: (words: string) => void;
}): ManyRecord {
  recordSerial += 1;
  const record: ManyRecord = {
    id: `many-${recordSerial}`, box: o.box, at: o.now ?? Date.now(), words: o.words, lanes: [], dismissed: false,
    ...(o.restore ? { restore: o.restore } : {}),
  };
  for (const lane of foldPick(o.box, o.lanes)) {
    const entry: ManyEntry = {
      key: lane.key, agentId: lane.agentId, name: lane.name, state: 'refused', outboxId: null, why: null, tries: 0, lane,
      message: o.messageFor(lane),
    };
    record.lanes.push(entry);
  }
  const names = sayNames(record.lanes.map((entry) => entry.lane));
  record.lanes.forEach((entry, i) => { entry.name = names[i]!; });
  records.push(record);
  if (records.length > RECORDS_KEPT) records.splice(0, records.length - RECORDS_KEPT);
  for (const entry of record.lanes) handLane(entry, o.plan(entry.lane, entry.message), groupOf(record, entry));
  recordsChanged();
  return record;
}

/**
 * TRY AGAIN, FOR ONE REFUSED LANE ONLY: it is planned again now and handed at most once. A lane already handed, or one
 * not in the record, is left alone, and no other lane of the send is touched. True when this press handed it.
 */
export function retryManyLane(recordId: string, key: string, plan: LanePlanner): boolean {
  const record = records.find((r) => r.id === recordId);
  const entry = record?.lanes.find((e) => e.key === key);
  if (!record || !entry || entry.state === 'handed' || record.dismissed) return false;
  const handed = handLane(entry, plan(entry.lane, entry.message), groupOf(record, entry));
  recordsChanged();
  return handed;
}

/** He took a send's lines away. */
export function dismissManyRecord(recordId: string): void {
  const record = records.find((r) => r.id === recordId);
  if (!record || record.dismissed) return;
  record.dismissed = true;
  recordsChanged();
}

/** One line under the box. */
export interface ManyFailure {
  recordId: string;
  key: string;
  name: string;
  /** The plain reason, ending in its stop. */
  why: string;
  /** `refused`: Try again plans the lane again. `not-delivered`: Try again is the outbox's own Send again. */
  kind: 'refused' | 'not-delivered';
  sendAgain: (() => void) | null;
}

function stopped(words: string): string {
  const trimmed = words.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The lines under this box: every lane of its sends that was refused, or is proved not delivered. */
export function manyFailures(box: string): ManyFailure[] {
  const out: ManyFailure[] = [];
  for (const record of records) {
    if (record.box !== box || record.dismissed) continue;
    for (const entry of record.lanes) {
      if (entry.state === 'refused') {
        out.push({
          recordId: record.id, key: entry.key, name: entry.name, why: stopped(entry.why ?? 'it could not be sent'),
          kind: 'refused', sendAgain: null,
        });
        continue;
      }
      const proof = entry.outboxId ? composerSendProof(entry.outboxId) : null;
      if (proof?.kind === 'not-delivered' && proof.sendAgain !== null) {
        out.push({
          recordId: record.id, key: entry.key, name: entry.name, why: stopped(proof.words), kind: 'not-delivered',
          sendAgain: proof.sendAgain,
        });
      }
    }
  }
  return out;
}

export function onManyRecordsChange(listener: () => void): () => void {
  recordListeners.add(listener);
  const offQueued = subscribeQueuedMessages(listener);
  return () => { recordListeners.delete(listener); offQueued(); };
}

/** The lines under this box, read by the dock. */
export function useManyFailures(box: string): ManyFailure[] {
  const key = useSyncExternalStore(onManyRecordsChange, () => `${recordChanges}:${failureStamp(box)}`, () => '');
  void key;
  return manyFailures(box);
}

/** A stamp of the lines' content, so a proof that changes a line repaints it. */
function failureStamp(box: string): string {
  return manyFailures(box).map((f) => `${f.recordId}/${f.key}/${f.kind}/${f.why}`).join('|');
}

/** The records, newest last (tests). */
export function manyRecords(): readonly ManyRecord[] {
  return records;
}

/** Tests only: forget every pick and record. */
export function resetManyLanesForTest(): void {
  pick = null;
  records.splice(0, records.length);
  recordSerial = 0;
  handOff = sendThroughOutbox;
  pickChanged();
  recordsChanged();
}
