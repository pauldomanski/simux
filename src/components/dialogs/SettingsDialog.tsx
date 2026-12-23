


import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  NO_KEYCHAIN_HERE, removeCredential, setCredential, useCredentialPresence,
} from '../../lib/credentials';
import { useStore } from '../../store/useStore';
import { previewInboxSound } from '../../lib/inboxSound';
import { INBOX_SOUND_NAMES } from '../../lib/inboxSoundNames';
import { useModalFocus } from '../../lib/modalFocus';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { useBackdropDismiss } from './useBackdropDismiss';
import { TERMINAL_SCALE_MAX, TERMINAL_SCALE_MIN } from '../../types/estate';
import SetupSection from '../onboarding/hello/SetupSection';
import SetGlyph from '../avatar/SetGlyph';
import ov from './overlay.module.css';
import css from './SettingsDialog.module.css';
import { ThemePicker } from './ThemePicker';
import { lineWords, restartToUpdate, settingsWords, useAppUpdate } from '../../lib/appUpdate';
import { macZone } from '../../lib/macClock';

/** Join class names, dropping the empty conditional branches. */
function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export interface SettingsDialogProps {
  /** Where focus goes if whatever opened this dialog is gone by the time it
   *  closes. `useModalFocus` calls it only when the opener is lost. */
  onFocusTerminal?: () => void;
}

/** The size chips, GENERATED from the constants the store clamps against.
 *  Never a literal `[11,12,13,14,15,16]`: there are already two hand-written
 *  copies of that range (the constants and persist.ts's reader gate), and a
 *  third in a component is how the third one goes stale. Six chips today
 *  because the range is six wide; if a constant moves, the row moves. */
const SIZES = Array.from(
  { length: TERMINAL_SCALE_MAX - TERMINAL_SCALE_MIN + 1 },
  (_, i) => TERMINAL_SCALE_MIN + i,
);

/** One chip group. `aria-pressed` is what tells a screen reader which option is
 *  live, and it is the same shape Add agent's RUNTIME and PROJECT chips use.
 *
 *  `focusFirst` puts React's `autoFocus` on the first chip, and exactly one
 *  group in this dialog passes it. `useModalFocus` guarantee 1 skips its own
 *  ENTER when the surface has already claimed focus, so this is what decides
 *  where the keyboard lands; without it the trap takes `focusableWithin(panel)[0]`,
 *  which is the ✕ in the head. */
