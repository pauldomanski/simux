/* S9, Machine ready (DESIGN.md section 6).
 *
 * A clear verdict on the machine before moving on, measured, not assumed: the
 * host tools' probe runs again on the machine and each line is a tool that
 * answered with its version. A server whose background checks are off is
 * ready with one warning, and "Fix this" goes back to S8. CONTINUE saves the
 * machine into setup's machines (This Mac as `local`; a server by its ssh
 * host field) and moves on to the seat, or closes Add machine.
 */

import { useCallback, useEffect, useState } from 'react';
import { runtimeExec } from '../../../lib/onboarding/client';
import type { CheckRowModel, StepId } from '../../../lib/onboarding/types';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { CheckList } from '../CheckRow';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import css from '../SetupSheet.module.css';
import { CHECK_MAC } from './macInstall';
import { SERVER, draftOf, serverMachine, thisMacMachine, type ServerProbeRow } from './serverSetup';

const SERVER_STEPS: StepId[] = ['server-address', 'server-trust', 'server-key', 'server-check'];
const MAC_STEPS: StepId[] = ['mac-check', 'mac-install'];

/** Which machine S9 is about: the one whose check screen came before it, or,
 *  on a resume with no trail, the one proved last. */
export function readyFor(trail: StepId[], proofs: Partial<Record<StepId, { at: string }>>): 'server' | 'local' {
  for (let i = trail.length - 1; i >= 0; i -= 1) {
    if (SERVER_STEPS.includes(trail[i])) return 'server';
    if (MAC_STEPS.includes(trail[i])) return 'local';
  }
  const at = (id: StepId) => proofs[id]?.at ?? '';
  return at('server-check') > at('mac-check') ? 'server' : 'local';
}

type Read = { kind: 'checking' } | { kind: 'read'; rows: ServerProbeRow[] } | { kind: 'failed' };

/** Saves This Mac into setup's machines (and as the setup record's machine if
 *  none is set). Shared by Machine ready and the Mac check and install screens,
 *  which skip a second ready screen. */
export function saveThisMac(): void {
  const machine = thisMacMachine(new Date().toISOString());
  const store = useOnboardingStore.getState();
  store.addMachine(machine);
  const state = useOnboardingStore.getState();
  if (state.record && !state.record.machine) {
    useOnboardingStore.setState({ record: { ...state.record, machine: { host: machine.host, label: machine.label } } });
  }
}

export default function MachineReady({ step, mode, go, back, canGoBack, close }: StepProps): JSX.Element {
  const record = useOnboardingStore((st) => st.record);
  const trail = useOnboardingStore((st) => st.trail);
  const addMachine = useOnboardingStore((st) => st.addMachine);
  const kind = readyFor(trail, (record?.proofs ?? {}) as Partial<Record<StepId, { at: string }>>);
  const draft = draftOf(record);
  const host = kind === 'local' ? 'local' : ((record?.proofs['server-key'] as { host?: string } | undefined)?.host ?? '');
  const name = kind === 'local' ? 'This Mac' : draft?.name ?? host;
  const r = SERVER.ready;
  const [read, setRead] = useState<Read>({ kind: 'checking' });

  const check = useCallback(async () => {
    setRead({ kind: 'checking' });
    const probe = await runtimeExec(host, 'dmux-host', ['probe']);
    const rows = probe.kind === 'ok' ? (probe.value.json as { items?: ServerProbeRow[] } | null)?.items : undefined;
    setRead(rows ? { kind: 'read', rows } : { kind: 'failed' });
  }, [host]);
  useEffect(() => { void check(); }, [check]);

  const checkStep: StepId = kind === 'local' ? 'mac-check' : 'server-check';
  const rows: CheckRowModel[] = [];
  let missing = read.kind === 'failed';
  let warning: string | null = null;
  if (read.kind === 'read') {
    const by = new Map(read.rows.map((row) => [row.id, row]));
    const line = (id: string, text: (v: string) => string, required: boolean) => {
      const row = by.get(id as ServerProbeRow['id']);
      if (row?.state === 'ready' && row.version) {
        rows.push({ id, mark: 'ready', name: text(row.version), purpose: '', word: CHECK_MAC.words.ready });
      } else if (required) {
        missing = true;
        rows.push({ id, mark: 'failed', name: text('').trim(), purpose: '', word: CHECK_MAC.words.missing });
      }
    };
    line('tmux', r.tmux, true);
    line('claude-code', r.claude, true);
    line('codex', r.codex, false);
    line('host-tools', r.host, true);
    if (kind === 'server') {
      if (by.get('background')?.state === 'ready') {
        rows.push({ id: 'background', mark: 'ready', name: r.backgroundOn, purpose: '', word: CHECK_MAC.words.ready });
      } else {
        warning = SERVER.check.backgroundOff;
        rows.push({ id: 'background', mark: 'warning', name: SERVER.check.background.name, purpose: '', word: SERVER.check.words.off });
      }
    }
  }

  const heading = read.kind === 'checking' ? (kind === 'local' ? CHECK_MAC.titleChecking : SERVER.check.title(name))
    : missing ? r.notReady(name)
      : warning ? r.titleWarning(name)
        : kind === 'local' ? r.titleMac : r.title(name);

  const forward = () => {
    if (kind === 'local') saveThisMac();
    else {
      const machine = serverMachine(name, host, new Date().toISOString());
      addMachine(machine);
      const state = useOnboardingStore.getState();
      if (state.record && !state.record.machine) {
        useOnboardingStore.setState({ record: { ...state.record, machine: { host: machine.host, label: machine.label } } });
      }
    }
    if (mode === 'dialog') close();
    else go('seat-add');
  };

  return (
    <StepFrame
      step={step}
      heading={heading}
      back={canGoBack ? back : undefined}
      announce={read.kind === 'checking' ? '' : heading}
      primary={read.kind === 'checking' ? undefined : missing
        ? { label: r.checkAgain, onPress: () => go(checkStep) }
        : { label: r.continue, onPress: forward }}
    >
      {read.kind === 'checking'
        ? <p className={css.checkSentence}>{r.checking}</p>
        : <CheckList rows={rows} label={heading} />}
      {warning && (
        <p className={css.checkSentence} data-warning="">
          {warning}{' '}
          <button type="button" className={css.link} onClick={() => go('server-check')}>{r.fixThis}</button>
        </p>
      )}
    </StepFrame>
  );
}
