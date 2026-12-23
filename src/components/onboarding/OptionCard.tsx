/* A two way choice drawn as two cards side by side (DESIGN.md section 4,
 * "Option cards"): This Mac or a server, Claude or Codex. Shared by both
 * tracks; Track 1 owns it.
 *
 * The pair is a radio group, so the arrow keys move the choice and exactly one
 * card is chosen.
 */

import type { KeyboardEvent, ReactNode } from 'react';
import css from './SetupSheet.module.css';

export interface OptionCardModel<T extends string> {
  value: T;
  name: string;
  line: string;
  /** A short tag beside the name, for example "Easiest to start". */
  tag?: string;
  glyph?: ReactNode;
  /** Why this card cannot be chosen, shown in place of its line. */
  disabled?: string;
}

export function OptionCards<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: OptionCardModel<T>[];
  value: T;
  onChange: (value: T) => void;
}): JSX.Element {
  const enabled = options.filter((o) => !o.disabled);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || enabled.length < 2) return;
    e.preventDefault();
    const at = enabled.findIndex((o) => o.value === value);
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    onChange(enabled[(at + step + enabled.length) % enabled.length].value);
  };
  return (
    <div className={css.options} role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {options.map((o) => <OptionCard key={o.value} option={o} chosen={o.value === value} onChoose={onChange} />)}
    </div>
  );
}

export function OptionCard<T extends string>({
  option,
  chosen,
  onChoose,
}: {
  option: OptionCardModel<T>;
  chosen: boolean;
  onChoose: (value: T) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      tabIndex={chosen ? 0 : -1}
      disabled={!!option.disabled}
      className={`${css.option} ${chosen ? css.optionOn : ''}`}
      onClick={() => onChoose(option.value)}
      data-option={option.value}
    >
      {option.glyph && <span className={css.optionGlyph} aria-hidden="true">{option.glyph}</span>}
      <span className={css.optionName}>
        {option.name}
        {option.tag && <span className={css.optionTag}>{option.tag}</span>}
      </span>
      <span className={css.optionLine}>{option.disabled ?? option.line}</span>
    </button>
  );
}