function Chips(
  { label, options, focusFirst }: {
    label: string;
    options: { key: string; text: string; on: boolean; set: () => void }[];
    focusFirst?: boolean;
  },
): JSX.Element {
  /* A NEUTRAL SEGMENTED CONTROL (tile 6 of the nine screens, passed 8 Oct 2026 at 03:53Z): one recessed track with a
   * hairline, the chosen segment lit in the register's own neutral key, never clay, so Done stays the only accent. */
  return (
    <div className={css.seg} role="group" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={o.key}
          type="button"
          className={cn(css.segButton, o.on && css.segOn)}
          aria-pressed={o.on}
          autoFocus={focusFirst && i === 0}
          onClick={o.set}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}

/** One setting as tile 6 draws it: its name in plain words, one help line under it, and its control at the right. */
function Row(
  { label, help, children }: { label: string; help: ReactNode; children: ReactNode },
): JSX.Element {
  return (
    <div className={css.row} data-settings-row={label}>
      <div className={css.words}>
        <span className={css.name}>{label}</span>
        <span className={css.help} data-settings-help="">{help}</span>
      </div>
      {children}
    </div>
  );
}

/** A group's label, muted (tile 6): it names the rows under it and never competes with Done. */
function Group({ name }: { name: string }): JSX.Element {
  return <div className={css.group} data-settings-group="">{name}</div>;
}



function UpdatesSection(): JSX.Element | null {
  const update = useAppUpdate();
  const words = settingsWords(update, Date.now(), macZone());
  if (words === null) return null;
  const line = lineWords(update);
  return (
    <>
      <Group name="Updates" />
      <Row
        label="SIMUX updates"
        help={(
          <>
            <span data-settings-update={update.phase}>{words.line}</span>
            {words.reason !== null && (
              <span className={css.updateReason} data-settings-update-reason="">What it said: {words.reason}</span>
            )}
          </>
        )}
      >
        {update.phase === 'ready' && line !== null && line.press !== null ? (
          <button type="button" className={css.updatePress} data-settings-update-press="" onClick={() => void restartToUpdate()}>
            {line.press}
          </button>
        ) : null}
      </Row>
    </>
  );
}

/** The one provider this build carries. The chip row keeps the pick SHAPE the
 *  chat's own doors use, so a second provider lands as a second chip and not
 *  as a redesign; with one option the pressed chip simply stays pressed. */
const PROVIDERS = ['anthropic'] as const;

type CredMutation =
  | { kind: 'idle' }
  | { kind: 'storing'; reference: string; attempt: number }
  | { kind: 'removing'; reference: string; attempt: number };

/** What a store or remove last said, bound to the act that earned it. */
type CredOutcome = {
  reference: string;
  attempt: number;
  good: boolean;
  text: string;
} | null;

const IDLE_CREDENTIAL_MUTATION: CredMutation = { kind: 'idle' };

function credentialFailure(action: 'store' | 'remove'): string {
  return action === 'store'
    ? 'The keychain did not store this secret.'
    : 'The keychain did not remove this secret.';
}

/**
 * THE PROVIDER CREDENTIAL SECTION (RUNLAWS, r18 P1 one).
 *
 * Before this section existed, the account picker manufactured a reference
 * like `anthropic:account:ops`, the composer armed on the mere string, and a
 * fresh Mac's send failed with "add one in Settings" while Settings had no
 * credential surface at all. This is that surface: name the account, paste
 * the key, STORE writes it through the credentials bridge to the macOS
 * keychain, REPLACE is the same act over an existing row, and REMOVE deletes
 * the named row. The secret exists in this component's state between paste
 * and store. A completion clears it only while that same attempt still owns
 * the form.
 *
 * THE PRESENCE LINE IS THE KEYCHAIN'S OWN ANSWER, through the same cached
 * probe the composer arms Send with, so what this section says and whether
 * Send lights can never disagree. In the browser preview the probe refuses
 * and the section says so; there is nothing to store into there.
 */
function CredentialSection(): JSX.Element {
  const [provider] = useState<(typeof PROVIDERS)[number]>('anthropic');
  const [account, setAccount] = useState('');
  const [secret, setSecret] = useState('');
  const [mutation, setMutation] = useState<CredMutation>(IDLE_CREDENTIAL_MUTATION);
  const [outcome, setOutcome] = useState<CredOutcome>(null);
  const mutationRef = useRef<CredMutation>(IDLE_CREDENTIAL_MUTATION);
  const nextAttempt = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      mutationRef.current = IDLE_CREDENTIAL_MUTATION;
    };
  }, []);

  /* The reference this section will write, formed the way the chat's account
   * door forms it, so both surfaces always name one row. */
  const nameOk = /^[!-~]+$/.test(account);
  const reference = nameOk ? `${provider}:account:${account}` : null;
  const presence = useCredentialPresence(reference ?? undefined);

  const stored = reference !== null && presence.kind === 'present';
  const canAsk = reference !== null && presence.kind !== 'unknown';
  const storeWord = stored ? 'Replace' : 'Store';
  const busy = mutation.kind !== 'idle';

  const presenceLine = reference === null
    ? 'Name the account to form the reference.'
    : presence.kind === 'unknown'
      ? presence.detail === NO_KEYCHAIN_HERE
        ? NO_KEYCHAIN_HERE
        : 'The keychain could not be checked.'
      : presence.kind === 'checking'
        ? 'Asking the keychain.'
        : stored
          ? `A secret is stored for ${reference}.`
          : `No secret is stored for ${reference}.`;

  /* A field edit invalidates the pending attempt but keeps both acts locked
   * until its call returns. That completion can release the lock and nothing
   * else on the form. */
  const reviseMutation = (): void => {
    const current = mutationRef.current;
    if (current.kind === 'idle') return;
    const revised = { ...current, attempt: ++nextAttempt.current };
    mutationRef.current = revised;
    setMutation(revised);
  };

  const settleMutation = (
    operation: Exclude<CredMutation, { kind: 'idle' }>,
    good: boolean,
  ): void => {
    if (!mounted.current) return;
    const current = mutationRef.current;
    if (current.kind !== operation.kind
      || current.reference !== operation.reference
      || current.attempt !== operation.attempt) {
      mutationRef.current = IDLE_CREDENTIAL_MUTATION;
      setMutation(IDLE_CREDENTIAL_MUTATION);
      return;
    }
    const action = operation.kind === 'storing' ? 'store' : 'remove';
    const text = good
      ? operation.kind === 'storing'
        ? `Stored the secret for ${operation.reference}.`
        : `Removed the secret for ${operation.reference}.`
      : credentialFailure(action);
    setOutcome({
      reference: operation.reference,
      attempt: operation.attempt,
      good,
      text,
    });
    if (operation.kind === 'storing') {
      /* Only the store that still owns this form may clear its secret. */
      setSecret('');
    }
    mutationRef.current = IDLE_CREDENTIAL_MUTATION;
    setMutation(IDLE_CREDENTIAL_MUTATION);
  };

  const store = (): void => {
    if (reference === null || secret === '' || mutationRef.current.kind !== 'idle') return;
    const operation: Exclude<CredMutation, { kind: 'idle' }> = {
      kind: 'storing', reference, attempt: ++nextAttempt.current,
    };
    mutationRef.current = operation;
    setMutation(operation);
    void setCredential(reference, secret).then(
      () => settleMutation(operation, true),
      () => settleMutation(operation, false),
    );
  };

  const remove = (): void => {
    if (reference === null || mutationRef.current.kind !== 'idle') return;
    const operation: Exclude<CredMutation, { kind: 'idle' }> = {
      kind: 'removing', reference, attempt: ++nextAttempt.current,
    };
    mutationRef.current = operation;
    setMutation(operation);
    void removeCredential(reference).then(
      () => settleMutation(operation, true),
      () => settleMutation(operation, false),
    );
  };

  /* THE CREDENTIAL AS TILE 6 DRAWS IT: the group's muted label, the provider as a quiet badge, the account's field with
   * its name inside it and the one help line under it, then the key's field beside its Store button with the set's key
   * mark. What the keychain says (stored, not stored, the outcome of a press) still follows, in its own words. */
  return (
    <div className={css.cred} data-cred-section="">
      <Group name="Provider credential" />
      <div className={css.badgeRow} role="group" aria-label="Credential provider">
        {PROVIDERS.map((p) => (
          <button key={p} type="button" className={css.badge} aria-pressed={provider === p}>{p}</button>
        ))}
      </div>
      <label className={css.inField}>
        <span className={css.fieldName}>Account name</span>
        <input
          className={css.fieldInput}
          data-cred-account=""
          aria-label="Account name"
          autoComplete="off"
          spellCheck={false}
          value={account}
          onChange={(e) => {
            reviseMutation();
            setAccount(e.target.value);
            setOutcome(null);
          }}
        />
      </label>
      <span className={css.help} data-cred-help="">The name SIMUX shows for this key.</span>
      {account !== '' && (
        <span className={css.help} data-cred-presence={presence.kind}>
          {presenceLine}
        </span>
      )}
      <div className={css.keyRow}>
        <label className={css.inField}>
          <span className={css.fieldName}>Key</span>
          <input
            className={css.fieldInput}
            type="password"
            data-cred-secret=""
            aria-label="Secret"
            placeholder="Paste the key"
            autoComplete="off"
            spellCheck={false}
            value={secret}
            onChange={(e) => {
              reviseMutation();
              setSecret(e.target.value);
              setOutcome(null);
            }}
          />
        </label>
        <button
          type="button"
          className={css.store}
          data-cred-store=""
          disabled={!canAsk || secret === '' || busy}
          onClick={store}
        >
          <SetGlyph name="ctl-key" size={13} />
          {storeWord}
        </button>
        {stored && (
          <button
            type="button"
            className={css.store}
            data-cred-remove=""
            aria-label={`Remove the secret for ${reference}`}
            disabled={busy}
            onClick={remove}
          >
            Remove
          </button>
        )}
      </div>
      {outcome !== null && (
        <span className={outcome.good ? css.help : `${css.help} ${css.warn}`} data-cred-outcome={outcome.good ? 'good' : 'bad'}>
          {outcome.text}
        </span>
      )}
    </div>
  );
}

