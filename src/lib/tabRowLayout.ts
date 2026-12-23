


/** The row's numbers, in points, and its times, in milliseconds (see the header). */
export const TAB_ROW = {
  stripH: 40,
  tabTop: 6,
  tabH: 34,
  overlap: 18,
  maxW: 256,
  minInactiveW: 38,
  minActiveW: 56,
  insetX: 20,
  favicon: 16,
  titleL: 44,
  closeBox: 16,
  closeHoverMin: 68,
  titleRightWithClose: 42,
  btn: 28,
  padL: 8,
  padR: 8,
  searchTuck: 5,
  ntbTuck: 6,
  fadeMax: 20,
  edgeW: 22,
  slideMs: 150,
  cardDelayMs: 500,
  cardHideMs: 60,
  cardFadeMs: 120,
  cardW: 240,
  cardTop: 44,
  listTop: 38,
  listLeft: 8,
  listW: 340,
  dragStart: 4,
} as const;

/** Where the first tab's bounds begin in the row: the search key's 8 and 28, less the 5 its tab tucks under it. */
export const TAB_RUN_X0 = TAB_ROW.padL + TAB_ROW.btn - TAB_ROW.searchTuck;

/** Whole point widths summing to `total` (within the rounding of `w`), the points left over going to the first. */
function spread(n: number, w: number, total: number): number[] {
  const base = Math.floor(w + 1e-6);
  const extra = Math.abs(w * n - total) < 0.01 ? Math.round(total - base * n) : 0;
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) out.push(base + (i < extra ? 1 : 0));
  return out;
}

/**
 * CHROME'S SIZING: every tab the same, at most the standard width; the shown tab (`shown`, or -1) never under its least,
 * the rest shrinking evenly; whole points. `held`, by index, are the widths kept after a close by the pointer, which a
 * tab never grows past while the pointer stays (TabRow).
 */
export function tabWidths(n: number, room: number, shown: number, held?: ReadonlyArray<number | undefined>): number[] {
  if (n <= 0) return [];
  const total = room + TAB_ROW.overlap * (n - 1);
  const even = total / n;
  let out: number[];
  if (even >= TAB_ROW.maxW) out = new Array<number>(n).fill(TAB_ROW.maxW);
  else if (even >= TAB_ROW.minActiveW || shown < 0) out = spread(n, Math.max(even, TAB_ROW.minInactiveW), total);
  else {
    const rest = n > 1
      ? spread(n - 1, Math.max((total - TAB_ROW.minActiveW) / (n - 1), TAB_ROW.minInactiveW), total - TAB_ROW.minActiveW)
      : [];
    out = [];
    let k = 0;
    for (let i = 0; i < n; i += 1) out.push(i === shown ? TAB_ROW.minActiveW : rest[k++]);
  }
  if (held !== undefined) {
    out = out.map((w, i) => {
      const h = held[i];
      if (h === undefined) return w;
      return Math.min(w, i === shown ? Math.max(h, TAB_ROW.minActiveW) : h);
    });
  }
  return out;
}

/** The row laid out: each tab's width and place in the run, and where the run, its soft edges and the plus stand. */
export interface RowLayout {
  /** The room the tabs share: the row less its keys. */
  room: number;
  ws: number[];
  xs: number[];
  /** The run's whole width, the first tab's left to the last tab's right. */
  total: number;
  /** Past the floor: the row scrolls. */
  over: boolean;
  /** The visible stretch of the run, in the row's points, and where the run's own 0 sits inside it. */
  viewportLeft: number;
  viewportWidth: number;
  runLeft: number;
  scroll: number;
  maxScroll: number;
  /** The plus's left, in the row's points. */
  plusX: number;
  edgeLeftX: number;
  edgeRightX: number;
  edgeLeftShown: boolean;
  edgeRightShown: boolean;
}

/**
 * THE ROW AT `stripW` POINTS with `n` tabs, the shown one at `shown`: Chrome's widths (`tabWidths`), each tab
 * `TAB_ROW.overlap` points over the one before. PAST THE FLOOR THE ROW SCROLLS, held between the search key and the plus
 * so neither is painted over, the plus pinned at the end; `scroll` is clamped to the run, and with `reveal` the shown tab
 * is scrolled whole into view by the least that shows it. With no tabs the plus stands clear of the key.
 */
export function layoutRow(
  stripW: number, n: number, shown: number, scroll: number, reveal: boolean, held?: ReadonlyArray<number | undefined>,
): RowLayout {
  const room = Math.max(0, stripW - TAB_ROW.padR - TAB_ROW.btn + TAB_ROW.ntbTuck - TAB_RUN_X0);
  const ws = tabWidths(n, room, shown, held);
  const xs: number[] = [];
  let x = 0;
  for (let i = 0; i < n; i += 1) {
    xs.push(x);
    x += ws[i] - TAB_ROW.overlap;
  }
  const total = n > 0 ? xs[n - 1] + ws[n - 1] : 0;
  const keyRight = TAB_ROW.padL + TAB_ROW.btn;
  const plusEnd = stripW - TAB_ROW.padR - TAB_ROW.btn;
  const over = total > room + 0.5;
  const vl = over ? keyRight : TAB_RUN_X0;
  const vr = over ? plusEnd : TAB_RUN_X0 + room;
  const visL = vl - TAB_RUN_X0;
  const visR = vr - TAB_RUN_X0;
  const maxScroll = Math.max(0, total - visR);
  let s = scroll;
  if (reveal && shown >= 0 && shown < n) {
    if (xs[shown] < s + visL) s = xs[shown] - visL;
    else if (xs[shown] + ws[shown] > s + visR) s = xs[shown] + ws[shown] - visR;
  }
  s = Math.min(Math.max(s, 0), maxScroll);
  const plusX = n === 0 ? keyRight + 6 : over ? plusEnd : Math.min(TAB_RUN_X0 + total - s - TAB_ROW.ntbTuck, plusEnd);
  return {
    room,
    ws,
    xs,
    total,
    over,
    viewportLeft: vl,
    viewportWidth: Math.max(0, vr - vl),
    runLeft: TAB_RUN_X0 - vl,
    scroll: s,
    maxScroll,
    plusX,
    edgeLeftX: vl,
    edgeRightX: vr - TAB_ROW.edgeW,
    edgeLeftShown: over && s > 0.5,
    edgeRightShown: over && s < maxScroll - 0.5,
  };
}

