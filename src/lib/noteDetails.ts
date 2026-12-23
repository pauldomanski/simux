

import { answerHeader, unquoteScalar } from './answerHeader';

/** One fact a step needs, as the note states it. */
export interface NoteDetail {
  /** What the fact is, as the lane named it: "Email", "TikTok password". */
  label: string;
  /** `value`: words he types or pastes. `vault`: the name of the 1Password item that holds a secret. */
  kind: 'value' | 'vault';
  /** The value as written, or the item's name: exactly what the row's Copy key copies. */
  text: string;
}

/** A row's own `key: value` line, its key a plain name; the value may be quoted. */
const ROW_FIELD = /^([A-Za-z_][A-Za-z0-9_]*):(?:\s+(.*?))?\s*$/;
/** The line that opens a row: a dash at some indent, then the row's first field or nothing. */
const ROW_START = /^\s+-(?:\s+(.*))?$/;

/** The note's own `details:` list, one row per fact in the order filed, or an empty list when it carries none. */
export function noteDetails(text: string | null | undefined): NoteDetail[] {
  if (typeof text !== 'string' || text === '') return [];
  const lines = answerHeader(text).split('\n');
  const at = lines.findIndex((line) => line.trimEnd() === 'details:');
  if (at < 0) return [];
  const rows: Map<string, string>[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === '') continue;
    /* A line at column zero is the next key of the header: the list has ended. */
    if (!/^\s/.test(line)) break;
    const start = ROW_START.exec(line);
    if (start !== null) rows.push(new Map());
    const row = rows[rows.length - 1];
    if (row === undefined) continue;
    const field = ROW_FIELD.exec((start === null ? line : start[1] ?? '').trim());
    if (field === null) continue;
    row.set(field[1]!, unquoteScalar(field[2] ?? '').trim());
  }
  const details: NoteDetail[] = [];
  for (const row of rows) {
    const label = row.get('label') ?? '';
    const vault = row.get('vault') ?? '';
    const value = row.get('value') ?? '';
    if (label === '') continue;
    if (vault !== '') details.push({ label, kind: 'vault', text: vault });
    else if (value !== '') details.push({ label, kind: 'value', text: value });
  }
  return details;
}
