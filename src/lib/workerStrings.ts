


export const WORKER_STRINGS = {
  codex: 'Codex',
  

  codexNoReading: 'Codex, no reading',
  /** THE READING LANDED AND SOMETHING IN IT CANNOT BE DRAWN (Astra VERDICT-5
   *  P2 item 9, "keep uncertain rejected entries inspectable", corrected by
   *  VERDICT-7 item 6). Distinct from `codexNoReading`, which says the file
   *  could not be used at all: here the file parsed and named workers, and at
   *  least one entry is one this dock may not draw as a row.
   *
   *  IT USED TO SAY "none proven" AND THAT WAS FALSE for a case the previous
   *  round introduced. An entry the lane host proved RUNNING but nobody named
   *  is undrawable and belongs behind this mark, and the chip claiming nothing
   *  was proven contradicted the sheet's own foot, which said that pid is
   *  running. So the word is about DRAWABILITY, which is the one thing every
   *  entry behind it has in common, and the foot carries what the host settled
   *  for each. It carries no count and never breathes.
   *
   *  A LANE WHOSE ENTRIES WERE PROVEN DEAD NEVER DRAWS THIS. Silence is the
   *  right drawing for a corpse (WORKERBREATH), and the reader keeps the two
   *  apart in `unproven` so this word cannot reach one. */
  codexNotDrawn: 'Codex, not drawn',
  codexAgent: 'Codex agent',
  codexAgents: 'Codex agents',
  dispatching: 'dispatching',
  reportedNotMeasured: 'reported',
} as const;

/** The sub-agent words, one table. */
export const SUBAGENT_STRINGS = {
  one: 'sub-agent',
  many: 'sub-agents',
  /** The qualifier on the count line: how many of the counted items the
   *  lane cannot vouch for. Uppercase on the DOM, as the band's other
   *  refusals are. */
  notProven: 'not checked',
  

  unknown: 'unknown',
  /** The detail line under that row: what is true of it and nothing more. It
   *  wears no proof word, because a round nothing has named has nothing to
   *  vouch for it either. */
  unknownDetail: 'counted by the lane, not yet named',
  /** The state word each item wears, keyed by the hook's own proof word.
   *  `counted` is a ledger written before the reconciler existed: it was
   *  counted and never checked, and says so rather than borrowing a proof. */
  proof: {
    open: 'live',
    ledger: 'live',
    pending: 'starting',
    unproven: 'not checked',
    gone: 'gone',
    counted: 'counted, not checked',
  },
} as const;

/** `1 sub-agent`, `3 sub-agents`: the only way a sub-agent count is worded. */
export function subagentCount(count: number): string {
  return `${count} ${count === 1 ? SUBAGENT_STRINGS.one : SUBAGENT_STRINGS.many}`;
}

/** THE UNCERTAINTY, IN THE ONE PLACE IT IS WORDED. How many of a count of
 *  `total` the lane cannot vouch for, or null where it can vouch for all of
 *  them and there is nothing to qualify. A qualifier above the total is a
 *  writer error and is clamped, so no surface can ever say more unproven than
 *  counted.
 *
 *  ONE FUNCTION, THREE SURFACES (SWEEPREPAIR, 2026-08-25): the dock's chip line
 *  below, the dock's own qualifier text, and the estate rail's slot sentence,
 *  which used to print a bare `n sub-agents working` over rounds nobody could
 *  vouch for. They cannot drift, because the words and the clamp are here. */
export function subagentUnprovenNote(total: number, unproven: number): string | null {
  const shown = Math.max(0, Math.min(unproven, total));
  return shown > 0 ? `${shown} ${SUBAGENT_STRINGS.notProven}` : null;
}

/** The chip's face: every recorded item, then the part the lane cannot
 *  vouch for. `total` is live plus unproven; the qualifier is
 *  {@link subagentUnprovenNote}, clamped there. */
export function subagentChipText(total: number, unproven: number): string {
  const note = subagentUnprovenNote(total, unproven);
  return note === null
    ? subagentCount(total)
    : `${subagentCount(total)} \u00b7 ${note}`;
}

/** The state word for one item's proof, as the sheet and the tip draw it. */
export function subagentProofWord(proof: string | null): string {
  if (proof === null) return SUBAGENT_STRINGS.proof.counted;
  const known = SUBAGENT_STRINGS.proof as Record<string, string>;
  return known[proof] ?? SUBAGENT_STRINGS.proof.unproven;
}

/** Is this proof one the lane vouches for as running? The hook counts open,
 *  ledger and pending in `active`; this is the same rule at the reader, for a
 *  file without the count fields. */
export function subagentProofLive(proof: string | null): boolean {
  return proof !== 'unproven';
}

 
export const CODEX_AGENT_GLYPH = 'codex' as const;
export const CODEX_AGENT_PARTS = ['glyph', 'count'] as const;

export function codexAgentCount(count: number): string {
  return `${count} ${count === 1 ? WORKER_STRINGS.codexAgent : WORKER_STRINGS.codexAgents}`;
}



export const JOB_STRINGS = {
  job: 'job',
  jobs: 'jobs',
} as const;

/** `1 job`, `2 jobs`: the only way the job chip is worded. */
export function jobChipCount(count: number): string {
  return `${count} ${count === 1 ? JOB_STRINGS.job : JOB_STRINGS.jobs}`;
}

export function workerProofMark(proof: string | null): { word: string; text: string } | null {
  if (proof === null || proof === 'observed') return null;
  return { word: WORKER_STRINGS.reportedNotMeasured, text: WORKER_STRINGS.reportedNotMeasured };
}

export function workerProofSentence(proof: string | null): string {
  if (proof === null || proof === 'observed') {
    return 'The lane host saw this process in its process table.';
  }
  if (proof === 'declared') {
    return 'This work was reported by the estate.';
  }
  if (proof === 'heartbeat') {
    return 'This work sent a recent heartbeat.';
  }
  return 'This work was reported by the estate.';
}



export function workerMetersAbsent(host: string | null): string {
  const source = 'the context, token and window figures come from the lane\'s own Codex status row, '
    + 'which the lane host prints only while a Codex round runs on that host';
  return host === null || host.trim() === ''
    ? `METERS No usage reading on this item: ${source}`
    : `METERS No usage reading on this item: ${source}, and this one runs on ${host.trim()}`;
}
