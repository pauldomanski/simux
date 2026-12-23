


/** The job table: each job's one standard drawing, a file base name under src/assets/glyphs/lanes/. */
export const JOB_GLYPHS: Readonly<Record<string, string>> = {};

/** The lane table: each lane address and the job it does. 47 lanes. */
export const LANE_JOBS: Readonly<Record<string, string>> = {};

/** THE NETWORKS' WORDS: each network job's own name, which is also its word. A closed list, written out: no short word
 *  (x, ig, fb, yt) is one, so a lane is never read as a network by chance. */
export const NETWORK_WORDS: readonly string[] = ['tiktok', 'meta', 'instagram', 'youtube', 'linkedin'];

/** The network job a name holds as a whole word (the name split on - _ . and spaces, in lower case), or null. So
 *  `garden-studio-tiktok` is tiktok, and `metadata` or `mb-metal` is nothing. */
export function networkJobOf(name: string): string | null {
  for (const word of name.trim().toLowerCase().split(/[-_.\s]+/)) {
    if (NETWORK_WORDS.includes(word)) return word;
  }
  return null;
}

/**
 * The job's standard file base name for the first name in the list that the lane table holds; else, when no name has a
 * row, the network glyph of the first name that holds a network's word ({@link networkJobOf}); else null. A row always
 * wins, whichever name holds it. A name is matched as written, then in lower case, as a lane's own file is.
 */
export function jobGlyphFor(names: readonly string[]): string | null {
  for (const name of names) {
    const key = name.trim();
    const job = Object.hasOwn(LANE_JOBS, key) ? LANE_JOBS[key] : Object.hasOwn(LANE_JOBS, key.toLowerCase()) ? LANE_JOBS[key.toLowerCase()] : undefined;
    if (job !== undefined && Object.hasOwn(JOB_GLYPHS, job)) return JOB_GLYPHS[job];
  }
  for (const name of names) {
    const job = networkJobOf(name);
    if (job !== null && Object.hasOwn(JOB_GLYPHS, job)) return JOB_GLYPHS[job];
  }
  return null;
}
