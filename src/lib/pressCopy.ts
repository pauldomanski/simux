


/** The core's own sentence (`dmux_pty::PRESS_COPY_NOT_SENT`), shown as is. */
export const PRESS_COPY_NOT_SENT = 'Test copy: messages to this lane are not sent.';

/** The core's own refusal of a rename in a press copy (`dmux_pty::LANE_RENAME_TEST_COPY`, security design READ of
 *  10 Nov 2026, 00:00Z, must 3), shown as is beside a rename control the copy draws but does not offer. */
export const LANE_RENAME_TEST_COPY = 'Lanes are not renamed from this SIMUX: it runs for the agents.';

/** The core's own refusal of a lane start, an archive or a restore in a press copy or an agent instance
 *  (`dmux_pty::LANE_LIFE_CLOSED`, SIMUX lead, 10 Nov 2026), shown as is when a restore or archive is pressed there. */
export const LANE_LIFE_CLOSED = 'Lanes are not started, archived or restored from this SIMUX: it runs for the agents.';

/** The core's own refusal of a lane create, a two click create or a revoke in a press copy
 *  (`dmux_pty::LANE_CREATE_CLOSED`, SIMUX lead, 10 Nov 2026), shown as is when Add agent or RECREATE is pressed there. */
export const LANE_CREATE_CLOSED = 'Lanes are not created or taken back from this SIMUX: it runs for the agents.';

/** The lanes this window may write to when it is a press copy; null when it is not one. */
let sendLanes: readonly string[] | null = null;

 
export function notePressCopy(lanes: readonly string[] | null | undefined): void {
  sendLanes = Array.isArray(lanes) ? lanes.filter((lane): lane is string => typeof lane === 'string') : null;
}

/** The answer main.tsx handed over, as it stands. */
export function notedPressCopy(): readonly string[] | null {
  return sendLanes;
}

/** May this window write to `lane`? Always, unless it is a press copy and the lane is not one it names. */
export function pressCopyClosed(lane: string | null | undefined): boolean {
  if (sendLanes === null) return false;
  return !sendLanes.includes((lane ?? '').trim());
}
