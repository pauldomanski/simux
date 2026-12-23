


/** The notes as the card draws them. `tryLine` is the file's `try`, renamed
 *  only because `try` is a word the language keeps for itself. */
export interface WhatsNewNotes {
  commit: string;
  title: string;
  lines: string[];
  tryLine: string;
}

/** What this build knows about itself. Both null in a local build, which knows
 *  neither and so shows no notes. */
export interface BuildIdentity {
  head: string | null;
  parent: string | null;
}

/** The brief's three to five lines; a file with more is refused rather than
 *  cut, because a cut list would say less than the lead wrote. */
export const MAX_LINES = 5;

const COMMIT = /^[0-9a-f]{40}$/;

/** A full commit as git prints it, or null. "unbound" (the Rust side's word
 *  for a local build), an empty string, a short sha and anything that is not a
 *  string are all null. */
export function readBuildCommit(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const commit = raw.trim().toLowerCase();
  return COMMIT.test(commit) ? commit : null;
}

function words(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  return text === '' ? null : text;
}

/**
 * The notes file, read whole or not at all. A missing file, the file the lead
 * leaves between updates (`{"commit": null}`), or any field the card could not
 * draw well is no notes: half a card is worse than none.
 */
export function readNotes(raw: unknown): WhatsNewNotes | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const file = raw as Record<string, unknown>;
  const commit = readBuildCommit(file.commit);
  const title = words(file.title);
  const tryLine = words(file.try);
  if (commit === null || title === null || tryLine === null) return null;
  if (!Array.isArray(file.lines) || file.lines.length === 0 || file.lines.length > MAX_LINES) return null;
  const lines = file.lines.map(words);
  if (lines.some((line) => line === null)) return null;
  return { commit, title, lines: lines as string[], tryLine };
}

/**
 * The notes this build shows, or null.
 *
 * `shown` is the build the card was last closed on (estate.json's
 * `whatsNewShown`). The card is keyed to the BUILD, not to the notes, so it
 * shows once per build: closed on this head, it stays closed; a new head with
 * its own notes shows again.
 */
export function notesForBuild(
  notes: WhatsNewNotes | null,
  build: BuildIdentity,
  shown: string | null,
): WhatsNewNotes | null {
  if (notes === null || build.head === null) return null;
  if (shown === build.head) return null;
  const forThisBuild = notes.commit === build.head || (build.parent !== null && notes.commit === build.parent);
  return forThisBuild ? notes : null;
}




/** One build before this one, as the card draws it. */
export interface EarlierBuild {
  head: string;
  lines: string[];
}

/** What the card draws: the title and the one thing to try are this build's; `builds` holds each build's lines,
 *  newest first, this build's always first. */
export interface WhatsNewCardWords {
  title: string;
  tryLine: string;
  builds: string[][];
}

/** The earlier builds' file, read whole or not at all (an empty list). Each entry needs a full commit as its head and
 *  at most MAX_LINES lines, none blank. A head that stands twice is read once, at its first and newest place. */
export function readEarlier(raw: unknown): EarlierBuild[] {
  if (!Array.isArray(raw)) return [];
  const out: EarlierBuild[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const row = entry as Record<string, unknown>;
    const head = readBuildCommit(row.head);
    if (head === null || !Array.isArray(row.lines) || row.lines.length > MAX_LINES) return [];
    const lines = row.lines.map(words);
    if (lines.some((line) => line === null)) return [];
    if (seen.has(head)) continue;
    seen.add(head);
    out.push({ head, lines: lines as string[] });
  }
  return out;
}

/**
 * The card's words for this build, or null for no card. See the rule above: `shown` is estate.json's
 * `whatsNewShown`, the head of the build the card was last closed on.
 */
export function cardForBuild(
  notes: WhatsNewNotes | null,
  earlier: readonly EarlierBuild[],
  build: BuildIdentity,
  shown: string | null,
): WhatsNewCardWords | null {
  const current = notesForBuild(notes, build, shown);
  if (current === null) return null;
  const builds: string[][] = [current.lines];
  const before = earlier.filter((entry) => entry.head !== build.head);
  const at = shown === null ? -1 : before.findIndex((entry) => entry.head === shown);
  for (const entry of before.slice(0, Math.max(at, 0))) {
    if (entry.lines.length > 0) builds.push(entry.lines);
  }
  return { title: current.title, tryLine: current.tryLine, builds };
}
