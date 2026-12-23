import { useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import css from './ComposerDock.module.css';
import { useTip } from '../../lib/tips';
import { isFileOnlyMessage } from '../../lib/chatPaths';

/** The frames' return arrow before "send" (Look C, state-1.html .hints). Assistant's own box draws the same mark before its
 *  one quiet send word (projectChat/CrewSideBox, HER BOX IS THE DOCK'S CARD). */
export function ReturnIcon(): JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="9 10 4 15 9 20" />
      <path d="M20 4v7a4 4 0 0 1-4 4H4" />
    </svg>
  );
}

/** THE UPLOAD DOOR'S ONE SENTENCE, in his terms rather than the transport's.
 *  It says where the file goes, because "the server" is a lane's host here and
 *  the folder is the lane's own upload folder rather than its working
 *  directory. A tip that said "uploads to the server" would be true and
 *  useless. Moved here from ComposerDock.tsx with the Hairline bar (13 Oct
 *  2026): two doors now speak it, the band's Upload pill while the message box
 *  is closed and the hint line's Attach while it is open, and the hint line is
 *  drawn in this file. ComposerDock imports both back. */
export const UPLOAD_TIP = 'Upload files from this Mac to this lane, and put their paths in the message';

/** The upload mark, drawn and not typed, the same rule the permission glyphs
 *  and the battery mark keep: a glyph CHARACTER is text to the contrast audit
 *  and renders at the text colour of wherever it lands, so the strokes ride
 *  `currentColor` instead. A tray with an arrow rising out of it, 12 points,
 *  which is the size the Hairline sheet draws Attach's mark at. */
export function UploadGlyph(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1"
      strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 8V1.5M3.5 4 6 1.5 8.5 4" />
      <path d="M1.5 8v2.5h9V8" />
    </svg>
  );
}

/** What the message box's Attach door runs, handed in by the dock: the Upload pill's own act (pickAndUpload) and
 *  its busy flag while the native panel is coming up. Null where the dock has no lane to upload to. */
export interface InputBarAttach {
  onPress: () => void;
  busy: boolean;
}

/** Dictation alternatives are deliberately opt-in, through paste review. */
export const VOCAB: Readonly<Record<string, string>> = {
  button: 'baton', buttons: 'batons', tear: 'tier', tears: 'tiers',
  student: 'steward', stewart: 'steward', codecs: 'Codex', demux: 'dmux',
  cloud: 'Claude', clawed: 'Claude', lain: 'lane', sheet: 'seat', hob: 'hub',
};
const CLAUDE_COMMANDS = [
  ['/clear', 'clear conversation'], ['/compact', 'summarize and free context'],
  ['/model', 'switch model'], ['/status', 'lane, seat, usage'], ['/cost', 'token spend'],
  ['/review', 'review current changes'], ['/agents', 'manage sub-agents'],
  ['/memory', 'edit memory files'], ['/resume', 'resume a session'],
  ['/init', 'write CLAUDE.md'], ['/help', 'list commands'],
];
// These commands are witnessed in the checked-in Codex TUI captures.
const CODEX_COMMANDS = [['/model', 'switch model'], ['/status', 'session and usage']];
const histories = new Map<string, string[]>();
export function resetInputHistoryForTest(): void { histories.clear(); }

type Token = { text: string; alternative?: string; fixed?: boolean };
function tokenize(text: string, from: number, to: number): Token[] {
  let position = 0;
  return text.split(/(\s+)/).filter(Boolean).map((part) => {
    const start = position;
    position += part.length;
    const match = part.match(/^([^A-Za-z-]*)([A-Za-z-]+)([^A-Za-z-]*)$/);
    const alt = match && start >= from && start < to && VOCAB[match[2].toLowerCase()];
    if (!match || !alt) return { text: part };
    const core = match[2][0] === match[2][0].toUpperCase() ? alt[0].toUpperCase() + alt.slice(1) : alt;
    return { text: part, alternative: match[1] + core + match[3] };
  });
}

