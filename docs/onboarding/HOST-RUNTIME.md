# Host runtime core

The contract for `host-runtime/core/`: what DMUX installs on a machine so agents
can run there, how it checks a machine, and how it removes itself. Owned by
onboarding Track 1. The design it serves is the onboarding design pass
(screens S3, S4, S8 and S9). The install layout, every verb and the ownership
manifest are in `host-runtime/README.md`; this file says what each stage
promises and where it is proven.

## Status

- T1.3: `dmux-host` finds, plans, installs, verifies and removes the tools on
  This Mac (tmux, Claude Code, Codex, Apple's command line tools) against the
  pins in `manifest.json`.
- T1.4: `dmux-host` installs the runtime itself, with its entry points and the
  scheduled heal, and `dmux-lane` lists, starts, stops and heals lanes. Core
  `VERSION` 0.3.0.
- T1.7: the public app carries this folder, the lane scripts and the tmux
  builds in its resources (`src-tauri/tauri.public.conf.json`, built by
  `scripts/onboarding/package-mac.sh`), and the public tree's scrub writes the
  `SHA256SUMS` of `core/` and `agents/` again after it renames DMUX's folder.

## Programs

| Program | Verbs | Lands in |
| --- | --- | --- |
| `dmux-host` | `probe`, `plan`, `apply`, `status`, `stop`, `verify`, `uninstall-owned` | T1.3, T1.4 |
| `dmux-lane` | `list`, `start`, `stop`, `heal` | T1.4 |

Every verb prints one JSON value on stdout, refusals included. An exit code
without that JSON is a failure.

## The runtime install (T1.4)

`dmux-host apply --items host-tools` stages `runtime/<version>/` whole: `core/`
and `agents/` as released, `lib/` with the app's lane scripts, `bin/` with the
six programs and `dmux-agent-boot`, and `scripts/` with the entry points. Every
copy is read back against its pin before anything is made executable, and one
mismatch refuses the whole install. Then `runtime/current` moves to it, and the
machine's parts are placed: the lane registry, the answers tree, the entry
points at the app's own path, and the scheduled heal.

A rerun changes nothing. When a part goes missing, `probe` reads the host tools
as `repair` and `apply` puts back that part alone.

## Entry points (PLAN.md A6)

The app calls these by fixed paths on every machine, and on a machine with
DMUX's host tools they are the runtime's:

| Path the app calls | What it runs |
| --- | --- |
| `.dmux/runtime/current/scripts/lane-lifecycle.py` | `core/entry/lane-lifecycle.py`: loads the real lifecycle from `lib/` as a module, sets its paths to the runtime's own, then runs it. |
| `.dmux/runtime/current/scripts/seat-usage.py` | The agents runtime's `seat-usage.py`, which hands the question to `dmux-usage`. |
| `.dmux/runtime/current/scripts/recent-files.py` | The app's own `recent-files.py`, from `lib/`. |
| `.dmux/answers/` | The answers tree the inbox reads, made at install. |

The lifecycle's paths (PLAN.md A7) live in the entry point, never in the
lifecycle file. The entry point loads `lib/lane-lifecycle.py` as a module and
sets its path globals: the registry, its edit lock and the tmux manifest in
`.dmux/lanes/`; the answers tree in `.dmux/answers`; the healer `core/lane-heal`
(`dmux-lane heal` for one lane); and the rules file, the per lane config
folders and the seeder at paths DMUX never makes, so nothing another setup does
to a new lane happens here. It sets three things in the environment: model pins
in `.dmux/lanes/model-pins` (`LANE_MODEL_PIN_DIR`, which the lifecycle reads
when it pins a model), the registry as `DMUX_LANES_CONF` for `dmux-lane`, and a
PATH that starts with the runtime's programs, DMUX's own bin folder and
`~/.local/bin`. Then it runs the lifecycle's main with its own arguments.
`scripts/lane-lifecycle.py` stays the estate's own file, byte for byte, which is
the file the client box kit ships too.

`dmux-host` and `dmux-lane` put the same three folders first on their own PATH,
ahead of whatever PATH they were started with. The app runs them on a server
through one ssh command that sets no PATH, and sshd gives such a command only
the system's folders, so without this `probe` read the tmux and Claude Code
that S8 had just installed as missing at S9 (press P5, 29 Sep 2026), and a lane
started over ssh would not find its tools. On This Mac the app already hands
them that PATH, so nothing changes there.

## The scheduled heal

`dmux-lane heal` starts every registered lane that is not running, archived or
paused, every five minutes, under DMUX's own label:

- This Mac: a launchd user agent, `si.domanski.dmux.lane-heal`.
- A Linux server: a systemd user timer, `dmux-lane-heal.timer`; or, where
  systemd user units are unavailable, one crontab line marked
  `# DMUX lane heal`.

A systemd user timer stops when the person disconnects unless the server lets
their services linger. `verify` then says `background: off` with the warning
`background-off` and the one command that allows it
(`sudo loginctl enable-linger <user>`), which S8's KEEP THEM RUNNING opens in a
visible terminal. A cron line keeps running with nobody connected.

A row's boot verb runs with `LANE_SEAT` set to its seat folder; a row with no
verb runs the agent runtime's `dmux-agent-boot <lane>` (PLAN.md A8). An
archived lane (`.dmux/state/lane-archived/<lane>`) never starts, and a paused
lane (`.dmux/state/<lane>.paused`, which `dmux-lane stop` writes) is left alone
until `dmux-lane start` resumes it.

## What verify checks

`dmux-host verify` prints one result per check. S9 reads the versions and
Background checks from it; S8 reads the same after an install on a server.

| Check | Passes when |
| --- | --- |
| each tool (`tmux`, `claude-code`, `codex` when installed, `host-tools`, `disk`, and more) | The tool answers its version check in the agents' PATH and is new enough. |
| `pins` | Every installed file in `core/`, `agents/` and `lib/` matches its folder's `SHA256SUMS`, with none unpinned or missing. |
| `links` | `runtime/current` names a version, and all seven programs in `bin/` run. |
| `entry-points` | Each entry point is at the app's path; the lifecycle's answers a status read from DMUX's own registry. |
| `heal-schedule` | The scheduled heal is loaded; it carries `scheduler`, `background`, `linger` and the last heal. |
| `registry` | `dmux-lane list` reads the registry; it carries the lane count. |
| `agent-boot` | The agents' PATH finds `dmux-agent-boot` through `runtime/current`. |
| `name-guard` | `agents/plain-name-guard.py` is installed, and run with an empty home of its own it refuses `rt-s6` as a sub-agent's name and passes a plain sentence. |
| `owned` (one per path) | What DMUX wrote is still as DMUX left it; folders, the registry and added lines only need to be there. |

## Rules

- Tools are found first, then installed into the home folder, never under sudo.
- Downloads and bundled files are checked against their sha256 before they are
  made executable.
- An ownership manifest records every file the installer wrote, with its hash
  before and after. The installer never replaces a file it does not own, and
  uninstall removes only owned files.
- A machine whose runtime is `estate` is never offered these tools, and the
  machine refuses them too.

## Tests

`tests/hostRuntime/`: `probe`, `plan`, `apply` and `buildTmux` (T1.3);
`install` (empty home, rerun, repair, local edits kept, a foreign file never
replaced, uninstall removes only owned files, the three schedulers),
`heal` (registered lanes only, archived and paused honoured, the lifecycle
creating and booting a lane through the entry point, on a private tmux
socket), `lifecycleDefaults` (every lifecycle default equals its old literal)
and `estateRefusal` (gate G9) (T1.4); `clean` (the leak pattern).
