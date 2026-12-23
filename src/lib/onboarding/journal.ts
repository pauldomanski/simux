/* The setup record: `onboarding.json` in DMUX's data folder (PLAN.md A11).
 *
 * Separate from estate.json on purpose. estate.json is first written when the
 * first agent exists (DESIGN.md section 9), because today's reader refuses an
 * estate with no agent in it; setup has to remember where it stopped long
 * before that.
 *
 * THE FILE IS WRITTEN BY THE NATIVE SIDE (`onboard_journal_write` in
 * `src-tauri/src/onboard/mod.rs`): a sibling temp file created with mode 0600,
 * synced, then renamed over the record, so a crash leaves the old record or the
 * new one and never half of either, and nobody else on the Mac can read it.
 * This module decides what the text means; the Rust side only moves bytes.
 *
 * In the browser harness the record lives in localStorage under its own key.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../pty';
import { failureText } from '../alert';
import {
  NEWER_SETUP_SENTENCE,
  SETUP_SCHEMA,
  SETUP_SCHEMA_VERSION,
  isStepId,
  ASSISTANT_CALLS_YOU_MAX,
  ASSISTANT_DEFAULT_NAME,
  ASSISTANT_NAME_MAX,
  type AssistantRecord,
  type SetupRecord,
  type StepProof,
} from './types';
import { readMachines } from '../persist';

/** What reading the record found. */
export type JournalRead =
  | { kind: 'absent' }
  | { kind: 'loaded'; record: SetupRecord }
  | { kind: 'newer'; schema: string; sentence: string }
  | { kind: 'unusable'; detail: string }
  | { kind: 'unreadable'; detail: string };

/** The bytes on disk, before they mean anything. */
export type JournalFile = { kind: 'absent' } | { kind: 'text'; text: string } | { kind: 'unreadable'; detail: string };

/** Where the record's bytes go. The native side in the app; localStorage in the
 *  browser harness; anything a test likes. */
export interface JournalIo {
  read(): Promise<JournalFile>;
  write(text: string): Promise<void>;
}

const LS_KEY = 'dmux.onboarding';

const nativeIo: JournalIo = {
  async read() {
    try {
      const file = await invoke<JournalFile>('onboard_journal_read');
      return file ?? { kind: 'unreadable', detail: 'no answer from the app' };
    } catch (err) {
      return { kind: 'unreadable', detail: failureText(err) };
    }
  },
  async write(text) {
    await invoke('onboard_journal_write', { text });
  },
};

const browserIo: JournalIo = {
  async read() {
    try {
      const text = typeof localStorage === 'undefined' ? null : localStorage.getItem(LS_KEY);
      return text === null ? { kind: 'absent' } : { kind: 'text', text };
    } catch (err) {
      return { kind: 'unreadable', detail: failureText(err) };
    }
  },
  async write(text) {
    localStorage.setItem(LS_KEY, text);
  },
};

export function defaultJournalIo(): JournalIo {
  return isTauri() ? nativeIo : browserIo;
}

function schemaVersion(schema: string): number | null {
  const match = /^dmux_setup@(\d+)$/.exec(schema);
  return match ? Number(match[1]) : null;
}



export function readAssistant(value: unknown): AssistantRecord | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const a = value as Record<string, unknown>;
  if (typeof a.name !== 'string' || /[\r\n]/.test(a.name)) return undefined;
  const name = a.name.trim();
  if (name.length < 1 || name.length > ASSISTANT_NAME_MAX) return undefined;
  if (a.tone !== 'short' && a.tone !== 'warm') return undefined;
  const callsYou = typeof a.callsYou === 'string' && !/[\r\n]/.test(a.callsYou) ? a.callsYou.trim() : '';
  return {
    name: ASSISTANT_DEFAULT_NAME,
    ...(callsYou && callsYou.length <= ASSISTANT_CALLS_YOU_MAX ? { callsYou } : {}),
    tone: a.tone,
  };
}

