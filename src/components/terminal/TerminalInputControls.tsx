import { useLayoutEffect, useSyncExternalStore } from 'react';
import { useStore } from '../../store/useStore';
import {
  cliInputAvailable, cliInputHidden, onVeilChange, setCliInputHidden, veilVersionFor,
} from '../../lib/veil';



export function TerminalInputControls({ ptyId }: { ptyId: string }) {
  useSyncExternalStore(onVeilChange, () => veilVersionFor(ptyId), () => veilVersionFor(ptyId));
  const field = useStore((state) => state.composerField);
  const available = cliInputAvailable(ptyId);
  const hidden = field === 'open' && cliInputHidden(ptyId);
  useLayoutEffect(() => {
    setCliInputHidden(ptyId, true);
  }, [ptyId, field]);
  /* THE MARKER OUTLIVES THE BUTTONS, and it is not decoration.
   *
   * `scripts/real-app-mac-walk` reads this element to decide `cliInput.hidden`
   * for the rule 11 press: its `surface_file()` looks up
   * `footer[data-dmux-band] [data-cli-controls="strip"]` and reads
   * `data-cli-hidden` off it, and the walk gates on that answer. Deleting the
   * element with its buttons would not have failed anything loudly: the walk
   * would simply have read `hidden: false` forever, on every press, and gone on
   * passing. That is the silent kind of break, so the STATE keeps its marker
   * even though the CONTROLS are gone.
   *
   * IT DRAWS NOTHING. No buttons, no text, no box. The strip owes a byte
   * identical reading when the message box closes, so a marker that contributed
   * a character would move that text; this one contributes none. */
  return (
    <span
      aria-hidden="true"
      data-cli-controls="strip"
      data-cli-available={available ? 'true' : undefined}
      data-cli-hidden={hidden && available ? 'true' : undefined}
    />
  );
}
