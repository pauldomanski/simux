


import { dmuxRunsOnHub, HUB_HOST, HUB_WORDS, isHubHost } from './hub';
import { declaredTarget, type LinkTarget } from './termLinks';

import { deliveryPath, type OpenableDelivery } from './deliveryPath';
export { deliveryPath };
export type { OpenableDelivery };

/** Delivery hosts use operator words while the document reader uses absent
 * for the Mac and an empty string for the workspace server. Unknown hosts are
 * relayed rather than guessed.
 *
 * THE DMUX-INTERNAL READING: `mac` is THIS machine, the one DMUX runs on. Right
 * for a chat workspace host and for an artifact DMUX recorded itself; WRONG for
 * an inbox row, which {@link inboxDeliveryHost} reads (see the header). */
export function deliveryHost(
  item: OpenableDelivery,
  defaultHost = '',
): string | undefined {
  const named = item.host?.trim();
  if (named?.toLowerCase() === 'mac') return undefined;
  if (named?.toLowerCase() === 'server') return '';
  if (!named) return defaultHost;
  return named;
}



export function inboxDeliveryHost(
  item: OpenableDelivery,
  defaultHost = '',
  onHub = dmuxRunsOnHub(),
): string | undefined {
  const word = item.host?.trim().toLowerCase();
  if (word === 'mac' || word === 'hub') return onHub ? undefined : HUB_HOST;
  return deliveryHost(item, defaultHost);
}

/** Resolve one inbox delivery against the inbox convention's explicit root.
 * AN INBOX DOOR: the host is {@link inboxDeliveryHost}'s reading, so a `mac` or
 * `hub` row resolves to the hub. A DMUX-internal source never comes here; the
 * chat door is `chatDoors.chatDeliveryTarget`.
 *
 * A DELIVERY IS A DECLARATION, so the machine is the inbox reading of the
 * row's own word and the path's spelling is never consulted for it. This
 * used to go through `termLinks.linkTarget`, whose job is a path SEEN in a
 * terminal, and which therefore let a `/Users/` or `/var/folders/` prefix
 * overrule the declared host. That is how one delivery got two machine answers
 * out of this one file: `deliveryTarget` said the Mac off the shape while
 * `macDeliveryPath` below said the server off the word, for the same row.
 *
 * ONLY the machine decision changed. The root, the relative and `~` handling
 * and the recorded `answer note convention` base are the same resolution
 * `linkTarget` performs, and it is literally the same code. */
export function deliveryTarget(
  item: OpenableDelivery,
  root: string,
  defaultHost = '',
  onHub = dmuxRunsOnHub(),
): LinkTarget | null {
  const path = deliveryPath(item);
  if (!path) return null;
  const host = inboxDeliveryHost(item, defaultHost, onHub);
  const origin: LinkTarget = host === undefined
    ? { kind: 'local', path: root }
    : { kind: 'remote', host, path: root };
  return declaredTarget(path, origin, 'answer note convention');
}



export function macDeliveryPath(
  item: OpenableDelivery,
  defaultHost = '',
  onHub = dmuxRunsOnHub(),
): string | null {
  if (inboxDeliveryHost(item, defaultHost, onHub) !== undefined) return null;
  return rootedPath(item);
}



export function handedDeliveryPath(
  item: OpenableDelivery,
  defaultHost = '',
  onHub = dmuxRunsOnHub(),
): string | null {
  const host = inboxDeliveryHost(item, defaultHost, onHub);
  if (host !== undefined && !isHubHost(host)) return null;
  return rootedPath(item);
}



export function inboxHostLabel(
  item: OpenableDelivery,
  defaultHost = '',
  onHub = dmuxRunsOnHub(),
): string | null {
  const named = item.host?.trim();
  if (!named) return null;
  return isHubHost(inboxDeliveryHost(item, defaultHost, onHub)) ? HUB_WORDS : named;
}

/** A delivery's path when it is absolute or home-rooted, else null. */
function rootedPath(item: OpenableDelivery): string | null {
  const path = deliveryPath(item);
  if (!path) return null;
  return path.startsWith('/') || path.startsWith('~') ? path : null;
}
