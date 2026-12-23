




export type MediaVerdict = 'pass' | 'fail' | 'note';

/**
 * ONE MEDIA ITEM, as the caller knows it before anything loads.
 *
 * `w` and `h` are the sidecar's when a sidecar exists (studio's engine writes
 * one beside every frame) and absent everywhere else, which is every caller
 * this round. `src` is absent while the caller is still reading the bytes, and
 * `error` says why when the read failed: a tile that drew nothing for both
 * would tell the operator a missing file and a slow file apart by nothing.
 */
export interface MediaItem {
  /** Stable inside its own set. The set is what the arrows move through. */
  id: string;
  /** What the img element is pointed at. Absent while the read is in flight. */
  src?: string;
  /** The caption, in words: brand, round, take, what it is (rule four). */
  alt: string;
  /** Intrinsic width in pixels, when the caller knows it. */
  w?: number;
  /** Intrinsic height in pixels, when the caller knows it. */
  h?: number;
  /**
   * HOW LONG THE CLIP IS, in seconds, when the caller knows it.
   *
   * It comes from the round's own wire, so a timeline beside this item can draw
   * its track BEFORE the media element has loaded its metadata. Without it the
   * big view would say "the length is not known yet" for the first moment of
   * every clip he opens, which is true and useless.
   *
   * `null` and absent both mean the same thing here and are both honest: a
   * still has no duration, and a clip whose wire did not carry one is not a
   * clip whose length is zero.
   */
  duration?: number | null;
  /**
   * THE COMPARE SOURCE, and it hangs on the item rather than on the lightbox.
   *
   * Rule three says compare offers "the source that belongs to this item". A
   * single compare source held by the lightbox would be the wrong picture the
   * moment an arrow key moved, because the set is a round of six frames and
   * each one has its own product shot or its own earlier version. It is itself
   * a media item: it has a src, a size and words of its own.
   *
   * UNUSED THIS ROUND and drawn by nothing. It is in the type now because a
   * type learned later is a type every caller has to be revisited for.
   */
  compare?: MediaItem;
  /** Why this item cannot be drawn. The tile says so rather than staying blank. */
  error?: string;
  

  kind?: 'image' | 'video' | 'audio' | 'text' | 'page';
  /**
   * THE STILL TO DRAW BEFORE A FILM IS ASKED FOR, and the whole reason arrowing
   * a round of films is affordable.
   *
   * Studio's payload design: arriving on a film draws the POSTER only, and the
   * film itself streams on an explicit press. The posters in a real round run
   * about 50 KB each against 27 to 41 MB for the films, so ten films cost about
   * 550 KB on arrival instead of about 300 MB. A neighbour is never preloaded:
   * at 30 MB a wrong guess costs more than the wait he asked for.
   */
  poster?: string;
  /**
   * WHERE THIS FILE ACTUALLY LIVES, absolute, on the machine that produced it.
   *
   * Nothing draws a picture from it and nothing builds an address out of it:
   * the bytes come through the media door and only through it. It is here so
   * that a surface offering "reveal this in Finder" can be handed the frame and
   * nothing wider, which is rule three applied to a path rather than to a set.
   *
   * Absent for every caller that has no such path, which is the chat viewer.
   */
  sourcePath?: string;
  /**
   * WHERE THE FILE'S OWN BYTES CAN BE FETCHED, when they are not on this
   * machine yet. It is the door's `/m/<sha256>` and never the thumbnail: a
   * reveal that downloaded a 480 wide thumb into his project folder would put
   * the wrong file in his Premiere bin.
   */
  downloadUrl?: string;
}

/**
 * THE ASPECT A TILE HOLDS FOR AN ITEM NOBODY MEASURED.
 *
 * Four by three, and the value matters less than its being fixed: a tile that
 * reserved nothing would collapse to zero height and grow when the bytes
 * arrived, which moves every line under it. Once sidecars reach a caller the
 * caller passes `w` and `h` and this is never consulted.
 */
export const MEDIA_RESERVE_ASPECT = 4 / 3;

/** The box a tile holds, from what is known, before any byte of media loads. */
export function mediaAspect(item: Pick<MediaItem, 'w' | 'h'>): number {
  const { w, h } = item;
  if (typeof w !== 'number' || typeof h !== 'number') return MEDIA_RESERVE_ASPECT;
  if (!(w > 0) || !(h > 0)) return MEDIA_RESERVE_ASPECT;
  return w / h;
}

