/** The textarea and CSS use this one measured, border-box ceiling. */
export function composerCap(columnHeight: number, line: number, frame: number): number {
  return Math.max(line + frame, Math.floor((columnHeight / 2 - frame) / line) * line + frame);
}

/** The dock can move into a stage footer without remounting its textarea. */
export function composerColumn(area: HTMLTextAreaElement): HTMLElement | null {
  const foot = area.closest<HTMLElement>('[data-chat-foot]');
  return foot?.parentElement ?? area.closest<HTMLElement>(
    '[data-proto-stage], [data-chat-surface], [data-composer-column]',
  );
}

export function composerBox(area: HTMLTextAreaElement, fallback: { line: number; frame: number }) {
  const cs = getComputedStyle(area);
  const measuredLine = Number.parseFloat(cs.lineHeight);
  const top = Number.parseFloat(cs.paddingTop);
  const bottom = Number.parseFloat(cs.paddingBottom);
  const measured = measuredLine > 0 && top >= 0 && bottom >= 0;
  const line = measured ? measuredLine : fallback.line;
  const frame = measured ? top + bottom + Math.max(0, area.offsetHeight - area.clientHeight) : fallback.frame;
  const columnHeight = composerColumn(area)?.clientHeight || window.innerHeight;
  const cap = composerCap(columnHeight, line, frame);
  area.style.setProperty('--composer-max-height', `${cap}px`);
  return { line, frame, cap };
}

/** Observe available height, not the draft's own growth. Rebind after a portal move. */
export function observeComposerSize(area: HTMLTextAreaElement, resize: (columnChanged: boolean) => void): () => void {
  let column = composerColumn(area);
  let height = column?.clientHeight || window.innerHeight;
  let width = area.clientWidth;
  const check = () => {
    const next = composerColumn(area);
    const nextHeight = next?.clientHeight || window.innerHeight;
    const columnChanged = next !== column || height !== nextHeight;
    if (next !== column) {
      if (column) watch?.unobserve(column);
      if (next) watch?.observe(next);
      column = next;
    }
    if (!columnChanged && width === area.clientWidth) return;
    height = nextHeight;
    width = area.clientWidth;
    resize(columnChanged);
  };
  const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
  watch?.observe(area);
  if (column) watch?.observe(column);
  window.addEventListener('resize', check);
  return () => { watch?.disconnect(); window.removeEventListener('resize', check); };
}
