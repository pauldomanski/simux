


import { useState } from 'react';
import {
  ASSISTANT_CALLS_YOU_MAX,
  ASSISTANT_DEFAULT_NAME,
  type AssistantRecord,
  type AssistantTone,
} from '../../../lib/onboarding/types';
import { useOnboardingStore } from '../../../store/onboardingStore';
import overlay from '../../dialogs/overlay.module.css';
import AssistantSilk from '../../rail/AssistantSilk';
import { useWindowAway } from '../../rail/assistantWindow';
import { OptionCards, type OptionCardModel } from '../OptionCard';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import css from '../SetupSheet.module.css';
import { ASSISTANT_COPY as w, TONE_OPTIONS } from './copy';

/** HER FACE BOX ON THIS STEP, in points. On her row her 60 point face stands beside her name at 17 points; here her
 *  name is "Meet Assistant." at 22, so the same proportion gives 60 x 22 / 17, about 78, rounded to 80. She is the same Assistant
 *  in the same relation to her name, a third larger than on her row, so she reads as the step's presence. Her canvas
 *  feathers 5.3 points past this box inside the column's padding, and the card keeps its 560 points with no scroll. */
export const MEET_ASSISTANT_BOX = 80;

export default function AssistantStep({ step, go }: StepProps): JSX.Element {
  const saved = useOnboardingStore((s) => s.record?.assistant);
  const [callsYou, setCallsYou] = useState(saved?.callsYou ?? '');
  const [tone, setTone] = useState<AssistantTone>(saved?.tone ?? 'short');
  /* The window, read as her row reads it (rail/assistantWindow): off screen she holds her pose. */
  const { offScreen, away } = useWindowAway();

  const keep = (assistant: AssistantRecord) => {
    useOnboardingStore.getState().setAssistant(assistant);
    go('machine-choice');
  };
  const next = () => {
    const call = callsYou.replace(/[\r\n]+/g, ' ').trim().slice(0, ASSISTANT_CALLS_YOU_MAX).trim();
    keep({ name: ASSISTANT_DEFAULT_NAME, ...(call ? { callsYou: call } : {}), tone });
  };
  const skip = () => keep({ name: ASSISTANT_DEFAULT_NAME, tone: 'short' });

  const options: OptionCardModel<AssistantTone>[] = TONE_OPTIONS.map((o) => ({ ...o }));

  return (
    <StepFrame
      step={step}
      eyebrow={w.eyebrow}
      presence={(
        <div className={css.assistantAssistant} data-assistant-assistant="" aria-hidden="true">
          <AssistantSilk mode="rest" held={offScreen} away={away} wake={false} box={MEET_ASSISTANT_BOX} />
        </div>
      )}
      heading={w.heading}
      body={w.intro}
      primary={{ label: w.primary, onPress: next }}
      leading={(
        <button type="button" className={css.link} onClick={skip} data-assistant-skip="">
          {w.skip}
        </button>
      )}
    >
      <div className={css.assistantFields}>
        <label className={overlay.field}>
          <span className={css.assistantAsk}>{w.callsYouLabel}</span>
          <input
            className={overlay.input}
            value={callsYou}
            maxLength={ASSISTANT_CALLS_YOU_MAX}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setCallsYou(e.target.value.replace(/[\r\n]+/g, ' '))}
            data-field="assistant-calls-you"
          />
        </label>
        <div className={overlay.field}>
          <span className={css.assistantAsk}>{w.toneLabel}</span>
          <OptionCards label={w.toneLabel} options={options} value={tone} onChange={setTone} />
        </div>
      </div>
      <p className={css.checkSentence} data-assistant-asleep="">{w.asleep}</p>
    </StepFrame>
  );
}
