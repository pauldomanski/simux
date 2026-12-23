#!/usr/bin/env python3
"""Create and destroy a lane, and register it so the estate protects it.

DMUX calls this over ssh on whichever server a project lives on. It exists as
ONE server-side script rather than as shell strings inside the Rust because the
interesting part is not `tmux new-session` but the estate policy around it,
and that policy has to be in a place a person can read.

WHY REGISTRATION IS THE POINT. The operator: a seat they create "must be created as a
persistent tmux entity so that it doesn't get disattached and lost ever." A bare
tmux session is the opposite of that on this estate:

  - `~/.dmux/tmux-manifest.txt` carries his own law: "There can never be any
    tmux windows that exist in the background. Any session:window NOT listed
    here fails desk-check." WHAT ENFORCES IT, checked 2026-08-16 rather than
    repeated: `desk-check.sh:565-570` reads every live `session:window_name` and
    reports an unlisted one as DRIFT, and a drift report is what gets a session
    killed (on 2026-08-13 a live probe session was killed mid-round for exactly
    this reason). NOTHING REAPS BY THE MANIFEST UNATTENDED: `~/.dmux/
    sentinel.sh` never reads the file, and `~/bin/headroom-reaper.sh` selects by
    container-name shape plus handoff-journal evidence and nothing else. So the
    rows buy a lane a clean desk check rather than immunity from an automatic
    killer, and an undeclared session DMUX creates reads as drift for as long as
    it lives, which is the opposite of persistent. THAT MEANS THE WINDOW NAME
    MATTERS as much as the session name; see MANIFEST_WINDOWS.
  - `~/.lanes.conf` is what makes a lane heal. `online <name>` only prunes dead
    panes, reboots and re-batons for a REGISTERED lane; an unregistered name
    gets a plain attach and nothing will ever bring it back after a death or a
    server restart.

So creating a lane is three writes, not one, and the two registry writes are the
ones that deliver what he actually asked for.

NOT EVERY SERVER IS THE ESTATE. A client's own box (his example: Acme
Vantage on its own server login) has no `~/.dmux` and no `~/.lanes.conf`.
Registration is therefore BEST EFFORT and reports honestly which parts it did:
the session is still created, and the reply says the estate registry was absent
rather than pretending a lane was protected when it was not.

WHERE BEST EFFORT STOPS, EXACTLY, because "best effort" and "refuses the create"
are both true here and the boot verb is the line between them:

  - ON A SERVER WITH `~/.lanes.conf`, a boot verb this host cannot execute
    REFUSES the create. Column 5 would name a program that is not there,
    lane-heal would exec it, and the lane would never come back - which is worse
    than no lane, because it looks like one until the day it dies.
  - ON A SERVER WITHOUT IT there is no column 5 to spoil, so the same missing
    program is a REPORTED ABSENCE: `bootMissing` on the receipt, the session
    created anyway. Refusing there would hand a client's box no lane at all over
    a registry that host does not have, which is the opposite of best effort.
  - AND THERE IS A THIRD ANSWER, for the values that go IN the row rather than
    the program it names. A working directory or a seat home this cannot write
    (`row_safe` says which, and why the row's reader is the reason) leaves the
    session created and DECLARED and NOT REGISTERED, with the reason on the
    receipt. Nothing unsafe reaches a file, and what the operator loses is
    self-healing, which is exactly what every client-box lane already lacks.

WHAT THE RECEIPT SAYS IS WHAT WAS WRITTEN, never what was asked for. A create
over a row that is already there writes nothing, and the reply says so
(`rowExisted`) and reports the row's OWN column 5 rather than the verb the
caller sent. A receipt that echoes the ask is a receipt that certifies the
defect it was added to catch.

AND A FOURTH ACT THAT IS NOT A WRITE INTO A REGISTRY (W71, 2026-09-02, on
The operator's order: "every new lane is starting from scratch and they have to learn
everything"). A lane that owns a config folder under
`~/.dmux/state/lane-config-dirs/<lane>` reads that folder's CLAUDE.md as its
memory, so `create` seeds one line there importing the estate's rules file,
`~/.dmux/estate/LANE-OPERATING-RULES.md`, in exactly the shape the steward's
`~/.dmux/bin/lane-config-dir-seed.sh` writes. It is best effort like the rest
and narrower than it looks: the folder is NEVER created here (its existence is
the estate's own signal that a lane has moved, and lane-boot points
CLAUDE_CONFIG_DIR at it the moment it exists, so a folder holding only a
CLAUDE.md would boot a lane with no settings.json and no .claude.json), an
existing CLAUDE.md is never rewritten, and a host with no rules file or no
folder root seeds nothing and says so. See {@link seed_rules}.

AND SINCE BACKLOG 35 (2026-09-25) THE FOLDER ITSELF, on the estate, for a lane
that boots through lane-boot (a blank boot verb) and has none yet. seed_rules
still never makes it; `create` runs the steward's own seeder,
`~/.dmux/bin/lane-config-dir-seed.sh <lane> <seat home>`, before tmux, so
the first boot lands on the lane's own folder rather than the shared seat home,
where the headroom supervisor does not bind to it. That act FAILS CLOSED: a
lane the estate would boot on the shared home is refused. See
{@link seed_lane_folder}.

AND WHICH SESSION, not merely which NAME. A tmux session carries tmux's own
handle for it (`#{session_id}`), the moment it was created
(`#{session_created}`) and the SERVER that issued both (`#{pid}`), and that
TRIPLE is what tells one session from another session of the same name. `create`
and `status` report them as `instance`, `created` and `server`, and `destroy`
takes `--instance` with `--created` and `--server` and REFUSES when the live
session is not the one it was told to expect: a lane that died and was rebuilt by
lane-heal, or by a hand, is not the lane the caller created and is not the
caller's to close. The comparison and the kill happen in ONE tmux command
(`if-shell -F`), so nothing can slip between them. Refuse over guess, on the only
side of the ssh hop where the check and the kill can be one act.

CORRECTED 2026-08-17, round 3. This paragraph read "that number is the only thing
on this host that tells one session from another", naming the stamp alone. Two
sessions made inside one second carry the SAME stamp (measured here: `$0` and
`$1` both `1786955371`), so the stamp alone lets a replacement pass the check.
And the read itself was inert: it targeted the session as `={name}`, which
`display-message` answers with an empty line on tmux 3.4, so `create` reported
`"created": null` and nothing was ever stored. Both are fixed;
{@link session_instance} carries the measurements.

CORRECTED AGAIN 2026-08-17, round 4, and the word above was "PAIR". A session id
is unique for the life of ONE SERVER and is handed out from `$0` again by the
next one, so a tmux server that dies and restarts inside the same second reissues
`$0` on a session whose `#{session_created}` also matches, and the pair passes a
check it should lose. `#{pid}` is the third member because it is the only one of
the three that a restart cannot repeat: a new server is a new process. What is
left after it is stated in {@link session_instance} rather than assumed away.

AND A MISSING WORKING FOLDER IS MADE, WHEN THE CALLER ASKS AND THE RULE ALLOWS
(The operator, 2026-09-29: "It should create that folder"). `create --make-cwd` makes
the folder and any missing parents, only inside this host user's home, never
under the Mac mount, never through `..`, never where a file already sits, and
only just before tmux, so a later refusal takes back exactly what it made.
`folder <path>` answers the same question read only, before anything is
pressed. See {@link folder_verdict}.

AND THE FACE DMUX SHOWS THE LANE BY (the operator, 2026-10-08, ask 41ff75: "When I
ask Assistant to add a lane, it should immediately reflect"). DMUX draws only the
lanes its own estate.json holds, so a lane an agent created never appeared.
`create` now writes one small file per lane, `~/.dmux/state/lane-faces/
<lane>.json`, with the name, the glyph and the DMUX project the caller gave
(`--display`, `--glyph`, `--project`; without them the lane's own name, no glyph
and no project), and DMUX's sweep adopts a registry lane no seat carries from
it. It is written BEFORE the registry row, so a sweep that sees the row during
a boot that can take two minutes always finds the face too, and it goes with the
lane on destroy and revoke. `.lanes.conf` stays five pipe fields: many estate
readers split it and assert exactly five. `face <name>` writes the same file for
a lane already registered, so the steward can show a lane made before this
existed. See {@link write_face}.

Usage:
    lane-lifecycle.py create <name> --token UUID [--seat HOME] [--cwd DIR] [--make-cwd] [--boot VERB] [--model-pin FAMILY]
                             [--display TEXT] [--glyph NAME] [--project ID]
    lane-lifecycle.py face <name> [--display TEXT] [--glyph NAME] [--project ID]
    lane-lifecycle.py revoke <name> --token UUID
    lane-lifecycle.py destroy <name> [--instance '$7' --created EPOCH --server PID]
    lane-lifecycle.py status <name>
    lane-lifecycle.py resolve <name>
    lane-lifecycle.py folder <path> [--match <path>]...
    lane-lifecycle.py make-folder <path>

Always prints one JSON object on stdout. Never raises past main: that is a
promise about the CALLER, which parses stdout as JSON and can do nothing with a
traceback, so the guard at the bottom of this file catches what the branches
did not. It was false until one non-UTF-8 byte in a registry proved it (a create
died AFTER `tmux new-session` and after the manifest write, leaving a session
and a declared row that DMUX never got to record).
"""

import fcntl
import json
import os
import re
import shutil
import subprocess
import sys
import time
import tempfile
from datetime import datetime, timezone
from contextlib import nullcontext

MANIFEST = os.path.expanduser("~/.dmux/tmux-manifest.txt")
LANES_CONF = os.path.expanduser("~/.lanes.conf")
EDITLOCK = os.path.expanduser("~/.dmux/.lanes.editlock")
# WHERE A LANE FILES WHAT IT TELLS ITS PERSON, on this host, whichever host this is.
# The operator, 2026-08-25: "ClientA must be able to inbox me too." DMUX lists this tree
# on the estate AND on every project host, so a lane that has a directory here
# can reach his inbox from a client box exactly as an estate lane does. A lane
# with no directory has nowhere to file, which is the state the Forge seat was
# in when it wrote a file into ~/.dmux-chat that nothing reads.
ANSWERS = os.path.expanduser("~/.dmux/answers")
LANE_HEAL = os.path.expanduser("~/bin/lane-heal.sh")

# THE ESTATE'S RULES FILE AND THE ROOT OF THE PER LANE CONFIG FOLDERS, both
# from `~` like every other estate path here, so one HOME seam redirects them.
# The estate owns the rules file and its text; this script only ever writes
# the one line that imports it (see `seed_rules`). The root is the same one
# `lane-boot.sh` tests before it exports HEADROOM_LANE_CONFIG_DIR and the same
# one `probe_lane_config_dir` in crates/dmux-pty reads, which is why it is
# tested for and never made: its absence means no lane on this host has moved.
RULES_FILE = os.path.expanduser("~/.dmux/estate/LANE-OPERATING-RULES.md")
# The two DMUX_ overrides exist for tests only. Live, both are unset and the
# paths resolve from `~` exactly as lane-boot.sh's own test does.
LANE_CONFIG_DIRS = (os.environ.get("DMUX_LANE_CONFIG_DIRS")
                    or os.path.expanduser("~/.dmux/state/lane-config-dirs"))
# THE STEWARD'S SEEDER FOR A LANE'S OWN CONFIG FOLDER (BACKLOG 35, 2026-09-25).
# It makes the folder whole: settings.json merged from the seat, .claude.json
# with onboarding and trust, the sessions link, the memory tree and the rules
# import. `create` runs it before the first boot; see `seed_lane_folder`.
LANE_SEED_SCRIPT = (os.environ.get("DMUX_LANE_SEED_SCRIPT")
                    or os.path.expanduser("~/.dmux/bin/lane-config-dir-seed.sh"))
# HOW LONG THE BOOT MAY TAKE (steward, 9 Oct 2026 05:45Z): lane-heal's restart
# brief takes up to about 95 seconds when a re-created lane already has a
# transcript, so the 30 seconds this used to allow reported a lane that came up
# as bootFailed. A brand new lane still returns at once. The app's own wait
# (LIFECYCLE_TIMEOUT in crates/dmux-pty) is longer than this plus the restart
# row tool's 30 seconds and the self model refresh's 60, and a test holds them
# in that order.
HEAL_TIMEOUT = 120
# THE ESTATE'S RESTART ROW TOOL (steward, 9 Oct 2026 04:33Z). A lane with no
# kind=lane row in boot-spec.json has no window declared-window.sh can prove, so
# lane-autoheal holds it instead of repairing it; `create` never wrote that row,
# and every lane made from 2 Oct to 9 Oct was missing until the steward added
# 19 by hand. `create` now asks this tool to measure and write the row once the
# lane is booted, and `deregister` asks it to take the row out. A client box has
# no such file, so its absence is an ordinary answer there, never a failure.
BOOT_SPEC_TOOL = (os.environ.get("DMUX_BOOT_SPEC_TOOL")
                  or os.path.expanduser("~/.dmux/bin/boot-spec-lane-row.py"))
# THE ESTATE'S SELF MODEL (steward, 9 Oct 2026 06:41Z). estate-state.json learns
# a new lane only when desk-check's ten minute cycle runs this reconcile, so the
# estate's scorer read snipe as missing for six minutes after its create.
# `create` runs it once at the end, best effort; absent on a client box.
ESTATE_RECONCILE_TOOL = (os.environ.get("DMUX_ESTATE_RECONCILE_TOOL")
                         or os.path.expanduser("~/.dmux/bin/estate-state-reconcile.py"))
# WHERE A LANE'S FACE IS WRITTEN (steward, 8 Oct 2026 06:44Z): one JSON file
# per lane, which DMUX's own sweep reads to adopt a registry lane no seat
# carries, with its name, its glyph and its project. See `write_face`.
LANE_FACES_DIR = (os.environ.get("DMUX_LANE_FACES_DIR")
                  or os.path.expanduser("~/.dmux/state/lane-faces"))
# What a face may carry. A display is prose and is cleaned rather than refused;
# a glyph is one of DMUX's face names and a project is a DMUX project id, so a
# value of another shape is dropped and said, never written.
FACE_DISPLAY_MAX = 80
FACE_GLYPH = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
FACE_PROJECT = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
# Where Claude Code keeps a lane's memory for the working folder the estate
# seeder uses, relative to the lane folder. The seeder copies the seat's whole
# memory here when it is absent, so `create` makes it first and empty.
LANE_MEMORY_SUBDIR = os.path.join("projects", "-home-operator", "memory")

# WHERE THE OPERATOR'S MAC IS MOUNTED ON THE ESTATE SERVER. The mount is the hub's
# Documents over sshfs (SURFACES.md: "nothing else on the estate may lean on this
# path"), so a folder made under it lands on another machine, and one his new Mac
# never sees. A create never MAKES a folder here; an existing one still works,
# which is how the old projects that lean on the mount keep running.
MAC_MOUNTS = tuple(dict.fromkeys(("/home/operator/mac", os.path.expanduser("~/mac"))))

# WHERE A BARE SEAT NAME IS LOOKED UP (steward, 2026-09-29, gap 1): `--seat
# claude-clienta` and `--seat clienta` both mean the home folder of that account.
SEAT_HOMES = (os.environ.get("DMUX_SEAT_HOMES")
              or os.path.expanduser("~/ai-accounts/homes"))

# THE ESTATE'S SEAT RESERVATION GATE, read before any session exists (steward,
# 2026-09-29, gap 2). lane-heal refuses a held seat at the first boot, AFTER the
# row is written, so the create came back refused with nothing to say. Asking
# the same tool first turns that into one plain refusal and makes nothing.
A3_TOOL = os.path.expanduser("~/.dmux/bin/seat-reservation.py")
A3_LIVE_FLAG = os.path.expanduser("~/.dmux/state/a3-gate-live")

# THE WORK HOOK EVERY ESTATE LANE CARRIES (steward, 2026-09-29, gap 5). A seat
# home's settings lack it, so a lane folder seeded from the seat lacked it too.
SIDECAR_HOOK = os.path.expanduser("~/.dmux/bin/subagent-sidecar-hook.sh")
SIDECAR_GROUP = {"matcher": "Bash|Monitor",
                 "hooks": [{"type": "command",
                            "command": "$HOME/.dmux/bin/subagent-sidecar-hook.sh work",
                            "timeout": 5}]}
# The model every core lane runs (MODEL-CHOICE-CANON.md), whose effort the lane
# folder must carry under modelSettings as well as at the top level
# (EFFORT-POLICY-CANON.md). The EFFORT is read from the lane's own settings, so
# this names the model and never freezes a policy value.
CORE_MODEL_ID = "claude-opus-5-5"

# What DMUX stamps on the rows it owns, so a later reader (or a later DMUX) can
# tell its own rows from the ones a human wrote by hand. Deleting a lane only
# ever removes a row carrying this.
MARK = "DMUX-OWNED"

# A session name we are willing to create. tmux itself is more permissive, but a
# name that needs quoting is a name that will eventually be interpolated into
# something that does not quote it.
SAFE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$")

# A tmux SESSION ID, `$` and digits, which is the shape `#{session_id}` takes.
# Guarded rather than trusted for the reason the stamp is: an ownership claim
# arrives over an ssh hop and is then interpolated into a tmux FORMAT, and a
# claim carrying a `}` or a `,` would rewrite the comparison it is supposed to
# lose. Refused rather than escaped, the same rule the quoted paths follow.
SESSION_ID = re.compile(r"^\$[0-9]+$")

# THE TMUX SERVER'S OWN PID, digits and nothing else, which is the shape
# `#{pid}` takes. Guarded for exactly the reason `SESSION_ID` is: it arrives over
# an ssh hop and is interpolated into a tmux FORMAT, where a `}` or a `,` would
# close the comparison early and open a true one beside it.
SERVER_PID = re.compile(r"^[0-9]+$")

# A host-minted UUID. `new-session -e` copies it into the new session before
# tmux runs `after-new-session`, so the stamp and the session are one act.
CREATE_TOKEN = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
)
CREATE_TOKEN_ENV = "DMUX_CREATE_TOKEN"

# HOW THE ATOMIC KILL REPORTS THE BRANCH IT TOOK. `destroy`'s `if-shell` gives
# each branch a `display-message -p` of its own, and these are the two words this
# process reads its own outcome from. The marker is always the FIRST word of its
# line and the only two lines on that stdout are the ones these two branches
# print, so a session that happened to be named `DMUX-KEPT` could not be mistaken
# for one: it would arrive as the SECOND word, inside the kept branch's own line.
KILLED_MARK = "DMUX-KILLED"
KEPT_MARK = "DMUX-KEPT"

# THE SESSION SET `online` READS, copied from `~/.local/bin/online` rather than
# approximated, because `resolve` below has to answer which session `online`
# would really attach. Its header (online:11-13): "Containers = every tmux
# session EXCEPT the legacy seat sessions (dai_*, edge_*, infra_*,
# research_analyst, dovetailai) - so role-named containers like `sales` are
# always included." Its rows() (online:25) is
#   tmux ls -F '#{session_name} #{session_attached}' | grep -Ev "$LEGACY"
# with LEGACY (online:15) = '^(dai_|edge_|infra_|research_analyst |dovetailai )'
#
# THE FILTER RUNS ON THE LINE AND THAT IS WHAT DECIDES BEHAVIOUR: a row is
# "<name> <attached>", so `dai_`, `edge_` and `infra_` are PREFIX families,
# while `research_analyst ` and `dovetailai ` carry a trailing space and
# therefore exclude those two names only when they are the WHOLE session name.
# Anything that changes here has to change in `online` in the same hand.
LEGACY_ROW = re.compile(r"^(dai_|edge_|infra_|research_analyst |dovetailai )")

