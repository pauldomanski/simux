/* S5, Connect a Linux server (DESIGN.md section 6).
 *
 * The hosts in the person's SSH settings as chips, then ADDRESS and USER, with
 * PORT and NAME under "More options". CONNECT checks, in order, that the name
 * resolves, that the port answers and that SSH answers with a host key, and
 * shows the row that failed with its one action. Then it reads the server's
 * host key: a key this Mac already trusts goes straight to S7, anything else
 * to S6. Nothing is written here.
 */

import { useEffect, useRef, useState } from 'react';
import { hostKeyScan, serverReach, sshConfigHosts } from '../../../lib/onboarding/client';
import type { SshConfigHost } from '../../../lib/onboarding/types';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { CheckList } from '../CheckRow';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import overlay from '../../dialogs/overlay.module.css';
import { SERVER, defaultName, draftOf, reachFailure, reachRows, type ServerDraft } from './serverSetup';

type Phase = 'idle' | 'checking' | 'ok';
interface Failed { row: 'address' | 'port' | 'ssh'; sentence: string; action: 'edit-address' | 'try-again' | 'change-port' }

export default function ServerAddress({ step, go, back, canGoBack, prove }: StepProps): JSX.Element {
  const record = useOnboardingStore((st) => st.record);
  const saved = draftOf(record);
  const [hosts, setHosts] = useState<SshConfigHost[]>([]);
  const [alias, setAlias] = useState<SshConfigHost | null>(saved?.alias ? { alias: saved.alias, ...saved.profile } : null);
  const [address, setAddress] = useState(saved?.address ?? '');
  const [user, setUser] = useState(saved?.user ?? '');
  const [port, setPort] = useState(String(saved?.port ?? 22));
  const [name, setName] = useState(saved?.name ?? '');
  const [more, setMore] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [failed, setFailed] = useState<Failed | null>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const portRef = useRef<HTMLInputElement>(null);
  const s = SERVER.address;

  useEffect(() => {
    let live = true;
    void sshConfigHosts().then((answer) => { if (live && answer.kind === 'ok') setHosts(answer.value); });
    return () => { live = false; };
  }, []);

  const choose = (host: SshConfigHost) => {
    setAlias(host);
    setAddress(host.hostName ?? host.alias);
    setUser(host.user ?? '');
    setPort(String(host.port ?? 22));
    setName(host.alias);
    setFailed(null);
  };

  const portNumber = Number.parseInt(port, 10);
  const portOk = /^\d+$/.test(port) && portNumber > 0 && portNumber < 65536;
  const ready = address.trim().length > 0 && (user.trim().length > 0 || !!alias) && portOk && phase !== 'checking';

  const connect = async () => {
    if (!ready) return;
    const where = address.trim();
    setPhase('checking');
    setFailed(null);
    const reach = await serverReach(where, portNumber);
    if (reach.kind !== 'ok') {
      setPhase('idle');
      setFailed(reach.kind === 'refused'
        ? { row: 'address', sentence: s.resolve(where), action: 'edit-address' }
        : { row: 'address', sentence: s.couldntCheck(where), action: 'try-again' });
      return;
    }
    const failure = reachFailure(reach.value, where, portNumber);
    if (failure) {
      setPhase('idle');
      setFailed(failure);
      return;
    }
    const scan = await hostKeyScan(where, portNumber);
    if (scan.kind !== 'ok') {
      setPhase('idle');
      setFailed({ row: 'ssh', sentence: s.noHostKey(where), action: 'try-again' });
      return;
    }
    setPhase('ok');
    const draft: ServerDraft = {
      address: where,
      user: user.trim(),
      port: portNumber,
      name: name.trim() || defaultName(where),
      ...(alias ? { alias: alias.alias, profile: { user: alias.user, port: alias.port } } : {}),
      scan: scan.value,
    };
    prove({ ...draft });
    go(scan.value.known === 'match' ? 'server-key' : 'server-trust');
  };

  const act = (action: Failed['action']) => {
    if (action === 'edit-address') {
      setFailed(null);
      addressRef.current?.focus();
      addressRef.current?.select();
    } else if (action === 'change-port') {
      setFailed(null);
      setMore(true);
      setTimeout(() => { portRef.current?.focus(); portRef.current?.select(); }, 0);
    } else {
      void connect();
    }
  };
  const label = (action: Failed['action']) =>
    action === 'edit-address' ? s.editAddress : action === 'change-port' ? s.changePort : s.tryAgain;

  const rows = reachRows(Number.isFinite(portNumber) ? portNumber : 22, phase, failed
    ? { ...failed, action: { label: label(failed.action), onPress: () => act(failed.action) } }
    : null);
  const showRows = phase !== 'idle' || !!failed;

  return (
    <StepFrame
      step={step}
      subline={s.subline}
      heading={s.title}
      body={s.body}
      back={canGoBack ? back : undefined}
      announce={failed?.sentence ?? ''}
      primary={{ label: s.connect, onPress: () => { void connect(); }, disabled: !ready }}
    >
      {hosts.length > 0 && (
        <div className={overlay.field}>
          <span className={overlay.fieldLabel}>{s.fromSettings}</span>
          <div className={overlay.chips} role="group" aria-label={s.fromSettings}>
            {hosts.map((host) => (
              <button
                key={host.alias}
                type="button"
                className={`${overlay.chip} ${alias?.alias === host.alias ? overlay.chipOn : ''}`}
                aria-pressed={alias?.alias === host.alias}
                onClick={() => choose(host)}
                data-ssh-host={host.alias}
              >
                {host.alias}
              </button>
            ))}
          </div>
        </div>
      )}
      <label className={overlay.field}>
        <span className={overlay.labelRow}>
          <span className={overlay.fieldLabel}>{s.addressLabel}</span>
          <span className={overlay.aside}>{s.addressHint}</span>
        </span>
        <input
          ref={addressRef}
          className={overlay.input}
          value={address}
          placeholder={s.addressPlaceholder}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(e) => { setAddress(e.target.value); setAlias(null); setFailed(null); }}
          data-field="address"
        />
      </label>
      <label className={overlay.field}>
        <span className={overlay.labelRow}>
          <span className={overlay.fieldLabel}>{s.userLabel}</span>
          <span className={overlay.aside}>{s.userHint}</span>
        </span>
        <input
          className={overlay.input}
          value={user}
          placeholder={s.userPlaceholder}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(e) => { setUser(e.target.value); setFailed(null); }}
          data-field="user"
        />
      </label>
      <button type="button" className={overlay.advancedButton} aria-expanded={more} onClick={() => setMore((m) => !m)}>
        {s.moreOptions}
      </button>
      {more && (
        <div className={overlay.advancedFields}>
          <label className={overlay.field}>
            <span className={overlay.fieldLabel}>{s.portLabel}</span>
            <input
              ref={portRef}
              className={overlay.input}
              value={port}
              inputMode="numeric"
              onChange={(e) => { setPort(e.target.value); setFailed(null); }}
              data-field="port"
            />
          </label>
          <label className={overlay.field}>
            <span className={overlay.labelRow}>
              <span className={overlay.fieldLabel}>{s.nameLabel}</span>
              <span className={overlay.aside}>{s.nameHint}</span>
            </span>
            <input
              className={overlay.input}
              value={name}
              placeholder={defaultName(address)}
              onChange={(e) => setName(e.target.value)}
              data-field="name"
            />
          </label>
        </div>
      )}
      {showRows && <CheckList rows={rows} label={s.title} />}
    </StepFrame>
  );
}