/** Measure visual lines, including wraps, with the textarea's own typography. */
function edgeLine(area: HTMLTextAreaElement, edge: 'first' | 'last'): boolean {
  if (area.selectionStart !== area.selectionEnd) return false;
  const pos = area.selectionStart;
  if (!area.clientWidth) {
    return !(edge === 'first' ? area.value.slice(0, pos) : area.value.slice(pos)).includes('\n');
  }
  const mirror = document.createElement('div');
  const cs = getComputedStyle(area);
  Object.assign(mirror.style, {
    position: 'absolute', visibility: 'hidden', pointerEvents: 'none',
    width: `${area.clientWidth}px`, boxSizing: 'border-box',
    font: cs.font, letterSpacing: cs.letterSpacing, padding: cs.padding,
    whiteSpace: 'pre-wrap', overflowWrap: 'break-word', wordBreak: cs.wordBreak,
  });
  const caret = document.createElement('span');
  const end = document.createElement('span');
  caret.textContent = '\u200b';
  end.textContent = '\u200b';
  mirror.append(area.value.slice(0, pos), caret, area.value.slice(pos), end);
  document.body.append(mirror);
  const result = edge === 'first'
    ? caret.offsetTop < parseFloat(cs.lineHeight)
    : caret.offsetTop === end.offsetTop;
  mirror.remove();
  return result;
}

