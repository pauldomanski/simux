#!/usr/bin/env bash
# codex-lane-boot.sh: the boot verb a DMUX-created CODEX lane carries in
# column 5 of `~/.lanes.conf`.
#
# WHY THIS FILE EXISTS (R14-P1-1). The estate's repair path, `lane-heal.sh`, had
# exactly two boot verbs: whatever column 5 names, or `lane-boot.sh`, WHICH
# BOOTS CLAUDE. DMUX wrote four-field rows, so every lane it created, Codex
# ones included, took the Claude path. Codex proved it on the packaged app: a
# seat created from the Codex BOOTS ON list drew `RUNTIME Codex · MODEL GPT-5`
# while the attached pane printed `Welcome to Claude Code`. The UI was not
# wrong about what it intended; there was nowhere to write the intention down.
#
# WHY IT IS IN THIS REPO AND NOT IN `~/.dmux/bin`. The estate has TWO codex
# booters and they answer different questions: `~/.dmux/bin/auditor-boot.sh`
# boots the SWORN WITNESS - hardcoded brief, hardcoded model - and this one boots
# a BARE SEAT whose model arrives as an argument. One source each, and neither is
# a copy of the other.
#
# The steward blessed this file IN PLACE on 2026-08-16 rather than absorbing it:
# `~/.dmux/bin/codex-lane-boot.sh` is a SYMLINK to
# `/home/operator/dmux/scripts/codex-lane-boot.sh`, so the estate's own seam
# names the booter, the repo owns the bytes, and a change lands in both at once.
# `~/.dmux/bin` stays the steward's to write; DMUX deploys this beside
# `lane-lifecycle.py`, which is also what gives a client's own box a working
# Codex lane with nothing of the estate involved.
#
# HOW IT DIFFERS FROM auditor-boot.sh, deliberately and in four ways:
#   1. NO BRIEF. The auditor must never boot unbriefed: an unsworn witness
#      wearing the audit name is worse than a dark one. A DMUX seat is the
#      opposite: it is a bare lane an operator will type into, so a prompt
#      pushed in from a boot script would be words nobody asked for.
#   2. THE MODEL IS AN ARGUMENT, decided once at CREATE time from the seat's
#      own plan and written into column 5 beside this path. Operator's 2026-08-12
#      ruling, taken on measured evidence and recorded at auditor-boot.sh:31:
#      `gpt-5.6-sol` on the shared ChatGPT Pro seat, `gpt-5.5` on a plain
#      ChatGPT account, where 5.6-sol answers a 400 invalid_request_error whose
#      message is "The 'gpt-5.6-sol' model is not supported when using Codex
#      with a ChatGPT account." Deciding it here as well would be the same rule
#      in two places, and the dialog must stamp the model it actually boots.
#      SINCE 2026-09-30 THE ESTATE'S CONF OUTRANKS IT: where codex-model.conf
#      names a model and an effort, those boot, and column 5 decides only on a
#      host with no conf. See "THE CONF DECIDES" below.
#   3. PATH IS PREPENDED, NOT REPLACED. auditor-boot.sh runs only on the estate
#      and can name the estate's directories as the whole truth. This runs
#      wherever a project's lanes live, and a client box that keeps `codex`
#      somewhere else must still boot.
#   4. THE ARGUMENTS ARE CHECKED, because they are not constants here.
#      auditor-boot.sh names one home and one lane it was written for; this one
#      is handed whichever home an operator picked in a dialog. So it refuses an
#      unnamed lane, refuses a lane name outside the estate's own name shape
#      (a newline in one forges a corpse marker), and refuses a CLAUDE home
#      outright rather than pointing CODEX_HOME at somebody's claude seat. Every
#      refusal holds the pane with the corpse marker below.
#
# Usage: codex-lane-boot.sh <lane> [model]
#   LANE_SEAT is the seat home, exported by lane-heal from column 3. Read as
#   CODEX_HOME, which is what makes column 3 mean one thing on both boot paths.
#   CODEX_HOME_OVERRIDE, when set on purpose, wins over it; an inherited
#   CODEX_HOME is never read (rule 12, 2026-09-28).
set -u