/**
 * WHAT THE FRAME IS SHOWING, as two numbers and a null.
 *
 * `zoom` is null while the media is fitted to the frame, which is where every
 * lightbox opens and where the fit half of the space key lands. A number is a
 * multiple of the media's OWN pixels, so 1 is one hundred percent whatever the
 * window is doing, which is the only reading that means anything when the
 * question is whether a mark is legible.
 *
 * `x` and `y` are the pan, in frame pixels, and they are meaningless while
 * fitted: a fitted picture has nowhere to go.
 */
export interface MediaView {
  zoom: number | null;
  x: number;
  y: number;
}

/** Where every lightbox opens, and where Esc and the fit half of space land. */
export const MEDIA_FITTED: MediaView = { zoom: null, x: 0, y: 0 };

/** One hundred percent: the media's own pixels, centred. */
export const MEDIA_ACTUAL: MediaView = { zoom: 1, x: 0, y: 0 };

export const MEDIA_ZOOM_MIN = 0.1;
export const MEDIA_ZOOM_MAX = 8;

/** A zoom the frame can actually draw. Beyond these the picture is either a
 *  speck or a single pixel wall, and both read as the viewer being broken. */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MEDIA_ZOOM_MAX, Math.max(MEDIA_ZOOM_MIN, zoom));
}

/**
 * ZOOM ABOUT THE POINTER, which is the only zoom that feels like a loupe.
 *
 * `pointer` is where the pointer is, in frame pixels, measured from the
 * frame's centre, because the centre is where a fitted picture sits and the
 * pan is measured from there too. `from` is the scale the picture is drawn at
 * right now, which the component reads off the rendered image, because a
 * fitted picture's scale is a fact about layout and not about state.
 *
 * The content point under the pointer must not move, so with s' the new scale:
 *
 *     pointer - x' = (pointer - x) * s' / s
 *
 * which is the line below. Zoom out far enough and the picture walks back to
 * the middle on its own, which is what the multiplication does at s' < s.
 */
export function zoomAbout(
  view: MediaView,
  from: number,
  factor: number,
  pointer: { x: number; y: number },
): MediaView {
  const current = view.zoom ?? from;
  const scale = current > 0 ? current : 1;
  const next = clampZoom(scale * factor);
  const ratio = next / scale;
  return {
    zoom: next,
    x: pointer.x - (pointer.x - view.x) * ratio,
    y: pointer.y - (pointer.y - view.y) * ratio,
  };
}

/** Drag pans, and only once there is somewhere to pan to. A fitted picture
 *  fills no more than the frame, so a drag on it is a drag on nothing. */
export function panBy(view: MediaView, dx: number, dy: number): MediaView {
  if (view.zoom === null) return view;
  return { zoom: view.zoom, x: view.x + dx, y: view.y + dy };
}

/**
 * THE NEXT PLACE IN THIS SET, and there is no place outside it.
 *
 * It clamps rather than wrapping. An operator arrowing through a round of six
 * wants to feel the end of the round, and a wrap would put frame one back on
 * screen looking exactly like a fresh set. An empty set answers 0 because
 * there is nothing else honest to answer; the lightbox draws no set at all.
 */
export function stepIndex(index: number, step: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(total - 1, Math.max(0, index + step));
}

/** "3 of 6", and nothing at all for a set of one: a counter over a lone
 *  picture is chrome saying the obvious (rule seven). */
export function mediaCounter(index: number, total: number): string | null {
  if (total <= 1) return null;
  return `${index + 1} of ${total}`;
}

/** What one key does. Null is a key this surface does not answer to. */
export type MediaKeyAction =
  | { kind: 'step'; step: number }
  /** Toggle fit and one hundred percent. The chat viewer's own two-state
   *  image toggle is the seed this grew from. */
  | { kind: 'size' }
  /** Take the frame edge to edge and put the last of the chrome away. */
  | { kind: 'fill' }
  | { kind: 'close' }
  | { kind: 'verdict'; verdict: MediaVerdict };



export function mediaKeyAction(
  key: string,
  options: { verdicts: boolean },
): MediaKeyAction | null {
  switch (key) {
    case 'ArrowLeft':
      return { kind: 'step', step: -1 };
    case 'ArrowRight':
      return { kind: 'step', step: 1 };
    case 'Escape':
      return { kind: 'close' };
    case ' ':
      return { kind: 'size' };
    case 'Enter':
      return { kind: 'fill' };
    default:
      break;
  }
  const letter = key.length === 1 ? key.toLowerCase() : key;
  if (!options.verdicts) return null;
  if (letter === 'f') return { kind: 'verdict', verdict: 'fail' };
  if (letter === 'p') return { kind: 'verdict', verdict: 'pass' };
  if (letter === 'n') return { kind: 'verdict', verdict: 'note' };
  

  return null;
}
