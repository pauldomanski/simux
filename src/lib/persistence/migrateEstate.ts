/* estate.json v1 to v2: the additive migration, ready for the bump.
 *
 * CHAT_DATA.md section 4's contract, stated as the three properties the
 * tests hold:
 *
 *  1. ADDITIVE ONLY. No key is renamed, none is removed, no value is
 *     rewritten. The only change a migration makes is the version number;
 *     v2's new project level fields are OPTIONAL, so their absence is a
 *     valid v2 estate and nothing needs inventing here.
 *  2. IDEMPOTENT. Migrating a v2 estate returns it unchanged. A reader can
 *     run every file through this without asking first.
 *  3. UNKNOWN FIELDS KEPT. The input is not this module's to prune; a key it
 *     does not know rides through untouched, which is the same carry law
 *     persist.ts keeps on every save.
 *
 * NOT WIRED INTO THE READER YET, and that is per the package rather than an
 * omission: CHAT_DATA section 4 bumps VERSION to 2 only when a project level
 * extension is really being written, in the same commit as this file's
 * wiring. Until then persist.ts writes version 1, its reader's own version
 * gate stands, and this function is the tested lift that commit will call.
 *
 * ONE DIRECTION ONLY. The spec's other sentence, that a v2 file must load on
 * a v1 build with the extensions ignored, collides with master's own R9-P0-2
 * law: an older reader REFUSES a newer file rather than loading it and
 * silently destroying the fields it cannot name. Master wins. A rollback
 * survives as refusal without destruction: the v1 build shows its honest
 * card and never writes over the v2 file. Recorded here so nobody weakens
 * the version gate to satisfy the stale sentence.
 */

/** The migration wiring calls when VERSION becomes 2. Pure, total on plain
 *  objects, and it never throws: anything that is not a v1 estate object is
 *  returned untouched for the reader's own gates to refuse. */
export function migrateEstate(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const estate = raw as Record<string, unknown>;
  if (estate.version !== 1) return raw;
  return { ...estate, version: 2 };
}
