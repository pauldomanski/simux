


export const MAC_COLLECT_SCHEMA = 'mac-collect/1';

export type Reading<T> =
  | { status: 'value'; value: T }
  | { status: 'unreadable'; reason: string };

export type ParseWord = 'ok' | 'partial' | 'failed' | 'unknown';

export interface MacCollectCommand {
  status: number | null;
  parse: ParseWord;
  startMs: number | null;
  endMs: number | null;
  durationMs: number | null;
  raw: string;
}

export interface MacCollectDisk {
  targetPath: string;
  status: ParseWord;
  filesystem: string | null;
  sharedContainerId: string | null;
  mountedOn: string | null;
  totalBytes: Reading<number>;
  usedBytes: Reading<number>;
  availableBytes: Reading<number>;
  command: MacCollectCommand;
}

export interface MacCollectSwapFile {
  path: string | null;
  logicalBytes: Reading<number>;
  allocatedBlocks: Reading<number>;
  allocatedBytes: Reading<number>;
}

export interface MacCollectSwapFiles {
  status: 'ok' | 'failed' | 'unavailable' | 'unknown';
  reason: string | null;
  directory: string | null;
  files: MacCollectSwapFile[];
  command: MacCollectCommand | null;
}

export interface MacCollectHost {
  name: Reading<string>;
  uuid: Reading<string>;
  bootTimeSec: Reading<number>;
  /** `<hw.uuid>:<kern.boottime sec>`, the identity two counter samples must share. */
  bootId: Reading<string>;
}

export interface MacCollectCounters {
  pageins: Reading<number>;
  pageouts: Reading<number>;
  swapins: Reading<number>;
  swapouts: Reading<number>;
}

export interface MacCollectRecord {
  schema: string;
  collectorRevision: string;
  sequence: number;
  requestedIntervalMs: number | null;
  sampledAtUtc: string | null;
  monotonic: { clock: 'monotonic' | 'wall' | 'unknown'; startMs: number | null; endMs: number | null };
  host: MacCollectHost;
  swapUsedBytes: Reading<number>;
  swapTotalBytes: Reading<number>;
  swapFreeBytes: Reading<number>;
  swapEncrypted: Reading<boolean>;
  pageSizeBytes: Reading<number>;
  counters: MacCollectCounters;
  disks: MacCollectDisk[];
  loadAverage: Reading<[number, number, number]>;
  swapFiles: MacCollectSwapFiles;
  commands: Record<string, MacCollectCommand>;
  /** Dotted names of every reading above that is unreadable, in record order. */
  missing: string[];
}

export type MacCollectDecode =
  | { ok: true; record: MacCollectRecord }
  | { ok: false; reason: string };

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isFinite_ = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const optString = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const optCount = (v: unknown): number | null => (isCount(v) ? v : null);

const PARSE_WORDS: ReadonlySet<string> = new Set(['ok', 'partial', 'failed']);
const parseWord = (v: unknown): ParseWord => (typeof v === 'string' && PARSE_WORDS.has(v) ? (v as ParseWord) : 'unknown');

function decodeCommand(v: unknown): MacCollectCommand {
  const o = isObj(v) ? v : {};
  return {
    status: typeof o.status === 'number' && Number.isInteger(o.status) ? o.status : null,
    parse: parseWord(o.parse),
    startMs: optCount(o.startMs),
    endMs: optCount(o.endMs),
    durationMs: typeof o.durationMs === 'number' && Number.isInteger(o.durationMs) ? o.durationMs : null,
    raw: typeof o.raw === 'string' ? o.raw : '',
  };
}

/** Why a reading is missing, in the collector's own terms: the command's exit
 *  status and parse word when it has them, else the plain absence. */
function whyMissing(cmd: MacCollectCommand | null, source: string, what: string): string {
  if (!cmd) return `${what} absent and ${source} not recorded`;
  if (cmd.status !== null && cmd.status !== 0) return `${source} exited ${cmd.status}`;
  if (cmd.parse === 'failed') return `${source} output did not parse`;
  if (cmd.parse === 'partial') return `${source} output parsed without ${what}`;
  return `${what} absent from ${source} output`;
}

