#!/bin/sh
# lane-attention-hook.sh MODE, where MODE is ask or clear.
#
# THE LANE'S OWN WAITING MARKER. Claude Code hooks call this script:
#   ask    from Notification, when the CLI says a human is needed
#   clear  from PostToolUse, UserPromptSubmit, Stop and SessionEnd, each of
#          which can only fire once the human has answered
#
# It writes $HOME/.dmux/state/lane-attention/<lane>.json atomically (tmp
# then mv), schema lane_attention@1:
#   {"schema":"lane_attention@1","lane":"<lane>","pid":<lane claude pid>,
#    "asking":true,"kind":"permission|question|idle","since":<epoch>,
#    "at":<epoch>,"seq":<counter>,"source":"hook","session":"<session id>",
#    "evidence":"<the CLI's own message, one line>"}
# A CLEARED MARKER STAYS ON DISK with "asking":false and a bumped seq, because
# a file that vanished would be indistinguishable from a lane that never had
# the hook installed, and DMUX draws absence as unknown rather than as calm.
#
# WHY THIS EXISTS AT ALL. Operator, 2026-08-24 21:18, with the rail on screen:
# "the warning only comes on when I actually go into the session that looks
# like it's not doing anything and then it suddenly tells me that there's
# something waiting for me. It should immediately start flashing out the
# second there is input required by me." DMUX derived asking from ONE input,
# a scan of a PAINTED terminal frame, and it only paints the seat the operator
# is already looking at. This marker is the evidence the app was missing: a
# fact on the lane host that a background seat can be read from, with no pane
# attached and nothing typed into one. A flash is a read.
#
# THE CLI'S OWN LIMITS, MEASURED (reader two, 2026-08-24, against the shipped
# binary at ~/.local/share/claude/versions/2.1.241) and written here rather
# than hidden in a report, because every one of them bounds what this file can
# promise:
#   - permission_prompt is fired on a SIX SECOND timer (AZn=6000) and the
#     timer is cancelled when the chooser is answered inside those six
#     seconds, so a fast answer fires nothing at all.
#   - idle_prompt is fired at SIXTY seconds (messageIdleNotifThresholdMs).
#   - THERE IS NO NOTIFICATION TYPE for a question chooser, so this hook
#     cannot announce the screen Operator meets most often on a bypass estate.
#   - Every hook, this one included, is SKIPPED while the workspace trust
#     modal is up, which is the estate's worst stall.
# Those four are why the estate scanner (lane-attention-watch.sh) exists and
# why this hook may never be the only writer of this file.
#
# The lane is the tmux session name. Outside tmux there is no lane, so the
# script exits 0 without writing anything.
#
# ONE LANE, ONE PROCESS, ONE MARKER. The pid is the WRITE PERMISSION as well
# as the liveness proof the reader stands on. ask and clear run only when this
# hook's own claude is the process the marker names. A probe, a sibling or a
# successor whose pid differs leaves the file alone and writes one line to
# $HOME/.dmux/state/lane-attention/hook.log saying what it refused. The
# measured incident behind that rule is in the sibling hook
# (subagent-sidecar-hook.sh, lines 162 to 166): a throwaway claude launched
# from the dmux lane inherited that lane's environment, resolved its lane as
# dmux, and cleared a live ledger while three rounds were running.
#
# A RELIC IS TAKEN OVER, NOT REFUSED. When the recorded writer is DEAD the
# file is a relic: DMUX already refuses to draw it (the far side runs kill -0
# and answers DEAD), so the next ask claims the lane and stamps its own pid.
# clear is never allowed to a foreign pid, live or dead, because a relic needs
# no clearing and a live owner needs protecting.
#
# THE PROBE RULE IN CODE. The lane is the tmux session name and nothing else.
# LANE_NAME and ROUTE_LANE arrive inherited from whatever launched this
# process, so when either names a lane the tmux session does not confirm, the
# hook logs one line and unsets it.
#
# THE SEQ GUARD. Every write bumps seq, and a clear refuses to clear a marker
# whose seq is HIGHER than the one it read on its way in, so a clear that was
# overtaken by a newer ask cannot delete it. The residual race is stated
# rather than hidden: parallel tool calls mean a PostToolUse for tool B can
# clear a marker raised by tool A's chooser, and the payload carries no
# reliable tool use id to tell them apart. Writer two re-asserts the marker
# within a second, which bounds the wrong clear at about a second of dark
# rail.
#
# FAIL SILENT AND FAST. clear runs inside EVERY tool call, so it may never
# block one: no ssh, no network, no output on any stream, every branch ends in
# exit 0, and MALFORMED STDIN WRITES NOTHING in either mode. clear does its
# whole no-op case in pure sh and exits before python3 is ever launched: the
# sibling hook launches python3 unconditionally, which is affordable on
# SubagentStart and is not affordable on every Bash call.

