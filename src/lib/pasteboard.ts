/* The macOS pasteboard, written from the webview, and nothing else.
 *
 * Split out of lib/clipboard so a module that only needs to PUT a string on
 * the pasteboard can do so without pulling the terminal pane into its import
 * graph: lib/clipboard decides what ⌘C means and reads xterm's selection for
 * it, which drags TerminalPane in, and the sign in handoff (lib/loginHandoff)
 * has no business importing a pane to copy a URL. lib/clipboard re-exports
 * this so every existing caller and test keeps the name it always had.
 *
 * Nothing here writes to the pasteboard through the DOM. `execCommand` needs a
 * live user gesture a menu event or a scan tick does not carry, and the async
 * Clipboard API is not available on Tauri's custom scheme, so the string goes
 * to the Rust side (`clipboard::clipboard_write`, NSPasteboard via `pbcopy`)
 * and a failure is thrown to the caller rather than swallowed.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';

/** Put text on the macOS pasteboard. Rejects outside the native shell: there
 *  is no pasteboard in the browser harness and pretending otherwise would be
 *  the same lie as a simulated terminal. */
export async function writeClipboard(text: string): Promise<void> {
  if (!isTauri()) throw new Error('there is no macOS pasteboard in the browser harness');
  await invoke('clipboard_write', { text });
}
