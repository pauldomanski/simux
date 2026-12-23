/* The words and the logic of S5 to S9 for a Linux server (DESIGN.md section
 * 6): the server's draft as the screens prove it, the host field DMUX saves,
 * each recovery sentence, the console line that adds a key, and S8's rows.
 * The screens draw what these functions return, so every state is testable
 * without a native side. */

import type { CheckMark, CheckRowModel, HostKeyScan, ReachResult, SetupRecord } from '../../../lib/onboarding/types';
import type { Machine } from '../../../types/estate';
import { CHECK_MAC, type ProbeRow } from './macInstall';

export const SERVER = {
  address: {
    subline: 'Server · 1 of 3',
    title: 'Connect a Linux server',
    body: 'SIMUX uses SSH. Your agents and their sign ins stay on the server.',
    fromSettings: 'From your SSH settings:',
    addressLabel: 'ADDRESS',
    addressPlaceholder: 'server.example.com',
    addressHint: 'A name or an IP address.',
    userLabel: 'USER',
    userPlaceholder: 'ubuntu',
    userHint: 'The account you sign in to the server with.',
    moreOptions: 'More options',
    portLabel: 'PORT',
    nameLabel: 'NAME',
    nameHint: 'What SIMUX calls this server.',
    connect: 'CONNECT',
    rows: { address: 'Address', port: (port: number) => `Port ${port}`, ssh: 'SSH' },
    purposes: {
      address: 'The name resolves.',
      port: 'The port answers.',
      ssh: 'SSH answers with a host key.',
    },
    resolve: (address: string) => `SIMUX can't find ${address}. Check the spelling.`,
    silent: (address: string, port: number) =>
      `${address} didn't answer on port ${port}. Check that the server is on and that its firewall allows SSH.`,
    refused: (address: string, port: number) => `${address} refused SSH on port ${port}. SSH might use a different port on this server.`,
    offline: 'This Mac is offline. Connect to the internet, then try again.',
    noHostKey: (address: string) => `SIMUX couldn't read ${address}'s host key.`,
    couldntCheck: (address: string) => `SIMUX couldn't check ${address}.`,
    editAddress: 'EDIT ADDRESS',
    tryAgain: 'TRY AGAIN',
    changePort: 'CHANGE PORT',
  },
  trust: {
    subline: 'Server · 2 of 3',
    title: 'Is this your server?',
    body: (name: string) =>
      `This is the first time this Mac has connected to ${name}. Check that this fingerprint matches the one your hosting provider shows.`,
    whereLink: 'Where do I find it?',
    whereText:
      "Your provider's console usually shows it. On the server, this command prints it: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub",
    trust: 'TRUST THIS SERVER',
    cancel: 'CANCEL',
    changedTitle: "This server's identity changed.",
    changedBody:
      "The fingerprint doesn't match the one this Mac saved. That happens when a server is rebuilt, and it can also mean someone is intercepting the connection.",
    saved: 'Saved',
    now: 'Now',
    rebuilt: 'I rebuilt this server',
    typeName: (name: string) => `Type ${name} to confirm.`,
    replace: 'REPLACE SAVED KEY',
    keyMoved: "The server's key isn't the one you checked.",
    checkAgain: 'CHECK AGAIN',
    couldntSave: "SIMUX couldn't save this server's key.",
    tryAgain: 'TRY AGAIN',
  },
  key: {
    subline: 'Server · 3 of 3',
    title: (name: string) => `Let SIMUX sign in to ${name}`,
    body: 'SIMUX signs in with an SSH key. The private key never leaves this Mac.',
    trying: 'Trying the keys this Mac already has.',
    signedInWith: (key: string) => `Signed in with your key ${key}.`,
    create: { name: 'Create a key for SIMUX', line: 'SIMUX makes a new key called dmux_ed25519 in your .ssh folder.' },
    existing: { name: 'Use a key I already have', line: 'Choose one of the keys in your .ssh folder.' },
    noKeys: 'There are no keys in your .ssh folder.',
    keyMenu: 'KEY',
    password: { name: 'I sign in with a password', line: 'SIMUX opens a terminal that copies the key.' },
    console: { name: "I use my provider's web console", line: 'You paste one line into the console.' },
    passwordLine: "Type your server password below. SIMUX doesn't see or save it.",
    addKey: 'ADD THE KEY',
    consoleLine: "Paste this into your server's console, then come back:",
    copy: 'COPY',
    added: "I'VE ADDED IT",
    signedIn: (name: string, key: string) => `Signed in to ${name} with ${key}.`,
    continue: 'CONTINUE',
    rejected: "The server didn't accept the key.",
    tryAgain: 'TRY AGAIN',
    otherWays: 'SHOW OTHER WAYS',
    noPassword: "This server doesn't allow password sign in. Use your provider's console instead.",
    noTerminal: "SIMUX couldn't open the terminal.",
    couldntMake: "SIMUX couldn't make the key.",
    proving: 'Signing in with the key.',
  },
  check: {
    title: (name: string) => `Checking ${name}`,
    body: "SIMUX looks for the tools it needs and uses what's already on the server.",
    system: { name: 'System', purpose: (s: SystemFacts) => `${s.distribution}${s.version ? ` ${s.version}` : ''}, ${s.arch}` },
    unsupported: (name: string, system: string) => `SIMUX supports 64-bit Linux servers for now. ${name} runs ${system}.`,
    python: { name: 'Python 3', purpose: "Needed by SIMUX's host tools." },
    pythonNeeds: "Python 3 needs your server's administrator to install it.",
    tmuxInstalls: (version: string) => `SIMUX installs tmux ${version} in your home folder.`,
    git: { name: 'Git', purpose: 'Optional. Agents use it to track changes.' },
    codexName: 'Codex (optional)',
    background: { name: 'Background checks', purpose: "Lets SIMUX check seats and restart agents when you're not connected." },
    backgroundOff: 'Background checks stop when you disconnect. Your agents keep running.',
    keepRunning: 'KEEP THEM RUNNING',
    continueWithout: 'CONTINUE WITHOUT',
    installWithSudo: 'INSTALL WITH SUDO',
    copyCommand: 'COPY COMMAND',
    sudoLine: (name: string) => `Type your password for ${name} below. SIMUX doesn't see or save it.`,
    plan: (n: number, name: string, size: string | null) =>
      `${n === 1 ? '1 thing' : `${n} things`} to install on ${name}${size ? `, about ${size}` : ''}. All of it goes into your home folder on the server. No administrator password needed.`,
    install: 'INSTALL',
    continue: 'CONTINUE',
    dropped: (name: string) => `The connection to ${name} dropped. What finished is kept.`,
    reconnect: 'RECONNECT',
    couldntCheck: (name: string) => `SIMUX couldn't check ${name}.`,
    tryAgain: 'TRY AGAIN',
    words: { off: 'OFF' },
  },
  ready: {
    titleMac: 'This Mac is ready.',
    title: (name: string) => `${name} is ready.`,
    titleWarning: (name: string) => `${name} is ready, with one warning.`,
    notReady: (name: string) => `${name} isn't ready yet.`,
    checkAgain: 'CHECK AGAIN',
    tmux: (v: string) => `tmux ${v}`,
    claude: (v: string) => `Claude Code ${v}`,
    codex: (v: string) => `Codex ${v}`,
    host: (v: string) => `SIMUX host tools ${v}`,
    backgroundOn: 'Background checks on',
    fixThis: 'Fix this',
    continue: 'CONTINUE',
    checking: 'Checking',
  },
} as const;

