

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { rowHost, rowLeadSentence, type AnswerRowRead, type Delivery } from '../../lib/answers';
import { deliveryTarget } from '../../lib/artifactDelivery';
import { pressDeliveryDoor } from '../../lib/deliveryPress';
import { deliveredName, downloadDelivery, DOOR_WORDS } from '../../lib/deliveryDownload';
import { loadDoc, loadLocalPdf, readRemoteBytes } from '../../lib/doc';
import {
  pdfFactsLine, pictureSizeLine, trueSizeBox, type PdfFacts, type Size, type StageLook,
} from '../../lib/stageMedia';
import { localPdfFacts, readPdfFacts } from '../../lib/pdfLocalFacts';
import { useTip } from '../../lib/tips';
import type { ReadableLocation } from '../../types/estate';
import { documentKey, mkPane } from '../../types/estate';
import StageDocument from '../lanestage/StageDocument';
import PdfView from './PdfView';
import { docPlaceKey } from '../../lib/docPlace';
import { useDocPlaceScope } from '../../lib/framePlace';
import HeadGlyph from '../avatar/HeadGlyph';
import keys from '../lanestage/HeadKey.module.css';
import css from './StageMedia.module.css';
import { FINDER_WORDS } from '../../lib/actWords';

export const STAGE_MEDIA_WORDS = {
  reading: 'Reading',
  noFile: 'SIMUX cannot tell which file this note names.',
  pictureMiss: 'SIMUX could not read this picture.',
  pdfMiss: 'SIMUX could not draw this PDF here. Download it to open it on your Mac.',
  trueSize: 'Show at true size',
  fitSize: 'Fit it to the stage',
  saving: 'Saving',
  finding: FINDER_WORDS.working,
  couldNot: 'Could not',
} as const;

/** How far the media stands in from the sheet's edges. */
const PAD = 28;

/** The room an element offers, kept current as the stage resizes. */
function useRoom(): [RefObject<HTMLDivElement>, Size | null] {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return undefined;
    const read = (): void => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      setRoom((was) => (was !== null && was.width === next.width && was.height === next.height ? was : next));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, room];
}

/* ---- THE DOORS, in the sheet's head ------------------------------------------------------------------------------- */

type Door = 'download' | 'finder';

function Doors({ slot, delivery, host }: { slot: HTMLElement | null; delivery: Delivery; host: string }): JSX.Element | null {
  const tip = useTip();
  const [said, setSaid] = useState<Partial<Record<Door, { words: string; tip: string }>>>({});
  const timers = useRef<number[]>([]);
  useEffect(() => () => { for (const t of timers.current) window.clearTimeout(t); }, []);
  const press = (door: Door): void => {
    void pressDeliveryDoor(door, delivery, host, {
      report: (step) => {
        if (step.kind === 'working') {
          const words = door === 'download' ? STAGE_MEDIA_WORDS.saving : STAGE_MEDIA_WORDS.finding;
          setSaid((was) => ({ ...was, [door]: { words, tip: step.said?.text ?? words } }));
          return;
        }
        const ok = step.said.tone !== 'fault';
        /* What the press did is the door's own sentence (lib/actWords): the one save sentence, or Finder showing it. */
        const words = !ok ? STAGE_MEDIA_WORDS.couldNot : step.said.text;
        setSaid((was) => ({ ...was, [door]: { words, tip: step.said.text } }));
        timers.current.push(window.setTimeout(() => setSaid((was) => ({ ...was, [door]: undefined })), 4_000));
      },
    });
  };
  if (slot === null) return null;
  

  return createPortal(
    <span className={keys.row}>
      {(['download', 'finder'] as const).map((door) => {
        const now = said[door];
        return (
          <button
            key={door}
            type="button"
            className={keys.key}
            data-stage-media-door={door}
            aria-label={now?.words ?? DOOR_WORDS[door]}
            data-tip={tip(now?.tip ?? DOOR_WORDS[door])}
            onClick={() => press(door)}
          >
            <HeadGlyph name={door === 'download' ? 'download' : 'view'} className={keys.glyph} />
          </button>
        );
      })}
    </span>,
    slot,
  );
}

/* ---- A PICTURE ---------------------------------------------------------------------------------------------------- */

