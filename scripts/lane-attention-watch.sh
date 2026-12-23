#!/bin/sh
# lane-attention-watch.sh [--once] [--match FILE]
#
# WRITER TWO of the estate's waiting markers. One process on the estate host,
# ticking once a second over the live tmux sessions, writing
# $HOME/.dmux/state/lane-attention/<lane>.json for any lane whose screen is
# holding a question a human must answer.
#
# WHY THERE ARE TWO WRITERS AT ALL. Writer one is the CLI's own Notification
# hook (lane-attention-hook.sh), and it is the better evidence when it fires:
# it is the CLI saying so rather than anyone reading a screen. Measured against
# the shipped binary, it cannot be the only writer:
#   - a permission chooser is announced on a SIX SECOND timer, and answering
#     inside those six seconds cancels it, so it fires nothing at all;
#   - an idle lane is announced at SIXTY seconds;
#   - there is NO notification type for a question chooser, which on a
#     bypassPermissions estate is the screen Operator actually meets;
#   - every hook is skipped while the workspace trust modal is up, which is the
#     estate's worst stall.
# So this reads the screen, once a second, and the two write one file that says
# which of them wrote it.
#
# MEASURED BEFORE IT WAS BUILT, because the whole thing rests on one property.
# `tmux capture-pane` reads the pane's UNDERLYING screen and a Claude TUI runs
# on the alternate screen, so it was not obvious that a chooser would be
# visible at all. Measured on this server 2026-08-24 against three live lanes
# (system, dmux, sales): `tmux capture-pane -p -t "<lane>" -S -14` returned the
# live TUI, composer glyph, statusline and task rows included. The alternate
# screen is readable, so this writer is buildable.
#
# THE GRAMMAR IS A PORT, NOT AN INVENTION. It is the short core of DMUX's own
# `actionableDialog` (src/lib/chrome.ts): two or more rows that are a numbered
# choice, plus one row that either ends in a question mark or carries the
# confirm instruction. Two spellings of one grammar is a hazard this estate has
# already paid for, so the two are bound by a shared fixture test
# (tests/attentionGrammar.test.ts) that runs the same captured screens through
# the TypeScript scanner and through `--match` here and fails on any
# disagreement.
#
# TWO NARROWINGS, NAMED RATHER THAN HIDDEN. The TypeScript `\s` matches every
# Unicode space and awk's `[[:space:]]` does not, so a chooser indented with a
# non-breaking space would be seen there and missed here. And the confirm
# phrases are bounded by a character class rather than by a real word boundary.
# Both are narrowings: this writer can only ever miss a screen the app would
# have caught, never invent one it would not.
#
# WHAT IT NEVER DOES. It never types into a pane, never answers a dialog, never
# sends a key. The danger in this area is not reading a screen, it is answering
# one: a confirm key on an apparently parked composer would fabricate Operator's
# approval. A flash is a read.
#
# THE PID IT WRITES IS THE LANE'S OWN CLAUDE, NEVER THIS WATCHER'S, and that is
# load-bearing twice over. The reader's liveness law is `kill -0` on the pid
# the marker names, so a marker signed by this watcher would stay "alive"
# through a lane's death. And the hook refuses to write over a marker naming a
# foreign LIVE pid, so a watcher that signed its own name would silence writer
# one on every lane at once. The claude is found by walking down from the
# lane's own pane pids; a lane whose claude cannot be found is left alone.
#
# --once runs a single pass and exits, which is how a caretaker or a test
# drives it. --match FILE runs the grammar over a captured screen and exits 0
# when it is actionable, 1 when it is not, and is the seam the shared fixture
# test uses. Neither touches tmux in the --match case.
#
# THE CHEAP TICK, 11 October 2026. Until that day this file started a handful
# of processes for every lane on every pass: a tmux client and an awk to
# capture and judge the screen, one or two greps to ask whether there was a
# scan ask to clear, an rm for the capture file, and sort, comm, awk, sort and
# mv around the activity gate. On 34 sessions one full pass started 163
# processes, and the steward's sample saw about 24 a second all day. The
# verdicts were never the cost. The plumbing was.
#
# So the tick now asks its questions in bulk, and the per lane code runs only
# where there is something to write:
#   - the activity gate is one tmux call read into a shell variable and
#     compared with the last tick inside the shell, with no file and no helper;
#   - every lane picked for the tick is captured by ONE tmux client, a chain of
#     capture-pane commands, each closed by a display-message line that names
#     the lane it closes;
#   - ONE awk judges every screen in that stream with the same grammar text the
#     --match seam uses, reads each lane's marker for a scan ask to clear, and
#     prints only the lanes that have something to write;
#   - those lanes, and only those, go through scan_lane, which is the old per
#     lane path kept byte for byte: capture, judge, find the claude, write.
# A lane with nothing to say costs no process of its own. A lane with a chooser
# on it costs what it always did.
#
# THE BULK PASS MAY ONLY EVER SAY "NOTHING TO DO". It never writes a marker and
# never clears one: every write still comes from scan_lane reading its own
# fresh capture. And it has to prove it saw a lane before its silence counts.
# A lane is passed over only when its closing line arrived in its turn and the
# awk printed its own last line. A session that closes mid chain stops tmux at
# that command (tmux runs nothing after a command that fails), a screen that
# prints something shaped like a closing line upsets the count, a tmux that
# does not speak chains prints no closing line at all: in each of those cases
# the lanes not proven go through scan_lane one by one, which is the old cost
# for that tick and the old behaviour exactly.

