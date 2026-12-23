/* THE NOTES FILE THIS BUILD CARRIES, IF IT CARRIES ONE: notes.json beside this
 * module, as the build bundled it. A glob rather than an import, so a tree with
 * no notes.json still builds, and the card reads `undefined` and shows nothing.
 *
 * Its own module so a test can prove the glob's key resolves: a key that did
 * not would leave every shipped build silent with nothing to say why
 * (tests/whatsNew.test.ts).
 *
 * THE EARLIER BUILDS' LINES, earlier.json beside it (14 Oct 2026), by the same
 * glob for the same reason: a tree without the file still builds, and the card
 * then names this build's lines alone, today's rule. */

const FOUND = import.meta.glob('./notes.json', { eager: true, import: 'default' });

export const BUNDLED_NOTES: unknown = FOUND['./notes.json'];

const FOUND_EARLIER = import.meta.glob('./earlier.json', { eager: true, import: 'default' });

export const BUNDLED_EARLIER: unknown = FOUND_EARLIER['./earlier.json'];
