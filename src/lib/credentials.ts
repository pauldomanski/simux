/* Credential references, resolved at the OS keychain and nowhere else.
 *
 * CHAT_WIRING step C4, decision C6's recommendation taken as written:
 * Keychain from day one, because an env var path becomes the shipped path.
 *
 * A `credentialRef` is a NAME, like 'anthropic:account:ops'. Names travel:
 * they sit in a thread's provider binding, in estate extensions, in test
 * fixtures. The SECRET the name resolves to exists in exactly two places,
 * the OS keychain and the one request header the adapter builds, and it is
 * never returned to a store, never logged, and never persisted by anything
 * in this repository.
 *
 * THE BROWSER HARNESS REFUSES. It has no keychain, and the one thing this
 * module will not do is invent a second home: a token in localStorage is a
 * token in every screenshotable, syncable, world readable corner of a
 * profile directory. The harness gets the refusal sentence and the chat
 * surface says it honestly; that is the same law the PTY layer keeps with
 * NO_PTY_HERE.
 */

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';

export const NO_KEYCHAIN_HERE = 'There is no keychain in the browser preview, and SIMUX will not keep a secret in localStorage.';

/** A usable ref: non empty, no whitespace or control characters, and at
 *  least a provider prefix. Checked at this boundary so a mangled ref is
 *  refused with its reason instead of becoming a keychain row nobody can
 *  find again. */
export function checkRef(ref: string): string {
  if (!ref || !/^[a-z0-9][a-z0-9-]*:[!-~]+$/i.test(ref)) {
    throw new Error(`not a usable credential reference: "${ref}" (expected provider:name, no spaces)`);
  }
  return ref;
}

/** Resolve a ref to its secret, from the OS keychain, at use time. The
 *  secret goes straight into a request and nowhere else. */
export async function getCredential(ref: string): Promise<string> {
  if (!isTauri()) throw new Error(NO_KEYCHAIN_HERE);
  return invoke<string>('credential_get', { reference: checkRef(ref) });
}

/** Store or replace a secret under a ref. The one write path; Settings owns
 *  the surface that calls it (RUNLAWS, the r18 P1). A successful store also
 *  settles the presence cache below, so a composer asking "may Send arm"
 *  re-reads the new truth without a restart. */
export async function setCredential(ref: string, secret: string): Promise<void> {
  if (!isTauri()) throw new Error(NO_KEYCHAIN_HERE);
  if (!secret) throw new Error('an empty secret is a delete, and deleting is its own explicit act');
  await invoke('credential_set', { reference: checkRef(ref), secret });
  claimGeneration(ref);
  settlePresence(ref, { kind: 'present' });
}

/** Delete the secret a ref names: Settings' named remove. The keychain's
 *  answer decides; a remove of a row that does not exist is a refusal with
 *  the fact, relayed. A successful remove settles the presence cache. */
export async function removeCredential(ref: string): Promise<void> {
  if (!isTauri()) throw new Error(NO_KEYCHAIN_HERE);
  await invoke('credential_remove', { reference: checkRef(ref) });
  claimGeneration(ref);
  settlePresence(ref, { kind: 'absent' });
}

/* ---- presence, the composer's arming question (RUNLAWS) ----
 *
 * r18's P1 one: Send lit on a bare reference STRING, and a fresh Mac had no
 * way to make the string true. The law now: the composer arms only on a
 * presence the keychain has answered. The probe is `credential_present`,
 * which answers by exit status and never reads the secret out, and the
 * answer is CACHED PER REFERENCE until a store or a remove moves it: the
 * keychain row cannot change under DMUX except through Settings, and a row
 * deleted outside DMUX is still refused honestly at use time by
 * `credential_get`. That staleness window is stated, not hidden.
 *
 * A STORE OR A REMOVE ALSO ENDS WHATEVER PROBE IS IN FLIGHT, which is the
 * generation counter below: the newer act always wins, and an older answer
 * arriving late is dropped rather than written over it.
 */

/** What the cache can say about one ref. `unknown` carries the reason the
 *  question itself could not be asked (the browser harness, a probe error);
 *  it is an absence of an answer, never a quiet no. */