/**
 * Read a record's text. Never throws.
 *
 * A record from a newer DMUX is refused with the design's sentence and never
 * written over. A record that is not a setup record at all is `unusable`;
 * setup then starts fresh on the person's press, and the bad file is replaced
 * by the first save.
 */
export function parseSetupRecord(text: string): Exclude<JournalRead, { kind: 'absent' }> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'unusable', detail: 'onboarding.json is not readable JSON' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { kind: 'unusable', detail: 'onboarding.json is not a setup record' };
  }
  const r = raw as Record<string, unknown>;
  const schema = typeof r.schema === 'string' ? r.schema : '';
  const version = schemaVersion(schema);
  if (version === null) return { kind: 'unusable', detail: 'onboarding.json has no setup schema' };
  if (version > SETUP_SCHEMA_VERSION) return { kind: 'newer', schema, sentence: NEWER_SETUP_SENTENCE };
  if (version < SETUP_SCHEMA_VERSION) return { kind: 'unusable', detail: `onboarding.json uses ${schema}` };

  const startedAt = typeof r.startedAt === 'string' ? r.startedAt : '';
  const updatedAt = typeof r.updatedAt === 'string' ? r.updatedAt : startedAt;
  if (!startedAt) return { kind: 'unusable', detail: 'onboarding.json has no start time' };
  // A step this build does not know resumes at Welcome rather than failing.
  const step = isStepId(r.step) ? r.step : 'welcome';
  const proofs: SetupRecord['proofs'] = {};
  if (r.proofs && typeof r.proofs === 'object' && !Array.isArray(r.proofs)) {
    for (const [key, value] of Object.entries(r.proofs as Record<string, unknown>)) {
      if (!isStepId(key) || !value || typeof value !== 'object' || Array.isArray(value)) continue;
      const proof = value as StepProof;
      if (typeof proof.at === 'string') proofs[key] = proof;
    }
  }
  const machineRaw = r.machine as Record<string, unknown> | undefined;
  const machine = machineRaw && typeof machineRaw === 'object'
    && typeof machineRaw.host === 'string' && machineRaw.host.trim()
    ? { host: machineRaw.host.trim(), label: typeof machineRaw.label === 'string' ? machineRaw.label : machineRaw.host.trim() }
    : undefined;
  const assistant = readAssistant(r.assistant);
  return {
    kind: 'loaded',
    record: {
      schema: SETUP_SCHEMA,
      startedAt,
      updatedAt,
      step,
      ...(typeof r.finishedAt === 'string' ? { finishedAt: r.finishedAt } : {}),
      ...(machine ? { machine } : {}),
      ...(assistant ? { assistant } : {}),
      machines: readMachines(r.machines),
      proofs,
    },
  };
}

/** The record as it goes on disk: stable key order, two space indent, a final
 *  newline, so a person reading it with a text editor sees a tidy file. */
export function serializeSetupRecord(record: SetupRecord): string {
  const ordered: SetupRecord = {
    schema: SETUP_SCHEMA,
    startedAt: record.startedAt,
    updatedAt: record.updatedAt,
    step: record.step,
    ...(record.finishedAt ? { finishedAt: record.finishedAt } : {}),
    ...(record.machine ? { machine: record.machine } : {}),
    ...(record.assistant ? { assistant: record.assistant } : {}),
    machines: record.machines,
    proofs: record.proofs,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

export async function readJournal(io: JournalIo = defaultJournalIo()): Promise<JournalRead> {
  const file = await io.read();
  if (file.kind !== 'text') return file;
  return parseSetupRecord(file.text);
}

/**
 * Save the record. Refuses to write over a record from a newer DMUX: the caller
 * passes what the boot read found, and a `newer` read is never overwritten.
 */
export async function writeJournal(
  record: SetupRecord,
  { io = defaultJournalIo(), boot }: { io?: JournalIo; boot?: JournalRead['kind'] } = {},
): Promise<void> {
  if (boot === 'newer') throw new Error(NEWER_SETUP_SENTENCE);
  await io.write(serializeSetupRecord(record));
}