set -u

DIR="$HOME/.dmux/state/lane-attention"
STATE="$DIR/.watch"
TICK="${ATTENTION_WATCH_TICK_S:-1}"
# A FULL PASS EVERY THIRD TICK, AND THE NUMBER IS BOUND TO THE APP'S OWN
# EXPIRY. A lane holding a STILL chooser repaints nothing (a permission or trust
# dialog paints once and then waits), so the activity gate below never selects
# it and the full pass is the only thing that re-stamps its `at`. DMUX expires a
# source:"scan" marker at ATTENTION_READ_MAX_AGE_MS, 9000ms
# (src/lib/laneIntel.ts), so at ten ticks the marker crossed the expiry before
# its next re-stamp and the rail blinked off and back on with a ten second
# period. Three ticks is the spec's own invariant made true: the scanner
# refreshes three times inside the window the app will trust.
# tests/attentionWatch.script.test.ts binds this number to that one.
FULL_EVERY="${ATTENTION_WATCH_FULL_EVERY:-3}"
TAIL_ROWS="${ATTENTION_WATCH_TAIL:--14}"
# THE LONGEST COMMAND ONE BULK CAPTURE MAY CARRY, in bytes. tmux 3.4 refuses a
# command over its own message size: measured on this server, a chain of
# 12,798 bytes ran whole and one of 17,373 bytes was refused. The lanes picked
# for a tick are sent in as many chains as this budget needs, and the count
# below over-states each lane's share on purpose. Today that is one chain.
BATCH_BYTES="${ATTENTION_WATCH_BATCH_BYTES:-12000}"
NL='
'

# ---------------------------------------------------------------------------
# THE GRAMMAR. Exit 0 when the rows in $1 are an actionable dialog.
#
# Port of src/lib/chrome.ts `actionableDialog`, kept row for row:
#   1. every row is trimmed and blank rows are dropped;
#   2. a CHOICE is a row matching ^(?:[caret]\s*)?\d+\.\s+\S, and two are
#      needed, because one numbered line is prose and two are a chooser;
#   3. an ANCHOR is a row ending in `?` or carrying `enter to confirm` or
#      `esc to cancel`, case insensitive.
# Both halves are required so numbered conversation prose cannot mint a
# question out of a list.
#
# AND ONE VETO THE SHORT CORE DOES NOT CARRY IN ITS OWN LINES, because in the
# app it is carried by WHERE the grammar is applied. DMUX runs it over a window
# of the screen, not over the whole tail, and it deliberately does NOT call a
# numbered question above a LIVE COMPOSER actionable: that shape is Claude
# writing a numbered list into the conversation, which is prose, and the app
# pins it (tests/chrome.test.ts, "does not call a numbered conversation above a
# valid composer actionable"). A tail scanner with no window would flash on
# every numbered list the estate ever printed. So an empty composer row after
# the LAST numbered choice vetoes the match. Anchoring on the last match rather
# than the first is this estate's own rule, learned from a watcher that read
# its own earlier nudge and re-alarmed on the echo.
# ---------------------------------------------------------------------------
# ONE TEXT, TWO CALLERS. The grammar is kept as awk functions in one shell
# variable, so the --match seam and the bulk pass further down run the same
# lines and cannot drift apart. The rows of the old single program are here
# unchanged: grammar_row is its body and grammar_yes is its END.
GRAMMAR='
function grammar_reset() {
  rows = 0; choices = 0; anchor = 0; lastChoice = 0; lastComposer = 0
}
function grammar_row(raw,    line, choice, low) {
  line = raw
  gsub(/\r/, "", line)
  sub(/^[[:space:]]+/, "", line)
  sub(/[[:space:]]+$/, "", line)
  if (line == "") return
  rows++
  choice = line
  sub(/^(❯|›)[[:space:]]*/, "", choice)
  if (choice ~ /^[0-9]+\.[[:space:]]+[^[:space:]]/) { choices++; lastChoice = rows }
  if (line ~ /^(❯|›)[[:space:]]*$/) lastComposer = rows
  if (line ~ /\?$/) anchor = 1
  low = tolower(line)
  if (low ~ /(^|[^a-z0-9_])(enter to confirm|esc to cancel)([^a-z0-9_]|$)/) anchor = 1
}
function grammar_yes() {
  if (choices < 2 || anchor != 1) return 0
  if (lastComposer > lastChoice) return 0
  return 1
}
'

