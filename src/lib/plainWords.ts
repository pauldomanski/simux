


/** The separators a machine name is built out of. A colon joins a plugin to
 *  its skill, a dot joins a name to its domain, and both read as a space. */
const NAME_SEPARATORS = /[-_:.]+/g;

/**
 * ONE NAME, READ AS WORDS. `skill-creator` is a thing with a name, and the
 * name is two words that were joined for a filesystem's benefit rather than
 * for a reader's.
 *
 * Whitespace collapses too, so a name that arrived padded or double spaced
 * comes back as one clean run of words.
 */
export function nameWords(name: string): string {
  return name.replace(NAME_SEPARATORS, ' ').replace(/\s+/g, ' ').trim();
}



export function fileName(path: string): string {
  const name = path.split('/').filter(Boolean).pop() ?? '';
  if (name === '') return '';
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  /* The upload stamp: whole seconds, which is ten digits for the next two
   * centuries, and never a leading part of a name anyone typed. */
  const unstamped = stem.replace(/^\d{9,}-/, '');
  /* The tail a screenshot namer adds: eight or more hex characters, upper
   * case, with nothing after it. A word is not a hash even when its letters
   * are all in the first six of the alphabet, so the run must carry a digit. */
  const unhashed = unstamped.replace(/[-_](?=[0-9A-F]{8,}$)(?=[0-9A-F]*\d)[0-9A-F]{8,}$/, '');
  const kept = unhashed === '' ? stem : unhashed;
  return kept === '' ? name : `${kept}${ext}`;
}

/** The shapes that say a string was written for a machine rather than for a
 *  person. Each one is a class the critic caught or a class beside it.
 *
 *  They are tested against the RAW string, before any separator is opened: a
 *  `--flag` whose dashes had already become spaces is indistinguishable from
 *  two ordinary words, which is exactly how a flag would get through. */