/* ---------- the server as the screens prove it ---------- */

/** What S5 proves: where the server is, who signs in, and what DMUX calls it.
 *  `alias` is set when the person chose a host from their SSH settings, and
 *  `profile` is what that host's block said. */
export interface ServerDraft {
  address: string;
  user: string;
  port: number;
  name: string;
  alias?: string;
  profile?: { user?: string; port?: number };
  scan?: HostKeyScan;
}

export function draftOf(record: SetupRecord | null): ServerDraft | null {
  const proof = record?.proofs['server-address'] as Partial<ServerDraft> | undefined;
  if (!proof?.address || !proof.name) return null;
  return {
    address: proof.address,
    user: proof.user ?? '',
    port: proof.port ?? 22,
    name: proof.name,
    alias: proof.alias,
    profile: proof.profile,
    scan: proof.scan,
  };
}

/** The host field DMUX saves for this server (the grammar `lanes.ts` and
 *  the core's `host_spec` read): `user@address`, an SSH settings alias used
 *  as it is, or `ssh [-i key] [-p port] target` when a key or a port must be
 *  said. `identity` is the key S7 proved, when the server needs that one. */
export function serverHost(draft: ServerDraft, identity: string | null): string {
  const viaAlias = !!draft.alias;
  const profileUser = draft.profile?.user ?? '';
  const target = viaAlias
    ? (draft.user && draft.user !== profileUser ? `${draft.user}@${draft.alias}` : (draft.alias as string))
    : (draft.user ? `${draft.user}@${draft.address}` : draft.address);
  const profilePort = draft.profile?.port ?? 22;
  const flags: string[] = [];
  if (identity) flags.push('-i', identity);
  if (viaAlias ? draft.port !== profilePort : draft.port !== 22) flags.push('-p', String(draft.port));
  return flags.length ? `ssh ${flags.join(' ')} ${target}` : target;
}

