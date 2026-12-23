


export interface Size {
  width: number;
  height: number;
}

/** 'whole' is the picture as it opens; 'near' is the other view his press asks for. */
export type PictureMode = 'whole' | 'near';

/** What the one zoom does from where the picture stands now. */
export type PictureZoom = 'enlarge' | 'trueSize' | 'fit';

export interface PictureView {
  /** The box drawn now, in the page's own points. */
  box: Size;
  /** The box drawn over true size: 1 is true size. */
  scale: number;
  /** What the zoom does from here, or null when the room shows it at true size exactly. */
  zoom: PictureZoom | null;
  /** True when the box is larger than the room, so the room scrolls and a drag moves it. */
  scrolls: boolean;
}

/** An enlarged small picture stops at four times true size: past that it is a blur, not a detail. */
export const ENLARGE_MAX = 4;

/** The words on screen for this type. Plain, short, his own language; no dashes. */
export const PICTURE_WORDS = {
  kicker: 'A picture',
  reading: 'Reading the picture',
  miss: 'SIMUX could not read this picture.',
  noFile: 'SIMUX cannot tell which file this note names.',
  zoom: { enlarge: 'Enlarge', trueSize: 'Show true size', fit: 'Fit to the stage' } as Record<PictureZoom, string>,
  zoomKey: 'Space',
  /* The head's pair (../DocActions), and what each key says for a moment after its press. */
  viewTip: 'Open the picture on your Mac',
  downloadTip: 'Save the picture to your Downloads',
  opened: 'Opened',
  couldNot: 'Could not',
} as const;

/** A picture's own pixels over the pixel ratio: his screen's own pixels. */
export function trueBox(own: Size, pixelRatio: number): Size {
  const ratio = pixelRatio > 0 && Number.isFinite(pixelRatio) ? pixelRatio : 1;
  return { width: own.width / ratio, height: own.height / ratio };
}

/** WHERE THE PICTURE STANDS in a room, in a mode. Null until both its own size and the room are known. */
export function pictureView(own: Size, room: Size, pixelRatio: number, mode: PictureMode): PictureView | null {
  if (!(own.width > 0) || !(own.height > 0) || !(room.width > 0) || !(room.height > 0)) return null;
  const real = trueBox(own, pixelRatio);
  const fit = Math.min(room.width / real.width, room.height / real.height);
  const exact = Math.abs(fit - 1) < 0.005;
  const large = fit < 1 && !exact;
  let scale: number;
  if (mode === 'whole' || exact) scale = Math.min(1, fit);
  else scale = large ? 1 : Math.min(fit, ENLARGE_MAX);
  const box = { width: Math.max(1, Math.round(real.width * scale)), height: Math.max(1, Math.round(real.height * scale)) };
  let zoom: PictureZoom | null;
  if (exact) zoom = null;
  else if (mode === 'whole') zoom = large ? 'trueSize' : 'enlarge';
  else zoom = large ? 'fit' : 'trueSize';
  return { box, scale, zoom, scrolls: box.width > room.width + 0.5 || box.height > room.height + 0.5 };
}

/** The facts line under the picture's name: its own pixels, then true size or the share of it drawn. Short enough for
 *  one line of the label, so a zoom never makes the label grow. */
export function pictureFacts(own: Size, scale: number): string {
  const pixels = `${own.width} × ${own.height}`;
  if (Math.abs(scale - 1) < 0.005) return `${pixels} · true size`;
  return `${pixels} · shown at ${Math.max(1, Math.round(scale * 100))} percent`;
}

/** WHERE A ZOOM AT A POINT PUTS THE ROOM'S SCROLL, so the point he pressed stays under his pointer. `at` is the press's
 *  share across and down the picture (0 to 1); `pointer` is where the press was, from the room's own corner. */
export function scrollToKeep(at: { x: number; y: number }, pointer: { x: number; y: number }, box: Size, room: Size, pad: number): { left: number; top: number } {
  const clamp = (value: number, most: number): number => Math.max(0, Math.min(Math.max(0, most), Math.round(value)));
  return {
    left: clamp(pad + at.x * box.width - pointer.x, box.width + 2 * pad - room.width),
    top: clamp(pad + at.y * box.height - pointer.y, box.height + 2 * pad - room.height),
  };
}
