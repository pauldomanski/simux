


export type HeadGlyphName = 'download' | 'close' | 'back' | 'view' | 'panel-left' | 'panel-right' | 'inbox';

const PANEL = <rect x="3.5" y="5" width="17" height="14" rx="2.5" />;

const DRAWN: Record<HeadGlyphName, JSX.Element> = {
  download: <><path d="M12 4.5v11" /><path d="M7 11l5 5 5-5" /><path d="M5 19.5h14" /></>,
  close: <><path d="M7 7l10 10" /><path d="M17 7L7 17" /></>,
  back: <><path d="M19 12H5" /><path d="M10.5 6.5L5 12l5.5 5.5" /></>,
  view: <><path d="M5 12h14" /><path d="M13.5 6.5L19 12l-5.5 5.5" /></>,
  'panel-left': <>{PANEL}<path d="M9 5v14" /><path d="M15.6 9.6L13.2 12l2.4 2.4" /></>,
  'panel-right': <>{PANEL}<path d="M9 5v14" /><path d="M13.4 9.6l2.4 2.4-2.4 2.4" /></>,
  inbox: <><rect x="3.25" y="5" width="17.5" height="14" rx="3" /><path d="M3.25 13h5l1.5 2.5h4.5l1.5-2.5h5" /></>,
};

/** One glyph of the set, at `size` points (16 in a head key, as the page draws them). */
export default function HeadGlyph({ name, size = 16, className }: {
  name: HeadGlyphName;
  size?: number;
  className?: string;
}): JSX.Element {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-head-glyph={name}
    >
      {DRAWN[name]}
    </svg>
  );
}
