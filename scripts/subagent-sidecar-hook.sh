#!/bin/sh
# subagent-sidecar-hook.sh MODE, where MODE is start, stop, clear, tick, work or status.
#
# The lane's own subagent ledger. Claude Code hooks call this script:
#   start  from SubagentStart, upserts one top-level item or nested helper
#   stop   from SubagentStop, removes exactly that agent id at either depth
#   clear  from SessionEnd, empties the list and the work list
#   tick   from a slow caretaker clock, proves the items and changes nothing else
#   work   from PreToolUse on Bash and Monitor, records what a BACKGROUND shell
#          or a monitor was started to do, in the words the agent wrote for it
#   status reads one settings receipt and reports its hook conformance word
#
# THE WORK LIST IS WHY OPERATOR ASKED FOR THIS MODE, and his words are the whole
# specification. 2026-08-25: "Congratulations on getting sub-agents working...
# the wording for sub-agents is perfect. The titles are clear and I know what's
# happening. I want shells and monitors to follow along in that same style where
# it's understandable for me."
#
# WHAT HE WAS READING INSTEAD, measured on this estate the same morning. The
# estate statusline writes the shells sidecar off a process walk and labels each
# row from three sources in order: a declared SHELL_LABEL, the estate's
# purpose dictionary keyed by script basename, then RAW, which is the command's
# first token. Every shell a Claude Code lane starts with run_in_background
# falls to raw, so the dmux lane's file held `label: "while"`, the sales lane's
# held `while`, `while` and `grep`, and the dock drew the elided command line in
# mono over them. The agent that launched each one had written a sentence for it
# in the tool call's own description field, and nothing carried that sentence to
# any surface.
#
# SO THE WORDS TRAVEL AND NOTHING ELSE DOES. A work record is a NAMING RECORD,
# never a count and never a liveness reading: DMUX still counts shells and
# monitors off the statusline's sidecar, still draws `NO SHELLS OR MONITORS`
# off it, and joins a work record to a sidecar row only to title it. That
# division is deliberate. A second producer of counts is the third arithmetic
# this estate has already paid for twice (see the ONELIST header in
# src/lib/subagentList.ts), and the hook cannot walk a process table anyway.
#
# ONLY BACKGROUND WORK IS RECORDED, and the test is the tool call's own. A Bash
# call is recorded when `run_in_background` is true and never otherwise, because
# a foreground Bash has no process for any sidecar to draw and recording one
# would restamp this ledger on every command a lane runs. A Monitor is always
# recorded: a Monitor is a background watcher by construction, and its result
# says so ("persistent, runs until TaskStop or session end", measured on CLI
# 2.1.241 on 2026-08-25).
#
# THE TICK CANNOT BE MADE HOT BY ITS CALLER. It does nothing at all within
# SIDECAR_TICK_MIN_S (45s, DMUX's own answers read) of the last reconcile, so
# wiring it to a fast event costs one small read. Nothing schedules it yet: it
# needs a caretaker inside the lane's own tmux session, which the lane's
# statusline command already is.
#
# It writes $HOME/.dmux/state/lane-subagents/<lane>.json atomically (tmp
# then mv), schema lane_subagents@1:
#   {"schema":"lane_subagents@1","lane":"<lane>","pid":<lane claude pid>,
#    "at":<epoch>,"seq":<counter>,"active":<vouched count>,
#    "unproven":<count>,"by_ledger":<count proved by CLI records>,
#    "transcript":"<path>",
#    "items":[{"id":"<agent id>","label":"<STE>","started_at":<epoch>,
#    "model":"<override, ABSENT when the subagent inherits the lane's>",
#    "proof":"open|ledger|pending|unproven",
#    "why":"<one sentence, when not open>","harness":"agent|workflow",
#    "workflow":"<run id>","record":"<agent transcript>","swept":<bool>,
#    "children":<helper count>,"helpers":[{"id":"<helper id>",...}]}],
#    "dropped":[{"id":..,"label":..,"at":<epoch>,"why":"<one sentence>"}],
#    "stopped":["<agent id>",...],
#    "work":[{"id":"<tool use id>","kind":"shell|monitor",
#    "label":"<the call's own description, ABSENT when it wrote none>",
#    "command":"<the command, one line>","started_at":<epoch>,
#    "alive":<bool>,"task":"<background task id, once the result lands>"}],
#    "reconcile":{"at":<epoch>,"ok":<bool>,"why":"<one sentence, when not ok>"}}
# The model field is additive (2026-08-19): readers that do not know it
# ignore it, and absence MEANS inheritance, never unknown. proof, why,
# unproven, transcript, dropped and reconcile are additive the same way
# (2026-08-23); by_ledger, harness, workflow, record, swept and stopped join
# them (2026-08-24), and work joins them (2026-08-25). Every reader reads by
# name and a longer object costs it nothing, so the schema remains
# lane_subagents@1.
#
# WORK RIDES IN THE SUBAGENT LEDGER RATHER THAN IN A FILE OF ITS OWN, and that
# is a transport decision with a reason. DMUX already fetches this exact file
# per lane and sweeps the whole directory estate wide, both in Rust, both under
# the writer-pid liveness law; a third file would need a third fetch, a third
# absence sentence and a third schema for four fields. The subagent count reads
# `items` and nothing else, so a work list beside it cannot move any count, and
# a reader that has never heard of `work` reads this file exactly as it did
# yesterday. The shells sidecar was never a candidate: it is the estate
# statusline's file, written by the steward's own script, and this hook does not
# write another owner's document.
#
# "active" IS THE PROVEN COUNT, and that is a deliberate narrowing. It used to
# be the item count, exact. It is now the count of items the transcript has not
# refused, so an unproven item cannot pulse on Operator's chip. "unproven" carries
# the rest, so the count's uncertainty is readable rather than silent.
#
# TWO PROOFS NOW, NOT ONE (PILLS, 2026-08-24). Operator's dock read
# `0 sub-agents . 6 NOT PROVEN` beside a live Codex agent at 18:38Z while six
# Workflow agents were building in his own lane. Every one of them had fired
# SubagentStart, so the ledger held them; none of them was ever NAMED by the
# lane's transcript, because a Workflow's agents are launched by the workflow
# runner and not by an Agent tool call, so no `agentId:` result and no
# task-notification ever carries their ids. The transcript is the right proof
# for the agents it launches and the wrong proof for the ones it never sees.
#
# THE HARNESS LEDGER IS THE SECOND PROOF, and it is the CLI's own record, not
# this hook's guess. Beside the lane transcript `<session>.jsonl` the CLI keeps
# `<session>/subagents/`: one `agent-<id>.meta.json` per agent it started
# (measured 2026-08-24: agentType, description, model, toolUseId, spawnDepth,
# parentAgentId when nested, stoppedByUser when killed), that agent's own
# transcript `agent-<id>.jsonl`, and under `workflows/<run>/` the same pair for
# every workflow agent plus a `journal.jsonl` whose lines are
# `{"type":"started","agentId":..}` and `{"type":"result","agentId":..}`.
# The keys are the same ids the hook payload carries. So an item the transcript
# cannot name is proven by its record instead, with its own word:
#   open      the lane's transcript names it and has not ended it
#   ledger    the session's own agent records hold it and have not ended it
#   pending   nothing has named it yet, inside the grace window or with a
#             launch outstanding
#   unproven  nothing names it and nothing explains that
# `active` counts open, ledger and pending. `by_ledger` says how many of those
# stand on the record alone, so a reader can tell the two proofs apart.
#
# AND THE RECORD ENDS AN ITEM the transcript never will: a workflow agent is
# gone when its journal carries a `result` for it, when its meta says
# `stoppedByUser`, or when the WORKFLOW's own task-notification ends the run it
# belonged to (the Workflow tool's result names `runId` and `taskId` together,
# so the run maps to the id the notification carries). Each goes to `dropped`
# with a dated sentence, as a transcript ending does.
#
# THE SWEEP HEALS A DROPPED START. Six workflow agents started inside two
# seconds on 2026-08-24 18:46Z and two of them reached the ledger: the lock is
# tried, never waited for, and the label lift below holds it for up to 2.4s,
# so four sibling starts lost the lock and were dropped. The lock is now waited
# for up to SIDECAR_LOCK_WAIT_S (3s), AND every start, stop and tick reads the
# harness records and adds any live agent the ledger has no item for: a
# workflow agent whose journal has started it and not returned it, or a plain
# agent whose record is younger than SIDECAR_SWEEP_WINDOW_S (15 minutes) and
# whose ending the transcript does not carry. An id this ledger stopped or
# dropped is never swept back (`stopped` keeps the last 32), so a stop that
# lands before the journal's result cannot flap the count.
#
# THE RECORD IS ALSO THE EXACT LABEL. `description` in the meta is the Agent
# call's own description, keyed by id, so a start reads it before it guesses
# from the transcript tail; the lift below stays as the fallback for a meta
# that has not landed yet (measured a second behind the hook once). A workflow
# agent has no description: it wears its workflow's name and the head of its
# own prompt, which is what it is doing.
#
# THE ID IS THE CLI'S OWN AGENT ID, corrected 2026-08-23 (LEDGERPID). This
# header used to say the id was `<session_id:seq>`. Measured on CLI 2.1.241
# through the capture seam below, a SubagentStart payload carries
# `agent_id: ae02278a62b52d119`, which is the id the transcript uses too. The
# old wording was copied into a live ledger by hand during a repair and read
# back as though the hook had written it, so it is corrected here by name.
#
# The lane is the tmux session name. Outside tmux there is no lane, so the
# script exits 0 without writing anything.
#
# THE LEDGER IS ID KEYED (feel round 1, FW3). SubagentStart and SubagentStop
# both carry agent_id in the hook JSON, so start UPSERTS by id (a resumed
# agent restarts under its own id and never double counts) and stop removes
# EXACTLY its id (an unknown id is ignored: zero false decrements, which is
# the defect the FIFO cut had: resumed agents fired stops with no matched
# start and walked the count to zero under two live builds). "active" was the
# item count until 2026-08-23 and is now the PROVEN item count, stated above;
# items cap at 32 with the OLDEST label dropped.
#
# A DROPPED EVENT NOW SELF-HEALS, and that is the LEDGERPID change. The lock
# is polled for a bounded wait (SIDECAR_LOCK_WAIT_S, see the PILLS paragraph
# below) and never blocked on, so an event can still be dropped under a lock
# held past that. What is new is that the count no longer depends on every
# event arriving: the reconciler below proves each item against the lane's
# own transcript and the harness records on every start, stop and tick, so a
# missed stop is corrected at the next event instead of standing forever, and
# a missed start is swept in from the record the CLI kept for it.
#
# THE AUTHORITATIVE SOURCE IS THE LANE'S TRANSCRIPT, and the whole proof rests
# on one measured fact: SubagentStart's `agent_id` and the transcript's own
# `agentId` are the SAME string. Measured 2026-08-23 through the capture seam
# below, CLI 2.1.241: a start payload carrying `agent_id: ae02278a62b52d119`
# was launched by a tool call whose result read `agentId: ae02278a62b52d119`.
# So the ledger's key is the transcript's key and nothing has to be guessed.
#
# HOW A SUBAGENT ENDS, both shapes measured on the same day:
#   A SYNCHRONOUS agent (run_in_background false) ends at the tool_result that
#   carries its `agentId`. Measured: launched 10:33:40.199Z, result 10:33:42.239Z
#   with `toolUseResult.status` of `completed`.
#   A BACKGROUND agent's tool_result lands within about a fifth of a second
#   and says `async_launched`, so it is NOT an ending. That agent ends at a
#   `task-notification` whose `<task-id>` is its agent id and whose `<status>`
#   is terminal. Measured: launched 09:39:18.891Z, notified 10:31:13.792Z with
#   `<status>completed</status>`.
# A DEAD ROUND IS NOTIFIED THE SAME WAY, which is the immortal item's cure:
# an agent killed by an API error gets `<status>failed</status>` with the
# reason in its summary, whether or not SubagentStop ever fired. Measured on
# the round Operator watched: agent a0634a75fe728c8e5 launched 2026-08-22
# 21:11:46Z and failed 21:46:10Z on the Fable 5 limit.
#
# THE PID IS THE CRASH REAPING RULE. "pid" is the LANE'S CLAUDE PROCESS,
# found by walking this hook's ancestor chain until a cmdline whose first
# word is the claude binary; hooks arrive through a transient sh -c parent,
# so $PPID names a process that is gone within the second (Codex sidecar
# round 1 P1-1 measured exactly that). A session that crashes fires no
# clear, so a reader that finds the pid dead treats the file as items []:
# the writer is gone and its subagents died with it. When no claude ancestor
# is found the pid field is omitted and DMUX's reader answers a named
# absence for the pidless file (the dock then falls to the painted rows).
# RESIDUAL RACE, stated: kill -0 proves only that SOME process holds the
# number; a pid reused by a stranger after claude exits can keep a stale
# ledger looking live until the reused pid also dies (Codex sidecar round 2
# P2-1; binding pid plus process start time is the hardening if it ever
# bites).
#
# ONE LANE, ONE PROCESS, ONE LEDGER. The pid is now the WRITE permission too,
# not only the reader's crash rule. start, stop and clear run only when this
# hook's own claude is the process the ledger names. A probe, a sibling or a
# successor whose pid differs leaves the file alone and writes one line to
# $HOME/.dmux/state/lane-subagents/hook.log saying what it refused.
#
# WHY, measured 2026-08-23 09:46Z: a throwaway claude launched from the dmux
# lane inherited that lane's environment, resolved its lane as dmux, and its
# SessionEnd hook ran clear on dmux's ledger while three rounds were running.
# Operator's chip read no subagents. The orchestrator restored the items by hand.
#
# A RELIC IS TAKEN OVER, NOT REFUSED. When the recorded writer is DEAD the
# file is a relic: the reader already refuses to count it, so the next start
# or STOP claims the lane, drops the relic items (a dead writer's subagents
# died with it) and stamps its own pid. A stop claims it too since 2026-09-19
# (hands): after a session change the new claude's stop was refused here, the
# relic stood active, and the fan-out gate then refused the very launch whose
# start would have cleared it. Such a stop writes the emptied ledger even when
# its own id is unknown to the relic, which is the normal case after a session
# change, because the emptying is itself the change. clear, work and tick are
# never allowed to a foreign pid, live or dead, because a relic needs no
# clearing and a live owner needs protecting.
#
# THE PROBE RULE IN CODE. The lane is the tmux session name and nothing else.
# LANE_NAME and ROUTE_LANE arrive inherited from whatever launched this
# process, so when either names a lane the tmux session does not confirm, the
# hook logs one line and unsets it. The round boilerplate already tells rounds
# to strip those variables; this hook does not depend on them obeying.
#
# FAIL SILENT AND FAST. This runs inside tool calls and session teardown, so
# it may never block one: no ssh, no network, no output on any stream, every
# branch ends in exit 0, and MALFORMED STDIN WRITES NOTHING in any mode
# (Codex sidecar round 1 P1-3 and P1-4).

