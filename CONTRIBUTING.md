# Contributing to SIMUX

Thank you for your interest in SIMUX. This guide explains how to propose a
change.

## Before you start

- SIMUX is maintained by one person who does not write code. Small fixes are
  welcome as pull requests. Please open an issue and ask before a large change.
  Forks are welcome.
- Search the open issues first. If your idea is new, open an issue that
  describes the problem before you write a large change.
- Keep one change per pull request. A fix and a feature ship separately.

## Set up

```bash
npm install
npm run typecheck
npm run build
```

The Rust engine builds and tests on Linux:

```bash
cargo test -p dmux-pty
cargo test -p dmux-webtab
```

The Tauri shell in `src-tauri/` links fully only on macOS.

## Make a change

1. Fork the repository and create a branch from `main`.
2. Add or update tests for a change to the Rust engine. The interface's test
   suite is not in this copy yet, so say how you checked an interface change.
3. Run `npm run typecheck`, `npm run build` and the Rust tests before you push.
4. Open a pull request that says what changed, why, and how you verified it.

## Style

- TypeScript is strict. Do not add `any` to silence the compiler.
- Keep logic out of `src-tauri/`. The shell forwards commands and events; the
  engine in `crates/dmux-pty/` does the work.
- Write interface text as short, plain sentences.
- Never commit real hostnames, addresses, account names, credentials or
  captures of real sessions. Use `example.com`, the documentation address
  ranges (192.0.2.0/24, 198.51.100.0/24 and 203.0.113.0/24) and made up names
  in fixtures.

## License

SIMUX is licensed under the Apache License, Version 2.0, in [LICENSE](LICENSE),
with the notice in [NOTICE](NOTICE). By contributing, you agree that your
contributions are licensed under the same licence.
