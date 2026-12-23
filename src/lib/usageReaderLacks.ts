


import { isPublicEdition } from './edition';
import type { SeatUsage } from './seats';

/** How long a proof that a machine lacks the usage reader is kept. */
export const READER_MEMORY_MS = 5 * 60_000;

/** The reader every seat meter runs, as its file name. */
const READER_FILE = 'seat-usage.py';

/** The far shell saying it has no `python3` to run the reader with, the
 *  line every common shell prints before exit 127: dash and busybox
 *  ("sh: 1: python3: not found"), bash ("bash: python3: command not found")
 *  and zsh ("zsh:1: command not found: python3"). */
const NO_PYTHON = [/(?:^|[\s:])python3: (?:command )?not found\b/, /command not found: python3\b/];

/**
 * Whether an answer PROVES the machine has no usage reader, in one of two
 * ways, and nothing else does.
 *
 * THE READER'S FILE IS NOT THERE: the sentence `python3` prints for a file it
 * cannot find, and it names the reader, so it is our own script's absence. A
 * traceback means the file was found and ran, which is a reader that failed,
 * not a missing one (the same rule as AddAgentDialog's `isMissingEstateLink`,
 * from a measurement of 2026-09-03).
 *
 * THERE IS NO `python3` TO RUN IT WITH (the lane's ruling of 2026-09-27): the
 * far shell's own "not found" for `python3`, so the reader cannot run there
 * whether its file exists or not.
 *
 * An unreachable machine, a timeout, a reader that ran and failed, or any
 * other answer is not a proof.
 */
export function usageReaderMissing(usage: SeatUsage | null | undefined): boolean {
  if (!usage || usage.kind !== 'unavailable') return false;
  const detail = usage.detail;
  if (NO_PYTHON.some((line) => line.test(detail))) return true;
  if (!detail.includes(READER_FILE)) return false;
  if (/Traceback/.test(detail)) return false;
  return /can't open file|No such file/i.test(detail);
}

/** An answer only a reader that ran can give. It proves the reader is there,
 *  so the machine's two families may be asked side by side again. */
function readerAnswered(usage: SeatUsage): boolean {
  return usage.kind === 'seats'
    || (usage.kind === 'unavailable' && usage.detail === 'the meter listed no accounts');
}

const proofs = new Map<string, { at: number; usage: SeatUsage }>();
const carries = new Set<string>();
const asking = new Map<string, Promise<unknown>>();

const machine = (host: string): string => host.trim();

function proofFor(host: string, now: number): { at: number; usage: SeatUsage } | null {
  const key = machine(host);
  const proof = proofs.get(key);
  if (!proof) return null;
  if (now - proof.at >= READER_MEMORY_MS) {
    proofs.delete(key);
    return null;
  }
  return proof;
}

/** True only in the public edition, while a proof that the machine lacks the
 *  usage reader is less than five minutes old. */
export function usageReaderLacks(host: string, now = Date.now()): boolean {
  if (!isPublicEdition()) return false;
  return proofFor(host, now) !== null;
}



export async function askUsageReader(host: string, ask: () => Promise<SeatUsage>): Promise<SeatUsage> {
  if (!isPublicEdition()) return ask();
  const key = machine(host);
  if (!carries.has(key)) {
    const out = asking.get(key);
    if (out) await out.catch(() => undefined);
  }
  const known = proofFor(key, Date.now());
  if (known) return known.usage;
  const run = ask().then((answer) => {
    if (usageReaderMissing(answer)) {
      proofs.set(key, { at: Date.now(), usage: answer });
      carries.delete(key);
    } else if (readerAnswered(answer)) {
      carries.add(key);
    }
    return answer;
  });
  if (!carries.has(key) && !asking.has(key)) asking.set(key, run);
  try {
    return await run;
  } finally {
    if (asking.get(key) === run) asking.delete(key);
  }
}



export function forgetUsageReaderProof(host: string): void {
  if (!isPublicEdition()) return;
  proofs.delete(machine(host));
}

/** Tests only: a new session. */
export function resetUsageReaderLacksForTest(): void {
  proofs.clear();
  carries.clear();
  asking.clear();
}
