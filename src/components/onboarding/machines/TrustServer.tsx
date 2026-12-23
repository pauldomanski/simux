/* S6, Is this your server? (DESIGN.md section 6).
 *
 * The first time this Mac connects to a server, the person sees its host key's
 * fingerprint the way ssh prints it and trusts it by pressing TRUST THIS
 * SERVER; only that press adds a line to known_hosts, and the native side
 * checks the key it writes against the fingerprint shown here. A key that
 * differs from the saved one is refused: CANCEL is the primary, and "I rebuilt
 * this server" replaces the saved line only after the person types the
 * server's name. Host key checking is never turned off.
 */

import { useState } from 'react';
import { hostKeyScan, knownHostsAdd } from '../../../lib/onboarding/client';
import type { HostKeyScan } from '../../../lib/onboarding/types';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import overlay from '../../dialogs/overlay.module.css';
import css from '../SetupSheet.module.css';
import { SERVER, draftOf } from './serverSetup';

export default function TrustServer({ step, go, back, canGoBack, prove }: StepProps): JSX.Element {
  const record = useOnboardingStore((st) => st.record);
  const draft = draftOf(record);
  const [scan, setScan] = useState<HostKeyScan | null>(draft?.scan ?? null);
  const [problem, setProblem] = useState<'moved' | 'save' | null>(null);
  const [whereOpen, setWhereOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const t = SERVER.trust;
  const leave = canGoBack ? back : () => go('server-address');

  if (!draft || !scan) {
    return <StepFrame step={step} subline={t.subline} heading={t.title} back={leave} primary={{ label: t.cancel, onPress: leave }} />;
  }

  const trust = async (replace: boolean) => {
    setBusy(true);
    setProblem(null);
    const answer = await knownHostsAdd(draft.address, draft.port, scan.fingerprint, replace);
    setBusy(false);
    if (answer.kind === 'ok') {
      prove({ fingerprint: scan.fingerprint, keyType: scan.keyType, replaced: replace });
      go('server-key');
    } else if (answer.kind === 'refused' && answer.detail === t.changedTitle) {
      setScan({ ...scan, known: 'changed' });
    } else if (answer.kind === 'refused' && answer.detail === t.keyMoved) {
      setProblem('moved');
    } else {
      setProblem('save');
    }
  };

  const checkAgain = async () => {
    setProblem(null);
    const answer = await hostKeyScan(draft.address, draft.port);
    if (answer.kind === 'ok') setScan(answer.value);
    else setProblem('save');
  };

  const printed = (fingerprint: string) => `${scan.keyType} ${fingerprint}`;
  const trouble = problem && (
    <div className={css.checkMore} role="alert">
      <p className={css.checkSentence}>{problem === 'moved' ? t.keyMoved : t.couldntSave}</p>
      <div className={css.checkActions}>
        <button type="button" className={overlay.primary} onClick={() => { void (problem === 'moved' ? checkAgain() : trust(scan.known === 'changed')); }}>
          {problem === 'moved' ? t.checkAgain : t.tryAgain}
        </button>
      </div>
    </div>
  );

  if (scan.known === 'changed') {
    const nameMatches = typed.trim() === draft.name;
    return (
      <StepFrame
        step={step}
        subline={t.subline}
        heading={t.changedTitle}
        body={t.changedBody}
        back={leave}
        announce={t.changedTitle}
        primary={{ label: t.cancel, onPress: leave }}
        secondary={confirming ? undefined : { label: t.rebuilt, onPress: () => setConfirming(true) }}
      >
        <dl className={css.checks} data-fingerprints="">
          <dt className={css.checkName}>{t.saved}</dt>
          <dd className={css.checkFound} data-fingerprint="saved">{printed(scan.savedFingerprint ?? '')}</dd>
          <dt className={css.checkName}>{t.now}</dt>
          <dd className={css.checkFound} data-fingerprint="now">{printed(scan.fingerprint)}</dd>
        </dl>
        {confirming && (
          <label className={overlay.field}>
            <span className={overlay.fieldLabel}>{t.typeName(draft.name)}</span>
            <input className={overlay.input} value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} data-field="confirm-name" />
            <button
              type="button"
              className={`${overlay.primary} ${nameMatches && !busy ? '' : overlay.primaryOff}`}
              disabled={!nameMatches || busy}
              onClick={() => { void trust(true); }}
            >
              {t.replace}
            </button>
          </label>
        )}
        {trouble}
      </StepFrame>
    );
  }

  return (
    <StepFrame
      step={step}
      subline={t.subline}
      heading={t.title}
      body={t.body(draft.name)}
      back={leave}
      announce={problem ? (problem === 'moved' ? t.keyMoved : t.couldntSave) : ''}
      primary={{ label: t.trust, onPress: () => { void trust(false); }, disabled: busy }}
      secondary={{ label: t.cancel, onPress: leave }}
    >
      <p className={css.checkFound} data-fingerprint="now">{printed(scan.fingerprint)}</p>
      <button type="button" className={css.link} aria-expanded={whereOpen} onClick={() => setWhereOpen((o) => !o)}>
        {t.whereLink}
      </button>
      {whereOpen && <p className={css.checkSentence}>{t.whereText}</p>}
      {trouble}
    </StepFrame>
  );
}