# STATUS IS THE READ-ONLY EXCEPTION TO THE QUIET HOOK RULE. It runs only when
# asked directly, before any tmux or lane work, and prints exactly one word.
if [ "$1" = status ]; then
  command -v python3 >/dev/null 2>&1 || { printf '%s\n' unknown; exit 0; }
  SETTINGS="$2"
  if [ -z "$SETTINGS" ]; then
    SETTINGS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"
  fi
  SETTINGS="$SETTINGS" RECEIPT="$SETTINGS.dmux-hooks-receipt.json" \
  KNOWN_HOOK_MANIFEST_VERSION=1 python3 - <<'PYEOF'
import json, os

settings_path = os.environ["SETTINGS"]
receipt_path = os.environ["RECEIPT"]
known = int(os.environ["KNOWN_HOOK_MANIFEST_VERSION"])

if not os.path.isfile(receipt_path):
    print("unknown")
    raise SystemExit(0)
try:
    with open(receipt_path, encoding="utf-8") as f:
        receipt = json.load(f)
except Exception:
    print("incomplete")
    raise SystemExit(0)
if not isinstance(receipt, dict) or receipt.get("schema") != "dmux_hook_install_receipt@1":
    print("incomplete")
    raise SystemExit(0)
version = receipt.get("manifestVersion")
if isinstance(version, int) and version > known:
    print("incompatible")
    raise SystemExit(0)
if version != known:
    print("incomplete")
    raise SystemExit(0)
try:
    with open(settings_path, encoding="utf-8") as f:
        settings = json.load(f)
except Exception:
    print("incomplete")
    raise SystemExit(0)
if not isinstance(settings, dict):
    print("incomplete")
    raise SystemExit(0)
bindings = receipt.get("bindings")
if not isinstance(bindings, list) or not bindings:
    print("incomplete")
    raise SystemExit(0)

def present(binding):
    if not isinstance(binding, dict):
        return False
    event = binding.get("event")
    command = binding.get("command")
    mode = binding.get("mode")
    if not all(isinstance(value, str) and value for value in (event, command, mode)):
        return False
    hooks = settings.get("hooks")
    if not isinstance(hooks, dict):
        return False
    entries = hooks.get(event) or []
    for entry in entries:
        if not isinstance(entry, dict) or entry.get("matcher") != binding.get("matcher"):
            continue
        for hook in entry.get("hooks") or []:
            if (isinstance(hook, dict) and hook.get("type") == "command"
                    and hook.get("command") == command + " " + mode):
                return True
    return False

print("conformant" if all(present(binding) for binding in bindings) else "incomplete")
PYEOF
  exit 0
fi

