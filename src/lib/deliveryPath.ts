/* THE PATH A DELIVERY NAMES, on its own and pure (7 Nov 2026), so lib/impliedGallery can read it without lib/artifactDelivery's
 * hub and link imports. lib/artifactDelivery re-exports both names; every other reading of a delivery stays there. */

export interface OpenableDelivery {
  path?: string | null;
  detail?: string | null;
  host?: string | null;
}

/** Some older notes put the document path in detail. Only an absolute or
 * home-relative detail is a path, so a deploy hash never becomes a file. */
export function deliveryPath(item: OpenableDelivery): string | null {
  const path = item.path?.trim();
  if (path) return path;
  const detail = item.detail?.trim();
  return detail && (detail.startsWith('/') || detail.startsWith('~/')) ? detail : null;
}
