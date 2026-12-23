/** Validation shared by the status bar model command and its Rust boundary. */
import { catalogModel, hostTakesModelIds } from './modelCatalog';

export const MODEL_PIN_WORDS: readonly string[] = ['fable', 'opus', 'sonnet', 'haiku'];

export function modelPinWordAllowed(word: string): boolean {
  return MODEL_PIN_WORDS.includes(word.trim().toLowerCase());
}



const PIN_WORD_FOR_ID: Readonly<Record<string, string>> = Object.freeze({
  'claude-opus-5-5': 'opus',
});

/** The word the estate's lane pin takes for a menu wire id: the family word
 *  as is, the table's word for an explicit id it names, or null. */
export function lanePinWord(wire: string): string | null {
  const word = wire.trim().toLowerCase();
  if (modelPinWordAllowed(word)) return word;
  return PIN_WORD_FOR_ID[word] ?? null;
}

/* ---- AN EXPLICIT ID, WHERE THE HOST'S SWITCH TAKES ONE (the owner, 11 Nov 2026: a new model is pickable the moment a
 * server lists it; Operations' ruling of 07:07Z: the switch takes an explicit id its list file names, and says so by
 * the word `ids-1`) ----
 *
 * A pick on a host whose list (lib/modelCatalog) names the id AND whose switch takes ids sends the id itself, the Opus
 * row's `claude-opus-5-5` included, so no row there depends on an alias moving under it. On any other host the
 * table above still decides: a family word as is, the table's word for an id it names, and for any other id a
 * refusal in one plain sentence naming the model, before anything reaches the host. The shape check (a letter, then
 * `a-z 0-9 . -`, at most 48) is here and again in Rust (`model_id_allowed`), which is the last guard. */

/** The sentence a pick earns on a host that cannot switch a lane to a listed model. */
export const MODEL_ID_SWITCH_MISSING_FOR = (name: string): string => `This server cannot switch a lane to ${name} yet.`;

/** Rust's own words for the far side's refusal of an id (exit 7, `MODEL_ID_SWITCH_MISSING` in crates/dmux-pty). */
export const MODEL_ID_SWITCH_MISSING = 'This server cannot switch a lane to that model yet.';

/** The shape an explicit id must have to reach a host at all. */
export function modelIdShaped(id: string): boolean {
  return /^[a-z][a-z0-9.-]{0,47}$/.test(id) && !modelPinWordAllowed(id);
}

export type LanePick = { kind: 'send'; word: string } | { kind: 'refused'; detail: string | null };

/** What a lane pick of this menu wire sends on this host: the word, or why not (null when the wire names nothing
 *  this app knows, which the caller says in its own sentence). */
export function lanePickFor(wire: string, host: string): LanePick {
  const word = wire.trim().toLowerCase();
  if (modelPinWordAllowed(word)) return { kind: 'send', word };
  const listed = catalogModel(host, word);
  const listedId = listed !== null && listed.id === word ? listed : null;
  if (listedId !== null && hostTakesModelIds(host) && modelIdShaped(word)) return { kind: 'send', word };
  const pinned = PIN_WORD_FOR_ID[word];
  if (pinned !== undefined) return { kind: 'send', word: pinned };
  return { kind: 'refused', detail: listedId === null ? null : MODEL_ID_SWITCH_MISSING_FOR(listedId.name) };
}

export function agentIdPinnable(agentId: string): boolean {
  return /^[A-Za-z0-9_-]{1,40}$/.test(agentId.trim());
}
