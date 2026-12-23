/* DOES A LANE'S READING NAME A MODEL? The model menu's check for which row is the lane's own.
 *
 * ALL MACS: pure words from the dock's own reading; nothing of the machine. */
import { catalogModel } from './modelCatalog';
import { readClaudeModel, sameClaudeModel } from './modelName';

/** The display name a lane's reading carries, with the harness clause after it dropped: `Opus 6 (1M context)` reads
 *  `opus 6`. */
const readingName = (reading: string): string => reading.trim().replace(/\s+\(.*$/u, '').toLowerCase();

/** Does the lane's reading name the picked wire? A wire the Claude reader can read is compared by family and whole
 *  version (lib/modelName); a listed id it cannot read (`claude-opus-6-preview`) by the host list's display name;
 *  anything else keeps the dock's old prefix test. */
export function readingNamesPick(reading: string | null | undefined, word: string, host: string): boolean {
  if (readClaudeModel(word) !== null) return sameClaudeModel(reading, word);
  const text = (reading ?? '').trim();
  const listed = catalogModel(host, word);
  if (listed !== null && text !== '' && readingName(text) === listed.name.toLowerCase()) return true;
  return text.toLowerCase().startsWith(word.trim().toLowerCase());
}

