/* The thread ages, in the rail's own short words.
 *
 * CHATDESIGN, 2026-08-23: the thread POPOVER this file used to draw is
 * retired by the donor design, whose attached header carries only the
 * title, the context read and DETACH; the thread list lives on the
 * detached window's rail (DetachedChat.tsx), which imports this measure.
 * The function stays here because its bands are pinned by tests and both
 * surfaces read it.
 */

/** A row's age, in short words. Wall clock in, words out, so a test can pin
 *  every band. */
export function threadAge(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 172800) return 'yesterday';
  if (s < 604800) return new Date(at).toLocaleDateString(undefined, { weekday: 'short' });
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