/** S5's NAME default: the first part of the address, or an IP address whole. */
export function defaultName(address: string): string {
  const bare = address.trim().replace(/^\[|\]$/g, '');
  if (!bare) return '';
  if (/^[\d.]+$/.test(bare) || bare.includes(':')) return bare;
  return bare.split('.')[0];
}

export function machineId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `server-${slug || 'server'}`;
}

/** The machine S9 saves for a server. Its host is ssh, never `local`. */
export function serverMachine(name: string, host: string, now: string): Machine {
  return { id: machineId(name), label: name, host, runtime: 'dmux', addedAt: now };
}

export function thisMacMachine(now: string): Machine {
  return { id: 'this-mac', label: 'This Mac', host: 'local', runtime: 'dmux', addedAt: now };
}

/* ---------- S5 ---------- */

export type ReachAction = 'edit-address' | 'try-again' | 'change-port';

export interface ReachFailure {
  /** Which of the three rows failed. */
  row: 'address' | 'port' | 'ssh';
  sentence: string;
  action: ReachAction;
}

/** The failure the design names for a reach result, or null when SSH answered. */
export function reachFailure(result: ReachResult, address: string, port: number): ReachFailure | null {
  const s = SERVER.address;
  switch (result.stage) {
    case 'ok': return null;
    case 'offline': return { row: 'address', sentence: s.offline, action: 'try-again' };
    case 'resolve': return { row: 'address', sentence: s.resolve(address), action: 'edit-address' };
    case 'port': return { row: 'port', sentence: s.silent(address, port), action: 'try-again' };
    default: return { row: 'ssh', sentence: s.refused(address, port), action: 'change-port' };
  }
}

/** S5's three rows: waiting, checking, ready or failed, in order. */
export function reachRows(
  port: number,
  phase: 'idle' | 'checking' | 'ok',
  failed: { row: ReachFailure['row']; sentence: string; action?: { label: string; onPress: () => void } } | null,
): CheckRowModel[] {
  const s = SERVER.address;
  const order: ReachFailure['row'][] = ['address', 'port', 'ssh'];
  const name = { address: s.rows.address, port: s.rows.port(port), ssh: s.rows.ssh };
  const failedAt = failed ? order.indexOf(failed.row) : -1;
  return order.map((row, i) => {
    let mark: CheckMark = 'waiting';
    let word = '';
    if (failed) {
      if (i < failedAt) { mark = 'ready'; word = CHECK_MAC.words.ready; }
      else if (i === failedAt) { mark = 'failed'; word = 'FAILED'; }
    } else if (phase === 'checking') { mark = 'running'; word = CHECK_MAC.words.checking; }
    else if (phase === 'ok') { mark = 'ready'; word = CHECK_MAC.words.ready; }
    const model: CheckRowModel = { id: `reach-${row}`, mark, name: name[row], purpose: s.purposes[row], word };
    if (failed && i === failedAt) {
      model.sentence = failed.sentence;
      if (failed.action) model.action = failed.action;
    }
    return model;
  });
}

/* ---------- S7 ---------- */

/** The one line S7's console way pastes: make `.ssh` when needed, add the
 *  key only when it is not already there, and set the permissions. */
export function consoleLine(publicKey: string): string {
  const key = publicKey.trim().replace(/'/g, '');
  return 'mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys'
    + ` && { grep -qxF '${key}' ~/.ssh/authorized_keys || echo '${key}' >> ~/.ssh/authorized_keys; }`;
}

/** Whether a failed sign in says the server takes passwords at all: ssh's
 *  "Permission denied (publickey,password)." lists the ways it allows. */
export function passwordAllowed(detail: string): boolean {
  const match = /Permission denied \(([^)]*)\)/.exec(detail);
  if (!match) return true;
  return /password|keyboard-interactive/.test(match[1]);
}

/** The server's side of the key copy: the key's `.pub`, the port, the target. */
export function copyKeyArgs(draft: ServerDraft, keyPath: string): string[] {
  const host = serverHost({ ...draft }, null);
  const target = host.startsWith('ssh ') ? host.split(' ').pop() as string : host;
  return ['copy-key', '--key', `${keyPath}.pub`, '--port', String(draft.port), target];
}

/* ---------- S8 ---------- */

export interface SystemFacts {
  distribution: string;
  version: string;
  arch: string;
}

export interface ServerProbeRow extends Omit<ProbeRow, 'id' | 'state'> {
  id: ProbeRow['id'] | 'system' | 'background';
  state: ProbeRow['state'] | 'unsupported' | 'off';
  distribution?: string;
  arch?: string;
  supported?: boolean;
  scheduler?: string | null;
  linger?: boolean | null;
  command?: string[];
}

export function systemText(row: ServerProbeRow | undefined): string {
  if (!row) return '';
  return SERVER.check.system.purpose({ distribution: row.distribution ?? 'Linux', version: row.version ?? '', arch: row.arch ?? '' });
}
