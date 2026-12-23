


export type Edition = 'estate' | 'public';

let forced: Edition | null = null;



/** The edition this build was made as. Public unless VITE_DMUX_EDITION is exactly `estate`, so a build with the
 *  variable unset, misspelt or empty is always the public edition. */
export function builtEdition(): Edition {
  const raw: unknown = import.meta.env?.VITE_DMUX_EDITION;
  return raw === 'estate' ? 'estate' : 'public';
}

/** The same fact in the dotted form Vite replaces with a literal at build time, so a public build drops the estate's
 *  code as dead code. */
export const ESTATE_BUILD: boolean = import.meta.env.VITE_DMUX_EDITION === 'estate';

/** The edition this run behaves as. */
export function edition(): Edition {
  return forced ?? builtEdition();
}

export function isPublicEdition(): boolean {
  return edition() === 'public';
}

export function isEstateEdition(): boolean {
  return edition() === 'estate';
}

/** Tests only. `null` goes back to the built edition. */
export function setEditionForTest(value: Edition | null): void {
  forced = value;
}
