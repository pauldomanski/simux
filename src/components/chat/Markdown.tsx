


import { memo, useMemo, type MouseEvent as ReactMouseEvent } from 'react';
import { chatDoorRuns } from '../../lib/chatDoors';
import type { LinkModifiers } from '../../lib/chatWorkspace';
import { parseMarkdown, type Block, type Inline, type ListItem } from '../../lib/markdown';
import { isWebUrl } from '../../lib/openTarget';
import { openExternal, revealFailed } from '../../lib/reveal';
import css from './ProjectChat.module.css';



export interface PathDoors {
  open: (path: string) => void;
  /** The right-click menu, on surfaces that have tabs to open one in. */
  menu?: (event: ReactMouseEvent, path: string) => void;
  covered?: readonly string[];
}

/** The canon's two modes. `streaming` is the live turn, `final` the settled
 *  one; the difference is the controls, never the drawing. */
export type MarkdownMode = 'streaming' | 'final';

/** Keep plain source lines visible as separate paragraphs in chat. The shared
 * markdown parser quite correctly treats a single newline as a soft space,
 * but a model that sends six plain lines must not become one six-line wall.
 * Structural markdown keeps its original adjacency. */
export function chatParagraphSource(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const structural = (line: string): boolean => (
    /^\s*(?:```|~~~|#{1,6}\s|>|[-+*]\s|\d+[.)]\s|(?:[-*_]\s*){3,})/.test(line)
    || line.includes('|')
  );
  const out: string[] = [];
  let fenced = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    out.push(line);
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    const next = lines[i + 1];
    if (!fenced && line.trim() !== '' && next !== undefined && next.trim() !== ''
      && !structural(line) && !structural(next)) out.push('');
  }
  return out.join('\n');
}

/** Split a live answer only where a blank line has closed a markdown region.
 * Earlier regions never change again, so React can keep their parsed trees
 * while the last region continues to grow. */
export function streamingMarkdownSections(text: string): string[] {
  const sections: string[] = [];
  const boundary = /\r?\n[ \t]*\r?\n/g;
  let start = 0;
  let match = boundary.exec(text);
  while (match !== null) {
    const end = boundary.lastIndex;
    sections.push(text.slice(start, end));
    start = end;
    match = boundary.exec(text);
  }
  sections.push(text.slice(start));
  return sections;
}

interface RunProps {
  body: readonly Inline[];
  mode: MarkdownMode;
  paths?: PathDoors;
  /** The chat's one door for a target that is not a web address: the same
   *  split-pane open a delivered card uses. Absent while streaming. */
  onOpenFile?: (path: string) => void;
  onOpenLink?: (href: string, modifiers?: LinkModifiers) => void;
  /** The right-click on a link in an answer. The one row it stands is OPEN IN
   *  A BROWSER TAB, which since 2026-08-26 is the ONLY way to the project
   *  browser: a left click views the page in the split. Absent on a surface
   *  with no tabs to open one in, and the link then keeps the platform's own
   *  menu. */
  onLinkMenu?: (event: ReactMouseEvent, href: string) => void;
}

/** Where a link in an answer goes. A web address is the browser's, and DMUX
 *  never fetches one itself; anything else is a path on the project's own
 *  workspace, which is the door `onOpenFile` already opens for a delivered
 *  object. A link with neither is left alone rather than guessed at. */
function openMarkdownLink(
  href: string,
  modifiers: LinkModifiers,
  onOpenFile?: (path: string) => void,
  onOpenLink?: (href: string, modifiers?: LinkModifiers) => void,
): void {
  const target = href.trim();
  if (target === '') return;
  if (onOpenLink) {
    onOpenLink(target, modifiers);
    return;
  }
  if (isWebUrl(target)) {
    void openExternal(target).catch(revealFailed('link'));
    return;
  }
  onOpenFile?.(target);
}

/** One inline run. Every node `lib/markdown` can produce has a case, because a
 *  node with no case is a sentence that silently loses a word. */
export function Run({ body, mode, onOpenFile, onOpenLink, onLinkMenu, paths }: RunProps): JSX.Element {
  return (
    <>
      {body.map((node, i) => {
        switch (node.t) {
          case 'text':
            /* THE ONE PLACE A PATH IN PROSE BECOMES A PRESS. It draws on the
             * settled turn only: a half arrived path is half an address, which
             * is the same withholding `LinkSpan` makes below. */
            if (paths && mode === 'final') return <PathRun key={i} text={node.v} paths={paths} />;
            return <span key={i}>{node.v}</span>;
          case 'code':
            return <code key={i} className={css.mdCodeInline} data-md-code-inline="">{node.v}</code>;
          case 'strong':
            return <strong key={i}><Run body={node.v} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} /></strong>;
          case 'em':
            return <em key={i}><Run body={node.v} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} /></em>;
          case 'strike':
            return <s key={i}><Run body={node.v} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} /></s>;
          /* AN IMAGE IS ITS OWN LINK. The thread reads an answer; a picture
           * named in one is a file to open, and fetching it here would put a
           * model's address into a request this surface made. */
          case 'image':
            return (
              <LinkSpan key={i} href={node.src} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu}>
                <span>{node.alt || node.src}</span>
              </LinkSpan>
            );
          default:
            return (
              <LinkSpan key={i} href={node.href} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu}>
                <Run body={node.v} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} />
              </LinkSpan>
            );
        }
      })}
    </>
  );
}

/**
 * ONE TEXT RUN, with its paths drawn as doors.
 *
 * THE DOOR IS A BUTTON AND SITS IN THE LINE, which is the whole of the
 * decision. A bare path arrives in the middle of an answer and often in the
 * middle of a sentence, so a card would break the paragraph it was written
 * into; what this draws is the path itself, in the receipt's own mono face,
 * with the file glyph the artifact card already uses in front of it. The
 * reader sees the characters the seat wrote and can press them.
 *
 * IT STOPS THE CLICK, for the reason the delivered card stops it: in the
 * detached window this press lands inside a pane, the pane takes any click in
 * it as "focus me", and the object would arrive beside the thread with the
 * clay edge still on the thread.
 */
function PathRun({ text, paths }: { text: string; paths: PathDoors }): JSX.Element {
  const runs = useMemo(() => chatDoorRuns(text, paths.covered ?? []), [text, paths.covered]);
  return (
    <>
      {runs.map((run, i) => (run.kind === 'text' ? (
        <span key={i}>{run.text}</span>
      ) : (
        <button
          key={i}
          type="button"
          className={css.pathDoor}
          data-path-door={run.path}
          onClick={(event) => {
            event.stopPropagation();
            paths.open(run.path);
          }}
          onContextMenu={paths.menu ? (event) => paths.menu!(event, run.path) : undefined}
        >
          <svg width="11" height="11" viewBox="0 0 100 100" aria-hidden="true" focusable="false" className={css.pathDoorGlyph}>
            <path d="M26 12 H60 L78 32 V88 H26 Z" style={{ fill: 'none', stroke: 'var(--t-mute-2)', strokeWidth: 8, strokeLinejoin: 'round' }} />
            <path d="M58 12 V34 H78" style={{ fill: 'none', stroke: 'var(--clay)', strokeWidth: 8, strokeLinejoin: 'round' }} />
          </svg>
          <span>{run.path}</span>
        </button>
      )))}
    </>
  );
}

/** A link, in the one face, pressable only once the turn has settled. A half
 *  arrived href is half an address, and this is the same withholding the
 *  delivered block makes for COPY. */
function LinkSpan({ href, mode, onOpenFile, onOpenLink, onLinkMenu, children }: {
  href: string;
  mode: MarkdownMode;
  onOpenFile?: (path: string) => void;
  onOpenLink?: (href: string, modifiers?: LinkModifiers) => void;
  /** The right-click on a link in an answer. The one row it stands is OPEN IN
   *  A BROWSER TAB, which since 2026-08-26 is the ONLY way to the project
   *  browser: a left click views the page in the split. Absent on a surface
   *  with no tabs to open one in, and the link then keeps the platform's own
   *  menu. */
  onLinkMenu?: (event: ReactMouseEvent, href: string) => void;
  children: JSX.Element;
}): JSX.Element {
  if (mode === 'streaming') {
    return <span className={css.mdLink} data-md-link={href}>{children}</span>;
  }
  /* A button and never an `<a href>`: pressing a link here is an APP ACTION,
   * and an anchor would let the WebView try to navigate the app's own window. */
  return (
    <button
      type="button"
      className={css.mdLink}
      data-md-link={href}
      onClick={(event) => openMarkdownLink(href, event, onOpenFile, onOpenLink)}
      

      onContextMenu={onLinkMenu ? (event) => onLinkMenu(event, href) : undefined}
    >
      {children}
    </button>
  );
}

function Items({ items, mode, onOpenFile, onOpenLink, onLinkMenu, paths }: {
  items: readonly ListItem[];
  mode: MarkdownMode;
  onOpenFile?: (path: string) => void;
  onOpenLink?: (href: string, modifiers?: LinkModifiers) => void;
  /** The right-click on a link in an answer. The one row it stands is OPEN IN
   *  A BROWSER TAB, which since 2026-08-26 is the ONLY way to the project
   *  browser: a left click views the page in the split. Absent on a surface
   *  with no tabs to open one in, and the link then keeps the platform's own
   *  menu. */
  onLinkMenu?: (event: ReactMouseEvent, href: string) => void;
  paths?: PathDoors;
}): JSX.Element {
  return (
    <>
      {items.map((item, i) => (
        <li key={i} className={css.mdItem}>
          {/* The task state is a GLYPH and never an `<input>`: the box is the
              answer's claim about a task, not a control the reader owns. */}
          {item.task && (
            <span className={css.mdTask} data-md-task={item.task} aria-hidden="true">
              {item.task === 'done' ? '☑' : '☐'}
            </span>
          )}
          <Run body={item.body} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} />
          {item.children.length > 0 && (
            <Blocks blocks={item.children} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} />
          )}
        </li>
      ))}
    </>
  );
}

function Blocks({ blocks, mode, onOpenFile, onOpenLink, onLinkMenu, paths, caret }: {
  blocks: readonly Block[];
  mode: MarkdownMode;
  onOpenFile?: (path: string) => void;
  onOpenLink?: (href: string, modifiers?: LinkModifiers) => void;
  /** The right-click on a link in an answer. The one row it stands is OPEN IN
   *  A BROWSER TAB, which since 2026-08-26 is the ONLY way to the project
   *  browser: a left click views the page in the split. Absent on a surface
   *  with no tabs to open one in, and the link then keeps the platform's own
   *  menu. */
  onLinkMenu?: (event: ReactMouseEvent, href: string) => void;
  paths?: PathDoors;
  /** The live turn's caret, drawn inside the last paragraph so it rides the
   *  end of the words the way the donor's does. Null everywhere else. */
  caret?: JSX.Element | null;
}): JSX.Element {
  const last = blocks.length - 1;
  return (
    <>
      {blocks.map((block, i) => {
        const tail = i === last ? caret : null;
        switch (block.t) {
          case 'heading': {
            /* The level is DATA, so the tag comes from a fixed map: `h${n}`
             * would let a malformed answer name an element. */
            const Tag = (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[
              Math.min(Math.max(block.level, 1), 6) - 1
            ];
            return (
              <Tag key={i} className={css.mdHeading} data-md-heading={String(block.level)}>
                <Run body={block.body} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} />
                {tail}
              </Tag>
            );
          }
          case 'para':
            return (
              <p key={i} className={css.para}>
                <Run body={block.body} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} />
                {tail}
              </p>
            );
          case 'code':
            return (
              <pre
                key={i}
                className={css.mdCode}
                data-md-code=""
                data-md-lang={block.lang || undefined}
              >
                <code>{block.text}</code>
                {tail}
              </pre>
            );
          case 'list':
            return block.ordered ? (
              <ol key={i} className={css.mdList} data-md-list="ordered">
                <Items items={block.items} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} />
                {tail}
              </ol>
            ) : (
              <ul key={i} className={css.mdList} data-md-list="bullet">
                <Items items={block.items} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} />
                {tail}
              </ul>
            );
          case 'quote':
            return (
              <blockquote key={i} className={css.mdQuote} data-md-quote="">
                <Blocks blocks={block.body} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} caret={tail} />
              </blockquote>
            );
          case 'table':
            /* The wrapper scrolls, the table does not wrap: a wide table in a
             * 700px column has to go sideways rather than push the thread. */
            return (
              <div key={i} className={css.mdTableWrap} data-md-table="">
                <table className={css.mdTable}>
                  <thead>
                    <tr>
                      {block.head.map((cell, c) => (
                        <th
                          key={c}
                          style={block.aligns[c] ? { textAlign: block.aligns[c]! } : undefined}
                        >
                          <Run body={cell} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, c) => (
                          <td
                            key={c}
                            style={block.aligns[c] ? { textAlign: block.aligns[c]! } : undefined}
                          >
                            <Run body={cell} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {tail}
              </div>
            );
          case 'rule':
            return (
              <div key={i} data-md-rule="">
                <hr className={css.mdRule} />
                {tail}
              </div>
            );
          default:
            return null;
        }
      })}
    </>
  );
}

const MarkdownSection = memo(function MarkdownSection({ text, mode, onOpenFile, onOpenLink, onLinkMenu, paths, caret }: {
  text: string;
  mode: MarkdownMode;
  onOpenFile?: (path: string) => void;
  onOpenLink?: (href: string, modifiers?: LinkModifiers) => void;
  /** The right-click on a link in an answer. The one row it stands is OPEN IN
   *  A BROWSER TAB, which since 2026-08-26 is the ONLY way to the project
   *  browser: a left click views the page in the split. Absent on a surface
   *  with no tabs to open one in, and the link then keeps the platform's own
   *  menu. */
  onLinkMenu?: (event: ReactMouseEvent, href: string) => void;
  paths?: PathDoors;
  caret?: JSX.Element | null;
}): JSX.Element | null {
  const blocks = useMemo(() => parseMarkdown(chatParagraphSource(text)), [text]);
  if (blocks.length === 0) {
    return caret ? <p className={css.para}>{caret}</p> : null;
  }
  return <Blocks blocks={blocks} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} caret={caret} />;
});

/** The live mode keeps every blank-line-closed region memoized. Only the last
 * section receives changing text and pays for another markdown parse. */
export function StreamingMarkdownBody({ text, caret = null }: {
  text: string;
  caret?: JSX.Element | null;
}): JSX.Element {
  const sections = streamingMarkdownSections(text);
  const last = sections.length - 1;
  return (
    <div className={css.mdBody} data-md-body="" data-md-mode="streaming">
      {sections.map((section, i) => (
        <MarkdownSection
          key={i}
          text={section}
          mode="streaming"
          caret={i === last ? caret : null}
        />
      ))}
    </div>
  );
}

/**
 * One assistant text block, drawn.
 *
 * `caret` is the live turn's own: it rides the end of the last block rather
 * than sitting under the answer, so the words look typed and not delivered. An
 * empty text still draws the caret, because a turn that has opened and written
 * nothing yet is exactly when the caret has the most to say.
 */
function MarkdownBody({ text, mode, onOpenFile, onOpenLink, onLinkMenu, paths, caret = null }: {
  text: string;
  mode: MarkdownMode;
  onOpenFile?: (path: string) => void;
  onOpenLink?: (href: string, modifiers?: LinkModifiers) => void;
  /** The right-click on a link in an answer. The one row it stands is OPEN IN
   *  A BROWSER TAB, which since 2026-08-26 is the ONLY way to the project
   *  browser: a left click views the page in the split. Absent on a surface
   *  with no tabs to open one in, and the link then keeps the platform's own
   *  menu. */
  onLinkMenu?: (event: ReactMouseEvent, href: string) => void;
  paths?: PathDoors;
  caret?: JSX.Element | null;
}): JSX.Element {
  return (
    <div className={css.mdBody} data-md-body="" data-md-mode={mode}>
      <MarkdownSection text={text} mode={mode} onOpenFile={onOpenFile} onOpenLink={onOpenLink} onLinkMenu={onLinkMenu} paths={paths} caret={caret} />
    </div>
  );
}

export default memo(MarkdownBody);
