/* S1, Welcome (DESIGN.md section 6).
 *
 * Says what DMUX does and starts or resumes setup. Five states, decided from
 * three checks: the macOS version meets the floor, DMUX's data folder is
 * writable, and a saved setup record exists and is one this build reads.
 *
 *   fresh    no record, or a record still at Welcome
 *   resume   a record that stopped at a later screen
 *   old      macOS older than 13
 *   unsaved  DMUX cannot write its own settings
 *   newer    the record was saved by a newer DMUX
 *
 * Nothing is written until the person presses GET STARTED, so a quit on the
 * fresh screen leaves no trace (press P1).
 */

import { useCallback, useEffect, useState } from 'react';
import { macFacts, openSystemSettings } from '../../../lib/onboarding/client';
import {
  NEWER_SETUP_SENTENCE,
  PHASE_LABEL,
  STEP_PHASE,
  type MacFacts,
  type OnboardResult,
  type StepId,
} from '../../../lib/onboarding/types';
import { releasesUrl } from '../../../lib/onboarding/links';
import { isPublicEdition } from '../../../lib/edition';
import { SAMPLE_TRY } from '../../../lib/sampleProject';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { StatusMark } from '../CheckRow';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import overlay from '../../dialogs/overlay.module.css';
import css from '../SetupSheet.module.css';
import { openUrl } from '@tauri-apps/plugin-opener';

/** The oldest macOS DMUX supports. Claude Code's floor; see
 *  `MACOS_MINIMUM_MAJOR` in src-tauri/src/onboard/machines.rs. */
export const MACOS_MINIMUM_MAJOR = 13;

/** The steps the welcome screen lists. The public edition has no assistant, so its setup starts at the machine. */
export function welcomePreview(): readonly string[] {
  return isPublicEdition() ? WELCOME.preview.filter((line) => line !== 'Meet your assistant') : WELCOME.preview;
}

export const WELCOME = {
  eyebrow: '// WELCOME',
  title: 'Run your agents side by side.',
  body: "Each agent works in its own terminal, in a folder you choose. SIMUX keeps them running, shows you what they're doing, and collects their questions in one inbox.",
  preview: [
    'Meet your assistant',
    'Choose where agents run',
    'Sign in to Claude or Codex',
    'Pick a project folder',
    'Start your first agent',
    'Say hello',
  ],
  foot: "Takes a few minutes, longer if your Mac needs Apple's tools. Nothing is installed without asking you.",
  /** What stays on this Mac, before any sign in (five first users, skeptic round 1, 4 Nov 2026 22:27Z: "Expected price,
   *  plans, terms, privacy and what leaves this Mac before signing in; none are stated on the welcome screen"). The same
   *  truth as Help > Privacy (src-tauri/src/menu.rs PRIVACY_TEXT). */
  privacy: 'Your projects, chats and files stay on your Mac and on the machines you add. Your agents work through your own Claude or Codex subscription. SIMUX sends none of your work to us.',
  /** The price lives on SIMUX's page (simux.si states it, read 5 Nov 2026), never written into the app, so it cannot go stale. */
  priceLink: 'Price',
  priceUrl: 'https://simux.si/',
  /** The privacy policy, on SIMUX's own page. */
  policyLink: 'Privacy policy',
  policyUrl: 'https://simux.si/privacy',
   
  termsLink: 'Terms',
  termsUrl: 'https://simux.si/terms',
  start: 'GET STARTED',
  /** Beside the real start, in the public edition: the sample project (lib/sampleProject), which records nothing. */
  sample: SAMPLE_TRY,
  resumeTitle: 'Welcome back.',
  resumeBody: (step: string) => `You stopped at ${step}. What you set up is still here.`,
  resume: 'CONTINUE SETUP',
  startOver: 'Start over',
  startOverAsk: "Start over? Machines and seats you added stay. Only setup's progress resets.",
  startOverYes: 'START OVER',
  startOverNo: 'CANCEL',
  oldTitle: 'SIMUX needs macOS 13 or later.',
  oldBody: (version: string) => `This Mac has macOS ${version}. Update it in System Settings, then open SIMUX again.`,
  oldAction: 'OPEN SOFTWARE UPDATE',
  unsavedTitle: "SIMUX can't save its settings.",
  unsavedBody: "Check that your disk isn't full, then try again.",
  unsavedAction: 'TRY AGAIN',
  showDetails: 'Show details',
  newerTitle: 'Update SIMUX to continue.',
  newerBody: NEWER_SETUP_SENTENCE,
  newerAction: 'GET THE UPDATE',
} as const;

/** How the resume line names where the person stopped: "the Machine step". */
export function stoppedAt(step: StepId): string {
  const phase = STEP_PHASE[step];
  if (phase === 'assistant') return 'the assistant step';
  return phase ? `the ${PHASE_LABEL[phase]} step` : 'the start';
}

export type WelcomeState = 'checking' | 'fresh' | 'resume' | 'old' | 'unsaved' | 'newer';

/** The state Welcome draws. The Mac's own problems come first, because setup
 *  cannot go anywhere until they are fixed. A fact DMUX could not read (outside
 *  the app, an old build) never blocks setup: it reads as fine. */
