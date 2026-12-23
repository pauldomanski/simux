


import { isPublicEdition } from '../../../lib/edition';
import { ASSISTANT_DEFAULT_NAME, type AssistantTone } from '../../../lib/onboarding/types';



export const ASSISTANT_COPY = {
  eyebrow: '// Your assistant',
  heading: 'Meet Assistant.',
  get intro(): string {
    return isPublicEdition()
      ? `${ASSISTANT_DEFAULT_NAME} is the name of your assistant in SIMUX. SIMUX saves what she calls you and how she talks.`
      : 'Assistant is your assistant in SIMUX. She helps you set things up, and she is who you ask when you are not sure.';
  },
  callsYouLabel: 'What should she call you?',
  toneLabel: 'How should she talk?',
  /* The line under the questions. Its key keeps the old name because an earlier frame of this screen, kept as a test
   * fixture, reads it. In the public edition it promises nothing the app does not do (fix one of the stranger's first
   * run read): skipping gives her the default name and the short tone, which is exactly what is saved. */
  get asleep(): string {
    return isPublicEdition()
      ? `Skip the questions and she is ${ASSISTANT_DEFAULT_NAME}, short and plain.`
      : 'She is asleep for now. She wakes when you connect Claude.';
  },
  skip: 'Skip the questions',
  primary: 'Continue',
} as const;

export const TONE_OPTIONS: { value: AssistantTone; name: string; line: string }[] = [
  { value: 'short', name: 'Short and plain', line: 'A few words, straight to the point.' },
  { value: 'warm', name: 'Warm and chatty', line: 'A little more company.' },
];
