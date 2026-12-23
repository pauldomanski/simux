


import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useStore } from '../store/useStore';
import { inboxSoundName, type InboxSoundName } from './inboxSoundNames';
import {
  arrivals, feedRows, groupFilings, groupIds, notifyingGroups, rowHost, rowId, rowImportant, type AnswerGroup,
} from './answers';
import { waitingOwner } from './inboxShares';
import { arrivalQuieted } from './projectQuiet';
import { isTauri } from './pty';
import { callsHim } from './inboxCall';
import { useAlertMarks } from './useAlertMarks';
import { noteJournal } from './bootJournal';

/** The core command that plays the tap. */
export const INBOX_SOUND_COMMAND = 'inbox_sound_play';
const MEMORY_MAX = 2000;

/** Ask the core for the tap once and stamp the witness. A refused or missing
 *  command is swallowed: a missing sound must never break the inbox. `sound`
 *  names the approved sound; left out or unknown it is clay, today's tap. */
export function playClayTap(noteId: string, sound?: InboxSoundName): void {
  const root = document.documentElement;
  const count = Number(root.dataset.inboxSoundCount ?? '0') + 1;
  root.dataset.inboxSoundCount = String(count);
  root.dataset.inboxSoundLast = `${noteId}@${new Date().toISOString()}`;
  try {
    if (!isTauri()) return;
    Promise.resolve(invoke<string>(INBOX_SOUND_COMMAND, { sound: inboxSoundName(sound) }))
      .then((said) => {
        const word = typeof said === 'string' ? said : 'failed';
        root.dataset.inboxSoundSaid = word;
        noteJournal('inbox-sound', `${word} ${noteId}`);
      })
      .catch(() => {
        root.dataset.inboxSoundSaid = 'failed';
        noteJournal('inbox-sound', `failed ${noteId}`);
      });
  } catch {
    /* no sound is the lawful failure */
    root.dataset.inboxSoundSaid = 'failed';
  }
}

/** A preview from Settings: the chosen sound once, as a deliberate press, so it
 *  plays whether the switch is On or Off and stamps no note on the witness. A
 *  refused or missing command is swallowed. */
export function previewInboxSound(sound: InboxSoundName): void {
  try {
    if (!isTauri()) return;
    Promise.resolve(invoke<string>(INBOX_SOUND_COMMAND, { sound: inboxSoundName(sound) })).catch(() => undefined);
  } catch {
    /* no sound is the lawful failure */
  }
}

/** THE ARRIVALS A QUIET PROJECT HOLDS BACK, among `fresh`: each id's answer is read for its project (the inbox's own
 *  owner rule, lib/inboxShares `waitingOwner`) and for an important mark on any of its filings. Read from the store at
 *  the moment of the call. */
export function loudArrivals(fresh: readonly string[], groups: readonly AnswerGroup[], now: number = Date.now()): string[] {
  const { projectsQuiet, projects, laneMap } = useStore.getState();
  if (Object.keys(projectsQuiet).length === 0) return [...fresh];
  const byId = new Map<string, AnswerGroup>();
  for (const group of groups) for (const row of groupFilings(group)) byId.set(rowId(row), group);
  return fresh.filter((id) => {
    const group = byId.get(id);
    if (group === undefined) return true;
    const owner = waitingOwner(projects, laneMap, { host: rowHost(group.head), lane: group.head.lane });
    const projectId = owner.kind === 'project' ? owner.projectId : null;
    return !arrivalQuieted(projectsQuiet, projectId, groupFilings(group).some(rowImportant), now);
  });
}

export function useInboxSound(): void {
  const answers = useStore((s) => s.answers);
  const on = useStore((s) => s.inboxSound);
  const pick = useStore((s) => s.inboxSoundPick);
  const marks = useAlertMarks();
  const seen = useRef<Set<string> | null>(null);
  const reading = answers.kind === 'read';
  useEffect(() => {
    if (!reading) return;
    /* ONLY WHEN NECESSARY (lib/inboxCall, 12 Nov 2026, the folded project's design, section 4): of the unread notes
     * allowed to interrupt him, only those that call him play the tap; progress and status stay quiet. */
    const calling = notifyingGroups(feedRows(answers), marks).filter(callsHim);
    const ids = groupIds(calling);
    if (seen.current === null) {
      seen.current = new Set(ids);
      return;
    }
    const fresh = arrivals(seen.current, ids);
    for (const id of ids) seen.current.add(id);
    if (seen.current.size > MEMORY_MAX) seen.current = new Set(ids);
    if (fresh.length === 0 || !on) return;
    const loud = loudArrivals(fresh, calling);
    if (loud.length < fresh.length) noteJournal('inbox-sound', `quiet held ${fresh.length - loud.length} of ${fresh.length}`);
    if (loud.length > 0) {
      playClayTap(loud[0], pick);
      return;
    }
    const root = document.documentElement;
    root.dataset.inboxSoundQuieted = String(Number(root.dataset.inboxSoundQuieted ?? '0') + 1);
  }, [answers, marks, on, pick, reading]);
}
