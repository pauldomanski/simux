/* The colour of one usage figure, as the provider reported it. */

export type UsageTone = 'green' | 'yellow' | 'red' | 'unknown';

/** THE TONE RULE, one place: 40 or more left is green, 15 or more is yellow, under 15 is red. No reading is unknown. */
export function windowTone(left: number | null): UsageTone {
  if (left === null) return 'unknown';
  return left >= 40 ? 'green' : left >= 15 ? 'yellow' : 'red';
}
