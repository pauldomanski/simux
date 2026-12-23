


import { catalogModel } from './modelCatalog';



const MODEL_WORDS: ReadonlyMap<string, string> = new Map([
  ['opus5.5', 'claude-opus-5-5'], ['opus-5.5', 'claude-opus-5-5'], ['opus-5-5', 'claude-opus-5-5'],
  ['opus55', 'claude-opus-5-5'], ['claude-opus-5-5', 'claude-opus-5-5'],
  ['fable', 'fable'], ['fable5', 'fable'], ['fable-5', 'fable'],
  ['opus', 'opus'], ['opus5', 'opus'], ['opus-5', 'opus'],
  ['sonnet', 'sonnet'], ['sonnet5', 'sonnet'], ['sonnet-5', 'sonnet'],
  ['haiku', 'haiku'], ['haiku4.5', 'haiku'], ['haiku-4-5', 'haiku'], ['haiku45', 'haiku'],
  ['default', 'default'],
]);

/** Operator vocabulary to the CLI's own level array, re-measured 2026-08-24
 *  on 2.1.241 (see the header). The menu's `Extra High` (typed `extra`) and the statusline's
 *  `x-hi` both land on the vendor's `xhigh`; the short forms are the
 *  statusline's own printed tokens, accepted so the word an operator READS
 *  off the bar is a word he can type back.
 *
 *  `auto` IS NOT HERE, and its absence is a decision rather than an
 *  oversight: see {@link AUTO_REFUSAL}. It is still a word the CHAT grammar
 *  takes, because a thread's refusal of it is a different sentence about a
 *  different act (see {@link parseModelCommand}'s surface). */
const EFFORT_WORDS: ReadonlyMap<string, string> = new Map([
  ['low', 'low'], ['lo', 'low'],
  ['medium', 'medium'], ['med', 'medium'],
  ['high', 'high'], ['hi', 'high'],
  ['xhigh', 'xhigh'], ['extra', 'xhigh'], ['x-hi', 'xhigh'], ['xhi', 'xhigh'],
  ['max', 'max'],
  ['ultracode', 'ultracode'],
]);



export const SESSION_ONLY_EFFORTS: ReadonlySet<string> = new Set(['max', 'ultracode']);



const MODEL_REFUSAL = (word: string): string =>
  `"${word}" is not a model this app can pick. Use fable, opus, sonnet, haiku, or default.`;
const EFFORT_REFUSAL = (word: string): string =>
  `"${word}" is not an effort level. Use low, medium, high, extra, max, or ultracode.`;



const AUTO_REFUSAL =
  '"auto" clears the level saved in the config dir\'s settings.json, which headroom reads at '
  + 'launch for every lane on that config dir, so this app will not send it. Pick a level from '
  + 'the band instead.';

/** WHICH SURFACE TYPED THE LINE, and it changes exactly one word's answer.
 *
 *  A LANE refuses `auto` on every door, effort-only and combined alike, with
 *  {@link AUTO_REFUSAL}: it is on neither of the CLI's own ladders, so the
 *  picker this app drives has no rung to walk to, and what the word does is
 *  DELETE the config dir's stored level. Nothing passes through to the CLI as
 *  text any more, so there is no longer a door where the operator's own Enter
 *  does the write for us.
 *
 *  A THREAD has no lane and no seat file: its effort is a field on a binding
 *  the seat adapter turns into a launch flag, and `auto` is simply not one of
 *  the five levels that flag takes. Answering a thread with the lane's
 *  sentence names a surface it does not have, which is the wrong-subject
 *  defect this repo keeps finding, so the chat's own refusal in {@link
 *  chatModelCommand} stays the one a thread hears. The word therefore PARSES
 *  on a thread and is refused there, one line further on. */
export type CommandSurface = 'lane' | 'chat';

/** A parsed typed command: at least one of the two fields is set, and each
 *  carries the CLI's own word, translation already done. */
export interface TypedModelCommand {
  kind: 'command';
  /** The picker word to arrive at, or null when only the effort was asked. */
  model: string | null;
  /** The CLI's level word, or null when only the model was asked. */
  effort: string | null;
}

/** A line that IS a command but names something the app cannot do. The
 *  sentence is the operator-facing refusal, ready for the fault channel; the
 *  draft must be left standing so he can edit it. */
export interface RefusedModelCommand {
  kind: 'refused';
  sentence: string;
}

export type ModelCommandRead = TypedModelCommand | RefusedModelCommand;

/** One typed level word to the CLI's own word, or the refusal it earns.
 *  `auto` is separated from the rest so every door answers it the same way
 *  rather than with the ladder's sentence: on a lane it names a rung the
 *  picker does not have, and on a chat it names a launch level the flag does
 *  not take. EVERY LANE DOOR REACHES HERE now, the effort-only line included:
 *  the app intercepts all of them and drives the pick itself, so there is no
 *  surface left where a word is relayed to the CLI as text. Which way a
 *  refusal reads belongs to the SURFACE: see {@link CommandSurface}. */
function effortWord(raw: string, surface: CommandSurface): string | RefusedModelCommand {
  const word = raw.toLowerCase();
  if (word === 'auto') {
    return surface === 'chat' ? 'auto' : { kind: 'refused', sentence: AUTO_REFUSAL };
  }
  const mapped = EFFORT_WORDS.get(word);
  return mapped ?? { kind: 'refused', sentence: EFFORT_REFUSAL(raw) };
}

/**
 * Read one composer line as a typed model command.
 *
 * Null means "not this app's command": prose, some other slash command, or
 * the bare `/model` and `/effort` that belong to the CLI. The caller passes
 * the Enter through untouched on null and spends it on anything else.
 *
 * The surface defaults to the LANE, because the lane's key handler is the
 * older caller and the one whose refusals name a lane. A thread passes
 * `'chat'` and takes its refusals from {@link chatModelCommand}.
 */