function StagePicture({ row, delivery, target }: { row: AnswerRowRead; delivery: Delivery; target: ReadableLocation }): JSX.Element {
  const tip = useTip();
  const [read, setRead] = useState<{ src: string } | { miss: string } | null>(null);
  useEffect(() => {
    let live = true;
    setRead(null);
    void loadDoc(target, 'image').then((got) => {
      if (!live) return;
      setRead(got.kind === 'image' ? { src: got.src } : { miss: got.kind === 'failed' ? got.detail : STAGE_MEDIA_WORDS.pictureMiss });
    });
    return () => { live = false; };
  }, [target]);
  const [own, setOwn] = useState<Size | null>(null);
  const [roomRef, room] = useRoom();
  const [actual, setActual] = useState(false);
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const fit = own === null || room === null
    ? null
    : trueSizeBox(own, { width: room.width - 2 * PAD, height: room.height - 2 * PAD }, ratio);
  const large = fit !== null && !fit.fits;
  const shownAtTrue = actual && large;
  const drawn = own === null || fit === null
    ? null
    : shownAtTrue ? { width: Math.round(own.width / ratio), height: Math.round(own.height / ratio) } : fit.box;
  const lead = rowLeadSentence(row) ?? delivery.label ?? '';
  const name = delivery.label ?? deliveredName(target.path);
  return (
    <div className={css.media} data-stage-media="picture">
      <div
        ref={roomRef}
        className={`${css.room} ${shownAtTrue ? css.roomScroll : ''}`}
        data-stage-picture-room=""
        data-stage-picture-at={shownAtTrue ? 'true' : 'fit'}
      >
        {read !== null && 'src' in read && (
          <img
            className={`${css.picture} ${large ? (shownAtTrue ? css.pictureOut : css.pictureIn) : ''}`}
            src={read.src}
            alt={name}
            draggable={false}
            data-stage-picture=""
            data-stage-picture-size={drawn === null ? '' : `${drawn.width}x${drawn.height}`}
            style={drawn === null ? { visibility: 'hidden' } : { width: `${drawn.width}px`, height: `${drawn.height}px` }}
            data-tip={tip(large ? (shownAtTrue ? STAGE_MEDIA_WORDS.fitSize : STAGE_MEDIA_WORDS.trueSize) : undefined)}
            onLoad={(event) => {
              const img = event.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) setOwn({ width: img.naturalWidth, height: img.naturalHeight });
            }}
            onClick={() => { if (large) setActual((was) => !was); }}
          />
        )}
        {read === null && <span className={css.waiting} aria-label={STAGE_MEDIA_WORDS.reading} data-stage-media-waiting="" />}
        {read !== null && 'miss' in read && <p className={css.miss} data-stage-media-miss="">{read.miss}</p>}
      </div>
      <div className={css.caption} data-stage-media-caption="">
        <p className={css.captionWords}>{lead}</p>
        {own !== null && fit !== null && (
          <p className={css.captionFacts} data-stage-picture-facts="">{pictureSizeLine(own, shownAtTrue ? 1 : fit.scale)}</p>
        )}
      </div>
    </div>
  );
}

/* ---- A PDF -------------------------------------------------------------------------------------------------------- */

/** WHERE THE PDF IS DRAWN FROM. On his Mac the WebView's own PDF view draws a file on his Mac only (lib/doc
 *  `loadLocalPdf`), so a PDF on another machine is drawn from the copy View in SIMUX makes in Downloads, exactly as that
 *  door does today. Where no such copy can be framed, its bytes are framed as they are. */


const PDFS_KEPT = 4;
const pdfsRead = new Map<string, { src: string; facts: PdfFacts | null; made: boolean }>();

function keepPdf(key: string, read: { src: string; facts: PdfFacts | null; made: boolean }): void {
  pdfsRead.delete(key);
  pdfsRead.set(key, read);
  while (pdfsRead.size > PDFS_KEPT) {
    const oldest = pdfsRead.keys().next().value;
    if (oldest === undefined) break;
    const gone = pdfsRead.get(oldest);
    pdfsRead.delete(oldest);
    if (gone?.made === true) URL.revokeObjectURL(gone.src);
  }
}