# A VALUE THIS WILL WRITE INTO A REGISTRY ROW. Same law as SAFE_NAME, applied to
# the boot command because lane-heal word-splits it. The cwd and seat columns
# have their own check below: lane-heal shell-quotes those values, so a literal
# space is safe there, while row delimiters, control bytes and shell syntax are
# still refused.
#
# A pipe and a newline are refused for a second, simpler reason: the row is one
# pipe-delimited LINE, so either one silently invents columns or rows.
#
# IT IS A LIST OF WHAT THE READER CANNOT SURVIVE AND NOT A LIST OF LETTERS, and
# that changed on 2026-08-16 because the letter list refused paths `cd` handles
# perfectly. Measured, each one as a `--cwd`, beside what `sh -c "cd $CWD"`
# actually does with the same string: `Café` refused and `cd` works,
# `naïve-project` refused and `cd` works, `a~b` refused and `cd` works,
# `a=b` refused and `cd` works, `a&b` refused and `cd` breaks. Only the last was
# a hazard, and what the other four cost was every Mac project path with an
# accent in it losing self-healing, silently, which is the same host class
# R14-P1-3 was about.
#
# WHAT IS REFUSED, AND WHY EACH ONE. Whitespace and control characters: they
# split the command, and a newline reaches column 0, where the estate reads a
# corpse marker. `|` and `#`: the row is one pipe-delimited line and `#` opens a
# comment inside it. Everything else here is a character `sh` reads as syntax
# rather than as text.
ROW_UNSAFE = re.compile(r"""[\s\x00-\x1f\x7f|#;&()<>$`"'\\*?\[\]{}!^]""")
PATH_ROW_UNSAFE = re.compile(r"""[\x00-\x1f\x7f|#;&()<>$`"'\\*?\[\]{}!^]""")

# AND `~`, WHICH IS POSITIONAL RATHER THAN FORBIDDEN. The rule here used to
# refuse a tilde anywhere, for a reason that was false: `sh` expands a tilde
# only at the START of a word, and inside an assignment word after the `=` and
# after each `:`. Measured 2026-08-16: `cd /tmp/x/a~b` reaches `/tmp/x/a~b`
# unexpanded. The two places it does expand are real, because lane-heal builds
# `cd $CWD && LANE_SEAT=$SEAT exec $BOOTCMD` and `sh` parses that string with
# the values already in it: a value that begins with `~` begins a word, and a
# `:~` inside the seat value sits in an assignment word. Those two are refused
# and a tilde anywhere else is text.
ROW_TILDE = re.compile(r"^~|:~")

# THE WINDOW NAMES A DMUX LANE CAN LAWFULLY WEAR, all declared, all optional.
#
# WHY MORE THAN ONE. `desk-check.sh:565-570` matches the manifest on
# `session:WINDOW_NAME` as a whole fixed line, and tmux's `automatic-rename` is
# ON (measured 2026-08-16 on a probe server: a window created as `bash` renamed
# itself to `sleep` while `sleep` ran). So a lane's window is named after
# whatever it is running, and one declared shape is true only while the pane
# sits at a prompt. Declaring `?<lane>:bash` alone means every DMUX lane starts
# reading UNDECLARED to the estate's own desk check the moment it boots its
# agent, which is the reaping this file's header says the row prevents.
#
# WHERE THE SET COMES FROM, so it is a derivation and not a guess: the shells a
# pane sits in, plus the estate's own definition of an agent process,
# `liveness.def:GHOST_AGENT_COMM_RE = ^(claude|node|codex|MainThread|...)`, plus
# `fable`, the model wrapper observed live as `stark-sales:fable`. Observed in the
# estate at 2026-08-16 19:2xZ: `auditor:codex`, `system:claude`, `dmux:sh`,
# `balance:bash`, `stark-sales:fable`.
#
# THE LIMIT, NAMED. A shape outside this set (a new wrapper, a lane running
# `python3`, which `?sales:python3` shows the estate has needed) still reads
# undeclared. `?` rows are free in both directions, though: `desk-check.sh:642`
# skips them when asking which declared windows have VANISHED, so a shape that
# never appears costs nothing and a shape that appears undeclared costs the lane.
MANIFEST_WINDOWS = ("bash", "sh", "claude", "codex", "node", "fable")

# What this script writes into the lock file it takes, and how long a lock has
# to have sat there before a lock carrying this line can be read as a relic.
# See `lock`: only a lock THIS script wrote is ever reclaimed.
LOCK_MARK = "lane-lifecycle.py holds this lock"
STALE_AFTER = 300.0
# Seconds the best effort status row off may take before it is left as it is.
STATUS_OFF_TIMEOUT = 5

# How long to wait for the estate's edit lock before giving up on the edit.
# Five seconds, which is what the old `range(50)` loop waited; what changed is
# what happens AFTER it (see `lock`).
#
# AND IT IS A SEAM, because this wait IS the fence suite's runtime: two tests
# take the lock on purpose and each one slept the whole five seconds, 10.2s of a
# 12.5s file, and a test file that slow is a test file people stop running. The
# environment variable is for a test harness and for nothing else, so a value
# that is not a number, is negative, or is over a minute is ignored rather than
# obeyed: a stray export cannot turn the estate's lock discipline off.
def _lock_wait():
    try:
        want = float(os.environ.get("DMUX_LANE_LOCK_WAIT", ""))
    except ValueError:
        return 5.0
    return want if 0 <= want <= 60 else 5.0


LOCK_WAIT = _lock_wait()


def row_safe(value):
    """Is this a value `add_lane_row` may put in a row? See ROW_UNSAFE."""
    return bool(value) and not ROW_UNSAFE.search(value) and not ROW_TILDE.search(value)


def path_row_safe(value):
    """Is this a quoted cwd or seat value safe in one registry row?"""
    return bool(value) and not PATH_ROW_UNSAFE.search(value) and not ROW_TILDE.search(value)


def why(error):
    """An exception as one short reportable phrase, never a traceback."""
    return f"{error.__class__.__name__}: {error}"


def main(argv):
    if len(argv) < 3:
        return out({"ok": False,
                    "detail": "usage: lane-lifecycle.py <create|revoke|destroy|status|resolve> <name>"})
    verb, name = argv[1], argv[2]
    # `status` AND `resolve` ARE EXEMPT FROM SAFE_NAME, for the same reason and
    # in the same words: neither creates anything. `resolve`'s argument is an
    # ALIAS TO LOOK UP rather than a name to write, so refusing it here would
    # refuse the very lookup that decides whether a create is wanted at all, and
    # would refuse it for a lane tmux is perfectly happy to hold. The caller's
    # own guard is narrower anyway (`is_shell_safe` in
    # crates/dmux-pty/src/lib.rs: letters, digits, dash, underscore, 40 max), so
    # what this exemption widens is a hand run and nothing that reaches DMUX.
    # `folder` and `make-folder` are exempt too, because their argument is a
    # PATH and not a lane name: folder_verdict holds it to its own rule.
    if verb not in ("status", "resolve", "folder", "make-folder") and not SAFE_NAME.match(name):
        return out({
            "ok": False,
            "detail": f"{name!r} is not a name this will create: letters, digits, "
                      "dash and underscore, starting with a letter or digit, up to 40",
        })
    if verb == "create":
        return out(create(name, opt(argv, "--seat"), opt(argv, "--cwd"),
                          opt(argv, "--boot"), opt(argv, "--token"),
                          (opt(argv, "--model-pin") or "") if "--model-pin" in argv else None,
                          make_cwd="--make-cwd" in argv[3:],
                          face=face_asked(argv)))
    if verb == "face":
        return out(face_verb(name, face_asked(argv)))
    if verb == "folder":
        return out(folder(name, opts(argv, "--match")))
    if verb == "make-folder":
        return out(make_folder_verb(name))
    if verb == "revoke":
        return out(revoke(name, opt(argv, "--token")))
    if verb == "destroy":
        return out(destroy(name, opt(argv, "--created"), opt(argv, "--instance"),
                           opt(argv, "--server")))
    if verb == "status":
        return out(status(name))
    if verb == "resolve":
        return out(resolve(name))
    return out({"ok": False, "detail": f"unknown verb {verb!r}"})


def create(name, seat, cwd, boot=None, token=None, model_pin=None, make_cwd=False, face=None):
    """Resolve inputs, create, register, then boot through the estate healer.

    WITH `make_cwd`, A FOLDER THIS CALL MADE IS THIS CALL'S TO TAKE BACK. Every
    refusal after the make removes exactly the folders it made, deepest first
    and only while empty, so a refused create leaves the host as it found it
    and a folder somebody has since put a file in is never touched. The receipt
    says which: `cwdCreated` on a lane that stands, `cwdRemoved` on a refusal.
    """
    made = []
    result = _create(name, seat, cwd, boot, token, model_pin, make_cwd, made, face or {})
    if make_cwd:
        if made and result.get("ok") is False:
            result["cwdCreated"] = False
            result["cwdRemoved"] = unmake_folder(made)
        else:
            result["cwdCreated"] = bool(made)
    return result


def _create(name, seat, cwd, boot, token, model_pin, make_cwd, made, face):
    """The create itself. `made` collects the folders a `make_cwd` makes, and
    `face` holds the --display, --glyph and --project asked for."""
    if model_pin is not None:
        if model_pin not in ("opus", "fable", "sonnet", "haiku"):
            return {"ok": False, "session": name, "detail": "invalid Add Agent model pin family"}
        if not os.path.exists(LANES_CONF) or boot:
            return {"ok": False, "session": name,
                    "detail": "an Add Agent model pin requires the estate Claude boot path"}
    held_token = str(token or "")
    if not CREATE_TOKEN.match(held_token):
        return {"ok": False, "session": name,
                "detail": "create requires one valid creation token, so nothing was touched"}
    if session_exists(name):
        # Adopting an existing session is the dialog's OTHER path and is not
        # this one. Silently reusing it would make DMUX the owner of a session
        # somebody else created, and destroy would then kill it.
        return {"ok": False, "detail": f"a session named {name!r} already exists",
                "session": name, "existed": True}

    # A WORKING DIRECTORY THAT IS NOT ON THIS HOST IS REFUSED, NEVER SWAPPED.
    #
    # This line used to read `cwd if cwd and os.path.isdir(cwd) else ~`, and
    # R14-P1-3 is what that cost: DMUX sends the PROJECT's path, which on the
    # Mac is `/Users/operator/Documents/dmux`. That directory does not exist on the
    # estate server, so the lane was created in `/home/operator`, the pane
    # started there, and `.lanes.conf` REGISTERED the home directory as the
    # project's working directory - a wrong fact written into the estate's own
    # registry, where every later heal reads it.
    #
    # The caller cannot check this: the path is on the far side of an ssh hop.
    # So the far side refuses and NAMES the path it could not find, which is the
    # one thing the operator needs in order to type the right one. Absent `--cwd`
    # still means the home directory, because that is a hand-run with no project
    # in play rather than a project path that went missing.
    #
    # A LEADING TILDE IS THIS HOST'S HOME. A client box project's default folder
    # is `~/<project id>` (the box user's home is not the estate's), and the
    # caller cannot spell it absolutely from the Mac, so it is expanded here.
    if cwd and (cwd == "~" or cwd.startswith("~/")):
        cwd = os.path.expanduser(cwd)
    will_make = False
    if cwd and make_cwd:
        # THE FOLDER RULE, asked before the seat, the boot or tmux, exactly
        # where the old refusal stood. Nothing is made here; a folder that may be
        # made is made just before tmux, after every other refusal has had its
        # say, so the common refusals leave nothing to take back.
        verdict, resolved, problem = folder_verdict(cwd)
        if verdict == "refuse":
            return {"ok": False, "session": name, "cwdMissing": True, "cwd": cwd,
                    "cwdRefused": problem,
                    "detail": f"{cwd} cannot be a lane folder on this host "
                              f"({FOLDER_PROBLEMS.get(problem, problem)}), so no lane was created"}
        cwd = resolved
        will_make = verdict == "make"
    elif cwd and not os.path.isdir(cwd):
        return {"ok": False, "session": name, "cwdMissing": True, "cwd": cwd,
                "detail": f"{cwd} is not a directory on this host, so no lane was created"}

    # A BARE SEAT NAME IS A HOME FOLDER NAME (steward, 2026-09-29, gap 1).
    seat = seat_home_for(seat, boot)

    # Resolve the account before tmux. A failed route must leave no session for
    # the UI to badge as unregistered and no token row for Cancel to find later.
    # A SEAT IS A REGISTRY FACT, SO A HOST WITH NO REGISTRY CANNOT OWE ONE.
    #
    # The seat is column 3 and lane-heal reads it as the account a respawn boots
    # under. On a server with `~/.lanes.conf` a create that cannot name one is
    # refused, for the same reason as the boot verb above: the row would carry a
    # fact nobody can act on. On a CLIENT BOX there is no row, no router and no
    # heal path, so the same absence costs nothing and refusing over it delivers
    # no lane at all.
    #
    # THE OPERATOR, 2026-09-03, ON THE ACME BOX: "Once again I can't create an
    # agent easily. I just want to create an agent easily." The app was fixed
    # this morning to stop refusing on an unread meter, and the press still
    # failed HERE, because this side refused for want of a seat the box has no
    # router to choose. The dialog was honest and the far side was not, which is
    # the same refusal wearing a different coat.
    #
    # The receipt says which happened either way, so nothing is silent: with a
    # registry the answer is still a refusal, and without one the session is
    # created and `seatMissing` rides on the receipt beside `bootMissing`.
    registry = os.path.exists(LANES_CONF)
    seat_note = ""
    if not seat:
        seat, why_not = routed_seat_home(boot)
        if not seat:
            if registry:
                return {"ok": False, "session": name, "seatMissing": True,
                        "detail": f"the estate could not choose a seat ({why_not}), so no lane was created"}
            seat_note = f"the estate could not choose a seat ({why_not}), and there is no registry here to carry one"
    if seat and not os.path.isdir(seat):
        if registry:
            return {"ok": False, "session": name, "seatMissing": True,
                    "detail": f"{seat} is not a directory on this host, so no lane was created"}
        seat_note = f"{seat} is not a directory on this host, and there is no registry here to carry it"
        seat = ""
    # A SEAT THE ESTATE HAS HELD FOR OTHER WORK IS REFUSED NOW, not at the boot.
    held = seat_held(name, seat) if registry and seat else ""
    if held:
        return {"ok": False, "session": name, "seatMissing": True, "seatReserved": True,
                "detail": f"the account {os.path.basename(seat.rstrip('/'))} is held for other work "
                          f"({held}), so no lane was created"}

    # A BOOT VERB THIS HOST CANNOT RUN IS TWO DIFFERENT ANSWERS, and which one
    # it is depends on whether this server has a column 5 to spoil.
    #
    # With `~/.lanes.conf` the create is REFUSED: the row would name a program
    # that is not there and lane-heal would exec it, which is a lane that never
    # comes back. Without it the same missing program is a NOTE on the receipt
    # and the session is created anyway - the header's best-effort contract, and
    # the Acme case it names. Refusing on a box with no registry would
    # deliver no lane at all over a registry that host does not have.
    # A CLIENT BOX HAS ITS OWN BOOTER, AND A BLANK VERB MEANS THE HOST'S DEFAULT.
    #
    # Blank has always meant "the estate's own booter", which on a server with
    # `~/.lanes.conf` is lane-boot.sh reached through lane-heal. A client box has
    # neither, so blank there used to mean nothing runs and the lane sat as a
    # shell with the account unverified. The kit installs `online` as that box's
    # booter, so blank on a registry-less host means `online <lane>`, resolved
    # like any other verb and simply absent if the kit is not installed.
    if not boot and not registry:
        candidate, candidate_problem = resolve_boot(f"online {name}")
        if candidate and not candidate_problem:
            boot = f"online {name}"
    boot_verb, problem = resolve_boot(boot)
    if problem and registry:
        return {"ok": False, "session": name, "bootMissing": True, "boot": boot,
                "detail": f"{problem}, so no lane was created"}

    # The kit owns placement on a box. Do this before creating any session.
    if not registry and boot_verb and os.path.basename(boot_verb.split()[0]) == 'online':
        helper = os.path.expanduser('~/.dmux/bin/lane-wall.py')
        placement = run([sys.executable, helper, 'place', name])
        if not placement['ok']:
            return {"ok": False, "session": name, "seatMissing": True,
                    "detail": first_line(placement['err']) or 'box account placement failed; nothing started'}
        seat = json.loads(placement['out'])['home']
        seat_note = ''

    # THE LANE'S OWN CONFIG FOLDER, BEFORE ANYTHING ELSE EXISTS (BACKLOG 35).
    # Without it lane-boot finds no folder and the lane boots on the SHARED
    # seat home, where supervision does not bind to it (see seed_lane_folder).
    # Run before tmux so a refusal leaves no session, no row and no folder.
    # THE WORKING FOLDER, MADE LAST OF ALL BEFORE THE LANE'S OWN FOLDER AND TMUX,
    # so a seat, a boot or a placement refusal above leaves nothing to take back.
    if will_make:
        try:
            made.extend(make_folder(cwd))
        except OSError as error:
            return {"ok": False, "session": name, "cwdMissing": True, "cwd": cwd,
                    "cwdRefused": "makeFailed",
                    "detail": f"{cwd} could not be made on this host ({why(error)}), "
                              "so no lane was created"}

    work_dir = cwd or os.path.expanduser("~")
    folder = {}
    if registry and not boot_verb and seat:
        folder = seed_lane_folder(name, seat)
        if folder.get("laneFolderFailed"):
            return {"ok": False, "session": name, **folder}
        if folder.get("laneFolderSeeded"):
            # THE THREE SEED GAPS THE STEWARD HIT BY HAND (2026-09-29): trust for
            # this working folder, the auto mode answer, and the work hook and
            # modelSettings every other lane carries. Only on a folder this
            # create seeded; a folder that already existed is somebody's own.
            folder.update(settle_lane_folder(folder["laneFolder"], work_dir))
    # -P -F prints the name tmux ACTUALLY created. Asked for rather than
    # assumed: tmux rewrites characters it will not accept, so the name we
    # passed and the name that exists are not always the same string, and a
    # mapping stored against the wrong one attaches to nothing.
    #
    # AND THE IDENTITY COMES BACK IN THE SAME COMMAND (round 4, 2026-08-17).
    # This used to print the name alone and then ask `session_instance(real)` in
    # a SECOND subprocess, which is a window: if the new session exits and
    # anything recreates the name before that read lands, the create receipt
    # records a STRANGER'S identity as DMUX-owned, and a later DELETE passes the
    # far-side comparison and kills a session DMUX never made. `-F` is evaluated
    # against the session tmux has just made, in the server, before this process
    # is handed anything, so there is no window at all: what comes back is the
    # session that was created or nothing is.
    #
    # THE NAME GOES LAST because it is the member that may hold a space (tmux
    # accepts `house ops`; SAFE_NAME does not, but the receipt reports what is
    # really there), so it is split off with `maxsplit` and the three fixed-shape
    # members are read from the front.
    # ON A HOST WITH NO REGISTRY, THE SESSION CARRIES THE VERB ITSELF.
    #
    # Column 5 is how a lane boots on a server with `~/.lanes.conf`: the row
    # names the verb and lane-heal execs it. A client box has no such file, so
    # nothing ever ran the verb and the lane sat as a bare shell for ever, the
    # account unverified. Measured by the steward on the Acme box,
    # 2026-09-03: create accepted `~/.local/bin/online <lane>` and started plain
    # bash. So where there is no column 5 to carry it, the verb becomes the
    # session's own command, which is one act with the create and has no window
    # between them for anything to race.
    #
    # AND IT IS WRAPPED, BECAUSE TMUX DESTROYS A SESSION WHOSE COMMAND EXITS.
    # A verb that fails would take the lane with it about a second after the
    # create, which is indistinguishable from the box eating sessions and is
    # exactly the shape the steward spent this morning chasing. The wrap runs
    # the verb and then drops into an interactive login shell whatever it did,
    # so a failed boot leaves a lane standing with the reason on its own screen.
    # An empty verb keeps the historical behaviour: tmux starts the default
    # shell and nothing is wrapped.
    boot_command = []
    if boot_verb and not registry:
        boot_command = ["sh", "-lc", f"{boot_verb}; exec ${{SHELL:-/bin/sh}} -l"]
    created = run(["tmux", "new-session", "-d", "-s", name, "-c", work_dir,
                   "-e", f"{CREATE_TOKEN_ENV}={held_token}", "-P", "-F",
                   "#{session_id} #{session_created} #{pid} #{session_name}"]
                  + boot_command)
    if not created["ok"]:
        # The folder this create seeded belongs to a lane that does not exist.
        if folder.get("laneFolderSeeded"):
            unseed_lane_folder(folder["laneFolder"])
        return {"ok": False, "detail": first_line(created["err"]) or "tmux refused to create the session"}
    printed = first_line(created["out"]).split(" ", 3)
    made_id, made_at, made_server = read_identity(printed[:3])
    # THE NAME IS THE ONE PART THIS CANNOT DO WITHOUT, so a reply that does not
    # carry four fields falls back to the name that was asked for rather than
    # leaving a created session unnamed on the receipt. That is the pre-round-4
    # behaviour for a reply that says nothing, kept: the session exists either
    # way, and reporting it under the asked name is what lets the caller find it.
    real = printed[3].strip() if len(printed) == 4 else name
    # THE CREATE RECEIPT MUST STILL NAME THE STAMPED SESSION. `new-session -e`
    # installs the token before an after-new-session hook can run, but a hook may
    # still close that session and replace its name. The immutable session ID is
    # checked here, so a replacement never receives a created receipt or any
    # registry rows from this flow.
    if not made_id or not session_holds_token(made_id, held_token):
        return {"ok": False, "session": real,
                "detail": "the host could not prove the created session token, so it was not registered"}
    # THE STATUS ROW GOES OFF ON THIS SESSION. DMUX draws its own chrome, and
    # tmux's status row is a stray bottom row on the agent's pane: the pane
    # reader reads only tmux's DEFAULT status row as chrome and refuses any
    # other, so off is the cure and the reader is the guard. Best effort: it never
    # refuses the create and never touches ok or registered, a failure is one
    # sentence on the receipt. This session only, by its immutable id, never
    # the global option. On the estate's server ~/.tmux.conf line 2 reads
    # "set -g status off", so server lanes see no change.
    status_off = run(["tmux", "set-option", "-t", made_id, "status", "off"],
                     timeout=STATUS_OFF_TIMEOUT)
    status_note = None
    if not status_off["ok"]:
        status_note = ("tmux set-option status off failed: "
                       f"{first_line(status_off['err']) or 'no reason given'}; left as it is.")
    # AND THE NAME THAT COMES BACK IS CHECKED LIKE THE ONE THAT WENT OUT. It is
    # a subprocess's stdout on its way into two of the estate's files, and
    # SAFE_NAME was applied to the ask, not to this. Today's tmux can only
    # return a SAFE_NAME name when it was given one (it rewrites `.` and `:` and
    # nothing else), so this is defence in depth rather than a live defect: what
    # it costs if it is ever wrong is a `|` or a newline inside a registry row,
    # which is the row structure gone. The session stays; only the registry
    # writes are refused, and the receipt says which.
    if not SAFE_NAME.match(real):
        return {"ok": True, "session": real, "asked": name, "renamedByTmux": True,
                "created": made_at, "instance": made_id, "server": made_server,
                "cwd": work_dir, "declared": False, "registered": False,
                "registry": lane_registry_fact(real),
                "registeredNote": f"tmux named the session {real!r}, which is not a name "
                                  "this will write into a registry, so it was not declared "
                                  "or registered",
                **({"statusRowNote": status_note} if status_note else {})}

    # WHICH SESSION THIS IS, not merely which name. The caller stores all THREE
    # facts beside its ownership flag, and `destroy --created --instance --server`
    # is what they are for: a lane that dies and is rebuilt under the same name by
    # lane-heal or by a hand is not the session this create made, and
    # `#{session_id}` with `#{session_created}` and the server's `#{pid}` is the
    # only triple on this host that says so. Any of them can be null on a tmux
    # that would not answer, which reads as "this host did not say which session
    # it made" and costs the caller its destroy rights.
    #
    # READ OFF THE CREATE ITSELF, never re-asked: the three came back in the same
    # `new-session` command above, so they are facts about the session tmux made
    # here and cannot have drifted onto a replacement.
    result = {"ok": True, "session": real, "asked": name,
              "renamedByTmux": real != name, "cwd": work_dir,
              "created": made_at, "instance": made_id, "server": made_server,
              # WHETHER THIS HOST HAS A REGISTRY AT ALL, said plainly rather than
              # inferred from `registry: unknown`, which also means an existing
              # file this could not read. The caller has to tell a host that
              # cannot register a lane from a host that failed to, because on the
              # first it must accept the lane and on the second it must not.
              "hostRegistry": registry}
    if status_note:
        result["statusRowNote"] = status_note
    if seat:
        # THE ACCOUNT THE LANE WAS MADE ON, said on the receipt, because since
        # 2026-09-29 Add Agent sends none and the host picks: the app records
        # what was used, never what it guessed (DIAGNOSIS.md 3.2).
        result["seatHome"] = seat
    if boot_command:
        # THE SESSION'S OWN COMMAND IS ITS BOOT, where there is no registry to
        # carry a verb and no heal path to exec one. `booted` has always meant
        # "this lane is running what it was meant to run", and on a client box
        # that is true the moment tmux starts it, with no second act.
        result["booted"] = True
    if seat_note:
        # Same contract as the booter note below: the lane is up, and what it
        # lacks is the estate's own account routing, which this host has no
        # router for. The app draws the seat as unverified and moves on.
        result["seatMissing"] = True
        result["seatNote"] = seat_note
    if problem:
        # Reported, not silent, and it reaches the operator as a fact about the
        # BOOTER rather than as a lane that failed: the session is up, and the
        # thing that is missing is the program this host would have booted it
        # with if it had a registry to write the verb into.
        result["bootMissing"] = True
        result["bootNote"] = f"{problem}, and there is no .lanes.conf here to carry one"
    result.update(folder)
    result.update(inbox_tree(real))
    # BEFORE THE BOOT, so the agent lane-heal starts below reads the rules on
    # its first turn rather than on its first restart.
    result.update(seed_rules(real))
    # THE FACE BEFORE THE ROW. DMUX's sweep adopts a registry lane by its face
    # file, and the boot below can take two minutes, so a face written after the
    # row would let a sweep in between adopt the lane under its bare name in a
    # default project. Best effort: a face that cannot be written never fails
    # the create, and the receipt says so.
    result.update(write_face(real, face))
    registration = register_created(real, seat, work_dir, boot_verb, held_token, made_id, model_pin)
    if registration.pop("creationTokenLost", False):
        return {"ok": False, "session": real,
                "detail": "the created session no longer carried this create token, so no registry rows were written"}
    result.update(registration)
    if result.get("ok") is False:
        return result
    if model_pin is not None and "modelPin" not in result:
        result.update(ok=False, bootFailed=True, detail="the lane could not be registered and pinned from the operator pick")
        return result
    if result.get("registry") == "registered":
        if not row_matches_create(real, work_dir, seat, boot_verb):
            result["ok"] = False
            result["registryMismatch"] = True
            result["detail"] = "the registered lane row did not match this create request"
            return result
        healed = run([LANE_HEAL, real, "--respawn"], timeout=HEAL_TIMEOUT,
                     env_extra={"RECOVERY_LOCK_WAIT_SECS": "10"})
        if not healed["ok"]:
            result["ok"] = False
            result["bootFailed"] = True
            result["detail"] = "the registered lane did not boot through the estate heal path"
            return result
        if not session_holds_token(made_id, held_token):
            result["ok"] = False
            result["bootFailed"] = True
            result["detail"] = "the host could not prove the created session after boot"
            return result
        result["booted"] = True
        # AFTER THE BOOT, because the tool measures the live pane lane-boot.sh
        # runs in and refuses a lane with no session. A refusal does not fail
        # the create, since the lane is up, but it is said on the receipt.
        result.update(boot_spec_row("add", real))
        result.update(estate_reconcile())
    return result


