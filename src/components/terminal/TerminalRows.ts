/* The rendered-row registry: one live xterm reader for one PTY id.
 *
 * WALK R12 MEASURED A TASK MARKER ALREADY ON SCREEN before TaskWatch armed.
 * Tmux sends changes rather than the pane it already painted, so a late watch
 * needs one bounded reading from the xterm TerminalPane already owns. The
 * registry holds readers rather than copied rows, returns no rows when the
 * pane is absent, and removes only the reader that registered itself.
 */

type RenderedRowsReader = () => string;

interface HeldReader {
  owner: symbol;
  read: RenderedRowsReader;
}

const READERS = new Map<string, HeldReader>();

/** Register one pane's current rendered-row reader and return its release. */
export function registerTerminalRenderedRows(
  ptyId: string,
  read: RenderedRowsReader,
): () => void {
  if (!ptyId) return () => undefined;
  const owner = Symbol(ptyId);
  READERS.set(ptyId, { owner, read });
  return () => {
    if (READERS.get(ptyId)?.owner === owner) READERS.delete(ptyId);
  };
}

/** Read the pane once. An absent or concurrently disposed pane has no rows. */
export function terminalRenderedRows(ptyId: string): string {
  if (!ptyId) return '';
  try {
    return READERS.get(ptyId)?.read() ?? '';
  } catch {
    return '';
  }
}