export function parseModelCommand(
  line: string,
  surface: CommandSurface = 'lane',
  host: string | null = null,
): ModelCommandRead | null {
  const trimmed = line.trim();
  const tokens = trimmed.split(/\s+/).filter((t) => t !== '');
  if (tokens.length === 0) return null;
  const head = tokens[0].toLowerCase();
  if (head === '/effort') {
    if (tokens.length === 1) return null;
    

    /* One word only, on either surface. A second word is not silently
     * dropped, because a spent Enter that ignored half the line would teach
     * that the half means nothing. */
    if (tokens.length > 2) {
      return { kind: 'refused', sentence: EFFORT_REFUSAL(tokens.slice(1).join(' ')) };
    }
    const effort = effortWord(tokens[1], surface);
    if (typeof effort !== 'string') return effort;
    return { kind: 'command', model: null, effort };
  }
  if (head !== '/model') return null;
  if (tokens.length === 1) return null;
  let model: string | null = null;
  let effort: string | null = null;
  for (let i = 1; i < tokens.length; i += 1) {
    const raw = tokens[i];
    const word = raw.toLowerCase();
    if (word === '--effort' || word === '-e') {
      const next = tokens[i + 1];
      if (!next) return { kind: 'refused', sentence: EFFORT_REFUSAL('nothing') };
      const mapped = effortWord(next, surface);
      if (typeof mapped !== 'string') return mapped;
      effort = mapped;
      i += 1;
      continue;
    }
    /* A MODEL THE HOST'S OWN LIST NAMES (lib/modelCatalog; the owner, 11 Nov 2026: a new model is usable the moment a
     * server lists it): its exact id, or its display name in one or two words (`/model opus 6`), reads as that id.
     * Only on a lane whose host the caller names, and the table above wins where both know a word. With no list on
     * the host this is never reached and the grammar is exactly as it was. */
    if (model === null && host !== null && !MODEL_WORDS.has(word)) {
      const two = tokens[i + 1] === undefined ? null : catalogModel(host, `${raw} ${tokens[i + 1]}`);
      const one = two === null ? catalogModel(host, raw) : null;
      const listed = two ?? one;
      if (listed !== null && listed.id !== null) {
        model = listed.id;
        if (two !== null) i += 1;
        continue;
      }
    }
    if (model === null && MODEL_WORDS.has(word)) {
      /* THE NAME AS THE BAND DRAWS IT, two words: `/model opus 5.5`. The
       * family word and a version after it join when the joined word is in
       * the table, so the version is never read as an effort level and
       * refused, and `opus` alone never stands in for the 5.5 he typed. */
      const joined = `${word}${(tokens[i + 1] ?? '').toLowerCase()}`;
      if (/^\d+(?:\.\d+)*$/.test(tokens[i + 1] ?? '') && MODEL_WORDS.has(joined)) {
        model = MODEL_WORDS.get(joined) ?? null;
        i += 1;
        continue;
      }
      /* `/model opus 6` on a host whose list names Opus 6: the family word and the version name that model. */
      const named = host !== null && /^\d+(?:\.\d+)*$/.test(tokens[i + 1] ?? '')
        ? catalogModel(host, `${raw} ${tokens[i + 1]}`) : null;
      if (named !== null && named.id !== null) {
        model = named.id;
        i += 1;
        continue;
      }
      model = MODEL_WORDS.get(word) ?? null;
      continue;
    }
    /* A bare word after the model reads as an effort level, so `/model fable
     * extra` works the way it sounds. Before a model word it is judged as a
     * model first, so the refusal names the right list. It goes through the
     * same reader as the flag form, so `/model fable auto` earns the auto
     * sentence rather than the ladder's: one word, one answer, whichever
     * door it came through. */
    if (model !== null && effort === null) {
      const mapped = effortWord(raw, surface);
      if (typeof mapped === 'string') { effort = mapped; continue; }
      return mapped;
    }
    return model === null
      ? { kind: 'refused', sentence: MODEL_REFUSAL(raw) }
      : { kind: 'refused', sentence: EFFORT_REFUSAL(raw) };
  }
  if (model === null && effort === null) return null;
  return { kind: 'command', model, effort };
}

/** The chat thread's reading of a parsed command: the next binding, or the
 *  refusal the composer shows. Pure, so the mapping is a fact a test can pin
 *  without rendering the composer.
 *
 *  Two words the LANE grammar accepts have no chat meaning and refuse here
 *  with their own sentences: `default` names the seat CLI's own default row,
 *  and a thread binds a model by name; `ultracode` and `auto` are console
 *  levels the seat adapter's ladder does not carry (SEAT_EFFORT_LEVELS, read
 *  off `claude --help` 2.1.241, is low through max). */
export function chatModelCommand<B extends { model: string; effort?: string }>(
  cmd: TypedModelCommand,
  binding: B,
): { kind: 'bind'; next: B } | RefusedModelCommand {
  if (cmd.model === 'default') {
    return {
      kind: 'refused',
      sentence: 'A chat thread binds a model by name. Use fable, opus, sonnet, or haiku.',
    };
  }
  if (cmd.effort === 'ultracode' || cmd.effort === 'auto') {
    return {
      kind: 'refused',
      sentence: `"${cmd.effort}" is a console effort. A chat thread takes low, medium, high, extra, or max.`,
    };
  }
  return {
    kind: 'bind',
    next: {
      ...binding,
      ...(cmd.model !== null ? { model: cmd.model } : {}),
      ...(cmd.effort !== null ? { effort: cmd.effort } : {}),
    },
  };
}
