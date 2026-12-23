import { ESTATE_BUILD } from './edition';

/**
 * WHICH LANES HAVE A CHAT BY NATURE (task 393, ask 37518c). A Claude lane reads its transcript; a Codex lane reads its
 * session through the reader beside it (lib/codexChat); an Antigravity lane reads its own record through the same follower; a shell is its terminal and nothing else. Every door that asks
 * "is a chat standing here?" asks this, so a runtime that gains a chat gains all of them at once.
 */
export function runtimeHasChat(runtime: string | null | undefined): boolean {
  return runtime === 'Claude Code' || runtime === 'Codex' || isAntigravity(runtime);
}

/** AN ANTIGRAVITY LANE, in the estate build only. The public build folds this to false, so a customer's app is never
 *  offered the kind (the words behind it are dropped as dead code, as lib/edition `ESTATE_BUILD` says). */
export function isAntigravity(runtime: string | null | undefined): boolean {
  return ESTATE_BUILD && runtime === 'Antigravity';
}
