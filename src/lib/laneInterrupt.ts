


import { BOX_KEY_BYTES } from './boxKeys';
import { writePty } from './pty';

/** The bytes a lane is interrupted with: the terminal's own Escape. */
export const LANE_INTERRUPT_BYTES: string = BOX_KEY_BYTES.escape;

/** Interrupt the lane behind `ptyId`, as one press of Escape in its terminal would. */
export function interruptLane(ptyId: string): Promise<void> {
  return writePty(ptyId, LANE_INTERRUPT_BYTES);
}