const MACHINE_SHAPES: RegExp[] = [
  /[/\\]/,                       // a path, or a Windows one
  /https?:|[a-z]+:\/\//i,        // a URL, or any scheme
  /[|&;$><(){}[\]*`"]/,          // a shell line, a glob, a quoted argument
  /'(?![a-z])|(?<![a-z])'/i,      
  /(^|\s)--?[a-z]/i,             // a flag
  /=/,                           // an assignment or a query string
  /\.[a-z0-9]{1,5}(\s|$)/i,      // a file extension, so a bare filename refuses
  /[a-z][A-Z]/,                  // camelCase, which is always an identifier
  /\d{4,}/,                      // a stamp, an id, a port
  /[–—]/,                        // an em or en dash: canon 17a
];



const TOOL_WORDS = new Set([
  'npm', 'npx', 'node', 'yarn', 'pnpm', 'deno', 'bun',
  'git', 'gh', 'cargo', 'rustc', 'cmake',
  'vitest', 'jest', 'mocha', 'eslint', 'tsc', 'prettier', 'vite', 'webpack',
  'python', 'python3', 'pip', 'poetry', 'ruby', 'gem', 'php', 'composer',
  'docker', 'kubectl', 'terraform', 'ansible',
  'ssh', 'scp', 'rsync', 'curl', 'wget',
  'grep', 'rg', 'sed', 'awk', 'jq', 'xargs', 'tar', 'unzip',
  'ls', 'cd', 'cat', 'rm', 'mv', 'cp', 'mkdir', 'chmod', 'chown', 'ln',
  'bash', 'sh', 'zsh', 'fish', 'tmux', 'systemctl', 'cron',
  'claude', 'codex', 'ffmpeg', 'sqlite3', 'psql',
]);



export function isPlainWords(text: string): boolean {
  const said = text.trim();
  if (said === '') return false;
  if (MACHINE_SHAPES.some((shape) => shape.test(said))) return false;
  const words = said.split(/\s+/).filter((word) => /[a-z]/i.test(word));
  if (words.length < 2) return false;
  const bare = (word: string): string => word.toLowerCase().replace(/[^a-z0-9]/g, '');
  return !words.some((word) => TOOL_WORDS.has(bare(word)));
}

/**
 * ONE NAME A MACHINE GAVE SOMETHING, read as words, or nothing.
 *
 * `general-purpose`, `skill-creator` and `ui-ux-pro-max:banner-design` are all
 * names of real things, and a reader is better off knowing which thing than
 * being told `a worker`. They are not sentences, so {@link plainSentence}
 * rightly refuses them; this is the narrower door they come through, and it
 * takes nothing but letters, digits and the separators a name is built from.
 * A path, a flag, a camelCase identifier and anything with punctuation in it
 * are refused here as well.
 */
export function plainName(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null;
  const said = text.trim();
  if (said === '' || said.length > 60) return null;
  if (!/^[A-Za-z0-9 _:.-]+$/.test(said)) return null;
  if (/[a-z][A-Z]/.test(said)) return null;
  if (/\d{4,}/.test(said)) return null;
  if (!/[a-z]/i.test(said)) return null;
  const words = nameWords(said);
  return words === '' ? null : words;
}

/**
 * ONE SENTENCE THE SEAT WROTE, in his register, or nothing.
 *
 * The separators open after the refusal and not before, so a flag or an
 * extension is judged as the machine token it is rather than as the two
 * innocent words it would become. The first letter is raised because a row is
 * a sentence, and a trailing full stop goes because a timeline row is a line
 * and not a paragraph.
 */
export function plainSentence(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null;
  const said = text.trim().replace(/\s+/g, ' ');
  if (!isPlainWords(said)) return null;
  const words = nameWords(said).replace(/\.$/, '');
  if (words === '') return null;
  return words.charAt(0).toUpperCase() + words.slice(1);
}



const PRESENT: Readonly<Record<string, string>> = Object.fromEntries([
  ...['add', 'answer', 'apply', 'ask', 'build', 'carry', 'check', 'clean', 'clear', 'collect', 'confirm', 'copy', 'count',
    'draft', 'draw', 'dump', 'fetch', 'fill', 'find', 'finish', 'fix', 'follow', 'gather', 'group', 'inspect', 'install',
    'join', 'keep', 'land', 'launch', 'list', 'load', 'look', 'mark', 'merge', 'open', 'pass', 'pick', 'play', 'point',
    'poll', 'press', 'print', 'pull', 'push', 'read', 'rebuild', 'record', 'refresh', 'render', 'renew', 'repair', 'reply',
    'report', 'reset', 'restart', 'review', 'search', 'send', 'show', 'sort', 'split', 'start', 'switch',
    'tell', 'test', 'try', 'turn', 'undo', 'update', 'verify', 'view', 'wait', 'walk', 'watch', 'mail', 'post',
    'shoot', 'sweep', 'track', 'warn', 'work', 'help', 'hold', 'edit', 'visit', 'fold', 'name', 'deliver'].map((v) => [v, `${v}ing`]),
  ...['archive', 'capture', 'close', 'compare', 'compute', 'create', 'delete', 'file', 'make', 'measure', 'move', 'note',
    'place', 'prepare', 'prove', 'queue', 'remove', 'rename', 'replace', 'retire', 'save', 'settle', 'stage', 'take',
    'time', 'tidy', 'trace', 'use', 'write', 'locate', 'investigate', 'rewrite', 'resolve', 'type', 'share', 'shape',
    'serve', 'size', 'score', 'state', 'judge', 'leave', 'give', 'drive', 'arrange', 'combine', 'describe', 'decide',
    'restore', 'scrape', 'smoke'].map((v) => [v, `${v.slice(0, -1)}ing`]),
  ...['run', 'set', 'get', 'put', 'cut', 'stop', 'plan', 'ship', 'drop', 'map', 'skip', 'pin', 'swap', 'grab', 'log', 'tag',
    'shut', 'trim', 'scan', 'step', 'wrap', 'zip', 'dig', 'tap', 'rerun'].map((v) => [v, `${v}${v.slice(-1)}ing`]),
  ['see', 'seeing'], ['tie', 'tying'], ['die', 'dying'], ['re-read', 're-reading'], ['re-arm', 're-arming'],
]);

/** The words after a second verb that show it is one: an article, a pronoun, or a possessive. */
const OBJECT_WORD = /^(?:the|a|an|his|her|its|their|our|my|your|each|every|all|both|this|that|these|those|it|them|him|me|us|what|which|how|why|where|whether|one|two|three|any|some|new|[A-Z][a-z]+'s)$/;

function turned(word: string): string | null {
  const said = PRESENT[word.toLowerCase()];
  if (said === undefined) return null;
  return /^[A-Z]/.test(word) ? said.charAt(0).toUpperCase() + said.slice(1) : said;
}

/** A step's own words, said in the present where the table knows its verb; anything else is left as written. */
export function presentOf(words: string): string {
  const parts = words.split(' ');
  if (parts.length === 0 || parts[0] === '') return words;
  const first = turned(parts[0]);
  if (first === null) return words;
  parts[0] = first;
  for (let i = 1; i < parts.length - 2; i += 1) {
    if (parts[i].replace(/,$/, '') !== 'and' || !OBJECT_WORD.test(parts[i + 2])) continue;
    const next = turned(parts[i + 1]);
    if (next !== null) parts[i + 1] = next;
  }
  return parts.join(' ');
}

/** THE PLAIN TRUE THINGS a step says when its own words cannot be shown, said as they happen. */
const PLAIN_DOING: Readonly<Record<string, string>> = {
  'Ran a command': 'Running a command',
  'Used a skill': 'Using a skill',
  'Searched the files': 'Searching the files',
  'Updated the task list': 'Updating the task list',
  'Started a helper': 'Starting a helper',
  'Read a file': 'Reading a file',
  'Read a page': 'Reading a page',
  'Wrote a new file': 'Writing a new file',
  'Changed a file': 'Changing a file',
  'Thought it through': 'Thinking',
};

/** One drawn step said as it happens: a plain true thing by its own present, a helper by its errand, else
 *  {@link presentOf}. */
export function doingOf(words: string): string {
  const plain = PLAIN_DOING[words];
  if (plain !== undefined) return plain;
  const helper = /^Started a helper to (.+)$/.exec(words);
  if (helper) return `Starting a helper to ${helper[1]}`;
  return presentOf(words);
}