export function useInputBar({ text, setText, paneKey, runtime, area, submit, laneDialog, laneKeys = false, images = 0, files = 0, attach = null, sendWords = 'send', sendDoor = null, escWords = 'esc to lane' }: {
  /** The Send key's words: "send", or "send to 4 lanes" while several lanes are picked (lib/manyLanes `sendWord`). */
  sendWords?: string;
  /** Where an Esc from the empty box goes, in the resting hint: the lane, unless the path down from HQ takes it a step
   *  back up instead (lib/hq `useHqEscWords`: "esc to project", "esc to HQ"). */
  escWords?: string;
  /** A door drawn right after the Send key's words (the many lanes door, a chevron), or null for none: with none the
   *  hint line's DOM is the DOM it was. */
  sendDoor?: ReactNode;
  images?: number;
  files?: number;
  /** The Attach door's act, or null for no door (no lane). See `InputBarAttach`. */
  attach?: InputBarAttach | null;
  text: string;
  setText: (text: string) => void;
  paneKey: string;
  runtime?: string;
  area: RefObject<HTMLTextAreaElement>;
  submit: () => void;
  laneDialog: boolean;
  /** A live lane is bound, so an empty box hands Escape and Tab to it
   *  (lib/boxKeys). Only changes the resting hint here. */
  laneKeys?: boolean;
}) {
  const id = useId();
  const tip = useTip();
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  /* The hint line's 900 ms flash: ^C after a clear, or where a key went. */
  const [flash, setFlash] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const recall = useRef({ index: -1, draft: '' });
  const pendingCaret = useRef<number | null>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const review = tokens !== null && tokens.map((token) => token.text).join('') === text;
  const commands = runtime === 'Claude Code' ? CLAUDE_COMMANDS : runtime === 'Codex' ? CODEX_COMMANDS : [];
  const known = commands.some(([name]) => name === text.split(/\s/)[0].toLowerCase());
  const command = text.startsWith('/') && (known || !isFileOnlyMessage(text.trimEnd()));
  const mode = review ? 'text' : command ? 'cmd' : text.startsWith('!') ? 'sh' : 'text';
  const matches = mode === 'cmd' && !/\s/.test(text)
    ? commands.filter(([name]) => name.startsWith(text.toLowerCase())) : [];
  const suggestions = !dismissed && matches.length > 0
    && !(matches.length === 1 && matches[0][0] === text.toLowerCase());
  const selection = Math.min(selected, Math.max(0, matches.length - 1));

  useLayoutEffect(() => {
    setTokens(null);
    setSelected(0);
    setDismissed(false);
    setFlash(null);
    recall.current = { index: -1, draft: '' };
    pendingCaret.current = null;
    return () => clearTimeout(timer.current);
  }, [paneKey]);
  useLayoutEffect(() => {
    // A failed in-flight send can restore words while a newer paste is reviewed.
    // Leave review before an old token snapshot can overwrite those words.
    if (tokens && !review) {
      setTokens(null);
      pendingCaret.current = text.length;
    }
  }, [text, tokens, review]);
  useLayoutEffect(() => {
    if (review) reviewRef.current?.focus({ preventScroll: true });
    else if (pendingCaret.current !== null && area.current) {
      area.current.focus({ preventScroll: true });
      area.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [text, review, area, focusRequest]);
  const syncOverlay = () => {
    if (overlayRef.current && area.current) {
      overlayRef.current.style.width = `${area.current.clientWidth}px`;
      overlayRef.current.scrollTop = area.current.scrollTop;
      overlayRef.current.scrollLeft = area.current.scrollLeft;
    }
  };
  useLayoutEffect(syncOverlay);

  useLayoutEffect(() => {
    if (suggestions) document.getElementById(`${id}-${selection}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [id, selection, suggestions]);

  const edit = (next: string, position = next.length) => {
    pendingCaret.current = position;
    setFocusRequest((request) => request + 1);
    setText(next);
    setTokens(null);
    setSelected(0);
    setDismissed(false);
  };
  const change = (next: string) => {
    recall.current.index = -1;
    setTokens(null);
    setText(next);
    setSelected(0);
    setDismissed(false);
  };
  const remember = (value: string) => {
    pendingCaret.current = 0;
    setFocusRequest((request) => request + 1);
    if (value.trim()) histories.set(paneKey, [...(histories.get(paneKey) ?? []), value]);
    recall.current = { index: -1, draft: '' };
    setTokens(null);
    setSelected(0);
    setDismissed(false);
  };
  const clear = () => {
    remember(text);
    edit('');
    say('^C');
  };
  function say(words: string): void {
    setFlash(words);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(null), 900);
  }
  const complete = (name: string) => { recall.current.index = -1; edit(`${name} `); };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData('text') || event.clipboardData.getData('text/plain');
    if (mode !== 'text' || !pasted || pasted.trim().split(/\s+/).length < 3) return;
    const el = event.currentTarget;
    const next = text.slice(0, el.selectionStart) + pasted + text.slice(el.selectionEnd);
    const nextTokens = tokenize(next, el.selectionStart, el.selectionStart + pasted.length);
    if (!nextTokens.some((token) => token.alternative)) return;
    event.preventDefault();
    recall.current.index = -1;
    setText(next);
    setTokens(nextTokens);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): boolean => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return false;
    const stop = () => { event.preventDefault(); event.stopPropagation(); return true; };
    if (event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'c') { clear(); return stop(); }
    if (review) {
      if (event.key === 'Enter' && !event.shiftKey) { submit(); return stop(); }
      if (event.key === 'Escape') { edit(text); return stop(); }
      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key.length === 1) { edit(text + event.key); return stop(); }
        if (event.key === 'Backspace') { edit(text.slice(0, -1)); return stop(); }
        if (event.key === 'Enter') { edit(text + '\n'); return stop(); }
      }
      return false;
    }
    const el = area.current;
    if (!el) return false;
    if (event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'u') {
      const pos = el.selectionStart;
      const start = pos === 0 ? 0 : text.lastIndexOf('\n', pos - 1) + 1;
      edit(text.slice(0, start) + text.slice(pos), start);
      recall.current.index = -1;
      return stop();
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (suggestions) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        setSelected((selection + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
        return stop();
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && !known)) {
        complete(matches[selection][0]); return stop();
      }
      if (event.key === 'Escape') { setDismissed(true); return stop(); }
    }
    const history = histories.get(paneKey) ?? [];
    // An empty field still navigates an active terminal dialog.
    if (text === '' && laneDialog) return false;
    if (event.key === 'ArrowUp' && !event.shiftKey && history.length && edgeLine(el, 'first')) {
      if (recall.current.index === -1) recall.current.draft = text;
      const index = recall.current.index === -1 ? history.length - 1 : Math.max(0, recall.current.index - 1);
      recall.current.index = index;
      edit(history[index]); setDismissed(true); return stop();
    }
    if (event.key === 'ArrowDown' && !event.shiftKey && recall.current.index !== -1 && edgeLine(el, 'last')) {
      const index = recall.current.index + 1;
      recall.current.index = index >= history.length ? -1 : index;
      edit(index >= history.length ? recall.current.draft : history[index]);
      setDismissed(true); return stop();
    }
    return false;
  };

  const head = mode === 'sh' ? text.match(/^!\s*\S*/)?.[0] ?? '!' : text.match(/^\S*/)?.[0] ?? '';
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const lines = text.split('\n').length;
  

  const hint: ReactNode = mode === 'cmd' ? known ? '⏎ run' : matches.length ? '⇥ complete' : 'unknown command'
    : mode === 'sh' ? '⏎ run in shell' : lines > 1 || text.length > 110 ? `${words} words · ${lines} ln`
      : text === '' && laneKeys ? <span className={css.restHints} data-composer-hints="rest">
        <span><ReturnIcon />{sendWords}{sendDoor}</span><span>{escWords}</span>
      </span>
        : sendDoor ? <>{`⏎ ${sendWords}`}{sendDoor}{'  ⇧⏎ line  ⌃C clear'}</> : `⏎ ${sendWords}  ⇧⏎ line  ⌃C clear`;
  /* THE DOOR BESIDE SEND stays pressable in every state of a plain message's hint line: right after the Send key's
   * words where they stand, and at the line's end while a flash, a review or the counts stand in their place. Never on
   * a command or a shell line, which are this lane's own. */
  const sendDoorTail = sendDoor && mode === 'text' && (flash !== null || review || lines > 1 || text.length > 110) ? sendDoor : null;
  

  const attachDoor = attach ? (
    <button
      type="button"
      className={css.attachHint}
      data-composer-attach=""
      aria-busy={attach.busy || undefined}
      data-upload-picking={attach.busy ? 'true' : undefined}
      aria-label={UPLOAD_TIP}
      data-tip={tip(UPLOAD_TIP)}
      onMouseDown={(event) => { event.preventDefault(); }}
      onClick={attach.onPress}
    >
      <UploadGlyph />
      <span>Attach</span>
    </button>
  ) : null;
  return {
    mode, review, change, remember, onPaste, onKeyDown, syncOverlay, echo: say,
    focus: () => (review ? reviewRef.current : area.current)?.focus({ preventScroll: true }),
    aria: {
      'aria-controls': suggestions ? id : undefined,
      'aria-expanded': suggestions,
      'aria-autocomplete': 'list' as const,
      'aria-activedescendant': suggestions ? `${id}-${selection}` : undefined,
    },
    glyph: <span className={mode === 'text' ? css.inputGlyph : css.modeChip} data-composer-prompt="" aria-hidden="true">
      {mode === 'cmd' ? 'CMD' : mode === 'sh' ? '$ SH' : '›'}
    </span>,
    hints: <div className={css.inputHints} aria-live={flash ? 'polite' : 'off'}>
      {attachDoor}
      {(images > 0 || files > 0) && <span className={css.attachmentCount}>{[images ? `${images} image${images === 1 ? '' : 's'}` : '', files ? `${files} file${files === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}</span>}
      {flash ? <span className={css.clearFlash}>{flash}</span> : review ? `click word to swap · esc to edit · ⌃C clear · ⏎ ${sendWords}` : hint}
      {sendDoorTail}
    </div>,
    popover: suggestions && <div className={css.commandPopover}>
      <div id={id} role="listbox" aria-label="Agent commands">
        {matches.map(([name, description], index) => <div
          id={`${id}-${index}`} key={name} role="option" aria-selected={index === selection}
          className={css.commandOption}
          onMouseDown={(event) => { event.preventDefault(); complete(name); }}
        ><span>{name}</span><span>{description}</span></div>)}
      </div>
      <div className={css.commandFooter}>↑↓ select　 ⇥ complete　 ⏎ run</div>
    </div>,
    overlay: mode !== 'text' && <div ref={overlayRef} data-composer-overlay="" className={css.commandOverlay} aria-hidden="true">
      <span className={mode === 'cmd' && !known && !matches.length ? css.unknownCommand : css.commandHead}>{head}</span>{text.slice(head.length)}{'\n'}
    </div>,
    reviewLabel: review && <span className={css.reviewLabel}>REVIEW <span>{tokens.filter((t) => t.alternative && !t.fixed).length} words to check</span></span>,
    reviewContent: review && <div ref={reviewRef} className={css.reviewText} tabIndex={0}
      role="group" aria-label="Review pasted text" onKeyDown={onKeyDown} onClick={() => edit(text)}>
      {tokens.map((token, index) => token.alternative
        ? <button key={index} type="button" className={token.fixed ? css.reviewFixed : css.reviewWord}
          data-tip={tip(`Swap → ${token.alternative}`)} onClick={(event) => {
            event.stopPropagation();
            const next = tokens.map((item, i) => i === index
              ? { text: item.alternative!, alternative: item.text, fixed: !item.fixed } : item);
            setTokens(next); setText(next.map((item) => item.text).join(''));
          }}>{token.text}</button>
        : <span key={index}>{token.text}</span>)}
    </div>,
  };
}
