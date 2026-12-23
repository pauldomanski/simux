/* WHERE THE AGENT'S OTHER ADDRESSES COME FROM, for code that may not import the names table.
 *
 * lib/laneNames holds the table and reads its saved copy through lib/cacheFiles, which names the Tauri bridge. The
 * avatar faces (components/avatar/glyphSet) need the agent's other addresses, and they are reached by the sample project,
 * whose whole module graph may import nothing native. So the faces ask this module, which imports nothing, and
 * lib/laneNames puts its own reader here the moment it loads. Before that, or where it never loads, an address has no
 * other address, which is what a table with no row says. */

/** What the names table answers, as this module needs it: no import of the table, so no native module behind it. */
export interface AgentAddressSource {
  names(address: string, host?: string): readonly string[];
  sameAgent(a: string, b: string, host?: string): boolean;
}

const NONE: readonly string[] = Object.freeze([]);
let source: AgentAddressSource | null = null;

/** Called once by lib/laneNames when it loads. */
export function setAgentAddressSource(next: AgentAddressSource | null): void {
  source = next;
}

/** Every address of the agent behind this one, over the table the app holds now; none while no table is loaded. */
export function agentAddressesFromSource(address: string, host?: string): readonly string[] {
  return source === null ? NONE : source.names(address, host);
}

/** Are these two addresses the same agent, over the table the app holds now; false while no table is loaded. */
export function sameAgentFromSource(a: string, b: string, host?: string): boolean {
  return source !== null && source.sameAgent(a, b, host);
}
