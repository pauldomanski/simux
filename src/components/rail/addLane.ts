

import type { KeyboardEvent } from 'react';
import { useLaneAddField } from '../../store/laneAddField';

/** The quiet row at the foot of an open project's agents (rail/ProjectModule): its words, and what a reader hears. */
export const ADD_AGENT_WORDS = 'Add agent';
export const addAgentSaid = (project: string): string => `Add agent to ${project}`;

export function addLaneTo(projectId: string): void {
  useLaneAddField.getState().open(projectId);
}

/**
 * THE QUIET PLUS IS NOT A NATIVE BUTTON (task 63, 24 Oct 2026). It stands INSIDE a row or a head that is itself
 * `role="button"`, and WebKit's accessibility press on such an element looks for a native control inside it (a
 * `<button>`, an `<input>` or a `<select>`, WebKit's `nativeActionElement`) and presses THAT instead: an accessibility
 * press on a one lane project's row ("Smithy.example, has a note for you", the hub press of 24 Oct) opened "Name the new
 * lane" and never chose the lane, and one on a project head opened the field and never folded it (12 Oct). So the plus
 * is a `span` with `role="button"` and a place in the tab order, which no browser presses in its parent's place, and
 * its own keys are kept here: Enter or Space makes its one act, and no key it takes reaches the row.
 */
export function plusKeys(event: KeyboardEvent<HTMLElement>, act: () => void): void {
  event.stopPropagation();
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  act();
}