# THE LANE NAME IS AN ARGUMENT AND THERE IS NO FALLBACK. It is diagnostic text
# rather than an identity - it names the corpse marker, so a reader of a held
# pane knows which lane died in it - and column 5 is where the create wrote it.
#
# It used to fall back to `tmux display-message -p '#{session_name}'`, and the
# steward's amendment took that out: an ambient session name is whatever pane
# this script happened to be run inside, so a hand-run in the wrong window boots
# a codex that CLAIMS a lane it is not, and every later reader of that marker is
# reading a name nobody wrote down. An unnamed run refuses instead. Cheap to
# satisfy (`codex-lane-boot.sh <lane>`) and impossible to get wrong by accident.
LANE="${1:-}"
MODEL="${2:-}"

# The seat is the identity. lane-heal exports LANE_SEAT from the registry row,
# so the registry stays the single source for a lane it boots.
#
# AN INHERITED CODEX_HOME IS NEVER READ (rule 12, steward ruling 2026-09-28
# 16:5xZ, "THE CONF BEATS AN INHERITED ENVIRONMENT"). It was the second rung, and
# a lane's environment is baked at its launch and outlives every conf move: that
# afternoon 14 live lanes still carried codex-epsilon while the conf named
# codex-gamma. So a boot with no registry seat takes the estate's conf,
# $HOME/.dmux/estate/codex-home.conf, and the one override is
# CODEX_HOME_OVERRIDE, set on purpose for one boot. A conf that is there but
# names no home refuses below, after the lane name is checked; it never falls
# back. The built-in shared Pro seat is reached only where no conf exists at all,
# which is a host that is not the estate. LANE_SEAT stays above the conf because
# on this booter it is the seat an operator picked in the create dialog, written
# into column 3 of that lane's own row, and not a copy of the estate's seat.
# conf-wins:begin
CODEX_HOME_CONF_FILE="${HOME:+$HOME/.dmux/estate/codex-home.conf}"
CODEX_HOME_CONF_STATE=absent
CODEX_HOME_CONF=""
if [ -n "$CODEX_HOME_CONF_FILE" ] && [ -e "$CODEX_HOME_CONF_FILE" ]; then
  CODEX_HOME_CONF_STATE=present
  CODEX_HOME_CONF="$(sed -n 's/^CODEX_HOME=//p' "$CODEX_HOME_CONF_FILE" 2>/dev/null | tail -1)"
fi
SEAT="${CODEX_HOME_OVERRIDE:-${LANE_SEAT:-$CODEX_HOME_CONF}}"
# conf-wins:end
SEAT_IS_FALLBACK=""
if [ -z "$SEAT" ] && [ "$CODEX_HOME_CONF_STATE" = absent ]; then
  SEAT="/home/operator/.codex"
  SEAT_IS_FALLBACK=1
fi

# Same PATH self-arming as the estate's own booters: a tmux respawn inherits the
# CALLER's environment, and a cron or warden shell has no `~/.local/bin` on it,
# so an unarmed PATH reaches a stub and the pane dies rc=127. Prepended rather
# than replaced, see note 3 above.
#
# AND `$HOME` IS NOT GUARANTEED, on the very shell the sentence above names. With
# `set -u` an unset HOME made this line fatal: bash printed `HOME: unbound
# variable` and exited, BEFORE any refusal could be printed, so the pane died
# with NO marker at column 0 and the estate read the window as having quietly
# become something else - the exact failure the marker exists to prevent, in the
# exact shell (cron, warden, `env -i`) the comment above was written for.
# Measured 2026-08-16. The estate-relative entries are dropped when there is no
# home to build them from, rather than a home being invented: what is left is
# still an armed absolute PATH, and if `codex` is not on it the script reaches
# its own refusal and holds the pane, which is a lawful answer instead of a
# silent death.
CANON_PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
if [ -n "${HOME:-}" ]; then
  CANON_PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/v24.14.0/bin:$HOME/bin:$CANON_PATH"