def write_model_pin(name, family):
    """Pin only this newly registered lane before its first estate boot."""
    directory = os.environ.get("LANE_MODEL_PIN_DIR", "/home/operator/.dmux/state/lane-model-pins")
    os.makedirs(directory, exist_ok=True)
    pin = os.path.join(directory, name)
    why = pin + ".why"
    for path in (pin, why):
        if os.path.lexists(path) and (os.path.islink(path) or not os.path.isfile(path)):
            raise OSError(f"refusing non-regular lane pin file: {path}")
    now = datetime.now(timezone.utc)
    fact = {"family": family, "at": now.isoformat().replace("+00:00", "Z"),
            "source": "Add Agent operator pick", "path": pin}
    if os.path.exists(pin):
        backup = pin + ".bak-" + now.strftime("%Y%m%dT%H%M%S.%fZ") + "-addagentpick"
        with open(pin, "rb") as source, open(backup, "xb") as destination:
            shutil.copyfileobj(source, destination)
            destination.flush()
            os.fsync(destination.fileno())
        fact["backup"] = backup
    staged = []
    try:
        for target, payload in ((pin, family + "\n"), (why, json.dumps(fact) + "\n")):
            fd, temporary = tempfile.mkstemp(prefix="." + name + ".", dir=directory)
            staged.append((temporary, target))
            with os.fdopen(fd, "w", encoding="utf-8") as output:
                output.write(payload)
                output.flush()
                os.fsync(output.fileno())
        for temporary, target in staged:
            os.replace(temporary, target)
    finally:
        for temporary, _ in staged:
            if os.path.exists(temporary):
                os.unlink(temporary)
    return fact


def session_holds_token(session_id, token):
    """Does this immutable session ID carry this exact session environment stamp?"""
    if not SESSION_ID.match(str(session_id or "")):
        return False
    shown = run(["tmux", "show-environment", "-t", session_id])
    return shown["ok"] and f"{CREATE_TOKEN_ENV}={token}" in shown["out"].splitlines()


def sessions_holding_token(token):
    """Find the one session stamped by this create, or refuse an incomplete read."""
    listed = run(["tmux", "list-sessions", "-F", "#{session_id}"])
    if not listed["ok"]:
        return [], first_line(listed["err"]) or "the host could not list its sessions"
    session_ids = [line.strip() for line in listed["out"].splitlines() if line.strip()]
    if any(not SESSION_ID.match(session_id) for session_id in session_ids):
        return [], "the host returned a session ID DMUX could not verify"
    matches = []
    for session_id in dict.fromkeys(session_ids):
        shown = run(["tmux", "show-environment", "-t", session_id])
        if not shown["ok"]:
            return [], "the host could not read every session token"
        if f"{CREATE_TOKEN_ENV}={token}" in shown["out"].splitlines():
            matches.append(session_id)
    if len(matches) > 1:
        return [], "more than one session carried this create token"
    return matches, ""


def atomically_revoke_unique_token(session_id, token):
    """Compare target stamp, prove token uniqueness, and kill in one tmux queue act."""
    # S: evaluates once per session. A matching session contributes its ID and
    # every nonmatch contributes an empty field, so exactly one match for this
    # target has the shape commas, this ID, commas. `#,` is tmux's escaped comma
    # inside a format argument. The target stamp is compared separately to make
    # the ownership condition explicit at the same instant as the kill.
    token_matches = (f"#{{S:#{{?#{{==:#{{E:{CREATE_TOKEN_ENV}}},{token}}},"
                     "#{session_id},}},}")
    exact_one = f"#{{m/r:^#,*{re.escape(session_id)}#,*$,{token_matches}}}"
    proof = f"#{{&&:#{{==:#{{E:{CREATE_TOKEN_ENV}}},{token}}},{exact_one}}}"
    return run(["tmux", "if-shell", "-t", session_id, "-F", proof,
                f"kill-session -t '{session_id}'", "run-shell 'exit 77'"])


def revoke(name, token):
    """Kill only the immutable session ID carrying this create's token."""
    held_token = str(token or "")
    if not CREATE_TOKEN.match(held_token):
        return {"ok": False, "revoked": False, "session": name,
                "detail": "revoke requires one valid creation token, so nothing was touched"}
    matches, problem = sessions_holding_token(held_token)
    if len(matches) != 1:
        return {"ok": False, "revoked": False, "tokenMismatch": not problem,
                "session": name,
                "detail": problem or "no session carried this create token, so nothing was touched"}
    session_id = matches[0]

    # HOLD BOTH REGISTRY WRITERS ACROSS THE KILL AND CLEANUP. A second DMUX
    # create may take the old name as soon as this exact ID is gone, but its rows
    # cannot be written until the canceled flow's rows are out. The replacement
    # is never selected by name, and its registry work lands after this lock.
    with manifest_lock(MANIFEST) as manifest_guard:
        if os.path.exists(MANIFEST) and not manifest_guard.ok:
            return {"ok": False, "revoked": False, "session": name,
                    "detail": manifest_guard.reason or "the manifest could not be locked"}
        with lock() as lane_guard:
            if os.path.exists(LANES_CONF) and not lane_guard.ok:
                return {"ok": False, "revoked": False, "session": name,
                        "detail": lane_guard.reason or "the lane registry could not be locked"}
            # RETIRE THE TOKEN ROWS BEFORE THE KILL. A live lane is the safe
            # result when either registry cannot be proved clean. Killing first
            # could leave a .lanes.conf row that heals the canceled lane later
            # while the app has already announced that it was removed.
            cleanup = deregister_token(held_token, locked=True)
            cleanup_problem = (cleanup.get("unregisteredNote")
                               or cleanup.get("undeclaredNote"))
            if cleanup_problem:
                result = {"ok": False, "revoked": False, "session": name,
                          "detail": "the host could not retire every stamped registry row, so the lane was kept"}
                result.update(cleanup)
                return result

            # The target stamp, uniqueness across every live session, and kill
            # are evaluated in one tmux command queue act. A restart, replacement
            # or duplicate that lands after the scan makes the format false.
            killed = atomically_revoke_unique_token(session_id, held_token)
            if not killed["ok"]:
                return {"ok": False, "revoked": False, "tokenMismatch": True,
                        "session": name,
                        "detail": "the host could not prove one matching stamped session at the kill, so the lane was kept"}
            result = {"ok": True, "revoked": True, "session": name}
            result.update(cleanup)
            result.update(remove_face(name))
            return result


def inbox_tree(name):
    """Make this lane's inbox directory. Best effort, reported like the rest.

    IT IS A DIRECTORY AND NOTHING ELSE. Nothing is written into it and nothing
    already in it is touched: a note is the lane's to write, through
    `answers-file.sh`, which judges the shape before it files. What this removes
    is the one thing a seat cannot do for itself on a stripped box, which is
    knowing that the tree is the tree.

    BEST EFFORT, exactly like the two registry writes above and for the same
    reason the header gives: not every server is the estate. A box that will not
    let this be made still gets its session, and the receipt says the inbox was
    not made rather than letting a lane believe it can reach him.
    """
    path = os.path.join(ANSWERS, name)
    try:
        os.makedirs(path, exist_ok=True)
        return {"inbox": True, "inboxPath": path}
    except OSError as error:
        return {"inbox": False,
                "inboxNote": f"the inbox tree could not be made here ({why(error)})"}


def seed_lane_folder(name, seat):
    """Give a new estate Claude lane its own config folder before its first boot.

    WHY (BACKLOG 35, 2026-09-25). lane-boot.sh exports HEADROOM_LANE_CONFIG_DIR
    only when `lane-config-dirs/<lane>` already exists, and the headroom
    supervisor then launches Claude with CLAUDE_CONFIG_DIR set to that folder
    and accepts a transcript only when it sits under that folder's `projects`
    (or the seat's). A lane Add Agent made had no folder, so it booted on the
    SHARED seat home, and the Scribe move of that morning measured the cost:
    moving it afterwards left the supervisor holding a transcript that "no
    longer exists" and supervision was lost. So the folder is made here, by the
    steward's own seeder, before the session and before any row.

    THE SEEDER IS THE STEWARD'S, never reimplemented: `lane-config-dir-seed.sh
    <lane> <seat home>`. It is told this script's folder root and rules file
    so one HOME seam still redirects the whole estate. The memory folder is
    made FIRST and empty, because the seeder copies the seat's whole memory
    when it finds none, and a seat's memory is every other lane's lessons (the
    Scribe rehearsal would have copied 196 files).

    FAIL CLOSED. On the estate a lane that boots on the shared home is the
    defect itself, so a missing seeder, a non zero exit, or a folder left
    without settings.json and .claude.json refuses the create, and a folder
    this call made is removed again so the next boot cannot pick a half one.

    Returns receipt keys; `laneFolderFailed` with a `detail` means refuse.
    A host without the rules tree (a client box) and a lane that already has
    a folder are left alone, and the receipt says which.
    """
    missing = [path for path in (RULES_FILE, LANE_CONFIG_DIRS) if not os.path.exists(path)]
    if missing:
        return {"laneFolderSeeded": False,
                "laneFolderNote": "this host has no estate rules tree ("
                                  + " and ".join(missing) + " missing), so no folder was seeded"}
    lane_dir = os.path.join(LANE_CONFIG_DIRS, name)
    if os.path.isdir(lane_dir):
        return {"laneFolderSeeded": False, "laneFolder": lane_dir,
                "laneFolderNote": f"{lane_dir} already exists, so it was kept as it is"}
    refused = {"laneFolderFailed": True, "laneFolderSeeded": False, "laneFolder": lane_dir}
    if not os.path.isfile(LANE_SEED_SCRIPT):
        return {**refused, "detail": f"the estate seeder {LANE_SEED_SCRIPT} is missing, so the "
                                     "lane would boot on the shared seat home; no lane was created"}
    existed = os.path.lexists(lane_dir)
    try:
        if not existed:
            os.makedirs(os.path.join(lane_dir, LANE_MEMORY_SUBDIR))
    except OSError as error:
        return {**refused, "detail": f"the lane's config folder could not be made ({why(error)}), "
                                     "so no lane was created"}
    seeded = run(["bash", LANE_SEED_SCRIPT, name, seat], timeout=60,
                 env_extra={"LANE_CONFIG_DIRS_ROOT": LANE_CONFIG_DIRS, "RULES_FILE": RULES_FILE})
    problem = ""
    if not seeded["ok"]:
        problem = (first_line(seeded["err"]) or first_line(seeded["out"])
                   or "the seeder exited non zero")
    else:
        absent = [f for f in ("settings.json", ".claude.json", "CLAUDE.md")
                  if not os.path.isfile(os.path.join(lane_dir, f))]
        if absent:
            problem = "the seeder exited 0 but left no " + " and no ".join(absent)
    if problem:
        if not existed:
            unseed_lane_folder(lane_dir)
        return {**refused, "detail": f"lane-config-dir-seed.sh {name} {seat} failed ({problem}), "
                                     "so the lane would boot on the shared seat home; no lane was created"}
    return {"laneFolderSeeded": True, "laneFolder": lane_dir}


def unseed_lane_folder(lane_dir):
    """Remove a folder `seed_lane_folder` made, for a lane that was not created.

    Only ever a direct child of LANE_CONFIG_DIRS, and never through a link:
    shutil.rmtree unlinks the seeder's `sessions` link rather than following it.
    """
    if os.path.dirname(os.path.normpath(lane_dir)) != os.path.normpath(LANE_CONFIG_DIRS) \
            or os.path.islink(lane_dir):
        return
    shutil.rmtree(lane_dir, ignore_errors=True)


