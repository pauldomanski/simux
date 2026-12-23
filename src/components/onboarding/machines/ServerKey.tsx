/* S7, Let DMUX sign in to the server (DESIGN.md section 6).
 *
 * First DMUX quietly tries the keys this Mac can already use, in BatchMode so
 * nothing prompts. When none works, the person creates a key for DMUX or
 * chooses one of theirs, and puts it on the server: in a visible terminal
 * that runs the standard copy command and takes their password (DMUX never
 * sees it), or by pasting one line into their provider's console. Either way
 * the proof is a fresh connection with only that key and no password allowed.
 */

import { useCallback, useEffect, useState } from 'react';
import { runtimePty, sshKeyCreate, sshKeyList, sshKeyProbe } from '../../../lib/onboarding/client';
import { wirePtyEvents } from '../../../lib/pty';
import type { SshKey } from '../../../lib/onboarding/types';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { OptionCards } from '../OptionCard';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import { VisibleTerminal } from '../VisibleTerminal';
import overlay from '../../dialogs/overlay.module.css';
import css from '../SetupSheet.module.css';
import { SERVER, consoleLine, copyKeyArgs, draftOf, passwordAllowed, serverHost } from './serverSetup';

const DMUX_KEY = 'dmux_ed25519';
/** How long "Signed in with your key" stays before setup moves on (DESIGN.md S7). */
export const QUIET_CONTINUE_MS = 1000;

type Phase = 'trying' | 'quiet-ok' | 'choose' | 'terminal' | 'proving' | 'proved';
type Problem = 'rejected' | 'no-password' | 'no-terminal' | 'no-key' | null;

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard?.writeText(text);
  } catch {
    /* The line stays on screen to select by hand. */
  }
}

