/* THIS BUILD'S OWN COMMIT, for the What's new card, and the only module that
 * reads it.
 *
 * The Rust side already knows its commit: `BUILD_HEAD` in src-tauri/src/app.rs
 * is `option_env!("DMUX_BUILD_HEAD")`, exported by the ship's Mac runner
 * (scripts/ship-build-install-hardened.sh) before `scripts/mac-build.sh`. That
 * same build runs `npm run app:build`, whose beforeBuildCommand is
 * `npm run build`, which is `vite build`, in the same environment. So
 * vite.config.ts bakes the same variable into the page as
 * `__DMUX_BUILD_HEAD__`, and the page and the binary name one commit.
 *
 * `__DMUX_BUILD_PARENT__` is the commit the build was made on top of, from
 * DMUX_BUILD_PARENT, which lets notes written in the last commit name a commit
 * they can actually know (see lib/whatsNew/whatsNew). Unset, it is null, and
 * only notes naming the head itself would match.
 *
 * A local build has neither and is null on both, so it shows no card. Tests
 * never read this: the Mac's build gate runs the suite with DMUX_BUILD_HEAD
 * exported, so every test hands its build in.
 */

import { readBuildCommit, type BuildIdentity } from './whatsNew';

export function thisBuild(): BuildIdentity {
  return {
    head: readBuildCommit(typeof __DMUX_BUILD_HEAD__ === 'string' ? __DMUX_BUILD_HEAD__ : null),
    parent: readBuildCommit(typeof __DMUX_BUILD_PARENT__ === 'string' ? __DMUX_BUILD_PARENT__ : null),
  };
}