function usePdf(target: ReadableLocation): { src: string | null; facts: PdfFacts | null; miss: string | null } {
  const kept = pdfsRead.get(documentKey(target)) ?? null;
  const [src, setSrc] = useState<string | null>(kept?.src ?? null);
  const [facts, setFacts] = useState<PdfFacts | null>(kept?.facts ?? null);
  const [miss, setMiss] = useState<string | null>(null);
  useEffect(() => {
    /* A PDF READ BEFORE stands from what was kept, and is not read again for this open. */
    const held = pdfsRead.get(documentKey(target));
    if (held !== undefined) {
      setSrc(held.src);
      setFacts(held.facts);
      setMiss(null);
      return undefined;
    }
    let live = true;
    let made: string | null = null;
    setSrc(null);
    setFacts(null);
    setMiss(null);
    void (async () => {
      if (target.kind === 'local') {
        const local = await loadLocalPdf(target.path);
        if (!live) return;
        if (local.kind !== 'pdf') { setMiss(local.detail); return; }
        setSrc(local.src);
        keepPdf(documentKey(target), { src: local.src, facts: null, made: false });
        /* ITS FACTS TOO, so the PDF view stands its frame as tall as every page (components/stage/PdfView). */
        const read = await localPdfFacts(target.path);
        if (live && read !== null) {
          setFacts(read.facts);
          keepPdf(documentKey(target), { src: local.src, facts: read.facts, made: false });
        }
        return;
      }
      const bytes = await readRemoteBytes(target.host, target.path);
      if (!live) return;
      let factsRead: PdfFacts | null = null;
      if ('bytes' in bytes) {
        const read = await readPdfFacts(bytes.bytes);
        if (!live) return;
        setFacts(read);
        factsRead = read;
      }
      try {
        const saved = await downloadDelivery(target);
        const local = await loadLocalPdf(saved.path);
        if (!live) return;
        if (local.kind === 'pdf') {
          setSrc(local.src);
          keepPdf(documentKey(target), { src: local.src, facts: factsRead, made: false });
          return;
        }
      } catch {
        /* No copy on this Mac to frame: the bytes below. */
      }
      if (!live) return;
      if ('bytes' in bytes) {
        const address = URL.createObjectURL(new Blob([bytes.bytes as BlobPart], { type: 'application/pdf' }));
        keepPdf(documentKey(target), { src: address, facts: factsRead, made: true });
        setSrc(address);
        return;
      }
      setMiss(bytes.detail);
    })();
    return () => {
      live = false;
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [target]);
  /* A FRAME THE APP'S OWN RULES REFUSE draws blank, so the refusal is said in words instead. */
  useEffect(() => {
    if (src === null || !src.startsWith('blob:')) return undefined;
    const refused = (event: SecurityPolicyViolationEvent): void => {
      if (event.blockedURI.startsWith('blob')) setMiss(STAGE_MEDIA_WORDS.pdfMiss);
    };
    document.addEventListener('securitypolicyviolation', refused);
    return () => document.removeEventListener('securitypolicyviolation', refused);
  }, [src]);
  return { src, facts, miss };
}

function StagePdf({ row, delivery, target }: { row: AnswerRowRead; delivery: Delivery; target: ReadableLocation }): JSX.Element {
  const { src, facts, miss } = usePdf(target);
  const scope = useDocPlaceScope();
  const lead = rowLeadSentence(row) ?? delivery.label ?? '';
  const factsLine = [facts === null ? '' : pdfFactsLine(facts), deliveredName(target.path)].filter((part) => part !== '').join(' · ');
  /* EVERY PAGE, IN ORDER, FILLING THE STAGE (ask 083851): one frame of the whole file as wide as the stage and as tall as
   * its pages, which the stage scrolls and he zooms (components/stage/PdfView). */
  return (
    <div className={css.media} data-stage-media="pdf">
      <div className={css.pdfRoom} data-stage-pdf-room="">
        <PdfView
          src={src}
          miss={miss}
          facts={facts}
          label={delivery.label ?? deliveredName(target.path)}
          placeKey={target.path === '' ? null : docPlaceKey(scope, 'pdf', target.path)}
          cover={<span className={css.waiting} aria-label={STAGE_MEDIA_WORDS.reading} data-stage-media-waiting="" />}
          missed={<p className={css.miss} data-stage-media-miss="">{miss}</p>}
        />
      </div>
      <div className={css.caption} data-stage-media-caption="">
        <p className={css.captionWords}>{lead}</p>
        <p className={css.captionFacts} data-stage-pdf-facts="">{factsLine}</p>
      </div>
    </div>
  );
}

/* ---- A PAGE ------------------------------------------------------------------------------------------------------- */

function StagePage({ target, doorsSlot }: { target: ReadableLocation; doorsSlot: HTMLElement | null }): JSX.Element {
  const pane = useMemo(() => ({ ...mkPane(deliveredName(target.path), 'doc'), location: target }), [target]);
  return (
    <div className={css.page} data-stage-media="page">
      <StageDocument pane={pane} doorsSlot={doorsSlot} />
    </div>
  );
}

/* ---- THE NOTE ----------------------------------------------------------------------------------------------------- */

export interface StageMediaProps {
  row: AnswerRowRead;
  look: Exclude<StageLook, 'card'>;
  delivery: Delivery;
  /** The sheet head's doors slot, null until the head has mounted. */
  doorsSlot: HTMLElement | null;
}

export default function StageMedia({ row, look, delivery, doorsSlot }: StageMediaProps): JSX.Element {
  const host = rowHost(row);
  const target = useMemo(() => deliveryTarget(delivery, '~', host), [delivery, host]);
  if (target === null) return <p className={css.miss} data-stage-media-miss="">{STAGE_MEDIA_WORDS.noFile}</p>;
  if (look === 'page') return <StagePage target={target} doorsSlot={doorsSlot} />;
  return (
    <>
      <Doors slot={doorsSlot} delivery={delivery} host={host} />
      {look === 'pdf'
        ? <StagePdf row={row} delivery={delivery} target={target} />
        : <StagePicture row={row} delivery={delivery} target={target} />}
    </>
  );
}
