/* THE MODELS A HOST OFFERS, LEARNT AT RUN TIME (the owner, 11 Nov 2026: "Meters and models are changing all the
 * time. It needs to be instantly adaptable. The second I send you that a new model is out, the whole of SIMUX should
 * immediately shift and show me ... the new model options, everything.").
 *
 * WHERE IT COMES FROM. A host may keep one small list file, `~/.dmux/estate/model-list.conf` (the estate's steward
 * owns it there), one row per model, `id|family|display|added`, and an optional `switch=<word>` line naming what its
 * lane switch takes. The lane read the dock already makes every twenty seconds carries it (`MF`, `ML`, `MS`, read
 * by lib/backgroundRead; crates/dmux-pty/src/lane_background.rs prints them): no new command, no new timer. So a row
 * added to that file is a model the app can name, draw and pick on the next read, with no app build.
 *
 * THREE STATES PER HOST, kept in memory only (a list from before a restart could be out of date, and the next read
 * brings it back within twenty seconds):
 *   - absent: the host has no list file, which is every customer's host and the state before any read. Every
 *     surface then behaves exactly as it did before this file existed;
 *   - found: the rows that passed both sides' checks, and whether the host's switch takes an explicit id;
 *   - unreadable: the file is there and could not be read; surfaces treat it as absent and keep the reason.
 * A read that brought no block at all (an older far side, a failed ssh, a refused read) changes nothing.
 *
 * TWO HOSTS NEVER MIX: the host is the dock's own string for the machine and is only ever compared with itself.
 *
 * THE LIST IS MERGED WITH WHAT IS RUNNING THERE (lib/seenModels): a listed model a lane on the host is running is
 * marked so, and a model a lane is running that the list does not name is kept beside it, unpickable, because its
 * exact id is not known and an id is never guessed.
 *
 * NEVER THROWS: a reading this file cannot use leaves the host as it was.
 *
 * ALL MACS: no path, account, port, zone or machine is named here; the host is the caller's string; nothing is read
 * from this Mac. A customer's host has no list file, so the app there is exactly today's. */
import { create } from 'zustand';
import type { BackgroundRead, BgModelListRow } from './backgroundTypes';
import { modelDisplayName, readClaudeModel } from './modelName';
import { seenModelsOn } from './seenModels';

/** The word a host's switch prints for `--model-pick --version`, and carries in its list's `switch=` line, once it
 *  takes an explicit model id the list names (Operations' ruling, 11 Nov 2026 07:07Z). */
export const MODEL_SWITCH_IDS_WORD = 'ids-1';

export type ModelCatalogState =
  | { kind: 'absent' }
  | { kind: 'found'; rows: readonly BgModelListRow[]; takesIds: boolean; mtime: number }
  | { kind: 'unreadable'; reason: string };

/** One model of a host's catalog, as a surface draws it. */
export interface CatalogModel {
  /** The exact id a pick sends, or null for a model only seen running, whose id is not known. */
  id: string | null;
  family: string;
  /** The one name rule's name (lib/modelName): the list's display name, else read off the id. */
  name: string;
  /** The whole version the name or id carries, or null. */
  version: string | null;
  added: string | null;
  /** On the host's list, so a pick may send it. */
  listed: boolean;
  /** A live lane on this host printed this family and version in its status line. */
  running: boolean;
}

interface CatalogStore { hosts: Readonly<Record<string, ModelCatalogState>> }

const ABSENT: ModelCatalogState = Object.freeze({ kind: 'absent' });

/** The store, so a surface redraws the moment a host's list arrives or changes. */
export const useModelCatalog = create<CatalogStore>(() => ({ hosts: {} }));

function sameState(a: ModelCatalogState | undefined, b: ModelCatalogState): boolean {
  if (a === undefined) return b.kind === 'absent';
  if (a.kind !== b.kind) return false;
  if (a.kind === 'unreadable' && b.kind === 'unreadable') return a.reason === b.reason;
  if (a.kind === 'found' && b.kind === 'found') {
    return a.takesIds === b.takesIds && JSON.stringify(a.rows) === JSON.stringify(b.rows);
  }
  return true;
}

/** What one lane read says about its host's list, or null when it says nothing (no block, an absent block, an empty
 *  one). */
export function catalogStateOf(read: BackgroundRead | undefined | null): ModelCatalogState | null {
  if (read === undefined || read === null || read.kind !== 'block' || read.version === null) return null;
  const list = read.modelList ?? null;
  if (list !== null) {
    return { kind: 'found', rows: list.rows, takesIds: list.switchWord === MODEL_SWITCH_IDS_WORD, mtime: list.mtime };
  }
  const fault = read.absences.find((a) => a.tag === 'ML' || a.tag === 'MF');
  return fault === undefined ? ABSENT : { kind: 'unreadable', reason: fault.reason };
}

/** Take one lane read's word on its host's list. Never throws; a read that says nothing changes nothing. */
export function noteModelCatalog(host: string, read: BackgroundRead | undefined | null): void {
  try {
    const next = catalogStateOf(read);
    if (next === null) return;
    const hosts = useModelCatalog.getState().hosts;
    if (sameState(hosts[host], next)) return;
    useModelCatalog.setState({ hosts: { ...hosts, [host]: next } });
  } catch {
    /* A reading this file cannot use leaves the host as it was. */
  }
}

/** The host's catalog state; absent for a host no read has spoken for. */
export function modelCatalogOf(host = ''): ModelCatalogState {
  return useModelCatalog.getState().hosts[host] ?? ABSENT;
}

/** True only for a host whose list says its switch takes an explicit model id. */
export function hostTakesModelIds(host = ''): boolean {
  const state = modelCatalogOf(host);
  return state.kind === 'found' && state.takesIds;
}

const versionOf = (id: string, name: string): string | null =>
  readClaudeModel(id)?.version ?? readClaudeModel(name)?.version ?? null;

/** The host's models: its list's rows in the list's order, each marked when a lane there runs it, then the models a
 *  lane there runs that the list does not name (unpickable). Empty for a host with no readable list. */
export function catalogModels(host = '', state: ModelCatalogState = modelCatalogOf(host)): CatalogModel[] {
  if (state.kind !== 'found') return [];
  const seen = seenModelsOn(host);
  const out: CatalogModel[] = state.rows.map((row) => {
    const name = modelDisplayName(row.id, row.display);
    const version = versionOf(row.id, name);
    return {
      id: row.id, family: row.family, name, version, added: row.added, listed: true,
      running: seen.some((s) => s.family === row.family && s.version === version),
    };
  });
  for (const s of seen) {
    if (out.some((m) => m.family === s.family && m.version === s.version)) continue;
    out.push({
      id: null, family: s.family, name: `${s.family.charAt(0).toUpperCase()}${s.family.slice(1)} ${s.version}`,
      version: s.version, added: null, listed: false, running: true,
    });
  }
  return out;
}

/** The listed model a word names on this host: its exact id, or its display name in any case. Null for anything
 *  else, and always null on a host with no readable list. */
export function catalogModel(host: string, word: string | null | undefined): CatalogModel | null {
  const w = (word ?? '').trim().toLowerCase();
  if (w === '') return null;
  return catalogModels(host).find((m) => m.listed && (m.id === w || m.name.toLowerCase() === w)) ?? null;
}

/** Forget every host, for a test. */
export function resetModelCatalogForTest(): void {
  useModelCatalog.setState({ hosts: {} });
}
