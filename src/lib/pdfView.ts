

import { A4, type PdfFacts, type Size } from './stageMedia';

/** WebKit's own room around the pages and between them, in points (PDFDocumentLayout.h: documentMargin {16, 18},
 *  pageMargin {14, 16}; a page's row stands its page margin's height under it). */
export const WEBKIT_PDF_MARGIN: Readonly<Size> = { width: 16, height: 18 };
export const WEBKIT_PDF_GAP = 16;

/** A little room to spare under the last page, so a page a few points longer than the first one still leaves the whole
 *  document inside the frame (any shortfall would draw every page smaller). */
export const PDF_FRAME_SPARE = 0.015;

/** How far he may zoom: half the room's width to four times it. */
export const PDF_ZOOM_MIN = 0.5;
export const PDF_ZOOM_MAX = 4;

/** How long the size must hold still before the frame is laid out again at it (a pinch or a window drag in flight is
 *  drawn by scaling the frame already there). */
export const PDF_SETTLE_MS = 220;

/** THE WHOLE DOCUMENT as WebKit lays it out, in points: every page in one column at its own size, the first page's size
 *  standing for every page (a PDF's pages almost always share one). */
export function webkitDocumentSize(pages: number, page: Size): Size {
  const n = Math.max(1, Math.floor(pages));
  return {
    width: page.width + 2 * WEBKIT_PDF_MARGIN.width,
    height: 2 * WEBKIT_PDF_MARGIN.height + n * page.height + (n - 1) * WEBKIT_PDF_GAP,
  };
}

/** His zoom, held inside its bounds; 1 is the room's own width. */
export function clampPdfZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, zoom));
}

export interface PdfFrameBox extends Size {
  /** True when the frame is as tall as the counted document (SIMUX scrolls and zooms it); false when the pages could not
   *  be counted and the frame is the room's own size and scrolls itself. */
  counted: boolean;
}

/** THE FRAME'S BOX for a room, a zoom and what the file says of itself: as wide as the room times the zoom, and as tall as
 *  the whole document at that width, never shorter than the room. Null until the room has a size. */
export function pdfFrameBox(room: Size | null, zoom: number, facts: PdfFacts | null): PdfFrameBox | null {
  if (room === null || !(room.width > 0) || !(room.height > 0)) return null;
  const pages = facts?.pages ?? null;
  if (pages === null || pages < 1) {
    return { width: Math.floor(room.width), height: Math.floor(room.height), counted: false };
  }
  const width = Math.max(1, Math.round(room.width * clampPdfZoom(zoom)));
  const doc = webkitDocumentSize(pages, facts?.page ?? A4);
  const tall = Math.ceil(width * (doc.height / doc.width) * (1 + PDF_FRAME_SPARE));
  return { width, height: Math.max(Math.floor(room.height), tall), counted: true };
}

/** WHAT THE ROOM SCROLLS: the frame, centred across while it is narrower than the room, from the room's top. */
export function pdfCanvas(room: Size, frame: Size): { width: number; height: number; left: number } {
  return {
    width: Math.max(frame.width, Math.floor(room.width)),
    height: Math.max(frame.height, Math.floor(room.height)),
    left: Math.max(0, Math.floor((room.width - frame.width) / 2)),
  };
}

/** THE SCROLL THAT KEEPS THE POINT UNDER HIS POINTER where it was, as the frame goes from one box to another: the point of
 *  the document under `at` (a place in the room's view) before, back under `at` after, held inside what can scroll. */
export function pdfScrollKeeping(
  room: Size, was: Size, now: Size, scroll: { left: number; top: number }, at: { x: number; y: number },
): { left: number; top: number } {
  const before = pdfCanvas(room, was);
  const after = pdfCanvas(room, now);
  const rx = was.width > 0 ? now.width / was.width : 1;
  const ry = was.height > 0 ? now.height / was.height : 1;
  const x = (scroll.left + at.x - before.left) * rx + after.left - at.x;
  const y = (scroll.top + at.y) * ry - at.y;
  const most = { left: Math.max(0, after.width - Math.floor(room.width)), top: Math.max(0, after.height - Math.floor(room.height)) };
  return {
    left: Math.round(Math.min(most.left, Math.max(0, x))),
    top: Math.round(Math.min(most.top, Math.max(0, y))),
  };
}

/** A wheel's turn with Command or Control held, as a zoom factor: a pinch arrives as many small turns and a mouse notch as
 *  one large one, so one event is held to about a quarter either way. */
export function pdfWheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const held = Math.max(-25, Math.min(25, Number.isFinite(px) ? px : 0));
  return Math.exp(-held * 0.01);
}

/** THE ADDRESS THE FRAME OPENS: the file itself at its first page. Chromium reads the rest (no toolbar, no side panel, fit
 *  to width); WebKit reads only a first `page=` or `nameddest=` part, so it ignores it and opens at the top. */
export function pdfAddress(src: string): string {
  return `${src}#toolbar=0&navpanes=0&view=FitH`;
}