actionable_file() {
  awk "$GRAMMAR"'
    { grammar_row($0) }
    END { exit (grammar_yes() ? 0 : 1) }
  ' "$1"
}

case "${1:-}" in
  --match)
    [ -n "${2:-}" ] || exit 2
    [ -f "$2" ] || exit 2
    actionable_file "$2"
    exit $?
    ;;
esac

ONCE=0
[ "${1:-}" = "--once" ] && ONCE=1

mkdir -p "$DIR" 2>/dev/null || exit 0
[ -w "$DIR" ] || exit 0
command -v tmux >/dev/null 2>&1 || exit 0
command -v python3 >/dev/null 2>&1 || exit 0

# THE LANE'S OWN CLAUDE, walked DOWN from the lane's pane pids. Bounded in both
# directions: at most 8 panes and 6 generations, because this runs on a clock
# and a process walk that grew with the box would be the one thing a watcher
# may not become. Prints nothing when there is no claude under that lane.
lane_claude() {
  _lane="$1"
  _gen=$(tmux list-panes -t "=$_lane:" -F '#{pane_pid}' 2>/dev/null | head -n 8)
  _depth=0
  while [ -n "$_gen" ] && [ "$_depth" -lt 6 ]; do
    _next=""
    for _p in $_gen; do
      _first=$(tr '\0' '\n' < "/proc/$_p/cmdline" 2>/dev/null | head -1)
      case "$_first" in
        claude|*/claude) printf '%s\n' "$_p"; return 0 ;;
      esac
      _kids=$(cat "/proc/$_p/task/$_p/children" 2>/dev/null)
      _next="$_next $_kids"
    done
    _gen="$_next"
    _depth=$((_depth + 1))
  done
  return 1
}

# HAS THIS LANE GOT A SCAN ASK TO CLEAR? Pure sh, and it is the gate that keeps
# python3 off the hot path.
#
# The interpreter's first act on the not-actionable verdict is almost always to
# exit at the `source != scan` guard inside write_marker: there is nothing to
# clear unless THIS writer raised the marker in the first place. On an estate
# whose lanes are drawing output that was one python3 start per lane per second,
# for ever, to discover there was nothing to do. This is the same refusal in the
# shell, and it is the same shape the hook keeps for its own hot path
# (scripts/lane-attention-hook.sh, the cheap clear), for the same stated reason:
# a writer wired to every tick may not pay for an interpreter to find out it has
# nothing to say.
#
# IT IS THE PYTHON'S CONDITION AND NOT AN APPROXIMATION OF IT. The marker is
# written by json.dumps, so `"asking": true` and `"source": "scan"` are the
# exact spellings on disk; anything this grep cannot see falls through to the
# interpreter, which owns the verdict. A false NO here costs nothing (there was
# nothing to clear); a false YES costs one python3 start.
scan_ask_to_clear() {
  _m="$DIR/$1.json"
  [ -f "$_m" ] || return 1
  grep -q '"asking"[[:space:]]*:[[:space:]]*true' "$_m" 2>/dev/null || return 1
  grep -q '"source"[[:space:]]*:[[:space:]]*"scan"' "$_m" 2>/dev/null || return 1
  return 0
}

