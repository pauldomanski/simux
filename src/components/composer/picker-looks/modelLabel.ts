

import { readClaudeModel, sameClaudeModel } from '../../../lib/modelName';

/** The model as the effort head draws it: the drawn name, and the version beside it where the row gives one. */
export interface ModelLabel {
  name: string;
  version: string | null;
  /** The two together, for the head's data attribute and a sentence. */
  full: string;
}

/** The fields of a menu row this reads. Both families' rows carry them; only a Claude row may carry `spoken`. */
interface LabelRow {
  wire: string;
  name: string;
  console?: string;
  spoken?: string;
}

const VERSION = /^\d+(?:\.\d+)*$/;

/** The version token a row's own words end on (`Opus 5.5` gives 5.5, `fable 5` gives 5), or null. */
function versionOf(words: string | undefined): string | null {
  const last = (words ?? '').trim().split(/\s+/).pop() ?? '';
  return VERSION.test(last) ? last : null;
}

/** The current model's label for the effort head, or null when no row is the lane's. */
export function effortModelLabel(
  family: 'claude' | 'codex',
  currentModel: string | null,
  rows: readonly LabelRow[],
): ModelLabel | null {
  const word = (currentModel ?? '').trim().toLowerCase();
  if (word === '') return null;
  const row = rows.find((m) => (family === 'claude'
    ? sameClaudeModel(currentModel, m.wire)
    : word === m.console || word === m.wire));
  if (!row) return null;
  if (family === 'codex') return { name: row.name, version: null, full: row.name };
  

  const alias = readClaudeModel(row.wire)?.version === null;
  const version = (alias ? readClaudeModel(currentModel)?.version ?? null : null)
    ?? versionOf(row.spoken) ?? versionOf(row.console);
  return { name: row.name, version, full: version ? `${row.name} ${version}` : row.name };
}
