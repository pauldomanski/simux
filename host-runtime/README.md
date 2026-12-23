# DMUX host runtime

The small programs DMUX installs on a machine it runs agents on: This Mac, or a
Linux server reached over SSH. They start and heal agents, read seats and usage,
and carry notes between agents and the inbox. The app calls them through one
door, `host_runtime_exec` (and `host_runtime_pty` for a visible terminal), and
never runs anything else on a machine.

## Layout

| Folder | Owner | What it holds |
| --- | --- | --- |
| `core/` | Onboarding Track 1 | `dmux-host` (probe, plan, apply, verify, uninstall) and `dmux-lane` (the agent registry, start, stop, heal), the entry points the app already calls, and the launchd, systemd and cron templates. |
| `agents/` | Onboarding Track 2 | `dmux-account`, `dmux-usage`, `dmux-agent` and `dmux-inbox`, the instructions template and the model list. |

Each folder carries its own `VERSION` and `SHA256SUMS`.

## Where it installs

Everything goes into the person's home folder, under DMUX's own root folder
(`~/.dmux`), and `dmux-host apply` puts it there (T1.3 and T1.4):

| Path | What it is |
| --- | --- |
| `runtime/<version>/core/`, `runtime/<version>/agents/` | A copy of these two folders, as released, each with its `SHA256SUMS`. |
| `runtime/<version>/lib/` | The app's own lane scripts (`lane-lifecycle.py`, `recent-files.py`), copied from beside `host-runtime/` in the app, with a `SHA256SUMS` written at install. |
| `runtime/<version>/bin/` | The six programs the app may run (`dmux-host`, `dmux-lane`, `dmux-account`, `dmux-agent`, `dmux-inbox`, `dmux-usage`) and `dmux-agent-boot`, the verb a lane's registry row runs. Links into `../core` and `../agents`. |
| `runtime/<version>/scripts/` | The entry points at the paths the app already calls: `lane-lifecycle.py` (loads the real lifecycle from `lib/` as a module, sets its paths to the runtime's own and runs it), `recent-files.py` and `seat-usage.py`. |
| `runtime/current` | A link to the version in use. Everything written down (the scheduled heal, the entry points, an agent's PATH) names this stable path, never a version. |
| `bin/` | DMUX's own bin folder: the bundled tmux, and the small wrapper USE THIS ONE writes. |
| `lanes/lanes.conf` | The machine's lane registry: `name|folder|seat folder|-|boot verb`, one row per lane, written by the lane lifecycle. |
| `answers/` | The answers tree the inbox reads, one folder per lane. |
| `state/host/owned.json` | The ownership manifest (below). |
| `state/lanes/last-heal.json` | What the last `dmux-lane heal` did. |

The programs find their own code and data through their real path, and write
only the stable `runtime/current` path into anything an agent reads.

Outside the root folder, and only on a machine of DMUX's own:

- The scheduled heal, which runs `runtime/current/bin/dmux-lane heal` every
  five minutes under DMUX's own label: a launchd user agent,
  `~/Library/LaunchAgents/si.domanski.dmux.lane-heal.plist`, on a Mac; a
  systemd user service and timer, `~/.config/systemd/user/dmux-lane-heal.*`, on
  Linux; and one crontab line marked `# DMUX lane heal` where systemd user
  units are unavailable. The templates are in `core/templates/`. A press
  (an install into a throwaway home, never a real one) sets
  `DMUX_PRESS_HEAL_LABEL` to a label that starts `si.domanski.dmux.press.`,
  and the heal is loaded, checked and removed under that label instead; any
  other value makes every verb refuse with `press-label`. The variable exists
  only for DMUX's own release tests on a test Mac; neither the app nor a normal
  install ever sets it, so on your machine the heal always runs under DMUX's label.
  A press heal also carries the `TMUX_TMPDIR` that `dmux-host` was started with, because
  a launchd job starts with only its plist's environment and its lanes would otherwise
  start on the machine's default tmux socket; DMUX's own heal never carries it.
- When the app's own scripts path is not the runtime's scripts folder (a build
  from the private source), a link there for each entry point, through
  `runtime/current`.
- `~/.local/bin/claude` and `~/.local/bin/codex`, and the vendors' own folders
  they point into, when DMUX installed those tools.

Nothing is installed outside the home folder, and nothing runs under sudo. A
machine another setup runs is never installed on: `dmux-host` refuses `apply`
and `uninstall-owned`, and `dmux-lane` refuses `start`, `stop` and `heal`, on a
home that carries that setup's folders or registry, or when the app says the
machine's runtime is `estate` (`DMUX_MACHINE_RUNTIME`).

## The ownership manifest

`state/host/owned.json` records every path DMUX wrote: its kind (`file`,
`link`, `tree`, `dir`, `registry`, `line`, `wrapper`, `cron`), what was there
before and what DMUX left after.

- A file DMUX did not write is never replaced. A link goes to DMUX's own bin
  folder instead; a file at a fixed path gets DMUX's copy beside it, as
  `<path>.dmux`; the answer says `beside` either way.
- A file DMUX wrote and the person changed since is a local edit: a rerun keeps
  it, and so does uninstall.
- `uninstall-owned` removes only what DMUX wrote and nobody changed. A folder
  goes only when it is empty, the registry only when it lists no lane, and a
  crontab keeps every line but DMUX's.

## The programs

`dmux-host` (core):

| Verb | What it does |
| --- | --- |
| `probe` | One row per tool: found, version, where, reachable, too old. On Linux, a `background` row says whether the heal can run with nobody connected. |
| `plan` | What `apply` would install: source, size, destination, sha256. Sudo is only ever a step for a person in a visible terminal. |
| `apply` | Installs into the home folder; `--detach` runs it in its own process; `--use id=path` records a program the person chose. |
| `status`, `stop` | The progress of the last apply, and a stop that keeps what finished. |
| `verify` | One JSON result per check: every tool, the runtime's `pins`, `links`, `entry-points`, `heal-schedule`, `registry`, `agent-boot` and `name-guard`, and every owned path. Warnings (such as `background-off`) are listed apart. |
| `uninstall-owned` | Removes only what DMUX owns and nobody changed. |

`dmux-lane` (core), over the machine's lane registry:

| Verb | What it does |
| --- | --- |
| `list` | Every registered lane: running, archived, paused. |
| `start NAME` | Starts one lane; a start resumes a stopped lane. |
| `stop NAME` | Stops one lane and marks it paused, so heal leaves it alone. |
| `heal [NAME] [--respawn]` | Starts every registered lane that is not running, archived or paused. It never touches a session the registry does not list, and never stops anything. |

Both programs run with the PATH an agent gets: DMUX's own folders first
(`runtime/current/bin`, DMUX's bin folder and `~/.local/bin`), then the PATH
they were started with. On This Mac the app hands them exactly that. A server
is reached by one ssh command that sets no PATH, and sshd gives such a command
only the system's folders, so each program puts DMUX's folders first itself,
as the lifecycle's entry point and the scheduled heal do. So `probe` finds the
tmux and Claude Code DMUX installed on a server, and a lane `dmux-lane` starts
there gets the same PATH however it was started.

`plain-name-guard.py` (agents) is not a program the app runs. It is the
Claude Code hook every Claude seat carries on `Agent|Task|Workflow`, written
into the seat's `settings.json` by `dmux-account` and `dmux-agent-boot` by its
path through `runtime/current`: it refuses a sub-agent whose name is not a
plain sentence, so every sub-agent pill reads plainly. It is a byte for byte
copy of the app's `scripts/plain-name-guard.py`.

A row's boot verb runs in the lane's terminal with `LANE_SEAT` set to the seat
folder; a row with no verb (`-`) runs `dmux-agent-boot <name>`. The lane
lifecycle reaches the single lane form through `core/lane-heal`, which the
entry point sets as the lifecycle's healer.

## The bundle dmux-host expects

The public app carries `host-runtime/core` and `host-runtime/agents` as
resources in `SIMUX.app/Contents/Resources/host-runtime/`, with
`scripts/lane-lifecycle.py` and `scripts/recent-files.py` beside it, and the
tmux builds at `tmux/<platform>/` beside it too (`darwin-universal`,
`linux-x64`, `linux-arm64`, the names `platform_key` gives). The layout is
`src-tauri/tauri.public.conf.json`, and `scripts/onboarding/package-mac.sh`
builds it. The public app finds the folder beside its executable;
`DMUX_BUNDLED_RUNTIME` names another folder and wins, and a development build
falls back to the repository's `host-runtime/`. Operator's app carries none of
it. An installed runtime can install from itself: its own `core/`, `agents/`
and `lib/`.

## The pinning rule

- `SHA256SUMS` lists every file in its folder except itself, in `sha256sum`
  format, sorted by path.
- The installer reads every file back against its pin before anything is made
  executable, and refuses the whole install on one mismatch, one unpinned file,
  or a missing hash tool.
- `VERSION` changes whenever a pinned file changes. A released version is never
  rewritten.

## Rules for code here

- No names, addresses, keys or paths from any private setup. A test greps this
  folder for the public tree's leak pattern and fails on one hit.
- Output follows who reads it, and never depends on whether stdout is a
  terminal:
  - Every verb the app runs through `host_runtime_exec` prints exactly one JSON
    value on stdout, whatever its exit code, refusals included. An exit code
    without that JSON is a failure.
  - The verbs an agent runs from its own shell (`dmux-inbox ask`, `note`,
    `file`, `replies` and `due`) print plain text by default, because the agent and
    its instructions read them; `ask`, `note` and `file` print the filed
    note's path. Each takes `--json` for the same answer as JSON.
  - The verbs the app opens in a visible terminal through `host_runtime_pty`
    (`dmux-account login`, `dmux-agent-boot`) print for the person and end
    with one marker line the app reads (`DMUX-SEAT-RESULT` with JSON,
    `DMUX-AGENT-EXITED` with the exit code).
- Python 3 standard library and POSIX shell only.
