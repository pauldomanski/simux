

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { deliveryTarget } from '../../../lib/artifactDelivery';
import { deliveredName, downloadDelivery } from '../../../lib/deliveryDownload';
import { loadLocalPdf, readRemoteBytes } from '../../../lib/doc';
import { requestThumbnail, thumbnailSrc } from '../../../lib/fileThumbnail';
import { extensionOf } from '../../../lib/openTarget';
import { pdfFacts, type PdfFacts } from '../../../lib/stageMedia';
import type { ReadableLocation } from '../../../types/estate';
import { useBackdropDismiss } from '../../dialogs/useBackdropDismiss';
import type { EmailAttachment } from './email';
import css from './Action.module.css';

/** Every word the attachment puts on screen. */
export const ATTACHMENT_WORDS = {
  open: (name: string) => `Open ${name} full size`,
  close: 'Close',
  reading: 'Opening the file',
  notInNote: 'Not in this note',
  pdf: 'PDF',
  picture: 'Picture',
  file: 'File',
  pages: (n: number) => (n === 1 ? 'One page' : `${n} pages`),
  miss: 'SIMUX could not draw this file here.',
} as const;

const PICTURE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp']);

type Look = 'pdf' | 'picture' | 'file';

function lookOf(name: string): Look {
  const ext = extensionOf(name);
  if (ext === 'pdf') return 'pdf';
  return PICTURE.has(ext) ? 'picture' : 'file';
}

function mimeOf(look: Look, name: string): string {
  if (look === 'pdf') return 'application/pdf';
  const ext = extensionOf(name);
  return ext === 'jpg' ? 'image/jpeg' : ext === 'svg' ? 'image/svg+xml' : `image/${ext}`;
}

/** A file's weight in words. */
function weight(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The facts line under the name: what it is, its pages, its weight, each only when known. */
export function attachmentFacts(look: Look, facts: PdfFacts | null, bytes: number | null): string {
  const parts: string[] = [look === 'pdf' ? ATTACHMENT_WORDS.pdf : look === 'picture' ? ATTACHMENT_WORDS.picture : ATTACHMENT_WORDS.file];
  if (facts?.pages != null) parts.push(ATTACHMENT_WORDS.pages(facts.pages));
  if (bytes !== null) parts.push(weight(bytes));
  return parts.join(', ');
}

/* ---- the file's bytes, for its facts and its still preview ---------------------------------------------------- */

interface Read {
  /** What a frame or a picture can be pointed at: the file on his Mac, or its bytes. Null until read. */
  src: string | null;
  facts: PdfFacts | null;
  bytes: number | null;
}

function useRead(target: ReadableLocation | null, look: Look): Read {
  const [read, setRead] = useState<Read>({ src: null, facts: null, bytes: null });
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    setRead({ src: null, facts: null, bytes: null });
    if (target === null || look === 'file') return undefined;
    void (async () => {
      if (target.kind === 'local') {
        if (look !== 'pdf') return;
        const local = await loadLocalPdf(target.path);
        if (live && local.kind === 'pdf') setRead({ src: local.src, facts: null, bytes: null });
        return;
      }
      const got = await readRemoteBytes(target.host, target.path);
      if (!live || !('bytes' in got)) return;
      made = URL.createObjectURL(new Blob([got.bytes as BlobPart], { type: mimeOf(look, target.path) }));
      setRead({ src: made, facts: look === 'pdf' ? pdfFacts(got.bytes) : null, bytes: got.bytes.length });
    })();
    return () => {
      live = false;
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [target, look]);
  return read;
}

/** SIMUX's own preview picture of the file, or null while it is made, and when it cannot be. */
function usePreview(target: ReadableLocation | null, look: Look): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    if (target === null || look === 'file') return undefined;
    void (async () => {
      for (let tries = 0; tries < 8 && live; tries += 1) {
        const answer = await requestThumbnail(target, undefined, 480);
        if (!live) return;
        if (answer?.kind === 'ready') {
          try { setSrc(thumbnailSrc(answer)); } catch { /* A cache entry it will not show: the paper stays. */ }
          return;
        }
        if (answer?.kind !== 'preparing') return;
        await new Promise<void>((resolve) => { window.setTimeout(resolve, 700); });
      }
    })();
    return () => { live = false; };
  }, [target, look]);
  return src;
}

