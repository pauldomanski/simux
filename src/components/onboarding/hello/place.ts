/* Where the hello cards sit (DESIGN.md section 4, "Coach cards in the app").
 *
 * Each card sits beside the control it points at and never covers the
 * terminal's last line or the composer: S16 above the composer, S17 above the
 * agent's inbox badge until the inbox shows the question, then under the
 * question's card. The estate components carry `data-coach-anchor` in the
 * public edition (onboarding T2.6): "dock" on the composer dock, "send" on its
 * message box row, and "inbox" on each agent's inbox badge. A card with no
 * anchor on screen sits bottom centre (CoachCard `coachPlacement`). */

import { useEffect, useState, type CSSProperties } from 'react';
import { COACH_ANCHOR_ATTR, coachPlacement } from '../CoachCard';

const GAP = 10;
const CARD_WIDTH = 300;
/** Room kept under a card placed below its anchor. */
const CARD_ROOM = 150;

function byAttr(name: string, value: string): Element | null {
  for (const el of Array.from(document.querySelectorAll(`[${name}]`))) {
    if (el.getAttribute(name) === value) return el;
  }
  return null;
}

/** The composer dock, which S16's card sits above. */
export function findDock(): Element | null {
  return byAttr(COACH_ANCHOR_ATTR, 'dock');
}

/** The control that sends: the dock's message box, whose Enter is its Send. */
export function findSend(): Element | null {
  return byAttr(COACH_ANCHOR_ATTR, 'send');
}

/** The agent's own inbox badge on its row: the inbox anchor that names this
 *  agent's terminal, never another agent's badge. */
export function findInbox(lane: string): Element | null {
  for (const el of Array.from(document.querySelectorAll(`[${COACH_ANCHOR_ATTR}]`))) {
    if (el.getAttribute(COACH_ANCHOR_ATTR) === 'inbox' && el.getAttribute('data-answers-lane') === lane) return el;
  }
  return null;
}

/** The app's decision card for one note, once the inbox shows it. */
export function findDecisionCard(id: string): Element | null {
  return byAttr('data-decision-card', id);
}

function viewport(): { width: number; height: number } {
  return { width: window.innerWidth, height: window.innerHeight };
}

export function placeAbove(el: Element | null): CSSProperties {
  return coachPlacement(el ? el.getBoundingClientRect() : null, viewport());
}

export function placeUnder(el: Element | null): CSSProperties {
  if (!el) return placeAbove(null);
  const rect = el.getBoundingClientRect();
  const view = viewport();
  const left = Math.min(Math.max(12, rect.left), view.width - CARD_WIDTH - 12);
  return { left, top: Math.max(12, Math.min(rect.bottom + GAP, view.height - CARD_ROOM)) };
}

/** An element in the app, looked for again as the app redraws: on mount,
 *  every half second and on a resize. It redraws its card only when the
 *  element or its box changed. Placement only; no state is read here. */
export function useElement(find: () => Element | null, key: string): Element | null {
  const [seen, setSeen] = useState<{ el: Element | null; box: string }>({ el: null, box: '' });
  useEffect(() => {
    const look = () => {
      const el = find();
      const r = el?.getBoundingClientRect();
      const box = r ? `${r.left},${r.top},${r.width},${r.height},${window.innerWidth},${window.innerHeight}` : '';
      setSeen((was) => (was.el === el && was.box === box ? was : { el, box }));
    };
    look();
    const timer = window.setInterval(look, 500);
    window.addEventListener('resize', look);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', look);
    };
  }, [key]);
  return seen.el;
}