export function welcomeState(
  facts: OnboardResult<MacFacts> | null,
  journal: string,
  recordStep: StepId | null,
): WelcomeState {
  if (!facts) return 'checking';
  if (facts.kind === 'ok') {
    if (facts.value.macosMajor > 0 && facts.value.macosMajor < MACOS_MINIMUM_MAJOR) return 'old';
    if (!facts.value.dataDirWritable) return 'unsaved';
  }
  if (journal === 'newer') return 'newer';
  if (journal === 'unreadable') return 'unsaved';
  if (recordStep && recordStep !== 'welcome' && recordStep !== 'move-to-applications') return 'resume';
  return 'fresh';
}

export default function Welcome({ step, go }: StepProps): JSX.Element {
  const journal = useOnboardingStore((s) => s.journal);
  const journalDetail = useOnboardingStore((s) => s.journalDetail);
  const record = useOnboardingStore((s) => s.record);
  const [facts, setFacts] = useState<OnboardResult<MacFacts> | null>(null);
  const [asking, setAsking] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const check = useCallback(() => {
    setFacts(null);
    void macFacts().then(setFacts);
  }, []);
  useEffect(check, [check]);

  const state = welcomeState(facts, journal, record?.step ?? null);

  if (state === 'checking') {
    return <StepFrame step={step} eyebrow={WELCOME.eyebrow} heading={WELCOME.title} body={WELCOME.body} />;
  }

  if (state === 'old' && facts?.kind === 'ok') {
    return (
      <StepFrame
        step={step}
        eyebrow={WELCOME.eyebrow}
        heading={WELCOME.oldTitle}
        body={WELCOME.oldBody(facts.value.macosVersion)}
        primary={{ label: WELCOME.oldAction, onPress: () => { void openSystemSettings('software-update'); } }}
      />
    );
  }

  if (state === 'unsaved') {
    const detail = facts?.kind === 'ok' ? facts.value.dataDirDetail ?? facts.value.dataDir : journalDetail;
    return (
      <StepFrame
        step={step}
        eyebrow={WELCOME.eyebrow}
        heading={WELCOME.unsavedTitle}
        body={WELCOME.unsavedBody}
        primary={{ label: WELCOME.unsavedAction, onPress: check }}
        announce={WELCOME.unsavedTitle}
      >
        {detail && (
          <>
            <button type="button" className={css.link} aria-expanded={detailsOpen} onClick={() => setDetailsOpen((o) => !o)}>
              {WELCOME.showDetails}
            </button>
            {detailsOpen && <pre className={css.details}>{detail}</pre>}
          </>
        )}
      </StepFrame>
    );
  }

  if (state === 'newer') {
    const url = releasesUrl();
    return (
      <StepFrame
        step={step}
        eyebrow={WELCOME.eyebrow}
        heading={WELCOME.newerTitle}
        body={WELCOME.newerBody}
        primary={url ? { label: WELCOME.newerAction, onPress: () => { void openUrl(url); } } : undefined}
      />
    );
  }

  if (state === 'resume' && record) {
    const store = useOnboardingStore.getState();
    return (
      <StepFrame
        step={step}
        eyebrow={WELCOME.eyebrow}
        heading={WELCOME.resumeTitle}
        body={WELCOME.resumeBody(stoppedAt(record.step))}
        primary={asking ? undefined : { label: WELCOME.resume, onPress: () => go(record.step) }}
      >
        {!asking && (
          <button type="button" className={css.link} onClick={() => setAsking(true)} data-start-over="">
            {WELCOME.startOver}
          </button>
        )}
        {asking && (
          <div className={css.checkMore} role="group" aria-label={WELCOME.startOver}>
            <p className={css.checkSentence}>{WELCOME.startOverAsk}</p>
            <div className={css.checkActions}>
              <button
                type="button"
                className={overlay.primary}
                onClick={() => {
                  store.startOver(new Date().toISOString());
                  setAsking(false);
                }}
              >
                {WELCOME.startOverYes}
              </button>
              <button type="button" className={overlay.cancel} onClick={() => setAsking(false)}>
                {WELCOME.startOverNo}
              </button>
            </div>
          </div>
        )}
      </StepFrame>
    );
  }

  return (
    <StepFrame
      step={step}
      eyebrow={WELCOME.eyebrow}
      heading={WELCOME.title}
      body={WELCOME.body}
      foot={(
        <>
          {WELCOME.foot}
          <p className={css.welcomePrivacy} data-welcome-privacy="">{WELCOME.privacy}</p>
          <span className={css.welcomeLinks}>
            <button type="button" className={css.link} onClick={() => { void openUrl(WELCOME.priceUrl); }}>{WELCOME.priceLink}</button>
            <button type="button" className={css.link} onClick={() => { void openUrl(WELCOME.policyUrl); }}>{WELCOME.policyLink}</button>
            <button type="button" className={css.link} onClick={() => { void openUrl(WELCOME.termsUrl); }}>{WELCOME.termsLink}</button>
          </span>
        </>
      )}
      primary={{ label: WELCOME.start, onPress: () => go(isPublicEdition() ? 'machine-choice' : 'assistant') }}
      secondary={isPublicEdition() ? { label: WELCOME.sample, onPress: () => useOnboardingStore.getState().openSample(true) } : undefined}
    >
      <ol className={css.checks} aria-label="What setup does">
        {welcomePreview().map((line) => (
          <li key={line} className={css.stepRow}>
            <StatusMark mark="waiting" label="Not started" />
            {line}
          </li>
        ))}
      </ol>
    </StepFrame>
  );
}
