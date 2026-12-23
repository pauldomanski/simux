/* Replies belong on this device until delivered, even when their host is down.
 * Follow project memory's atomic file convention, outside estate.json. Only
 * the main inbox window owns this file. Browser harnesses use localStorage. */
import { exists, readTextFile, rename, writeTextFile } from '@tauri-apps/plugin-fs';
import { dmuxDir, ensureDir } from './persistence/projectFiles';
import { isTauri } from './pty';

export interface ReplyOutboxStorage {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

const KEY = 'dmux.reply-outbox';
export const replyOutboxStorage: ReplyOutboxStorage = {
  async read() {
    if (!isTauri()) return localStorage.getItem(KEY);
    const path = `${await dmuxDir()}/projects/reply-outbox.json`;
    return await exists(path) ? readTextFile(path) : null;
  },
  async write(text) {
    if (!isTauri()) { localStorage.setItem(KEY, text); return; }
    const dir = `${await dmuxDir()}/projects`;
    await ensureDir(dir);
    const path = `${dir}/reply-outbox.json`;
    await writeTextFile(`${path}.tmp`, text);
    await rename(`${path}.tmp`, path);
  },
};
