/// <reference types="vite/client" />

/** This build's commit and the commit it was made on top of, baked by
 *  vite.config.ts from DMUX_BUILD_HEAD and DMUX_BUILD_PARENT; empty in a local
 *  build. Read only by lib/whatsNew/buildHead. */
declare const __DMUX_BUILD_HEAD__: string | undefined;
declare const __DMUX_BUILD_PARENT__: string | undefined;
