


import { chromeUsageLimitChooser, USAGE_LIMIT_WORDS, type ChromeScan } from './chrome';
import type { AttentionMarker } from './laneIntel';

/** What is wrong with an agent's account, as the agent's own screen shows it: out of usage (the provider's limit
 *  chooser), or signed out. */
export type AccountTrouble = 'usage' | 'login';

/** The words for each kind, word for word as the brief gives them (ask 7e7c2e). */
export const ACCOUNT_TROUBLE_SAID: Readonly<Record<AccountTrouble, string>> = Object.freeze({
  usage: 'This agent\'s plan has reached its usage limit. Its chat shows what the provider said.',
  login: 'This agent\'s sign in has lapsed.',
});

/** The one slim line on the stage, word for word (ask 559c3b). */
export const ACCOUNTS_WARNING_SAID = 'Some agents have reached their usage limit.';

/** The words a lane with account trouble speaks, and, when he also has a question or a note from it, that too, so its
 *  tip names both. */
export function accountTroubleSaid(kind: AccountTrouble, also: 'question' | 'read' | null = null): string {
  const first = ACCOUNT_TROUBLE_SAID[kind];
  if (also === 'question') return `${first} It also needs you.`;
  if (also === 'read') return `${first} It also has a note for you.`;
  return first;
}

/** The mode row's signed out clause, as lib/chrome's `KNOWN_LOGIN_CLAUSE` knows it, anywhere in the row. */
const SIGNED_OUT = /(?:^|·)\s*(?:not logged in|run \/login)\s*(?:·|$)/i;

/** The account trouble one pane's own screen proves, or null. The limit chooser first: a signed out pane at the chooser
 *  is still out of usage first. */
export function scanAccountTrouble(scan: ChromeScan | null): AccountTrouble | null {
  if (!scan) return null;
  if (chromeUsageLimitChooser(scan)) return 'usage';
  if (typeof scan.mode === 'string' && SIGNED_OUT.test(scan.mode)) return 'login';
  return null;
}

/** Whether a lane's marker stands on the usage limit chooser: an asking marker whose evidence holds the chooser's own
 *  rows. A marker of any other kind, or with no evidence, is not. */
export function markerOnLimitChooser(marker: AttentionMarker | null): boolean {
  if (marker === null || !marker.asking || marker.askKind === 'idle') return false;
  return typeof marker.evidence === 'string' && USAGE_LIMIT_WORDS.test(marker.evidence);
}
