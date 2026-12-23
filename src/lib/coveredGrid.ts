


/** Is this terminal host's grid under the chat's cover? Its parent, the pane's body, carries the cover's mark. */
export function gridCovered(host: Element | null): boolean {
  return !!host && host.parentElement?.getAttribute('data-chat-cover') === 'true';
}

/** Run `act` once the next frame has been painted: from its animation frame, the task after it. Returns the take back.
 *  (The rail's own `afterPaint`, components/rail/EstateRail, is the same two steps.) An engine with no animation frames
 *  runs it in the next task. */
export function afterPaint(act: () => void): () => void {
  let live = true;
  const run = (): void => { if (live) act(); };
  if (typeof requestAnimationFrame !== 'function') {
    const timer = setTimeout(run, 0);
    return () => { live = false; clearTimeout(timer); };
  }
  const frame = requestAnimationFrame(() => {
    const after = new MessageChannel();
    after.port1.onmessage = () => {
      after.port1.close();
      run();
    };
    after.port2.postMessage(0);
  });
  return () => {
    live = false;
    cancelAnimationFrame(frame);
  };
}

/** Run `act` now for a grid on screen; for a grid under the chat's cover, after the next paint. Returns the take back
 *  (nothing to take back for an act that ran). */
export function whenPainted(host: Element | null, act: () => void): () => void {
  if (!gridCovered(host)) {
    act();
    return () => undefined;
  }
  return afterPaint(act);
}



const OWED = new WeakMap<Element, Map<string, () => void>>();

/** Hold `act` under `name` for a covered grid, to run when the cover lifts; a grid on screen runs it now. Returns the take
 *  back, which drops the act only if it is still the one held under that name. */
export function whenShown(host: Element | null, name: string, act: () => void): () => void {
  const body = host?.parentElement ?? null;
  if (!host || !body || !gridCovered(host)) {
    act();
    return () => undefined;
  }
  let held = OWED.get(body);
  if (!held) { held = new Map(); OWED.set(body, held); }
  held.set(name, act);
  return () => { if (OWED.get(body)?.get(name) === act) OWED.get(body)?.delete(name); };
}

/** How many acts a covered pane body is holding (for tests and the receipt). */
export function owedCount(body: Element | null): number {
  return body ? OWED.get(body)?.size ?? 0 : 0;
}

/** The cover has lifted from this pane body: run what it owed, in the order it was asked, and forget it. */
export function liftCover(body: Element | null): void {
  if (!body) return;
  const held = OWED.get(body);
  if (!held || held.size === 0) return;
  OWED.delete(body);
  for (const act of held.values()) act();
}