export type CredentialPresence =
  | { kind: 'checking' }
  | { kind: 'present' }
  | { kind: 'absent' }
  | { kind: 'unknown'; detail: string };

const presenceByRef = new Map<string, CredentialPresence>();
const presenceListeners = new Set<() => void>();

/* ---- who owns the answer, and why a counter ----
 *
 * A PROBE IS SLOW AND A STORE IS NOT. The probe started, read absence, and
 * while its promise was still in the air Settings stored the secret and
 * cached `present`. The probe then landed and overwrote the newer truth with
 * the older one, and Send went dark on a credential that was there. The
 * reverse ordering was worse: a probe that read `present` before a remove
 * could re-arm Send on a row that had just been deleted, and the operator
 * found out at use time.
 *
 * So every reference carries a generation. A store or a remove bumps it,
 * which is what INVALIDATES whatever probe is in flight, and a probe may
 * settle only while it still owns the generation it started under. The
 * numbers are per reference and never go backwards, so a late probe can
 * never come back into ownership.
 */
const generationByRef = new Map<string, number>();

function generationOf(ref: string): number {
  return generationByRef.get(ref) ?? 0;
}

/** Take the reference's next generation, so anything already in flight for it
 *  is now stale. Store, remove and a fresh probe all claim through this. */
function claimGeneration(ref: string): number {
  const next = generationOf(ref) + 1;
  generationByRef.set(ref, next);
  return next;
}

function settlePresence(ref: string, answer: CredentialPresence): void {
  presenceByRef.set(ref, answer);
  for (const tell of presenceListeners) tell();
}

/** Settle only if this generation still owns the reference. A stale probe
 *  returns quietly: it answered a question about a moment that has passed. */
function settleIfOwned(ref: string, generation: number, answer: CredentialPresence): void {
  if (generationOf(ref) !== generation) return;
  settlePresence(ref, answer);
}

/** The cached answer for a ref, kicking the probe when none is held. The
 *  synchronous shape is what a render can use; subscribers hear when the
 *  in-flight probe settles. */
export function credentialPresence(ref: string): CredentialPresence {
  const held = presenceByRef.get(ref);
  if (held) return held;
  if (!isTauri()) {
    /* Settled synchronously and without a notify: the first asker is being
     * rendered right now and takes this return value; nobody else has ever
     * seen the ref uncached, so there is no stale render to move. */
    const answer: CredentialPresence = { kind: 'unknown', detail: NO_KEYCHAIN_HERE };
    presenceByRef.set(ref, answer);
    return answer;
  }
  presenceByRef.set(ref, { kind: 'checking' });
  const mine = claimGeneration(ref);
  void (async () => {
    try {
      const there = await invoke<boolean>('credential_present', { reference: checkRef(ref) });
      settleIfOwned(ref, mine, there ? { kind: 'present' } : { kind: 'absent' });
    } catch (err) {
      settleIfOwned(ref, mine, {
        kind: 'unknown',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  })();
  return presenceByRef.get(ref)!;
}

/** Hear every presence settlement. Returns the unsubscribe. */
export function subscribeCredentialPresence(tell: () => void): () => void {
  presenceListeners.add(tell);
  return () => { presenceListeners.delete(tell); };
}

/** Drop every cached answer, for tests that swap the harness under the
 *  cache. Production never calls this: store and remove are the only two
 *  acts that move a row, and both settle the cache themselves. */
export function resetCredentialPresenceForTest(): void {
  presenceByRef.clear();
  generationByRef.clear();
}

/** The presence of a ref, live: re-renders when the probe settles and when
 *  Settings stores or removes. No ref is a settled `absent`, because a
 *  binding without a credential name has nothing to probe. */
export function useCredentialPresence(ref: string | undefined): CredentialPresence {
  const [, bump] = useState(0);
  useEffect(() => subscribeCredentialPresence(() => bump((n) => n + 1)), []);
  if (ref === undefined || ref === '') return { kind: 'absent' };
  return credentialPresence(ref);
}
