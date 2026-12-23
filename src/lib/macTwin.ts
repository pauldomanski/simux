


import { ESTATE_BUILD } from './edition';



export const SERVER_ROOT = ESTATE_BUILD ? '/home/operator/DovetailAI/' : '';

 
export const MAC_ROOT = ESTATE_BUILD ? '/Users/operator/Documents/DovetailAI/' : '';

/** What a deliverable is called on each machine. */
export const SERVER_DELIVER = 'deliver';
export const MAC_EXPORTS = 'exports';

/** Why a media path has no place on his Mac, for the control to say out loud. */
export const NO_TWIN_HINT = ESTATE_BUILD
  ? 'This file is not under the DovetailAI project root, so there is no folder on your Mac for it.'
  : 'There is no folder on your Mac for this file.';

/**
 * THE MAC PATH FOR A SERVER PATH, or null when there is none.
 *
 * Null is returned for anything outside the project root, for a relative path,
 * and for a path carrying a `..` segment. The last one matters because the
 * answer is handed to a command that writes a file: a traversal that resolved
 * out of the project tree would be this app putting bytes somewhere nobody
 * named.
 */
export function macTwinPath(serverPath: string | null | undefined): string | null {
  if (!serverPath || SERVER_ROOT === '') return null;
  const path = serverPath.trim();
  if (!path.startsWith(SERVER_ROOT)) return null;
  const tail = path.slice(SERVER_ROOT.length);
  if (tail === '') return null;
  const parts = tail.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null;
  return MAC_ROOT + deliverBecomesExports(parts).join('/');
}

/**
 * `clients/<client>/creatives/work/deliver/...` becomes
 * `clients/<client>/creatives/work/exports/...`, and every other shape is
 * handed back untouched.
 *
 * The whole prefix is matched rather than the word `deliver` alone. A file
 * whose own NAME is "deliver", or a folder called deliver somewhere else in the
 * tree, is not a deliverable, and renaming it would send Finder to a folder
 * that was never the convention's.
 */
function deliverBecomesExports(parts: string[]): string[] {
  /* Six is `clients/<client>/creatives/work/deliver/<file>`, which is the
     shallowest thing the convention can name. Five would be the deliver FOLDER
     itself, and a folder is not what this reveals. */
  if (parts.length < 6) return parts;
  const [clients, , creatives, work, deliver] = parts;
  if (clients !== 'clients' || creatives !== 'creatives') return parts;
  if (work !== 'work' || deliver !== SERVER_DELIVER) return parts;
  const swapped = [...parts];
  swapped[4] = MAC_EXPORTS;
  return swapped;
}