/** A FAILED COMMAND'S OUTPUT IS NOT A READING (Astra, 2026-09-08 review,
 *  finding 11). The collector parses stdout even when the command exited non
 *  zero or was killed by the bound, so a number can arrive beside a status of
 *  142; a delta computed off it would be a delta off a half printed line. The
 *  raw text stays in the record for the reader; the reading says why. */
function commandFailed(cmd: MacCollectCommand | null, source: string): string | null {
  if (!cmd) return null;
  if (cmd.status !== null && cmd.status !== 0) return `${source} exited ${cmd.status}`;
  if (cmd.parse === 'failed') return `${source} output did not parse`;
  return null;
}

function countReading(v: unknown, cmd: MacCollectCommand | null, source: string, what: string): Reading<number> {
  const failed = commandFailed(cmd, source);
  if (failed !== null) return { status: 'unreadable', reason: failed };
  if (isCount(v)) return { status: 'value', value: v };
  if (typeof v === 'number') return { status: 'unreadable', reason: `${what} is not a whole non negative integer` };
  return { status: 'unreadable', reason: whyMissing(cmd, source, what) };
}

function stringReading(v: unknown, cmd: MacCollectCommand | null, source: string, what: string): Reading<string> {
  const failed = commandFailed(cmd, source);
  if (failed !== null) return { status: 'unreadable', reason: failed };
  if (typeof v === 'string' && v.length > 0) return { status: 'value', value: v };
  return { status: 'unreadable', reason: whyMissing(cmd, source, what) };
}

function decodeDisk(v: unknown, index: number): MacCollectDisk {
  const o = isObj(v) ? v : {};
  const command = decodeCommand(o.command);
  const targetPath = typeof o.targetPath === 'string' ? o.targetPath : `disk[${index}]`;
  const source = `df -k ${targetPath}`;
  return {
    targetPath,
    status: parseWord(o.status),
    filesystem: optString(o.filesystem),
    sharedContainerId: optString(o.sharedContainerId),
    mountedOn: optString(o.mountedOn),
    totalBytes: countReading(o.totalBytes, command, source, 'total bytes'),
    usedBytes: countReading(o.usedBytes, command, source, 'used bytes'),
    availableBytes: countReading(o.availableBytes, command, source, 'available bytes'),
    command,
  };
}

function decodeSwapFiles(v: unknown): MacCollectSwapFiles {
  const o = isObj(v) ? v : {};
  const command = isObj(o.command) ? decodeCommand(o.command) : null;
  const status = o.status === 'ok' || o.status === 'failed' || o.status === 'unavailable' ? o.status : 'unknown';
  const files: MacCollectSwapFile[] = Array.isArray(o.files)
    ? o.files.map((f) => {
        const fo = isObj(f) ? f : {};
        const source = 'stat -f "%z %b %N"';
        return {
          path: optString(fo.path),
          logicalBytes: countReading(fo.logicalBytes, command, source, 'logical size'),
          allocatedBlocks: countReading(fo.allocatedBlocks, command, source, 'allocated blocks'),
          allocatedBytes: countReading(fo.allocatedBytes, command, source, 'allocated bytes'),
        };
      })
    : [];
  return { status, reason: optString(o.reason), directory: optString(o.directory), files, command };
}

/** Decode one record line. A line that is not a JSON object with the
 *  collector's schema word is refused as a whole; inside a good line nothing is
 *  refused, every absent reading becomes unreadable with its reason. */
