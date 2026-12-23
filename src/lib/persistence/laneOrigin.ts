


import { ADOPTED_LANE, type LaneOrigin, type OwnedLaneIdentity } from '../../types/estate';

/**
 * The ownership keys as estate.json spells them, all optional and all
 * independent, which is exactly the shape the model stopped having.
 *
 * Declared as a type rather than left implicit because `estateContract.ts`
 * claims its keys with a `Record<keyof ...>`: a key added here and left out of
 * that map stops the build, which is the mechanism that stopped the DTO and the
 * key sets drifting apart in the first place.
 */
export interface WireOwnership {
  owned?: boolean;
  ownedSession?: number;
  ownedInstance?: string;
  ownedServer?: string;
  seatHome?: string;
}

/** The keys this codec owns, for the key claims in `estateContract.ts`. */
export const WIRE_OWNERSHIP_KEYS: readonly (keyof WireOwnership)[] = [
  'owned', 'ownedSession', 'ownedInstance', 'ownedServer', 'seatHome',
];

/**
 * WHICH SESSION a create receipt named, whole or not at all.
 *
 * The one construction rule for an identity, so the create dialog, `saveSeat`
 * and `recreate` cannot disagree about what a complete one is. Every member is
 * checked because the far side may be an older script that sends one or two of
 * them, and two thirds of an identity authorises nothing: `destroyClaim` reads a
 * seat holding one as ADOPTED, so storing it would be storing a claim that can
 * never be acted on and that a reader has to re-check anyway.
 */
export function receiptIdentity(
  receipt: { created?: number; instance?: string; server?: string },
): OwnedLaneIdentity | undefined {
  const { created, instance, server } = receipt;
  if (typeof created !== 'number' || !Number.isFinite(created) || created <= 0) return undefined;
  if (typeof instance !== 'string' || !instance) return undefined;
  if (typeof server !== 'string' || !server) return undefined;
  return { created, instance, server };
}

/**
 * The seat row on disk, read as an origin. THE ONLY DECODER.
 *
 * ONLY AN EXPLICIT `owned: true` SAYS DMUX MADE THIS LANE. Absent, false, or
 * anything else at all means adopted, which is the safe reading and the right
 * one for every seat written before the flag existed.
 *
 * SHAPES, NOT PRESENCE, on the identity. `#{session_created}` is a unix second,
 * so finite and positive; `#{session_id}` is a dollar sign and digits and
 * `#{pid}` is digits, which are the shapes the far side interpolates into a tmux
 * FORMAT and therefore the shapes that must not carry a `}` or a `,`. A member
 * that is not its own shape is a mangled field, and a mangled member fails the
 * WHOLE identity rather than two thirds of it: the seat then reads as "DMUX made
 * a lane of this name and cannot say which session", which is the same reading
 * every seat written before these fields existed already has, and which is
 * ADOPTED at the destroy boundary.
 *
 * `seatHome` RIDES ON THE CREATE AND NOWHERE ELSE. A boot home beside no
 * ownership claim describes a lane DMUX did not make, and the union has no place
 * to put one, which is the point: left on an adopted seat it would offer
 * RECREATE and mint a lane from a boot home about something else. A file that
 * carries one anyway is a file whose seat is adopted, so the key is dropped, and
 * dropping it is what the seat's own readers already did with it.
 */
export function readLaneOrigin(row: Record<string, unknown>): LaneOrigin {
  if (row.owned !== true) return ADOPTED_LANE;
  const created = typeof row.ownedSession === 'number'
    && Number.isFinite(row.ownedSession) && row.ownedSession > 0
    ? row.ownedSession
    : undefined;
  const instance = typeof row.ownedInstance === 'string' && /^\$[0-9]+$/.test(row.ownedInstance)
    ? row.ownedInstance
    : undefined;
  const server = typeof row.ownedServer === 'string' && /^[0-9]+$/.test(row.ownedServer)
    ? row.ownedServer
    : undefined;
  const identity = receiptIdentity({ created, instance, server });
  const home = typeof row.seatHome === 'string' && row.seatHome.trim()
    ? row.seatHome.trim()
    : undefined;
  return {
    kind: 'created',
    ...(identity ? { identity } : {}),
    ...(home ? { seatHome: home } : {}),
  };
}

/**
 * The origin as estate.json spells it. THE ONLY ENCODER.
 *
 * `owned: false` is not a value this file should carry: absent IS the adopted
 * reading, and it is what every seat written before the flag existed already
 * has. The identity travels only with the flag it qualifies, and only whole,
 * which the union already guarantees, so there is no gate here to get wrong.
 *
 * AN ESTATE WRITTEN BY THIS BUILD STILL OPENS IN THE ONE BEFORE IT. That is the
 * whole reason the encoder exists rather than the file learning the union: the
 * keys, their names, their types and the rule that a seat with no flag has none
 * of them are exactly what the previous build wrote and read.
 */
export function wireOwnership(origin: LaneOrigin): WireOwnership {
  if (origin.kind === 'adopted') return {};
  return {
    owned: true,
    ...(origin.identity
      ? {
        ownedSession: origin.identity.created,
        ownedInstance: origin.identity.instance,
        ownedServer: origin.identity.server,
      }
      : {}),
    ...(origin.seatHome ? { seatHome: origin.seatHome } : {}),
  };
}
