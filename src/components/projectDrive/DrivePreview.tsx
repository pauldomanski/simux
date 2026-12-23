

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { readRemoteBytes } from '../../lib/doc';
import { readPdfFacts } from '../../lib/pdfLocalFacts';
import { DRIVE_WORDS, type DriveFiling, type ProjectDrive } from '../../lib/projectDrive';
import type { PdfFacts, Size } from '../../lib/stageMedia';
import { trueSizeBox } from '../../lib/stageMedia';
import { useTip } from '../../lib/tips';
import PdfView from '../stage/PdfView';
import { DriveGlyph, DriveKindMark } from './DriveGlyph';
import { driveHost } from './driveOpen';
import css from './ProjectDrive.module.css';

type Read =
  | { kind: 'reading' }
  | { kind: 'pdf'; src: string; facts: PdfFacts | null }
  | { kind: 'picture'; src: string; size: Size }
  | { kind: 'page'; html: string }
  | { kind: 'text'; text: string }
  | { kind: 'miss'; line: string };

const PICTURE = /\.(?:png|jpe?g|webp|gif|avif)$/i;
const PAGE = /\.html?$/i;

/** The room a box offers, kept current as the window changes size. */
function useRoom(ref: RefObject<HTMLElement>): Size | null {
  const [room, setRoom] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return undefined;
    const read = (): void => {
      const next = { width: Math.max(0, el.clientWidth - 64), height: Math.max(0, el.clientHeight - 64) };
      setRoom((was) => (was !== null && was.width === next.width && was.height === next.height ? was : next));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return room;
}

export default function DrivePreview({ drive, filing, meta, onBack, onPrototype, onDownload, saved, onStep }: {
  drive: ProjectDrive;
  filing: DriveFiling;
  meta: string;
  onBack: () => void;
  onPrototype: (() => void) | null;
  onDownload: (() => void) | null;
  saved: string | null;
  onStep: ((by: -1 | 1) => void) | null;
}): JSX.Element {
  const tip = useTip();
  const [read, setRead] = useState<Read>({ kind: 'reading' });
  const roomRef = useRef<HTMLDivElement>(null);
  const room = useRoom(roomRef);
  const self = useRef<HTMLDivElement>(null);
  const path = filing.open?.kind === 'doc' ? filing.open.path : '';

  /* The keyboard goes to the reader itself, so Back wears no ring before a key is pressed; Tab reaches it first. */
  useEffect(() => { self.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    let here = true;
    let made: string | null = null;
    setRead({ kind: 'reading' });
    void (async () => {
      try { await drive.ready?.(filing); } catch { /* read below says what it could not */ }
      const got = await readRemoteBytes(driveHost(drive), path);
      if (!here) return;
      if ('detail' in got) { setRead({ kind: 'miss', line: DRIVE_WORDS.openMiss }); return; }
      const bytes = got.bytes;
      if (/\.pdf$/i.test(path)) {
        made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
        let facts: PdfFacts | null = null;
        try { facts = await readPdfFacts(bytes); } catch { facts = null; }
        if (here) setRead({ kind: 'pdf', src: made, facts });
        return;
      }
      if (PICTURE.test(path)) {
        const type = /\.webp$/i.test(path) ? 'image/webp' : /\.png$/i.test(path) ? 'image/png' : 'image/jpeg';
        made = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
        const src = made;
        const img = new Image();
        img.onload = () => { if (here) setRead({ kind: 'picture', src, size: { width: img.naturalWidth, height: img.naturalHeight } }); };
        img.onerror = () => { if (here) setRead({ kind: 'miss', line: DRIVE_WORDS.pictureMiss }); };
        img.src = src;
        return;
      }
      const text = new TextDecoder('utf-8').decode(bytes);
      setRead(PAGE.test(path) ? { kind: 'page', html: text } : { kind: 'text', text });
    })();
    return () => {
      here = false;
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [drive, filing, path]);

  /* THE ARROWS MOVE THROUGH THE FOLDER, wherever the keyboard is, while the reader stands. */
  useEffect(() => {
    if (onStep === null) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'ArrowLeft') { event.preventDefault(); onStep(-1); }
      if (event.key === 'ArrowRight') { event.preventDefault(); onStep(1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onStep]);

  const box = read.kind === 'picture' && room !== null
    ? trueSizeBox(read.size, room, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1)
    : null;
  return (
    <div ref={self} tabIndex={-1} className={css.preview} role="region" aria-label={filing.name} data-drive-preview={filing.thing}
      data-drive-preview-read={read.kind}>
      <div className={css.previewHead}>
        <button type="button" className={css.previewBack} onClick={onBack} data-drive-preview-back="">
          <DriveGlyph name="back" size={14} />
          <span>{DRIVE_WORDS.backToFolder}</span>
          <kbd className={css.kbd}>esc</kbd>
        </button>
        <div className={css.previewTitle}>
          <DriveKindMark kind={filing.kind} size={26} />
          <span className={css.previewWords}>
            <span className={css.previewName}>{filing.name}</span>
            <span className={css.previewMeta}>{meta}</span>
          </span>
        </div>
        <div className={css.previewActs}>
          {saved !== null && <span className={css.savedLine} role="status">{saved}</span>}
          {onPrototype !== null && (
            <button type="button" className={css.act} onClick={onPrototype} data-tip={tip(DRIVE_WORDS.openPrototypeSay)}>
              {DRIVE_WORDS.openPrototype}
            </button>
          )}
          {onDownload !== null && (
            <button type="button" className={css.act} onClick={onDownload}>
              {DRIVE_WORDS.download}
              <DriveGlyph name="download" size={13} />
            </button>
          )}
        </div>
      </div>
      <div ref={roomRef} className={css.previewRoom}>
        {read.kind === 'reading' && <p className={css.previewLine}>{DRIVE_WORDS.reading}</p>}
        {read.kind === 'miss' && <p className={css.previewLine}>{read.line}</p>}
        {read.kind === 'pdf' && (
          <div className={css.previewPdf}>
            <PdfView src={read.src} miss={null} facts={read.facts} label={filing.name} />
          </div>
        )}
        {read.kind === 'picture' && box !== null && (
          <img className={css.previewPicture} src={read.src} alt={filing.name} width={box.box.width} height={box.box.height} draggable={false} />
        )}
        {read.kind === 'page' && (
          <iframe className={css.previewFrame} aria-label={filing.name} sandbox="" srcDoc={read.html} referrerPolicy="no-referrer" />
        )}
        {read.kind === 'text' && <pre className={css.previewText}>{read.text}</pre>}
        {onStep !== null && (
          <>
            <button type="button" className={`${css.step} ${css.stepBefore}`} onClick={() => onStep(-1)} aria-label={DRIVE_WORDS.before} data-tip={tip(DRIVE_WORDS.before)}>
              <DriveGlyph name="back" size={18} />
            </button>
            <button type="button" className={`${css.step} ${css.stepAfter}`} onClick={() => onStep(1)} aria-label={DRIVE_WORDS.after} data-tip={tip(DRIVE_WORDS.after)}>
              <DriveGlyph name="next" size={18} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