export function decodeMacCollectRecord(text: string): MacCollectDecode {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: `not JSON: ${(e as Error).message}` };
  }
  if (!isObj(parsed)) return { ok: false, reason: 'not a JSON object' };
  if (parsed.schema !== MAC_COLLECT_SCHEMA) {
    return { ok: false, reason: `schema is ${JSON.stringify(parsed.schema)}, expected ${MAC_COLLECT_SCHEMA}` };
  }
  if (!isCount(parsed.sequence)) return { ok: false, reason: 'sequence is not a whole number' };

  const commands: Record<string, MacCollectCommand> = {};
  if (isObj(parsed.commands)) {
    for (const [name, c] of Object.entries(parsed.commands)) commands[name] = decodeCommand(c);
  }
  const cmd = (name: string): MacCollectCommand | null => commands[name] ?? null;

  const mono = isObj(parsed.monotonic) ? parsed.monotonic : {};
  const hostObj = isObj(parsed.host) ? parsed.host : {};
  const countersObj = isObj(parsed.counters) ? parsed.counters : {};

  const swapCmd = cmd('swapusage');
  const vmCmd = cmd('vm_stat');
  /* DERIVED READINGS HONOUR A FAILED COMMAND TOO (Astra re-review item 11):
   * the encrypted flag, the load average and the boot identity were accepted
   * off parsed text even when the command that printed it exited non zero or
   * was killed by the bound. */
  const swapFailed = commandFailed(swapCmd, 'sysctl vm.swapusage');
  const swapEncrypted: Reading<boolean> =
    swapFailed !== null
      ? { status: 'unreadable', reason: swapFailed }
      : typeof parsed.swapEncrypted === 'boolean'
        ? { status: 'value', value: parsed.swapEncrypted }
        : { status: 'unreadable', reason: whyMissing(swapCmd, 'sysctl vm.swapusage', 'the encrypted flag') };

  const la = parsed.loadAverage;
  const loadFailed = commandFailed(cmd('loadavg'), 'sysctl vm.loadavg');
  const loadAverage: Reading<[number, number, number]> =
    loadFailed !== null
      ? { status: 'unreadable', reason: loadFailed }
      : Array.isArray(la) && la.length === 3 && la.every(isFinite_)
        ? { status: 'value', value: [la[0], la[1], la[2]] as [number, number, number] }
        : { status: 'unreadable', reason: whyMissing(cmd('loadavg'), 'sysctl vm.loadavg', 'the load average') };
  const bootFailed = commandFailed(cmd('hwuuid'), 'sysctl hw.uuid') ?? commandFailed(cmd('boottime'), 'sysctl kern.boottime');
  const bootId: Reading<string> = bootFailed !== null
    ? { status: 'unreadable', reason: `${bootFailed}, so the boot identity is not derived` }
    : stringReading(hostObj.bootId, null, 'boot identity', 'the boot identity');

  const record: MacCollectRecord = {
    schema: MAC_COLLECT_SCHEMA,
    collectorRevision: typeof parsed.collectorRevision === 'string' ? parsed.collectorRevision : 'unknown',
    sequence: parsed.sequence,
    requestedIntervalMs: optCount(parsed.requestedIntervalMs),
    sampledAtUtc: optString(parsed.sampledAtUtc),
    monotonic: {
      clock: mono.clock === 'monotonic' || mono.clock === 'wall' ? mono.clock : 'unknown',
      startMs: optCount(mono.startMs),
      endMs: optCount(mono.endMs),
    },
    host: {
      name: stringReading(hostObj.name, cmd('hostname'), 'hostname', 'the host name'),
      uuid: stringReading(hostObj.uuid, cmd('hwuuid'), 'sysctl hw.uuid', 'the hardware uuid'),
      bootTimeSec: countReading(hostObj.bootTimeSec, cmd('boottime'), 'sysctl kern.boottime', 'the boot second'),
      bootId,
    },
    swapUsedBytes: countReading(parsed.swapUsedBytes, swapCmd, 'sysctl vm.swapusage', 'used swap'),
    swapTotalBytes: countReading(parsed.swapTotalBytes, swapCmd, 'sysctl vm.swapusage', 'total swap'),
    swapFreeBytes: countReading(parsed.swapFreeBytes, swapCmd, 'sysctl vm.swapusage', 'free swap'),
    swapEncrypted,
    pageSizeBytes: countReading(parsed.pageSizeBytes, vmCmd, 'vm_stat', 'the page size'),
    counters: {
      pageins: countReading(countersObj.pageins, vmCmd, 'vm_stat', 'pageins'),
      pageouts: countReading(countersObj.pageouts, vmCmd, 'vm_stat', 'pageouts'),
      swapins: countReading(countersObj.swapins, vmCmd, 'vm_stat', 'swapins'),
      swapouts: countReading(countersObj.swapouts, vmCmd, 'vm_stat', 'swapouts'),
    },
    disks: Array.isArray(parsed.disks) ? parsed.disks.map(decodeDisk) : [],
    loadAverage,
    swapFiles: decodeSwapFiles(parsed.swapFiles),
    commands,
    missing: [],
  };
  record.missing = listMissing(record);
  return { ok: true, record };
}