# One lane's verdict written into its marker. $1 lane, $2 claude pid,
# $3 `yes` or `no`, $4 the evidence file (the captured rows).
write_marker() {
  LANE="$1" PID="$2" VERDICT="$3" EVIDENCE="$4" DIR="$DIR" python3 - <<'PYEOF'
import errno, fcntl, json, os, time

lane = os.environ["LANE"]
path = os.path.join(os.environ["DIR"], lane + ".json")
verdict = os.environ["VERDICT"] == "yes"
mine = int(os.environ["PID"])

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
    try:
        os.kill(p, 0)
        return True
    except OSError as exc:
        return exc.errno == errno.EPERM
    except Exception:
        return False


owner = body.get("pid")
owner = owner if isinstance(owner, int) and owner > 1 else None
# THE SAME OWNERSHIP LAW THE HOOK KEEPS. A marker naming another LIVE claude
# belongs to that session; a relic is taken over. This watcher signs with the
# lane's own claude, so in the ordinary case owner and mine are one pid.
if owner is not None and owner != mine and pid_alive(owner):
    raise SystemExit(0)

asking = body.get("asking") is True
source = body.get("source")
kind = body.get("kind")

if verdict:
    # THE HOOK OWNS A LIVE ASK IT RAISED. The CLI told it which screen is up,
    # which is more specific than "a chooser is on the pane", so a scanner that
    # rewrote a live hook marker would trade a precise fact for a vaguer one
    # AND would move that marker onto the dated staleness law. The screen and
    # the hook agree here, so there is nothing to write.
    if asking and source == "hook":
        raise SystemExit(0)
    since = body.get("since") if (asking and kind == "question") else None
    if not isinstance(since, int) or since <= 0:
        since = int(time.time())
    try:
        with open(os.environ["EVIDENCE"], "r", encoding="utf-8", errors="replace") as ef:
            rows = [r.strip() for r in ef.read().splitlines() if r.strip()]
    except Exception:
        rows = []
    evidence = " | ".join(rows[-4:])[:240]
    out = {
        "schema": "lane_attention@1", "lane": lane, "pid": mine, "asking": True,
        "kind": "question", "since": since, "at": int(time.time()),
        "seq": (body.get("seq") if isinstance(body.get("seq"), int) else 0) + 1,
        "source": "scan",
        "evidence": evidence or "a numbered chooser is on this lane's screen",
    }
else:
    # IT CLEARS ONLY WHAT IT WROTE. A hook marker is ended by the CLI's own
    # events and by the far side's `kill -0`; a screen this grammar cannot see
    # is not proof that no screen is there, and the capture window is the last
    # fourteen rows. Clearing another writer's ask off an absence would be the
    # exact defect the whole feature exists to prevent, in reverse.
    if not asking or source != "scan":
        raise SystemExit(0)
    out = {
        "schema": "lane_attention@1", "lane": lane, "pid": mine, "asking": False,
        "kind": kind if kind in ("permission", "question", "idle") else None,
        "since": body.get("since") if isinstance(body.get("since"), int) else None,
        "at": int(time.time()),
        "seq": (body.get("seq") if isinstance(body.get("seq"), int) else 0) + 1,
        "source": "scan",
        "evidence": "this lane's screen no longer holds a chooser",
    }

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
}

# One lane, captured and judged. A paused lane is skipped entirely: DMUX
# suppresses it anyway, and a watcher that captured a lane the estate has stood
# down would be spending work on the one lane nobody may act on.
scan_lane() {
  _lane="$1"
  case "$_lane" in *[!A-Za-z0-9_-]*) return 0 ;; esac
  [ -f "$HOME/.dmux/state/$_lane.paused" ] && return 0
  _cap="$DIR/.cap.$$"
  tmux capture-pane -p -t "=$_lane:" -S "$TAIL_ROWS" > "$_cap" 2>/dev/null || {
    rm -f "$_cap"
    return 0
  }
  # THE VERDICT IS TAKEN BEFORE THE WRITER IS LOOKED FOR, so the ordinary tick
  # over a lane that is simply working walks no /proc tree and starts no
  # interpreter: it captures, judges, finds nothing to say, and returns.
  if actionable_file "$_cap"; then
    _pid=$(lane_claude "$_lane") || { rm -f "$_cap"; return 0; }
    write_marker "$_lane" "$_pid" yes "$_cap"
  elif scan_ask_to_clear "$_lane"; then
    _pid=$(lane_claude "$_lane") || { rm -f "$_cap"; return 0; }
    write_marker "$_lane" "$_pid" no "$_cap"
  fi
  rm -f "$_cap"
  return 0
}

