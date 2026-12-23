# SIMUX

SIMUX is a macOS app that runs your Claude Code and Codex agents in tmux, on your Mac or on a machine you reach over
ssh. It gives all of them one inbox: the questions they ask you, the decisions they need, and the work they want you
to judge.

SIMUX is made by [Domanski.AI](https://domanski.ai) and released under the Apache License, Version 2.0 (see LICENSE and NOTICE).

## Differences from the launch film
The launch film shows the newest SIMUX, which its maker runs every day. The source on this page is from 4 December
2026, so a few things from the film are not in this copy yet.

- Gemini accounts and Gemini agents: this copy runs Claude Code and Codex agents.
- The Add an account sheet shown in the film: in this copy, you add an account during setup or while you add an agent.
- Comparing two pictures side by side: this copy compares two pieces of writing.

These features come to this page when they are ready for other people's Macs, and this section is updated when they
do.

## What you need

- A Mac with macOS 13 or later.
- To build it: Xcode's command line tools (`xcode-select --install`), Node.js 20 or later with npm, and Rust 1.77 or
  later (from rustup.rs).
- Your own Claude account (for Claude Code) or ChatGPT account (for Codex). SIMUX does not provide one.
- For agents on another machine: ssh access to it. SIMUX installs tmux and the agent tools there when you ask it to.

There is no download yet. You build SIMUX from source.

## Build from source

```sh
git clone <this repository> simux
cd simux
npm ci
npm run app:build
```

The app is written to `target/release/bundle/macos/SIMUX.app`. Move it to Applications. It is not signed by a
developer identity, so the first time you open it macOS asks you to allow it in System Settings, Privacy & Security,
Open Anyway.

`npm run app:dev` runs it from the source folder instead, for working on it.

## First run

1. Open SIMUX. It asks where your agents should run: this Mac, or a machine you reach over ssh.
2. Let it install the tools there: tmux and Claude Code, and Codex too if you tick "Also install Codex". It downloads
   pinned versions and checks each file.
3. Add an account. SIMUX opens Claude Code's or Codex's own sign in; it never sees or keeps your password or token.
4. Add a project (a folder) and an agent in it. Pick the account the agent uses yourself.

## The first note, and your answer

An agent talks to you with `dmux-inbox`, which SIMUX installs beside it and describes in the agent's instructions:

```sh
dmux-inbox note "The site builds. Three pages left."
dmux-inbox ask "Which name do we use?" --option "Garden Studio" --option "The Garden"
dmux-inbox ask "Which test runner do we use?" --option "Jest" --option "Vitest" --default 2 --deadline 2h
```

The note or question appears as a card in the inbox. Read it, pick an option or type a reply, and press Send. The
agent reads your answer with `dmux-inbox replies`. The last question says what happens if you do not answer: after two
hours the agent runs `dmux-inbox due`, takes option 2, and the card says so. The exact options of each verb are in
docs/onboarding/AGENT-RUNTIME.md.

## What it does not do

- It does not provide or share AI accounts, and it does not choose an account for you or move agents between accounts
  to get round usage limits. Each provider's own limits and terms apply to you as they would without SIMUX.
- It does not read your sign in files, tokens or keys.
- It does not sync anything to a cloud or send anything to its maker. docs/PRIVACY.md lists everything that leaves
  your Mac, and when.
- It does not update itself.

## Who maintains it

SIMUX is maintained by one person who does not write code; the code is written with AI agents. So:

- Small fixes are welcome as pull requests: a clear description of what was wrong and how you checked it helps most.
- Please open an issue and ask before a large change.
- Forks are welcome.

The interface's test suite is not in this copy: it was written against the maker's own notes, and it comes back once it is
rewritten with made up ones. The Rust engine's tests are here.

See CONTRIBUTING.md for how to run the checks, and SECURITY.md for reporting a security problem.
