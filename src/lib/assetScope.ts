/* THE ASSET DOOR, OPENED ONE FOLDER AT A TIME. The app's page can draw a file from the Mac only inside the asset
 * protocol's scope. The configured scope holds the app's own data, cache and temporary files; a project folder the
 * person added, and a picture or file an agent's note names, are opened here at run time through the app's own
 * command (src-tauri assetguard `asset_allow`), which refuses the home folder itself, anything above it and every
 * private folder. Each path is asked for once. */
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';

const asked = new Map<string, Promise<boolean>>();

/** Open one absolute folder or file to the asset protocol; true once it is open. Never throws. */
export function allowAsset(path: string): Promise<boolean> {
  const clean = path.trim();
  if (!clean.startsWith('/') || !isTauri()) return Promise.resolve(false);
  const known = asked.get(clean);
  if (known) return known;
  let answer: Promise<boolean>;
  try {
    answer = invoke('asset_allow', { path: clean }).then(() => true, () => false);
  } catch {
    answer = Promise.resolve(false);
  }
  asked.set(clean, answer);
  return answer;
}

/** Open every project folder on this Mac, so the files inside them can be drawn. */
export function allowProjectFolders(paths: readonly string[]): void {
  for (const path of paths) void allowAsset(path);
}

/** Test only: forget every answer. */
export function resetAssetScopeForTest(): void {
  asked.clear();
}