/** A frame the app's own rules refuse draws blank: say so by falling back to the paper, never a white box. */
function useRefused(src: string | null): boolean {
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    setRefused(false);
    if (src === null || !src.startsWith('blob:')) return undefined;
    const said = (event: SecurityPolicyViolationEvent): void => {
      if (event.blockedURI.startsWith('blob')) setRefused(true);
    };
    document.addEventListener('securitypolicyviolation', said);
    return () => document.removeEventListener('securitypolicyviolation', said);
  }, [src]);
  return refused;
}

/* ---- the thumbnail ------------------------------------------------------------------------------------------------ */

/** The still page inside the thumbnail: a picture when there is one, else the WebView's view of the first page, still. */
function Page({ look, preview, src, onDrawn }: {
  look: Look; preview: string | null; src: string | null; onDrawn: () => void;
}): JSX.Element | null {
  const refused = useRefused(src);
  if (preview !== null) {
    return <img className={css.thumbPicture} src={preview} alt="" draggable={false} onLoad={onDrawn} data-attachment-page="preview" />;
  }
  if (src === null || refused) return null;
  if (look === 'picture') {
    return <img className={css.thumbPicture} src={src} alt="" draggable={false} onLoad={onDrawn} data-attachment-page="picture" />;
  }
  return (
    <iframe
      className={css.thumbFrame}
      src={`${src}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
      tabIndex={-1}
      aria-hidden="true"
      data-attachment-page="frame"
      onLoad={onDrawn}
    />
  );
}

export function AttachmentCard({ attachment, host }: { attachment: EmailAttachment; host: string }): JSX.Element {
  const { name, delivery } = attachment;
  const look = lookOf(name);
  const target = useMemo(() => (delivery === null ? null : deliveryTarget(delivery, '~', host)), [delivery, host]);
  const read = useRead(target, look);
  const preview = usePreview(target, look);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => { setDrawn(false); }, [read.src, preview]);
  const [open, setOpen] = useState(false);
  const press = useRef<HTMLButtonElement | null>(null);
  const opens = delivery !== null && look !== 'file';
  const facts = delivery === null ? ATTACHMENT_WORDS.notInNote : attachmentFacts(look, read.facts, read.bytes);
  const card = (
    <>
      <span className={css.thumb} data-look={look} data-attachment-drawn={drawn ? '' : undefined} aria-hidden="true">
        <span className={css.thumbPaper}>
          <span className={css.thumbLine} />
          <span className={css.thumbLine} />
          <span className={css.thumbLineShort} />
          <span className={css.thumbMark}>{look === 'pdf' ? ATTACHMENT_WORDS.pdf : extensionOf(name).toUpperCase() || ATTACHMENT_WORDS.file}</span>
        </span>
        {opens && <Page look={look} preview={preview} src={read.src} onDrawn={() => setDrawn(true)} />}
      </span>
      <span className={css.fileWords}>
        <span className={css.fileName} data-attachment-name="">{name}</span>
        <span className={css.fileFacts} data-attachment-facts="">{facts}</span>
      </span>
    </>
  );
  if (!opens) return <div className={css.file} data-attachment={name}>{card}</div>;
  return (
    <>
      <button
        ref={press}
        type="button"
        className={`${css.file} ${css.fileDoor}`}
        data-attachment={name}
        aria-label={ATTACHMENT_WORDS.open(name)}
        aria-haspopup="dialog"
        onClick={(event) => { event.stopPropagation(); setOpen(true); }}
      >
        {card}
      </button>
      {open && target !== null && (
        <FullSize
          name={name}
          look={look}
          target={target}
          facts={facts}
          onClose={() => {
            setOpen(false);
            press.current?.focus();
          }}
        />
      )}
    </>
  );
}

/* ---- full size ---------------------------------------------------------------------------------------------------- */

/** WHERE THE FULL PAGE IS DRAWN FROM, as the stage reads a PDF today (components/stage/StageMedia): a file on his Mac
 *  through the WebView's own view; a file on another machine from the copy Download makes, else from its bytes. */
function useFull(target: ReadableLocation, look: Look): { src: string | null; miss: boolean } {
  const [src, setSrc] = useState<string | null>(null);
  const [miss, setMiss] = useState(false);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    void (async () => {
      if (target.kind === 'local') {
        if (look === 'pdf') {
          const local = await loadLocalPdf(target.path);
          if (!live) return;
          if (local.kind === 'pdf') setSrc(local.src); else setMiss(true);
        } else setMiss(true);
        return;
      }
      if (look === 'pdf') {
        try {
          const saved = await downloadDelivery(target);
          const local = await loadLocalPdf(saved.path);
          if (!live) return;
          if (local.kind === 'pdf') { setSrc(local.src); return; }
        } catch {
          /* No copy on this Mac to frame: the bytes below. */
        }
      }
      const got = await readRemoteBytes(target.host, target.path);
      if (!live) return;
      if (!('bytes' in got)) { setMiss(true); return; }
      made = URL.createObjectURL(new Blob([got.bytes as BlobPart], { type: mimeOf(look, target.path) }));
      setSrc(made);
    })();
    return () => {
      live = false;
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [target, look]);
  const refused = useRefused(look === 'pdf' ? src : null);
  return { src, miss: miss || refused };
}

function FullSize({ name, look, target, facts, onClose }: {
  name: string; look: Look; target: ReadableLocation; facts: string; onClose: () => void;
}): JSX.Element {
  const { src, miss } = useFull(target, look);
  const close = useRef<HTMLButtonElement | null>(null);
  const backdrop = useBackdropDismiss(onClose);
  useEffect(() => { close.current?.focus(); }, []);
  /* NOTHING TYPED HERE REACHES WHAT IS UNDER IT. The sheet is drawn over the whole window but stands, for React, inside
   * the email that opened it, so a key would otherwise climb to the email, the inbox row and the inbox's own keys.
   * Escape closes it; every other key stays inside. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };
  return createPortal(
    <div
      className={css.full}
      role="dialog"
      aria-modal="true"
      aria-label={name}
      data-attachment-full={name}
      onKeyDown={onKeyDown}
      onMouseDown={backdrop.onMouseDown}
      onMouseUp={backdrop.onMouseUp}
      onClick={(event) => { backdrop.onClick(event); event.stopPropagation(); }}
    >
      <div className={css.fullSheet} data-look={look}>
        <div className={css.fullHead}>
          <span className={css.fullWords}>
            <span className={css.fullName}>{deliveredName(name)}</span>
            <span className={css.fullFacts}>{facts}</span>
          </span>
          <button ref={close} type="button" className={css.fullClose} data-attachment-close="" onClick={onClose}>
            {ATTACHMENT_WORDS.close}
            <span className={css.fullKey} aria-hidden="true">esc</span>
          </button>
        </div>
        <div className={css.fullBody}>
          {miss
            ? <p className={css.fullMiss} role="status">{ATTACHMENT_WORDS.miss}</p>
            : src === null
              ? <p className={css.fullWait} role="status">{ATTACHMENT_WORDS.reading}</p>
              : look === 'pdf'
                ? <iframe className={css.fullFrame} src={`${src}#toolbar=0&navpanes=0&view=FitH`} aria-label={name} data-attachment-frame="" />
                : <img className={css.fullPicture} src={src} alt={name} data-attachment-frame="" />}
        </div>
      </div>
    </div>,
    document.body,
  );
}