/** Every unreadable reading in the record, as dotted names. The swap file
 *  inventory is listed only when it was attempted and failed, because
 *  unavailable is a status the collector is allowed to report and not a hole
 *  in the swap totals. */
export function listMissing(r: MacCollectRecord): string[] {
  const out: string[] = [];
  const check = (name: string, reading: Reading<unknown>): void => {
    if (reading.status === 'unreadable') out.push(name);
  };
  check('host.name', r.host.name);
  check('host.uuid', r.host.uuid);
  check('host.bootTimeSec', r.host.bootTimeSec);
  check('host.bootId', r.host.bootId);
  check('swapUsedBytes', r.swapUsedBytes);
  check('swapTotalBytes', r.swapTotalBytes);
  check('swapFreeBytes', r.swapFreeBytes);
  check('swapEncrypted', r.swapEncrypted);
  check('pageSizeBytes', r.pageSizeBytes);
  check('counters.pageins', r.counters.pageins);
  check('counters.pageouts', r.counters.pageouts);
  check('counters.swapins', r.counters.swapins);
  check('counters.swapouts', r.counters.swapouts);
  r.disks.forEach((d) => {
    check(`disks[${d.targetPath}].totalBytes`, d.totalBytes);
    check(`disks[${d.targetPath}].usedBytes`, d.usedBytes);
    check(`disks[${d.targetPath}].availableBytes`, d.availableBytes);
  });
  check('loadAverage', r.loadAverage);
  if (r.swapFiles.status === 'failed' || r.swapFiles.status === 'unknown') out.push('swapFiles');
  if (r.monotonic.startMs === null || r.monotonic.endMs === null) out.push('monotonic');
  return out;
}

/** Decode a file of records, one per line. Blank lines are skipped; a line
 *  that does not decode is reported with its one based line number and never
 *  dropped in silence. */
export function decodeMacCollectSeries(text: string): {
  records: MacCollectRecord[];
  rejected: { line: number; reason: string }[];
} {
  const records: MacCollectRecord[] = [];
  const rejected: { line: number; reason: string }[] = [];
  text.split('\n').forEach((line, i) => {
    if (line.trim() === '') return;
    const d = decodeMacCollectRecord(line);
    if (d.ok) records.push(d.record);
    else rejected.push({ line: i + 1, reason: d.reason });
  });
  return { records, rejected };
}

export interface MacCollectInterval {
  fromSequence: number;
  toSequence: number;
  /** Monotonic milliseconds from the start of the first sample to the start of the second. */
  intervalMs: Reading<number>;
  /** Which clock measured the interval; wall means perl could not read the monotonic clock on at least one side. */
  clock: 'monotonic' | 'wall' | 'unknown';
  /** True when the boot identity differs, false when it is the same, null when either side could not read it. */
  bootChanged: boolean | null;
  /** Cumulative counter deltas in pages; unreadable across a reboot or a backwards step. */
  counterDeltas: MacCollectCounters;
  /** The counters times the page size, when both are readable. */
  swapOutDeltaBytes: Reading<number>;
  swapInDeltaBytes: Reading<number>;
  /** Signed deltas of the swap totals. Total moving is "allocated swap changed during this interval". */
  swapUsedDeltaBytes: Reading<number>;
  swapTotalDeltaBytes: Reading<number>;
  /** Signed delta of available bytes per target path present on both sides. */
  diskAvailableDeltaBytes: Record<string, Reading<number>>;
}

function bothValues<T>(a: Reading<T>, b: Reading<T>): [T, T] | Reading<never> {
  if (a.status === 'unreadable') return { status: 'unreadable', reason: `first sample: ${a.reason}` };
  if (b.status === 'unreadable') return { status: 'unreadable', reason: `second sample: ${b.reason}` };
  return [a.value, b.value];
}