def seed_rules(name):
    """Import the estate's rules into this lane's own config folder, when it has one.

    THE SHAPE IS THE STEWARD'S, byte for byte apart from the writer's name:
    `~/.dmux/bin/lane-config-dir-seed.sh` (its rules block, 2026-09-02) writes
    a head line naming the writer and the UTC stamp, a blank line, the one
    `@<rules file>` import, a blank line, and one sentence saying not to remove
    it. Proven there with two one turn probes on 2026-09-02, so the recipe is
    reused rather than reinvented, and the rules text itself is never copied:
    the estate owns that file and the CLI follows the import at load.

    WRITE WHEN ABSENT, NOTE WHEN PRESENT. A lane that has grown its own memory
    keeps its CLAUDE.md, and one that exists without the import is reported
    and left alone, exactly as the steward's script does. The write is an
    exclusive create (`x`), so two creates racing for one folder cannot rewrite
    each other's file either.

    NEVER MAKES THE FOLDER. Its existence is the estate's own signal that a lane
    has moved (crates/dmux-pty `LANE_CONFIG_DIR_ROOT`, lane-boot.sh:34), and a
    folder holding only a CLAUDE.md would boot the lane with no settings.json
    and no .claude.json. So a lane with no folder of its own seeds nothing and
    says so; the seat home's memory applies until the steward seeds a folder.
    On the estate an Add Agent Claude lane has one by now: `create` runs the
    steward's seeder first (`seed_lane_folder`, BACKLOG 35), so this reaches the
    no folder branch only for a codex lane or a lane with no seat.

    BEST EFFORT on a host that is not the estate: no rules file or no folder
    root means nothing is written and the receipt says which was missing,
    which is the header's contract for a client's own box.
    """
    missing = [path for path in (RULES_FILE, LANE_CONFIG_DIRS) if not os.path.exists(path)]
    if missing:
        return {"rulesSeeded": False,
                "rulesNote": "this host has no estate rules tree ("
                             + " and ".join(missing) + " missing), so nothing was seeded"}
    lane_dir = os.path.join(LANE_CONFIG_DIRS, name)
    if not os.path.isdir(lane_dir):
        return {"rulesSeeded": False,
                "rulesNote": f"{name} has no config folder under {LANE_CONFIG_DIRS}, so the "
                             "seat home's memory applies; the steward's lane-config-dir-seed.sh "
                             "makes one"}
    path = os.path.join(lane_dir, "CLAUDE.md")
    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    try:
        with open(path, "x", encoding="utf-8") as handle:
            handle.write(
                f"# Estate lane memory (lane folder, seeded {stamp} by lane-lifecycle.py)\n"
                f"\n@{RULES_FILE}\n\n"
                "The line above loads the estate's lane operating rules into every session "
                "launched on this lane folder, whatever its working folder. Do not remove it. "
                "Lane specific memory lives under projects/ and memory/ in this folder.\n")
        return {"rulesSeeded": True, "rulesFile": path}
    except FileExistsError:
        pass
    except OSError as error:
        return {"rulesSeeded": False, "rulesFile": path,
                "rulesNote": f"the rules import could not be written ({why(error)})"}
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            imported = f"@{RULES_FILE}" in handle.read()
    except OSError as error:
        return {"rulesSeeded": False, "rulesFile": path,
                "rulesNote": f"the existing CLAUDE.md could not be read ({why(error)})"}
    if imported:
        return {"rulesSeeded": False, "rulesPresent": True, "rulesFile": path}
    return {"rulesSeeded": False, "rulesPresent": False, "rulesFile": path,
            "rulesNote": f"{path} exists without the rules import; left alone, "
                         f"add '@{RULES_FILE}' by hand"}


# WHY A FOLDER CANNOT BE A LANE FOLDER, one short phrase per code. The code is
# what DMUX reads; the phrase is for a person reading a receipt on this host.
FOLDER_PROBLEMS = {
    "empty": "no folder was named",
    "notAbsolute": "it is not a full path",
    "dotSegment": "it walks out through ..",
    "unsafeCharacter": "it holds a character the lane registry cannot carry",
    "notAFolder": "something that is not a folder is already there",
    "outsideHome": "it is outside this host user's home folder",
    "macMount": "it is under the Mac mount, which is another machine",
    "makeFailed": "it could not be made",
}


def inside_home(real):
    """Is this RESOLVED path this host user's home, or inside it?"""
    home = os.path.realpath(os.path.expanduser("~"))
    return real == home or real.startswith(home.rstrip(os.sep) + os.sep)


def under_mac_mount(path):
    """Is this path the Mac mount, or inside it?"""
    return any(path == mount or path.startswith(mount + "/") for mount in MAC_MOUNTS)


def folder_verdict(path):
    """May this path be a lane's working folder here? `(verdict, path, problem)`.

    `ready`: a folder is there, and a create uses it as it always has.
    `make`: nothing is there yet, and `create --make-cwd` may make it.
    `refuse`: `problem` names why, from FOLDER_PROBLEMS.

    THE RULE FOR MAKING, every part of it held by the script tests
    (DIAGNOSIS.md 3.3, the steward's ruling of 2026-09-29 11:33Z):
      - absolute after a leading `~` expands, with no `..` segment,
      - safe for the registry row (`path_row_safe`),
      - nothing that is not a folder already at the path or on its way down,
      - inside this user's home AFTER LINKS RESOLVE, so a link that leaves home
        cannot carry a make out of it,
      - and not under the Mac mount, spelled or resolved.
    An existing folder is `ready` wherever it is, because a create has always
    accepted one; the rule is about what this script may MAKE.
    """
    raw = (path or "").strip()
    if not raw:
        return "refuse", raw, "empty"
    if raw == "~" or raw.startswith("~/"):
        raw = os.path.expanduser(raw)
    if not raw.startswith("/"):
        return "refuse", raw, "notAbsolute"
    if ".." in raw.split("/"):
        return "refuse", raw, "dotSegment"
    if not path_row_safe(raw):
        return "refuse", raw, "unsafeCharacter"
    norm = os.path.normpath(raw)
    if os.path.isdir(norm):
        return "ready", norm, ""
    if os.path.lexists(norm):
        return "refuse", norm, "notAFolder"
    if under_mac_mount(norm):
        return "refuse", norm, "macMount"
    # The nearest thing that is there on the way down, links included: a file
    # or a dangling link there means no folder can be made beneath it.
    probe, rest = norm, []
    while not os.path.lexists(probe):
        probe, leaf = os.path.dirname(probe), os.path.basename(probe)
        rest.append(leaf)
    if not os.path.isdir(probe):
        return "refuse", norm, "notAFolder"
    real = os.path.join(os.path.realpath(probe), *reversed(rest))
    if not inside_home(real):
        return "refuse", norm, "outsideHome"
    if under_mac_mount(real):
        return "refuse", norm, "macMount"
    return "make", norm, ""


def make_folder(norm):
    """Make `norm` and its missing parents. Returns what was made, top first.

    One `mkdir` per level rather than `makedirs`, so the list of what THIS call
    made is exact and the undo removes nothing that was already there. Checked
    again after the act, links resolved, so a race that swapped a parent for a
    link out of home is undone rather than used.
    """
    missing = []
    probe = norm
    while not os.path.lexists(probe):
        missing.append(probe)
        probe = os.path.dirname(probe)
    made = []
    try:
        for level in reversed(missing):
            os.mkdir(level)
            made.append(level)
        real = os.path.realpath(norm)
        if not os.path.isdir(real) or not inside_home(real) or under_mac_mount(real):
            raise OSError("the folder resolved outside this user's home after it was made")
    except OSError:
        unmake_folder(made)
        raise
    return made


def unmake_folder(made):
    """Remove what `make_folder` made, deepest first and only while empty.

    True when every folder it made is gone. A folder somebody has since put a
    file in is left standing, and so is every parent above it.
    """
    for level in reversed(made):
        try:
            os.rmdir(level)
        except OSError:
            return False
    return True


def folder(path, matches=()):
    """READ ONLY: may this be the lane folder, and which lanes already work in it?

    The Add Agent dialog asks this while it is open, so the line under its
    fields is true before the press (DIAGNOSIS.md 3.3). `lanes` names every
    running session whose registered folder or start folder is this folder or
    one of the `--match` folders, so the dialog can offer an agent that is
    already running for the project instead of starting a second one.
    """
    verdict, resolved, problem = folder_verdict(path)
    result = {"ok": True, "path": resolved, "state": verdict}
    if problem:
        result["problem"] = problem
    wanted = set()
    for candidate in [resolved, *matches]:
        candidate = (candidate or "").strip()
        if candidate == "~" or candidate.startswith("~/"):
            candidate = os.path.expanduser(candidate)
        if candidate.startswith("/") and ".." not in candidate.split("/"):
            wanted.add(os.path.realpath(os.path.normpath(candidate)))
    result["lanes"] = lanes_working_in(wanted)
    return result


def lanes_working_in(wanted):
    """Running sessions whose folder is one of `wanted`, as `{name, cwd}` rows."""
    if not wanted:
        return []
    listed = run(["tmux", "list-sessions", "-F", "#{session_name}\t#{session_path}"])
    if not listed["ok"]:
        return []
    registered = {}
    for line in read_rows(LANES_CONF) if os.path.exists(LANES_CONF) else []:
        columns = line.split("|")
        if len(columns) >= 2 and columns[0].strip() and columns[1].strip():
            registered.setdefault(columns[0].strip(), columns[1].strip())
    found = []
    for line in listed["out"].splitlines():
        session, _, started = line.partition("\t")
        session = session.strip()
        if not session:
            continue
        for place in (registered.get(session, ""), started.strip()):
            if not place.startswith("/"):
                continue
            real = os.path.realpath(os.path.normpath(place))
            if real in wanted:
                found.append({"name": session, "cwd": place})
                break
    return found


def make_folder_verb(path):
    """Make a project's server folder ahead of its first agent (Add Project).

    The same rule as `create --make-cwd`, and nothing else: no session, no row.
    A folder that is already there is `ready` and untouched.
    """
    verdict, resolved, problem = folder_verdict(path)
    if verdict == "refuse":
        return {"ok": False, "path": resolved, "state": verdict, "problem": problem,
                "detail": f"{resolved} cannot be a lane folder on this host "
                          f"({FOLDER_PROBLEMS.get(problem, problem)})"}
    if verdict == "ready":
        return {"ok": True, "path": resolved, "state": "ready", "made": False}
    try:
        make_folder(resolved)
    except OSError as error:
        return {"ok": False, "path": resolved, "state": "refuse", "problem": "makeFailed",
                "detail": f"{resolved} could not be made ({why(error)})"}
    return {"ok": True, "path": resolved, "state": "ready", "made": True}