export default function ServerKey({ step, go, back, canGoBack, prove }: StepProps): JSX.Element {
  const record = useOnboardingStore((st) => st.record);
  const draft = draftOf(record);
  const k = SERVER.key;
  const [phase, setPhase] = useState<Phase>('trying');
  const [keys, setKeys] = useState<SshKey[]>([]);
  const [source, setSource] = useState<'create' | 'existing'>('create');
  const [chosen, setChosen] = useState<string>('');
  const [way, setWay] = useState<'password' | 'console'>('password');
  const [key, setKey] = useState<SshKey | null>(null);
  const [ptyId, setPtyId] = useState<string | null>(null);
  const [quietKey, setQuietKey] = useState('');
  const [problem, setProblem] = useState<Problem>(null);
  const [detail, setDetail] = useState('');
  const name = draft?.name ?? '';

  const finish = useCallback((identity: string | null, keyName: string) => {
    if (!draft) return;
    prove({ host: serverHost(draft, identity), identity, keyName });
    go('server-check');
  }, [draft, go, prove]);

  // The quiet first try, then the keys in ~/.ssh.
  useEffect(() => {
    if (!draft) return undefined;
    let live = true;
    void (async () => {
      const quiet = await sshKeyProbe(serverHost(draft, null), null);
      if (!live) return;
      if (quiet.kind === 'ok' && quiet.value.signedIn) {
        setQuietKey(quiet.value.keyName);
        setPhase('quiet-ok');
        return;
      }
      const list = await sshKeyList();
      if (!live) return;
      const found = list.kind === 'ok' ? list.value : [];
      setKeys(found);
      setChosen(found.find((x) => x.name !== DMUX_KEY)?.path ?? found[0]?.path ?? '');
      setPhase('choose');
    })();
    return () => { live = false; };
    // Once per visit: the draft is fixed while this screen is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (phase !== 'quiet-ok') return undefined;
    const timer = setTimeout(() => finish(null, quietKey), QUIET_CONTINUE_MS);
    return () => clearTimeout(timer);
  }, [phase, quietKey, finish]);

  /** The key this person uses: DMUX's own (made once, found after), or theirs. */
  const ensureKey = useCallback(async (): Promise<SshKey | null> => {
    if (source === 'existing') return keys.find((x) => x.path === chosen) ?? null;
    const mine = keys.find((x) => x.name === DMUX_KEY);
    if (mine) return mine;
    const made = await sshKeyCreate(DMUX_KEY);
    if (made.kind !== 'ok') return null;
    setKeys((list) => [...list, made.value]);
    return made.value;
  }, [source, keys, chosen]);

  // The console way shows the key, so it needs the key first.
  useEffect(() => {
    if (phase !== 'choose' || way !== 'console') return;
    let live = true;
    void ensureKey().then((next) => {
      if (!live) return;
      setKey(next);
      if (!next) setProblem('no-key');
    });
    return () => { live = false; };
  }, [phase, way, ensureKey]);

  const proveKey = useCallback(async (use: SshKey, viaPassword: boolean) => {
    if (!draft) return;
    setPhase('proving');
    setProblem(null);
    const answer = await sshKeyProbe(serverHost(draft, null), use.path);
    if (answer.kind === 'ok' && answer.value.signedIn) {
      setKey(use);
      setPhase('proved');
      return;
    }
    const said = answer.kind === 'ok' ? answer.value.detail : answer.detail;
    setDetail(said);
    setPhase('choose');
    if (viaPassword && !passwordAllowed(said)) {
      setWay('console');
      setProblem('no-password');
    } else {
      setProblem('rejected');
    }
  }, [draft]);

  const onExit = useCallback(() => {
    setPtyId(null);
    if (key) void proveKey(key, true);
  }, [key, proveKey]);

  const addWithPassword = async () => {
    if (!draft) return;
    setProblem(null);
    const use = await ensureKey();
    if (!use) { setProblem('no-key'); return; }
    setKey(use);
    // The bridge first, so the password prompt reaches the terminal.
    const wired = await wirePtyEvents().then(() => null, (err: unknown) => String(err));
    const pty = wired === null
      ? await runtimePty('local', 'dmux-host', copyKeyArgs(draft, use.path))
      : { kind: 'failed' as const, detail: wired };
    if (pty.kind !== 'ok') {
      setDetail(pty.detail);
      setProblem('no-terminal');
      return;
    }
    setPtyId(pty.value.ptyId);
    setPhase('terminal');
  };

  const leave = canGoBack ? back : undefined;
  if (!draft) {
    return <StepFrame step={step} subline={k.subline} heading={k.title('')} back={leave} />;
  }

  if (phase === 'trying' || phase === 'quiet-ok' || phase === 'proving') {
    const line = phase === 'quiet-ok' ? k.signedInWith(quietKey) : phase === 'proving' ? k.proving : k.trying;
    return (
      <StepFrame step={step} subline={k.subline} heading={k.title(name)} body={k.body} back={leave} announce={line}>
        <p className={css.checkSentence} data-key-status={phase}>{line}</p>
      </StepFrame>
    );
  }

  if (phase === 'proved' && key) {
    const line = k.signedIn(name, key.name);
    return (
      <StepFrame
        step={step}
        subline={k.subline}
        heading={k.title(name)}
        body={k.body}
        back={leave}
        announce={line}
        primary={{ label: k.continue, onPress: () => finish(key.path, key.name) }}
      >
        <p className={css.checkSentence} data-key-status="proved">{line}</p>
      </StepFrame>
    );
  }

  const sentence = problem === 'rejected' ? k.rejected
    : problem === 'no-password' ? k.noPassword
      : problem === 'no-terminal' ? k.noTerminal
        : problem === 'no-key' ? k.couldntMake : '';
  const otherWays = () => { setProblem(null); setWay(way === 'password' ? 'console' : 'password'); };
  const retry = () => { if (way === 'password') void addWithPassword(); else if (key) void proveKey(key, false); };

  return (
    <StepFrame
      step={step}
      subline={k.subline}
      heading={k.title(name)}
      body={k.body}
      back={phase === 'terminal' ? undefined : leave}
      announce={sentence}
      primary={phase === 'terminal' ? undefined : way === 'password'
        ? { label: k.addKey, onPress: () => { void addWithPassword(); }, disabled: source === 'existing' && !chosen }
        : { label: k.added, onPress: () => { if (key) void proveKey(key, false); }, disabled: !key }}
    >
      <OptionCards
        label={k.title(name)}
        value={source}
        onChange={(value) => { setSource(value); setKey(null); setProblem(null); }}
        options={[
          { value: 'create', name: k.create.name, line: k.create.line },
          { value: 'existing', name: k.existing.name, line: k.existing.line, ...(keys.length ? {} : { disabled: k.noKeys }) },
        ]}
      />
      {source === 'existing' && keys.length > 0 && (
        <label className={overlay.field}>
          <span className={overlay.fieldLabel}>{k.keyMenu}</span>
          <select className={overlay.input} value={chosen} onChange={(e) => { setChosen(e.target.value); setKey(null); }} data-field="key">
            {keys.map((x) => <option key={x.path} value={x.path}>{`${x.name} · ${x.keyType} ${x.fingerprint}`}</option>)}
          </select>
        </label>
      )}
      <OptionCards
        label={k.password.name}
        value={way}
        onChange={(value) => { setWay(value); setProblem(null); }}
        options={[
          { value: 'password', name: k.password.name, line: k.password.line },
          { value: 'console', name: k.console.name, line: k.console.line },
        ]}
      />
      {way === 'password' && (phase === 'terminal'
        ? <VisibleTerminal ptyId={ptyId} sentence={k.passwordLine} onExit={onExit} />
        : <p className={css.terminalSentence}>{k.passwordLine}</p>)}
      {way === 'console' && key && (
        <div data-console-line="">
          <p className={css.checkSentence}>{k.consoleLine}</p>
          <pre className={css.details}>{consoleLine(key.publicKey)}</pre>
          <button type="button" className={overlay.cancel} onClick={() => { void copyText(consoleLine(key.publicKey)); }}>{k.copy}</button>
        </div>
      )}
      {problem && (
        <div className={css.checkMore} role="alert">
          <p className={css.checkSentence}>{sentence}</p>
          {detail && problem !== 'no-password' && <pre className={css.details}>{detail}</pre>}
          {problem !== 'no-password' && (
            <div className={css.checkActions}>
              {problem !== 'no-terminal' && (
                <button type="button" className={overlay.primary} onClick={retry}>{k.tryAgain}</button>
              )}
              <button type="button" className={overlay.cancel} onClick={otherWays}>{k.otherWays}</button>
            </div>
          )}
        </div>
      )}
    </StepFrame>
  );
}