{
MODE="$1"
[ "$MODE" = ask ] || [ "$MODE" = clear ] || exit 0

DIR="$HOME/.dmux/state/lane-attention"
# ask CREATES the tree, clear never does: a clear with no directory has
# nothing to clear, and a hook on every tool call may not make a directory
# for the privilege of finding it empty.
if [ "$MODE" = ask ]; then
  mkdir -p "$DIR" 2>/dev/null || exit 0
fi
[ -d "$DIR" ] || exit 0
[ -w "$DIR" ] || exit 0
LOG="$DIR/hook.log"

# ONE LINE PER REFUSAL, and never on a stream the CLI reads. The log is
# capped by rewriting its own tail, so a lane that refuses a probe every
# minute for a week still leaves a file a person can open.
hook_log() {
  # THE BRACES ARE LOAD-BEARING, and they are the one line this copy does not
  # take from the sibling verbatim. `wc -c < "$LOG" 2>/dev/null` sends WC's
  # stderr to nowhere, but a redirection that cannot be opened is reported by
  # the SHELL before wc ever runs, so the first refusal on a lane whose log
  # does not exist yet printed "cannot open ... hook.log" onto a stream the
  # CLI reads. Grouping puts the shell's own complaint inside the silence.
  SZ=$( { wc -c < "$LOG"; } 2>/dev/null ) || SZ=0
  case "$SZ" in ''|*[!0-9]*) SZ=0 ;; esac
  if [ "$SZ" -gt 262144 ]; then
    tail -n 400 "$LOG" > "$LOG.tmp.$$" 2>/dev/null \
      && mv "$LOG.tmp.$$" "$LOG" 2>/dev/null
    rm -f "$LOG.tmp.$$" 2>/dev/null
  fi
  printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" \
    >> "$LOG" 2>/dev/null
  return 0
}

# The lane is the tmux session name. No tmux, no lane, no file.
[ -n "$TMUX" ] || exit 0
LANE=$(tmux display-message -p '#S' 2>/dev/null) || exit 0
[ -n "$LANE" ] || exit 0
# The same character class DMUX's is_shell_safe accepts; a stranger name is
# not written rather than escaped, because this path becomes a filename.
case "$LANE" in *[!A-Za-z0-9_-]*) exit 0 ;; esac

MARK="$DIR/$LANE.json"

# THE CHEAP CLEAR, and the whole reason it is up here. This mode is wired to
# PostToolUse, so it runs on every Bash, Read and Edit in the estate. When
# there is no marker, or the marker already says asking:false, there is
# nothing to write and this exits after one stat and at most one grep, which
# is two orders of magnitude cheaper than a python3 start.
#
# STDIN IS DRAINED BEFORE THE EXIT. The CLI writes the hook payload into this
# process, and a hook that exited without reading would hand its own caller a
# broken pipe on a channel that exists to be harmless.
SEEN_SEQ=""
if [ "$MODE" = clear ]; then
  if [ ! -f "$MARK" ] || grep -q '"asking"[[:space:]]*:[[:space:]]*false' "$MARK" 2>/dev/null; then
    cat > /dev/null 2>&1
    exit 0
  fi
  # THE SEQ THIS CLEAR CARRIES, read here on the way in rather than under the
  # lock, because that is the number the guard needs: a clear that waited
  # while a newer ask landed must refuse itself, and a seq read after the
  # wait would always agree with the file it is about to overwrite.
  # ATTENTION_SEEN_SEQ overrides it, which is the seam the script test drives
  # an out of order clear through (the sibling hook's SIDECAR_TICK_MIN_S is
  # the same kind of seam).
  SEEN_SEQ=$(sed -n 's/.*"seq"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$MARK" 2>/dev/null | head -n 1)
  [ -n "${ATTENTION_SEEN_SEQ:-}" ] && SEEN_SEQ="$ATTENTION_SEEN_SEQ"
fi

command -v python3 >/dev/null 2>&1 || { cat > /dev/null 2>&1; exit 0; }

# THE PROBE RULE. An inherited lane name that the tmux session does not
# confirm is refused by name and then unset, so nothing below can read it.
CLAIMED=""
if [ -n "${LANE_NAME:-}" ] && [ "${LANE_NAME:-}" != "$LANE" ]; then
  CLAIMED="LANE_NAME=${LANE_NAME}"
fi
if [ -n "${ROUTE_LANE:-}" ] && [ "${ROUTE_LANE:-}" != "$LANE" ]; then
  CLAIMED="${CLAIMED:+$CLAIMED and }ROUTE_LANE=${ROUTE_LANE}"
fi
if [ -n "$CLAIMED" ]; then
  hook_log "$LANE" "ignored an inherited lane name on $MODE: this tmux session is $LANE, not $CLAIMED"
fi
unset LANE_NAME ROUTE_LANE

# The claude ancestor walk: the hook's own parent is a transient sh, so the
# lane's claude is found by climbing /proc until a cmdline whose first word
# ends in /claude or is claude. Bounded at 15 hops; not found leaves it "".
CLAUDE_PID=""
P=$$
HOPS=0
while [ "$P" -gt 1 ] 2>/dev/null && [ "$HOPS" -lt 15 ]; do
  FIRST=$(tr '\0' '\n' < "/proc/$P/cmdline" 2>/dev/null | head -1)
  case "$FIRST" in
    claude|*/claude) CLAUDE_PID="$P"; break ;;
  esac
  P=$(awk '{print $4}' "/proc/$P/stat" 2>/dev/null) || break
  [ -n "$P" ] || break
  HOPS=$((HOPS + 1))