{
MODE="$1"
[ "$MODE" = start ] || [ "$MODE" = stop ] || [ "$MODE" = clear ] \
  || [ "$MODE" = tick ] || [ "$MODE" = work ] || exit 0

command -v python3 >/dev/null 2>&1 || exit 0
DIR="$HOME/.dmux/state/lane-subagents"
mkdir -p "$DIR" 2>/dev/null || exit 0
[ -w "$DIR" ] || exit 0
LOG="$DIR/hook.log"

# ONE LINE PER REFUSAL, and never on a stream the CLI reads. The log is
# capped by rewriting its own tail, so a lane that refuses a probe every
# minute for a week still leaves a file a person can open.
hook_log() {
  SZ=$(wc -c < "$LOG" 2>/dev/null) || SZ=0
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

# The hook JSON arrives on stdin. It goes to a file, not an env var, because
# a Task prompt can be bigger than one exec argument allows. A TICK carries no
# payload and may be run from a clock with no stdin at all, so it never reads
# one: a hook that blocked on a pipe nobody writes would be the one thing this
# script may never do.
HOOK_IN="$DIR/.in.$$"
trap 'rm -f "$HOOK_IN"' EXIT
if [ "$MODE" = tick ]; then
  : > "$HOOK_IN" 2>/dev/null || exit 0
else
  cat > "$HOOK_IN" 2>/dev/null || exit 0
fi

MODE="$MODE" LANE="$LANE" DIR="$DIR" HOOK_IN="$HOOK_IN" CLAUDE_PID="$CLAUDE_PID" \
HOOK_LOG="$LOG" \
python3 - <<'PYEOF'
import calendar, errno, fcntl, hashlib, json, os, re, time

mode = os.environ["MODE"]
lane = os.environ["LANE"]
path = os.path.join(os.environ["DIR"], lane + ".json")

# MALFORMED STDIN WRITES NOTHING, in every mode: inventing an "unnamed
# subagent" out of a parse error is a phantom in the very ledger that exists
# to kill phantoms. An EMPTY stdin is lawful for clear (session teardown may
# close the pipe early); anything non-empty must parse.
try:
    with open(os.environ["HOOK_IN"], "r", encoding="utf-8", errors="replace") as f:
        raw = f.read()
    hook = json.loads(raw) if raw.strip() else {}
except Exception:
    raise SystemExit(0)
if not isinstance(hook, dict):
    raise SystemExit(0)

# PAYLOAD CAPTURE SEAM (2026-08-19, model-field diagnosis): when the flag
# file exists, dump one raw payload per event for inspection. Additive,
# fail open, no effect without the flag.
try:
    if os.path.exists("/tmp/claude-1000/subagent-hook-capture.flag"):
        with open("/tmp/claude-1000/subagent-hook-capture.ndjson", "a", encoding="utf-8") as _cf:
            _cf.write(json.dumps(hook) + "\n")
except Exception:
    pass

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


def pid_alive(p):
    """kill -0, with EPERM read as alive: a process owned by someone else is
    still a process. The reader's own residual race is stated in the header."""
    try:
        os.kill(p, 0)
        return True
    except OSError as exc:
        return exc.errno == errno.EPERM
    except Exception:
        return False



def ste(text):
    # One line, single spaced, and canon 17a: an em or en dash (the escapes
    # below, so none appears in this file) in a tool description is rewritten
    # to a plain hyphen before it can reach a surface Operator reads.
    text = str(text).replace("\u2014", "-").replace("\u2013", "-")
    return " ".join(text.split())


def _backfill_labels(items, transcript_path):
    """Correct live labels from the id -> tool_use_id -> description chain.

    Returns a new list. Any row whose id cannot be resolved keeps the label it
    already had, so this can only ever make the ledger more accurate.
    """
    if not transcript_path or not items:
        return items
    live = [i.get("id") for i in items if isinstance(i.get("id"), str)]
    if not live:
        return items
    try:
        with open(transcript_path, "rb") as tf:
            tf.seek(0, 2)
            size = tf.tell()
            tf.seek(max(0, size - 1048576))
            tail = tf.read().decode("utf-8", errors="replace")
    except Exception:
        return items
    # id -> the tool_use id that launched it, read off the Agent tool's own
    # result text. The `agentId: ` prefix is required: a bare id match would
    # also hit a shell command that merely PRINTED the id, which is exactly
    # how this was nearly got wrong while being written.
    launched_by = {}
    described = {}
    for line in tail.splitlines():
        if '"tool_use_id"' not in line and '"tool_use"' not in line:
            continue
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        for blk in ((rec.get("message") or {}).get("content") or []):
            if not isinstance(blk, dict):
                continue
            if blk.get("type") == "tool_result":
                tuid = blk.get("tool_use_id")
                if not isinstance(tuid, str):
                    continue
                body = blk.get("content")
                if not isinstance(body, str):
                    try:
                        body = json.dumps(body)
                    except Exception:
                        continue
                for aid in live:
                    if ("agentId: " + aid) in body:
                        launched_by[aid] = tuid
            elif blk.get("type") == "tool_use":
                # ONLY a launcher may name a subagent. Restricting by tool
                # name is the second guard against a result that merely
                # mentions an id.
                if blk.get("name") not in ("Agent", "Task", "Workflow"):
                    continue
                bid = blk.get("id")
                inp = blk.get("input")
                if not isinstance(bid, str) or not isinstance(inp, dict):
                    continue
                desc = inp.get("description") or inp.get("name")
                if isinstance(desc, str) and desc.strip():
                    described[bid] = " ".join(desc.split())
    if not launched_by:
        return items
    out = []
    for it in items:
        aid = it.get("id")
        tuid = launched_by.get(aid) if isinstance(aid, str) else None
        exact = described.get(tuid) if tuid else None
        if exact:
            it = dict(it)
            it["label"] = ste(exact)[:80]
        out.append(it)
    return out

# ---- THE RECONCILER, and it is the reason this file stopped being pure
# event-delta state.
#
# TWO FAILURES, ONE DEFECT, both on Operator's screen on 2026-08-23. A round killed
# by an API error fired no SubagentStop, so its item stood forever and the chip
# read four while three ran. A foreign clear emptied the file, so the chip read
# none while three ran. Nothing in an event-delta ledger can contradict either,
# because it has no source to check itself against.
#
# THE SOURCE IT CHECKS ITSELF AGAINST is the lane's own transcript, and the key
# is exact: the SubagentStart payload's `agent_id` IS the id the transcript
# writes. See the header for the measurement and for both ending shapes.
#
# WHAT IT MAY NEVER DO. It runs inside a hook, so it is bounded in bytes and in
# seconds, and ANY failure to read leaves the items exactly as they were with
# one line saying so. A diagnostic that cost an event would be worse than the
# defect it was added to cure.
_RE_AID = re.compile(rb"agentId: ([A-Za-z0-9_-]{4,64})")
_RE_TID = re.compile(rb"<task-id>([A-Za-z0-9_-]{4,64})</task-id>")
_RE_STATUS = re.compile(rb"<status>([a-z_]{2,24})</status>")
_RE_TS = re.compile(rb'"timestamp"\s*:\s*"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})')
# The statuses that END an agent, named rather than inferred: a Monitor's own
# progress notification carries a task-id and NO status at all, and reading a
# progress line as an ending is how a live round would vanish again.
_ENDED_WORD = {
    b"completed": "finished",
    b"failed": "failed",
    b"stopped": "was stopped",
    b"cancelled": "was cancelled",
    b"canceled": "was cancelled",
    b"timeout": "timed out",
    b"killed": "was killed",
    b"error": "ended in an error",
}
_ENDED = tuple(_ENDED_WORD)
# A WORKFLOW THE LANE STOPS ITSELF (hands, 2026-09-28, steward brief 20:04Z). A TaskStop on a Workflow's task id
# brings no task-notification, so the run's agents stood live in the ledger and the fan out gate refused the lane's
# next launch: measured on ops-scribe at 20:03Z, two workflows stopped at 19:59Z and 20:00Z, three items left
# with proof ledger and their journals open. The scanner now reads the TaskStop call and its result, and a stop the
# harness answered without error ends that run with this word. It is kept OUT of _ENDED on purpose: no notification
# carries it as a status.
_ENDED_WORD[b"taskstop"] = "was stopped by the lane's own TaskStop"


def _epoch(stamp):
    """A transcript stamp to epoch seconds, or None. Undated is not a lie."""
    try:
        return calendar.timegm(time.strptime(
            stamp.decode("ascii", "replace"), "%Y-%m-%dT%H:%M:%S"))
    except Exception:
        return None


# ---- THE HARNESS LEDGER (PILLS, 2026-08-24), the CLI's own records beside
# the transcript. Read by name, bounded in bytes, and any failure answers an
# empty map so that a record that cannot be read proves nothing either way.
_RE_META = re.compile(r"^agent-([A-Za-z0-9_-]{4,64})\.meta\.json$")
_RE_WFRUN = re.compile(rb'"runId"\s*:\s*"(wf_[A-Za-z0-9_-]{1,64})"')
_RE_WFTASK = re.compile(rb'"taskId"\s*:\s*"([A-Za-z0-9_-]{4,64})"')


def _session_dir(transcript_path):
    """`<session>.jsonl` sits beside `<session>/`, the CLI's own layout."""
    if not isinstance(transcript_path, str) or not transcript_path.endswith(".jsonl"):
        return None
    d = transcript_path[:-6]
    return d if os.path.isdir(d) else None


def _read_small_json(p, cap=65536):
    try:
        with open(p, "rb") as f:
            raw = f.read(cap)
        rec = json.loads(raw.decode("utf-8", "replace"))
        return rec if isinstance(rec, dict) else None
    except Exception:
        return None


# A WORKFLOW AGENT THE RUNNER RESTARTED (dmux, 2026-10-01, steward item 2 of 30 Sep 16:40Z). The runner restarts a
# step by interrupting its agent and starting a NEW agent id under the SAME journal `key`; the old id never gets a
# `result` row, and its meta carries no stoppedByUser. So the journal read it as started and not returned, and the old
# id stood live with proof ledger until the whole run ended: measured on egret's wf_5f4419da-644 at 05:39Z on
# 30 Sep, five restarted ids beside the one real agent, the dock drew six pills and the fan out gate refused a lawful
# launch on "6 live, cap 1". A started row whose key a LATER started row reuses under another id is now that step's
# ended attempt. The rule rests on a measurement, not a guess: across all 164 workflow journals on the estate that
# day, 16 keys were started under more than one id, and in none of them did an earlier id ever return a result.
def _read_journal(p):
    """The workflow journal tail: which ids started, which returned a result,
    and which were restarted, as {old id: the id that replaced it}.

    Results are appended after starts, so a bounded head read makes exactly
    the ending this function exists to find disappear once the file passes
    the cap. Read the latest 4 MiB by the same rule as `_scan_transcript`.
    Starting inside one partial line is harmless because malformed lines are
    already skipped; the complete result lines at the end remain visible.
    """
    started = set()
    ended = set()
    restarted = {}
    try:
        with open(p, "rb") as f:
            f.seek(0, 2)
            size = f.tell()
            f.seek(max(0, size - 4194304))
            raw = f.read()
    except Exception:
        return started, ended, restarted
    latest = {}
    for line in raw.split(b"\n"):
        if b'"agentId"' not in line:
            continue
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if not isinstance(rec, dict):
            continue
        aid = rec.get("agentId")
        if not isinstance(aid, str):
            continue
        if rec.get("type") == "started":
            started.add(aid)
            key = rec.get("key")
            if isinstance(key, str) and key:
                prev = latest.get(key)
                if prev is not None and prev != aid:
                    restarted[prev] = aid
                restarted.pop(aid, None)
                latest[key] = aid
        elif rec.get("type") == "result":
            ended.add(aid)
    return started, ended, restarted


def _harness_records(session_dir, deadline):
    """Every agent the CLI recorded for this session, keyed by id.

    Each record: kind (agent or workflow), meta (the CLI's own dict), record
    (the agent's transcript path when present), workflow (run id or None),
    at (the meta's mtime, epoch seconds, the moment the CLI started it), and
    ended (the record's own ending: a journal result or stoppedByUser).
    """
    out = {}
    if not session_dir:
        return out
    base = os.path.join(session_dir, "subagents")
    try:
        entries = list(os.scandir(base))
    except Exception:
        return out

    def add(kind, entry, run, journal_started, journal_ended, journal_at=0, journal_restarted=None):
        m = _RE_META.match(entry.name)
        if not m:
            return
        aid = m.group(1)
        meta = _read_small_json(entry.path) or {}
        try:
            at = int(entry.stat().st_mtime)
        except Exception:
            at = 0
        record = entry.path[:-len(".meta.json")] + ".jsonl"
        if not os.path.exists(record):
            record = None
        ended = bool(meta.get("stoppedByUser"))
        why = "the session's agent records say the user stopped this sub-agent" if ended else None
        if kind == "workflow":
            if aid in journal_ended:
                ended = True
                why = "the workflow journal has returned this sub-agent's result"
            elif journal_restarted and aid in journal_restarted:
                ended = True
                why = ("the workflow restarted this step under a new agent id (%s), so this one ended"
                       % ste(journal_restarted[aid])[:64])
            elif journal_started is not None and aid not in journal_started:
                # A meta with no journal start is a record the runner has not
                # confirmed; it is kept, and the journal decides its ending.
                pass
        out[aid] = {
            "kind": kind, "meta": meta, "record": record, "workflow": run,
            "at": at,
            # A workflow may outlive its first agent by hours. Its journal is
            # the run's own continuing evidence, so the sweep window begins
            # at the later of the record start and the journal's last write.
            # This is internal reconciliation state and never changes the
            # lane_subagents@1 item shape or its original started_at value.
            "sweep_at": max(at, journal_at) if kind == "workflow" else at,
            "ended": ended, "why": why,
        }

    for entry in entries:
        if time.time() > deadline:
            break
        if entry.is_file():
            add("agent", entry, None, None, set())
    wf_base = os.path.join(base, "workflows")
    try:
        runs = list(os.scandir(wf_base))
    except Exception:
        runs = []
    for run in runs:
        if time.time() > deadline:
            break
        if not run.is_dir():
            continue
        journal_path = os.path.join(run.path, "journal.jsonl")
        journal_started, journal_ended, journal_restarted = _read_journal(journal_path)
        try:
            journal_at = int(os.stat(journal_path).st_mtime)
        except Exception:
            journal_at = 0
        try:
            children = list(os.scandir(run.path))
        except Exception:
            continue
        for entry in children:
            if entry.is_file():
                add("workflow", entry, run.name, journal_started, journal_ended, journal_at,
                    journal_restarted)
    return out


def _workflow_name(session_dir, run):
    """The workflow's own name off its script file, `<name>-<run>.js`, which
    the CLI keeps under the cwd's project directory beside this one."""
    if not session_dir or not run:
        return None
    try:
        projects = os.path.dirname(session_dir)
        session = os.path.basename(session_dir)
        root = os.path.dirname(projects)
        for proj in os.listdir(root):
            d = os.path.join(root, proj, session, "workflows", "scripts")
            if not os.path.isdir(d):
                continue
            for name in os.listdir(d):
                suffix = "-%s.js" % run
                if name.endswith(suffix) and len(name) > len(suffix):
                    return name[:-len(suffix)]
    except Exception:
        pass
    return None


def _prompt_head(record_path):
    """The head of an agent's own first prompt, for a record with no
    description. The workflow builders open with `You are a ...`, so that
    lead is dropped and what is left says what the agent is doing."""
    if not record_path:
        return None
    try:
        with open(record_path, "rb") as f:
            first = f.readline(262144)
        rec = json.loads(first.decode("utf-8", "replace"))
        content = (rec.get("message") or {}).get("content")
        if isinstance(content, list):
            content = " ".join(
                b.get("text", "") for b in content
                if isinstance(b, dict) and b.get("type") == "text")
        if not isinstance(content, str):
            return None
        head = ste(content.split("\n")[0].strip())
        if head.lower().startswith("you are "):
            head = head[8:]
        head = head.split(". ")[0].strip().rstrip(".")
        if len(head) > 80:
            cut = head[:80].rsplit(" ", 1)[0]
            head = cut if cut else head[:80]
        return head or None
    except Exception:
        return None


def _harness_label(session_dir, rec):
    """The exact label a record gives: the Agent call's own description, or
    for a workflow agent its workflow's name and its prompt's head."""
    meta = rec.get("meta") or {}
    desc = meta.get("description")
    if isinstance(desc, str) and desc.strip():
        return ste(desc)[:80]
    if rec.get("kind") == "workflow":
        name = _workflow_name(session_dir, rec.get("workflow"))
        head = _prompt_head(rec.get("record"))
        if name and head:
            return ste("%s: %s" % (name, head))[:80]
        if head:
            return head[:80]
        if name:
            return ste("%s agent" % name)[:80]
    return None


def _scan_transcript(transcript_path, deadline, max_bytes):
    """Read the lane's transcript once and answer four questions about it.

    Returns (named, ended, launches_open, workflow_tasks). `named` maps an
    agent id to the stamp the transcript first named it at. `ended` maps an
    agent id to (stamp, status) for the LAST ending it carries. `launches_open`
    is the number of Agent, Task or Workflow tool calls with no result yet,
    which is the transcript's own evidence that a launch is still outstanding.
    `workflow_tasks` maps a workflow run id to the task id its notification
    will carry, off the Workflow tool's own result.
    """
    with open(transcript_path, "rb") as tf:
        tf.seek(0, 2)
        size = tf.tell()
        start = max(0, size - max_bytes)
        tf.seek(start)
        blob = tf.read()
    lines = blob.split(b"\n")
    if start > 0 and lines:
        # The window opened mid line, and half a record is not a record.
        lines = lines[1:]
    named = {}
    ended = {}
    launched = {}
    resolved = set()
    workflow_tasks = {}
    stops = {}
    for line in lines:
        if time.time() > deadline:
            raise TimeoutError("the transcript read ran out of its budget")
        if b'"local_workflow"' in line:
            run = _RE_WFRUN.search(line)
            task = _RE_WFTASK.search(line)
            if run and task:
                workflow_tasks[run.group(1).decode("ascii", "replace")] = \
                    task.group(1).decode("ascii", "replace")
        if b"agentId: " in line:
            stamp = _RE_TS.search(line)
            stamp = stamp.group(1) if stamp else None
            # A BACKGROUND LAUNCH IS NOT AN ENDING. Its result lands within a
            # fifth of a second and says async_launched; the ending comes later
            # as a task-notification. A SYNCHRONOUS agent has no notification
            # at all, so for it this same result IS the ending.
            is_launch_only = b'"async_launched"' in line or b'"isAsync": true' in line
            for m in _RE_AID.finditer(line):
                aid = m.group(1).decode("ascii", "replace")
                named.setdefault(aid, stamp)
                if not is_launch_only:
                    ended[aid] = (stamp, b"completed")
        if b"<task-id>" in line:
            status = _RE_STATUS.search(line)
            if status is not None and status.group(1) in _ENDED:
                stamp = _RE_TS.search(line)
                stamp = stamp.group(1) if stamp else None
                for m in _RE_TID.finditer(line):
                    aid = m.group(1).decode("ascii", "replace")
                    named.setdefault(aid, stamp)
                    ended[aid] = (stamp, status.group(1))
        if b'"tool_use"' in line and (
                b'"Agent"' in line or b'"Task"' in line or b'"Workflow"' in line):
            try:
                rec = json.loads(line)
            except ValueError:
                rec = None
            if isinstance(rec, dict):
                for blk in ((rec.get("message") or {}).get("content") or []):
                    if not isinstance(blk, dict):
                        continue
                    if blk.get("type") != "tool_use":
                        continue
                    if blk.get("name") not in ("Agent", "Task", "Workflow"):
                        continue
                    bid = blk.get("id")
                    if isinstance(bid, str):
                        launched[bid] = True
        if b'"TaskStop"' in line and b'"tool_use"' in line:
            try:
                rec = json.loads(line)
            except ValueError:
                rec = None
            if isinstance(rec, dict):
                for blk in ((rec.get("message") or {}).get("content") or []):
                    if not isinstance(blk, dict) or blk.get("type") != "tool_use":
                        continue
                    if blk.get("name") != "TaskStop":
                        continue
                    inp = blk.get("input") if isinstance(blk.get("input"), dict) else {}
                    tid = inp.get("task_id") or inp.get("shell_id")
                    bid = blk.get("id")
                    if isinstance(bid, str) and isinstance(tid, str):
                        stops[bid] = tid
        if b'"tool_use_id"' in line:
            try:
                rec = json.loads(line)
            except ValueError:
                rec = None
            if isinstance(rec, dict):
                for blk in ((rec.get("message") or {}).get("content") or []):
                    if isinstance(blk, dict) and blk.get("type") == "tool_result":
                        tuid = blk.get("tool_use_id")
                        if isinstance(tuid, str):
                            resolved.add(tuid)
                            # The answer to a TaskStop. Only a stop the harness answered WITHOUT an error ends
                            # anything, and only when the id it stopped is a workflow's task id seen in this window:
                            # a failed stop, or a stop of a Monitor, a shell or anything else, ends nothing.
                            if tuid in stops:
                                tid = stops.pop(tuid)
                                body = blk.get("content")
                                if isinstance(body, list):
                                    body = " ".join(str(b.get("text") or "") for b in body if isinstance(b, dict))
                                failed = bool(blk.get("is_error")) or "<tool_use_error>" in str(body or "")
                                if not failed and tid in workflow_tasks.values():
                                    stamp = _RE_TS.search(line)
                                    ended[tid] = (stamp.group(1) if stamp else None, b"taskstop")
    launches_open = sum(1 for k in launched if k not in resolved)
    return named, ended, launches_open, workflow_tasks


def _reconcile(items, transcript_path, now, deadline=None, max_bytes=None,
               grace=None, source="lane", harness=None, exclude=None):
    """Prove every item against the transcript and the harness records.
    Returns (kept, dropped, note).

    `kept` is the items that survive, each carrying a `proof` word:
      open      the transcript names this agent and has not ended it
      ledger    the session's own agent records hold it and have not ended it
      pending   nothing has named it yet, and either it is younger than the
                grace window or a launch is still outstanding
      unproven  nothing names it and nothing explains that
    An item the transcript or the records ENDED is not kept: it goes to
    `dropped` with a dated sentence, so a reader can say why the count fell
    instead of watching a number change for no stated reason.

    `harness` is the record map for the LANE's session (helpers are proven
    against their parent's transcript alone, as before). When it is given,
    the lane pass also SWEEPS: a live record with no item is added as one,
    proof ledger, unless its id is in `exclude` (the ids this ledger stopped
    or dropped), so a start the lock dropped is healed at the next event.
    """
    if not transcript_path:
        return items, [], "this ledger records no transcript to prove its items against"
    if deadline is None:
        try:
            budget = float(os.environ.get("SIDECAR_RECONCILE_BUDGET_S") or 1.5)
        except ValueError:
            budget = 1.5
        deadline = time.time() + budget
    if max_bytes is None:
        try:
            max_bytes = int(os.environ.get("SIDECAR_RECONCILE_MAX_BYTES") or 33554432)
        except ValueError:
            max_bytes = 33554432
    if grace is None:
        try:
            grace = float(os.environ.get("SIDECAR_GRACE_S") or 30.0)
        except ValueError:
            grace = 30.0
    source_text = "the parent's transcript" if source == "parent" \
        else "the lane's transcript"
    try:
        named, ended, launches_open, workflow_tasks = _scan_transcript(
            transcript_path, deadline, max_bytes)
    except Exception as exc:
        return items, [], "%s could not be read (%s)" % (
            source_text, ste(type(exc).__name__)[:40])
    harness = harness if isinstance(harness, dict) else {}
    exclude = set(exclude or ())
    kept = []
    dropped = []

    def record_ending(rec, started):
        """The ending the harness record carries for an item, as (why) or
        None: its journal result, the user's stop, or the end of the whole
        workflow run it belonged to, dated from the run's own notification."""
        if rec is None:
            return None
        if rec.get("ended"):
            return rec.get("why") or "the session's agent records say this sub-agent ended"
        run = rec.get("workflow")
        task = workflow_tasks.get(run) if run else None
        end = ended.get(task) if task else None
        if end is not None:
            stamp, status = end
            when = _epoch(stamp) if stamp else None
            if when is None or when >= started:
                return "the workflow this sub-agent ran in %s%s" % (
                    _ENDED_WORD.get(status, "ended"),
                    " at %sZ" % stamp.decode("ascii", "replace") if stamp else "")
        return None

    def record_words(rec):
        if rec.get("kind") == "workflow":
            return ("the session's workflow records hold this sub-agent under %s, "
                    "and its journal has not returned a result" % rec.get("workflow"))
        return ("the session's agent records hold this sub-agent, "
                "and nothing has ended it")

    for it in items:
        aid = it.get("id")
        label = it.get("label") if isinstance(it.get("label"), str) else "a sub-agent"
        started = it.get("started_at")
        started = started if isinstance(started, int) else 0
        end = ended.get(aid) if isinstance(aid, str) else None
        if end is not None:
            stamp, status = end
            when = _epoch(stamp) if stamp else None
            # A RESUMED AGENT KEEPS ITS ID, so an ending OLDER than this item's
            # own start belongs to the previous run and may not close this one.
            if when is None or when >= started:
                dropped.append({
                    "id": aid,
                    "label": label,
                    "at": now,
                    "why": "%s says this sub-agent %s%s" % (
                        source_text,
                        _ENDED_WORD.get(status, "ended"),
                        " at %sZ" % stamp.decode("ascii", "replace") if stamp else "",
                    ),
                })
                continue
        rec = harness.get(aid) if source == "lane" and isinstance(aid, str) else None
        rec_end = record_ending(rec, started)
        if rec_end is not None:
            dropped.append({"id": aid, "label": label, "at": now, "why": rec_end})
            continue
        it = dict(it)
        if rec is not None:
            # The record's own facts ride the item so a reader can open the
            # agent's transcript and say which run it belongs to.
            it["harness"] = rec.get("kind")
            # AND ITS LABEL, corrected from the record on every pass. The
            # lift can never see a workflow agent's call, so a workflow item
            # wears a stale Agent description or the bare type word until
            # the record names it (Operator's own screen read `workflow-subagent`
            # four times on 2026-08-20); a plain record's description is the
            # Agent call's own and outranks any guess.
            try:
                rec_label = _harness_label(_swept_session_dir, rec)
            except Exception:
                rec_label = None
            if rec_label and (rec.get("kind") == "workflow"
                              or (rec.get("meta") or {}).get("description")):
                it["label"] = rec_label
            if rec.get("record"):
                it["record"] = rec["record"]
            if rec.get("workflow"):
                it["workflow"] = rec["workflow"]
        if isinstance(aid, str) and aid in named:
            it["proof"] = "open"
            it.pop("why", None)
        elif rec is not None:
            it["proof"] = "ledger"
            it["why"] = record_words(rec)
        elif now - started <= grace:
            it["proof"] = "pending"
            it["why"] = "%s has not named this sub-agent yet" % source_text
        elif launches_open > 0:
            it["proof"] = "pending"
            it["why"] = "%s still has a launch with no result" % source_text
        else:
            # NAMED, NEVER COUNTED, NEVER DELETED. Deleting it would be this
            # hook guessing that a start it recorded never happened; counting it
            # would be the immortal item again. It stays, and it says so.
            it["proof"] = "unproven"
            it["why"] = "%s has not named this sub-agent" % source_text
        helpers = it.get("helpers")
        if isinstance(helpers, list):
            helpers = [h for h in helpers if isinstance(h, dict)]
            helper_path = it.get("agent_transcript")
            if helpers and isinstance(helper_path, str) and helper_path:
                helpers, helper_dropped, helper_note = _reconcile(
                    helpers, helper_path, now, deadline,
                    min(max_bytes, 8388608), grace, "parent")
                dropped.extend(helper_dropped)
                if helper_note:
                    for helper in helpers:
                        helper["proof"] = "unproven"
                        helper["why"] = helper_note
                    it["helper_reconcile"] = helper_note
                else:
                    it.pop("helper_reconcile", None)
            elif helpers:
                for helper in helpers:
                    helper["proof"] = "unproven"
                    helper["why"] = "the parent's transcript could not be located"
            it["helpers"] = helpers
            it["children"] = len(helpers)
            unproven_helpers = sum(
                1 for helper in helpers if helper.get("proof") == "unproven")
            if unproven_helpers:
                it["unproven_children"] = unproven_helpers
            else:
                it.pop("unproven_children", None)
        kept.append(it)
    # THE SWEEP. A record the ledger has no item for is a start this hook
    # never saw (dropped under the lock, or fired before this session's first
    # write). A WORKFLOW record is live while its journal has not returned it;
    # every record is eligible only while its last trustworthy activity is
    # young enough that an ending outside the transcript window cannot be
    # hiding (SIDECAR_SWEEP_WINDOW_S, 15 minutes). For a plain agent that is
    # its meta start; for a workflow it is the later of its meta start and its
    # journal's last write. A killed run whose journal goes silent therefore
    # expires by the same bound instead of being swept live for the session.
    # Ids this ledger stopped or dropped are never swept back.
    if source == "lane" and harness:
        try:
            window = float(os.environ.get("SIDECAR_SWEEP_WINDOW_S") or 900.0)
        except ValueError:
            window = 900.0
        present = set(i.get("id") for i in kept) | set(d.get("id") for d in dropped) | exclude
        for aid in sorted(harness, key=lambda k: harness[k].get("at") or 0):
            if aid in present or len(kept) >= 32:
                continue
            rec = harness[aid]
            if aid in ended or record_ending(rec, 0) is not None:
                continue
            if now - (rec.get("sweep_at") or rec.get("at") or 0) > window:
                continue
            item = {
                "id": aid,
                "label": _harness_label(_swept_session_dir, rec) or "sub-agent",
                "started_at": rec.get("at") or now,
                "proof": "open" if aid in named else "ledger",
                "harness": rec.get("kind"),
                "swept": True,
            }
            if item["proof"] == "ledger":
                item["why"] = record_words(rec)
            model = (rec.get("meta") or {}).get("model")
            if isinstance(model, str) and model.strip():
                item["model"] = ste(model)[:24]
            if rec.get("record"):
                item["record"] = rec["record"]
            if rec.get("workflow"):
                item["workflow"] = rec["workflow"]
            kept.append(item)
    return kept, dropped, None


def agent_key(payload):
    # SubagentStart and SubagentStop both name the agent; the field has worn
    # two spellings across CLI versions, so both are read.
    for name in ("agent_id", "agentId"):
        v = payload.get(name)
        if isinstance(v, str) and v:
            return v
    return None


def transcript_agent_key(transcript_path):
    """Return the agent that owns a sub-agent transcript, or None."""
    if not isinstance(transcript_path, str) or not transcript_path:
        return None
    try:
        real = os.path.realpath(transcript_path)
        match = re.search(r"/agent-([A-Za-z0-9_-]{4,64})\.jsonl$", real)
        if match:
            return match.group(1)
        with open(transcript_path, "rb") as tf:
            head = tf.read(131072)
        for line in head.splitlines():
            try:
                rec = json.loads(line)
            except ValueError:
                continue
            value = rec.get("agentId") if isinstance(rec, dict) else None
            if isinstance(value, str) and value:
                return value
    except Exception:
        pass
    return None


def parent_key(payload, transcript_owner):
    for name in ("parent_agent_id", "parentAgentId"):
        value = payload.get(name)
        if isinstance(value, str) and value:
            return value
    return transcript_owner


def find_agent(rows, key):
    for row in rows:
        if row.get("id") == key:
            return row
        helpers = row.get("helpers")
        if isinstance(helpers, list):
            found = find_agent(helpers, key)
            if found is not None:
                return found
    return None


def remove_agent(rows, key):
    """Remove exactly key at any helper depth and return (rows, removed)."""
    out = []
    removed = False
    for row in rows:
        if row.get("id") == key:
            removed = True
            continue
        row = dict(row)
        helpers = row.get("helpers")
        if isinstance(helpers, list):
            helpers, child_removed = remove_agent(helpers, key)
            if child_removed:
                removed = True
                row["helpers"] = helpers
                row["children"] = len(helpers)
                unproven_helpers = sum(
                    1 for helper in helpers
                    if helper.get("proof") == "unproven")
                if unproven_helpers:
                    row["unproven_children"] = unproven_helpers
                else:
                    row.pop("unproven_children", None)
        out.append(row)
    return out, removed



# THE START PAYLOAD CARRIES NO tool_input ON THIS CLI (measured
# 2026-08-19 via the capture seam: session_id, transcript_path, cwd,
# prompt_id, agent_id, agent_type, hook_event_name only). The
# launching tool call is lifted from the MAIN transcript's tail
# instead. Bounded read, fail open: a miss keeps the agent_type label
# and makes no model claim.
#
# THE LIFT IS A RACE AND USED TO LOSE IT, measured 2026-08-20 on
# Operator's own screen: two Opus subagents launched in one message both
# drew as `general-purpose`, while the same transcript read seconds
# later held `Rebuild the mail marks` and `Make the meters bigger`.
# The hook had run before the launching call was flushed, found
# nothing, and fell back to agent_type. Operator, looking at a row whose
# name said nothing about the work: "It's just ugly with the circle
# and the robot."
#
# So it RETRIES, on a budget deliberately well inside the hook's five
# second timeout. A label a fifth of a second late is worth having; a
# hook that hangs is not, because the ledger is what Operator reads to
# see that anything is running at all.
#
# AND SIBLINGS NO LONGER COLLIDE. The old lift took the newest Agent
# call, full stop, so two launched together were both labelled from
# whichever landed last. It now skips any description already worn by
# a live item in this same ledger, so the second start takes the next
# one down. Their ORDER can still be swapped, which is the honest
# limit of a payload that never names its own tool call, but two live
# rows can no longer claim one name.
def _lift_once(transcript_path, taken, _lift_max_age):
    try:
        with open(transcript_path, "rb") as tf:
            tf.seek(0, 2)
            size = tf.tell()
            tf.seek(max(0, size - 262144))
            tail = tf.read().decode("utf-8", errors="replace")
    except Exception:
        return None
    for line in reversed(tail.splitlines()):
        if '"tool_use"' not in line:
            continue
        if '"Agent"' not in line and '"Task"' not in line \
                and '"Workflow"' not in line:
            continue
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        # HOW OLD IS THIS CALL? MEASURED 2026-08-22 on the dmux lane:
        # a round launched at 17:48:56 was labelled "Split bar hunt on
        # the Mac", the description of a call from 16:20:33, EIGHTY
        # EIGHT MINUTES EARLIER. The sibling guard above could not stop
        # it, because that guard only skips a description worn by a
        # LIVE item and the earlier round had already stopped.
        #
        # The mechanism is the flush race this file already documents,
        # seen from the other side. The lift runs about a second after
        # the launching call, transcript writes on this box lag by
        # several seconds, so the newest Agent call actually PRESENT in
        # the tail is the previous one. The old code took it with no
        # question asked. A genuine launch is seconds old, never
        # minutes, so age is the discriminator the payload never gives.
        #
        # WORKFLOW IS DELIBERATELY EXEMPT, below: a workflow's agents
        # start over its whole lifetime, so its parent call is
        # legitimately old and gating it would undo the 2026-08-20 fix
        # that stopped four rows reading `workflow-subagent`.
        #
        # UNKNOWN AGE IS ACCEPTED, not refused. A transcript that
        # carried no timestamps would otherwise lose every label, which
        # is the state Operator called ugly. This repairs the measured case
        # and leaves the unknown one exactly as it was.
        rec_age = None
        _rts = rec.get("timestamp")
        if isinstance(_rts, str) and len(_rts) >= 19:
            try:
                rec_age = time.time() - calendar.timegm(
                    time.strptime(_rts[:19], "%Y-%m-%dT%H:%M:%S"))
            except Exception:
                rec_age = None
        msg = rec.get("message") or {}
        for blk in (msg.get("content") or []):
            if not isinstance(blk, dict) or blk.get("type") != "tool_use":
                continue
            cand = None
            if blk.get("name") in ("Agent", "Task"):
                if rec_age is not None and rec_age > _lift_max_age:
                    # Too old to be the launch that just fired. Fall
                    # through to the agent_type label and let
                    # _backfill_labels correct it from the RESULT's
                    # agentId chain, which is exact.
                    continue
                cand = blk.get("input")
            # A WORKFLOW'S OWN AGENTS, which this search used to miss
            # entirely (Operator, 2026-08-20: four subagents running and
            # the bar read `workflow-subagent` four times). They are
            # launched by a Workflow tool call, not an Agent or Task
            # one, so the lift found nothing and the label fell back
            # to agent_type. The per-agent label lives inside the
            # running script and is not knowable here, so the
            # WORKFLOW'S OWN NAME is used: it is three to five words
            # by Operator's rule, so it says what is being worked on,
            # which is the whole point of the pill.
            elif blk.get("name") == "Workflow":
                wf = blk.get("input")
                if not isinstance(wf, dict):
                    continue
                nm = wf.get("name")
                if not isinstance(nm, str) or not nm.strip():
                    script = wf.get("script")
                    if isinstance(script, str):
                        m = re.search(
                            r"""name:\s*['"]([^'"]{1,80})['"]""", script)
                        nm = m.group(1) if m else None
                if isinstance(nm, str) and nm.strip():
                    cand = {"description": nm.strip()}
            if not isinstance(cand, dict) or not cand:
                continue
            desc = cand.get("description")
            if isinstance(desc, str) and desc.strip() \
                    and " ".join(desc.split()) in taken:
                # A live sibling already wears this one.
                continue
            return cand
    return None



def _find_label(key, hook, session_dir, taken):
    """What the new item is called and which model it wears, in this order:
    the payload's own tool_input when a CLI sends one; the CLI's record for
    this id (exact, keyed by the id itself); the transcript lift (a guess,
    stated below). Retries on the lift's budget so a record that lands a
    second behind the hook is still taken. Answers a dict, empty for nothing.
    """
    tin = hook.get("tool_input")
    if isinstance(tin, dict) and tin:
        return tin
    transcript_path = hook.get("transcript_path")
    if not transcript_path and not session_dir:
        return {}
    # How old an Agent or Task call may be and still be taken as the
    # launch that just fired. A genuine one is seconds old; the lift
    # itself only retries for a couple of seconds. Five minutes is
    # deliberately far wider than any real launch, so this refuses the
    # measured 88 minute case without ever second-guessing a live one.
    try:
        _lift_max_age = float(
            os.environ.get("SIDECAR_LIFT_MAX_AGE_S") or 300.0)
    except ValueError:
        _lift_max_age = 300.0
    budget = os.environ.get("SIDECAR_LIFT_BUDGET_S")
    try:
        budget = float(budget) if budget else 2.4
    except ValueError:
        budget = 2.4
    deadline = time.time() + budget
    while True:
        # THE RECORD FIRST (header): the CLI's own meta for this id carries
        # the exact description and model, keyed by the id the payload
        # carries, so there is nothing to guess. A workflow agent's record
        # carries no description and is labelled from its workflow and its
        # prompt instead.
        rec = None
        if session_dir:
            try:
                rec = _harness_records(session_dir, time.time() + 0.5).get(key)
            except Exception:
                rec = None
        if rec is not None:
            lab = _harness_label(session_dir, rec)
            if lab:
                out = {"description": lab}
                model = (rec.get("meta") or {}).get("model")
                if isinstance(model, str) and model.strip():
                    out["model"] = model
                return out
        found = _lift_once(transcript_path, taken, _lift_max_age) \
            if transcript_path else None
        if found is not None:
            return found
        if time.time() >= deadline:
            return {}
        time.sleep(0.2)

event_transcript = hook.get("transcript_path")
if not isinstance(event_transcript, str) or not event_transcript:
    event_transcript = None
event_transcript_owner = transcript_agent_key(event_transcript)
event_parent = parent_key(hook, event_transcript_owner)


# ---- THE WORK RECORD: WHAT A BACKGROUND SHELL OR A MONITOR WAS STARTED TO DO
#
# Operator, 2026-08-25: "I want shells and monitors to follow along in that same
# style where it's understandable for me." The style is the sub-agent title
# law he set on 2026-08-19 and extended on 2026-08-20: three to five imperative
# words, the detail in the prompt. A Bash call and a Monitor call each carry
# exactly such a sentence already, in the `description` field the CLI requires
# of them, and until this mode existed that sentence died in the transcript.
#
# THE PAYLOAD IS READ AT PreToolUse, WHICH IS THE ONLY EVENT THAT CARRIES IT.
# Measured on CLI 2.1.241, 2026-08-25, off four live seat transcripts: a
# background Bash tool call reads
#   {"name":"Bash","input":{"command":"...","description":"Watch the key raise
#    and survive the sweep","run_in_background":true}}
# and a Monitor call reads
#   {"name":"Monitor","input":{"command":"while true; do ...","description":
#    "box memory pressure: swap over 5500 MB or under 2 GB available"}}
# PreToolUse hands `tool_name` and that same `tool_input` to a hook, so nothing
# here has to be lifted out of a transcript tail the way an Agent call's
# description does (SubagentStart carries no tool_input at all, which is the
# defect the lift below exists for).
#
# THE ID IS THE TOOL USE ID WHERE THE PAYLOAD CARRIES ONE, and a hash of the
# command where it does not. A CLI that omits `tool_use_id` from PreToolUse
# would otherwise make every record a new record, so the fallback is stable by
# construction: the same command started twice upserts onto one row rather than
# growing the list, which is the honest reading anyway (two runs of one command
# are one thing to describe).
def _work_record(hook, now):
    """One work row from a PreToolUse payload, or None when it is not work.

    None means DO NOT WRITE AT ALL, and the caller exits on it before taking
    the lock. A foreground Bash reaching this hook must cost one small JSON
    parse and nothing else: a lane runs Bash calls by the dozen a minute, and
    restamping the ledger on each of them would put this hook in the hot path
    of every command Operator's estate runs.
    """
    tin = hook.get("tool_input")
    if not isinstance(tin, dict):
        return None
    name = hook.get("tool_name")
    if name == "Monitor":
        kind = "monitor"
    elif name == "Bash" and tin.get("run_in_background") is True:
        kind = "shell"
    else:
        return None
    cmd = tin.get("command")
    if not isinstance(cmd, str) or not cmd.strip():
        return None
    cmd = ste(cmd)[:400]
    rec = {"id": None, "kind": kind, "command": cmd,
           "started_at": now, "alive": True}
    desc = tin.get("description")
    if isinstance(desc, str) and desc.strip():
        # STE scrubbed and capped exactly as a subagent label is, so one join
        # rule at the reader covers both lists and canon 17a holds on a
        # description an author typed a dash into.
        rec["label"] = ste(desc)[:80]
    tuid = hook.get("tool_use_id")
    if isinstance(tuid, str) and tuid.strip():
        rec["id"] = ste(tuid)[:64]
    else:
        rec["id"] = "cmd:" + hashlib.sha1(cmd.encode("utf-8")).hexdigest()[:16]
    return rec


# How many work rows one lane keeps. The same order of cap the item list keeps,
# and for the same reason: the list is a naming aid, not an audit log, and a
# lane that has started forty background shells has thirty two worth naming.
SIDECAR_WORK_CAP = 32


def _prove_work(work, transcript_path, now, deadline=None, max_bytes=524288):
    """Fill each work row's task id and end the ones the transcript ended.

    THE ENDING IS THE SAME ONE THE BACKGROUND AGENTS USE, which is why this is
    cheap. Measured 2026-08-25: a background Bash result carries
    `toolUseResult.backgroundTaskId`, a Monitor result carries
    `toolUseResult.taskId`, and both of those ids are what a later
    `<task-notification>` names in its `<task-id>` when the work ends. So the
    map from tool use id to task id comes off the launch result, and the set of
    ended task ids comes off exactly the notification rows `_scan_transcript`
    already reads for agents.

    ALIVE IS THIS HOOK'S OWN CLAIM AND NOT A LIVENESS READING, and the reader
    is told so. A shell killed by its own machine, a monitor whose process died
    under it, a lane whose transcript rotated past the ending: each leaves a row
    saying alive with nothing running. That costs nothing on any surface,
    because DMUX draws a title from a work row only where the ESTATE's own
    process walk is already drawing a row for it. Ending what can be proven
    ended is worth doing anyway: it keeps a finished monitor's words off a new
    shell that reuses its command.
    """
    if not transcript_path or not work:
        return work
    if deadline is None:
        deadline = time.time() + 0.5
    try:
        with open(transcript_path, "rb") as tf:
            tf.seek(0, 2)
            size = tf.tell()
            start = max(0, size - max_bytes)
            tf.seek(start)
            blob = tf.read()
    except Exception:
        return work
    lines = blob.split(b"\n")
    if start > 0 and lines:
        # The window opened mid line, and half a record is not a record.
        lines = lines[1:]
    task_of = {}
    ended = set()
    live_ids = set(w.get("id") for w in work if isinstance(w.get("id"), str))
    for line in lines:
        if time.time() > deadline:
            break
        if b"<task-id>" in line:
            status = _RE_STATUS.search(line)
            if status is not None and status.group(1) in _ENDED:
                for m in _RE_TID.finditer(line):
                    ended.add(m.group(1).decode("ascii", "replace"))
            continue
        if b'"tool_use_id"' not in line:
            continue
        if b"backgroundTaskId" not in line and b'"taskId"' not in line:
            continue
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if not isinstance(rec, dict):
            continue
        res = rec.get("toolUseResult")
        if not isinstance(res, dict):
            continue
        task = res.get("backgroundTaskId") or res.get("taskId")
        if not isinstance(task, str) or not task.strip():
            continue
        for blk in ((rec.get("message") or {}).get("content") or []):
            if not isinstance(blk, dict) or blk.get("type") != "tool_result":
                continue
            tuid = blk.get("tool_use_id")
            if isinstance(tuid, str) and tuid in live_ids:
                task_of[tuid] = task
    out = []
    for w in work:
        w = dict(w)
        wid = w.get("id")
        task = w.get("task")
        if not isinstance(task, str) or not task:
            task = task_of.get(wid) if isinstance(wid, str) else None
            if task:
                w["task"] = task
        if isinstance(task, str) and task in ended:
            w["alive"] = False
        out.append(w)
    return out


# ---- THE PRE-LIFT: A START FINDS ITS LABEL BEFORE THE LOCK IS TAKEN (PILLS,
# 2026-08-24). The record read and the transcript lift retry for up to
# SIDECAR_LIFT_BUDGET_S, and they used to run UNDER the lock: six sibling
# starts inside two seconds then queued on one holder and four were dropped.
# Neither needs the lock. The record is the CLI's own file and the lift reads
# the transcript; the one thing they take off the ledger is the set of labels
# live siblings already wear, read here without the lock. A stale set costs
# at most one duplicate label, which the backfill corrects, never an event.
# A WORK EVENT THAT IS NOT BACKGROUND WORK STOPS HERE, before the lock, before
# the pre-lift, before any read of the ledger. See `_work_record`: this hook
# fires on every Bash call once the PreToolUse wiring is installed, and all but
# the background ones must cost one JSON parse and an exit.
work_record = None
if mode == "work":
    work_record = _work_record(hook, int(time.time()))
    if work_record is None:
        raise SystemExit(0)

prelift = None
if mode == "start":
    _pre_key = agent_key(hook)
    _pre_body = _read_small_json(path, 1048576) or {}
    _pre_transcript = event_transcript \
        if event_transcript and event_parent is None else None
    if _pre_transcript is None:
        _rt = _pre_body.get("transcript")
        _pre_transcript = _rt if isinstance(_rt, str) and _rt else event_transcript
    _taken = set()
    for _it in (_pre_body.get("items") or []):
        if isinstance(_it, dict):
            _lab = _it.get("label")
            if isinstance(_lab, str) and _lab.strip():
                _taken.add(" ".join(_lab.split()))
    if _pre_key is not None:
        try:
            prelift = _find_label(_pre_key, hook, _session_dir(_pre_transcript), _taken)
        except Exception:
            prelift = {}

# The lock covers read-modify-write against a sibling hook firing in the same
# instant. It used to be tried ten times over a fifth of a second and never
# waited for, and that is how four of six workflow starts were dropped on
# 2026-08-24 (header): the holder keeps it for the whole label lift. It is now
# polled for up to SIDECAR_LOCK_WAIT_S, three seconds by default, which is
# still well inside a hook's budget and long enough for a sibling's lift and
# reconcile to finish. Past that the event is dropped, never the tool call
# held, and the sweep picks the agent up at the next event.
lock = open(path + ".lock", "w")
held = False
try:
    _lock_wait = float(os.environ.get("SIDECAR_LOCK_WAIT_S") or 3.0)
except ValueError:
    _lock_wait = 3.0
_lock_deadline = time.time() + _lock_wait
while True:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        held = True
        break
    except OSError:
        if time.time() >= _lock_deadline:
            break
        time.sleep(0.05)
if not held:
    raise SystemExit(0)

try:
    with open(path, "r", encoding="utf-8") as f:
        body = json.load(f)
except Exception:
    body = {}
if not isinstance(body, dict):
    body = {}


# ---- ONE LANE, ONE PROCESS, ONE LEDGER, decided under the lock so the read
# and the refusal cannot straddle another hook's write.
took_over = False
_mine = os.environ.get("CLAUDE_PID") or ""
mine = int(_mine) if _mine.isdigit() and int(_mine) > 1 else None
owner = body.get("pid")
if not isinstance(owner, int) or owner <= 1:
    owner = None
owner_alive = owner is not None and pid_alive(owner)

if mode == "tick":
    # A TICK CLAIMS NOTHING. It proves items against the transcript and never
    # adds, removes by event, or restamps the writer. It runs only while the
    # writer it is caretaking is alive; a relic is left to the reader's crash
    # rule, which already refuses to count it.
    if owner is None:
        hook_log("refused a tick: this ledger names no writer pid")
        raise SystemExit(0)
    if not owner_alive:
        hook_log("refused a tick: writer pid %d is not running" % owner)
        raise SystemExit(0)
    # NEVER A HOT LOOP, AND THE HOOK ENFORCES THAT RATHER THAN TRUSTING ITS
    # CALLER. A tick that lands within the slow window of the last reconcile
    # does nothing at all, so wiring it to a fast event costs one stat and one
    # read of a small file. The window matches DMUX's own answers read.
    try:
        tick_min = float(os.environ.get("SIDECAR_TICK_MIN_S") or 45.0)
    except ValueError:
        tick_min = 45.0
    last = body.get("reconcile")
    last_at = last.get("at") if isinstance(last, dict) else None
    if isinstance(last_at, int) and 0 <= int(time.time()) - last_at < tick_min:
        raise SystemExit(0)
elif owner is not None and owner != mine:
    if owner_alive:
        hook_log("refused %s: this ledger belongs to live writer pid %d, and this hook runs under %s"
                 % (mode, owner, mine if mine is not None else "no claude of its own"))
        raise SystemExit(0)
    if mode not in ("start", "stop"):
        hook_log("refused %s: writer pid %d is gone, so only a start or a stop may claim this lane"
                 % (mode, owner))
        raise SystemExit(0)
    # A START OR A STOP TAKES THE RELIC OVER. The dead writer's items died with it. A STOP TOO since 2026-09-19 (hands,
    # the steward's 03:10Z order): after a session change the new claude's stop was refused here, so the relic stood
    # active, and the fan-out gate then refused the very launch whose start would have cleared it (globex-website, 02:53Z to
    # 02:55Z, three refusals and a lost pixel install). A stop now writes the relic's end at once.
    hook_log("claimed this lane on %s: writer pid %d is gone, and its %d relic item(s) went with it"
             % (mode, owner, len(body.get("items") or []) if isinstance(body.get("items"), list) else 0))
    body = {}
    took_over = True
elif mine is None and mode == "clear":
    # NO CLAUDE ANCESTOR IS NO PROOF OF OWNERSHIP, and clear is the mode that
    # cost Operator three live rounds. It is the one mode that needs the proof.
    hook_log("refused clear: this hook found no claude of its own to prove it owns the ledger")
    raise SystemExit(0)

items = body.get("items")
if not isinstance(items, list):
    items = []
items = [i for i in items if isinstance(i, dict)]
seq = body.get("seq")
if not isinstance(seq, int) or seq < 0:
    seq = 0
active = body.get("active")
if not isinstance(active, int) or active < 0:
    # A file from before "active" existed derives it from the list it capped.
    active = len(items)

now = int(time.time())

# The ledger keeps the lane transcript as its root proof. A nested event names
# its parent's transcript, which may prove helpers but may never replace the
# lane transcript or re-prove the parent against the wrong file. Chosen here,
# ahead of the event, because a start reads the harness record beside it.
recorded_transcript = body.get("transcript")
if not isinstance(recorded_transcript, str) or not recorded_transcript:
    recorded_transcript = None
if event_transcript and event_parent is None:
    transcript = event_transcript
elif recorded_transcript:
    transcript = recorded_transcript
else:
    transcript = event_transcript
_swept_session_dir = _session_dir(transcript)
# The ids this ledger has stopped, so the sweep never brings one back before
# its journal result lands. Additive, last 32.
stopped = body.get("stopped")
if not isinstance(stopped, list):
    stopped = []
stopped = [x for x in stopped if isinstance(x, str)]

if mode == "start":
    seq += 1
    key = agent_key(hook)
    if key is None:
        # A start with no id cannot be matched by its stop; refusing it keeps
        # the ledger id keyed and exact rather than reviving the FIFO guess.
        raise SystemExit(0)
    # THE LABEL WAS FOUND BEFORE THE LOCK (the pre-lift below the helpers):
    # the record's own description and model, or the transcript lift's guess,
    # or nothing. Nothing here waits.
    tin = prelift if isinstance(prelift, dict) else {}
    label = tin.get("description") or hook.get("agent_type") or hook.get("description")
    if not isinstance(label, str) or not label.strip():
        label = "subagent"
    items, _ = remove_agent(items, key)
    # A started id is sweepable again: the stop that parked it is spent.
    stopped = [x for x in stopped if x != key]
    # The MODEL, recorded so a Fable spent by mistake is visible on the bar
    # (Operator, 2026-08-19: "I need to know if it's using Fable by mistake,
    # which sometimes happens"). tool_input.model is the OVERRIDE the caller
    # passed; ABSENT means the subagent inherits the lane's own model, and
    # absence is recorded as absence so the reader can say "inherits" and
    # resolve it against the lane rather than this hook guessing.
    item = {
        "id": key,
        "label": ste(label)[:80],
        "started_at": now,
    }
    model = tin.get("model")
    if isinstance(model, str) and model.strip():
        item["model"] = ste(model)[:24]
    parent = find_agent(items, event_parent) \
        if event_parent is not None and event_parent != key else None
    if parent is not None:
        item["proof"] = "unproven"
        item["why"] = "the parent's transcript has not named this helper"
        helpers = parent.get("helpers")
        if not isinstance(helpers, list):
            helpers = []
        helpers, _ = remove_agent(helpers, key)
        helpers.append(item)
        parent["helpers"] = helpers[-32:]
        parent["children"] = len(parent["helpers"])
        parent["unproven_children"] = sum(
            1 for helper in parent["helpers"]
            if helper.get("proof") == "unproven")
        if event_transcript_owner == event_parent:
            parent["agent_transcript"] = event_transcript
    else:
        items.append(item)
        items = items[-32:]
    # BACKFILL EVERY LIVE LABEL FROM THE ONE EXACT CORRELATION THAT EXISTS.
    #
    # WHY THIS EXISTS, and it is the most expensive lesson of 2026-08-21. The
    # lift above is a GUESS: the start payload never names its own tool call,
    # so it takes the newest unclaimed Agent description off the transcript
    # tail. Transcript writes lag several seconds on this box, so a lift can
    # land before its own call is flushed and take a PREVIOUS one instead.
    # Siblings no longer collide, but their order can swap, and a round can
    # wear another round's name or fall back to a bare agent_type.
    #
    # THE COST, on Operator's own screen: a Fable round carrying eight of his
    # fixes drew as something else, so he could not tell a working agent from
    # a stuck session, terminated the session, and an hour of uncommitted work
    # died with it. His words: "The One-Shot Agent died because it was
    # invisible to me. That Operator didn't exist. Do you see how catastrophic
    # that is now?"
    #
    # THE EXACT CHAIN, which the guess never used. The Agent tool's RESULT
    # carries `agentId: <id>` and sits in a tool_result block whose
    # `tool_use_id` names the launching tool_use, which carries the true
    # `description`. So id -> tool_use_id -> description is EXACT, with no
    # ordering assumption at all. It is not available at start (the result is
    # written after), which is why this is a BACKFILL rather than a
    # replacement: every later hook event corrects every live row it can.
    #
    # FAIL OPEN AND NEVER SLOWER THAN THE LIFT. One bounded tail read, no
    # retry, and any failure leaves the guessed labels exactly as they were.
    # A wrong label is bad; a hook that hangs is worse, because this ledger is
    # what Operator reads to see that anything is running at all.
    try:
        items = _backfill_labels(items, hook.get("transcript_path"))
    except Exception:
        pass
    active = len(items)
elif mode == "stop":
    key = agent_key(hook)
    if key is None:
        # An id-less stop cannot prove which row ended. Guessing cost the live
        # parent in the 2026-08-24 incident, so it changes nothing.
        raise SystemExit(0)
    items, removed = remove_agent(items, key)
    # An unknown id changes nothing: zero false decrements. Unless this stop just took a dead writer's relic over, in
    # which case the emptied ledger itself is the change and must be written.
    if not removed and not took_over:
        raise SystemExit(0)
    stopped = ([x for x in stopped if x != key] + [key])[-32:]
    active = len(items)
elif mode == "tick":
    # THE CARETAKER PASS. It changes nothing by itself; the reconciler below
    # is the whole of its work.
    active = len(items)
elif mode == "work":
    # A WORK EVENT NEVER TOUCHES THE SUB-AGENT LIST, and that is the whole
    # separation this mode rests on. It adds one row to `work` below, and the
    # items, the counts and the sequence pass through it unchanged, so a lane
    # that starts a hundred background shells has the same sub-agent chip it
    # had before the first one.
    active = len(items)
else:
    items = []
    seq = 0
    active = 0

# ---- PROVE EVERY ITEM BEFORE THE FILE IS WRITTEN.
#
# CLEAR IS EXEMPT because it has nothing left to prove: the list is empty by
# then and the session is over.
reconcile_note = None
dropped = body.get("dropped")
if not isinstance(dropped, list):
    dropped = []
dropped = [d for d in dropped if isinstance(d, dict)]
if mode == "clear":
    dropped = []
elif os.environ.get("SIDECAR_RECONCILE") != "0":
    try:
        # The harness records are read once per event, on a small budget of
        # their own, and a read that fails proves nothing either way.
        try:
            _harness = _harness_records(_swept_session_dir, time.time() + 0.8)
        except Exception:
            _harness = {}
        _exclude = set(stopped) | set(
            d.get("id") for d in dropped if isinstance(d.get("id"), str))
        items, fell, reconcile_note = _reconcile(
            items, transcript, now, harness=_harness, exclude=_exclude)
        dropped = (dropped + fell)[-8:]
    except Exception as exc:
        reconcile_note = "the reconciler stood aside (%s)" % (
            ste(type(exc).__name__)[:40],)
    # A LEDGER WITH NO TRANSCRIPT RECORDED IS NOT A REFUSAL, so it is not
    # logged: the ledger already says so in its own reconcile line, and a
    # log that fired on every start of an odd payload would bury the lines
    # that name a real one.
    if reconcile_note and transcript:
        hook_log("left the items as they were on %s: %s" % (mode, reconcile_note))
active = sum(1 for i in items if i.get("proof") != "unproven")
unproven = sum(1 for i in items if i.get("proof") == "unproven")
by_ledger = sum(1 for i in items if i.get("proof") == "ledger")

# ---- THE WORK LIST, upserted by id and proven against the same transcript.
#
# It is read after the reconciler and written beside its result because it is
# a SEPARATE POPULATION that happens to share a file: nothing above counts it,
# nothing below lets it move a count, and the three figures already computed
# stand whatever this block does. `clear` empties it for the reason it empties
# the items: the session that started that work is over, and its background
# shells went with it.
work = body.get("work")
if not isinstance(work, list):
    work = []
work = [w for w in work if isinstance(w, dict)]
if mode == "clear":
    work = []
else:
    if mode == "work" and work_record is not None:
        # UPSERT BY ID, so a Monitor restarted under its own id is one row and
        # never two, exactly as a resumed subagent is one item.
        work = [w for w in work if w.get("id") != work_record["id"]]
        work.append(work_record)
        work = work[-SIDECAR_WORK_CAP:]
    if work and os.environ.get("SIDECAR_RECONCILE") != "0":
        try:
            work = _prove_work(work, transcript, now)
        except Exception:
            # A naming aid may never cost an event. The rows keep the words
            # they had, which is the whole of what a surface draws from them.
            pass

out = {
    "schema": "lane_subagents@1",
    "lane": lane,
    "at": now,
    "seq": seq,
    "active": active,
    "unproven": unproven,
    "by_ledger": by_ledger,
    "items": items,
}
if transcript:
    out["transcript"] = transcript
if dropped:
    out["dropped"] = dropped
if stopped and mode != "clear":
    out["stopped"] = stopped
if work:
    out["work"] = work
out["reconcile"] = {"at": now, "ok": reconcile_note is None}
if reconcile_note:
    out["reconcile"]["why"] = reconcile_note
# THE WRITER PID IS THE OWNER'S, NEVER THE TICK'S. A caretaker pass proves
# items for the session that owns the file and may not take its name.
if mode == "tick":
    if owner is not None:
        out["pid"] = owner
elif mine is not None:
    out["pid"] = mine
tmp = "%s.tmp.%d" % (path, os.getpid())
with open(tmp, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    f.write("\n")
os.replace(tmp, path)
PYEOF
} >/dev/null 2>&1
exit 0
