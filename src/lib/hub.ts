


/**
 * HOW DMUX REACHES THE HUB: one full ssh line, which the core's `host_spec`
 * accepts as a host, exactly as it does for a lane box.
 *
 * ROUTE A, pending the system steward's decision to authorize the new Mac's
 * estate key on the hub. Route B (relay through the workspace server) would change
 * only this constant's consumer, `artifactDelivery.inboxDeliveryHost`.
 *
 * Measured 2026-09-11 07:2xZ: the hub's authorized_keys has no key from the new
 * Mac and Tailscale SSH is off there, which is why a bare 198.51.100.30 would
 * have been another dead door.
 */
export const HUB_HOST = 'ssh -i ~/.ssh/id_ed25519_example user@198.51.100.30';

/** The hub, as every sentence and chip on screen names it. Never the ssh line
 *  above and never its address. */
export const HUB_WORDS = 'the hub';

/** True when a resolved host is the hub's own line. */
export function isHubHost(host: string | null | undefined): boolean {
  return typeof host === 'string' && host.trim() === HUB_HOST;
}

/**
 * WHETHER THIS DMUX INSTANCE RUNS ON THE HUB ITSELF. When it does, an inbox
 * row on the hub is on this machine, so it reads LOCAL and never over ssh.
 *
 * WIRED TO NOTHING YET: it answers false everywhere, which is the new Mac. A
 * later change reads it from an environment marker. It is a function rather
 * than a constant so that change, and a test, can answer for it in one place.
 */
export function dmuxRunsOnHub(): boolean {
  return false;
}