def seat_home_for(seat, boot):
    """A seat given by NAME is that account's home folder here (gap 1).

    A path is returned as it was given, with a leading `~` expanded. A bare
    name is looked up under SEAT_HOMES as itself and then with its family
    prefix (`clienta` is `claude-clienta` for a Claude lane), and returned
    unchanged when no such folder exists, so the refusal below still names it.
    """
    if not seat:
        return seat
    if seat == "~" or seat.startswith("~/"):
        return os.path.expanduser(seat)
    if "/" in seat or not re.match(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$", seat):
        return seat
    family = "codex" if boot and "codex" in boot else "claude"
    for candidate in (seat, f"{family}-{seat}"):
        home = os.path.join(SEAT_HOMES, candidate)
        if os.path.isdir(home):
            return home
    return seat


def seat_held(name, seat):
    """Why the estate holds this seat for other work, or '' when it may be used.

    Asked only while the estate's live flag is set, which is exactly when
    lane-heal's own gate would refuse at the first boot. The tool's contract is
    read the way lane-heal reads it: exit 10 is held, and every other answer,
    a missing tool or an unreadable store included, allows the create.
    """
    if not (os.path.isfile(A3_LIVE_FLAG) and os.path.isfile(A3_TOOL)):
        return ""
    try:
        done = subprocess.run([sys.executable, A3_TOOL, "check", os.path.basename(seat.rstrip("/")),
                               "--lane", name], capture_output=True, text=True, timeout=10)
    except Exception:  # noqa: BLE001 - a gate that cannot answer allows, as lane-heal does
        return ""
    if done.returncode != 10:
        return ""
    return first_line(done.stdout) or "held"


def settle_lane_folder(lane_dir, work_dir):
    """Close the seed gaps the steward met making a lane by hand (2026-09-29).

    3. TRUST FOR THE WORKING FOLDER: the seeder trusts `~` only, and the first
       boot stopped at Claude Code's trust dialog for the client folder.
    4. THE AUTO MODE ANSWER: the first boot asked "Make auto mode your default
       permission mode?"; answering it by hand wrote `hasSeenAutoDefaultNudge`.
    5. THE WORK HOOK AND modelSettings every other lane carries, which a seat
       home's settings lack. The effort is the lane's own top level value.

    Best effort: each part that could not be written is named on the receipt,
    and nothing here refuses a lane the seeder already made whole.
    """
    report = {}
    claude_path = os.path.join(lane_dir, ".claude.json")
    try:
        state = read_json_object(claude_path)
        projects = state.get("projects")
        if not isinstance(projects, dict):
            projects = {}
            state["projects"] = projects
        entry = projects.get(work_dir)
        if not isinstance(entry, dict):
            entry = {}
            projects[work_dir] = entry
        entry["hasTrustDialogAccepted"] = True
        state.setdefault("hasSeenAutoDefaultNudge", True)
        write_json_object(claude_path, state)
        report["laneTrustSeeded"] = True
    except (OSError, ValueError) as error:
        report["laneTrustSeeded"] = False
        report["laneTrustNote"] = f"trust could not be seeded ({why(error)})"
    settings_path = os.path.join(lane_dir, "settings.json")
    try:
        settings = read_json_object(settings_path)
        added = []
        if os.path.isfile(SIDECAR_HOOK):
            hooks = settings.get("hooks")
            if not isinstance(hooks, dict):
                hooks = {}
                settings["hooks"] = hooks
            groups = hooks.get("PreToolUse")
            if not isinstance(groups, list):
                groups = []
                hooks["PreToolUse"] = groups
            carried = any("subagent-sidecar-hook.sh work" in str(entry.get("command", ""))
                          for group in groups if isinstance(group, dict)
                          for entry in (group.get("hooks") or []) if isinstance(entry, dict))
            if not carried:
                groups.append(json.loads(json.dumps(SIDECAR_GROUP)))
                added.append("sidecar hook")
        effort = settings.get("effortLevel")
        if isinstance(effort, str) and effort:
            models = settings.get("modelSettings")
            if not isinstance(models, dict):
                models = {}
                settings["modelSettings"] = models
            core = models.get(CORE_MODEL_ID)
            if not isinstance(core, dict):
                core = {}
                models[CORE_MODEL_ID] = core
            if "effortLevel" not in core:
                core["effortLevel"] = effort
                added.append("modelSettings")
        if added:
            write_json_object(settings_path, settings)
        report["laneSettingsSeeded"] = added
    except (OSError, ValueError) as error:
        report["laneSettingsNote"] = f"settings could not be completed ({why(error)})"
    return report


def read_json_object(path):
    """One JSON object from a file, or ValueError."""
    with open(path, encoding="utf-8") as handle:
        value = json.load(handle)
    if not isinstance(value, dict):
        raise ValueError(f"{path} does not hold a JSON object")
    return value


def write_json_object(path, value):
    """Replace a JSON file atomically, keeping its mode."""
    mode = os.stat(path).st_mode & 0o777 if os.path.exists(path) else 0o600
    fd, temporary = tempfile.mkstemp(prefix="." + os.path.basename(path) + ".",
                                     dir=os.path.dirname(path))
    try:
        os.chmod(temporary, mode)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(value, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def resolve_boot(boot):
    """The optional boot verb, resolved against THIS host. `(verb, problem)`.

    COLUMN 5 OF `.lanes.conf` IS AN OPTIONAL BOOT VERB (lane-heal.sh:209-232,
    added by the steward on 2026-08-12). lane-heal execs it with
    `LANE_SEAT=<column 3>`, and a codex booter reads LANE_SEAT as its
    CODEX_HOME. Absent or "-" is the historical path, `lane-boot.sh`, WHICH
    BOOTS CLAUDE.

    That is the whole of R14-P1-1. The dialog let an operator pick a Codex home,
    drew `RUNTIME Codex`, wrote a four-field row, and the lane came up as Claude
    Code wearing the Codex seat's name - `cut -f5` on a four-field line is the
    empty string, so the estate's own heal path had no way to know otherwise.

    RESOLVED HERE, NOT TRUSTED FROM THE CALLER, for two reasons that are both
    about the far side. `~` does not expand inside the single quotes the remote
    command uses, so a tilde path would be written into the registry literally
    and lane-heal would exec something that does not resolve. And a column 5
    pointing at nothing is a lane that never comes back, which is the failure
    this column exists to prevent.

    IT STATES THE PROBLEM AND DECIDES NOTHING. What an unusable verb COSTS is
    not the same on every server, so the consequence is `create`'s to choose:
    a refusal where there is a column 5 to spoil, a note where there is not.
    This function used to end its own sentence with "so no lane was created",
    which was a claim about a branch it cannot see - and false on the host the
    header's best-effort contract is written for.

    WHAT MAKES A VERB WRITABLE is `row_safe`, word by word, and its reasons live
    beside it: the row is one pipe-delimited line, and lane-heal runs column 5
    through a shell that does not quote it.
    """
    if not boot or not boot.strip() or boot.strip() == "-":
        return "", ""
    # EVERY WORD OF IT HAS TO SURVIVE THE ROW AND THE ROW'S READER, and that is
    # asked FIRST, before the file is looked for. The split here is the same
    # split lane-heal gets for free from `sh -c`, so the words are the words;
    # each is checked against `row_safe`, which is where the pipe and the newline
    # rule now lives with its reasons beside it. Asked in the other order, a verb
    # like `~/bin/thing|extra` comes back as "not an executable", which is true
    # of that whole string and tells the operator to go looking for a file
    # instead of at the pipe.
    parts = boot.split()
    program = os.path.expanduser(parts[0])
    verb = [program] + parts[1:]
    unsafe = [word for word in verb if not row_safe(word)]
    if unsafe:
        return "", (f"a boot verb containing {unsafe[0]!r} is not one this can write into a "
                    "row: the row is one pipe-delimited line and lane-heal runs column 5 "
                    "through a shell without quoting it")
    # A BARE NAME IS A NAME, NOT A PATH, AND IT STILL HAS TO RESOLVE.
    #
    # This asked `isfile` of the first word and nothing else, so `online` could
    # never resolve however well it was installed: only a path with a slash in
    # it ever answered. Measured on the Acme box, 2026-09-03, and it is
    # what cost the operator the whole morning. `~/.local/bin/online` was there, mode
    # 755, and the create still said "online is not an executable boot verb on
    # this host", the boot was reported missing, the app tried to undo its own
    # create, could not prove ownership, and left a bare shell behind. Three
    # sessions on that box, one per press, and no agent in his app.
    #
    # A NON INTERACTIVE SSH CARRIES A SHORTER PATH THAN A LOGIN SHELL, which is
    # the other half: `~/.local/bin` is on the box's login PATH and not on the
    # one this process inherits, so `which online` finds nothing here and does
    # find it when the operator types it. Both are true at once, so the lookup
    # asks PATH first and then the two directories a login shell would have
    # added, in the order a login shell adds them.
    #
    # THE RESOLVED PATH IS WHAT GETS WRITTEN AND RUN, never the bare word, for
    # the reason this function already gives about the tilde: column 5 and the
    # session command are both read by a shell that will not go looking.
    if "/" not in parts[0]:
        found = shutil.which(program)
        if not found:
            for home_bin in (".local/bin", "bin"):
                candidate = os.path.join(os.path.expanduser("~"), home_bin, program)
                if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
                    found = candidate
                    break
        if found:
            program = found
            verb = [program] + parts[1:]
            unsafe = [word for word in verb if not row_safe(word)]
            if unsafe:
                return "", (f"a boot verb resolving to {program!r} is not one this can write "
                            "into a row: the row is one pipe-delimited line and lane-heal runs "
                            "column 5 through a shell without quoting it")
    if not (os.path.isfile(program) and os.access(program, os.X_OK)):
        return "", f"{parts[0]} is not an executable boot verb on this host"
    return " ".join(verb), ""


def destroy(name, expected=None, instance=None, server=None):
    """Kill the session and remove only the rows DMUX owns.

    A NAME IS NOT AN IDENTITY, and the CLAIM is what closes the gap. A lane can
    die and come back under the same name in somebody else's hands: lane-heal
    respawns a registered lane, and a person can type `tmux new-session`. The
    session that answers to the name afterwards is a DIFFERENT SESSION, and the
    three facts on this host that say so are `#{session_id}`,
    `#{session_created}` and the server's `#{pid}` ({@link session_instance} says
    why it takes all three, and what is left over after them). So the caller sends
    the triple for the session it created, and a mismatch is refused whole: not
    killed, and not deregistered either, because removing the rows of a lane
    somebody else is now running would take away the healing of a live lane on
    the way out.

    THE COMPARISON AND THE KILL ARE ONE ACT, INSIDE THE TMUX SERVER. They used to
    be four subprocesses (`has-session`, `display-message`, `has-session` again,
    `kill-session`), which is a check and a kill with three windows between them:
    the owned session can die and a stranger's can appear under the same name
    after the stamp is read and before the kill lands, and the widest window of
    all opened when the FIRST existence check came back false, because the kill
    that followed compared nothing at all. `tmux if-shell -F` evaluates the
    format and runs the command in one pass of the server's own command queue,
    so nothing of ours can interleave between them. Measured on a private socket
    2026-08-17: with the claim matching, the session is gone; with the claim
    changed by one digit against a live session of the same name, the session
    survives.

    AND THE ACT REPORTS ITSELF, so what is written to the registry follows the
    branch tmux actually took (round 4, 2026-08-17). "Not killed, and not
    deregistered either" was a promise this docstring made and a later read broke:
    the outcome was inferred from a second `session_exists`, so a claim that LOST
    against a foreign session which then exited on its own was reported `ok: true`
    and DEREGISTERED, stripping the healing rows off the lane this verb had just
    refused to touch. Each branch of the `if-shell` now announces itself and the
    announcement is the only thing consulted.

    THAT IS ALSO WHY THIS SIDE HOLDS THE CHECK AT ALL. A caller that read
    `status`, compared the triple itself and then asked for a kill would be acting
    on a fact already older than the request it sends by a whole ssh round trip.

    WITHOUT A CLAIM this behaves exactly as it always did: an exact-target kill
    by NAME. DMUX no longer reaches that branch, because a seat holding no stored
    instance reads as ADOPTED at the destroy boundary (`lanes.destroyClaim`), so
    what is left here is the hand run and the estate's own scripts, where the
    operator is the one asserting the name is theirs.
    """
    claim = None
    if expected is not None or instance is not None or server is not None:
        stamp = str(expected).strip() if expected is not None else ""
        handle = str(instance).strip() if instance is not None else ""
        held = str(server).strip() if server is not None else ""
        if not stamp.isdigit() or not SESSION_ID.match(handle) or not SERVER_PID.match(held):
            # REFUSED RATHER THAN SOFTENED. A partial claim, or one carrying a
            # character that would rewrite the tmux format it is interpolated
            # into, cannot be compared; falling back to the name-level kill here
            # would turn an unreadable claim into a licence to kill a stranger,
            # which is the exact direction this verb refuses to guess in.
            #
            # A TWO-MEMBER CLAIM IS A PARTIAL CLAIM NOW (round 4). Callers that
            # stored an id and a stamp before the server pid existed are refused
            # here rather than compared on two thirds of an identity, which is
            # the same migration trade round 3 made and states in 14.14.4: a
            # wrong NO costs the operator one command, a wrong YES costs somebody
            # a running agent.
            return {"ok": False, "session": name, "expected": stamp or None,
                    "expectedInstance": handle or None, "expectedServer": held or None,
                    "detail": "an ownership claim is a session id, a created stamp and the "
                              "tmux server's pid together (for example --instance '$7' "
                              "--created 1786955371 --server 1567064), and this one cannot "
                              "be compared, so nothing was touched"}
        claim = (handle, stamp, held)

    if claim is not None:
        # THE ONE ACT, AND IT REPORTS ITS OWN OUTCOME. `#{==:}` four times under
        # `#{&&:}`, evaluated against the session the target names, with the kill
        # as the true branch. Each branch announces itself through
        # `display-message -p`, which reaches THIS process's stdout, so what comes
        # back is the tmux server's own account of the branch it took.
        #
        # WHY THE ANNOUNCEMENT EXISTS (round 4, 2026-08-17). The outcome used to
        # be inferred afterwards by asking `session_exists(name)` again: nothing
        # answering to the name was read as "the kill landed", so a claim that
        # LOST against a foreign session which then exited on its own was reported
        # as `ok: true` and DEREGISTERED the lane, taking the healing rows off a
        # lane this verb had just refused to touch. A separate read cannot answer
        # a question about a branch it did not watch. This one can, and 14.14.3's
        # "only ever REPORTING" is true of it because the report IS the act's.
        #
        # THE NAME IS COMPARED TOO, and it is not redundant. A `-t` that resolves
        # to nothing does not fail: tmux evaluates the format in a DEFAULT context
        # instead, so `#{session_id}` would be some other session's. Requiring
        # `#{session_name}` to equal the asked name makes the else branch's own
        # report say which session it was looking at, which is how a missing
        # target is told from a losing comparison below.
        fmt = (f"#{{&&:#{{==:#{{session_name}},{name}}},"
               f"#{{&&:#{{==:#{{session_id}},{claim[0]}}},"
               f"#{{&&:#{{==:#{{session_created}},{claim[1]}}},"
               f"#{{==:#{{pid}},{claim[2]}}}}}}}}}")
        acted = run(["tmux", "if-shell", "-t", f"={name}:", "-F", fmt,
                     f"display-message -p '{KILLED_MARK}' ; kill-session -t '={name}:'",
                     f"display-message -p '{KEPT_MARK} #{{session_name}} #{{session_id}} "
                     f"#{{session_created}} #{{pid}}'"])
        said = [line for line in acted["out"].splitlines() if line.startswith((KILLED_MARK, KEPT_MARK))]
        report = said[0] if said else ""

        if report.startswith(KILLED_MARK):
            # THE KILL RAN. Said by the server, in the same command that ran it,
            # before anything else could touch the name.
            result = {"ok": True, "session": name, "wasRunning": True,
                      "created": claim[1], "instance": claim[0], "server": claim[2]}
            result.update(deregister(name))
            return result

        if report.startswith(KEPT_MARK):
            # SPLIT FROM THE RIGHT, for `containers`' reason: the NAME is the
            # member that may hold a space and the three identity members are the
            # ones that may not.
            said_of = report[len(KEPT_MARK):].strip().rsplit(" ", 3)
            now_id, now_at, now_server = read_identity(said_of[1:4])
            if said_of[0:1] != [name]:
                # THE TARGET RESOLVED TO NOTHING, so the format ran against
                # whatever session was current and the name it reports is not the
                # one asked about. Nothing of this name is running, which is the
                # idempotent case below rather than a refusal: a seat whose lane
                # already died must still be deletable.
                result = {"ok": True, "session": name, "wasRunning": False,
                          "detail": "no such session; nothing to kill"}
                result.update(deregister(name))
                return result
            # THE COMPARISON LOST, and the identity in the refusal is the one the
            # server saw AT THE COMPARISON rather than one read back afterwards.
            # Not killed and NOT DEREGISTERED, because removing the rows of a lane
            # somebody else is now running would take away its healing.
            return {"ok": False, "session": name, "rebuilt": True,
                    "created": now_at, "instance": now_id, "server": now_server,
                    "expected": claim[1], "expectedInstance": claim[0],
                    "expectedServer": claim[2],
                    "detail": rebuilt_detail(name, now_id, now_at, now_server, claim)}

        # THE HOST SAID NOTHING THIS COULD READ. No branch was reported, so no
        # branch is claimed: this is blindness, not an absence, and it does not
        # deregister.
        #
        # AND IT IS A DELIBERATE STEP BACK FROM WHAT THIS USED TO DO. The claimed
        # path used to ask `session_exists`, which answers False for a tmux server
        # that is down, a tmux binary that is missing and a session that is gone
        # alike, and then deregistered on all three. What that costs now is a lane
        # host whose tmux server is entirely down: its `.lanes.conf` rows are left
        # for a hand rather than removed on a receipt nobody read. What it buys is
        # that no row is ever removed on the strength of a question this verb did
        # not get an answer to. The caller announces the failure and still removes
        # the seat, so the operator is told rather than left holding it.
        return {"ok": False, "session": name,
                "expected": claim[1], "expectedInstance": claim[0],
                "expectedServer": claim[2],
                "detail": first_line(acted["err"])
                          or "this host did not say which branch its kill took, so "
                             "nothing is claimed about the session and no rows were removed"}

    if not session_exists(name):
        # Idempotent on purpose: a seat whose session already died must still be
        # deletable, and the operator should not have to care which happened.
        result = {"ok": True, "session": name, "wasRunning": False,
                  "detail": "no such session; nothing to kill"}
        result.update(deregister(name))
        return result

    # `=<name>` IS AN EXACT TARGET AND A BARE NAME IS A PREFIX. Measured
    # 2026-08-16 on a private socket: with only `alpha-two` alive,
    # `tmux kill-session -t alpha` succeeded and killed it. `session_exists`
    # above already asks the exact question, so the check and the kill used to
    # be asking two different ones: if the exact session dies in between, the
    # kill prefix-matches a sibling and this reports `wasRunning: true` for a
    # session DMUX never owned. `lane-heal.sh` carries the same hazard in a
    # comment of its own ("`tmux has-session -t sal` really does resolve
    # `sales`").
    killed = run(["tmux", "kill-session", "-t", f"={name}"])
    if not killed["ok"]:
        return {"ok": False, "session": name,
                "detail": first_line(killed["err"]) or "tmux refused to kill the session"}
    result = {"ok": True, "session": name, "wasRunning": True}
    result.update(deregister(name))
    return result


def rebuilt_detail(name, live_id, live_at, live_server, claim):
    """The refusal sentence an OPERATOR reads, in two shapes rather than one.

    `deleteSeat` renders this verbatim under DELETE SEAT, so Python's own words
    reach a human here. It used to be one f-string with the live stamp
    interpolated, and a host that would not say which session it was rendered as
    "was created at None", which is a language's null told to somebody who does
    not have that language. The two answers are different facts and they are two
    sentences now: a host that will not say, and a session that says something
    else.
    """
    if live_id is None and live_at is None and live_server is None:
        return (f"something is running as {name!r} and this host would not say which session "
                "it is, so nothing was touched")
    return (f"the session running as {name!r} is {live_id or 'an unnamed instance'} created at "
            f"{live_at if live_at is not None else 'a moment it would not state'} "
            f"under tmux server {live_server or 'it would not name'}, not "
            f"{claim[0]} created at {claim[1]} under server {claim[2]}, so it is not the "
            "session this asked to close and nothing was touched")


def status(name):
    """The point probe. Reads three files, writes none of them.

    A REGISTRY THIS COULD NOT READ IS NOT A LANE THAT IS NOT REGISTERED, and
    `declared` and `registered` cannot say the difference: `read_rows` answers []
    for an absent registry, an unreadable one and an empty one alike, so all
    three arrive here as `false`. Silence read as absence is the one thing the
    presence design forbids by name, and the consequence is a real one: the GONE
    panel offers BRING UP for a registered seat and RECREATE for an unregistered
    one, so a permissions problem on `.lanes.conf` turns a repair into a new lane.

    SO REGISTRY IS ITS OWN THREE-WORD FACT. `registered` means a readable row,
    `unregistered` means a readable miss, and `unknown` means the registry is
    absent or unreadable. The lifecycle reader carries that fact to the panel,
    which offers no repair that assumes a missing row when the fact is unknown.
    """
    running = session_exists(name)
    registry = lane_registry_fact(name)
    report = {"ok": True, "session": name, "running": running,
              "declared": has_manifest_row(name), "registered": registry == "registered",
              "registry": registry}
    # AND WHICH SESSION IT IS, when there is one. `created` is the moment tmux
    # made this session, `instance` is tmux's own handle for it and `server` is
    # the pid of the tmux server that issued both, so a caller holding the triple
    # for the lane IT created can see that the name now answers for a different
    # session. Each is absent when nothing is running and absent when tmux would
    # not say, because none of them is a claim.
    if running:
        live_id, live_at, live_server = session_instance(name)
        if live_at is not None:
            report["created"] = live_at
        if live_id is not None:
            report["instance"] = live_id
        if live_server is not None:
            report["server"] = live_server
    blind = [os.path.basename(path) for path in (MANIFEST, LANES_CONF)
             if os.path.exists(path) and read_lines(path) is None]
    if blind:
        report["registryUnreadable"] = blind
    return report


def containers():
    """Every session `online` would treat as a container, in tmux's order.

    `None` AND `[]` ARE DIFFERENT ANSWERS and the caller acts on the difference:
    a tmux that will not answer is not an estate with no sessions. The first is
    reported as a refusal and the second as an honest empty set, which is the
    receipt law this app is built on applied to the only listing this verb has.
    """
    listed = run(["tmux", "ls", "-F", "#{session_name} #{session_attached}"])
    if not listed["ok"]:
        return None
    rows = [r for r in listed["out"].splitlines() if r.strip()]
    # SPLIT FROM THE RIGHT, because the NAME is the part that may hold a space
    # and the attached flag is the part that may not. `#{session_name} #{session_
    # attached}` over a session tmux accepted as `house ops` prints
    # `house ops 0`, and splitting from the left called that lane `house`:
    # a name no session answers to, offered as something to attach. DMUX will not
    # CREATE such a name (SAFE_NAME) and cannot interpolate one into a remote
    # command, but this verb has to report what is really there rather than a
    # truncation of it, or `ops` resolves to nothing and a duplicate is created
    # beside the lane it should have found.
    return [r.rsplit(" ", 1)[0] for r in rows if not LEGACY_ROW.match(r)]


def resolve(name):
    """WHICH SESSION `online <name>` WOULD ATTACH, minus the estate's tail.

    THE RULE, and the two stages it deliberately does NOT take. `online`'s own
    resolve() (online:75-95) is: "Exact name, else unique case-insensitive
    substring, else the name normalized to lowercase-with-dashes, else its
    tokens one at a time (HOUSE.SALES: "house-sales" -> miss, "house"
    -> miss, "sales" -> sales)." The last two stages are a CMUX TAB NAME
    convenience for a human typing a tab title once, and they are a foot-gun for
    a seat, whose launch line is stored and re-run for months: the operator's own example
    is `online Stark Digital-sales`, which the token stage answers with `stark-sales`
    and which he ruled must CREATE (SEAT-LIFECYCLE 14.1). So this stops after the
    substring stage, and a miss is an ANSWER rather than a failure.

    EXACT IS `=`, because a bare tmux target is a PREFIX: `destroy` in this file
    carries the measurement (`kill-session -t alpha` killed `alpha-two`). The
    exact stage does not consult the legacy filter, exactly as online:80 does
    not, because this must resolve to what `online` would really attach.

    READ ONLY. `tmux ls`, `tmux has-session`, and two registry reads. It creates
    nothing, kills nothing, declares nothing and registers nothing, and no caller
    may treat its answer as proof that a session is present: that is `status`'s
    job and the two arrive through different verbs on purpose.
    """
    names = containers()
    if names is None:
        return {"ok": False, "typed": name,
                "detail": "tmux would not list sessions on this host"}
    report = {"ok": True, "typed": name, "resolved": None,
              "how": "none", "candidates": []}
    if session_exists(name):
        report.update({"resolved": name, "how": "exact"})
        return with_registry(report)
    # `online`'s own second stage, spelled in Python: `grep -iF -- "$1"` over the
    # container names, which is a case-insensitive FIXED-STRING match of the
    # WHOLE typed name against each whole name. Exactly one hit is the answer.
    needle = name.lower()
    hits = [n for n in names if needle in n.lower()]
    report["candidates"] = hits
    if len(hits) == 1:
        report.update({"resolved": hits[0], "how": "substring"})
        return with_registry(report)
    if len(hits) > 1:
        report["how"] = "several"
    return report


def with_registry(report):
    """What the two registries say about the session that was RESOLVED.

    Only ever asked about a resolved name, and carried the way `status` carries
    it, `registryUnreadable` included: a registry that could not be read is not a
    lane that is not registered, and a surface picks a repair off that difference.
    """
    resolved = report["resolved"]
    registry = lane_registry_fact(resolved)
    report["registered"] = registry == "registered"
    report["registry"] = registry
    report["declared"] = has_manifest_row(resolved)
    blind = [os.path.basename(path) for path in (MANIFEST, LANES_CONF)
             if os.path.exists(path) and read_lines(path) is None]
    if blind:
        report["registryUnreadable"] = blind
    return report


# ---------- the estate registry ----------

def register_created(name, seat, cwd, boot, token, session_id, model_pin=None):
    """Fence token proof and both registry writes against the matching revoke."""
    with manifest_lock(MANIFEST) as manifest_guard:
        if os.path.exists(MANIFEST) and not manifest_guard.ok:
            return {"declared": False, "registered": False,
                    "declaredNote": f"the manifest could not be written ({manifest_guard.reason})",
                    "registeredNote": "registration waited for the same composite fence"}
        with lock() as lane_guard:
            if os.path.exists(LANES_CONF) and not lane_guard.ok:
                return {"declared": False, "registered": False,
                        "declaredNote": "declaration waited for the same composite fence",
                        "registeredNote": lane_guard.reason}
            # Revoke takes these locks before its atomic tmux act. Whichever
            # side gets the fence first completes both halves before the other:
            # register then revoke cleans, or revoke then this proof refuses.
            if not session_holds_token(session_id, token):
                return {"creationTokenLost": True}
            receipt = register(name, seat, cwd, boot, token=token, locked=True)
            if model_pin is not None and receipt.get("registry") == "registered":
                if not row_matches_create(name, cwd, seat, boot):
                    receipt.update(ok=False, registryMismatch=True, detail="the lane row changed before pinning")
                    return receipt
                try:
                    receipt["modelPin"] = write_model_pin(name, model_pin)
                except OSError as error:
                    receipt.update(ok=False, bootFailed=True, detail=f"the model pin could not be written: {error}")
            return receipt


def register(name, seat, cwd, boot="", token=None, locked=False):
    """Declare and register. Best effort, reported honestly per registry.

    EVERY FALSE HERE CARRIES ITS REASON, and that is the whole shape of this
    function. `registered: false` with nothing beside it is what an unreadable
    registry used to answer, and the surface drew it as "NOT registered, so it
    will not come back on its own" - the client-box sentence, over an estate
    server whose registry was sitting right there and could not be read. The two
    are different facts and the operator can only act on one of them.

    THE TWO HALVES ARE GUARDED SEPARATELY because they fail separately: a
    manifest that cannot be written says nothing about `.lanes.conf`, and a
    report that collapsed both into one exception handler would report a
    declaration that DID happen as one that did not.
    """
    report = {}
    try:
        if os.path.exists(MANIFEST):
            report["declared"] = add_manifest_row(name, token=token, locked=locked)
            if not report["declared"]:
                report["declaredNote"] = ("the tmux manifest is there but could not be written, "
                                          "so nothing declares this session to the estate")
        else:
            report["declared"] = False
            # NOT "nothing reaps undeclared sessions here either", which was the
            # old wording and is a claim about the OTHER host: see the header,
            # nothing reaps by the manifest on the estate either. What a missing
            # manifest actually means is that there is no desk check to fail.
            report["declaredNote"] = ("no tmux manifest on this server, so there is no desk "
                                      "check for this session to fail here")
    except Exception as error:
        report["declared"] = False
        report["declaredNote"] = f"the tmux manifest could not be written here ({why(error)})"

    try:
        report.update(lane_registration(name, seat, cwd, boot, token=token, locked=locked))
    except Exception as error:
        report["registered"] = False
        report["registry"] = lane_registry_fact(name)
        report["registeredNote"] = f"the estate registry could not be written here ({why(error)})"
    return report


def routed_seat_home(boot):
    """The seat home for a lane registered without a pick: none.

    `(home, why_not)`: exactly one is truthy. An agent runs on the account a
    person picked for it; this script never chooses one by what it has left.
    """
    return "", "no account was picked for this agent"


def lane_registration(name, seat, cwd, boot, token=None, locked=False):
    """The `.lanes.conf` half of `register`, and every way it can decline.

    THE VALUES ARE CHECKED BEFORE THE ROW IS WRITTEN, not after. The row is one
    pipe-delimited line, and lane-heal shell-quotes cwd and seat before use.
    A cwd this cannot write is a lane that stays UNREGISTERED with the reason on
    the receipt, NOT a refused create: nothing unsafe reaches a file, the session
    is real, and the operator keeps a lane they can attach to. That is a
    different answer from the boot verb's, deliberately, because the costs
    differ: an unusable column 5 is a program lane-heal WILL exec, while an
    unwritten row is only a lane that does not heal itself, which is exactly
    what every client-box lane already is.
    """
    if not os.path.exists(LANES_CONF):
        return {"registered": False,
                "registry": "unknown",
                "registeredNote": "no .lanes.conf on this server; the lane cannot self-heal here"}
    if not seat:
        # A LANE WITH NO PICKED SEAT IS ROUTED, NOT DECLINED (the operator, 2026-08-29:
        # "It should be auto-registered upon creation so I can actually and
        # immediately go into Claude... I want to create a sales lane in a new
        # client folder and set it to Claude and then it's ready"). A new
        # sales lane came up unregistered on exactly this branch, so
        # `online` had nothing to boot and the folder held a bare shell. The
        # router is the estate's one answer for "which seat", the same answer
        # every chat turn without a pick already takes, and the steward owns
        # rotating the row later exactly as it owns every other row.
        seat, why_not = routed_seat_home(boot)
        if not seat:
            return {"registered": False,
                    "registry": lane_registry_fact(name),
                    "registeredNote": ("no seat home given and the router could not pick one "
                                       f"({why_not}), so the lane was not registered "
                                       "and will not self-heal")}
    if not os.path.isdir(seat):
        return {"registered": False,
                "registry": lane_registry_fact(name),
                "registeredNote": (f"{seat} is not a directory on this host, so the lane was not "
                                   "registered and will not self-heal")}
    for label, value in (("seat home", seat), ("working directory", cwd)):
        if not path_row_safe(value):
            return {"registered": False,
                    "registry": lane_registry_fact(name),
                    "registeredNote": (f"the {label} {value!r} cannot be written into a registry "
                                       "row, so the lane was not registered")}
    wrote, problem = add_lane_row(name, cwd, seat, boot, token=token, locked=locked)
    return row_receipt(name, boot, wrote, cwd, seat, problem)


def deregister(name, locked=False):
    """Take DMUX's rows out of both registries, and say why when one stays.

    A BARE `false` IS TWO DIFFERENT FACTS and only one of them is fine. "There
    was nothing of ours to remove" is the ordinary answer for a lane DMUX never
    created; "our rows are still in there" is a registry DMUX has just told the
    operator it tidied. Both used to print the same word.
    """
    report = {}
    for key, path in (("undeclared", MANIFEST), ("unregistered", LANES_CONF)):
        if not os.path.exists(path):
            report[key] = False
            continue
        try:
            removed, problem = remove_rows(path, name, locked=locked)
        except Exception as error:
            removed, problem = False, why(error)
        report[key] = removed
        if problem:
            report[f"{key}Note"] = f"{os.path.basename(path)}: {problem}"
    # AND WHETHER THE LANE IS STILL IN THERE, which is not the same question as
    # whether OUR rows came out. A row for this name that DMUX did not write is
    # left alone on purpose (R14-P1-2) and the seat is gone from the UI, so
    # `online <lane>` still heals a lane the operator just deleted and nothing
    # said so.
    #
    # IT DOES NOT SAY WHOSE ROW IT IS, and it used to: "a row is still there and
    # is not one DMUX wrote, so it was left alone" was measured false in both
    # clauses on 2026-08-16. A person's row inserted INSIDE our block stops the
    # walk, so what is left over is OUR OWN rows (the manifest construction
    # leaves four of five that way), and the sentence told the operator they were
    # somebody else's. Nothing in a file can say who wrote a row; what this can
    # say is where the removal stopped, which is the fact that predicts what is
    # left.
    for key, path, exists in (("undeclared", MANIFEST, has_manifest_row),
                              ("unregistered", LANES_CONF, has_lane_row)):
        if os.path.exists(path) and exists(name):
            report[f"{key}Note"] = (
                f"{os.path.basename(path)}: a row for {name} is still there. This removes its "
                "own block and stops at the first line that is not a row it writes, so what "
                "is left is a row somebody else wrote, or a row of ours that was sitting "
                "after one"
                if f"{key}Note" not in report else report[f"{key}Note"])

    # WHAT A HALF DESTROY LEAVES, SAID OUT LOUD. The manifest has no estate lock
    # and `.lanes.conf` has one, so a lock held by the steward stops the registry
    # half and never the declaration half. That ordering is deliberate and it is
    # pinned by a test; the consequence of it was written down nowhere. What the
    # operator is left with is a lane they deleted that `online <lane>` still
    # heals, into a session nothing declares.
    if report.get("undeclared") and not report.get("unregistered") and has_lane_row(name):
        report["partialNote"] = (
            f"{name} is no longer declared and is still registered, so `online {name}` will "
            "still heal it and what it heals will be undeclared until the row goes")
    # THE RESTART ROW GOES ONLY WITH THE LANE. While a row for this name is still
    # in .lanes.conf (somebody else's, or ours behind it), the lane can still be
    # healed, and taking its restart row would leave it held when it dies.
    if os.path.exists(LANES_CONF) and has_lane_row(name):
        report["bootSpecRemove"] = "kept"
    else:
        report.update(boot_spec_row("remove", name))
    # AND THE FACE GOES ONLY WITH THE LANE, on the same rule: a lane a person
    # still registers keeps the face DMUX shows it by.
    report.update(remove_face(name))
    return report


# ---------- the lane's face ----------

def face_asked(argv):
    """The three face flags as given, each None when absent."""
    return {"display": opt(argv, "--display"), "glyph": opt(argv, "--glyph"),
            "project": opt(argv, "--project")}


def face_values(name, face):
    """What a face file carries for this ask, and a note for what was dropped.

    The display is prose a person reads, so it is CLEANED rather than refused:
    control characters become spaces, runs of space become one, and it is cut
    at FACE_DISPLAY_MAX. Blank is the lane's own name. A glyph and a project are
    names DMUX looks up, so one of another shape is dropped and said."""
    display = re.sub(r"[\x00-\x1f\x7f]", " ", str(face.get("display") or ""))
    display = re.sub(r"\s+", " ", display).strip()[:FACE_DISPLAY_MAX].strip() or name
    notes = []
    glyph = str(face.get("glyph") or "").strip().lower() or None
    if glyph is not None and not FACE_GLYPH.match(glyph):
        notes.append(f"the glyph {glyph!r} is not a face name, so the face carries none")
        glyph = None
    project = str(face.get("project") or "").strip() or None
    if project is not None and not FACE_PROJECT.match(project):
        notes.append(f"the project {project!r} is not a DMUX project id, so the face names none")
        project = None
    return {"lane": name, "display": display, "glyph": glyph, "project": project}, notes


def write_face(name, face):
    """Write ~/.dmux/state/lane-faces/<lane>.json, atomically, mode 0644.

    face: written or failed, with faceNote for anything dropped or refused.
    Never raises: the lane is the point and the face is how DMUX shows it."""
    values, notes = face_values(name, face)
    values["written"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    path = os.path.join(LANE_FACES_DIR, f"{name}.json")
    temp = ""
    try:
        os.makedirs(LANE_FACES_DIR, exist_ok=True)
        handle, temp = tempfile.mkstemp(prefix=f".{name}.", suffix=".tmp", dir=LANE_FACES_DIR)
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            json.dump(values, stream, ensure_ascii=False)
            stream.write("\n")
        os.chmod(temp, 0o644)
        os.replace(temp, path)
        temp = ""
    except Exception as error:  # noqa: BLE001 - a face never fails a create
        if temp:
            try:
                os.unlink(temp)
            except OSError:
                pass
        notes.append(f"the face file could not be written ({why(error)})")
        return {"face": "failed", "faceNote": "; ".join(notes)}
    report = {"face": "written"}
    if notes:
        report["faceNote"] = "; ".join(notes)
    return report


def remove_face(name):
    """Take the lane's face away with the lane: faceRemove removed, none, kept
    (a row for the lane is still registered) or failed."""
    if os.path.exists(LANES_CONF) and has_lane_row(name):
        return {"faceRemove": "kept"}
    path = os.path.join(LANE_FACES_DIR, f"{name}.json")
    try:
        os.unlink(path)
    except FileNotFoundError:
        return {"faceRemove": "none"}
    except OSError as error:
        return {"faceRemove": "failed", "faceRemoveNote": why(error)}
    return {"faceRemove": "removed"}


def face_verb(name, face):
    """Write the face of a lane that is already registered on this host."""
    if not os.path.exists(LANES_CONF) or not has_lane_row(name):
        return {"ok": False, "session": name,
                "detail": f"{name} is not registered on this host, so no face was written"}
    report = write_face(name, face)
    return {"ok": report["face"] == "written", "session": name, **report}


def estate_reconcile():
    """Refresh the estate's self model once, best effort, and say how it went.

    estateReconcile: done, busy (exit 3, headroom holds its lock, and the next
    desk-check cycle catches up), refused with estateReconcileRc and its first
    line, or absent. No answer fails a create: the lane is up either way."""
    if not os.path.isfile(ESTATE_RECONCILE_TOOL):
        return {"estateReconcile": "absent"}
    try:
        done = subprocess.run(["python3", ESTATE_RECONCILE_TOOL],
                              capture_output=True, text=True, timeout=60)
    except Exception as error:
        return {"estateReconcile": "refused", "estateReconcileNote": f"the reconcile did not finish: {why(error)}"}
    if done.returncode == 0:
        return {"estateReconcile": "done"}
    if done.returncode == 3:
        return {"estateReconcile": "busy"}
    return {"estateReconcile": "refused", "estateReconcileRc": done.returncode,
            "estateReconcileNote": first_line(done.stderr) or first_line(done.stdout)}


def boot_spec_row(verb, name):
    """Ask the estate's tool to add or remove a lane's restart row, and say what it did.

    `add` answers bootSpecRow: added, already, refused or absent; `remove`
    answers bootSpecRemove: removed, none, refused or absent. A refusal carries
    the tool's exit code and its first line, because each code names a
    different repair (boot-spec-lane-row.py's EXIT CODES)."""
    key = "bootSpecRow" if verb == "add" else "bootSpecRemove"
    stem = "bootSpec" if verb == "add" else "bootSpecRemove"
    if not os.path.isfile(BOOT_SPEC_TOOL):
        return {key: "absent"}
    try:
        done = subprocess.run(["python3", BOOT_SPEC_TOOL, verb, name, "--by", "DMUX"],
                              capture_output=True, text=True, timeout=30)
    except Exception as error:
        return {key: "refused", f"{stem}Note": f"the tool did not finish: {why(error)}"}
    line = first_line(done.stdout) or first_line(done.stderr)
    if done.returncode != 0:
        return {key: "refused", f"{stem}Rc": done.returncode, f"{stem}Note": line}
    if verb == "add":
        return {key: "added" if "ADDED" in line else "already"}
    return {key: "removed" if "REMOVED" in line else "none"}


def deregister_token(token, locked=False):
    """Take out only registry blocks stamped by this exact create token."""
    report = {}
    # The heal registry goes first. If either rewrite refuses, the session stays
    # up, and no successful kill can leave a row that brings it back later.
    for key, path in (("unregistered", LANES_CONF), ("undeclared", MANIFEST)):
        if not os.path.exists(path):
            report[key] = False
            continue
        try:
            removed, problem = remove_token_rows(path, token, locked=locked)
        except Exception as error:
            removed, problem = False, why(error)
        report[key] = removed
        if problem:
            report[f"{key}Note"] = f"{os.path.basename(path)}: {problem}"
            break
    return report


def row_receipt(name, asked, wrote, cwd="", seat="", problem=""):
    """WHAT IS IN THE FILE NOW. The row is read back; nothing here is the ask.

    THE RECEIPT USED TO ECHO THE REQUEST and that is the defect this function
    exists to end. `add_lane_row` returns early when a row for the name is
    already there, so a create over a legacy four-field row wrote nothing at all
    while the reply said `registered: true` and named the Codex booter it had
    just been handed. That reply certified R14-P1-1 - a Codex seat whose row
    boots Claude - in the very sentence added to catch it, and `laneSummary`
    turned it into "boots through codex-lane-boot.sh" on the operator's screen.

    SO COLUMN 5 IS READ OFF THE DISK, and its ABSENCE is a state of its own:
    `boot` is "" for a four-field row, which is the honest answer for a row that
    has no such column, and the surfaces draw nothing rather than a verb. `-`
    means the column is there and says lane-boot.sh, which boots Claude.

    A MISMATCH IS NAMED, because that is the whole operator-visible fact: the
    seat is about to be stamped Codex and the row it will heal from is not.
    Named only when the two would BOOT differently - an absent column and a `-`
    both mean lane-boot.sh, so a Claude create over either says nothing.

    AND COLUMN 5 IS NOT THE ONLY COLUMN THE OPERATOR IS ABOUT TO INHERIT. The
    row that was already there also carries the working directory and the seat
    home this lane will heal into, and those were reported as `registered: true`
    with nothing said. That is the same defect one column to the left: R14-P1-3
    exists because a wrong working directory in this file is a wrong fact every
    later heal reads, and a create that adopts one silently is no better than a
    create that writes one.

    A FAILED WRITE IS A REASON, NOT AN ABSENCE. `problem` is what the write said
    when it could not happen (the estate's lock held by somebody else, a registry
    that could not be read, an append that failed), and it wins over the mismatch
    sentence because it is the sentence that explains the state.
    """
    report = {}
    if wrote in ("existed", "upgraded"):
        report["rowExisted"] = True
    if wrote == "upgraded":
        report["rowUpgraded"] = True
    row = lane_row(name)
    report["registry"] = lane_registry_fact(name)
    report["registered"] = report["registry"] == "registered"
    if row is None:
        # No row, so no column 5 to report, and the reason is all there is.
        report["registeredNote"] = problem or (
            "the row could not be written into .lanes.conf, so the lane will not self-heal")
        return report
    fields = row.split("|")
    actual = fields[4].strip() if len(fields) > 4 else ""
    report["boot"] = actual
    if problem:
        report["registeredNote"] = problem
        return report
    # Guarded on `rowExisted` so the sentences below cannot be told about a row
    # this call wrote: a fresh write puts every value where the caller asked for
    # it, so a difference is only ever a row that was already there.
    if not report.get("rowExisted"):
        return report
    differs = []
    if (actual or "-") != (asked or "-"):
        differs.append(f"it boots {booted_as(actual)}, not the verb this create asked for")
    row_cwd = fields[1].strip() if len(fields) > 1 else ""
    row_seat = fields[2].strip() if len(fields) > 2 else ""
    if cwd and row_cwd and row_cwd != cwd:
        differs.append(f"it works in {row_cwd}, not {cwd}")
    if seat and row_seat and row_seat != seat:
        differs.append(f"its seat home is {row_seat}, not {seat}")
    if differs:
        # An upgrade DID change the row, so it does not get the sentence that
        # says nothing was touched: exactly one column was, and it says which.
        head = (f"a row for {name} was already in .lanes.conf and DMUX added its missing boot "
                "column and changed nothing else. "
                if report.get("rowUpgraded") else
                f"a row for {name} was already in .lanes.conf and DMUX did not rewrite it. ")
        report["registeredNote"] = head + "; ".join(differs)
    return report


def booted_as(column5):
    """What a column-5 value BOOTS, in words. Absent and "-" are one answer."""
    return "lane-boot.sh, which boots Claude" if column5 in ("", "-") else column5


def add_manifest_row(name, token=None, locked=False):
    """The declared rows, with the reason and a retirement condition.

    A temporary declaration with no retirement condition is how a ghost becomes
    permanent, which is a lesson this file already carries in several places.

    IT WROTE ONE ROW UNTIL 2026-08-16 AND ONE ROW WAS NOT ENOUGH. See
    MANIFEST_WINDOWS: the desk check matches `session:window_name` as a whole
    line, tmux renames a window after whatever it is running, so `?<lane>:bash`
    stopped being true the moment the lane did the job it was created for.

    AND IT DECLARES THE SHAPES THAT ARE MISSING, WHICH IS NOT THE SAME TEST AS
    "IS THIS LANE MENTIONED". This returned early on ANY row for the name,
    whoever wrote it and in whatever shape, so the six-shape declaration above
    was skipped by the app's own repair verb. Measured 2026-08-16 on the
    estate's own construction (`~/.dmux/tmux-manifest.txt:214-221`: a
    hand-written retirement note, then `?stark-sales:fable` and `?stark-sales:bash`)
    and on the pre-2026-08-16 DMUX block, which is one `?<lane>:bash` row: both
    answered `declared: true` with nothing written and four shapes undeclared.
    `recreate` in `src/lib/seatVerbs.ts` runs this exact path and runs it only
    when the seat is ABSENT, which is when the old block is still there, so
    every lane created before that date kept its single shape through every
    repair. A shape somebody else already declared is left to them; the block
    carries what was missing and nothing else.
    """
    ctx = nullcontext() if locked else manifest_lock(MANIFEST)
    with ctx as guard:
        if not locked and not guard.ok:
            return False
        missing = [w for w in MANIFEST_WINDOWS if w not in declared_windows(name)]
        if not missing:
            return True
        return append(MANIFEST, manifest_block(name, missing, token))


def manifest_block(name, windows, token=None):
    """DMUX's manifest block for these window shapes, as it goes into the file."""
    stamp = time.strftime("%Y-%m-%d %H:%MZ", time.gmtime())
    rows = "".join(f"?{name}:{window}\n" for window in windows)
    ownership = f", creation-token={token}" if token else ""
    return (
        f"# {name} DECLARED {stamp} by DMUX ({MARK}){ownership}\n"
        f"# On the operator's order, a seat they create must be \"a persistent tmux entity\n"
        f"# so that it doesn't get disattached and lost ever\". An undeclared\n"
        f"# session fails desk-check for as long as it lives, so these rows are\n"
        f"# what keep it out of drift.\n"
        f"# ONE ROW PER WINDOW NAME THIS LANE CAN WEAR, because tmux renames a\n"
        f"# window after whatever it is running and the desk check matches the\n"
        f"# whole session:window line: a single shape is true only at a prompt.\n"
        f"# All optional, which costs nothing either way; see MANIFEST_WINDOWS in\n"
        f"# dmux/scripts/lane-lifecycle.py for the set and for what it misses.\n"
        f"# RETIREMENT: DMUX removes these rows when the seat is deleted from DMUX.\n"
        f"{rows}"
    )


def add_lane_row(name, cwd, seat, boot="", token=None, locked=False):
    """cwd | seat home | baton glob | boot verb. Five fields, the estate's shape.

    RETURNS WHAT IT WROTE AND WHY NOT, `(outcome, problem)`: "written" for a new
    block and row, "upgraded" for a fifth field added to a row of ours that had
    four, "existed" for a row that was already there and was left alone, "" with
    a problem for a write that did not happen. The caller reports the row, and a
    bool cannot tell those apart - which is how a receipt came to certify a verb
    nothing wrote, and how a registry nobody could read came to read as a client
    box with no registry at all.

    FOUR FIELDS WAS THE HISTORICAL SHAPE AND IT IS NOT WHAT THIS WRITES ANY MORE.
    Column 5 is the optional boot verb the steward added on 2026-08-12 so the
    auditor - a CODEX lane - could be rebuilt by the estate's own repair path
    instead of being replaced by a Claude wearing its session name. Every lane
    DMUX creates has exactly the same question to answer, so it answers it in
    the same column.

    "-" IS A CHOICE AND IT IS WRITTEN DOWN, on the rows this writes. lane-heal
    reads absent and "-" the same way - `lane-boot.sh`, which boots Claude - so
    a Claude lane loses nothing by being explicit, and the row stops being
    ambiguous about whether anybody considered the question. See `resolve_boot`.

    AND A ROW OF OURS THAT PREDATES COLUMN 5 IS UPGRADED IN PLACE, because every
    Codex seat created before R14-P1-1 has one and RECREATE is the only repair
    an operator has: without this the repair path re-sends the verb, the row
    keeps its four fields, and the seat heals as Claude Code for ever. ONLY A
    ROW DMUX OWNS - the one under our own marked block, the same construction
    `remove_rows` deletes by. A hand-written row is never edited: DMUX created
    neither it nor the intent behind it, and a lane a person registered
    deliberately is not an app's to rewrite.
    """
    ctx = nullcontext() if locked else lock()
    with ctx as guard:
        if not locked and not guard.ok:
            return "", guard.reason
        lines = read_lines(LANES_CONF)
        if lines is None:
            return "", "the registry is there but could not be read on this host"
        # Asked of the lines already in hand, not of the file again: two reads of
        # one file under one lock are two chances to disagree, and the second
        # answer is the one that would have been acted on.
        if any(is_lane_row(row) and row.split("|")[0].strip() == name
               for row in bare_rows(lines)):
            index = owned_row_index(lines, name)
            if index is None or len(lines[index].split("|")) != 4:
                return "existed", ""
            # AND THE ROW WE ARE ABOUT TO FIX HAS TO BE THE ROW THE READER
            # READS. `lane-heal.sh:202` takes `grep -E "^${LANE}\|" | head -1`,
            # the FIRST row of that name in the file; `owned_row_index` finds
            # ours wherever it sits. A hand-written row for the same name ABOVE
            # our block is the one that heals, so adding the boot column to ours
            # underneath it changes nothing any reader will ever act on, and the
            # receipt said "DMUX added its missing boot column" over a lane that
            # still boots Claude. Measured 2026-08-16. Nothing is written and the
            # receipt names the row that wins, because editing the row a person
            # wrote is the one thing this file never does.
            first = first_row_index(lines, name)
            if first is not None and first != index:
                return "existed", (
                    f"an earlier row for {name} is in .lanes.conf and that is the one "
                    "lane-heal reads, so the boot column was not added to DMUX's own row "
                    "below it: this lane heals from the earlier row")
            # RSTRIPPED BEFORE THE COLUMN IS ADDED. A four-field row that ends in
            # a space or a stray carriage return becomes `...|- |verb` otherwise,
            # and lane-heal reads column 4 with `cut`, which does not trim: the
            # baton column silently stops being "-".
            lines[index] = f"{lines[index].rstrip()}|{boot or '-'}"
            if write_lines(LANES_CONF, lines):
                return "upgraded", ""
            return "", ("the boot column could not be added: the registry could not be "
                        "rewritten on this host")
        stamp = time.strftime("%Y-%m-%d %H:%MZ", time.gmtime())
        ownership = f", creation-token={token}" if token else ""
        block = (
            f"# {name} REGISTERED {stamp} by DMUX ({MARK}){ownership}\n"
            f"# Registration is what lets\n"
            f"# `online {name}` heal this lane: prune dead panes, and reboot and re-baton\n"
            f"# it when it has no live agent. Without this row it is a bare shell that\n"
            f"# nothing brings back after a death or a restart. Column 5 is the boot\n"
            f"# verb lane-heal execs with LANE_SEAT set from column 3; \"-\" means\n"
            f"# lane-boot.sh, which boots Claude.\n"
            f"{name}|{cwd}|{seat}|-|{boot or '-'}\n"
        )
        if append(LANES_CONF, block):
            return "written", ""
        return "", "the row could not be appended to the registry on this host"


def remove_rows(path, name, locked=False):
    """Drop DMUX's own block for this name. Never touches a row it did not write.

    A hand-written row for the same name is left exactly as it is: DMUX created
    neither it nor the intent behind it, and deleting a seat from a UI must not
    quietly retire a lane a person registered deliberately.

    THAT SENTENCE WAS FALSE UNTIL R14-P1-2, which is why it is now spelled out as
    a construction rather than restated as an intention. The old loop carried a
    `dropped` flag and, once it was true, discarded EVERY later non-comment row
    for this name whatever wrote it. Codex proved it on the packaged app: a
    human-authored row appended after DMUX's block, in both registries, was
    deleted along with DMUX's own when the seat was deleted from the UI. An
    unrelated sentinel row survived, so the damage was invisible unless you
    happened to have registered the same lane name twice.

    WHAT GOES, EXACTLY. A block is the marked comment line, the comment lines
    that follow it unbroken, and the rows THIS FILE WRITES for this name that
    follow those - `?<lane>:<window>` for a window in MANIFEST_WINDOWS, of which
    the manifest block writes one per shape, and at most ONE pipe row, because
    one is all `add_lane_row` ever appends. Nothing else in the file is examined
    and nothing else is dropped: a same-name row before the block, after the
    block, or with no block at all survives byte for byte, and so does every row
    for every other name. Two DMUX blocks for one name (a create after an
    orphaned block) are both removed, because both are ours.

    AND THE MARKED LINE HAS TO BE OUR MARKED LINE FOR THIS LANE. The opener test
    was `MARK in line and name_in(line, name)`, and `name_in` matches the name
    as a WORD ANYWHERE in the line - including in DMUX's own generated prose,
    which says "on the operator's order that a seat" and "Registration is what lets". A
    lane called `seat`, or `order`, or `is`, therefore opened every block in the
    file, and destroying it took every other lane's comment block with it (rows
    survived: `row_name_is` guards those). Measured on three lanes; `seat` is
    this app's own word for the object it creates, so this was not an exotic
    name. `block_opens` is the strict test, and `name_in` is gone.

    IT CONSUMES CONSERVATIVELY ON PURPOSE. If the line after the comments is
    blank, or is a row for some other name, or is a row in a shape this file
    does not write, nothing more is taken: an orphan comment block is a tidiness
    problem and deleting a stranger's row is a data loss, so the two are not
    traded against each other.

    THE LOCK IS TAKEN BEFORE THE READ, and that is not tidiness either. It used
    to be taken around the WRITE only, so the file was read, edited in memory,
    and only then locked: anything appended in between was inside the lines this
    function had already decided to discard, and the write put the estate's
    registry back without it. Returns `(removed, problem)`, because "nothing of
    ours was in there" and "our rows are still in there" are different facts and
    both used to print `false`.

    AND BOTH HALVES ARE LOCKED NOW. The manifest half took nothing at all, on the
    ground that the manifest has no estate lock and inventing one would be DMUX
    making estate policy, so it kept the identical lost-update window the lock
    was added to close. Measured 2026-08-16: a `destroy` and a `create`
    overlapping by a tenth of a second, and the create's whole block and all six
    of its rows went with the destroy's write-back while the create's receipt
    said `declared: true`. `manifest_lock` invents no path and no convention.
    """
    ctx = nullcontext() if locked else (lock() if path == LANES_CONF else manifest_lock(path))
    with ctx as guard:
        if not locked and not guard.ok:
            return False, guard.reason
        lines = read_lines(path)
        if lines is None:
            return False, "the registry is there but could not be read on this host"

        keep, dropped = [], False
        index, total = 0, len(lines)
        while index < total:
            line = lines[index]
            if not block_opens(line, name):
                keep.append(line)
                index += 1
                continue
            # The marker opens one of our blocks. Skip its comment lines...
            index += 1
            while index < total and lines[index].startswith("#"):
                index += 1
            # ...and then the rows this file writes for this lane. One pipe row
            # at most: `add_lane_row` appends exactly one, so a second is
            # somebody else's however adjacent it sits.
            pipes = 0
            while index < total and own_row(lines[index], name):
                if "|" in lines[index]:
                    if pipes:
                        break
                    pipes += 1
                index += 1
            dropped = True

        if not dropped:
            return False, ""
        if write_lines(path, keep):
            return True, ""
        return False, "our rows are still there: the registry could not be rewritten on this host"


def remove_token_rows(path, token, locked=False):
    """Drop only blocks whose generated opener carries this exact token."""
    ctx = nullcontext() if locked else (lock() if path == LANES_CONF else manifest_lock(path))
    with ctx as guard:
        if not locked and not guard.ok:
            return False, guard.reason
        lines = read_lines(path)
        if lines is None:
            return False, "the registry is there but could not be read on this host"

        keep, dropped = [], False
        index, total = 0, len(lines)
        while index < total:
            name = token_block_name(lines[index], token)
            if not name:
                keep.append(lines[index])
                index += 1
                continue
            index += 1
            while index < total and lines[index].startswith("#"):
                index += 1
            pipes = 0
            while index < total and own_row(lines[index], name):
                if "|" in lines[index]:
                    if pipes:
                        break
                    pipes += 1
                index += 1
            dropped = True

        if not dropped:
            return False, ""
        if write_lines(path, keep):
            return True, ""
        return False, "our token-stamped rows are still there: the registry could not be rewritten"


def token_block_name(line, token):
    """The lane name from a generated opener stamped with this exact token."""
    marker = ", creation-token="
    stripped = line.rstrip()
    if marker not in stripped:
        return ""
    prefix, stamped = stripped.rsplit(marker, 1)
    if stamped != token or not CREATE_TOKEN.match(stamped):
        return ""
    words = prefix.lstrip("#").strip().split()
    if len(words) < 2:
        return ""
    name = words[0]
    return name if block_opens(prefix, name) else ""


def block_opens(line, name):
    """Does this line OPEN one of DMUX's own blocks for THIS lane?

    Strict, and it is what decides how much of the file a destroy consumes. Both
    generated openers put the lane name first and the verb second and then say
    who wrote it - `# <name> DECLARED <stamp> by DMUX (DMUX-OWNED), ...` in the
    manifest, `# <name> REGISTERED <stamp> by DMUX (DMUX-OWNED). ...` in
    `.lanes.conf` - so that shape is the whole test. A loose test reads the rest
    of the sentence, and the rest of the sentence is DMUX's own English: see
    `remove_rows` for what a lane named `seat` cost.

    AND `DMUX-OWNED` ANYWHERE IN THE LINE WAS NOT THE SAME QUESTION AS "DMUX
    WROTE THIS". A person writing about DMUX writes the mark too, and the estate
    does: `~/.dmux/tmux-manifest.txt:218` carries "DMUX-OWNED rows" inside a
    hand-written retirement note. Measured on the real construction: a human
    comment reading `# audit REGISTERED by hand, deliberately NOT DMUX-OWNED, do
    not delete` opened a block, and `destroy audit` deleted that comment and the
    row under it, in both registries. Requiring the generated `by DMUX (MARK)`
    is what distinguishes a line DMUX wrote from a line about DMUX, and every
    opener this file has ever written carries it (checked against both revisions
    in git history).
    """
    if MARK not in line or not line.lstrip().startswith("#"):
        return False
    if f"by DMUX ({MARK})" not in line:
        return False
    words = line.lstrip("#").strip().split()
    return len(words) > 1 and words[0] == name and words[1] in ("DECLARED", "REGISTERED")


def own_row(line, name):
    """Is this a row in one of the shapes THIS FILE writes for this lane?

    Tighter than `row_name_is`, and used where a run of rows is consumed rather
    than a single one: `remove_rows` walks forward from a block, and the thing
    that stops it has to be "this is not one of ours" rather than "this is not
    about this lane". The two shapes are the manifest's `?<lane>:<window>`, one
    per MANIFEST_WINDOWS entry, and `.lanes.conf`'s pipe row. A HARD manifest row
    (`<lane>:<window>`, no `?`) is a person's deliberate declaration and is not
    one of these; nor is `?<lane>:<anything else>`.

    AND THE PIPE ROW IS CHECKED BY ITS SHAPE, NOT ONLY BY ITS NAME. This used to
    accept any pipe row whose first field was the lane name, and the walk in
    `remove_rows` takes the FIRST row after the comments: a person who inserts a
    row for the same lane directly UNDER DMUX's comment block had that row
    consumed, and DMUX's own row underneath it survived. Measured 2026-08-16 on
    `inside|/human/cwd|/human/seat|/human/baton-*.md   # DO NOT DELETE`, deleted
    while ours stayed, under a receipt saying the opposite of both. Every row
    this file writes has four or five fields and `-` in column 4, because
    nothing here has ever written a baton spec: a row with a baton in it is a
    row a person wrote. It is not proof of authorship, which no file can give,
    and it is the part a file CAN check.
    """
    bare = line.strip()
    if bare.startswith("?"):
        head, sep, window = bare.partition(":")
        return bool(sep) and head[1:] == name and window in MANIFEST_WINDOWS
    if "|" not in bare:
        return False
    fields = bare.split("|")
    return (fields[0].strip() == name and len(fields) in (4, 5)
            and fields[3].strip() == "-")


def owned_row_index(lines, name):
    """Where this lane's row sits INSIDE a block DMUX wrote, or None.

    The same construction `remove_rows` deletes by, deliberately: the rows DMUX
    may edit and the rows DMUX may delete have to be one set, or one of the two
    verbs is acting on a line that belongs to somebody else.
    """
    index, total = 0, len(lines)
    while index < total:
        if not block_opens(lines[index], name):
            index += 1
            continue
        index += 1
        while index < total and lines[index].startswith("#"):
            index += 1
        if index < total and row_name_is(lines[index], name):
            return index
    return None


def lane_row(name):
    """This lane's row in `.lanes.conf` as it stands ON DISK, or None.

    Read back rather than remembered: what the receipt reports has to be the
    file's answer and not the caller's intention. See `row_receipt`.
    """
    for row in read_rows(LANES_CONF):
        if is_lane_row(row) and row.split("|")[0].strip() == name:
            return row
    return None


def row_matches_create(name, cwd, seat, boot):
    """Does the first live registry row exactly describe this create request?"""
    row = lane_row(name)
    if row is None:
        return False
    fields = [field.strip() for field in row.split("|")]
    if len(fields) not in (4, 5):
        return False
    row_boot = fields[4] if len(fields) == 5 else "-"
    return (fields[0] == name and fields[1] == cwd and fields[2] == seat
            and row_boot == (boot or "-"))


def is_lane_row(line):
    r"""Is this line a ROW of `.lanes.conf` at all? It has to carry a pipe.

    `bare_rows` answers "not a comment and not blank", which is the wrong
    question to ask of a pipe-delimited registry: `split("|")[0]` on a line
    holding one bare word is that word, so a stray line reading `stray` made
    `create stray` answer `rowExisted: true, registered: true` while
    `grep -cE "^stray\|"` counted nothing and `lane-heal.sh:202` answered "not a
    registered lane". Measured 2026-08-16. One test, used by every reader of
    this file, so they cannot disagree about what a row is.
    """
    return "|" in line


def first_row_index(lines, name):
    r"""Where the row lane-heal will actually READ sits, or None.

    LANE-HEAL'S OWN QUESTION, ASKED LANE-HEAL'S OWN WAY. `lane-heal.sh:202` is
    `grep -E "^${LANE}\|" "$CONF" | head -1`: the first line in the file whose
    lane name starts at column 0 with the pipe straight after it, whoever wrote
    that line and wherever it sits. No strip, because an indented row is a row
    that grep does not see, and a reader that is stricter than the real reader
    would report a shadow that is not there.
    """
    for index, line in enumerate(lines):
        if is_lane_row(line) and line.split("|")[0] == name:
            return index
    return None


def row_name_is(line, name):
    """Is this line a ROW for the lane? The first field and nothing else.

    Strict where `name_in` is loose, and the strict one is what decides
    what gets deleted. `?lane:bash` in the manifest and `lane|cwd|seat|...` in
    `.lanes.conf` both put the name first; a row for another lane that happens
    to mention this one in a trailing comment is not this lane's row, and
    R14-P1-2 is what a loose test costs.

    A LINE WITH NEITHER SEPARATOR IS NOT A ROW OF EITHER FILE, which is
    `is_lane_row`'s lesson applied to the reader that picks the row DMUX may
    EDIT: without this, a bare word sitting under one of our comment blocks was
    the row `add_lane_row` would have appended a boot column to.
    """
    bare = line.lstrip("#").strip().lstrip("?")
    if ":" not in bare and "|" not in bare:
        return False
    return bare.split(":")[0].split("|")[0].strip() == name


def has_manifest_row(name):
    """Is this lane declared at all, in either lawful shape?"""
    return bool(declared_windows(name))


def declared_windows(name):
    """The window shapes this lane is ALREADY declared for, whoever declared it.

    Both shapes count, because `desk-check.sh:570` accepts both: `?lane:window`
    is optional and `lane:window` is hard. A shape a person declared by hand is
    a shape `add_manifest_row` does not need to declare again, and a shape
    nobody declared is the drift this file exists to keep a lane out of.

    A line with no colon declares nothing. Reading one as a declaration is the
    manifest's version of the defect `is_lane_row` was added for.
    """
    shapes = set()
    for row in read_rows(MANIFEST):
        head, sep, window = row.strip().lstrip("?").partition(":")
        if sep and head.strip() == name:
            shapes.add(window.strip())
    return shapes


def has_lane_row(name):
    return any(is_lane_row(row) and row.split("|")[0].strip() == name
               for row in read_rows(LANES_CONF))


def lane_registry_fact(name):
    """A readable row, a readable miss, or no fact about `.lanes.conf`."""
    if not os.path.exists(LANES_CONF):
        return "unknown"
    lines = read_lines(LANES_CONF)
    if lines is None:
        return "unknown"
    return ("registered" if any(is_lane_row(row) and row.split("|")[0].strip() == name
                                 for row in bare_rows(lines)) else "unregistered")


def read_rows(path):
    """The rows of a registry, comments and blanks dropped. [] when unreadable."""
    return bare_rows(read_lines(path) or [])


def bare_rows(lines):
    """The rows among these lines. One filter, so two readers cannot disagree."""
    return [l for l in lines if l.strip() and not l.lstrip().startswith("#")]


def read_lines(path):
    """Every line of a registry, comments included, or None when unreadable.

    `read_rows` drops comments and blanks, which is right for asking whether a
    row exists and wrong for editing a file: an edit that writes back what
    `read_rows` returned would delete every comment in the estate's registry.

    surrogateescape, AND IT IS NOT A DETAIL. These are other people's files: one
    latin-1 byte in a lane comment (a person's name, which is where it came
    from) used to raise UnicodeDecodeError, which is a ValueError and not an
    OSError, so it went straight past every handler here and out of main. The
    caller parses stdout as JSON and got a traceback on stderr instead: on a
    create that is a session already made, a manifest row already written, and
    an app that believes nothing happened. surrogateescape reads those bytes as
    lone surrogates and `write_lines` writes exactly the same bytes back, so a
    rewrite cannot mangle a byte this file did not author.
    """
    try:
        with open(path, encoding="utf-8", errors="surrogateescape") as handle:
            return handle.read().split("\n")
    except OSError:
        return None


def write_lines(path, lines):
    """Replace a registry with these lines, keeping the old file beside it.

    THE BACKUP IS NOT OPTIONAL. This is the estate's own `.lanes.conf`, edited
    by an app over ssh; a truncated write with no copy beside it is every lane
    on the box. The caller holds the lock, or has established that this host has
    none to hold; taking it again here would deadlock the one that is mid-edit.

    THE ORIGINAL NEVER LEAVES ITS NAME. This used to `os.replace(path, backup)`
    and then create `path` afresh, so between those two calls the estate's
    the estate's registry DID NOT EXIST, and any failure after the first call (a
    full disk is the ordinary one) left it that way with the only copy under a
    name nothing reads. lane-heal answers "'<lane>' is not a registered lane" to
    a missing registry, for every lane on the box, and it does it silently. Now
    the backup is a COPY, the new text goes to a temporary file in the same
    directory, and `os.replace` swaps it in atomically: a concurrent reader sees
    the old file or the new one and never a gap, and a failed write leaves the
    original in place.

    AND A SYMLINKED REGISTRY IS FOLLOWED, NOT REPLACED. `os.replace` swaps the
    LINK for a regular file: measured 2026-08-16 with `~/.lanes.conf` pointing at
    `~/canon/lanes.conf`, a create appended through the link (`append` opens the
    path, so the canonical file took the row) and the destroy after it turned
    `~/.lanes.conf` into a plain file holding DMUX's edit, while the canonical
    file kept the row DMUX had just reported removing and every other reader of
    the canonical path saw none of it. One `realpath` here is what keeps the two
    halves of this file writing to the same file.
    """
    real = os.path.realpath(path)
    # NANOSECONDS, BECAUSE SECONDS COLLAPSED. `copy2` overwrites, so ten writes
    # inside one second left ONE backup holding only the last pre-image.
    backup = f"{real}.bak-dmux-{time.time_ns()}"
    temp = f"{real}.dmux-tmp-{os.getpid()}"
    try:
        shutil.copy2(real, backup)
        with open(temp, "w", encoding="utf-8", errors="surrogateescape") as handle:
            handle.write("\n".join(lines))
            handle.flush()
            os.fsync(handle.fileno())
        # The replacement inherits the temporary file's mode otherwise, and the
        # estate's registry is group readable on purpose.
        os.chmod(temp, os.stat(real).st_mode & 0o7777)
        os.replace(temp, real)
    except OSError:
        try:
            os.unlink(temp)
        except OSError:
            pass
        return False
    prune_backups(real)
    return True


# How many pre-images of one registry this leaves on the disk. Five, which is
# more edits than a lane's whole life takes.
BACKUP_KEEP = 5


def prune_backups(path):
    """Retire the old pre-images of this registry.

    THE BACKUP HAD NO RETIREMENT CONDITION, which is the thing this file says
    out loud one function away: a temporary artefact with no retirement is how a
    ghost becomes permanent. Measured 2026-08-16: they accumulated in the
    estate's home and in `~/.dmux`, and nothing anywhere removed one.

    ONLY FILES THIS SCRIPT NAMES, only in the registry's own directory, and the
    newest few kept. Sorted by name and not by mtime, because the name carries
    the nanosecond stamp `write_lines` put there and a copy carries the source's
    mtime. A failure here is not a failure of the write that already landed, so
    it is swallowed rather than reported: the pre-image is the safety net and a
    net that could not be tidied is still a net.
    """
    folder = os.path.dirname(path) or "."
    prefix = f"{os.path.basename(path)}.bak-dmux-"
    try:
        mine = sorted(n for n in os.listdir(folder) if n.startswith(prefix))
    except OSError:
        return
    for name in mine[:-BACKUP_KEEP]:
        try:
            os.unlink(os.path.join(folder, name))
        except OSError:
            pass


def append(path, block):
    """Add to the end of a registry. surrogateescape for the reason read_lines
    gives: this file must be able to write beside bytes it did not author.

    AND IT CHECKS THAT THE FILE ENDS WHERE IT THINKS IT DOES. A registry whose
    last line has no newline welded DMUX's block onto that line: measured
    2026-08-16, `other-lane|/home/op|/seat|-` became
    `other-lane|/home/op|/seat|-# newlane REGISTERED ...`, so column 4 of a
    lane DMUX never touched was that comment (the baton spec the `.lanes.conf`
    header calls a LOUD failure when it resolves to nothing), the manifest's
    `?other-lane:bash` stopped matching `desk-check.sh:570` word for word and
    became drift, and our own opener was no longer at the start of its line, so
    `block_opens` could not see it and `destroy` could not take our own block
    back. Both estate files end in a newline today, which is why this had to be
    constructed to be seen, and `write_lines` preserves whatever it finds, so one
    file written by anything else makes it permanent.
    """
    try:
        with open(path, "a", encoding="utf-8", errors="surrogateescape") as handle:
            if not ends_in_newline(path):
                handle.write("\n")
            handle.write(block if block.endswith("\n") else block + "\n")
        return True
    except OSError:
        return False


def ends_in_newline(path):
    """Does this file end where a new line can start? True for an empty file."""
    try:
        if os.path.getsize(path) == 0:
            return True
        with open(path, "rb") as handle:
            handle.seek(-1, os.SEEK_END)
            return handle.read(1) == b"\n"
    except OSError:
        # Unreadable, and the write below will say so. Claiming the file needs a
        # newline it may already have would put a blank line in the estate's
        # registry on a guess.
        return True


class lock:
    """The estate's own .lanes.conf edit lock. Held briefly, always released.

    `ok` IS THE ONLY THING A CALLER MAY ACT ON, and it is not the same as `held`.
    Waiting five seconds and then editing anyway is what this class used to do:
    the timeout fell out of the loop, set `held = False`, and returned itself, so
    the `with` body carried on and read-modify-wrote `~/.lanes.conf` while
    another process was mid-edit. Measured 2026-08-16: with the lock held by
    somebody else, a create wrote its block and answered `registered: true`, and
    a destroy rewrote the whole file, both after exactly five seconds and neither
    saying a word about the lock. The estate's steward takes this lock for the
    same file; the loser of that race writes the other's work away. A DECLINED
    EDIT IS RECOVERABLE AND A LOST REGISTRY IS NOT, so a timeout declines, and
    `reason` is what the receipt tells the operator.

    IT IS THE ESTATE'S OWN MECHANISM NOW, WHICH IS A FILE. `~/.lanes.conf:57-60`
    states the protocol for this exact file: "Take
    /home/operator/.dmux/.lanes.editlock (set -o noclobber) before
    writing, write temp-in-same-dir + mv, then release", and
    `~/.dmux/bin/ops-handback-20260814.sh:267` takes the same path with
    `exec 9>` and `flock -w 20`. This class took a DIRECTORY, which is a third
    mechanism: it excluded neither of those two, and neither of them could clear
    what it left behind. Measured 2026-08-16, both directions. A DMUX process
    killed mid-edit (an ssh channel closing; `crates/dmux-pty` runs this over ssh
    with a 45s cap and nothing here has a TTL) left the directory there, and
    `rm -f`, `set -o noclobber; : > lock` and `exec 9>lock` all answered "Is a
    directory" for ever after, so a DMUX crash stopped the estate editing its own
    registry. And a lock FILE left behind by the estate's own tools made every
    DMUX verb decline for ever.

    SO IT TAKES BOTH HALVES AT ONCE: the file is created exclusively, which is
    the documented noclobber take, and `flock` is held on it, which is what
    ops-handback waits for. Released by unlinking, which is what the noclobber
    protocol means by release. A crash now leaves a FILE, which the estate's own
    habit clears, and which this reclaims by itself when it is one of ours.

    WHAT IS STILL TRUE, because half a cure written up as a whole one is worse
    than none: a lock file SOMEBODY ELSE left behind still declines every verb
    until a person deletes it. `_reclaim` says why it may not guess, and the
    difference from before is that the receipt now names the path and the one
    word that clears it, instead of the operator meeting silence.

    NO ESTATE LOCK PATH DOES NOT REMOVE DMUX'S OWN RACE. A client box may have
    `.lanes.conf` but no `~/.dmux` or edit lock. In that case two copies of
    this script flock `.lanes.conf` itself through `manifest_lock`, including
    its inode recheck after atomic replacement. A host with neither registry
    has no registry write to fence.
    """

    def __enter__(self):
        self.held = False
        self.ok = False
        self.reason = ""
        self.handle = None
        self.fallback = None
        deadline = time.monotonic() + LOCK_WAIT
        while True:
            state, detail = self._take()
            if state == "taken":
                self.held = self.ok = True
                return self
            if state == "absent":
                # Client hosts may have .lanes.conf but no ~/.dmux. Flock the
                # registry itself there, using the same inode recheck as the
                # manifest lock, so create and revoke retain one shared fence.
                if os.path.exists(LANES_CONF):
                    self.fallback = manifest_lock(LANES_CONF)
                    fallback_guard = self.fallback.__enter__()
                    self.ok = fallback_guard.ok
                    self.reason = fallback_guard.reason
                else:
                    self.ok = True
                return self
            if state == "broken":
                self.reason = (f"the estate's edit lock could not be taken ({detail}), "
                               "so the registry was left exactly as it is")
                return self
            if time.monotonic() >= deadline:
                # NOT "another process is holding it": all this saw is that the
                # path is occupied, and a lock left behind by something that died
                # looks identical. Naming a process would be a claim about a
                # thing this cannot see. What it CAN see is how long the path has
                # been sitting there, and the release the protocol names.
                self.reason = (f"the estate's edit lock ({EDITLOCK}) was still in place after "
                               f"{LOCK_WAIT:g} seconds, so the registry was left exactly as it "
                               f"is{self._age()} (something else is editing it, or a lock was "
                               "left behind: .lanes.conf says this lock is released by deleting "
                               "it)")
                return self
            time.sleep(0.1)

    def _take(self):
        """One attempt at the lock. `(state, detail)`, state one of
        taken / busy / absent / broken."""
        try:
            handle = os.open(EDITLOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
        except FileExistsError:
            return self._reclaim()
        except FileNotFoundError:
            return "absent", ""
        except OSError as error:
            return "broken", why(error)
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            os.write(handle, f"{LOCK_MARK} (pid {os.getpid()})\n".encode())
        except OSError as error:
            os.close(handle)
            try:
                # Ours, made a line ago, so removing it is not taking anybody
                # else's lock away.
                os.unlink(EDITLOCK)
            except OSError:
                pass
            return "broken", why(error)
        self.handle = handle
        return "taken", ""

    def _reclaim(self):
        """A lock path already occupied: our own corpse, or somebody's lock.

        A RELIC OF OUR OWN IS RECLAIMED AND NOTHING ELSE IS. This holds `flock`
        for as long as it holds the file and unlinks the file to release, so a
        lock file carrying THIS script's line whose flock is free is a lock whose
        holder died. The age floor is what closes the one race in that reasoning:
        a lock created a moment ago has been stamped but may not have been
        flocked yet, and five minutes is longer than every edit this file makes
        by four orders of magnitude.

        A LOCK TAKEN THE ESTATE'S OTHER WAY IS NEVER RECLAIMED. A shell holding
        this path with `set -o noclobber` holds no flock at all, so a free flock
        cannot tell that shell from a corpse, and reading a live holder's lock as
        a relic is how the registry gets written away. Those wait, and then
        decline with the path and the release named, which the operator can act
        on in one second.
        """
        try:
            if not os.path.isfile(EDITLOCK):
                # A directory here is the mechanism this class used to use, or
                # somebody else's. Either way it is not ours to clear.
                return "busy", ""
            if time.time() - os.path.getmtime(EDITLOCK) < STALE_AFTER:
                return "busy", ""
            with open(EDITLOCK, encoding="utf-8", errors="replace") as probe:
                if probe.read(len(LOCK_MARK)) != LOCK_MARK:
                    return "busy", ""
            handle = os.open(EDITLOCK, os.O_WRONLY)
        except OSError:
            return "busy", ""
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            os.close(handle)
            return "busy", ""
        if not same_file(handle, EDITLOCK):
            # Somebody released and re-took it while we were looking. The lock we
            # are holding is on a file nothing reads any more.
            os.close(handle)
            return "busy", ""
        self.handle = handle
        return "taken", ""

    def _age(self):
        """How long the lock has been sitting there, when that is worth saying."""
        try:
            age = time.time() - os.path.getmtime(EDITLOCK)
        except OSError:
            return ""
        return f", and it was last written {int(age / 60)} minutes ago" if age >= STALE_AFTER else ""

    def __exit__(self, *_):
        if self.fallback is not None:
            self.fallback.__exit__(*_)
        if getattr(self, "held", False):
            # UNLINK FIRST, then unlock: between an unlock and an unlink the file
            # is a free lock nobody is holding, which is exactly the state
            # `_reclaim` reads as a corpse.
            try:
                os.unlink(EDITLOCK)
            except OSError:
                pass
            try:
                fcntl.flock(self.handle, fcntl.LOCK_UN)
                os.close(self.handle)
            except OSError:
                pass
        return False


class manifest_lock:
    """DMUX serialising itself on the manifest, using the manifest.

    `~/.dmux/tmux-manifest.txt` has no estate edit lock of its own, and
    inventing a path for one here would be DMUX making estate policy. So this
    half took NOTHING, and kept the identical lost-update window the
    `.lanes.conf` lock was written to close. Measured 2026-08-16: a `destroy`
    and a `create` overlapping by a tenth of a second, and the create's whole
    block and all six of its rows went with the destroy's write-back, while the
    create's receipt said `declared: true`.

    THE LOCK IS `flock` ON THE FILE BEING EDITED, which invents nothing: no new
    path, no new convention, and an estate writer that does not flock is exactly
    as unserialised as it was before, which is what "no policy of DMUX's own"
    means. WHAT IT DOES NOT COVER, said plainly: a steward editing this file by
    hand takes nothing, so this cannot serialise against them, and the estate is
    where that convention would have to be made. What it does cover is two
    copies of this script, which is the collision that was measured, and the one
    an app produces on its own.

    AND THE INODE IS CHECKED AFTER THE LOCK IS TAKEN. `write_lines` swaps the
    file, so the loser of a race wakes up holding a lock on a file nothing reads
    any more; it takes the lock again on the file that is there instead.
    """

    def __init__(self, path):
        self.path = path

    def __enter__(self):
        self.held = False
        self.ok = False
        self.reason = ""
        self.handle = None
        deadline = time.monotonic() + LOCK_WAIT
        while True:
            try:
                handle = os.open(self.path, os.O_RDONLY)
            except OSError:
                # Not openable at all. There is nothing to serialise against and
                # the edit itself reports what it could not do, so this must not
                # add a second refusal of its own.
                self.ok = True
                return self
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                os.close(handle)
                if time.monotonic() >= deadline:
                    self.reason = (f"{os.path.basename(self.path)} was being edited by another "
                                   f"copy of this script for more than {LOCK_WAIT:g} seconds, so "
                                   "it was left exactly as it is")
                    return self
                time.sleep(0.05)
                continue
            if same_file(handle, self.path):
                self.handle = handle
                self.held = self.ok = True
                return self
            fcntl.flock(handle, fcntl.LOCK_UN)
            os.close(handle)
            if time.monotonic() >= deadline:
                self.reason = (f"{os.path.basename(self.path)} was replaced under this edit more "
                               f"than once in {LOCK_WAIT:g} seconds, so it was left exactly as "
                               "it is")
                return self

    def __exit__(self, *_):
        if getattr(self, "held", False):
            try:
                fcntl.flock(self.handle, fcntl.LOCK_UN)
                os.close(self.handle)
            except OSError:
                pass
        return False


def same_file(handle, path):
    """Is the open file this handle holds still the file at this path?"""
    try:
        held, now = os.fstat(handle), os.stat(path)
    except OSError:
        return False
    return (held.st_dev, held.st_ino) == (now.st_dev, now.st_ino)


# ---------- plumbing ----------

def session_exists(name):
    return run(["tmux", "has-session", "-t", f"={name}"])["ok"]


def session_instance(name):
    """WHICH session this is: `(instance, created, server)`, any of them None.

    THREE FACTS, BECAUSE NO TWO OF THEM ARE ENOUGH. `#{session_created}` is the
    unix SECOND tmux stamped on the session, and two sessions of one name can
    carry the same one: kill `alpha` and remake it inside the same second and the
    stamps are equal, so a destroy keyed on the stamp alone would pass its check
    against the replacement and kill it. Measured on this host 2026-08-17 on a
    private socket: two sessions made back to back both read `1786955371` and
    differed only as `$0` and `$1`. `#{session_id}` is tmux's own handle, unique
    for the life of the SERVER and handed out monotonically, so the pair tells
    apart the two cases each is blind to on its own: same second, different
    session (the id separates them), and a restarted tmux server that reissues
    `$0` (the stamp separates them).

    AND THE PAIR IS STILL NOT AN IDENTITY, which is what `#{pid}` is here for
    (round 4, 2026-08-17). The two blind spots above are not independent: a
    server that dies and restarts inside ONE SECOND hands its first session `$0`
    again AND stamps it with the same `#{session_created}`, so both halves match
    a claim about a session that no longer exists and the replacement is killed.
    `#{pid}` is the server's own process id and is the one member a restart
    cannot repeat: the new server is a new process, and the kernel does not hand
    the same pid to two live processes.

    WHAT IS LEFT, STATED RATHER THAN ASSUMED AWAY. Linux recycles pids after the
    counter wraps, so a claim can in principle be matched by a session that (a)
    lives on a server whose pid equals the dead server's, after a full wrap of
    `/proc/sys/kernel/pid_max`, (b) wears the same `#{session_id}`, and (c) was
    stamped in the same unix second as the original. That is not a race any actor
    on this estate can drive, unlike the same-second restart, which is one
    `tmux kill-server` away. This is a triple that cannot be made exact and not a
    triple that is exact; a claim's job is to shrink the target, and the direction
    of the residual is stated here so the next hand does not have to re-derive it.

    IT IS ALSO A CLAIM ABOUT A SINGLE HOST. Two hosts can run servers with equal
    pids, so nothing here travels between hosts; the caller's claim is bound to
    the lane host it was created on, which is the only host DMUX ever sends it to.

    THE TARGET FORM IS `={name}:` AND THE COLON IS LOAD BEARING. `=` makes the
    name exact, which is the hazard `destroy` measures beside its own kill: a
    bare target is a PREFIX. But `-t '=alpha'` on tmux 3.4 answers an EMPTY line
    and exits 0, because `display-message`'s target is a PANE and a bare session
    name is not one. This read the stamp that way from the day it was written
    until 2026-08-17, so `create` reported `"created": null`, `status` carried no
    stamp at all, nothing was ever stored, and the whole instance-ownership rule
    was inert on the estate while its prose said it worked. `-t '=alpha:'` names
    the session's current window, answers, and stays exact: measured against a
    live `alphatwo`, `-t '=alpha:'` and `-t '=alphatwo:'` gave different stamps
    and `-t 'alph:'` gave nothing.

    None IS AN ANSWER AND NOT A ZERO. A tmux that will not speak, a session that
    is gone, and a format that came back as something other than the shape it
    should be all read the same way to a caller: this host did not say which
    session that is. The branches that act on it refuse when it cannot tell.
    """
    said = run(["tmux", "display-message", "-p", "-t", f"={name}:",
                "#{session_id} #{session_created} #{pid}"])
    if not said["ok"]:
        return None, None, None
    return read_identity(first_line(said["out"]).split())


def read_identity(words):
    """Three words into `(instance, created, server)`, each guarded on its own.

    ONE GARBLED MEMBER MUST NOT TAKE THE READABLE ONES WITH IT, which is why each
    is matched separately and `None` is a per-member answer. A tmux old enough not
    to know `#{pid}` prints the format back literally, and that reads as "this
    host did not say which server", not as "this host said nothing".

    Shared by the point read and by `create`, so the create receipt and the status
    receipt cannot come to disagree about what a well formed identity is.
    """
    if len(words) != 3:
        return None, None, None
    instance = words[0] if SESSION_ID.match(words[0]) else None
    created = int(words[1]) if words[1].isdigit() else None
    server = words[2] if SERVER_PID.match(words[2]) else None
    return instance, created, server


# `session_created` USED TO LIVE HERE, reading the stamp on its own. It is gone
# with the single-fact claim: every caller wants the PAIR, and a helper that
# returns half an identity is the next hand's shortcut back to the same-second
# collision this verb now refuses.


def run(argv, timeout=20, env_extra=None):
    try:
        env = None if not env_extra else {**os.environ, **env_extra}
        done = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, env=env)
        return {"ok": done.returncode == 0, "out": done.stdout, "err": done.stderr}
    except Exception as error:
        return {"ok": False, "out": "", "err": str(error)}


def opt(argv, flag):
    return argv[argv.index(flag) + 1] if flag in argv and argv.index(flag) + 1 < len(argv) else None


def opts(argv, flag):
    """Every value given after a repeatable flag, in order."""
    return [argv[i + 1] for i, word in enumerate(argv[:-1]) if word == flag]


def first_line(text):
    for line in (text or "").splitlines():
        if line.strip():
            return line.strip()
    return ""


def out(payload):
    print(json.dumps(payload))
    return 0 if payload.get("ok") else 1


if __name__ == "__main__":
    # THE HEADER PROMISES ONE JSON OBJECT AND THIS IS WHERE THAT IS KEPT. Every
    # branch above reports its own failure; this catches the ones no branch
    # imagined, because the caller reads stdout as JSON and a traceback is a
    # transport failure to it: it cannot tell "the script broke" from "the host
    # is unreachable", and on a create the session is already up by then.
    try:
        raise SystemExit(main(sys.argv))
    except SystemExit:
        raise
    except BaseException as error:  # noqa: BLE001 - a receipt beats a traceback
        raise SystemExit(out({
            "ok": False,
            "detail": f"lane-lifecycle.py did not finish: {why(error)}",
        }))
