import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/** Whether a build in this folder writes source maps. Only an estate build (VITE_DMUX_EDITION=estate) keeps them; the
 *  public edition, which is the default, writes none, so the app a stranger installs carries only the built code. Vite
 *  reads a .env file for the page but not into process.env, so it is read here the same way; a variable already in the
 *  environment wins, as it does for the page. */
export function writesSourceMaps(dir: string = process.cwd()): boolean {
  const edition = process.env.VITE_DMUX_EDITION ?? loadEnv('production', dir, 'VITE_DMUX_').VITE_DMUX_EDITION;
  return edition === 'estate';
}

/* Tauri serves the built frontend from `dist`. The dev server port is fixed
 * because tauri.conf.json points at it; don't let Vite pick another one
 * silently or `tauri dev` opens a blank window. */
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  /* THIS BUILD'S COMMIT, for the What's new card (lib/whatsNew/buildHead). The
   * ship's Mac runner exports DMUX_BUILD_HEAD before mac-build.sh, and the Rust
   * side bakes the same variable as BUILD_HEAD, so the page and the binary name
   * one commit. DMUX_BUILD_PARENT is the commit it was made on top of. Both are
   * empty in a local build, which shows no card, and empty under vitest: the
   * Mac's build gate runs the suite with the ship's variables exported, and a
   * suite that rendered App would otherwise draw the card for the real notes. */
  define: {
    __DMUX_BUILD_HEAD__: JSON.stringify(process.env.VITEST ? '' : process.env.DMUX_BUILD_HEAD ?? ''),
    __DMUX_BUILD_PARENT__: JSON.stringify(process.env.VITEST ? '' : process.env.DMUX_BUILD_PARENT ?? ''),
  },
  server: {
    port: 5183,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    target: 'safari15',
    sourcemap: writesSourceMaps(),
  },
});
