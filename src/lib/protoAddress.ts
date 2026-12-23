

import { answerDelivers, answerKind, rowHeadText, type AnswerRowRead, type Delivery } from './answers';
import { PROTO_HOST_SUFFIX, prototypeAddress } from './protoPort';

/* THE ADDRESS RULE ITSELF (the host, the ports and `prototypeAddress`) lives in ./protoPort, which imports nothing of the
 * answers reader, so the implied gallery (lib/impliedGallery, read inside lib/ask) can read it too; it is re-exported
 * here unchanged for every reader of this file. */
export { PROTO_HOST_SUFFIX, PROTO_PORTS, prototypeAddress } from './protoPort';

/** A PAGE AT A WEB ADDRESS rather than a file the media door serves: a page item whose media is the https address the
 *  stage loads as it is (lib/stagePage `addressPageItem`). Every other page item names a path. */
export function isWebPageMedia(media: string): boolean {
  return /^https:\/\//i.test(media.trim());
}

/** WHETHER A WEB ADDRESS IS ON THE ESTATE'S OWN private network HOST, whatever its port or the note's kind: the only host a page is
 *  ever framed from (the app's frame-src), and the only one whose frame is kept loaded while it is put away
 *  (components/media/LivePage). False in a build with no estate host. */
export function isPrivateHostAddress(href: string | null | undefined): boolean {
  try {
    const url = new URL((href ?? '').trim());
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      && PROTO_HOST_SUFFIX !== '' && url.hostname.toLowerCase().endsWith(PROTO_HOST_SUFFIX);
  } catch {
    return false;
  }
}

/** One delivers row that is a prototype address, and the address. */
export interface PrototypeDelivery {
  delivery: Delivery;
  address: string;
}

/** THE PROTOTYPE A NOTE HANDS HIM: the first of its delivers rows that is a prototype address, read with the note's own
 *  stated kind, or null. `only` reads that one row alone (a press on it), still with the note's kind. A row whose body
 *  has not travelled is read off the front matter beside it, as its type is (components/kinds/slug). */
export function prototypeDeliveryOf(
  row: Pick<AnswerRowRead, 'body' | 'frontMatter'> | null,
  only?: Delivery,
): PrototypeDelivery | null {
  if (row === null) return null;
  const head = rowHeadText(row);
  if (head === null) return null;
  const stated = answerKind(head);
  for (const delivery of only === undefined ? answerDelivers(head) : [only]) {
    const address = prototypeAddress(delivery.href, stated);
    if (address !== null) return { delivery, address };
  }
  return null;
}
