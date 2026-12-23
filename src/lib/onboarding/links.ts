/* Where setup sends a person outside DMUX.
 *
 * The public tree sets the release page through its `.env` override
 * (`VITE_DMUX_RELEASES_URL`). A build without one has nowhere honest to send
 * an update request, so the button that would open it is not drawn. */

export function releasesUrl(): string {
  const raw: unknown = import.meta.env?.VITE_DMUX_RELEASES_URL;
  return typeof raw === 'string' && /^https:\/\//.test(raw.trim()) ? raw.trim() : '';
}
