


import { useStore } from '../store/useStore';
import { composerDraftKey } from './composerDraftKey';

/** The words of a selection as quote lines: every line starts "> ", an empty line is a bare ">", and the edges lose
 *  their blank lines and trailing spaces. Empty when nothing is left to quote. */
export function quoteText(selected: string): string {
  const lines = selected.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[ \t]+$/, ''));
  while (lines.length > 0 && lines[0] === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => (line === '' ? '>' : `> ${line}`)).join('\n');
}

/** The draft after a quote joins it: the quote, an empty line, and what he had written below it. */
export function withQuote(draft: string, selected: string): string {
  const quote = quoteText(selected);
  if (quote === '') return draft;
  return `${quote}\n\n${draft}`;
}

/** Where the caret rests after {@link withQuote}: on the line after the quote's empty line, above his old draft. */
export function quoteCaret(selected: string): number {
  const quote = quoteText(selected);
  return quote === '' ? 0 : quote.length + 2;
}

/** What a quotable selection holds: the words and the lane whose chat they sit in. */
export interface QuotableSelection {
  text: string;
  lane: string;
}

/** A reply of the lane is `data-lane-chat-agent`, his own message `data-lane-chat-you`. */
const MESSAGE = '[data-lane-chat-agent], [data-lane-chat-you]';

function messageOf(node: Node | null): Element | null {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  if (el === null) return null;
  if (el.closest('.xterm, [data-terminal], textarea, input') !== null) return null;
  return el.closest(MESSAGE);
}

/** The selection, if it lies wholly inside the messages of one lane's chat (a reply or his own message); else null.
 *  Terminal text, a box's own text and anything outside a message are never quotable. */
export function quotableSelection(sel: Selection | null): QuotableSelection | null {
  if (sel === null || sel.isCollapsed || sel.rangeCount === 0) return null;
  const from = messageOf(sel.anchorNode);
  const to = messageOf(sel.focusNode);
  if (from === null || to === null) return null;
  const chat = from.closest('[data-lane-chat]');
  if (chat === null || chat !== to.closest('[data-lane-chat]')) return null;
  const text = sel.toString();
  if (quoteText(text) === '') return null;
  return { text, lane: chat.getAttribute('data-lane-chat') ?? '' };
}

/** Put the quote into the message box of the lane in front, above any draft, and rest the caret below the quote.
 *  False when the chat the words came from is not the lane in front (its box is not the one on screen). */
export function quoteInto(lane: string, selected: string): boolean {
  if (quoteText(selected) === '') return false;
  const store = useStore.getState();
  const flat = store.projects.flatMap((p) => p.agents);
  const agent = flat.find((a) => a.id === store.agent);
  if (agent === undefined || (lane !== '' && agent.workspace !== lane)) return false;
  store.setComposerDraft(composerDraftKey(agent.id), (was) => withQuote(was, selected));
  const caret = quoteCaret(selected);
  const rest = (): void => {
    const box = document.querySelector<HTMLTextAreaElement>('[data-message-box] textarea');
    if (box === null) return;
    if (document.activeElement !== box) box.focus({ preventScroll: true });
    box.setSelectionRange(caret, caret);
  };
  rest();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(rest);
  return true;
}

/** The chord's act: quote what is selected in the chat. False, and nothing touched, when the selection is not
 *  quotable. */
export function runQuoteBack(): boolean {
  if (typeof window === 'undefined') return false;
  const picked = quotableSelection(window.getSelection());
  return picked !== null && quoteInto(picked.lane, picked.text);
}