done

# The hook JSON arrives on stdin. It goes to a file, not an env var, because a
# notification message or a submitted prompt can be bigger than one exec
# argument allows.
HOOK_IN="$DIR/.in.$$"
trap 'rm -f "$HOOK_IN"' EXIT
cat > "$HOOK_IN" 2>/dev/null || exit 0

MODE="$MODE" LANE="$LANE" DIR="$DIR" HOOK_IN="$HOOK_IN" CLAUDE_PID="$CLAUDE_PID" \
HOOK_LOG="$LOG" SEEN_SEQ="$SEEN_SEQ" \
python3 - <<'PYEOF'
import errno, fcntl, json, os, time

mode = os.environ["MODE"]
lane = os.environ["LANE"]
path = os.path.join(os.environ["DIR"], lane + ".json")

# MALFORMED STDIN WRITES NOTHING, in either mode: inventing an ask out of a
# parse error would put a flash on Operator's rail that no screen anywhere can
# answer, which is the one failure this feature may not have. An EMPTY stdin
# is lawful for clear (session teardown may close the pipe early); anything
# non-empty must parse.
try:
    with open(os.environ["HOOK_IN"], "r", encoding="utf-8", errors="replace") as f:
        raw = f.read()
    hook = json.loads(raw) if raw.strip() else {}
except Exception:
    raise SystemExit(0)
if not isinstance(hook, dict):
    raise SystemExit(0)


def hook_log(text):
    """One dated line, or nothing. A diagnostic may never cost an event."""
    try:
        target = os.environ.get("HOOK_LOG")
        if not target:
            return
        with open(target, "a", encoding="utf-8") as lf:
            lf.write("%s %s %s\n" % (
                time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), lane, text))
    except Exception:
        pass


def one_line(text, cap=240):
    """One line, single spaced, and canon 17a: an em or en dash (the escapes
    below, so neither character appears in this file) is rewritten to a plain
    hyphen before it can reach a surface Operator reads. Capped, because evidence
    is a trace and not a transcript."""
    text = str(text).replace("\u2014", "-").replace("\u2013", "-")
    text = " ".join(text.split())
    return text[:cap]


# THE NOTIFICATION TYPES THIS HOOK UNDERSTANDS, mapped by name and never
# coerced. A type that is not in this table writes NOTHING: auth_success and
# agent_completed are notifications about the past, and a marker raised off
# one would leave the rail yellow with nothing to answer. The settings matcher
# narrows this to three already; this table is the second half of the same
# refusal, kept here so the script is safe under a matcher somebody widens.
KINDS = {
    "permission_prompt": "permission",
    "worker_permission_prompt": "permission",
    "idle_prompt": "idle",
}

# The lock covers read-modify-write against a sibling hook firing in the same
# instant. Tried, never waited for: ten non-blocking attempts over at most a
# fifth of a second, then this event is dropped rather than the tool call
# held. A dropped ask costs at most one scanner tick, because writer two
# re-asserts the same marker from the screen itself.
lock = open(path + ".lock", "w")
held = False
for _ in range(10):
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        held = True
        break
    except OSError:
        time.sleep(0.02)
if not held:
    raise SystemExit(0)

try:
    with open(path, "r", encoding="utf-8") as f:
        body = json.load(f)
except Exception:
    body = {}
