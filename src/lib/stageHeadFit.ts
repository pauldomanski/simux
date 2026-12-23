


/** Decide the head's words once, from its widths. A head that is not laid out (no width) is left as it is. With
 *  `later`, a change of Back or the name is written on the next frame instead (see `watchStageHead`). */
export function fitStageHead(head: HTMLElement, later = false): void {
  /* Back to chat's width when slim: its icon key's own 28 points (components/lanestage/HeadKey.module.css), so what
   * slimming it gives is nothing and the head goes from wide to none directly. */
  const SLIM_BACK = 28;
  /* Points more room asked to come back from slim, or from absent, than to go there. */
  const HYSTERESIS = 4;
  if (head.clientWidth === 0) return;

  /* THE PLAIN SHEET'S PATH: whole on its one line, or not drawn. Hiding it changes no box, so this never swings. */
  const address = head.querySelector<HTMLElement>(':scope > [data-lane-sheet-address]');
  if (address !== null) {
    const whole = address.scrollWidth <= address.clientWidth + 0.5;
    const fit = whole ? 'whole' : 'none';
    if (address.getAttribute('data-lane-sheet-address-fit') !== fit) address.setAttribute('data-lane-sheet-address-fit', fit);
  }

  /* THE PLAIN SHEET'S NAME BESIDE THE CHAT: whole on its one line, or not drawn. Its box keeps the room it was given either
   * way (LaneSheet.module.css), so hiding it changes no box and this never swings. */
  if (!head.hasAttribute('data-proto-head') && head.parentElement?.hasAttribute('data-lane-sheet-beside') === true) {
    const plainName = head.querySelector<HTMLElement>(':scope > [data-lane-sheet-name]');
    if (plainName !== null) {
      const whole = plainName.scrollWidth <= plainName.clientWidth + 0.5;
      const fit = whole ? 'whole' : 'none';
      if (plainName.getAttribute('data-lane-sheet-name-fit') !== fit) plainName.setAttribute('data-lane-sheet-name-fit', fit);
    }
  }

  if (!head.hasAttribute('data-proto-head')) return;
  const name = head.querySelector<HTMLElement>(':scope > [data-lane-sheet-name]');
  const ghost = head.querySelector<HTMLElement>(':scope > [data-proto-name-ghost]');
  const back = head.querySelector<HTMLElement>(':scope > [data-proto-back]');
  if (name === null || ghost === null) return;
  /* Another rule has taken the name out (the page on his other screen, the one screen line): Back keeps its words. */
  if (getComputedStyle(name).display === 'none') {
    if (head.hasAttribute('data-proto-fit')) head.removeAttribute('data-proto-fit');
    return;
  }
  const words = ghost.textContent ?? '';

  /* The room the name has now: the head's content width less every other part in its row and the gaps between them.
   * The name grows into the free room (`flex: 1 1 0`), so this is its width, and it can be negative where the parts
   * already run past the head. The doors' `margin-left: auto` takes only free room, so it is no part's width. */
  const style = getComputedStyle(head);
  const inner = head.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const gap = parseFloat(style.columnGap) || 0;
  let parts = 0;
  let taken = 0;
  for (const child of Array.from(head.children) as HTMLElement[]) {
    const own = getComputedStyle(child);
    if (own.display === 'none' || own.position === 'absolute' || own.position === 'fixed') continue;
    parts += 1;
    /* Each part at its own width, never the width a crowded row squeezed it to (the mark gives way where the parts
     * already run past the head, and only while Back is whole), so the room reads the same in every state. */
    if (child !== name) taken += Math.max(child.getBoundingClientRect().width, child.scrollWidth);
  }
  const roomNow = inner - taken - gap * Math.max(0, parts - 1);

  /* What slimming Back buys: read while Back is whole, kept on the head for while it is slim. */
  const state = head.getAttribute('data-proto-fit');
  if (back !== null && state !== 'slim') {
    head.setAttribute('data-proto-back-gives', String(Math.max(0, back.getBoundingClientRect().width - SLIM_BACK)));
  }
  const gives = back === null ? 0 : Number(head.getAttribute('data-proto-back-gives') ?? '0') || 0;
  const roomWide = state === 'slim' ? roomNow - gives : roomNow;
  const roomSlim = roomWide + gives;

  /* Does the whole name stand in two lines at this width, breaking only at spaces? The ghost is the name's own words
   * in the name's own type, laid out unseen at the width asked. */
  const fits = (width: number): boolean => {
    if (words.trim() === '') return true;
    if (width < 1) return false;
    /* A FRESH COPY OF THE GHOST, measured and taken away at once (13 Nov 2026): inside the head's size container
     * (`container: proto-head / inline-size`) Chromium keeps an element's first width when its width is set again, so the
     * same ghost measured at a second width read its old one. While Back to chat gave up its words that went unseen;
     * with Back an icon, a name left out at a narrow moment never came back. The copy is new each time, so it is laid out
     * at the width asked, and the watch below lets its coming and going pass (`data-proto-fit-probe`). */
    const probe = ghost.cloneNode(true) as HTMLElement;
    probe.removeAttribute('data-proto-name-ghost');
    probe.setAttribute('data-proto-fit-probe', '');
    probe.style.width = `${width}px`;
    head.append(probe);
    const lineHeight = parseFloat(getComputedStyle(probe).lineHeight) || probe.getBoundingClientRect().height;
    const tall = probe.getBoundingClientRect().height;
    const ok = tall <= lineHeight * 2 + 0.5 && probe.scrollWidth <= width + 0.5;
    probe.remove();
    return ok;
  };
  const back2 = state === 'slim' || state === 'none' ? HYSTERESIS : 0;
  let next: 'wide' | 'slim' | 'none';
  if (fits(roomWide - back2)) next = 'wide';
  else if (back !== null && gives > 0 && fits(roomSlim - (state === 'none' ? HYSTERESIS : 0))) next = 'slim';
  else next = 'none';
  if (state === next) return;
  if (later && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => { fitStageHead(head); });
    return;
  }
  head.setAttribute('data-proto-fit', next);
}

