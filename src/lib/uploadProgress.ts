/* How an upload's progress is drawn: how often the surface hears it, and the
 * words its tooltip carries.
 *
 * Its own module rather than part of `upload.ts` because a dozen suites stand a
 * mock in for `upload.ts` with `uploadFile` alone, and a helper living there
 * would vanish under every one of them.
 */

import type { UploadProgress } from './upload';

/** At most one report per `everyMs`, and always the last one (sent equal to
 *  total), so a bar never stops short of full. The core already sends no more
 *  than five a second; this keeps a surface's state writes to the same pace. */
export function throttleProgress(report: UploadProgress, everyMs = 200): UploadProgress {
  let last = -Infinity;
  return (sent, total) => {
    const now = Date.now();
    if (sent < total && now - last < everyMs) return;
    last = now;
    report(sent, total);
  };
}

/** The whole percent moved, 0 to 100, or null when there is nothing to divide. */
export function uploadPercent(sent: number | undefined, total: number | undefined): number | null {
  if (sent === undefined || total === undefined || !(total > 0)) return null;
  return Math.max(0, Math.min(100, Math.floor((sent / total) * 100)));
}

const UNITS: [number, string][] = [[1024 ** 3, 'GB'], [1024 ** 2, 'MB'], [1024, 'KB']];

/** "45% · 42.0 of 92.6 MB": the tooltip's words for an upload in flight, in
 *  the unit its total reads in, binary like the tray's own sizes. */
export function uploadProgressWords(sent: number, total: number): string {
  const percent = uploadPercent(sent, total) ?? 0;
  const [size, unit]: [number, string] = UNITS.find(([at]) => total >= at) ?? [1, 'B'];
  const amount = (n: number) => (size === 1 ? String(n) : (n / size).toFixed(1));
  return `${percent}% · ${amount(sent)} of ${amount(total)} ${unit}`;
}