# THE CHEAP GATE. One `tmux list-panes -a` per tick gives every session's
# window activity stamp; only the sessions whose stamp MOVED are captured, plus
# a full pass every third tick so a lane that went quiet holding a chooser is
# still re-proven inside the window the app will trust. Without this, twelve
# lanes times a capture every second is twelve captures a second for ever, and
# the estate's own measurement puts a local capture at about 4.6ms, which is
# affordable and is still work nobody asked for.
#
# HOW THE GATE IS READ NOW. The stamps are held in a shell variable from one
# tick to the next and compared row by row in the shell, so the gate itself is
# the one tmux call and nothing else. A session counts as moved when any of its
# rows (one for each pane) is not among the last tick's rows, which is what
# `comm -13` over the two sorted files said. The very first tick has no last
# tick to compare with and is a full pass.

# The lanes this tick looks at, left in LANES. Reads NOW, LAST and FULL.
#
# A row is "<session name> <stamp>", and the name is everything before the last
# space. A name that is not a lane name (scan_lane's own first refusal: any
# character but a letter, a digit, a dash or an underscore) is dropped here,
# whole, so it is never captured and can never stop a chain. The old loop split
# such a name into words and tried each word, which could only fail or repeat a
# lane that has a row of its own.
pick_lanes() {
  LANES=""
  _pk_ifs=$IFS
  IFS=$NL
  set -f
  for _pk_row in $NOW; do
    if [ "$FULL" != 1 ]; then
      case "$NL$LAST$NL" in
        *"$NL$_pk_row$NL"*) continue ;;
      esac
    fi
    _pk_name=${_pk_row% *}
    case "$_pk_name" in
      ''|*[!A-Za-z0-9_-]*) continue ;;
    esac
    case " $LANES " in
      *" $_pk_name "*) ;;
      *) LANES="$LANES $_pk_name" ;;
    esac
  done
  set +f
  IFS=$_pk_ifs
}

# ---------------------------------------------------------------------------
# THE BULK PASS. Nothing from here to the loop writes a marker.
#
# The second half of the one awk. It reads the stream ONE tmux client prints
# for a chain of captures and answers, for every lane in it, the only question
# the tick has: is there anything to write for this lane?
#
# THE STREAM. For each lane, in the order the shell asked: the rows of its
# capture, then one closing line, "<sep> <lane>", printed by display-message.
# <sep> is made fresh for every chain from this process id, the tick number
# and a random id from the kernel, so no screen can hold it ahead of time.
#
# THE ANSWER. A lane has something to write when its screen is actionable (the
# grammar above) or when its marker holds a scan ask to clear. The second is
# scan_ask_to_clear's own two patterns, the same text, read here with getline
# so that no grep is started. Those lanes are printed.
#
# WHAT COUNTS AS SEEN. A lane is seen only when its closing line arrives while
# it is the lane being read. Lanes never reached (tmux stopped at a session
# that had just closed, or printed no closing line at all) are printed too, so
# the per lane path looks at them. A line that starts with <sep> where no
# closing line is due, or any row after the last lane has closed, means the
# stream is not the one that was asked for, and then EVERY lane is printed.
# The last line is always <sep> alone, and the shell trusts the list only when
# it finds that line.
# ---------------------------------------------------------------------------
PREFILTER='
function scan_ask(file,    row, asking, scan) {
  asking = 0; scan = 0
  while ((getline row < file) > 0) {
    if (row ~ /"asking"[[:space:]]*:[[:space:]]*true/) asking = 1
    if (row ~ /"source"[[:space:]]*:[[:space:]]*"scan"/) scan = 1
  }
  close(file)
  return (asking && scan)
}
BEGIN {
  dir = ENVIRON["WATCH_DIR"]
  sep = ENVIRON["WATCH_SEP"]
  n = split(ENVIRON["WATCH_LANES"], want, " ")
  at = 1; confused = 0; ntodo = 0
  grammar_reset()
}
{
  if (at <= n && $0 == (sep " " want[at])) {
    if (grammar_yes() || scan_ask(dir "/" want[at] ".json")) todo[++ntodo] = want[at]
    at++
    grammar_reset()
    next
  }
  if (at > n || index($0, sep) == 1) { confused = 1; exit }
  grammar_row($0)
}
END {
  if (confused) {
    for (k = 1; k <= n; k++) print want[k]
  } else {
    for (k = 1; k <= ntodo; k++) print todo[k]
    for (k = at; k <= n; k++) print want[k]
  }
  print sep
}
'

