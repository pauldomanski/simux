/* External connections: GitHub, servers, everything the plan's 8.6 lists
 * beyond the estate's own files. On demand only, and in this build there is
 * no demand: no connection is wired and nothing can reference one (the
 * ChatReference kinds are file, agent, task and browser-tab).
 *
 * CHAT_WIRING step E1. This source answers with no fragments because no
 * reading was asked for, which is different from a named absence: an
 * absence names a reading that was requested and refused, and inventing a
 * "connections: none" line would claim a reading that never happened. The
 * moment a connection kind exists and is asked for, an unreachable one
 * answers through here as a named absence, the FileContextSource shape.
 */

import type { ChatReference } from '../../types/chat';
import type { ContextFragment } from '../../types/context';

export function connectionFragments(references: ChatReference[]): ContextFragment[] {
  void references;
  return [];
}
