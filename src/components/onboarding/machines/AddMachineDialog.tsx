/* Add machine, anywhere (DESIGN.md section 7 and principle 6).
 *
 * The same screens as setup, strung together as a dialog: the setup sheet in
 * its dialog mode ("Add to DMUX", no step list, "Close"), starting at S2.
 * S9's CONTINUE saves the machine into the machines list and closes the
 * dialog (MachineReady does both), so the tray that opened it lists the new
 * machine at once. Drawn on the page's body, so a drawer or a top bar it was
 * opened from can close under it without taking it along.
 *
 * The machines tray's ADD MACHINE opens it. Setup's own record is only read
 * for what S5 to S9 proved; the step pointer is the dialog's own.
 */

import { createPortal } from 'react-dom';
import SetupSheet from '../SetupSheet';

export default function AddMachineDialog({ onClose }: { onClose: () => void }): JSX.Element {
  return createPortal(<SetupSheet mode="dialog" entry="machine-choice" onClose={onClose} />, document.body);
}
