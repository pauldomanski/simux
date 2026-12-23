# What leaves your Mac

SIMUX has no account of its own, no analytics and no error reporting. It sends nothing to its maker. This page lists
every address and command the public build can use to reach another machine, and when. If you find one that is not
here, please open an issue: that is a bug in this page or in the app.

## Only when you ask

| What | Where it goes | When |
|---|---|---|
| ssh, and mosh if you choose it | The machine you name for a project | When you add a project on another machine, open its agents or files, or install the agent tools there. Nothing is sent to a machine you have not named. |
| Installing the agent tools | github.com (tmux, libevent, utf8proc, jemalloc and Codex releases) and downloads.claude.ai (Claude Code releases), at the pinned versions and checksums in host-runtime/core/manifest.json. The download runs on the machine being set up. | Only when you press install, update or repair for a machine's tools. |
| Package managers | Your system's own package manager (for example apt, dnf or brew) on the machine being set up, run with sudo | Only when an install you started needs a missing system package. |
| Signing in to Claude or Codex | Anthropic's or OpenAI's own sign in pages, opened by Claude Code or Codex itself | Only when you add an account. SIMUX never reads, copies or stores the sign in. |
| Claude Code and Codex | Anthropic and OpenAI, by those programs, under your own account | Whenever an agent you started is working. SIMUX does not see or change what they send. |
| Links | Your default browser, or a browser tab inside SIMUX | When you click a link. |
| Help | simux.si, in your browser | When you choose Help, SIMUX Help in the menu. |
| Welcome screen links | simux.si, simux.si/privacy and simux.si/terms, in your browser | When you press Price, Privacy policy or Terms on the first setup screen. |
| Building from source | The npm registry and crates.io, through npm and cargo | When you run npm install or cargo build yourself. |

## Never

- No update checks: the public build has no update address, so the in app updater is off.
- No fonts, images or scripts from the web for the app's own page: fonts are bundled, and the page's content security
  policy lets it load images only from your Mac.
- No usage readings from Anthropic's servers: Claude's usage figures come only from what Claude Code hands its own
  status line, and Codex's from what Codex itself answers.
- No reading of sign in files, tokens or keys. The app's page cannot open your .ssh, .aws, .gnupg, .config, .claude or
  .codex folders, your Keychains folder or any .env file.

## Web pages you open in a SIMUX tab

A browser tab inside SIMUX is a web browser. The sites you visit there see what any browser shows them. They cannot
read your files through SIMUX.