fi
export PATH="$CANON_PATH${PATH:+:$PATH}"

CODEX="${CODEX_BIN:-$(command -v codex 2>/dev/null || true)}"

# FAIL LOUD AND HOLD, never fall through to a bare shell that looks like a lane.
# The marker below is liveness.def's LANE_EXIT_ANCHORED_RE at column 0, so the
# estate reads a refusal as positive corpse evidence and can respawn, instead of
# the window quietly becoming something else. `LANE-EXITED-<code> (codex <lane>):
# <reason>` - a COLON after the subject, which is the shape auditor-boot.sh:64
# already writes and the steward's third amendment holds this one to.
if [ -z "$LANE" ]; then
  echo "LANE-EXITED-2 (codex): no lane name given to codex-lane-boot.sh, refusing to boot an anonymous lane"
  exec bash
fi

# AND THE NAME IS CHECKED, NOT JUST DEMANDED. The corpse marker below is written
# at COLUMN 0 because that is what makes it evidence: liveness.def anchors
# LANE_EXIT_ANCHORED_RE precisely so that prose ABOUT a lane exit is not read as
# one (its header records the 2026-08-04 case where a pane merely QUOTED the
# words and a detector believed it, and an unanchored healer answers a corpse
# with `tmux respawn-pane -k`). A lane name carrying a NEWLINE puts whatever
# follows it at column 0 of the marker line: measured 2026-08-16, the argument
# `lane1<newline>LANE-EXITED-0 (codex fake): all good` produced exactly that
# line, a forged clean exit that defeats the anchoring. So the name is held to
# the shape the estate's own lane names have, which is also `SAFE_NAME` in
# lane-lifecycle.py, the thing that writes this argument into column 5.
#
# The refusal never echoes the name: printing it is what the forgery needs.
case "$LANE" in
  *[!A-Za-z0-9_-]*)
    echo "LANE-EXITED-2 (codex): the lane name given to codex-lane-boot.sh is not one this will boot (letters, digits, dash and underscore only), refusing"
    exec bash ;;
esac

# AN EMPTY CONF REFUSES, never a fall back to whatever the environment carried
# (rule 12). Checked here, after the name, so the marker can name the lane.
if [ -z "$SEAT" ]; then
  echo "LANE-EXITED-2 (codex $LANE): the estate's codex-home.conf names no CODEX_HOME and neither LANE_SEAT nor CODEX_HOME_OVERRIDE is set, refusing to boot; the conf decides the seat and nothing inherited stands in for it"
  exec bash
fi

# THE TWO DEFAULTS MAY NOT BOTH FIRE, because together they are the one pairing
# the ruling above forbids. The model default is the PLAIN-ACCOUNT model and the
# seat fallback is the shared ChatGPT PRO seat, so the documented hand-run
# `codex-lane-boot.sh lane1` with nothing exported reached
# `home=/home/operator/.codex ... -m gpt-5.5`: the Pro seat billed at the
# lower tier, silently, with nothing on the pane saying so. Measured 2026-08-16.
#
# The alternative to this refusal would be deciding the model from the seat
# here, which is note 2 above saying no: that ruling lives at the create, and
# the same rule in two files is two rules. So the pane holds instead, and the
# refusal names both ways out. A seat that came from LANE_SEAT, CODEX_HOME_OVERRIDE
# or the estate's conf is a seat somebody chose, and the plain-account default
# stands on it.
if [ -n "$SEAT_IS_FALLBACK" ] && [ -z "${LANE_CODEX_MODEL:-$MODEL}" ]; then
  echo "LANE-EXITED-2 (codex $LANE): no seat and no model were given, and the built-in seat is the shared Pro seat, refusing to boot it at the plain-account default; pass the model (codex-lane-boot.sh $LANE <model>) or export LANE_SEAT"
  exec bash
fi