/** Decide now, and again whenever the head or one of its parts changes size, or a part comes or goes. The returned
 *  function stops watching.
 *
 *  Back to chat and the name are not watched: their size changes only by this decision (or by the fonts, which move the
 *  doors too). A change written in an observer's pass resizes them, and a box the pass did not reach that changes size
 *  in it is held to the next frame and reported to the window as a loop (EvalScreen's note of 4 Oct 2026). When the
 *  head itself is in the pass (a window or a panel moving, the common case) the change is written in it, before paint,
 *  since the parts are deeper than the head; when only a part moved (a door's word changing), it is written on the next
 *  frame, one frame late and never reported. */
export function watchStageHead(head: HTMLElement): () => void {
  fitStageHead(head);
  if (typeof ResizeObserver !== 'function') return () => undefined;
  const sizes = new ResizeObserver((entries) => { fitStageHead(head, !entries.some((entry) => entry.target === head)); });
  const watchParts = (): void => {
    sizes.disconnect();
    sizes.observe(head);
    for (const child of Array.from(head.children)) {
      if (child.hasAttribute('data-proto-name-ghost') || child.hasAttribute('data-proto-back') || child.hasAttribute('data-lane-sheet-name')
        || child.hasAttribute('data-proto-fit-probe')) continue;
      sizes.observe(child);
    }
  };
  watchParts();
  /* The measure's own copy coming and going (`data-proto-fit-probe`) is no change of the head's parts. */
  const probeOnly = (records: MutationRecord[]): boolean => records.every((r) => [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)]
    .every((n) => n instanceof HTMLElement && n.hasAttribute('data-proto-fit-probe')));
  const parts = typeof MutationObserver === 'function'
    ? new MutationObserver((records) => { if (probeOnly(records)) return; watchParts(); fitStageHead(head, true); })
    : null;
  parts?.observe(head, { childList: true });
  return () => { sizes.disconnect(); parts?.disconnect(); };
}