# One chain: $1 is the lanes, already checked, separated by spaces. Captures
# them all with one tmux client, has the one awk say which have something to
# write, and runs scan_lane on those. A list that does not end in the closing
# line is not believed, and then every lane in the chain goes to scan_lane.
scan_batch() {
  _sb_lanes=$1
  _sb_sep="attention-watch-$$-$TICKS"
  _sb_uuid=""
  [ -r /proc/sys/kernel/random/uuid ] && read -r _sb_uuid < /proc/sys/kernel/random/uuid
  [ -n "$_sb_uuid" ] && _sb_sep="$_sb_sep-$_sb_uuid"
  set --
  for _sb_lane in $_sb_lanes; do
    [ $# -gt 0 ] && set -- "$@" \;
    set -- "$@" capture-pane -p -t "=$_sb_lane:" -S "$TAIL_ROWS" \; \
      display-message -p -t "=$_sb_lane:" "$_sb_sep $_sb_lane"
  done
  tmux "$@" 2>/dev/null \
    | WATCH_DIR="$DIR" WATCH_SEP="$_sb_sep" WATCH_LANES="$_sb_lanes" awk "$GRAMMAR$PREFILTER" \
      > "$TODO" 2>/dev/null
  _sb_todo=""
  _sb_whole=0
  while IFS= read -r _sb_row; do
    if [ "$_sb_row" = "$_sb_sep" ]; then
      _sb_whole=1
    else
      _sb_todo="$_sb_todo $_sb_row"
    fi
  done 2>/dev/null < "$TODO"
  [ "$_sb_whole" = 1 ] || _sb_todo=$_sb_lanes
  for _sb_lane in $_sb_todo; do
    scan_lane "$_sb_lane"
  done
  return 0
}

# Every lane in LANES that may be looked at, sent to scan_batch in as few
# chains as BATCH_BYTES allows. The two refusals are scan_lane's own first two
# lines (a name that is not a lane name, a paused lane), taken here as well so
# that neither is ever captured.
scan_lanes() {
  _sl_chunk=""
  _sl_bytes=0
  for _sl_lane in $LANES; do
    case "$_sl_lane" in *[!A-Za-z0-9_-]*) continue ;; esac
    [ -f "$HOME/.dmux/state/$_sl_lane.paused" ] && continue
    _sl_chunk="$_sl_chunk $_sl_lane"
    _sl_bytes=$((_sl_bytes + 3 * ${#_sl_lane} + 160))
    if [ "$_sl_bytes" -ge "$BATCH_BYTES" ]; then
      scan_batch "$_sl_chunk"
      _sl_chunk=""
      _sl_bytes=0
    fi
  done
  [ -n "$_sl_chunk" ] && scan_batch "$_sl_chunk"
  return 0
}

TICKS=0
LAST=""
SEEN=0
mkdir -p "$STATE" 2>/dev/null || exit 0
TODO="$STATE/todo.$$"
trap 'rm -f "$DIR/.cap.$$" "$TODO"' EXIT

while :; do
  TICKS=$((TICKS + 1))
  NOW=$(tmux list-panes -a -F '#{session_name} #{window_activity}' 2>/dev/null)
  if [ "$ONCE" = 1 ] || [ $((TICKS % FULL_EVERY)) -eq 0 ] || [ "$SEEN" = 0 ]; then
    FULL=1
  else
    FULL=0
  fi
  pick_lanes
  LAST=$NOW
  SEEN=1
  scan_lanes
  [ "$ONCE" = 1 ] && exit 0
  sleep "$TICK"
done