/** How one tab is drawn at its width (see `tabLook`). */
export interface TabLook {
  showIcon: boolean;
  /** The favicon alone, centred: a tab too narrow for its title. */
  center: boolean;
  showClose: boolean;
  /** The shown tab at its narrowest: its close mark alone, centred. */
  closeOnly: boolean;
  /** The title's box, in the tab's points. */
  titleLeft: number;
  titleRight: number;
  titleWidth: number;
  titleShown: boolean;
  /** How long the title's fade is, in points; 0 for a title that fits. */
  fade: number;
  /** The tab wears its number (`lead` points before the title): asked for, and the title still has 6 points after it. */
  numbered: boolean;
}

/**
 * ONE TAB, AS CHROME DECIDES IT: the shown tab always keeps its close mark and keeps its favicon while both fit; a tab
 * under the pointer shows its close mark from 108 points; a tab too narrow for its title shows its favicon alone,
 * centred. A title that does not fit (`textWidth`, its natural width) FADES over the last third of its box, at most
 * `fadeMax`, never dots (the lead's call 6).
 *
 * A NUMBERED TAB (the tab numbers, 21 Nov 2026): `lead` is what the tab's number takes before the title (components/
 * lanestage/browser/TabRow). The title's box starts that much further in and its fade is worked out for the box after the
 * number, so a title that would fit without the number fades with it rather than clipping. Where the number would leave
 * the title under 6 points, or the title is not shown at all, the tab wears no number and its look is an unnumbered tab's.
 */
export function tabLook(w: number, shown: boolean, hovered: boolean, textWidth: number, lead = 0): TabLook {
  const contents = w - 2 * TAB_ROW.insetX;
  let showIcon: boolean;
  let showClose = false;
  let center = false;
  if (shown) {
    showClose = true;
    showIcon = contents - TAB_ROW.closeBox >= TAB_ROW.favicon;
  } else {
    showIcon = contents >= TAB_ROW.favicon;
    showClose = hovered && contents >= TAB_ROW.closeHoverMin;
    if (!showClose && !showIcon) {
      showIcon = true;
      center = true;
    }
  }
  const closeOnly = shown && !showIcon && w < TAB_ROW.minActiveW + TAB_ROW.favicon;
  const plainLeft = showIcon && !center ? TAB_ROW.titleL : TAB_ROW.insetX;
  const titleRight = showClose ? w - TAB_ROW.titleRightWithClose : w - TAB_ROW.insetX;
  const plainWidth = center || closeOnly ? 0 : titleRight - plainLeft;
  const numbered = lead > 0 && plainWidth >= 6 && plainWidth - lead >= 6;
  const titleLeft = numbered ? plainLeft + lead : plainLeft;
  const titleWidth = numbered ? plainWidth - lead : plainWidth;
  const titleShown = titleWidth >= 6;
  const fade = titleShown && textWidth > titleWidth + 0.5 ? Math.min(TAB_ROW.fadeMax, Math.round(titleWidth / 3)) : 0;
  return { showIcon, center, showClose, closeOnly, titleLeft, titleRight, titleWidth, titleShown, fade, numbered };
}

/** The mask that fades a title over its last `fade` points (none for 0), for -webkit-mask-image and mask-image both. */
export function fadeMask(fade: number): string {
  return fade > 0 ? `linear-gradient(to right, #000 calc(100% - ${fade}px), transparent)` : 'none';
}

/** Where the dragged tab lands: the place whose middle is nearest the dragged tab's middle, `x` being its left. */
export function dropIndex(xs: readonly number[], ws: readonly number[], dragged: number, x: number): number {
  const mid = x + (ws[dragged] ?? 0) / 2;
  let best = dragged;
  let dist = Infinity;
  for (let k = 0; k < xs.length; k += 1) {
    const d = Math.abs(xs[k] + ws[k] / 2 - mid);
    if (d < dist) {
      dist = d;
      best = k;
    }
  }
  return best;
}

/** The hover card's left in the row's points: under its tab's body, kept 8 points inside the browser. */
export function cardLeft(layout: Pick<RowLayout, 'xs' | 'scroll'>, index: number, frameW: number): number {
  const at = TAB_RUN_X0 + (layout.xs[index] ?? 0) - layout.scroll + 12;
  return Math.max(8, Math.min(at, frameW - TAB_ROW.cardW - 8));
}

/** A page's site as the tab list and the hover card name it: its host without www, or '' for no page. */
export function siteWords(address: string): string {
  if (address === '') return '';
  try {
    return new URL(address).hostname.replace(/^www\./, '');
  } catch {
    return address;
  }
}

/** Does a row of the tab list answer what he typed: every word of it in the title or the site, any case. */
export function listMatches(query: string, title: string, site: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${title} ${site}`.toLowerCase();
  return words.every((word) => text.includes(word));
}
