


/** How a page on the stage is shown. */
export type PageView = 'both' | 'desktop' | 'phone';



export const PHONE_VIEWS_OFFERED = false;

/** The views the switch offers, in the order it draws them: Desktop alone here, so no switch is drawn. */
export const PAGE_VIEWS: readonly PageView[] = PHONE_VIEWS_OFFERED ? ['both', 'desktop', 'phone'] : ['desktop'];

/** The narrowest stage that opens a page as BOTH by default, in CSS pixels. */
export const PAGE_BOTH_MIN_PX = 1200;

/** The localStorage key that holds his choices, one per page address. */
export const PAGE_VIEW_KEY = 'simux.pageView.v1';

/** How many page addresses are remembered; the oldest choice goes first. */
export const PAGE_VIEW_KEEP = 200;

/** The view a page opens in when he has not picked one for it: BOTH on a stage wide enough for two, else DESKTOP. A
 *  stage not measured yet is DESKTOP, the one frame every older stage drew. */
export function defaultPageView(stageWidth: number | null): PageView {
  return PHONE_VIEWS_OFFERED && stageWidth !== null && stageWidth >= PAGE_BOTH_MIN_PX ? 'both' : 'desktop';
}

function isView(value: unknown): value is PageView {
  return value === 'both' || value === 'desktop' || value === 'phone';
}

function store(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Every remembered choice, oldest first, as stored. A missing or unreadable store reads as none. */
function readAll(): Array<[string, PageView]> {
  try {
    const raw = store()?.getItem(PAGE_VIEW_KEY) ?? null;
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((pair): pair is [string, PageView] => (
      Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && pair[0] !== '' && isView(pair[1])
    ));
  } catch {
    return [];
  }
}

/** The view he last picked for the page at `address`, or null when he has never picked one there. A pick from before
 *  that this app does not offer (Both or Phone) reads as Desktop. */
export function rememberedPageView(address: string | null): PageView | null {
  if (address === null || address === '') return null;
  const found = readAll().find(([at]) => at === address);
  if (found === undefined) return null;
  return PAGE_VIEWS.includes(found[1]) ? found[1] : 'desktop';
}

/** Remember his pick for the page at `address`; the newest pick moves to the end, and the list keeps the newest
 *  {@link PAGE_VIEW_KEEP}. Nothing happens where the store cannot be written. */
export function rememberPageView(address: string | null, view: PageView): void {
  if (address === null || address === '') return;
  const kept = readAll().filter(([at]) => at !== address);
  kept.push([address, view]);
  try {
    store()?.setItem(PAGE_VIEW_KEY, JSON.stringify(kept.slice(-PAGE_VIEW_KEEP)));
  } catch {
    /* A full or refused store keeps the choice for this opening only. */
  }
}

/** The view a page opens in: his pick for its address, else the default for the stage's width. */
export function pageViewFor(address: string | null, stageWidth: number | null): PageView {
  return rememberedPageView(address) ?? defaultPageView(stageWidth);
}

/** Which frame leads in BOTH, the one whose load the other waits for so the page is fetched once: the frame already on
 *  screen when he switches to BOTH, else the desktop one. */
export function leadFrame(was: PageView, next: PageView): 'desktop' | 'phone' {
  if (next === 'phone') return 'phone';
  if (next === 'desktop') return 'desktop';
  return was === 'phone' ? 'phone' : 'desktop';
}