export function SettingsDialog({ onFocusTerminal }: SettingsDialogProps) {
  const open = useStore((s) => s.settingsOpen);
  const compact = useStore((s) => s.compact);
  const scale = useStore((s) => s.terminalScale);
  const tooltips = useStore((s) => s.tooltips);
  const composerField = useStore((s) => s.composerField);
  const inboxSound = useStore((s) => s.inboxSound);
  const inboxSoundPick = useStore((s) => s.inboxSoundPick);

  /* The one focus trap, shared with the palette and the three other dialogs.
   * `aria-modal` on the panel below is a claim about this. */
  const panelRef = useModalFocus(open, { onOpenerLost: onFocusTerminal });

  const close = () => useStore.getState().setSettingsOpen(false);

  /* A press that began on a control and a release on the dim area is a slipped
   * gesture, not a dismissal. See useBackdropDismiss. */
  const backdrop = useBackdropDismiss(close);

  /* One shared top layer order with the dock menus and every other dialog. */
  useEffect(() => {
    if (!open) return undefined;
    return armEscapeLayer(() => close());
  }, [open]);

  if (!open) return null;

  /* The store is read at the moment of the click rather than captured in a
   * render closure, because the store is the only state this dialog holds and
   * the setter it wants is always the current one. Nothing else can move these
   * fields while the panel is up: `overlayIsOpen` counts `settingsOpen`, so
   * `gateAction` refuses every chord and every native menu item but
   * `closeOverlays`, `setSettingsOpen` closes the palette on the way in, and
   * App.tsx marks the three bands inert. */
  const store = () => useStore.getState();

  return (
    <div
      className={`${ov.overlay} ${ov.overlaySettings}`}
      role="presentation"
      /* Same rule the other three dialogs and the palette take: a drag that
       * leaves the panel and lets go on the dim area is not a request to close. */
      {...backdrop}
    >
      <div
        ref={panelRef}
        className={`${ov.panel} ${css.panel}`}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
      >
        {/* THE HEAD AS TILE 6 DRAWS IT (the nine screens, passed 8 Oct 2026 at 03:53Z): the set's settings mark on a
            hairline key, the word Settings, and a close in the set's thin line. */}
        <div className={css.head} data-settings-head="">
          <span className={css.headMark} aria-hidden="true"><SetGlyph name="ctl-settings" size={15} /></span>
          <span className={css.title}>Settings</span>
          <button type="button" className={`${css.close} hit-target`} aria-label="Close" onClick={close}>
            <SetGlyph name="ctl-close" size={13} />
          </button>
        </div>

        <div className={css.body}>
          <Group name="Look" />
          <ThemePicker />

          <Row label="Rail density" help="How much room each lane takes on the left.">
            <Chips
              label="Rail density"
              options={[
                { key: 'roomy', text: 'Comfortable', on: !compact, set: () => store().setCompact(false) },
                { key: 'dense', text: 'Compact', on: compact, set: () => store().setCompact(true) },
              ]}
            />
          </Row>

          {
}
          <Row label="Type size" help="The size of the chat and terminal text.">
            <Chips
              label="Type size"
              options={SIZES.map((n) => ({
                key: String(n),
                text: String(n),
                on: scale === n,
                // The store's own setter, which clamps to the same constants
                // these chips were generated from.
                set: () => store().setTerminalScale(n),
              }))}
            />
          </Row>

          <Group name="Chat" />
          <Row label="Message box" help="Keep the box under the chat open.">
            <Chips
              label="Composer field"
              options={[
                { key: 'open', text: 'Open', on: composerField === 'open', set: () => store().setComposerField('open') },
                { key: 'closed', text: 'Closed', on: composerField === 'closed', set: () => store().setComposerField('closed') },
              ]}
            />
          </Row>

          <Row label="Tooltips" help="Show a short name when you point at a control.">
            <Chips
              label="Tooltips"
              options={[
                { key: 'on', text: 'On', on: tooltips, set: () => store().setTooltips(true) },
                { key: 'off', text: 'Off', on: !tooltips, set: () => store().setTooltips(false) },
              ]}
            />
          </Row>

          {/* What turning them off actually costs, ONE SENTENCE AT THE MOMENT
              OF THE ACT (the MENUS round): drawn only while OFF is the live
              choice. `role="status"`, so the cost is announced on the press
              that incurs it. */}
          {!tooltips && (
            <span className={`${css.help} ${css.warn}`} role="status" data-dmux-tooltips-cost="">
              Off also hides the few reasons that live only in a tooltip. Every control
              keeps its name for a screen reader.
            </span>
          )}

          <Row label="Inbox sound" help="A soft sound when a note needs you.">
            <Chips
              label="Play a sound for notes that need you"
              options={[
                { key: 'on', text: 'On', on: inboxSound, set: () => store().setInboxSound(true) },
                { key: 'off', text: 'Off', on: !inboxSound, set: () => store().setInboxSound(false) },
              ]}
            />
          </Row>

          {
}
          <Row label="Sound" help="Which sound plays for a note that needs you.">
            <Chips
              label="Sound for notes that need you"
              options={INBOX_SOUND_NAMES.map((name) => ({
                key: name,
                text: name.charAt(0).toUpperCase() + name.slice(1),
                on: inboxSoundPick === name,
                set: () => {
                  store().setInboxSoundPick(name);
                  previewInboxSound(name);
                },
              }))}
            />
          </Row>

          {
}

          <CredentialSection />

          {
}
          <SetupSection />

          {
}
          <UpdatesSection />
        </div>

        <div className={css.foot}>
          <button type="button" className={css.done} onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