function signedDelta(a: Reading<number>, b: Reading<number>): Reading<number> {
  const pair = bothValues(a, b);
  if (!Array.isArray(pair)) return pair;
  return { status: 'value', value: pair[1] - pair[0] };
}

function counterDelta(a: Reading<number>, b: Reading<number>, bootChanged: boolean | null): Reading<number> {
  if (bootChanged === true) return { status: 'unreadable', reason: 'boot identity changed between the samples, the counters restarted' };
  if (bootChanged === null) return { status: 'unreadable', reason: 'boot identity unreadable on one side, a restart cannot be ruled out' };
  const pair = bothValues(a, b);
  if (!Array.isArray(pair)) return pair;
  if (pair[1] < pair[0]) return { status: 'unreadable', reason: 'counter went backwards with the same boot identity' };
  return { status: 'value', value: pair[1] - pair[0] };
}

function pagesToBytes(pages: Reading<number>, pageSize: Reading<number>): Reading<number> {
  const pair = bothValues(pages, pageSize);
  if (!Array.isArray(pair)) return pair;
  return { status: 'value', value: pair[0] * pair[1] };
}

/** The measured change between two samples of one series. This is the whole
 *  of what the decoder derives: deltas over one interval, with the reasons a
 *  delta cannot be trusted. It says nothing about what the deltas mean. */
export function counterInterval(prev: MacCollectRecord, next: MacCollectRecord): MacCollectInterval {
  let bootChanged: boolean | null = null;
  if (prev.host.bootId.status === 'value' && next.host.bootId.status === 'value') {
    bootChanged = prev.host.bootId.value !== next.host.bootId.value;
  }

  let intervalMs: Reading<number>;
  let clock: MacCollectInterval['clock'] = 'unknown';
  if (prev.monotonic.startMs === null || next.monotonic.startMs === null) {
    intervalMs = { status: 'unreadable', reason: 'a sample has no monotonic start' };
  } else if (bootChanged === true) {
    intervalMs = { status: 'unreadable', reason: 'boot identity changed between the samples, the monotonic clock restarted' };
  } else if (next.monotonic.startMs < prev.monotonic.startMs) {
    intervalMs = { status: 'unreadable', reason: 'the second sample starts before the first on the monotonic clock' };
  } else {
    intervalMs = { status: 'value', value: next.monotonic.startMs - prev.monotonic.startMs };
    if (prev.monotonic.clock === 'unknown' || next.monotonic.clock === 'unknown') clock = 'unknown';
    else if (prev.monotonic.clock === 'wall' || next.monotonic.clock === 'wall') clock = 'wall';
    else clock = 'monotonic';
  }

  const counterDeltas: MacCollectCounters = {
    pageins: counterDelta(prev.counters.pageins, next.counters.pageins, bootChanged),
    pageouts: counterDelta(prev.counters.pageouts, next.counters.pageouts, bootChanged),
    swapins: counterDelta(prev.counters.swapins, next.counters.swapins, bootChanged),
    swapouts: counterDelta(prev.counters.swapouts, next.counters.swapouts, bootChanged),
  };

  // The page size is the second sample's; it is a property of the kernel and
  // cannot differ across one boot, and across a boot the deltas are already
  // unreadable.
  const diskAvailableDeltaBytes: Record<string, Reading<number>> = {};
  for (const d of prev.disks) {
    const other = next.disks.find((n) => n.targetPath === d.targetPath);
    if (!other) continue;
    diskAvailableDeltaBytes[d.targetPath] = signedDelta(d.availableBytes, other.availableBytes);
  }

  return {
    fromSequence: prev.sequence,
    toSequence: next.sequence,
    intervalMs,
    clock,
    bootChanged,
    counterDeltas,
    swapOutDeltaBytes: pagesToBytes(counterDeltas.swapouts, next.pageSizeBytes),
    swapInDeltaBytes: pagesToBytes(counterDeltas.swapins, next.pageSizeBytes),
    swapUsedDeltaBytes: signedDelta(prev.swapUsedBytes, next.swapUsedBytes),
    swapTotalDeltaBytes: signedDelta(prev.swapTotalBytes, next.swapTotalBytes),
    diskAvailableDeltaBytes,
  };
}
