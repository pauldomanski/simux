/* Fenced code inside an answer, read as blocks rather than drawn as prose.
 *
 * CHATFLOW, 2026-08-23. Found by the end to end proof against one real
 * recorded turn: asked for a command, the seat answered with prose and a
 * fenced block, exactly as a model always does. The adapter handed the whole
 * answer up as one `text` block, and Message.tsx's text case draws every
 * line of a text block as a paragraph, so the thread showed the fence
 * markers themselves in the body face with no strip, no language, no COPY
 * and no monospace. The donor's thread draws a code block for this
 * (`DMUX Chat Mode.dc.html` carries `blockLabel: 'Snippet - typescript -
 * palette.ts'`), and the built surface already draws one for a delivered
 * object. Only the reading was missing.
 *
 * WHY IT LIVES HERE AND NOT IN THE ADAPTER. Every provider's answer carries
 * markdown fences, not just the seat's; putting the reading in one adapter
 * would owe every future adapter a copy. And it is a pure function over a
 * string, which is the cheapest thing in this codebase to pin.
 *
 * WHAT IT IS NOT. It is not a markdown parser and must never grow into one.
 * The one construct it reads is the fence, because the fence is the one
 * construct that has its own drawn treatment in the donor.
 */

import type { ChatContentBlock } from '../types/chat';
import { DETAILS_CLOSE, DETAILS_OPEN } from './detailsBlock';

/** An opening fence: three backticks at the head of a line, up to three
 *  spaces of indent, and whatever info string follows on the same line. */
const OPENS = /^ {0,3}```(.*)$/;
/** A closing fence: three backticks and nothing else that matters. */
const CLOSES = /^ {0,3}```\s*$/;

/** The donor's own word for a block the answer wrote rather than delivered. */
export const SNIPPET_LABEL = 'Snippet';

/**
 * Read one accumulated answer into its blocks: prose as `text`, each fenced
 * run as a `delivered` block with no path, which is the shape Message.tsx
 * already draws as the donor's code block.
 *
 * IT IS SAFE ON A HALF ARRIVED ANSWER, because it runs on every delta while
 * the words stream:
 *
 *   - a fence that has opened and not yet closed becomes a block holding
 *     what has arrived, so code streams in the code face rather than
 *     appearing as prose and jumping into a block at the end;
 *   - a final line that is still being typed INTO a fence marker (`` ` ``,
 *     ``` `` ```, or ``` ``` ``` with the info string still arriving) is
 *     held back rather than drawn, because a fence is punctuation and
 *     punctuation half typed is not a word the thread should show.
 */
export function splitFences(text: string): ChatContentBlock[] {
  if (text === '') return [];
  const endsClean = text.endsWith('\n');
  const lines = text.split('\n');
  const out: ChatContentBlock[] = [];
  let prose: string[] = [];

  const flushProse = (): void => {
    const body = prose.join('\n');
    prose = [];
    if (body.trim() === '') return;
    out.push({ kind: 'text', text: body });
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const last = i === lines.length - 1;
    /* A partial last line that is turning into a fence: hold it back. The
     * next delta either completes it or proves it was prose after all. */
    if (last && !endsClean && /^ {0,3}`{1,3}[^`]*$/.test(line) && line.trimStart().startsWith('`')) {
      i += 1;
      continue;
    }
    

    if (DETAILS_OPEN.test(line)) {
      prose.push(line);
      i += 1;
      while (i < lines.length && !DETAILS_CLOSE.test(lines[i])) {
        const typing = i === lines.length - 1 && !endsClean && /^`{1,2}$/.test(lines[i]);
        if (!typing) prose.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        prose.push(lines[i]);
        i += 1;
      }
      continue;
    }
    const opened = OPENS.exec(line);
    if (!opened) {
      prose.push(line);
      i += 1;
      continue;
    }
    flushProse();
    const info = opened[1].trim();
    const language = info === '' ? undefined : info.split(/\s+/)[0];
    i += 1;
    const body: string[] = [];
    while (i < lines.length && !CLOSES.test(lines[i])) {
      body.push(lines[i]);
      i += 1;
    }
    /* Off the end means the fence is still open, which is a fact about a
     * half arrived answer and not an error. */
    if (i < lines.length) i += 1;
    /* A trailing empty line before the close is the fence's own newline. */
    while (body.length > 0 && body[body.length - 1] === '') body.pop();
    out.push({
      kind: 'delivered',
      label: SNIPPET_LABEL,
      body: body.join('\n'),
      ...(language ? { language } : {}),
    });
  }
  flushProse();
  return out;
}
