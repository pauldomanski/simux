/* S3, Checking this Mac (DESIGN.md section 6).
 *
 * Runs `dmux-host plan --with codex` on This Mac, which probes every tool in
 * the environment DMUX starts agents with and says what installing the rest
 * would take, then draws the design's six rows. A Mac with no Python yet
 * (Apple's tools missing) answers the plan with `needs-python`, and the screen
 * falls back to the probe alone, which the runtime's shell preamble answers.
 */

import { useCallback, useEffect, useState } from 'react';
import { runtimeExec } from '../../../lib/onboarding/client';
import { CheckList } from '../CheckRow';
import { saveThisMac } from './MachineReady';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import css from '../SetupSheet.module.css';
import {
  CHECK_MAC,
  estimateText,
  checkRows,
  chosenItems,
  countFromProbe,
  mayInstall,
  needsPerson,
  readMac,
  sizeText,
  type MacChoices,
  type MacRead,
  type ToolId,
} from './macInstall';

export default function CheckMac({ step, mode, go, back, canGoBack, prove, close }: StepProps): JSX.Element {
  const [read, setRead] = useState<MacRead>({ kind: 'checking' });
  const [choices, setChoices] = useState<MacChoices>({ withCodex: false, updates: [] });
  const [announce, setAnnounce] = useState('');

  const check = useCallback(() => {
    setRead({ kind: 'checking' });
    void readMac().then((next) => {
      setRead(next);
      setAnnounce(next.kind === 'failed' ? CHECK_MAC.failed : '');
    });
  }, []);
  useEffect(check, [check]);

  const useThis = (id: ToolId, path: string) => {
    if (!mayInstall()) return;
    void runtimeExec('local', 'dmux-host', ['apply', '--use', `${id}=${path}`]).then(check);
  };
  const update = (id: ToolId) => setChoices((c) => ({ ...c, updates: [...c.updates, id] }));

  const backButton = canGoBack ? back : undefined;
  if (read.kind === 'failed') {
    return (
      <StepFrame step={step} heading={CHECK_MAC.titleChecking} body={CHECK_MAC.body} back={backButton} announce={CHECK_MAC.failed}
        primary={{ label: CHECK_MAC.tryAgain, onPress: check }}>
        <p className={css.checkSentence} role="alert">{CHECK_MAC.failed}</p>
        <pre className={css.details}>{read.detail}</pre>
      </StepFrame>
    );
  }

  const probe = read.kind === 'plan' ? read.plan.probe : read.kind === 'probe' ? read.probe : null;
  const plan = read.kind === 'plan' ? read.plan : null;
  const tmuxItem = plan?.items.find((i) => i.id === 'tmux');
  const rows = checkRows(probe, choices, { useThis, update }, tmuxItem?.version ?? null);
  const items = chosenItems(plan, choices);
  const count = plan ? items.length : probe ? countFromProbe(probe, choices) : 0;
  const size = plan ? sizeText(items.reduce((n, i) => n + (i.size ?? 0), 0)) : null;
  const codexMissing = probe?.find((r) => r.id === 'codex')?.state === 'missing';
  const heading = !probe ? CHECK_MAC.titleChecking : count === 0 ? CHECK_MAC.titleReady : CHECK_MAC.titleCount(count);

  const estimate = plan
    ? estimateText(items)
    : probe && count > 0 && (() => { const a = probe.find((r) => r.id === 'apple-tools'); return !!a && a.state !== 'ready'; })()
      ? estimateText([{ id: 'apple-tools', size: null }])
      : null;

  const forward = () => {
    const found = Object.fromEntries((probe ?? []).map((r) => [r.id, r.version ?? null]));
    if (count === 0) {
      prove({ withCodex: choices.withCodex, updates: choices.updates, found });
      saveThisMac();
      if (mode === 'dialog') close();
      else go('seat-add');
      return;
    }
    // INSTALL on this screen starts the install: the next screen reads autoStart.
    prove({ withCodex: choices.withCodex, updates: choices.updates, found, autoStart: true });
    go('mac-install');
  };

  return (
    <StepFrame
      step={step}
      heading={heading}
      body={CHECK_MAC.body}
      back={backButton}
      announce={probe ? heading : announce}
      foot={probe && count > 0 ? CHECK_MAC.summary(count, size, estimate) : undefined}
      primary={probe ? {
        label: count === 0 ? CHECK_MAC.continue : CHECK_MAC.install,
        onPress: forward,
        disabled: needsPerson(probe),
      } : undefined}
    >
      <CheckList rows={rows} label={CHECK_MAC.titleChecking} />
      {codexMissing && (
        <label className={css.checkPurpose} data-also-codex="">
          <input
            type="checkbox"
            checked={choices.withCodex}
            onChange={(e) => setChoices((c) => ({ ...c, withCodex: e.target.checked }))}
          />{' '}
          {CHECK_MAC.alsoCodex}
        </label>
      )}
    </StepFrame>
  );
}