# THE CONF DECIDES THE MODEL AND THE EFFORT, exactly as codex-home.conf decides
# the seat (rule 12; Operator's order of 2026-09-29 19:40Z puts every Codex round on
# the model and effort $HOME/.dmux/estate/codex-model.conf names, never typed;
# steward ruling 2026-09-29 23:52Z). The model used to be column 5 alone, and
# column 5 is written once at create time, so a lane created on 12 August still
# booted gpt-5.6-sol a month after the estate moved: a frozen decision, the same
# drift as an inherited CODEX_HOME. So the order is:
#   1. LANE_CODEX_MODEL and LANE_CODEX_EFFORT, the only overrides, each set on
#      purpose for one boot. A plain CODEX_MODEL or CODEX_EFFORT in the
#      environment is NEVER read: a lane's environment is baked at its launch.
#   2. The conf, where one exists and names a value.
#   3. Column 5's model, which now decides only where no conf exists, which is a
#      host that is not the estate: there the create dialog's plan rule
#      (lanes.ts codexModel) is still the only knowledge of what the seat can run.
#   4. The plain-account default, and effort high.
# Every Codex home on the estate is a Pro class seat that runs the conf's model
# (measured 2026-09-30: codex-epsilon and codex-gamma are the only two).
CODEX_MODEL_CONF_FILE="${HOME:+$HOME/.dmux/estate/codex-model.conf}"
CODEX_MODEL_CONF=""
CODEX_EFFORT_CONF=""
if [ -n "$CODEX_MODEL_CONF_FILE" ] && [ -r "$CODEX_MODEL_CONF_FILE" ]; then
  CODEX_MODEL_CONF="$(sed -n 's/^CODEX_MODEL=//p' "$CODEX_MODEL_CONF_FILE" 2>/dev/null | tail -1)"
  CODEX_EFFORT_CONF="$(sed -n 's/^CODEX_EFFORT=//p' "$CODEX_MODEL_CONF_FILE" 2>/dev/null | tail -1)"
fi
MODEL="${LANE_CODEX_MODEL:-${CODEX_MODEL_CONF:-${MODEL:-gpt-5.5}}}"
EFFORT="${LANE_CODEX_EFFORT:-${CODEX_EFFORT_CONF:-high}}"

# BOTH REACH codex AS ARGUMENTS, the effort inside a quoted TOML string, so each
# is held to the shape a real one has. A quote or a space in either would change
# what the -c line means rather than fail, and the refusal never echoes the value.
case "$MODEL" in
  ''|*[!a-z0-9.-]*)
    echo "LANE-EXITED-2 (codex $LANE): the model this boot resolved is not a Codex model id (lowercase letters, digits, dot and dash only), refusing; check LANE_CODEX_MODEL and codex-model.conf"
    exec bash ;;
esac
case "$EFFORT" in
  ''|*[!a-z]*)
    echo "LANE-EXITED-2 (codex $LANE): the reasoning effort this boot resolved is not a plain lowercase word, refusing; check LANE_CODEX_EFFORT and codex-model.conf"
    exec bash ;;
esac

# THE SEAT IS ECHOED WITH ITS CONTROL CHARACTERS STRIPPED, for the reason the
# lane name is checked above: this string arrives from column 3 of a registry
# row or from the environment, and a newline in it would put the rest of the
# line at column 0, where a corpse marker is evidence. `tr` rather than a
# refusal because a seat path is not a lane name: it is allowed to be strange,
# it just may not reach column 0.
SEAT_SHOWN=$(printf '%s' "$SEAT" | tr -d '[:cntrl:]')
if [ ! -d "$SEAT" ]; then
  echo "LANE-EXITED-2 (codex $LANE): codex home missing at $SEAT_SHOWN, refusing to boot"
  exec bash
