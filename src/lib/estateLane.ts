

import { isPublicEdition } from './edition';
import { canonicalHost } from './lanes';
import { ESTATE_HOST } from './seats';

export function isEstateLaneHost(host: string | undefined): boolean {
  return !isPublicEdition() && canonicalHost(host) === ESTATE_HOST;
}

/** The one plain line when a lane's name comes from the server's table of lane names, which SIMUX does not change. */
export const TABLE_NAME_KEPT = "This lane's name comes from its server's list of lane names, so SIMUX cannot change it.";



export function isBoxLaneHost(host: string | undefined): boolean {
  return !isPublicEdition() && canonicalHost(host) !== ESTATE_HOST;
}

/** The one plain line after renaming a client box lane in SIMUX (24 Nov 2026, ask bf3aba). */
export const BOX_LANE_KEPT = 'Renamed in SIMUX. A client box lane is renamed on its box, so its box keeps the old name.';
