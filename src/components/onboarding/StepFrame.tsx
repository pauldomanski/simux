


import type { KeyboardEvent, ReactNode } from 'react';
import { stepEyebrow, type StepId } from '../../lib/onboarding/types';
import overlay from '../dialogs/overlay.module.css';
import css from './SetupSheet.module.css';

export interface FrameButton {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}

export interface StepFrameProps {
  step: StepId;
  /** Drawn first in the column, above the eyebrow: Assistant's own light on Meet Assistant. */
  presence?: ReactNode;
  /** Defaults to the step's own, for example `// STEP 1 OF 5 · MACHINE`. */
  eyebrow?: string;
  /** A muted line under the eyebrow, for example "Server · 1 of 3". */
  subline?: string;
  /** The screen's title, drawn as its h1. Named `heading` because the app
   *  bans the `title` attribute in every component (tests/tips.test.tsx). */
  heading: string;
  body?: ReactNode;
  children?: ReactNode;
  /** A muted line above the footer: a summary or a foot note. */
  foot?: ReactNode;
  primary?: FrameButton;
  secondary?: FrameButton;
  /** A quiet line at the footer's left, in place of BACK ("Skip the questions" on the assistant screen). */
  leading?: ReactNode;
  /** BACK, when there is somewhere to go back to. */
  back?: () => void;
  /** What Escape does. Defaults to `back`. */
  onEscape?: () => void;
  /** Said to a screen reader when it changes. */
  announce?: string;
}

function typingInto(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.tagName === 'TEXTAREA' || el.tagName === 'BUTTON' || el.tagName === 'A' || el.isContentEditable;
}

export function StepFrame({
  step,
  presence,
  eyebrow,
  subline,
  heading,
  body,
  children,
  foot,
  primary,
  secondary,
  leading,
  back,
  onEscape,
  announce,
}: StepFrameProps): JSX.Element {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !typingInto(e.target) && primary && !primary.disabled) {
      e.preventDefault();
      primary.onPress();
    } else if (e.key === 'Escape') {
      const escape = onEscape ?? back;
      if (escape) {
        e.preventDefault();
        escape();
      }
    }
  };
  return (
    <div className={css.main} onKeyDown={onKeyDown} data-step={step}>
      <div className={css.content} key={step}>
        {presence}
        <span className={css.eyebrow}>{eyebrow ?? stepEyebrow(step)}</span>
        {subline && <span className={css.subline}>{subline}</span>}
        <h1 className={css.title}>{heading}</h1>
        {body && <p className={css.body}>{body}</p>}
        {children}
        {foot && <div className={css.foot}>{foot}</div>}
      </div>
      {(primary || secondary || back || leading) && (
        <div className={css.footer}>
          {back && (
            <button type="button" className={overlay.cancel} onClick={back}>BACK</button>
          )}
          {leading}
          <span className={css.footerSpace} />
          {secondary && (
            <button
              type="button"
              className={overlay.cancel}
              onClick={secondary.onPress}
              disabled={secondary.disabled}
            >
              {secondary.label}
            </button>
          )}
          {primary && (
            <button
              type="button"
              className={`${overlay.primary} ${primary.disabled ? overlay.primaryOff : ''}`}
              onClick={primary.onPress}
              disabled={primary.disabled}
              data-primary=""
            >
              {primary.label}
            </button>
          )}
        </div>
      )}
      <div className={css.live} aria-live="polite" role="status">{announce ?? ''}</div>
    </div>
  );
}