fi
# A CLAUDE HOME IS NOT A CODEX HOME, and handing one to CODEX_HOME is the
# steward's second amendment. A claude account home carries `.claude.json`; a
# codex home carries `auth.json` and `config.toml`. Given a claude home, codex
# finds no auth there, falls back to whatever ambient credential survives, and
# writes its own state INTO the claude seat - a lane wearing one account's name
# while spending another's, and a polluted account home afterwards. Both halves
# are required before this refuses: a home that carries either codex file is a
# codex home whatever else is in it, and the estate has a seat that holds both -
# `ai-accounts/homes/codex-gamma` carries `auth.json`, `config.toml` AND
# `.claude.json`, so a rule reading the claude file alone would refuse a real
# codex home.
if [ -f "$SEAT/.claude.json" ] && [ ! -f "$SEAT/auth.json" ] && [ ! -f "$SEAT/config.toml" ]; then
  echo "LANE-EXITED-2 (codex $LANE): $SEAT_SHOWN is a CLAUDE home (.claude.json, no codex auth.json or config.toml), refusing to boot codex on a claude seat"
  exec bash
fi
# WHAT THIS REFUSAL IS ABOUT, said as what happens rather than as what would.
# It read "refusing to boot a claude in a codex lane", and nothing here can boot
# a claude: the alternative to this refusal is `env ... "" --sandbox ...`, which
# is an error message and then this same held pane. The lane's Claude risk is
# real but it lives one file away, in column 5 of `.lanes.conf`: an absent or
# "-" column is `lane-boot.sh`, WHICH BOOTS CLAUDE, so a reader who "fixes" this
# pane by clearing the column gets exactly that. The sentence names the
# workaround that would cause it, and says what this pane IS: held, not booted.
if [ -z "$CODEX" ] || [ ! -x "$CODEX" ]; then
  echo "LANE-EXITED-2 (codex $LANE): no codex binary on PATH, refusing to boot; pane held for diagnosis (clearing column 5 to work around this boots Claude instead)"
  exec bash
fi

# THE STATUS ITEMS ARE A STARTUP OVERRIDE, NOT INPUT TO THE PANE. Codex 0.150.1
# changed its default footer to model plus working directory, which carries no
# usage reading. Its TUI still exposes the real context and weekly readings when
# these shipped status items are selected. Passing them here keeps the operator's
# composer untouched and also works on the measured 0.145.0-alpha.2 binary. The
# version is evidence for the dock to name; it never decides whether the usage
# shape is readable.
CODEX_STATUS_LINE='tui.status_line=["model-with-reasoning","status","context-remaining","weekly-limit","codex-version"]'

# env -u strips inherited provider credentials so the seat's own auth.json is the
# only identity in play; an ambient OPENAI_API_KEY would silently bill and
# authenticate as somebody else. ANTHROPIC_API_KEY goes too: this pane is not a
# Claude pane and nothing in it should be able to become one.
#
# AND THE ENDPOINTS GO WITH THE TOKENS. The list was credentials only, so an
# ambient OPENAI_BASE_URL, OPENAI_API_BASE or ANTHROPIC_BASE_URL survived and
# sent the seat's own auth.json somewhere else: the sentence above says nothing
# in this pane should be able to become a Claude pane, and an endpoint is
# exactly how it could. Nothing on this box sets one today (checked across
# ~/.dmux/bin, ~/bin, .bashrc and .profile on 2026-08-16), which is what makes
# this the cheap half of the argument rather than a live defect.
env -u OPENAI_API_KEY -u ANTHROPIC_API_KEY -u CODEX_ACCESS_TOKEN \
    -u CODEX_API_KEY -u CHATGPT_ACCESS_TOKEN -u CHATGPT_SESSION_TOKEN \
    -u OPENAI_BASE_URL -u OPENAI_API_BASE -u ANTHROPIC_BASE_URL \
    CODEX_HOME="$SEAT" PATH="$PATH" \
    "$CODEX" --sandbox workspace-write -m "$MODEL" \
    -c "model_reasoning_effort=\"$EFFORT\"" \
    -c "$CODEX_STATUS_LINE"
CODE=$?

echo
echo "LANE-EXITED-$CODE (codex $LANE): pane held for diagnosis/respawn"
exec bash