if not isinstance(body, dict):
    body = {}


def pid_alive(p):
    """kill -0, with EPERM read as alive: a process owned by someone else is
    still a process."""
    try:
        os.kill(p, 0)
        return True
    except OSError as exc:
        return exc.errno == errno.EPERM
    except Exception:
        return False


_mine = os.environ.get("CLAUDE_PID") or ""
mine = int(_mine) if _mine.isdigit() and int(_mine) > 1 else None
owner = body.get("pid")
if not isinstance(owner, int) or owner <= 1:
    owner = None
owner_alive = owner is not None and pid_alive(owner)

# NO CLAUDE ANCESTOR IS NO PROOF OF OWNERSHIP, and here it is also no proof of
# anything at all: the reader's whole liveness law is the writer pid, so a
# marker with no pid is refused far side as "that file names no writer pid".
# A write with nothing to sign it is not worth making.
if mine is None:
    hook_log("refused %s: this hook found no claude of its own to prove it owns the marker" % mode)
    raise SystemExit(0)

if owner is not None and owner != mine:
    if owner_alive:
        hook_log("refused %s: this marker belongs to live writer pid %d, and this hook runs under %d"
                 % (mode, owner, mine))
        raise SystemExit(0)
    if mode != "ask":
        hook_log("refused %s: writer pid %d is gone, so only an ask may claim this lane"
                 % (mode, owner))
        raise SystemExit(0)
    # AN ASK TAKES THE RELIC OVER. The dead writer's question died with it.
    hook_log("claimed this lane on ask: writer pid %d is gone" % owner)
    body = {}

seq = body.get("seq")
if not isinstance(seq, int) or seq < 0:
    seq = 0
now = int(time.time())
session = hook.get("session_id")
session = session if isinstance(session, str) and session.strip() else None

if mode == "ask":
    kind = KINDS.get(hook.get("notification_type"))
    if kind is None:
        raise SystemExit(0)
    # SINCE IS WHEN THE ASK BEGAN, not when this event landed, and it survives
    # a re-notification of the SAME kind: the CLI can raise a second
    # permission_prompt while the first chooser is still up, and a `since`
    # that restarted would make a stall look freshly born every time.
    was_asking = body.get("asking") is True and body.get("kind") == kind
    since = body.get("since") if was_asking else None
    if not isinstance(since, int) or since <= 0 or since > now:
        since = now
    out = {
        "schema": "lane_attention@1",
        "lane": lane,
        "pid": mine,
        "asking": True,
        "kind": kind,
        "since": since,
        "at": now,
        "seq": seq + 1,
        "source": "hook",
        "evidence": one_line(hook.get("message") or "the CLI raised a notification"),
    }
    if session:
        out["session"] = session
else:
    # THE SEQ GUARD. A clear carries the seq it read on the way in; a marker
    # that has moved past it was re-asked while this clear was queued behind
    # the lock, and clearing it would delete an ask nobody has answered.
    seen = os.environ.get("SEEN_SEQ") or ""
    seen = int(seen) if seen.isdigit() else None
    if seen is not None and seq > seen:
        hook_log("refused a clear: this marker is at seq %d and the clear read seq %d"
                 % (seq, seen))
        raise SystemExit(0)
    if body.get("asking") is not True:
        raise SystemExit(0)
    kind = body.get("kind")
    kind = kind if kind in ("permission", "question", "idle") else None
    since = body.get("since")
    since = since if isinstance(since, int) and since > 0 else None
    event = hook.get("hook_event_name")
    event = one_line(event, 40) if isinstance(event, str) else "a later event"
    out = {
        "schema": "lane_attention@1",
        "lane": lane,
        "pid": mine,
        "asking": False,
        "kind": kind,
        "since": since,
        "at": now,
        "seq": seq + 1,
        "source": "hook",
        # WHY THIS IS AN INFERENCE AND SAYS SO. The CLI fires nothing when a
        # prompt is answered, so the end of an ask is read off the first event
        # that could only happen AFTER one: a tool running, a prompt being
        # taken, a turn ending, a session closing.
        "evidence": one_line("%s on this lane, which the CLI runs only once the ask is answered" % event),
    }
    if session:
        out["session"] = session

# ATOMIC, temp file in the SAME directory then a rename, so a reader mid-sweep
# sees the whole old file or the whole new one and never half of either.
tmp = path + ".tmp.%d" % os.getpid()
try:
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(out) + "\n")
    os.replace(tmp, path)
except Exception:
    try:
        os.unlink(tmp)
    except Exception:
        pass
    raise SystemExit(0)
PYEOF

exit 0
}
