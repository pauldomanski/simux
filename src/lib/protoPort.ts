/* THE PROTOTYPE ADDRESS RULE, ALONE (lib/protoAddress holds why; split out on 13 Nov 2026 so a reader inside lib/ask, the
 * implied gallery, can read it without importing the answers reader that imports lib/ask).
 *
 * A web address is a lane's live prototype when it is an https address on the estate's own private network host AND EITHER its
 * port is one of the estate's live prototype ports, whatever the note says, OR the note says `kind: prototype` on another
 * port of that host: the one tie the structure leaves open (components/kinds/fold `KIND_TIES`).
 *
 * PURE: no store, no DOM. Nothing here depends on one Mac: `URL` is the standard reader, in every WebKit SIMUX runs on. */
import { ESTATE_BUILD } from './edition';
import type { StatedKind } from './answerFields';

/** The private network host suffix a live prototype is served under (for example `.example.ts.net`), and its live
 *  ports. No address of anyone's network is written in the source: an estate build reads both from its own build
 *  settings, VITE_DMUX_PROTO_HOST_SUFFIX and VITE_DMUX_PROTO_PORTS (a comma separated list), and a public build has
 *  neither, so no address is ever a prototype address there (tests/publicShippedFiles.script.test.ts reads the bundle). */
function protoSetting(raw: unknown): string {
  return ESTATE_BUILD && typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

const SUFFIX_SETTING = protoSetting(import.meta.env?.VITE_DMUX_PROTO_HOST_SUFFIX);

export const PROTO_HOST_SUFFIX: string = SUFFIX_SETTING === '' || SUFFIX_SETTING.startsWith('.')
  ? SUFFIX_SETTING
  : `.${SUFFIX_SETTING}`;

export const PROTO_PORTS: readonly string[] = Object.freeze(
  protoSetting(import.meta.env?.VITE_DMUX_PROTO_PORTS).split(',').map((p) => p.trim()).filter((p) => /^\d+$/.test(p)),
);

/** THE PROTOTYPE ADDRESS A WEB ADDRESS IS, as written, or null for one that is not (the header's rule). `stated` is the
 *  note's own `kind:`, or null for a note that states none: it is read only for a port outside the list, the one tie the
 *  structure leaves open. */
export function prototypeAddress(href: string | null | undefined, stated: StatedKind | null): string | null {
  const written = (href ?? '').trim();
  if (written === '') return null;
  let url: URL;
  try {
    url = new URL(written);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  if (PROTO_HOST_SUFFIX === '' || !url.hostname.toLowerCase().endsWith(PROTO_HOST_SUFFIX)) return null;
  if (PROTO_PORTS.includes(url.port)) return written;
  return stated === 'prototype' ? written : null;
}

