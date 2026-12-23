use std::collections::BTreeMap;
use std::sync::Mutex;

/// Maximum unencoded background payload. The page drops a truncated final record.
pub(crate) const BG_BLOCK_MAX: usize = 131_072;
/// Maximum unencoded detail payload.
pub(crate) const BG_DETAIL_MAX: usize = 393_216;
/// Maximum number of checklist files. In-progress files come first.
pub(crate) const BG_TASK_FILES_MAX: usize = 40;
/// Maximum bytes read from one checklist.
pub(crate) const BG_TASK_FILE_BYTES: usize = 8_192;
/// Maximum bytes taken from the end of one task output.
pub(crate) const BG_WORK_TAIL: usize = 320;
/// Maximum number of task outputs, newest first.
pub(crate) const BG_WORK_MAX: usize = 16;
/// Maximum number of workflow runs, ordered by journal modification time.
pub(crate) const BG_RUNS_MAX: usize = 4;

pub(crate) const BG_RUN_ENDED_MAX_S: u64 = 1_800;
/// Maximum number of start records per workflow run.
pub(crate) const BG_STARTED_LINES: usize = 96;
/// Maximum number of open agent records.
pub(crate) const BG_AGENTS_MAX: usize = 12;
/// Fresh agent records can report working status without a transcript scan.
pub(crate) const BG_AGENT_FRESH_S: u64 = 90;
/// Maximum lines scanned at the end of an agent record.
pub(crate) const BG_AGENT_TAIL_LINES: usize = 8;
/// Limit the bytes retained from each agent log line.
pub(crate) const BG_AGENT_LINE_CUT: usize = 65_536;
/// Limit the number of log files scanned in a background read.
pub(crate) const BG_LOGS_MAX: usize = 8;
/// Maximum bytes returned from the end of a detail log.
pub(crate) const BG_DETAIL_TAIL: usize = 8_192;
/// Maximum journal lines read for a workflow detail.
pub(crate) const BG_JOURNAL_LINES: usize = 256;
/// Maximum agents included in a workflow detail.
pub(crate) const BG_RUN_AGENTS_MAX: usize = 16;
/// Maximum bytes returned for terminal output.
pub(crate) const BG_TERMINAL_MAX: usize = 262_144;

/* THE FAR SIDE'S OWN BOUNDS, which the TypeScript side never needs to know. */

/// Time budget for one host scan. A section reached after the deadline reports a timeout.
pub(crate) const BG_BUDGET_S: u64 = 3;
/// Registry rows naming this lane that are tried, newest first. A lane normally has one live row
/// and a few dead ones from earlier sessions.
pub(crate) const BG_REGISTRY_ROWS: usize = 64;
/// Limit the number of previous sessions examined per scan.
pub(crate) const BG_PREV_LISTED: usize = 48;
/// Maximum previous sessions returned for the lane.
pub(crate) const BG_PREV_MAX: usize = crate::doccache::HIS_TURNS_PATHS_MOST - 1;
/// The newest rows of a lane's Codex record the block reads: one row per boot, so a few weeks of a lane's switches.
const BG_CODEX_ROWS: usize = 32;
/// Children of the lane's pane process whose environment is read for `CLAUDE_CONFIG_DIR`, at
/// most, after the pane process itself. A lane's pane runs claude, or a shell that started it.
pub(crate) const BG_PANE_CHILDREN_MAX: usize = 8;
/// Lane shells pids probed, at most. The shells sidecar lists a handful per lane.
pub(crate) const BG_PIDS_MAX: usize = 64;
/// Maximum bytes scanned at the end of an agent transcript.
pub(crate) const BG_AGENT_TAIL_BYTES: usize = 1_048_576;
/// Journal runs whose folders are looked at, newest first, before [`BG_RUNS_MAX`] are kept.
pub(crate) const BG_JOURNALS_SCANNED: usize = 16;
/// Bytes of each journal line the journal pass sees. A started line is well under 1 KiB (a 67
/// character key, an agent id, a sentence label and a phase); a result line carries a whole agent
/// answer and only its leading agent id is wanted.
pub(crate) const BG_JOURNAL_LINE_CUT: usize = 8_192;
/// Bytes of a Codex log's tail searched for its last line, and that line's cap.
pub(crate) const BG_LOG_TAIL: usize = 4_096;
pub(crate) const BG_LOG_LINE_CUT: usize = 400;

/// Agents whose model a block names, at most: the open agents of the `A` list first, then every
/// other agent the block's workflow runs started.
pub(crate) const BG_MODEL_AGENTS_MAX: usize = 48;
/// Limit the transcript reads used to identify models.
pub(crate) const BG_MODEL_READS_MAX: usize = 16;
/// Maximum lines scanned at the start of a Codex log when identifying its model.
pub(crate) const BG_LOG_HEAD_LINES: usize = 24;

/// Bytes of the model list file this read takes. A file over it is said in one `X ML` record and not read at all.
pub(crate) const BG_MODEL_LIST_MAX: usize = 16_384;
/// Records the model list section prints, at most (`ML` rows and the `MS` line together).
pub(crate) const BG_MODEL_LIST_ROWS: usize = 64;

/// THE MODEL LIST SECTION, laid in right after `V` so no time budget and no byte cap ever cuts it: a heavy lane's
/// block would otherwise read as a host with no list. Three states, three shapes:
///
/// - the file is absent: nothing at all, so a host with no list (every customer's) reads exactly as before;
/// - the file is there but cannot be read, or is over [`BG_MODEL_LIST_MAX`]: one `X ML <b64 reason>`;
/// - the file reads: `MF <mtime>`, then each row that passes the shape below as
///   `ML <id> <family> <b64 display> <added or ->`, and the file's `switch=<word>` line, if it has one, as
///   `MS <word>`: the word the host's lane switch answers to, `ids-1` once it takes an explicit model id.
///
/// The far side shapes and the TypeScript reader checks again, so a row is trusted on neither side alone: an id is
/// a letter then `a-z 0-9 . -`, at most 48; a family is `a-z`, at most 24; a display is at most 160 bytes here
/// (40 characters there); every control byte is stripped before the parse, so no row can forge an encoder mark. A
/// row that fails is skipped. The awk uses `length()` and no interval braces, for mawk and busybox.
const BG_MODEL_LIST_BLOCK: &str = r##"  bg_f="${SIMUX_MODEL_LIST_FILE:-}"
  if [ ! -f "$bg_f" ]; then :
  elif [ ! -r "$bg_f" ] || ! bg_stat "$bg_f"; then bg_x ML 'the model list file on this host cannot be read'
  elif [ "$bg_sz" -gt @BG_MODEL_LIST_MAX@ ]; then bg_x ML "the model list file is $bg_sz bytes, over the @BG_MODEL_LIST_MAX@ this app reads"
  else
    printf 'MF %s\n' "$bg_mt"
    tr -d '\000-\010\013-\037\177' < "$bg_f" | awk -F'|' 'function t(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }
/^[ \t]*#/ { next }
NF == 1 { l = t($0); if (l ~ /^switch=[a-z0-9-]+$/ && length(l) <= 40) print "MS " substr(l, 8); next }
NF != 4 { next }
{ i = t($1); f = t($2); d = t($3); a = t($4)
  if (i !~ /^[a-z][a-z0-9.-]*$/ || length(i) > 48 || f !~ /^[a-z]+$/ || length(f) > 24 || d == "" || length(d) > 160) next
  if (a !~ /^[0-9][0-9-]*$/ || length(a) > 10) a = "-"
  printf "ML %s %s \002%s\003 %s\n", i, f, d, a }' | head -n @BG_MODEL_LIST_ROWS@
  fi
"##;

/// Read sleep state only for a lane without a live Claude session.
const BG_SLEEP_BLOCK: &str = r##"    bg_f="$HOME/.dmux/state/lane-sleep/$lane.json"
    if [ -f "$bg_f" ] && [ -r "$bg_f" ] && bg_stat "$bg_f" && [ "$bg_sz" -le @SIDECAR_READ_MAX@ ]; then
      bg_zv=; bg_zs=; bg_zp=-; bg_n=0
      while IFS= read -r bg_l || [ -n "$bg_l" ]; do
        bg_n=$((bg_n + 1)); [ "$bg_n" -le 400 ] || break
        case "$bg_l" in *\"schema\":*)
          bg_v=${bg_l#*\"schema\":}; bg_v=${bg_v#"${bg_v%%[![:space:]]*}"}
          case "$bg_v" in \"lane_sleep@1\"*) bg_zv=1 ;; esac ;; esac
        case "$bg_l" in *\"state\":*)
          bg_v=${bg_l#*\"state\":}; bg_v=${bg_v#"${bg_v%%[![:space:]]*}"}
          case "$bg_v" in \"asleep\"*) bg_zs=asleep ;; \"waking\"*) bg_zs=waking ;; \"wake_failed\"*) bg_zs=failed ;; *) bg_zs=other ;; esac ;; esac
        case "$bg_l" in *\"pane\":*)
          bg_v=${bg_l#*\"pane\":}; bg_v=${bg_v#"${bg_v%%[![:space:]]*}"}; bg_v=${bg_v#\"}; bg_v=${bg_v%%\"*}
          case "$bg_v" in %|%*[!0-9]*) bg_zp=- ;; %*) bg_zp=$bg_v ;; *) bg_zp=- ;; esac ;; esac
      done < "$bg_f"
      if [ "$bg_zv" = 1 ]; then case "$bg_zs" in asleep|waking|failed)
        bg_zl=-; bg_zk=0; bg_zr=0; bg_za=-
        bg_uid=${UID:-$(id -u 2>/dev/null)}
        if [ -S "${TMUX_TMPDIR:-/tmp}/tmux-$bg_uid/default" ]; then
          bg_q=$(tmux display-message -p -t "=$lane:" '#{pane_id} #{pane_current_command} #{pane_start_command}' 2>/dev/null)
          bg_q=${bg_q%%"$bg_nl"*}
          bg_v=${bg_q%% *}
          case "$bg_v" in %|%*[!0-9]*) ;; %*) bg_zl=$bg_v ;; esac
          bg_c=${bg_q#* }; bg_c=${bg_c%% *}
          case "$bg_c" in bash|sh|dash|zsh) case "$bg_q" in *lane-sleeper*) bg_zk=1 ;; esac ;; esac
        fi
        [ ! -e "$HOME/.dmux/state/lane-sleep/$lane.wake-request" ] || bg_zr=1
        if bg_stat "$HOME/.dmux/state/lane-sleep/wake-heartbeat"; then
          bg_za=$((bg_now - bg_mt)); [ "$bg_za" -ge 0 ] || bg_za=0
        fi
        printf 'SL %s %s %s %s %s %s\n' "$bg_zs" "$bg_zp" "$bg_zl" "$bg_zk" "$bg_zr" "$bg_za" ;;
      esac; fi
    fi
"##;

/// Encode the bounded background records for transport.
const BG_ENCODER: &str = r##"BEGIN {
  B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  for (i = 1; i < 256; i++) ORD[sprintf("%c", i)] = i
  S1 = sprintf("%c", 1); S2 = sprintf("%c", 2); S3 = sprintf("%c", 3); S4 = sprintf("%c", 4); S5 = sprintf("%c", 5)
}
function put(s, last,   n, m, i, o, v, a, b) {
  s = CARRY s; n = length(s); m = last ? n : n - n % 3; o = ""
  for (i = 1; i <= m; i += 3) {
    a = (i + 1 <= m); b = (i + 2 <= m)
    v = ORD[substr(s, i, 1)] * 65536 + (a ? ORD[substr(s, i + 1, 1)] * 256 : 0) + (b ? ORD[substr(s, i + 2, 1)] : 0)
    o = o substr(B64, int(v / 262144) + 1, 1) substr(B64, int(v / 4096) % 64 + 1, 1) (a ? substr(B64, int(v / 64) % 64 + 1, 1) : "=") (b ? substr(B64, v % 64 + 1, 1) : "=")
    if (length(o) >= 4096) { printf "%s", o; o = "" }
  }
  printf "%s", o
  CARRY = substr(s, m + 1); DONE += m
}
function start() { CARRY = ""; DONE = 0 }
function finish() { put("", 1); if (DONE == 0) printf "-" }
function file(path,   line, r) {
  start()
  while ((r = (getline line < path)) > 0) put(line "\n", 0)
  close(path)
  finish()
}
function emit(text,   p, q, e, f) {
  while (1) {
    p = index(text, S2); q = index(text, S4)
    if (p == 0 && q == 0) { printf "%s", text; return }
    if (p == 0 || (q > 0 && q < p)) { p = q; e = S5; f = 1 } else { e = S3; f = 0 }
    printf "%s", substr(text, 1, p - 1)
    text = substr(text, p + 1); q = index(text, e)
    if (q == 0) q = length(text) + 1
    if (f) file(substr(text, 1, q - 1)); else { start(); put(substr(text, 1, q - 1), 0); finish() }
    text = substr(text, q + 1)
  }
}
BLOB && $0 == S1 "E" { finish(); printf "\n"; BLOB = 0; next }
BLOB { put((LINES++ ? "\n" : "") $0, 0); next }
index($0, S1 "B") == 1 { emit(substr($0, 3)); start(); BLOB = 1; LINES = 0; next }
{ emit($0); printf "\n" }
END { if (BLOB) { finish(); printf "\n" } }
"##;

/// The background block's text. Every `bg_` name is this block's own, so nothing collides with
/// the three file reads that run before it in the same shell. It reads the lane from `$lane`,
/// which the caller sets from a name `is_shell_safe` already admitted.
const BACKGROUND_SCRIPT: &str = r##"LC_ALL=C; export LC_ALL
if base64 -w 0 </dev/null >/dev/null 2>&1; then bg_enc() { base64 -w 0; }; else bg_enc() { base64 | tr -d '\n'; }; fi
bg_nl='
'
if stat -c '%Y' / >/dev/null 2>&1; then bg_stats() { stat -c '%Y %s %n' "$@" 2>/dev/null; }; else bg_stats() { stat -f '%m %z %N' "$@" 2>/dev/null; }; fi
bg_stat() { bg_mt=; bg_sz=; set -- $(bg_stats "$1"); case "$1" in ''|*[!0-9]*) return 1 ;; esac; case "$2" in ''|*[!0-9]*) return 1 ;; esac; bg_mt=$1; bg_sz=$2; }
bg_x() { printf 'X %s \002%s\003\n' "$1" "$2"; }
bg_awk='@BG_ENCODER@'
bg_over() { [ $(( $(date +%s) - bg_t0 )) -ge @BG_BUDGET_S@ ]; }
bg_fields() { tail -c @BG_AGENT_TAIL_BYTES@ "$1" 2>/dev/null | tail -n @BG_AGENT_TAIL_LINES@ | cut -c 1-@BG_AGENT_LINE_CUT@ | grep -n -o -E '"type":"(assistant|user|attachment|system|tool_use|tool_result|text|thinking)"|"stop_reason":"[a-z_]*"|"name":"[A-Za-z_]+"|"description":"[^"]{0,200}"|"timeout":[0-9]+'; }
bg_journal() { cut -c 1-@BG_JOURNAL_LINE_CUT@ "$1" 2>/dev/null | awk -v keep="$2" '
index($0, "{\"type\":\"started\"") == 1 { ns++; sl[ns] = $0; if (match($0, /"agentId":"[A-Za-z0-9_-]+"/)) sa[ns] = substr($0, RSTART + 11, RLENGTH - 12); next }
index($0, "{\"type\":\"result\"") == 1 && match($0, /"agentId":"[A-Za-z0-9_-]+"/) { nr++; a = substr($0, RSTART + 11, RLENGTH - 12); if (!(a in rs)) { rs[a] = 1; rl = rl (rl == "" ? "" : ",") a } }
END {
  printf "%d %d %s\n", ns, nr, (rl == "" ? "-" : rl)
  o = ""; u = ""; for (i = 1; i <= ns; i++) if (sa[i] != "" && !(sa[i] in seen)) { seen[sa[i]] = 1; u = u " " sa[i]; if (!(sa[i] in rs)) o = o " " sa[i] }
  print (o == "" ? "-" : substr(o, 2))
  print (u == "" ? "-" : substr(u, 2))
  for (i = (ns > keep ? ns - keep + 1 : 1); i <= ns; i++) print sl[i]
}'; }
bg_summary() { awk '
BEGIN { for (i = 1; i < 32; i++) C[sprintf("%c", i)] = 1 }
{
  p = index($0, "\"summary\":\""); if (p == 0) exit
  s = substr($0, p + 11); o = ""
  while (s != "") {
    c = substr(s, 1, 1)
    if (c == "\"") break
    if (c == "\\") {
      c = substr(s, 2, 1)
      if (c == "u") { s = substr(s, 7); continue }
      if (c == "n" || c == "t" || c == "r") c = " "
      s = substr(s, 3)
    } else s = substr(s, 2)
    if (!(c in C)) o = o c
  }
  print substr(o, 1, 300); exit
}'; }
bg_sid=; bg_spid=; bg_cfg=; bg_td=; bg_tr=; bg_prevs=; bg_ptmp=; bg_cwd=; bg_why='this host keeps no Claude Code session registry'; bg_prev=; bg_first=
{
for bg_reg in "${SIMUX_SESSION_REGISTRY:-}" "$HOME/.claude/sessions" -; do
  [ -n "$bg_reg" ] || continue
  if [ "$bg_reg" = - ]; then
    bg_reg=; bg_p=
    if [ -r "/proc/$$/environ" ]; then
      bg_uid=${UID:-$(id -u)}
      [ -S "${TMUX_TMPDIR:-/tmp}/tmux-$bg_uid/default" ] && bg_p=$(tmux list-panes -t "=$lane:" -F '#{pane_pid}')
    fi
    bg_p=${bg_p%%"$bg_nl"*}
    case "$bg_p" in ''|*[!0-9]*) continue ;; esac
    bg_q=
    if [ -r "/proc/$bg_p/task/$bg_p/children" ]; then read -r bg_q < "/proc/$bg_p/task/$bg_p/children"; else bg_q=$(pgrep -P "$bg_p"); fi
    bg_n=0
    for bg_pp in $bg_p $bg_q; do
      [ "$bg_n" -le @BG_PANE_CHILDREN_MAX@ ] || break
      bg_n=$((bg_n + 1))
      case "$bg_pp" in ''|*[!0-9]*) continue ;; esac
      [ -r "/proc/$bg_pp/environ" ] || continue
      bg_reg=$(tr '\0' '\n' < "/proc/$bg_pp/environ" | sed -n 's/^CLAUDE_CONFIG_DIR=\(..*\)/\1/p')
      bg_reg=${bg_reg%%"$bg_nl"*}
      [ -z "$bg_reg" ] || break
    done
    [ -n "$bg_reg" ] || continue
    bg_reg=$bg_reg/sessions
    if [ -n "$bg_first" ] && [ "$bg_reg" -ef "$bg_first" ]; then continue; fi
  fi
  [ -d "$bg_reg" ] || continue
  if [ -n "$bg_prev" ] && [ "$bg_reg" -ef "$bg_prev" ]; then continue; fi
  bg_prev=$bg_reg; bg_first=${bg_first:-$bg_reg}; bg_why='no live claude for this lane in the session registry'
  bg_rows=$(grep -l "\"tmux\":\"$lane:" "$bg_reg"/*.json)
  case "$bg_rows" in *"$bg_nl"*) bg_rows=$(ls -t $bg_rows | head -n @BG_REGISTRY_ROWS@) ;; esac
  for bg_f in $bg_rows; do
    bg_q=$(sed -n -e 's/^{"pid":\([1-9][0-9]*\),.*"sessionId":"\([0-9a-f-]*\)".*/\1 \2/p' -e 's/.*"cwd":"\([^"]*\)".*/C\1/p' "$bg_f")
    bg_c=; case "$bg_q" in *"$bg_nl"C*) bg_c=${bg_q#*"$bg_nl"C}; bg_q=${bg_q%%"$bg_nl"*} ;; esac
    bg_p=${bg_q%% *}; bg_s=${bg_q#* }
    case "$bg_p" in ''|*[!0-9]*) continue ;; esac
    case "$bg_s" in ''|*[!0-9a-f-]*) continue ;; esac
    [ "$bg_p" -gt 1 ] && kill -0 "$bg_p" || continue
    if [ -r "/proc/$bg_p/cmdline" ]; then bg_q=$(tr '\0' ' ' < "/proc/$bg_p/cmdline"); else bg_q=$(ps -p "$bg_p" -o command=); fi
    case "$bg_q" in *claude*) ;; *) continue ;; esac
    bg_cfg=; bg_ptmp=
    for bg_q in $(tr '\0' '\n' < "/proc/$bg_p/environ" | sed -n 's/^CLAUDE_CONFIG_DIR=\(..*\)/C\1/p; s/^TMPDIR=\(..*\)/T\1/p'); do
      case "$bg_q" in C*) [ -n "$bg_cfg" ] || bg_cfg=${bg_q#C} ;; T*) [ -n "$bg_ptmp" ] || bg_ptmp=${bg_q#T} ;; esac
    done
    [ -n "$bg_cfg" ] || bg_cfg="$HOME/.claude"
    bg_sid=$bg_s; bg_spid=$bg_p; bg_cwd=$bg_c; break 2
  done
done
if [ -n "$bg_sid" ]; then
  bg_uid=${UID:-$(id -u)}; bg_slug=
  [ -z "$bg_cwd" ] || bg_slug=$(printf '%s' "$bg_cwd" | tr -c 'A-Za-z0-9' '-')
  bg_tried=
  for bg_t in "$bg_ptmp" "${TMPDIR:-/tmp}" /tmp; do
    bg_t=${bg_t%/}
    case "$bg_tried" in *"<$bg_t>"*) continue ;; esac
    bg_tried="$bg_tried<$bg_t>"
    [ -n "$bg_t" ] || continue
    bg_f="$bg_t/claude-$bg_uid/$bg_slug/$bg_sid/tasks"
    if [ -n "$bg_slug" ] && [ -d "$bg_f" ]; then bg_td=$bg_f; break; fi
    for bg_f in "$bg_t/claude-$bg_uid"/*/"$bg_sid"/tasks; do
      if [ -d "$bg_f" ]; then bg_td=$bg_f; break 2; fi
    done
  done
  for bg_f in "$bg_cfg"/projects/*/"$bg_sid".jsonl; do
    if [ -f "$bg_f" ]; then bg_tr=$bg_f; break; fi
  done
  if [ -n "$bg_tr" ]; then
    # Earlier sessions lie in every folder of the config folder's projects (a lane may have been started in
    # another folder): newest N of each folder, merged newest first, so other lanes cannot crowd them out.
    bg_pl=
    for bg_d in "$bg_cfg"/projects/*/; do
      [ -d "$bg_d" ] || continue
      bg_d=${bg_d%/}
      bg_n=0
      for bg_f in $(ls -t "$bg_d" | head -n @BG_PREV_LISTED@); do
        # A session kept compressed (<session>.jsonl.gz, to save disk) is named like a plain one, by the same name rule;
        # the live session never is, and when both copies lie in the folder the plain one wins.
        case "$bg_f" in
          "$bg_sid.jsonl"|"$bg_sid.jsonl.gz"|*[!0-9a-f-]*.jsonl|*[!0-9a-f-]*.jsonl.gz) continue ;;
          *.jsonl) ;;
          *.jsonl.gz) [ ! -e "$bg_d/${bg_f%.gz}" ] || continue ;;
          *) continue ;;
        esac
        [ -f "$bg_d/$bg_f" ] || continue
        bg_pl="$bg_pl$bg_d/$bg_f$bg_nl"; bg_n=$((bg_n + 1))
        [ "$bg_n" -lt @BG_PREV_MAX@ ] || break
      done
    done
    bg_n=0
    if [ -n "$bg_pl" ]; then
      for bg_f in $(ls -t $bg_pl 2>/dev/null); do
        bg_prevs="$bg_prevs $bg_f"; bg_n=$((bg_n + 1))
        [ "$bg_n" -lt @BG_PREV_MAX@ ] || break
      done
    fi
  fi
fi
} 2>/dev/null
bg_block() {
  bg_t0=$(date +%s); bg_now=$bg_t0
  printf 'V 1\n'
@BG_MODEL_LIST_BLOCK@  if [ -n "$bg_sid" ]; then
    printf 'S %s %s \002%s\003 \002%s\003 \002%s\003\n' "$bg_spid" "$bg_sid" "$bg_cfg" "$bg_td" "$bg_tr"
    for bg_f in $bg_prevs; do printf 'SP \002%s\003\n' "$bg_f"; done
  else
    printf 'S- \002%s\003\n' "$bg_why"
@BG_SLEEP_BLOCK@  fi
  bg_ptasks=
  bg_f="$HOME/.dmux/state/lane-shells/$lane.json"
  if [ -f "$bg_f" ] && [ -r "$bg_f" ]; then
    bg_pids=$(head -c @SIDECAR_READ_MAX@ "$bg_f" | tr ',' '\n' | sed -n 's/^[[:space:]{[]*"pid":[[:space:]]*\([1-9][0-9]*\)[[:space:]]*[]}]*[[:space:]]*$/\1/p' | head -n @BG_PIDS_MAX@)
    set --
    for bg_p in $bg_pids; do
      if [ "$bg_p" -gt 1 ] && [ -e "/proc/$bg_p/fd/1" ]; then set -- "$@" "/proc/$bg_p/fd/1"; fi
    done
    bg_q=; bg_map=' '
    [ $# -eq 0 ] || bg_q=$(ls -l "$@")
    bg_ifs=$IFS; IFS=$bg_nl; set -f
    for bg_l in $bg_q; do
      case "$bg_l" in *" -> "*/tasks/*.output) ;; *) continue ;; esac
      bg_p=${bg_l%%/fd/1 -> *}; bg_p=${bg_p##*/proc/}
      bg_k=${bg_l##*/}; bg_k=${bg_k%.output}
      case "$bg_p:$bg_k" in *[!A-Za-z0-9_:-]*|:*|*:) continue ;; esac
      bg_map="$bg_map$bg_p:$bg_k "
    done
    IFS=$bg_ifs; set +f
    for bg_p in $bg_pids; do
      bg_a=0; bg_k=-
      if [ "$bg_p" -gt 1 ] && kill -0 "$bg_p"; then
        bg_a=1
        case "$bg_map" in *" $bg_p:"*) bg_k=${bg_map#*" $bg_p:"}; bg_k=${bg_k%% *} ;; esac
        [ "$bg_k" = - ] || bg_ptasks="$bg_ptasks $bg_k"
      fi
      printf 'P %s %s %s\n' "$bg_p" "$bg_a" "$bg_k"
    done
  fi
  if [ -n "$bg_sid" ]; then
    set -- "$bg_cfg/tasks/$bg_sid"/*.json
    if [ -f "$1" ]; then
      bg_all=$#
      bg_done=$(grep -l -E '"status":[[:space:]]*"completed"' "$@" | wc -l | tr -d ' ')
      bg_ifs=$IFS; IFS=$bg_nl; set -f
      bg_q=$( { grep -l -E '"status":[[:space:]]*"in_progress"' "$@"; grep -L -E '"status":[[:space:]]*"(completed|in_progress)"' "$@"; } | head -n @BG_TASK_FILES_MAX@)
      set -- $bg_q
      bg_q=
      [ $# -eq 0 ] || bg_q=$(bg_stats "$@")
      for bg_l in $bg_q; do
        bg_sz=${bg_l#* }; bg_f=${bg_sz#* }; bg_sz=${bg_sz%% *}
        case "$bg_sz" in ''|*[!0-9]*|0) printf 'K -\n'; continue ;; esac
        if [ "$bg_sz" -le @BG_TASK_FILE_BYTES@ ]; then printf 'K \004%s\005\n' "$bg_f"
        else printf '\001BK \n'; head -c @BG_TASK_FILE_BYTES@ "$bg_f"; printf '\n\001E\n'; fi
      done
      IFS=$bg_ifs; set +f
      printf 'KC %s %s\n' "$((bg_all - ${bg_done:-0}))" "${bg_done:-0}"
    else
      printf 'KC 0 0\n'
    fi
  fi
  bg_live=0; bg_lg="$HOME/.dmux/state/lane-subagents/$lane.json"; bg_ids=; bg_ag=; bg_wa=
  if [ -n "$bg_sid" ] && [ -f "$bg_lg" ] && [ -r "$bg_lg" ]; then
    bg_q=$(head -c @SIDECAR_READ_MAX@ "$bg_lg" | grep -o -E '"pid":[[:space:]]*[0-9]+|"transcript":[[:space:]]*"[^"]*"|"task":[[:space:]]*"[A-Za-z0-9_-]+"|"record":[[:space:]]*"[^"]*/agent-[A-Za-z0-9_-]+\.jsonl"')
    bg_p=; bg_l=; bg_ifs=$IFS; IFS=$bg_nl; set -f
    for bg_k in $bg_q; do
      case "$bg_k" in
        '"pid":'*) bg_p=${bg_k##*[!0-9]} ;;
        '"transcript":'*) bg_l=${bg_k%\"}; bg_l=${bg_l##*/} ;;
      esac
    done
    if [ -n "$bg_p" ] && [ "$bg_p" -gt 1 ] && kill -0 "$bg_p" && [ "$bg_l" = "$bg_sid.jsonl" ]; then
      bg_live=1
      for bg_k in $bg_q; do
        case "$bg_k" in
          '"task":'*) bg_k=${bg_k%\"}; bg_ids="$bg_ids ${bg_k##*\"}" ;;
          '"record":'*) bg_k=${bg_k%\"}; bg_k=${bg_k##*\"}; bg_l=${bg_k##*/agent-}; bg_ag="$bg_ag$bg_nl${bg_l%.jsonl} $bg_k" ;;
        esac
      done
    fi
    IFS=$bg_ifs; set +f
  fi
  if [ -n "$bg_td" ]; then
    set --
    for bg_k in $(printf '%s\n' $bg_ids $bg_ptasks | awk 'NF && !s[$0]++' | tail -n @BG_WORK_MAX@); do set -- "$@" "$bg_td/$bg_k.output"; done
    if [ $# -gt 0 ]; then
      bg_q=$(bg_stats "$@"); bg_seen=' '
      bg_ifs=$IFS; IFS=$bg_nl; set -f
      for bg_l in $bg_q; do
        bg_mt=${bg_l%% *}; bg_l=${bg_l#* }; bg_sz=${bg_l%% *}; bg_l=${bg_l#* }
        bg_k=${bg_l##*/}; bg_k=${bg_k%.output}
        case "$bg_mt" in ''|*[!0-9]*) continue ;; esac
        case "$bg_sz" in ''|*[!0-9]*) continue ;; esac
        case "$bg_k" in ''|*[!A-Za-z0-9_-]*) continue ;; esac
        bg_seen="$bg_seen$bg_k "
        if [ "$bg_sz" -eq 0 ]; then printf 'O %s %s 0 -\n' "$bg_k" "$bg_mt"; continue; fi
        if [ "$bg_sz" -le @BG_WORK_TAIL@ ]; then printf 'O %s %s %s \004%s\005\n' "$bg_k" "$bg_mt" "$bg_sz" "$bg_l"
        else printf '\001BO %s %s %s \n' "$bg_k" "$bg_mt" "$bg_sz"; tail -c @BG_WORK_TAIL@ "$bg_l"; printf '\n\001E\n'; fi
      done
      IFS=$bg_ifs; set +f
      for bg_l in "$@"; do
        bg_k=${bg_l##*/}; bg_k=${bg_k%.output}
        case "$bg_seen" in *" $bg_k "*) ;; *) printf 'O- %s \002%s\003\n' "$bg_k" 'its output file is gone or not yet written' ;; esac
      done
    fi
  elif [ -n "$bg_sid" ]; then
    bg_x O 'this session has no tasks folder on this host'
  fi
  if [ -z "$bg_sid" ]; then :
  elif bg_over; then bg_x W 'skipped, the far side passed its time budget'
  else
    bg_n=0; bg_wn=$bg_nl
    for bg_j in $(ls -t "$bg_cfg"/projects/*/"$bg_sid"/subagents/workflows/wf_*/journal.jsonl 2>/dev/null | head -n @BG_JOURNALS_SCANNED@); do
      [ "$bg_n" -lt @BG_RUNS_MAX@ ] || break
      bg_rd=${bg_j%/journal.jsonl}; bg_r=${bg_rd##*/}
      case "$bg_r" in ''|*[!A-Za-z0-9_-]*) continue ;; esac
      bg_stat "$bg_j" || continue
      bg_jm=$bg_mt; bg_term=
      for bg_f in "$bg_cfg"/projects/*/"$bg_sid"/workflows/"$bg_r".json; do
        if [ -f "$bg_f" ]; then bg_term=$bg_f; break; fi
      done
      bg_ts=-; bg_tm=-; bg_nm=; bg_tk=
      if [ -n "$bg_term" ] && bg_stat "$bg_term"; then
        bg_tm=$bg_mt; bg_st=; bg_ifs=$IFS; IFS=$bg_nl; set -f
        for bg_q in $(grep -o -E '"taskId":"[A-Za-z0-9_-]+"|"workflowName":"[^"]*","status":"[a-z_]+"|"status":"[a-z_]+"' "$bg_term"); do
          case "$bg_q" in
            '"taskId":'*) [ -n "$bg_tk" ] || { bg_tk=${bg_q%\"}; bg_tk=${bg_tk##*\"}; } ;;
            '"workflowName":'*) bg_ts=${bg_q%\"}; bg_ts=${bg_ts##*\"}; bg_nm=${bg_q#\"workflowName\":\"}; bg_nm=${bg_nm%%\",\"status\":*} ;;
            '"status":'*) bg_st=${bg_q%\"}; bg_st=${bg_st##*\"} ;;
          esac
        done
        IFS=$bg_ifs; set +f
        [ -n "$bg_nm" ] || bg_ts=${bg_st:--}
        [ "$bg_ts" != killed ] && [ $((bg_now - bg_tm)) -gt @BG_RUN_ENDED_MAX_S@ ] && { bg_wn=$bg_wn$bg_nm$bg_nl; continue; }
      elif [ -n "$bg_tr" ]; then
        bg_q=$(grep -m 1 -o "\"taskId\":\"[A-Za-z0-9_-]*\",\"taskType\":\"local_workflow\",\"workflowName\":\"[^\"]*\",\"runId\":\"$bg_r\"" "$bg_tr")
        bg_q=${bg_q%%"$bg_nl"*}
        if [ -n "$bg_q" ]; then
          bg_tk=${bg_q#\"taskId\":\"}; bg_tk=${bg_tk%%\"*}
          bg_nm=${bg_q#*\"workflowName\":\"}; bg_nm=${bg_nm%%\",\"runId\":*}
        fi
      fi
      bg_ds=
      for bg_f in "$bg_cfg"/projects/*/"$bg_sid"/workflows/scripts/*-"$bg_r".js; do
        if [ -f "$bg_f" ]; then
          [ -n "$bg_nm" ] || { bg_nm=${bg_f##*/}; bg_nm=${bg_nm%-"$bg_r".js}; }
          bg_ds=$(awk '
BEGIN { for (i = 1; i < 32; i++) C[sprintf("%c", i)] = 1 }
NR > 60 { exit }
!m && /meta[ \t]*=/ { m = NR }
m && NR - m <= 12 && match($0, /description[ \t]*:[ \t]*/) {
  s = substr($0, RSTART + RLENGTH); q = substr(s, 1, 1)
  if (q != sprintf("%c", 39) && q != "\"" && q != "`") exit
  s = substr(s, 2); o = ""
  while (s != "") {
    c = substr(s, 1, 1)
    if (c == q) break
    if (c == "\\") {
      c = substr(s, 2, 1)
      if (c == "u") { s = substr(s, 7); continue }
      if (c == "n" || c == "t" || c == "r") c = " "
      s = substr(s, 3)
    } else s = substr(s, 2)
    if (!(c in C)) o = o c
  }
  print substr(o, 1, 300); exit
}' "$bg_f" 2>/dev/null)
          break
        fi
      done
      if [ -z "$bg_ds" ] && [ -n "$bg_term" ]; then
        bg_ds=$(grep -o -E '"summary":"([^"\\]|\\.)*","workflowName":"' "$bg_term" | head -n 1 | bg_summary)
      fi
      if [ -z "$bg_ds" ] && [ -n "$bg_tr" ]; then
        bg_ds=$(grep -m 1 -o -E "\"runId\":\"$bg_r\",\"summary\":\"([^\"\\\\]|\\\\.)*\"" "$bg_tr" | head -n 1 | bg_summary)
      fi
      if [ -z "$bg_nm" ] && [ -n "$bg_tr" ]; then
        bg_q=$(grep -m 1 -o "\"workflowName\":\"[^\"]*\",\"runId\":\"$bg_r\"" "$bg_tr")
        bg_q=${bg_q%%"$bg_nl"*}
        if [ -n "$bg_q" ]; then bg_nm=${bg_q#\"workflowName\":\"}; bg_nm=${bg_nm%%\",\"runId\":*}; fi
      fi
      if [ "$bg_ts" = killed ] && [ -n "$bg_nm" ]; then
        case "$bg_wn" in *"$bg_nl$bg_nm$bg_nl"*) continue ;; esac
      fi
      bg_wn=$bg_wn$bg_nm$bg_nl
      case "$bg_tk" in ''|*[!A-Za-z0-9_-]*) bg_tk=- ;; esac
      case "$bg_ts" in ''|*[!a-z_-]*) bg_ts=- ;; esac
      bg_q=$(bg_journal "$bg_j" @BG_STARTED_LINES@)
      bg_h=${bg_q%%"$bg_nl"*}; bg_q=${bg_q#*"$bg_nl"}
      bg_o=${bg_q%%"$bg_nl"*}; bg_q=${bg_q#*"$bg_nl"}
      bg_u=${bg_q%%"$bg_nl"*}
      case "$bg_q" in *"$bg_nl"*) bg_q=${bg_q#*"$bg_nl"} ;; *) bg_q= ;; esac
      set -- $bg_h
      printf 'W %s %s %s %s %s %s \002%s\003 %s \002%s\003 \002%s\003\n' "$bg_r" "$bg_jm" "${1:-0}" "${2:-0}" "$bg_ts" "$bg_tm" "$bg_nm" "$bg_tk" "$bg_j" "$bg_ds"
      if [ -n "$bg_q" ]; then printf '\001BWS %s \n%s\n\n\001E\n' "$bg_r" "$bg_q"; else printf 'WS %s -\n' "$bg_r"; fi
      printf 'WR %s %s\n' "$bg_r" "${3:--}"
      if [ "$bg_o" != - ]; then
        for bg_k in $bg_o; do bg_ag="$bg_ag$bg_nl$bg_k $bg_rd/agent-$bg_k.jsonl"; done
      fi
      if [ "$bg_u" != - ]; then
        for bg_k in $bg_u; do bg_wa="$bg_wa$bg_nl$bg_k $bg_rd/agent-$bg_k.jsonl"; done
      fi
      bg_n=$((bg_n + 1))
    done
  fi
  if [ -z "$bg_ag" ]; then :
  elif bg_over; then bg_x A 'skipped, the far side passed its time budget'
  else
    bg_ag=$(printf '%s\n' "$bg_ag" | awk 'NF >= 2 && !s[$1]++' | head -n @BG_AGENTS_MAX@)
    set --
    bg_ifs=$IFS; IFS=$bg_nl; set -f
    for bg_l in $bg_ag; do set -- "$@" "${bg_l#* }"; done
    bg_q=$(bg_stats "$@"); bg_seen=' '
    for bg_l in $bg_q; do
      bg_mt=${bg_l%% *}; bg_l=${bg_l#* }; bg_sz=${bg_l%% *}; bg_l=${bg_l#* }
      bg_k=${bg_l##*/agent-}; bg_k=${bg_k%.jsonl}
      case "$bg_mt" in ''|*[!0-9]*) continue ;; esac
      case "$bg_sz" in ''|*[!0-9]*) continue ;; esac
      case "$bg_k" in ''|*[!A-Za-z0-9_-]*) continue ;; esac
      if [ $((bg_now - bg_mt)) -le @BG_AGENT_FRESH_S@ ]; then printf 'A %s %s %s -\n' "$bg_k" "$bg_mt" "$bg_sz"
      else printf '\001BA %s %s %s \n' "$bg_k" "$bg_mt" "$bg_sz"; bg_fields "$bg_l"; printf '\n\001E\n'; fi
      bg_seen="$bg_seen$bg_k "
    done
    for bg_l in $bg_ag; do
      bg_k=${bg_l%% *}
      case "$bg_seen" in *" $bg_k "*) ;; *) bg_x A "agent $bg_k has no record file yet" ;; esac
    done
    IFS=$bg_ifs; set +f
  fi
  if [ -z "$bg_ag$bg_wa" ]; then :
  elif bg_over; then bg_x AM 'skipped, the far side passed its time budget'
  else
    bg_q=$(printf '%s\n' "$bg_ag" "$bg_wa" | awk 'NF >= 2 && !s[$1]++' | head -n @BG_MODEL_AGENTS_MAX@)
    set --
    bg_ifs=$IFS; IFS=$bg_nl; set -f
    for bg_l in $bg_q; do
      bg_k=${bg_l%% *}
      case "$bg_k" in ''|*[!A-Za-z0-9_-]*) continue ;; esac
      case "$bg_mk" in
        *" $bg_k="*) bg_m=${bg_mk#*" $bg_k="}; printf 'AM %s %s\n' "$bg_k" "${bg_m%% *}" ;;
        *) if [ $# -lt @BG_MODEL_READS_MAX@ ] && [ -f "${bg_l#* }" ]; then set -- "$@" "${bg_l#* }"; fi ;;
      esac
    done
    IFS=$bg_ifs; set +f
    [ $# -eq 0 ] || grep -m 1 -o -H '"message":{"model":"[A-Za-z0-9._:-]*"' "$@" | sed -n 's|^.*/agent-\([A-Za-z0-9_-]*\)\.jsonl:"message":{"model":"\([A-Za-z0-9._:-]\{1,64\}\)"$|AM \1 \2|p'
  fi
  bg_f="$HOME/.dmux/state/codex-workers/$lane.json"
  if [ ! -f "$bg_f" ]; then :
  elif bg_over; then bg_x L 'skipped, the far side passed its time budget'
  else
    bg_n=0
    { head -c @SIDECAR_READ_MAX@ "$bg_f"; echo; } | tr ',' '\n' | sed -n 's/^[[:space:]{[]*"log":[[:space:]]*"\([^"]*\)"[[:space:]]*[]}]*[[:space:]]*$/\1/p' | head -n @BG_LOGS_MAX@ | while IFS= read -r bg_k; do
      if [ -r "$bg_k" ] && bg_stat "$bg_k"; then
        bg_o=$(tail -c @BG_LOG_TAIL@ "$bg_k" | grep -v '^[[:space:]]*$' | tail -n 1 | cut -c 1-@BG_LOG_LINE_CUT@ | tr -d '\001-\005')
        printf 'L %s %s %s \002%s\003 \002%s\003\n' "$bg_n" "$bg_mt" "$bg_sz" "$bg_k" "$bg_o"
      else
        bg_x L "the codex worker file names a log this host cannot read: $bg_k"
      fi
      bg_n=$((bg_n + 1))
    done
    { head -c @SIDECAR_READ_MAX@ "$bg_f"; echo; } | tr ',' '\n' | sed -n 's/^[[:space:]{[]*"log":[[:space:]]*"\([^"]*\)"[[:space:]]*[]}]*[[:space:]]*$/\1/p' | head -n @BG_LOGS_MAX@ | awk '{ p = $0; c = 0; while (c < @BG_LOG_HEAD_LINES@ && (getline line < p) > 0) { c++; if (line ~ /^model: [A-Za-z0-9._:-]+[ \t\r]*$/) { sub(/^model: /, "", line); sub(/[ \t\r]*$/, "", line); if (length(line) <= 64) print "LM " (NR - 1) " " line; break } } close(p) }'
    bg_c="${SIMUX_CODEX_MODEL_FILE:-}"
    if [ -f "$bg_c" ] && bg_stat "$bg_c"; then
      bg_q=$(sed -n 's/^CODEX_MODEL=\([A-Za-z0-9._:-]\{1,64\}\)[[:space:]]*$/\1/p' "$bg_c" | tail -n 1)
      [ -z "$bg_q" ] || printf 'CM %s %s\n' "$bg_q" "$bg_mt"
    fi
  fi
}
printf 'DMUX-BG DMUX-B64 %s\n' "$(bg_block 2>/dev/null | LC_ALL=C awk "$bg_awk" | head -c @BG_BLOCK_MAX@ | bg_enc)"
"##;

/// The detail block's text. It runs after [`BACKGROUND_SCRIPT`] in the same shell, reusing its
/// session binding and helpers, and reads `$bg_dk` and `$bg_di`, which [`detail_block`] sets from
/// a key [`detail_key_safe`] admitted.
const DETAIL_SCRIPT: &str = r##"bg_tail() {
  if ! bg_stat "$1"; then bg_x T 'log removed'
  elif [ "$bg_sz" -eq 0 ]; then printf 'T %s 0 -\n' "$bg_mt"
  else printf '\001BT %s %s \n' "$bg_mt" "$bg_sz"; tail -c @BG_DETAIL_TAIL@ "$1"; printf '\n\001E\n'; fi
}
bg_detail() {
  printf 'V 1\n'
  case "$bg_dk" in
  task)
    if [ -z "$bg_td" ]; then bg_x T 'no live session on this host, so no task log'
    else bg_tail "$bg_td/$bg_di.output"; fi ;;
  codex)
    case "$bg_di" in *[!0-9]*|?????*|0?*) bg_x T 'a Codex log is asked for by its number'; return ;; esac
    bg_f="$HOME/.dmux/state/codex-workers/$lane.json"; bg_k=
    [ -f "$bg_f" ] && bg_k=$(head -c @SIDECAR_READ_MAX@ "$bg_f" | tr ',' '\n' | sed -n 's/^[[:space:]{[]*"log":[[:space:]]*"\([^"]*\)"[[:space:]]*[]}]*[[:space:]]*$/\1/p' | sed -n "$((bg_di + 1))p")
    if [ -n "$bg_k" ] && [ -r "$bg_k" ]; then bg_tail "$bg_k"; else bg_x T 'log removed'; fi ;;
  agent)
    bg_k=
    if [ -n "$bg_sid" ]; then
      for bg_f in "$bg_cfg"/projects/*/"$bg_sid"/subagents/agent-"$bg_di".jsonl "$bg_cfg"/projects/*/"$bg_sid"/subagents/workflows/*/agent-"$bg_di".jsonl; do
        if [ -f "$bg_f" ]; then bg_k=$bg_f; break; fi
      done
    fi
    if [ -z "$bg_k" ]; then bg_x E 'this agent has no record in the live session'; return; fi
    printf 'M \004%s\005\n' "${bg_k%.jsonl}.meta.json"
    printf '\001BE \n'; bg_fields "$bg_k"; printf '\n\001E\n' ;;
  run)
    bg_rd=
    if [ -n "$bg_sid" ]; then
      for bg_f in "$bg_cfg"/projects/*/"$bg_sid"/subagents/workflows/"$bg_di"; do
        if [ -f "$bg_f/journal.jsonl" ]; then bg_rd=$bg_f; break; fi
      done
    fi
    if [ -z "$bg_rd" ]; then bg_x J 'this run has no journal in the live session'; return; fi
    bg_q=$(bg_journal "$bg_rd/journal.jsonl" @BG_JOURNAL_LINES@)
    bg_h=${bg_q%%"$bg_nl"*}; bg_q=${bg_q#*"$bg_nl"}
    bg_q=${bg_q#*"$bg_nl"}
    bg_u=${bg_q%%"$bg_nl"*}
    case "$bg_q" in *"$bg_nl"*) bg_q=${bg_q#*"$bg_nl"} ;; *) bg_q= ;; esac
    if [ -n "$bg_q" ]; then printf '\001BJ \n%s\n\n\001E\n' "$bg_q"; else printf 'J -\n'; fi
    set -- $bg_h
    printf 'JR %s\n' "${3:--}"
    [ "$bg_u" != - ] || bg_u=
    for bg_k in $(printf '%s\n' $bg_u | tail -n @BG_RUN_AGENTS_MAX@); do
      bg_f="$bg_rd/agent-$bg_k.jsonl"
      if bg_stat "$bg_f"; then
        printf '\001BJA %s %s %s \004%s\005 \n' "$bg_k" "$bg_mt" "$bg_sz" "$bg_rd/agent-$bg_k.meta.json"
        bg_fields "$bg_f"; printf '\n\001E\n'
      else
        bg_x JA "agent $bg_k has no record file yet"
      fi
    done
    bg_k=
    for bg_f in "$bg_cfg"/projects/*/"$bg_sid"/workflows/"$bg_di".json; do
      if [ -f "$bg_f" ]; then bg_k=$bg_f; break; fi
    done
    if [ -n "$bg_k" ] && bg_stat "$bg_k"; then
      if [ "$bg_sz" -le @BG_TERMINAL_MAX@ ]; then
        printf 'JT \004%s\005\n' "$bg_k"
      else
        printf 'JT- \002%s\003\n' "the run's final record is $bg_sz bytes, over the @BG_TERMINAL_MAX@ this dock will read"
      fi
    fi ;;
  esac
}
printf 'DMUX-BGD DMUX-B64 %s\n' "$(bg_detail 2>/dev/null | LC_ALL=C awk "$bg_awk" | head -c @BG_DETAIL_MAX@ | bg_enc)"
"##;

/// Every `@NAME@` a script above carries, and its value.
fn script_constants() -> impl IntoIterator<Item = (&'static str, String)> {
    [

        ("@BG_MODEL_LIST_BLOCK@", BG_MODEL_LIST_BLOCK.to_string()),
        ("@BG_SLEEP_BLOCK@", BG_SLEEP_BLOCK.to_string()),
        ("@BG_MODEL_LIST_MAX@", BG_MODEL_LIST_MAX.to_string()),
        ("@BG_MODEL_LIST_ROWS@", BG_MODEL_LIST_ROWS.to_string()),
        ("@BG_ENCODER@", BG_ENCODER.to_string()),
        ("@BG_BLOCK_MAX@", BG_BLOCK_MAX.to_string()),
        ("@BG_DETAIL_MAX@", BG_DETAIL_MAX.to_string()),
        ("@BG_TASK_FILES_MAX@", BG_TASK_FILES_MAX.to_string()),
        ("@BG_TASK_FILE_BYTES@", BG_TASK_FILE_BYTES.to_string()),
        ("@BG_WORK_TAIL@", BG_WORK_TAIL.to_string()),
        ("@BG_WORK_MAX@", BG_WORK_MAX.to_string()),
        ("@BG_RUNS_MAX@", BG_RUNS_MAX.to_string()),
        ("@BG_RUN_ENDED_MAX_S@", BG_RUN_ENDED_MAX_S.to_string()),
        ("@BG_STARTED_LINES@", BG_STARTED_LINES.to_string()),
        ("@BG_AGENTS_MAX@", BG_AGENTS_MAX.to_string()),
        ("@BG_AGENT_FRESH_S@", BG_AGENT_FRESH_S.to_string()),
        ("@BG_AGENT_TAIL_LINES@", BG_AGENT_TAIL_LINES.to_string()),
        ("@BG_AGENT_LINE_CUT@", BG_AGENT_LINE_CUT.to_string()),
        ("@BG_LOGS_MAX@", BG_LOGS_MAX.to_string()),
        ("@BG_DETAIL_TAIL@", BG_DETAIL_TAIL.to_string()),
        ("@BG_JOURNAL_LINES@", BG_JOURNAL_LINES.to_string()),
        ("@BG_RUN_AGENTS_MAX@", BG_RUN_AGENTS_MAX.to_string()),
        ("@BG_TERMINAL_MAX@", BG_TERMINAL_MAX.to_string()),
        ("@BG_BUDGET_S@", BG_BUDGET_S.to_string()),
        ("@BG_REGISTRY_ROWS@", BG_REGISTRY_ROWS.to_string()),
        ("@BG_PREV_LISTED@", BG_PREV_LISTED.to_string()),
        ("@BG_PREV_MAX@", BG_PREV_MAX.to_string()),
        ("@BG_CODEX_ROWS@", BG_CODEX_ROWS.to_string()),
        ("@BG_PANE_CHILDREN_MAX@", BG_PANE_CHILDREN_MAX.to_string()),
        ("@BG_PIDS_MAX@", BG_PIDS_MAX.to_string()),
        ("@BG_AGENT_TAIL_BYTES@", BG_AGENT_TAIL_BYTES.to_string()),
        ("@BG_JOURNALS_SCANNED@", BG_JOURNALS_SCANNED.to_string()),
        ("@BG_JOURNAL_LINE_CUT@", BG_JOURNAL_LINE_CUT.to_string()),
        ("@BG_LOG_TAIL@", BG_LOG_TAIL.to_string()),
        ("@BG_LOG_LINE_CUT@", BG_LOG_LINE_CUT.to_string()),
        ("@BG_MODEL_AGENTS_MAX@", BG_MODEL_AGENTS_MAX.to_string()),
        ("@BG_MODEL_READS_MAX@", BG_MODEL_READS_MAX.to_string()),
        ("@BG_LOG_HEAD_LINES@", BG_LOG_HEAD_LINES.to_string()),
        ("@SIDECAR_READ_MAX@", crate::SIDECAR_READ_MAX.to_string()),
    ]
}

fn fill(template: &str) -> String {
    let mut text = template.to_string();
    for (name, value) in script_constants() {
        text = text.replace(name, &value);
    }
    text
}

/// Build the background read script with the same limits used by the parser.
#[cfg(test)]
pub(crate) fn background_block() -> String {
    format!("bg_mk=' '\n{}", fill(BACKGROUND_SCRIPT))
}

/// The background block for one lane on one host, carrying the models this side already learnt
/// for that lane's agents ([`remember_models`]), so the far side prints a known agent's model from
/// the line it is handed and opens only the transcripts it has not read before.
pub(crate) fn background_block_for(host: &str, lane: &str) -> String {
    format!("bg_mk='{}'\n{}", known_models(host, lane), fill(BACKGROUND_SCRIPT))
}

/// Last known model information, keyed by host and lane.
static MODEL_MEMORY: Mutex<BTreeMap<String, Vec<(String, String)>>> = Mutex::new(BTreeMap::new());

fn memory_key(host: &str, lane: &str) -> String {
    format!("{host}\u{1f}{lane}")
}

/// An agent id this side will hand a shell: the far side's own record grammar for one.
fn agent_id_safe(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A model id this side will hand a shell: letters, digits, dots, dashes, underscores and colons.
fn model_id_safe(model: &str) -> bool {
    (1..=64).contains(&model.len())
        && model.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// The remembered models of one lane, as the far side's `bg_mk` line: ` id=model id=model `, every
/// id and model admitted by its grammar, so the single quotes around it can never be closed.
pub(crate) fn known_models(host: &str, lane: &str) -> String {
    let memory = MODEL_MEMORY.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut line = String::from(" ");
    if let Some(known) = memory.get(&memory_key(host, lane)) {
        for (id, model) in known {
            if agent_id_safe(id) && model_id_safe(model) {
                line.push_str(&format!("{id}={model} "));
            }
        }
    }
    line
}

/// LEARN THE MODELS ONE READ NAMED: every `AM <agentId> <model>` record of the block. The lane's
/// memory becomes exactly the agents this read named, so it holds only what the block still lists
/// and never grows past [`BG_MODEL_AGENTS_MAX`]. A block that skipped its model section on the time
/// budget (`X AM`), or that the cap cut short, ADDS what it named instead, so a slow read never
/// makes the next one read every head again. A read that failed leaves the memory as it was.
pub(crate) fn remember_models(host: &str, lane: &str, background: Option<&crate::SidecarFile>) {
    use base64::Engine as _;
    let Some(crate::SidecarFile::File { base64 }) = background else {
        return;
    };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(base64.as_bytes()) else {
        return;
    };
    let text = String::from_utf8_lossy(&bytes);
    let mut partial = !text.ends_with('\n');
    /* A line the cap cut in half is never read: "AM a1 claude-opus-5" would be a wrong model. */
    let whole = if partial { text.rfind('\n').map_or("", |at| &text[..at]) } else { &text[..] };
    let mut named: Vec<(String, String)> = Vec::new();
    for line in whole.lines() {
        let fields: Vec<&str> = line.split(' ').collect();
        match fields.as_slice() {
            ["AM", id, model] if agent_id_safe(id) && model_id_safe(model) => {
                if !named.iter().any(|(known, _)| known == id) {
                    named.push(((*id).to_string(), (*model).to_string()));
                }
            }
            ["X", "AM", ..] => partial = true,
            _ => {}
        }
    }
    let mut memory = MODEL_MEMORY.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let key = memory_key(host, lane);
    if partial {
        let known = memory.entry(key).or_default();
        for (id, model) in named {
            if !known.iter().any(|(k, _)| *k == id) {
                known.push((id, model));
            }
        }
        let over = known.len().saturating_sub(BG_MODEL_AGENTS_MAX);
        known.drain(..over);
    } else if named.is_empty() {
        memory.remove(&key);
    } else {
        named.truncate(BG_MODEL_AGENTS_MAX);
        memory.insert(key, named);
    }
}

/// Build a bounded read for the requested detail key.
pub(crate) fn detail_block(key: &str) -> String {
    if !detail_key_safe(key) {
        return String::new();
    }
    let (kind, id) = key.split_once(':').unwrap_or(("", ""));
    format!("bg_dk='{kind}'; bg_di='{id}'\n{}", fill(DETAIL_SCRIPT))
}

/// The detail key grammar, `^(task|agent|run|codex):[A-Za-z0-9_-]{1,64}$`, the same pattern
/// src/lib/backgroundTypes.ts exports as `BG_DETAIL_KEY_RE`. Checked here, in Rust, before any
/// shell is built (the instinct of `is_shell_safe`): the webview never sends a path, so this read
/// cannot be pointed anywhere the lane's own records do not name.
pub(crate) fn detail_key_safe(key: &str) -> bool {
    let Some((kind, id)) = key.split_once(':') else {
        return false;
    };
    matches!(kind, "task" | "agent" | "run" | "codex")
        && (1..=64).contains(&id.len())
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/* THE TESTS RUN THE PRODUCTION TEXT, on the pattern of the codex workers fixture tests in lib.rs:
 * the whole `lane_intel` remote, three file reads and the host line included, goes through a fake
 * transport that hands it to `/bin/sh` (dash on the server) with HOME and TMPDIR pointed into a
 * scratch tree. A live claude is a symlink named `claude` to sleep, started with
 * CLAUDE_CONFIG_DIR set, so `kill -0`, `ps` and `/proc/<pid>/environ` answer for real. The tests
 * that need `/proc` are compiled on Linux only, because a Mac has none and would bind nothing. */
#[cfg(test)]
mod tests {
    use super::*;
    use crate::{lane_intel_detail_with, lane_intel_with, LaneIntel, SidecarFile};
    use base64::Engine as _;
    use std::path::{Path, PathBuf};
    use std::process::{Child, Command, Stdio};
    use std::time::{Duration, SystemTime};

    const LANE: &str = "walklane";
    const SID: &str = "0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0";
    /// The session of a claude whose config keeps its own `sessions` folder.
    const OWN_SID: &str = "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d";
    const SLUG: &str = "-home-tester";
    const SLEEP: &str = "/bin/sleep";

    fn b64(text: &str) -> String {
        base64::engine::general_purpose::STANDARD.encode(text.as_bytes())
    }

    fn unb64(text: &str) -> String {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(text.trim())
            .unwrap_or_else(|e| panic!("not base64 ({e}): {text:?}"));
        String::from_utf8_lossy(&bytes).into_owned()
    }

    /// One record line split into its tag and fields.
    fn fields(line: &str) -> Vec<&str> {
        line.split(' ').collect()
    }

    /// The records of a decoded block that begin with `tag` and a space.
    fn tagged<'a>(lines: &'a [String], tag: &str) -> Vec<&'a String> {
        let prefix = format!("{tag} ");
        lines.iter().filter(|l| l.starts_with(&prefix)).collect()
    }

    /// A decoded block's complete lines. A block the cap did not cut ends in a newline.
    fn lines_of(text: &str) -> Vec<String> {
        assert!(text.ends_with('\n'), "a block under its cap ends in a newline: {text:?}");
        text.lines().map(str::to_string).collect()
    }

    #[cfg(target_os = "linux")]
    fn uid() -> u32 {
        // SAFETY: getuid has no preconditions and cannot fail.
        unsafe { libc::getuid() }
    }

    /// A scratch lane host: HOME, TMPDIR and one claude config folder, plus every process a test
    /// starts, all removed when it drops.
    struct Host {
        root: PathBuf,
        kids: Vec<Child>,
        /// Grandchildren a test started through a shell, killed by pid before the shells go.
        strays: Vec<u32>,
        /// Words put in front of the far side's shell, before the fake transport is written.
        env: String,
    }

    impl Drop for Host {
        fn drop(&mut self) {
            for pid in &self.strays {
                // SAFETY: kill has no memory preconditions; the pid is one this test started.
                unsafe { libc::kill(*pid as libc::pid_t, libc::SIGKILL) };
            }
            for kid in &mut self.kids {
                let _ = kid.kill();
                let _ = kid.wait();
            }
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    impl Host {
        fn new(tag: &str) -> Host {
            // Keep fixture paths distinct from the process names used by the binder.
            let root = std::path::Path::new("/tmp").join(format!("dmux-bgblock-{}-{tag}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            for dir in ["home", "tmp", "cfg", "bin", "stub"] {
                std::fs::create_dir_all(root.join(dir)).unwrap();
            }
            // A STUB TMUX fronts the far side's PATH (AGENTS.md, the tmux isolation law), so no
            // read here reaches a real tmux server. It records every argv and names the lane's pane
            // pid only when a test wrote one with `pane` and the argv is exactly the far side's.
            crate::write_executable_fixture(
                &root.join("stub/tmux"),
                format!(
                    "#!/bin/sh\nprintf '%s\\n' \"$*\" >> '{0}/tmux-argv'\n\
                     if [ \"$*\" = 'list-panes -t ={LANE}: -F #{{pane_pid}}' ] && [ -f '{0}/pane-pid' ]; then exec cat '{0}/pane-pid'; fi\n\
                     if [ \"$*\" = 'display-message -p -t ={LANE}: #{{pane_id}} #{{pane_current_command}} #{{pane_start_command}}' ] && [ -f '{0}/sleep-pane' ]; then exec cat '{0}/sleep-pane'; fi\n\
                     echo \"can't find session: {LANE}\" >&2\nexit 1\n",
                    root.display()
                ),
            );
            let host = Host { root, kids: Vec::new(), strays: Vec::new(), env: String::new() };
            host.tmux_server(true);
            host
        }

        /// The far side asks tmux only when a server's default socket is in TMUX_TMPDIR, which the
        /// fake transport points here. A bound socket file stands in for the server: the stub
        /// tmux answers, never a server.
        fn tmux_server(&self, up: bool) {
            // SAFETY: getuid has no preconditions and cannot fail.
            let dir = self.root.join("tmuxdir").join(format!("tmux-{}", unsafe { libc::getuid() }));
            let socket = dir.join("default");
            let _ = std::fs::remove_file(&socket);
            if up {
                std::fs::create_dir_all(&dir).unwrap();
                drop(std::os::unix::net::UnixListener::bind(&socket).unwrap());
            }
        }

        /// Make `pid` the lane's pane process, as `tmux list-panes` names it.
        fn pane(&self, pid: u32) {
            std::fs::write(self.root.join("pane-pid"), format!("{pid}\n")).unwrap();
        }

        /// Every argv the stub tmux was handed, one per line.
        fn tmux_calls(&self) -> Vec<String> {
            std::fs::read_to_string(self.root.join("tmux-argv"))
                .unwrap_or_default()
                .lines()
                .map(str::to_string)
                .collect()
        }

        /// A claude config folder of the lane's own, as the real app test harness gives its lane.
        fn own_cfg(&self) -> PathBuf {
            self.root.join("own")
        }

        fn registry(&self) -> PathBuf {
            self.home().join("fixture-registry")
        }

        /// The name and sha256 of every file in a folder, sorted, so a read that wrote, removed
        /// or changed any of them compares unequal.
        fn digests(&self, dir: &Path) -> Vec<(String, String)> {
            use sha2::{Digest, Sha256};
            let mut out: Vec<(String, String)> = std::fs::read_dir(dir)
                .unwrap()
                .map(|e| {
                    let path = e.unwrap().path();
                    let sum = Sha256::digest(std::fs::read(&path).unwrap());
                    let hex: String = sum.iter().map(|b| format!("{b:02x}")).collect();
                    (path.file_name().unwrap().to_string_lossy().into_owned(), hex)
                })
                .collect();
            out.sort();
            out
        }

        fn home(&self) -> PathBuf {
            self.root.join("home")
        }

        fn state(&self, rel: &str) -> PathBuf {
            self.home().join(".dmux/state").join(rel)
        }

        fn cfg(&self) -> PathBuf {
            self.root.join("cfg")
        }

        #[cfg(target_os = "linux")]
        fn tasks_dir(&self) -> PathBuf {
            self.root
                .join("tmp")
                .join(format!("claude-{}", uid()))
                .join(SLUG)
                .join(SID)
                .join("tasks")
        }

        fn session_dir(&self) -> PathBuf {
            self.cfg().join("projects").join(SLUG).join(SID)
        }

        fn transcript(&self) -> PathBuf {
            self.cfg().join("projects").join(SLUG).join(format!("{SID}.jsonl"))
        }

        fn run_dir(&self, run: &str) -> PathBuf {
            self.session_dir().join("subagents/workflows").join(run)
        }

        fn put(&self, path: &Path, body: &str) {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, body).unwrap();
        }

        /// Set a file's modification time `secs` seconds into the past.
        fn age(&self, path: &Path, secs: u64) {
            let file = std::fs::File::options().write(true).open(path).unwrap();
            file.set_modified(SystemTime::now() - Duration::from_secs(secs)).unwrap();
        }

        /// A live process whose `ps` command names claude: a symlink called `claude` to sleep.
        fn claude(&mut self) -> u32 {
            let cfg = self.cfg();
            self.claude_with(&cfg)
        }

        fn claude_link(&self) -> PathBuf {
            let link = self.root.join("bin/claude");
            if !link.exists() {
                std::os::unix::fs::symlink(SLEEP, &link).unwrap();
            }
            link
        }

        /// The same live claude with its config folder named by the test.
        fn claude_with(&mut self, cfg: &Path) -> u32 {
            let kid = Command::new(self.claude_link())
                .arg("600")
                .env("CLAUDE_CONFIG_DIR", cfg)
                .env("TMPDIR", self.root.join("tmp"))
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let pid = kid.id();
            self.kids.push(kid);
            pid
        }

        /// A pane that runs a shell which started claude: the shell's own environment carries no
        /// `CLAUDE_CONFIG_DIR` (the test's own is removed), its child's names `cfg`. Returns the
        /// shell's pid and the child's, read off the kernel's children list.
        #[cfg(target_os = "linux")]
        fn shell_with_claude(&mut self, cfg: &Path) -> (u32, u32) {
            let script = format!(
                "CLAUDE_CONFIG_DIR='{}' '{}' 600; exit 0",
                cfg.display(),
                self.claude_link().display()
            );
            let kid = Command::new("/bin/sh")
                .arg("-c")
                .arg(script)
                .env_remove("CLAUDE_CONFIG_DIR")
                .env("TMPDIR", self.root.join("tmp"))
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let shell = kid.id();
            self.kids.push(kid);
            let list = format!("/proc/{shell}/task/{shell}/children");
            let argv0 = format!("{}\0", self.claude_link().display());
            let started = std::time::Instant::now();
            loop {
                let text = std::fs::read_to_string(&list).unwrap_or_default();
                if let Some(child) = text.split_whitespace().next().and_then(|p| p.parse::<u32>().ok()) {
                    // The child is claude once it has exec'd; until then it is the shell's fork,
                    // whose argv is the shell's own.
                    let cmd = std::fs::read(format!("/proc/{child}/cmdline")).unwrap_or_default();
                    if cmd.starts_with(argv0.as_bytes()) {
                        self.strays.push(child);
                        return (shell, child);
                    }
                }
                assert!(started.elapsed() < Duration::from_secs(10), "the shell never started its claude");
                std::thread::sleep(Duration::from_millis(10));
            }
        }

        /// A live process that is not claude, with its stdout pointed wherever the test says.
        fn stranger(&mut self, stdout: Stdio) -> u32 {
            let kid = Command::new(SLEEP)
                .arg("600")
                .stdin(Stdio::null())
                .stdout(stdout)
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let pid = kid.id();
            self.kids.push(kid);
            pid
        }

        /// A session registry row in Claude Code's compact shape.
        fn register(&self, pid: u32, lane: &str, sid: &str) {
            self.register_in(&self.registry(), pid, lane, sid);
        }

        /// The same row in any sessions folder, as Claude Code writes it to its config's own.
        fn register_in(&self, dir: &Path, pid: u32, lane: &str, sid: &str) {
            self.put(
                &dir.join(format!("{pid}.json")),
                &format!(
                    "{{\"pid\":{pid},\"sessionId\":\"{sid}\",\"cwd\":\"/home/tester\",\"startedAt\":1790629665019,\
                     \"kind\":\"interactive\",\"tmux\":\"{lane}:@0.%0\",\"name\":\"{lane}\",\"status\":\"busy\"}}"
                ),
            );
        }

        /// A bound lane: a live claude, its registry row, its tasks folder and its transcript.
        #[cfg(target_os = "linux")]
        fn bind(&mut self) -> u32 {
            let pid = self.claude();
            self.register(pid, LANE, SID);
            std::fs::create_dir_all(self.tasks_dir()).unwrap();
            self.put(&self.transcript(), "{\"type\":\"user\"}\n");
            pid
        }

        /// The lane's sub-agent ledger in the hook's compact shape, one writer pid, its transcript,
        /// work rows naming task ids and items naming agent records.
        fn ledger(&self, pid: u32, transcript: &Path, tasks: &[&str], records: &[PathBuf]) {
            let work: Vec<String> = tasks
                .iter()
                .enumerate()
                .map(|(n, t)| {
                    format!(
                        "{{\"id\":\"toolu_{n}\",\"kind\":\"monitor\",\"command\":\"echo \\\"task\\\": x\",\
                         \"started_at\":1790629089,\"alive\":true,\"label\":\"row {n}\",\"task\":\"{t}\"}}"
                    )
                })
                .collect();
            let items: Vec<String> = records
                .iter()
                .enumerate()
                .map(|(n, r)| {
                    format!(
                        "{{\"id\":\"item{n}\",\"label\":\"Read the lane\",\"started_at\":1790638374,\"proof\":\"ledger\",\
                         \"harness\":\"agent\",\"record\":\"{}\"}}",
                        r.display()
                    )
                })
                .collect();
            self.put(
                &self.state(&format!("lane-subagents/{LANE}.json")),
                &format!(
                    "{{\"schema\":\"lane_subagents@1\",\"lane\":\"{LANE}\",\"at\":1790638376,\"seq\":21,\"active\":1,\
                     \"items\":[{}],\"transcript\":\"{}\",\"stopped\":[],\"work\":[{}],\"pid\":{pid}}}",
                    items.join(","),
                    transcript.display(),
                    work.join(","),
                ),
            );
        }

        /// The whole production read against this host, through a fake transport that runs the
        /// remote under /bin/sh. The one ETXTBSY retry the lib.rs fakes carry, for the same reason.
        /// The pane variables are stripped, TMUX_TMPDIR names this host's own folder and the stub
        /// tmux fronts PATH, so the far side's tmux call can only ever reach the stub.
        fn read(&self, lane: &str, detail: Option<&str>) -> LaneIntel {
            let fake = self.root.join("fake-ssh");
            if !fake.exists() {
                crate::write_executable_fixture(
                    &fake,
                    format!(
                        "#!/bin/sh\nfor c; do :; done\nunset TMUX TMUX_PANE\nTMUX_TMPDIR='{3}'\nPATH='{4}':\"$PATH\"\n\
                         export TMUX_TMPDIR PATH\nSIMUX_MODEL_LIST_FILE='{0}/fixtures/model-list.conf' SIMUX_CODEX_MODEL_FILE='{0}/fixtures/codex-model.conf' SIMUX_SESSION_REGISTRY='{0}/fixture-registry' HOME='{0}' TMPDIR='{1}' {2} exec /bin/sh -c \"$c\"\n",
                        self.home().display(),
                        self.root.join("tmp").display(),
                        self.env,
                        self.root.join("tmuxdir").display(),
                        self.root.join("stub").display(),
                    ),
                );
            }
            let mut tries = 0;
            loop {
                let out = lane_intel_detail_with(fake.to_str().unwrap(), crate::TEST_HOST, lane, detail);
                match &out {
                    LaneIntel::Unavailable { detail } if detail.contains("Text file busy") && tries < 40 => {
                        tries += 1;
                        std::thread::sleep(Duration::from_millis(25));
                    }
                    _ => return out,
                }
            }
        }

        /// The decoded background block, as raw text.
        fn block_text(&self) -> String {
            match self.read(LANE, None) {
                LaneIntel::Read { background: Some(SidecarFile::File { base64 }), detail: None, .. } => unb64(&base64),
                other => panic!("expected a background block and no detail, got {other:?}"),
            }
        }

        fn block(&self) -> Vec<String> {
            lines_of(&self.block_text())
        }

        fn detail(&self, key: &str) -> Vec<String> {
            match self.read(LANE, Some(key)) {
                LaneIntel::Read {
                    background: Some(SidecarFile::File { .. }),
                    detail: Some(SidecarFile::File { base64 }),
                    ..
                } => lines_of(&unb64(&base64)),
                other => panic!("expected a detail block for {key}, got {other:?}"),
            }
        }
    }

    #[test]
    fn the_detail_key_grammar_is_the_typescript_pattern() {
        for good in ["task:bshella01", "agent:a0b5be5b865733e70", "run:wf_1b3cfad1-509", "codex:0", "codex:abc"] {
            assert!(detail_key_safe(good), "refused {good:?}");
        }
        let long = format!("task:{}", "a".repeat(65));
        let edge = format!("task:{}", "a".repeat(64));
        assert!(detail_key_safe(&edge));
        for bad in [
            "", "task", "task:", "shell:abc", "TASK:abc", "task:$(id)", "run:../x", "run:a/b", "agent:a;b",
            "task:a b", "codex:1\n", "task:a'b", "task:`x`", "task:a:b", long.as_str(),
        ] {
            assert!(!detail_key_safe(bad), "admitted {bad:?}");
            assert_eq!(detail_block(bad), "", "a refused key built text: {bad:?}");
        }
    }

    #[test]
    fn hostile_detail_keys_are_refused_before_any_process_starts() {
        let host = Host::new("hostile");
        let marker = host.root.join("ran");
        let fake = host.root.join("fake-marker");
        crate::write_executable_fixture(&fake, format!("#!/bin/sh\n: > '{}'\n", marker.display()));
        let long = format!("task:{}", "a".repeat(65));
        for bad in ["task:$(id)", "run:../x", long.as_str(), "shell:x", "agent:a b"] {
            match lane_intel_detail_with(fake.to_str().unwrap(), "", LANE, Some(bad)) {
                LaneIntel::Unavailable { detail } => assert!(detail.contains("detail key"), "{detail}"),
                other => panic!("{bad:?} reached a read: {other:?}"),
            }
            assert!(!marker.exists(), "{bad:?} started a process");
        }
    }

    /// The kit's record in its own shape (`lane-sleep.sh` writes it with `json.dump(..., indent=1)`).
    fn sleep_record(state: &str, pane: &str) -> String {
        format!(
            "{{\n \"schema\": \"lane_sleep@1\",\n \"lane\": \"{LANE}\",\n \"state\": \"{state}\",\n \
             \"slept_at\": \"2026-11-28T15:22:05Z\",\n \"pane\": \"{pane}\",\n \"pane_command_after\": \"bash\",\n \
             \"wake_why\": \"mail 1795880683-finch-to-{LANE}.md, waited 10 s\"\n}}"
        )
    }

    /// The pane tmux names for the lane: its id, its command and the command it was started with.
    fn sleep_pane(host: &Host, line: &str) {
        std::fs::write(host.root.join("sleep-pane"), format!("{line}\n")).unwrap();
    }

    const SLEEPER_START: &str = "exec bash '/home/x/.dmux/bin/lane-sleeper.sh' 'walklane'";

    #[test]
    fn an_asleep_lane_in_its_own_sleeper_pane_says_so_with_its_pane() {
        let host = Host::new("sleep1");
        host.put(&host.state(&format!("lane-sleep/{LANE}.json")), &sleep_record("asleep", "%33"));
        host.put(&host.state("lane-sleep/wake-heartbeat"), "2026-11-28T15:44:00Z\n");
        sleep_pane(&host, &format!("%33 bash {SLEEPER_START}"));
        let lines = host.block();
        let sl = tagged(&lines, "SL");
        assert_eq!(sl.len(), 1, "{lines:?}");
        let f = fields(sl[0]);
        assert_eq!(&f[..6], &["SL", "asleep", "%33", "%33", "1", "0"], "{lines:?}");
        let age: u64 = f[6].parse().expect("the waker's age is whole seconds");
        assert!(age < 60, "a heartbeat written now reads {age} s old");
        assert!(lines[1].starts_with("S- "), "{lines:?}");
    }

    #[test]
    fn a_waking_lane_a_typed_request_and_another_pane_are_each_said() {
        let host = Host::new("sleep2");
        host.put(&host.state(&format!("lane-sleep/{LANE}.json")), &sleep_record("waking", "%33"));
        host.put(&host.state(&format!("lane-sleep/{LANE}.wake-request")), "1795880000\thello\n");
        sleep_pane(&host, "%41 claude claude --resume");
        let sl = tagged(&host.block(), "SL").into_iter().cloned().collect::<Vec<_>>();
        assert_eq!(sl, vec!["SL waking %33 %41 0 1 -".to_string()]);
        // A failed wake is still said, so the app reads it as slow, never as an awake lane.
        host.put(&host.state(&format!("lane-sleep/{LANE}.json")), &sleep_record("wake_failed", "%33"));
        assert_eq!(fields(tagged(&host.block(), "SL")[0])[1], "failed");
    }

    #[test]
    fn an_awake_record_a_malformed_one_and_a_pause_alone_are_not_asleep() {
        let host = Host::new("sleep3");
        sleep_pane(&host, &format!("%33 bash {SLEEPER_START}"));
        // A pause marker with no sleep record: paused, never asleep, and tmux is not even asked.
        host.put(&host.state(&format!("{LANE}.paused")), "operator stood this lane down\n");
        assert!(tagged(&host.block(), "SL").is_empty());
        assert!(!host.tmux_calls().iter().any(|c| c.starts_with("display-message")), "{:?}", host.tmux_calls());
        let rec = host.state(&format!("lane-sleep/{LANE}.json"));
        for body in [
            sleep_record("awake", "%33"),
            sleep_record("asleep", "%33").replace("lane_sleep@1", "lane_sleep@2"),
            "{\"state\": \"asleep\", \"pane\": \"%33\"}".to_string(),
            "not json at all \u{1}\u{2}".to_string(),
            String::new(),
        ] {
            host.put(&rec, &body);
            assert!(tagged(&host.block(), "SL").is_empty(), "read as asleep: {body:?}");
        }
        // A one line record of the right schema still reads, and a pane that is not %<digits> is no pane.
        host.put(&rec, "{\"schema\":\"lane_sleep@1\",\"lane\":\"walklane\",\"state\":\"asleep\",\"pane\":\"%3x\"}");
        assert_eq!(fields(tagged(&host.block(), "SL")[0])[..4], ["SL", "asleep", "-", "%33"]);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_lane_with_a_live_claude_is_never_read_as_asleep() {
        let mut host = Host::new("sleep4");
        host.bind();
        host.put(&host.state(&format!("lane-sleep/{LANE}.json")), &sleep_record("asleep", "%33"));
        sleep_pane(&host, &format!("%33 bash {SLEEPER_START}"));
        let lines = host.block();
        assert!(lines[1].starts_with("S "), "{lines:?}");
        assert!(tagged(&lines, "SL").is_empty(), "{lines:?}");
    }

    #[test]
    fn no_registry_answers_s_minus_and_no_session_sections() {
        let host = Host::new("noreg");
        let lines = host.block();
        assert_eq!(lines[0], "V 1");
        assert_eq!(lines[1], format!("S- {}", b64("this host keeps no Claude Code session registry")));
        for tag in ["S", "K", "KC", "O", "O-", "W", "A"] {
            assert!(tagged(&lines, tag).is_empty(), "{tag} with no session: {lines:?}");
        }
    }

    #[test]
    fn a_dead_pid_and_a_live_stranger_are_never_bound() {
        let mut host = Host::new("unbound");
        host.register(999_999_999, LANE, SID);
        let stranger = host.stranger(Stdio::null());
        host.register(stranger, LANE, SID);
        // A live claude that belongs to ANOTHER lane is not this lane's either.
        let other = host.claude();
        host.register(other, "walklane-two", SID);
        let lines = host.block();
        assert_eq!(lines[1], format!("S- {}", b64("no live claude for this lane in the session registry")));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_bound_session_names_its_pid_config_tasks_and_transcript() {
        let mut host = Host::new("bound");
        let pid = host.bind();
        let lines = host.block();
        assert_eq!(lines[0], "V 1");
        let s = fields(&lines[1]);
        assert_eq!(s[0], "S");
        assert_eq!(s[1], pid.to_string());
        assert_eq!(s[2], SID);
        assert_eq!(unb64(s[3]), host.cfg().display().to_string());
        assert_eq!(unb64(s[4]), host.tasks_dir().display().to_string());
        assert_eq!(unb64(s[5]), host.transcript().display().to_string());
        // A registry row whose folder no longer names the launch slug still finds the tasks
        // folder, by the glob the direct path falls back to.
        host.put(
            &host.home().join(format!("fixture-registry/{pid}.json")),
            &format!("{{\"pid\":{pid},\"sessionId\":\"{SID}\",\"cwd\":\"/moved/elsewhere\",\"tmux\":\"{LANE}:@0.%0\"}}"),
        );
        let moved = host.block();
        assert_eq!(unb64(fields(&moved[1])[4]), host.tasks_dir().display().to_string());
        // The three files and the host line still answer beside it.
        match host.read(LANE, None) {
            LaneIntel::Read { shells, workers, subagents, host: name, .. } => {
                assert!(matches!(shells, SidecarFile::Absent { .. }), "{shells:?}");
                assert!(matches!(workers, SidecarFile::Absent { .. }), "{workers:?}");
                assert!(matches!(subagents, SidecarFile::Absent { .. }), "{subagents:?}");
                assert!(name.is_some());
            }
            other => panic!("expected Read, got {other:?}"),
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_bound_session_names_the_earlier_session_transcripts_beside_it_newest_first() {
        use std::time::{Duration, SystemTime};
        let mut host = Host::new("earlier");
        host.bind();
        let dir = host.transcript().parent().unwrap().to_path_buf();
        let at = |path: &Path, secs: u64| {
            std::fs::File::options().write(true).open(path).unwrap()
                .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(secs)).unwrap();
        };
        let names: Vec<String> = (1..=BG_PREV_MAX + 2).map(|i| format!("11111111-2222-4333-8444-5555555555{i:02}")).collect();
        // More of them than the dock names, so the cap is what stops it.
        assert!(names.len() > BG_PREV_MAX);
        for (i, name) in names.iter().enumerate() {
            let path = dir.join(format!("{name}.jsonl"));
            host.put(&path, "{\"type\":\"agent-name\",\"agentName\":\"walklane\"}\n");
            at(&path, 1_790_000_000 + i as u64 * 60);
        }
        // Not a session's own transcript: a folder beside it, a memory note, an agent's file.
        std::fs::create_dir_all(dir.join(&names[4])).unwrap();
        host.put(&dir.join("memory/MEMORY.md"), "- a note\n");
        let odd = dir.join("agent-a1b2c3.jsonl");
        host.put(&odd, "{}\n");
        at(&odd, 1_790_009_000);
        at(&host.transcript(), 1_790_010_000);
        let lines = host.block();
        assert_eq!(fields(&lines[1])[0], "S");
        let named: Vec<String> = lines.iter().filter(|l| l.starts_with("SP ")).map(|l| unb64(fields(l)[1])).collect();
        let want: Vec<String> = names.iter().rev().take(BG_PREV_MAX)
            .map(|name| dir.join(format!("{name}.jsonl")).display().to_string()).collect();
        assert_eq!(named, want, "{lines:?}");
        // They follow the session record, before anything else.
        assert!(lines[2..2 + BG_PREV_MAX].iter().all(|l| l.starts_with("SP ")), "{lines:?}");
        // A lane alone in its folder names none.
        let mut lone = Host::new("lone");
        lone.bind();
        assert!(!lone.block().iter().any(|l| l.starts_with("SP ")));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_bound_session_names_earlier_sessions_in_every_folder_newest_first() {
        use std::time::{Duration, SystemTime};
        let mut host = Host::new("earlier-sibling");
        host.bind();
        let dir = host.transcript().parent().unwrap().to_path_buf();
        let sibling = host.cfg().join("projects/-home-tester-elsewhere");
        let at = |path: &Path, secs: u64| {
            std::fs::File::options().write(true).open(path).unwrap()
                .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(secs)).unwrap();
        };
        let mine = |i: usize| dir.join(format!("11111111-2222-4333-8444-5555555555{i:02}.jsonl"));
        let theirs = |i: usize| sibling.join(format!("22222222-3333-4444-8555-6666666666{i:02}.jsonl"));
        // The live folder holds a crowd, all older than the sibling's two sessions.
        for i in 1..=BG_PREV_MAX + 3 {
            host.put(&mine(i), "{}\n");
            at(&mine(i), 1_790_100_000 + i as u64 * 60);
        }
        host.put(&theirs(1), "{}\n");
        at(&theirs(1), 1_790_500_000);
        host.put(&theirs(2), "{}\n");
        at(&theirs(2), 1_790_500_600);
        at(&host.transcript(), 1_790_900_000);
        let lines = host.block();
        let named: Vec<String> = lines.iter().filter(|l| l.starts_with("SP ")).map(|l| unb64(fields(l)[1])).collect();
        assert!(named.len() <= BG_PREV_MAX, "{named:?}");
        assert!(!named.iter().any(|p| p == &host.transcript().display().to_string()), "never the live session: {named:?}");
        // Newest first overall: the sibling's two, then the live folder's newest ones.
        let want: Vec<String> = [theirs(2).display().to_string(), theirs(1).display().to_string()].into_iter()
            .chain((1..=BG_PREV_MAX + 3).rev().take(BG_PREV_MAX - 2).map(|i| mine(i).display().to_string())).collect();
        assert_eq!(named, want, "{lines:?}");
        // Both folders are named.
        assert!(named.iter().any(|p| p.contains("-home-tester-elsewhere/")), "{named:?}");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_lane_that_handed_off_five_times_still_names_the_session_with_his_turns() {
        use std::time::{Duration, SystemTime};
        let mut host = Host::new("handoffs");
        host.bind();
        let dir = host.transcript().parent().unwrap().to_path_buf();
        let at = |path: &Path, secs: u64| {
            std::fs::File::options().write(true).open(path).unwrap()
                .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(secs)).unwrap();
        };
        let head = format!("{{\"type\":\"agent-name\",\"agentName\":\"{LANE}\"}}\n");
        let n = std::cell::Cell::new(0u32);
        let id = || {
            n.set(n.get() + 1);
            format!("e0000000-0000-4000-8000-{:012}", n.get())
        };
        let stamp = |minute: u32| format!("2026-10-16T08:{minute:02}:00.000Z");

        let start = |minute: u32| format!(
            "{{\"type\":\"user\",\"uuid\":\"{}\",\"timestamp\":\"{}\",\"message\":{{\"role\":\"user\",\
             \"content\":\"Session resumed for lane {LANE} on seat-two at 2026-10-16T08:{minute:02}:00Z. Read the baton.\"}}}}\n",
            id(), stamp(minute));
        let answer = |minute: u32| format!(
            "{{\"type\":\"assistant\",\"uuid\":\"{}\",\"timestamp\":\"{}\",\"message\":{{\"model\":\"claude-opus-5-5\",\
             \"role\":\"assistant\",\"stop_reason\":\"end_turn\",\"content\":[{{\"type\":\"text\",\"text\":\"The orchard rows are counted.\"}}]}}}}\n\
             {{\"type\":\"system\",\"subtype\":\"turn_duration\",\"uuid\":\"{}\",\"timestamp\":\"{}\",\"durationMs\":1000}}\n",
            id(), stamp(minute), id(), stamp(minute));
        let his = |uuid: &str, minute: u32| format!(
            "{{\"type\":\"user\",\"uuid\":\"{uuid}\",\"timestamp\":\"{}\",\"promptSource\":\"typed\",\"origin\":{{\"kind\":\"human\"}},\
             \"message\":{{\"role\":\"user\",\"content\":\"Count the made up orchard rows, number {minute}.\"}}}}\n",
            stamp(minute));

        let dup = his("e1111111-0000-4000-8000-000000000001", 40);
        let typed_in = format!("{head}{}{dup}{}", start(39), answer(41));
        let resumed = format!("{typed_in}{}{}", start(45), answer(46));
        let mut theirs = format!("{head}{}", start(20));
        for minute in [30, 32, 34, 36] {
            theirs.push_str(&his(&id(), minute));
            theirs.push_str(&answer(minute + 1));
        }
        let handoff = |minute: u32| format!("{head}{}{}", start(minute), answer(minute + 1));
        let older = format!("{head}{}{}", his(&id(), 10), answer(11));

        let sessions = [
            ("22222222-0000-4000-8000-000000000001", handoff(55)),
            ("22222222-0000-4000-8000-000000000002", handoff(50)),
            ("22222222-0000-4000-8000-000000000003", resumed),
            ("22222222-0000-4000-8000-000000000004", typed_in),
            ("22222222-0000-4000-8000-000000000005", theirs),
            ("22222222-0000-4000-8000-000000000006", handoff(16)),
            ("22222222-0000-4000-8000-000000000007", handoff(14)),
            ("22222222-0000-4000-8000-000000000008", older),
        ];
        for (i, (name, body)) in sessions.iter().enumerate() {
            let path = dir.join(format!("{name}.jsonl"));
            host.put(&path, body);
            at(&path, 1_790_000_000 - i as u64 * 60);
            // A session's folder beside its file, as a lane with sub-agents leaves one.
            std::fs::create_dir_all(dir.join(name)).unwrap();
        }
        host.put(&host.transcript(), &handoff(58));
        at(&host.transcript(), 1_790_010_000);
        let lines = host.block();
        let named: Vec<String> = lines.iter().filter(|l| l.starts_with("SP ")).map(|l| unb64(fields(l)[1])).collect();
        let path_of = |i: usize| dir.join(format!("{}.jsonl", sessions[i].0)).display().to_string();
        // Every one of them, newest first: eight is fewer than the dock names (the five past four were lost before).
        assert!(sessions.len() <= BG_PREV_MAX);
        let want: Vec<String> = (0..sessions.len()).map(path_of).collect();
        assert_eq!(named, want, "{lines:?}");
        // The walk the app asks for, the very program the host runs, over the live transcript and what the dock named.
        let mut walk = std::process::Command::new("python3");
        walk.arg("-c").arg(crate::doccache::TRANSCRIPT_HIS_TURNS_PY)
            .arg(host.cfg()).arg("-").arg("0").arg("10").arg(host.transcript());
        for path in &named {
            walk.arg(path);
        }
        let out = walk.output().unwrap();
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let turns: Vec<Vec<&str>> = text.lines().filter(|l| l.starts_with("T ")).map(|l| l.split(' ').collect()).collect();
        let times: std::collections::BTreeSet<&str> = turns.iter().map(|t| t[6]).collect();

        assert_eq!(times.len(), 6, "{text}");
        assert!(turns.iter().any(|t| t[1] == "8" && t[6] == stamp(10)), "{text}");
        assert_eq!(turns.iter().filter(|t| t[6] == stamp(40)).map(|t| t[1]).collect::<Vec<_>>(), ["3", "4"], "{text}");
        for minute in [30, 32, 34, 36] {
            assert!(turns.iter().any(|t| t[1] == "5" && t[6] == stamp(minute)), "{minute}: {text}");
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_earlier_session_kept_compressed_is_named_and_the_plain_copy_wins() {
        use std::time::{Duration, SystemTime};
        let mut host = Host::new("kept-gz");
        host.bind();
        let dir = host.transcript().parent().unwrap().to_path_buf();
        let at = |path: &Path, secs: u64| {
            std::fs::File::options().write(true).open(path).unwrap()
                .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(secs)).unwrap();
        };
        let plain = dir.join("33333333-0000-4000-8000-000000000001.jsonl");
        let kept = dir.join("33333333-0000-4000-8000-000000000002.jsonl.gz");
        let twin_plain = dir.join("33333333-0000-4000-8000-000000000003.jsonl");
        let twin_kept = dir.join("33333333-0000-4000-8000-000000000003.jsonl.gz");
        let live_kept = dir.join(format!("{SID}.jsonl.gz"));
        let odd_kept = dir.join("agent-a1b2c3.jsonl.gz");
        let other_gz = dir.join("33333333-0000-4000-8000-000000000004.json.gz");
        for (i, path) in [&plain, &kept, &twin_plain, &twin_kept, &live_kept, &odd_kept, &other_gz].into_iter().enumerate() {
            host.put(path, "not read by the listing\n");
            at(path, 1_790_000_000 + i as u64 * 60);
        }
        at(&host.transcript(), 1_790_010_000);
        let lines = host.block();
        assert_eq!(fields(&lines[1])[0], "S");
        let named: Vec<String> = lines.iter().filter(|l| l.starts_with("SP ")).map(|l| unb64(fields(l)[1])).collect();
        // Newest first: the plain twin (its .gz is newer, and still loses), the kept one, the plain one.
        let want: Vec<String> = [&twin_plain, &kept, &plain].iter().map(|p| p.display().to_string()).collect();
        assert_eq!(named, want, "{lines:?}");
        // The live session is still bound by its plain transcript.
        assert_eq!(unb64(fields(&lines[1])[5]), host.transcript().display().to_string(), "{lines:?}");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_lane_whose_claude_keeps_its_own_sessions_folder_is_bound_through_its_pane() {
        let mut host = Host::new("ownreg");
        // The shared registry holds another lane's live row only.
        let other = host.claude();
        host.register(other, "walklane-two", SID);
        let shared = host.digests(&host.registry());
        // The pane runs claude itself, as the harness's does (`exec claude` under its config).
        let own = host.own_cfg();
        let pid = host.claude_with(&own);
        host.register_in(&own.join("sessions"), pid, LANE, OWN_SID);
        let transcript = own.join("projects").join(SLUG).join(format!("{OWN_SID}.jsonl"));
        host.put(&transcript, "{\"type\":\"user\"}\n");
        let own_rows = host.digests(&own.join("sessions"));

        let lines = host.block();
        assert_eq!(lines[1], format!("S- {}", b64("no live claude for this lane in the session registry")));

        host.pane(pid);
        let lines = host.block();
        let s = fields(&lines[1]);
        assert_eq!((s[0], s[1], s[2]), ("S", pid.to_string().as_str(), OWN_SID), "{lines:?}");
        assert_eq!(unb64(s[3]), own.display().to_string());
        assert_eq!(unb64(s[5]), transcript.display().to_string());
        // Each read asked tmux the one question, and nothing else.
        assert_eq!(host.tmux_calls(), vec![format!("list-panes -t ={LANE}: -F #{{pane_pid}}"); 2]);

        host.tmux_server(false);
        let lines = host.block();
        assert_eq!(lines[1], format!("S- {}", b64("no live claude for this lane in the session registry")));
        assert_eq!(host.tmux_calls().len(), 2, "tmux was run with no server socket");
        assert_eq!(host.digests(&host.registry()), shared, "the read changed the shared registry");
        assert_eq!(host.digests(&own.join("sessions")), own_rows, "the read changed the lane's own folder");
    }

    /// A pane that runs a shell which started claude: the config folder is read off the shell's
    /// direct child, because the shell's own environment names none.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_pane_shell_that_started_claude_is_read_through_its_child() {
        let mut host = Host::new("ownshell");
        std::fs::create_dir_all(host.registry()).unwrap();
        let own = host.own_cfg();
        let (shell, pid) = host.shell_with_claude(&own);
        let env = std::fs::read(format!("/proc/{shell}/environ")).unwrap();
        assert!(
            !env.split(|b| *b == 0).any(|v| v.starts_with(b"CLAUDE_CONFIG_DIR=")),
            "the pane shell itself must name no config folder"
        );
        host.register_in(&own.join("sessions"), pid, LANE, OWN_SID);
        host.pane(shell);
        let lines = host.block();
        let s = fields(&lines[1]);
        assert_eq!((s[0], s[1], s[2]), ("S", pid.to_string().as_str(), OWN_SID), "{lines:?}");
        assert_eq!(unb64(s[3]), own.display().to_string());
        assert!(host.digests(&host.registry()).is_empty(), "the read wrote into the shared registry");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_lane_whose_sessions_folder_links_to_the_shared_registry_reads_exactly_as_before() {
        let mut host = Host::new("ownlink");
        let grep = ["/usr/bin/grep", "/bin/grep"].into_iter().find(|p| Path::new(p).exists()).unwrap();
        let bin = host.root.join("greps");
        std::fs::create_dir_all(&bin).unwrap();
        let log = bin.join("log");
        crate::write_executable_fixture(
            &bin.join("grep"),
            format!("#!/bin/sh\nprintf '%s\\n' \"$*\" >> '{}'\nexec {grep} \"$@\"\n", log.display()),
        );
        host.env = format!("PATH='{}':\"$PATH\"", bin.display());
        std::fs::create_dir_all(host.home().join(".claude/sessions")).unwrap();
        std::fs::create_dir_all(host.registry()).unwrap();
        std::os::unix::fs::symlink(host.registry(), host.cfg().join("sessions")).unwrap();
        // The folder each registry scan read, from the stub's log, which is emptied after.
        let scans = || -> Vec<PathBuf> {
            let text = std::fs::read_to_string(&log).unwrap_or_default();
            let _ = std::fs::remove_file(&log);
            let pattern = format!("\"tmux\":\"{LANE}:");
            text.lines()
                .filter_map(|l| {
                    let words: Vec<&str> = l.split(' ').collect();
                    (words.len() > 2 && words[1] == pattern).then(|| Path::new(words[2]).parent().unwrap().to_path_buf())
                })
                .collect()
        };

        // Bound through the shared registry: the pane changes nothing and tmux is never asked.
        let pid = host.bind();
        let shared = host.digests(&host.registry());
        let before = host.block_text();
        host.pane(pid);
        let after = host.block_text();
        assert_eq!(after, before);
        assert!(after.starts_with(&format!("V 1\nS {pid} {SID} ")), "{after:?}");
        assert!(host.tmux_calls().is_empty(), "a bound lane asked tmux: {:?}", host.tmux_calls());
        assert_eq!(scans(), vec![host.registry(); 2]);

        // Unbound: the lane's row is gone, so the pane is read, and its folder is the first again.
        host.register(pid, "walklane-two", SID);
        let shared_after_move = host.digests(&host.registry());
        let _ = std::fs::remove_file(host.root.join("pane-pid"));
        let before = host.block_text();
        assert_eq!(scans(), vec![host.registry(), host.home().join(".claude/sessions")]);
        host.pane(pid);
        let after = host.block_text();
        assert_eq!(after, before);
        assert_eq!(after, format!("V 1\nS- {}\n", b64("no live claude for this lane in the session registry")));
        assert_eq!(scans(), vec![host.registry(), host.home().join(".claude/sessions")], "the third folder was scanned");
        assert_eq!(host.tmux_calls().len(), 2);
        assert_ne!(shared, shared_after_move, "the test itself moved the row");
        assert_eq!(host.digests(&host.registry()), shared_after_move, "the read changed the shared registry");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_open_checklist_files_travel_in_progress_first_and_forty_at_most() {
        let mut host = Host::new("checklist");
        host.bind();
        let dir = host.cfg().join("tasks").join(SID);
        for id in 1..=41 {
            let status = if id == 41 || id == 7 { "in_progress" } else { "pending" };
            host.put(
                &dir.join(format!("{id}.json")),
                &format!("{{\n  \"id\": \"{id}\",\n  \"subject\": \"Task {id}\",\n  \"status\": \"{status}\",\n  \"blocks\": [],\n  \"blockedBy\": []\n}}"),
            );
        }
        for id in 42..=44 {
            host.put(
                &dir.join(format!("{id}.json")),
                &format!("{{\n  \"id\": \"{id}\",\n  \"subject\": \"Done {id}\",\n  \"status\": \"completed\"\n}}"),
            );
        }
        // A description that QUOTES a completed status is still an open task.
        host.put(
            &dir.join("41.json"),
            "{\n  \"id\": \"41\",\n  \"subject\": \"Task 41\",\n  \"description\": \"was \\\"status\\\": \\\"completed\\\" once\",\n  \"status\": \"in_progress\"\n}",
        );
        let lines = host.block();
        let k = tagged(&lines, "K");
        assert_eq!(k.len(), 40, "41 open files send 40");
        let sent: Vec<String> = k.iter().map(|l| unb64(&l[2..])).collect();
        assert!(sent[0].contains("\"id\": \"41\"") || sent[1].contains("\"id\": \"41\""), "in progress first");
        assert!(sent.iter().any(|t| t.contains("\"id\": \"7\"")), "the other in progress file travels");
        assert!(!sent.iter().any(|t| t.contains("\"completed\"\n")), "a completed file travelled");
        assert_eq!(tagged(&lines, "KC"), vec![&"KC 41 3".to_string()]);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn each_output_marker_a_missing_output_and_a_shell_read_off_its_stdout() {
        let mut host = Host::new("outputs");
        let pid = host.bind();
        let td = host.tasks_dir();
        host.put(&td.join("bdone001.output"), "build ok\n\n[exited with code 0]\n");
        host.put(&td.join("bkill002.output"), "tick 41\ntick 42\n\n[killed]\n");
        host.put(&td.join("bfail003.output"), "waiting for the lock\n\n[exited with code 144]\n");
        host.put(&td.join("bnone004.output"), "still going\n");
        host.put(&td.join("bempty05.output"), "");
        let long: String = (0..100).map(|n| format!("line {n}\n")).collect();
        host.put(&td.join("blong006.output"), &long);
        host.ledger(pid, &host.transcript(), &["bdone001", "bkill002", "bfail003", "bnone004", "bempty05", "blong006", "bgone007"], &[]);
        // A running shell whose stdout is its task output, and a dead pid, in lane-shells.
        let out = std::fs::File::create(td.join("bshell08.output")).unwrap();
        let shell = host.stranger(Stdio::from(out));
        host.put(
            &host.state(&format!("lane-shells/{LANE}.json")),
            &format!(
                "{{\"schema\": \"lane_shells@1\", \"lane\": \"{LANE}\", \"items\": [{{\"kind\": \"shell\", \"pid\": {shell}, \
                 \"label\": \"a label, with \\\"pid\\\": 7 inside\"}}, {{\"kind\": \"monitor\", \"pid\": 999999999}}]}}"
            ),
        );
        let lines = host.block();
        assert!(lines.contains(&format!("P {shell} 1 bshell08")), "{lines:?}");
        assert!(lines.contains(&"P 999999999 0 -".to_string()), "{lines:?}");
        assert_eq!(tagged(&lines, "P").len(), 2, "a pid inside a label is not a shell: {lines:?}");
        let o = |task: &str| -> Vec<String> {
            let found = tagged(&lines, "O").into_iter().find(|l| l.starts_with(&format!("O {task} ")));
            found.unwrap_or_else(|| panic!("no O for {task}: {lines:?}")).split(' ').map(str::to_string).collect()
        };
        assert_eq!(unb64(&o("bdone001")[4]), "build ok\n\n[exited with code 0]\n");
        assert_eq!(unb64(&o("bkill002")[4]), "tick 41\ntick 42\n\n[killed]\n");
        assert_eq!(unb64(&o("bfail003")[4]), "waiting for the lock\n\n[exited with code 144]\n");
        assert_eq!(unb64(&o("bnone004")[4]), "still going\n");
        assert_eq!(o("bempty05")[3], "0");
        assert_eq!(o("bempty05")[4], "-");
        assert!(!lines.iter().any(|l| l.starts_with("O- bempty05 ")), "an empty output is not a gone one: {lines:?}");
        let tail = unb64(&o("blong006")[4]);
        assert_eq!(tail.len(), BG_WORK_TAIL);
        assert!(long.ends_with(&tail));
        assert_eq!(o("blong006")[3], long.len().to_string());
        assert!(o("bshell08").len() == 5, "the shell's own output travels");
        assert!(lines.contains(&format!("O- bgone007 {}", b64("its output file is gone or not yet written"))), "{lines:?}");
        let stamp = std::fs::metadata(td.join("bdone001.output")).unwrap().modified().unwrap()
            .duration_since(SystemTime::UNIX_EPOCH).unwrap().as_secs();
        assert_eq!(o("bdone001")[2], stamp.to_string());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_relic_ledger_names_no_work_rows_but_a_live_shell_still_does() {
        let mut host = Host::new("relic");
        host.bind();
        let td = host.tasks_dir();
        host.put(&td.join("brelic01.output"), "old\n");
        let old = host.cfg().join("projects").join(SLUG).join("99999999-0000-0000-0000-000000000000.jsonl");
        // A live writer bound to an older session, then a dead writer bound to this one.
        let live = host.claude();
        host.ledger(live, &old, &["brelic01"], &[]);
        assert!(tagged(&host.block(), "O").is_empty(), "a ledger of an older session gave work rows");
        host.ledger(999_999_999, &host.transcript(), &["brelic01"], &[]);
        assert!(tagged(&host.block(), "O").is_empty(), "a dead writer's ledger gave work rows");
        let out = std::fs::File::create(td.join("bshell09.output")).unwrap();
        let shell = host.stranger(Stdio::from(out));
        host.put(
            &host.state(&format!("lane-shells/{LANE}.json")),
            &format!("{{\"schema\":\"lane_shells@1\",\"items\":[{{\"kind\":\"shell\",\"pid\":{shell}}}]}}"),
        );
        let lines = host.block();
        let o = tagged(&lines, "O");
        assert_eq!(o.len(), 1, "{lines:?}");
        assert!(o[0].starts_with("O bshell09 "), "{lines:?}");
    }

    /// A journal in the measured shape: a launched line, started lines, and result lines whose
    /// whole answer follows the agent id.
    fn journal(started: &[(&str, &str, &str)], results: &[&str]) -> String {
        let mut text = String::from("{\"type\":\"launched\"}\n");
        for (agent, label, phase) in started {
            text.push_str(&format!(
                "{{\"type\":\"started\",\"key\":\"v2:{}\",\"agentId\":\"{agent}\",\"label\":\"{label}\",\"phase\":\"{phase}\"}}\n",
                "1".repeat(64)
            ));
        }
        for agent in results {
            text.push_str(&format!(
                "{{\"type\":\"result\",\"key\":\"v2:{}\",\"agentId\":\"{agent}\",\"result\":{{\"agentId\":\"anested000000000\",\"type\":\"started\"}}}}\n",
                "2".repeat(64)
            ));
        }
        text
    }

    /// An agent record whose last lines are an attachment, then an assistant asking for a Bash
    /// wait, in the measured key order.
    const WAITING_RECORD: &str = "{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"tool_result\"}]}}\n\
        {\"type\":\"attachment\"}\n\
        {\"message\":{\"content\":[{\"type\":\"tool_use\",\"name\":\"Bash\",\"input\":{\"description\":\"Wait up to 9 minutes for the desk\",\"timeout\":540000}}],\"stop_reason\":\"tool_use\"},\"type\":\"assistant\"}\n";

    #[cfg(target_os = "linux")]
    #[test]
    fn journal_counts_result_ids_open_agents_and_their_fields_past_ninety_seconds() {
        let mut host = Host::new("journal");
        host.bind();
        let run = "wf_0a1b2c3d-4e5";
        let dir = host.run_dir(run);
        let started = [
            ("a1111111111111111", "Read the lane’s own checklist", "Build"),
            ("a2222222222222222", "slice-two", "Build"),
            ("a3333333333333333", "check-one", "Verify"),
        ];
        host.put(&dir.join("journal.jsonl"), &journal(&started, &["a2222222222222222"]));
        host.put(&dir.join("agent-a1111111111111111.jsonl"), WAITING_RECORD);
        host.age(&dir.join("agent-a1111111111111111.jsonl"), 200);
        host.put(&dir.join("agent-a3333333333333333.jsonl"), WAITING_RECORD);
        host.put(
            &host.transcript(),
            &format!(
                "{{\"type\":\"user\",\"toolUseResult\":{{\"status\":\"async_launched\",\"taskId\":\"wbukvnnjb\",\
                 \"taskType\":\"local_workflow\",\"workflowName\":\"walk-build-wave\",\"runId\":\"{run}\",\
                 \"summary\":\"Build the walk in waves and check each one\"}}}}\n"
            ),
        );
        let lines = host.block();
        let w = tagged(&lines, "W");
        assert_eq!(w.len(), 1, "{lines:?}");
        let w = fields(w[0]);
        assert_eq!(w.len(), 11, "ten fields after the tag: {w:?}");
        assert_eq!(w[1], run);
        assert_eq!(&w[3..7], &["3", "1", "-", "-"]);
        assert_eq!(unb64(w[7]), "walk-build-wave");
        assert_eq!(w[8], "wbukvnnjb");
        assert_eq!(unb64(w[9]), dir.join("journal.jsonl").display().to_string());
        assert_eq!(
            unb64(w[10]),
            "Build the walk in waves and check each one",
            "no script copy, so the launch record's own summary is the description",
        );
        let ws = tagged(&lines, "WS");
        let sent = unb64(&ws[0][format!("WS {run} ").len()..]);
        assert_eq!(sent.lines().count(), 3);
        assert!(sent.lines().all(|l| l.starts_with("{\"type\":\"started\"")));
        assert!(sent.contains("Read the lane’s own checklist"), "a sentence label travels whole");
        assert_eq!(tagged(&lines, "WR"), vec![&format!("WR {run} a2222222222222222")]);
        let a = tagged(&lines, "A");
        assert_eq!(a.len(), 2, "the two agents with no result: {lines:?}");
        let silent = fields(a.iter().find(|l| l.starts_with("A a1111111111111111 ")).unwrap());
        let got = unb64(silent[4]);
        assert!(got.contains("3:\"type\":\"tool_use\""), "{got}");
        assert!(got.contains("3:\"name\":\"Bash\""), "{got}");
        assert!(got.contains("3:\"description\":\"Wait up to 9 minutes for the desk\""), "{got}");
        assert!(got.contains("3:\"timeout\":540000"), "{got}");
        assert!(got.contains("3:\"stop_reason\":\"tool_use\""), "{got}");
        assert!(got.contains("3:\"type\":\"assistant\""), "{got}");
        assert!(got.contains("2:\"type\":\"attachment\""), "{got}");
        let fresh = fields(a.iter().find(|l| l.starts_with("A a3333333333333333 ")).unwrap());
        assert_eq!(fresh[4], "-", "a record written in the last 90 s sends no fields");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_terminal_record_names_status_name_and_task_an_old_one_is_skipped_and_an_old_stopped_one_kept() {
        let mut host = Host::new("terminal");
        host.bind();
        let done = "wf_9f8e7d6c-5b4";
        host.put(&host.run_dir(done).join("journal.jsonl"), &journal(&[("a4444444444444444", "read:first", "Understand")], &["a4444444444444444"]));

        host.put(
            &host.session_dir().join(format!("workflows/{done}.json")),
            &format!(
                "{{\"runId\":\"{done}\",\"timestamp\":\"2026-09-28T12:10:00.000Z\",\"taskId\":\"wtaskdone\",\
                 \"script\":\"const status = \\\"x\\\"\",\"result\":{{\"status\":\"kept\",\"taskId\":\"nested\",\
                 \"summary\":\"the result's own summary\"}},\
                 \"agentCount\":1,\"summary\":\"Read the readers and say what they found\",\"workflowName\":\"walk-readers\",\"status\":\"completed\",\
                 \"workflowProgress\":[{{\"type\":\"workflow_agent\",\"state\":\"done\"}}]}}"
            ),
        );
        let old = "wf_0ld0ld0l-d00";
        host.put(&host.run_dir(old).join("journal.jsonl"), &journal(&[("a5555555555555555", "old", "Build")], &["a5555555555555555"]));
        let old_term = host.session_dir().join(format!("workflows/{old}.json"));
        host.put(&old_term, "{\"workflowName\":\"old-run\",\"status\":\"completed\"}");
        host.age(&old_term, BG_RUN_ENDED_MAX_S + 200);

        let stopped = "wf_5t0p5t0p-500";
        host.put(&host.run_dir(stopped).join("journal.jsonl"), &journal(&[("a6666666666666666", "stopped", "Build")], &["a6666666666666666"]));
        let stopped_term = host.session_dir().join(format!("workflows/{stopped}.json"));
        host.put(
            &stopped_term,
            "{\"taskId\":\"wtaskstop\",\"result\":{\"status\":\"completed\"},\"workflowName\":\"stopped-run\",\"status\":\"killed\"}",
        );
        host.age(&stopped_term, BG_RUN_ENDED_MAX_S + 200);
        let lines = host.block();
        let w = tagged(&lines, "W");
        assert_eq!(w.len(), 2, "the completed run ended over 30 minutes ago is skipped: {lines:?}");
        assert!(!w.iter().any(|l| l.starts_with(&format!("W {old} "))), "{lines:?}");
        let kept = fields(w.iter().find(|l| l.starts_with(&format!("W {stopped} "))).expect("the stopped run is kept"));
        assert_eq!(kept[5], "killed", "{kept:?}");
        assert!(kept[6].parse::<u64>().is_ok(), "{kept:?}");
        assert_eq!(unb64(kept[7]), "stopped-run");
        assert_eq!(kept[8], "wtaskstop");
        let w = fields(w.iter().find(|l| l.starts_with(&format!("W {done} "))).expect("the completed run is sent"));
        assert_eq!(w[1], done);
        assert_eq!(&w[3..6], &["1", "1", "completed"]);
        assert!(w[6].parse::<u64>().is_ok(), "{w:?}");
        assert_eq!(unb64(w[7]), "walk-readers");
        assert_eq!(w[8], "wtaskdone");
        assert_eq!(
            unb64(w[10]),
            "Read the readers and say what they found",
            "the final record's own summary, never the one inside its result",
        );
        assert!(tagged(&lines, "A").is_empty(), "a finished run has no open agents: {lines:?}");
    }

    /// One workflow run on the test host: its journal aged `journal_age` seconds, its agent open or
    /// done, and, if given, a terminal record `(name, status, age)`.
    fn workflow_run(host: &Host, id: &str, journal_age: u64, term: Option<(&str, &str, u64)>, open: bool) {
        let j = host.run_dir(id).join("journal.jsonl");
        let ids: &[&str] = if open { &[] } else { &["a7777777777777777"] };
        host.put(&j, &journal(&[("a7777777777777777", "work", "Build")], ids));
        host.age(&j, journal_age);
        if let Some((name, status, age)) = term {
            let t = host.session_dir().join(format!("workflows/{id}.json"));
            host.put(&t, &format!("{{\"taskId\":\"wtask{}\",\"workflowName\":\"{name}\",\"status\":\"{status}\"}}", &id[3..8]));
            host.age(&t, age);
        }
    }

    /// The run ids of the block's `W` lines, in the order sent.
    fn sent_runs(lines: &[String]) -> Vec<String> {
        tagged(lines, "W").iter().map(|l| fields(l)[1].to_string()).collect()
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_stopped_run_whose_same_name_successor_completed_and_aged_out_is_not_sent() {
        let mut host = Host::new("succeeded");
        host.bind();
        workflow_run(&host, "wf_5t0p5t0p-501", 4000, Some(("same-name", "killed", 3900)), true);
        workflow_run(&host, "wf_n3x7n3x7-502", 2500, Some(("same-name", "completed", 2000)), false);
        workflow_run(&host, "wf_b1b1b1b1-b01", 4500, Some(("other-name", "killed", 4400)), true);
        let lines = host.block();
        assert!(
            !sent_runs(&lines).contains(&"wf_5t0p5t0p-501".to_string()),
            "the stopped run its completed, aged same name successor followed: {lines:?}"
        );
        assert_eq!(sent_runs(&lines), ["wf_b1b1b1b1-b01"], "only the stopped run with no namesake: {lines:?}");
        assert!(!lines.iter().any(|l| l.contains("wf_5t0p5t0p-501")), "no line of the run not sent: {lines:?}");
    }

    /// A stopped run followed by a same name run still working (no terminal record, its name from
    /// the script copy) is not sent, and the working run is; a stopped run NEWER than its same name
    /// run is kept, since that run came before it. Three runs sent at most, under BG_RUNS_MAX.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_stopped_run_is_sent_unless_a_newer_run_carries_its_name() {
        let mut host = Host::new("namesake");
        host.bind();
        workflow_run(&host, "wf_c1c1c1c1-c01", 6000, Some(("gamma", "completed", 5900)), false);
        workflow_run(&host, "wf_c2c2c2c2-c02", 3000, Some(("gamma", "killed", 2900)), true);
        workflow_run(&host, "wf_d1d1d1d1-d01", 3500, Some(("delta", "killed", 3400)), true);
        workflow_run(&host, "wf_d2d2d2d2-d02", 10, None, true);
        host.put(&host.session_dir().join("workflows/scripts/delta-wf_d2d2d2d2-d02.js"), "export default 1\n");
        let lines = host.block();
        assert!(
            !sent_runs(&lines).contains(&"wf_d1d1d1d1-d01".to_string()),
            "the stopped run a working same name run followed: {lines:?}"
        );
        assert_eq!(
            sent_runs(&lines),
            ["wf_d2d2d2d2-d02", "wf_c2c2c2c2-c02"],
            "newest first: the working run, then the stopped run newer than its namesake: {lines:?}"
        );
        assert!(!lines.iter().any(|l| l.contains("wf_d1d1d1d1-d01")), "no line of the run not sent: {lines:?}");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_workflow_name_from_a_script_copy_from_the_transcript_and_absent() {
        let mut host = Host::new("names");
        host.bind();
        let runs = ["wf_c0c0c0c0-c01", "wf_7a7a7a7a-7a2", "wf_0e0e0e0e-0e3"];
        for run in runs {
            host.put(&host.run_dir(run).join("journal.jsonl"), "{\"type\":\"launched\"}\n");
        }

        host.put(
            &host.cfg().join("projects/-home-tester-other").join(SID).join(format!("workflows/scripts/walk-copy-{}.js", runs[0])),
            "export default 1\n",
        );
        host.put(
            &host.transcript(),
            &format!("{{\"toolUseResult\":{{\"workflowName\":\"walk-from-transcript\",\"runId\":\"{}\"}}}}\n", runs[1]),
        );
        let lines = host.block();
        let name = |run: &str| -> (String, String) {
            let w = tagged(&lines, "W").into_iter().find(|l| l.starts_with(&format!("W {run} "))).unwrap().clone();
            let f: Vec<String> = w.split(' ').map(str::to_string).collect();
            (f[7].clone(), f[8].clone())
        };
        assert_eq!(unb64(&name(runs[0]).0), "walk-copy");
        assert_eq!(unb64(&name(runs[1]).0), "walk-from-transcript");
        assert_eq!(name(runs[2]), ("-".to_string(), "-".to_string()));
        assert_eq!(tagged(&lines, "WS").iter().filter(|l| l.ends_with(" -")).count(), 3, "no started lines is `-`");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_workflow_description_from_its_script_copy_and_absent() {
        let mut host = Host::new("describe");
        host.bind();
        let runs = ["wf_d0d0d0d0-d01", "wf_d1d1d1d1-d12", "wf_d2d2d2d2-d23", "wf_d3d3d3d3-d34"];
        for run in runs {
            host.put(&host.run_dir(run).join("journal.jsonl"), "{\"type\":\"launched\"}\n");
        }
        let scripts = host.cfg().join("projects/-home-tester-other").join(SID).join("workflows/scripts");
        host.put(
            &scripts.join(format!("walk-described-{}.js", runs[0])),
            "export const meta = {\n  name: 'walk-described',\n  description: 'Finish the unbuilt parts of the bar, then check Operator\\'s \"Background\" sheet',\n  phases: [{ title: 'Build' }],\n}\n",
        );
        host.put(
            &scripts.join(format!("walk-bare-{}.js", runs[1])),
            "export default 1\nconst schema = { description: 'an agent schema, never the purpose' }\n",
        );
        host.put(
            &scripts.join(format!("walk-nameless-{}.js", runs[2])),
            "export const meta = {\n  name: 'walk-nameless',\n  phases: [],\n}\n",
        );
        let lines = host.block();
        let tenth = |run: &str| -> String {
            let w = tagged(&lines, "W").into_iter().find(|l| l.starts_with(&format!("W {run} "))).unwrap().clone();
            let f: Vec<String> = w.split(' ').map(str::to_string).collect();
            assert_eq!(f.len(), 11, "the W record carries ten fields after its tag: {w}");
            f[10].clone()
        };
        assert_eq!(
            unb64(&tenth(runs[0])),
            "Finish the unbuilt parts of the bar, then check Operator's \"Background\" sheet",
        );
        assert_eq!(tenth(runs[1]), "-", "a copy with no meta sends no description");
        assert_eq!(tenth(runs[2]), "-", "a meta with no description sends none");
        assert_eq!(tenth(runs[3]), "-", "a run with no copy sends none");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_resumed_run_takes_its_description_from_the_launch_record_summary() {
        let mut host = Host::new("resumed");
        host.bind();
        let runs = ["wf_e0e0e0e0-e01", "wf_e1e1e1e1-e12", "wf_e2e2e2e2-e23"];
        for run in runs {
            host.put(&host.run_dir(run).join("journal.jsonl"), "{\"type\":\"launched\"}\n");
        }
        // The launching session's copy is under ANOTHER session id, which this read never globs.
        host.put(
            &host.cfg().join("projects/-home-tester-wt").join("9a9a9a9a-0000-4000-8000-000000000001")
                .join(format!("workflows/scripts/walk-old-{}.js", runs[0])),
            "export const meta = {\n  name: 'walk-old',\n  description: 'The old session copy, never read',\n}\n",
        );
        host.put(
            &host.cfg().join("projects/-home-tester-other").join(SID)
                .join(format!("workflows/scripts/walk-copy-{}.js", runs[2])),
            "export const meta = {\n  name: 'walk-copy',\n  description: 'The copy says this',\n}\n",
        );
        let launch = |run: &str, summary: &str| -> String {
            format!(
                "{{\"type\":\"user\",\"toolUseResult\":{{\"status\":\"async_launched\",\"taskId\":\"wresumed1\",\
                 \"taskType\":\"local_workflow\",\"workflowName\":\"walk-resumed\",\"runId\":\"{run}\",\
                 \"summary\":\"{summary}\",\"transcriptDir\":\"/x\"}}}}\n"
            )
        };
        host.put(
            &host.transcript(),
            &[
                launch(runs[0], "Build the transparent bar, then check it"),
                launch(runs[1], "Add Operator\\u0007s \\\"waiting\\\" fixes"),
                launch(runs[2], "The launch summary, not the copy"),
            ]
            .concat(),
        );
        let lines = host.block();
        let tenth = |run: &str| -> String {
            let w = tagged(&lines, "W").into_iter().find(|l| l.starts_with(&format!("W {run} "))).unwrap().clone();
            let f: Vec<String> = w.split(' ').map(str::to_string).collect();
            assert_eq!(f.len(), 11, "the W record carries ten fields after its tag: {w}");
            f[10].clone()
        };
        assert_eq!(unb64(&tenth(runs[0])), "Build the transparent bar, then check it");
        assert_eq!(unb64(&tenth(runs[1])), "Add Operators \"waiting\" fixes", "escapes read, a control escape dropped");
        assert_eq!(unb64(&tenth(runs[2])), "The copy says this", "a copy under this session still wins");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn ledger_items_name_open_agents_and_twelve_is_the_cap() {
        let mut host = Host::new("agents");
        let pid = host.bind();
        let dir = host.session_dir().join("subagents");
        let records: Vec<PathBuf> = (0..14).map(|n| dir.join(format!("agent-ab{n:015}.jsonl"))).collect();
        for record in &records[..13] {
            host.put(record, WAITING_RECORD);
        }
        host.ledger(pid, &host.transcript(), &[], &records);
        let lines = host.block();
        let a = tagged(&lines, "A");
        assert_eq!(a.len(), BG_AGENTS_MAX, "{lines:?}");
        assert!(a[0].starts_with(&format!("A ab{:015} ", 0)), "{lines:?}");
    }

    #[test]
    fn codex_logs_travel_with_their_last_line_and_a_missing_one_is_named() {
        let host = Host::new("logs");
        let log = host.root.join("round.log");
        host.put(&log, "turn 1\nturn 3 complete\n\n  \n");
        host.put(
            &host.state(&format!("codex-workers/{LANE}.json")),
            &format!(
                "{{\"schema\": \"codex_workers@1\", \"lane\": \"{LANE}\", \"items\": [{{\"pid\": 4242, \"label\": \"round, one\", \
                 \"log\": \"{}\"}}, {{\"pid\": 4243, \"label\": \"a \\\"log\\\": \\\"/etc/passwd\\\" mention\", \"log\": \"/nonexistent/quiet.log\"}}]}}",
                log.display()
            ),
        );
        let lines = host.block();
        let l = tagged(&lines, "L");
        assert_eq!(l.len(), 1, "{lines:?}");
        let f = fields(l[0]);
        assert_eq!(f[1], "0");
        assert_eq!(f[3], "turn 1\nturn 3 complete\n\n  \n".len().to_string());
        assert_eq!(unb64(f[4]), log.display().to_string());
        assert_eq!(unb64(f[5]), "turn 3 complete");
        let x = tagged(&lines, "X");
        assert_eq!(x.len(), 1, "{lines:?}");
        assert_eq!(fields(x[0])[1], "L");
        assert!(unb64(fields(x[0])[2]).ends_with("/nonexistent/quiet.log"));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_block_over_its_cap_still_decodes_and_stays_under_the_cap() {
        let mut host = Host::new("cap");
        host.bind();
        let dir = host.cfg().join("tasks").join(SID);
        let pad = "x".repeat(BG_TASK_FILE_BYTES);
        for id in 1..=40 {
            host.put(&dir.join(format!("{id}.json")), &format!("{{\"id\": \"{id}\", \"status\": \"pending\", \"description\": \"{pad}\"}}"));
        }
        let text = host.block_text();
        assert_eq!(text.len(), BG_BLOCK_MAX, "the cap, not the content, ended it");
        assert!(!text.ends_with('\n'), "the cut record is the last line, with no newline");
        let whole: Vec<&str> = text.split('\n').collect();
        let complete = &whole[..whole.len() - 1];
        for line in &complete[2..] {
            assert!(line.starts_with("K "), "{}", &line[..20.min(line.len())]);
            assert_eq!(unb64(&line[2..]).len(), BG_TASK_FILE_BYTES, "each file is cut at its own cap");
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn every_detail_key_shape_answers_its_records() {
        let mut host = Host::new("detail");
        host.bind();
        let td = host.tasks_dir();
        let long: String = (0..2000).map(|n| format!("line {n}\n")).collect();
        host.put(&td.join("bshella01.output"), &long);
        let t = host.detail("task:bshella01");
        assert_eq!(t[0], "V 1");
        let f = fields(&t[1]);
        assert_eq!(f[0], "T");
        assert_eq!(f[2], long.len().to_string());
        let tail = unb64(f[3]);
        assert_eq!(tail.len(), BG_DETAIL_TAIL);
        assert!(long.ends_with(&tail));
        assert_eq!(host.detail("task:bnothere")[1], format!("X T {}", b64("log removed")));

        // An agent under subagents/, and one inside a workflow run folder.
        let plain = host.session_dir().join("subagents/agent-aplain0000000001.jsonl");
        host.put(&plain, WAITING_RECORD);
        host.put(
            &host.session_dir().join("subagents/agent-aplain0000000001.meta.json"),
            "{\"agentType\":\"general-purpose\",\"description\":\"Read the lane\"}",
        );
        let a = host.detail("agent:aplain0000000001");
        // A file read whole comes back with each line ended, so a one line meta gains its newline.
        assert_eq!(unb64(&a[1][2..]), "{\"agentType\":\"general-purpose\",\"description\":\"Read the lane\"}\n");
        assert!(a[1].starts_with("M "));
        assert!(unb64(&a[2][2..]).contains("3:\"name\":\"Bash\""), "{a:?}");
        let run = "wf_9f8e7d6c-5b4";
        let dir = host.run_dir(run);
        host.put(&dir.join("agent-a4444444444444444.jsonl"), WAITING_RECORD);
        let nested = host.detail("agent:a4444444444444444");
        assert_eq!(nested[1], "M -", "no meta file is `-`");
        assert!(nested[2].starts_with("E "));
        assert_eq!(host.detail("agent:anybody00000000")[1], format!("X E {}", b64("this agent has no record in the live session")));

        // A run: every started line, the result ids, each started agent, and its final record.
        host.put(
            &dir.join("journal.jsonl"),
            &journal(&[("a4444444444444444", "read:first", "Understand"), ("a5555555555555555", "designer", "Design")], &["a4444444444444444"]),
        );
        host.put(&dir.join("agent-a4444444444444444.meta.json"), "{\"agentType\":\"workflow-subagent\",\"workflowPhase\":\"Understand\"}");
        let terminal = "{\"runId\":\"wf_9f8e7d6c-5b4\",\"workflowName\":\"walk-readers\",\"status\":\"completed\"}";
        host.put(&host.session_dir().join(format!("workflows/{run}.json")), terminal);
        let r = host.detail(&format!("run:{run}"));
        assert_eq!(r[0], "V 1");
        assert!(r[1].starts_with("J "));
        assert_eq!(unb64(&r[1][2..]).lines().count(), 2);
        assert_eq!(r[2], "JR a4444444444444444");
        let ja = fields(&r[3]);
        assert_eq!(ja[0], "JA");
        assert_eq!(ja[1], "a4444444444444444");
        assert!(unb64(ja[4]).contains("workflowPhase"));
        assert!(unb64(ja[5]).contains("\"name\":\"Bash\""));
        assert_eq!(r[4], format!("X JA {}", b64("agent a5555555555555555 has no record file yet")));
        assert_eq!(r[5], format!("JT {}", b64(&format!("{terminal}\n"))));
        assert_eq!(host.detail("run:wf_nosuchrun-000")[1], format!("X J {}", b64("this run has no journal in the live session")));

        // The nth log the Codex worker file names.
        let log = host.root.join("codex-round.log");
        host.put(&log, "round started\nround done\n");
        host.put(
            &host.state(&format!("codex-workers/{LANE}.json")),
            &format!("{{\"items\": [{{\"pid\": 1, \"log\": \"/nonexistent/a.log\"}}, {{\"pid\": 2, \"log\": \"{}\"}}]}}", log.display()),
        );
        let c = host.detail("codex:1");
        assert_eq!(unb64(fields(&c[1])[3]), "round started\nround done\n");
        assert_eq!(host.detail("codex:0")[1], format!("X T {}", b64("log removed")));
        assert_eq!(host.detail("codex:7")[1], format!("X T {}", b64("log removed")));
        for odd in ["codex:abc", "codex:01", "codex:123456"] {
            assert_eq!(host.detail(odd)[1], format!("X T {}", b64("a Codex log is asked for by its number")), "{odd}");
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_oversized_final_record_is_named_not_sent() {
        let mut host = Host::new("bigterm");
        host.bind();
        let run = "wf_b1b1b1b1-b1b";
        host.put(&host.run_dir(run).join("journal.jsonl"), "{\"type\":\"launched\"}\n");
        let big = format!("{{\"status\":\"completed\",\"pad\":\"{}\"}}", "p".repeat(BG_TERMINAL_MAX));
        host.put(&host.session_dir().join(format!("workflows/{run}.json")), &big);
        let r = host.detail(&format!("run:{run}"));
        let last = r.last().unwrap();
        assert!(last.starts_with("JT- "), "{last}");
        assert!(unb64(&last[4..]).contains(&big.len().to_string()));
    }

    /// A far side past its budget skips the four sections that grow with the lane's work, one
    /// `X` record each, and still answers the sections before them. The clock is a fake `date` on
    /// PATH that reads 1000 on its first call, when the block starts, and 2000 after.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_far_side_past_its_budget_names_each_skipped_section() {
        let mut host = Host::new("budget");
        let pid = host.bind();
        let bin = host.root.join("clock");
        std::fs::create_dir_all(&bin).unwrap();
        crate::write_executable_fixture(
            &bin.join("date"),
            format!(
                "#!/bin/sh\nf='{}/count'\nn=$(cat \"$f\" 2>/dev/null || echo 0)\nn=$((n + 1))\necho \"$n\" > \"$f\"\n\
                 if [ \"$n\" -le 1 ]; then echo 1000; else echo 2000; fi\n",
                bin.display()
            ),
        );
        host.env = format!("PATH='{}':\"$PATH\"", bin.display());
        let record = host.session_dir().join("subagents/agent-abudget000000001.jsonl");
        host.put(&record, WAITING_RECORD);
        host.ledger(pid, &host.transcript(), &[], &[record]);
        host.put(&host.run_dir("wf_b0b0b0b0-b0b").join("journal.jsonl"), "{\"type\":\"launched\"}\n");
        host.put(&host.state(&format!("codex-workers/{LANE}.json")), "{\"items\": []}");
        host.put(&host.state("astra-computer/desk.log"), "");
        host.put(&host.cfg().join("tasks").join(SID).join("1.json"), "{\"id\": \"1\", \"status\": \"in_progress\"}");
        let lines = host.block();
        assert_eq!(tagged(&lines, "K").len(), 1, "sections before the budget still answer: {lines:?}");
        let skipped = b64("skipped, the far side passed its time budget");
        for tag in ["W", "A", "L"] {
            assert!(lines.contains(&format!("X {tag} {skipped}")), "{tag} not named: {lines:?}");
        }
        assert!(tagged(&lines, "W").is_empty() && tagged(&lines, "A").is_empty(), "{lines:?}");
    }

    #[test]
    fn a_read_with_no_detail_prints_no_detail_line() {
        let host = Host::new("nodetail");
        match host.read(LANE, None) {
            LaneIntel::Read { background, detail, .. } => {
                assert!(matches!(background, Some(SidecarFile::File { .. })), "{background:?}");
                assert_eq!(detail, None);
            }
            other => panic!("expected Read, got {other:?}"),
        }
        // The same read through the one line seam every older caller uses.
        let fake = host.root.join("fake-ssh");
        match lane_intel_with(fake.to_str().unwrap(), crate::TEST_HOST, LANE) {
            LaneIntel::Read { detail, .. } => assert_eq!(detail, None),
            LaneIntel::Unavailable { detail } if detail.contains("Text file busy") => {}
            other => panic!("expected Read, got {other:?}"),
        }
        assert!(!background_block().contains("DMUX-BGD"), "the block alone never prints the detail tag");
    }

    #[test]
    fn a_far_side_that_prints_neither_line_answers_as_before() {
        let host = Host::new("older");
        let fake = host.root.join("fake-older");
        crate::write_executable_fixture(
            &fake,
            "#!/bin/sh\necho 'DMUX-ABSENT no such file on this host'\necho 'DMUX-ABSENT no such file on this host'\n\
             echo 'DMUX-ABSENT no such file on this host'\necho 'DMUX-HOST box'\n",
        );
        match lane_intel_detail_with(fake.to_str().unwrap(), crate::TEST_HOST, LANE, Some("task:bshella01")) {
            LaneIntel::Read { background, detail, host, .. } => {
                assert_eq!((background, detail), (None, None));
                assert_eq!(host.as_deref(), Some("box"));
            }
            other => panic!("expected Read, got {other:?}"),
        }
        // The two tags found by prefix, in either order, and a garbled payload named.
        let fake = host.root.join("fake-tags");
        crate::write_executable_fixture(
            &fake,
            "#!/bin/sh\necho 'DMUX-ABSENT a'\necho 'DMUX-ABSENT b'\necho 'DMUX-ABSENT c'\n\
             echo 'DMUX-BGD DMUX-B64 VgoxCg=='\necho 'DMUX-BG DMUX-B64'\n",
        );
        match lane_intel_detail_with(fake.to_str().unwrap(), crate::TEST_HOST, LANE, None) {
            LaneIntel::Read { background, detail, host, .. } => {
                assert!(matches!(background, Some(SidecarFile::Unreadable { .. })), "{background:?}");
                assert_eq!(detail, Some(SidecarFile::File { base64: "VgoxCg==".into() }));
                assert_eq!(host, None);
            }
            other => panic!("expected Read, got {other:?}"),
        }
    }

    #[test]
    fn the_wire_spells_background_and_detail_as_one_word_each() {
        let absent = || SidecarFile::Absent { detail: "d".into(), sidecar_directory: None };
        let both = serde_json::to_value(LaneIntel::Read {
            shells: absent(),
            workers: absent(),
            subagents: absent(),
            host: None,
            background: Some(SidecarFile::File { base64: "VgoxCg==".into() }),
            detail: Some(SidecarFile::Unreadable { detail: "u".into() }),
        })
        .unwrap();
        assert_eq!(both["background"]["kind"], "file", "got {both}");
        assert_eq!(both["background"]["base64"], "VgoxCg==");
        assert_eq!(both["detail"]["kind"], "unreadable", "got {both}");
        let neither = serde_json::to_value(LaneIntel::Read {
            shells: absent(),
            workers: absent(),
            subagents: absent(),
            host: None,
            background: None,
            detail: None,
        })
        .unwrap();
        assert!(neither.get("background").is_none() && neither.get("detail").is_none(), "got {neither}");
    }

    /// The TypeScript mirror (src/lib/backgroundTypes.ts) says "The Rust constants decide; these
    /// must equal them." This is the check. A tree without the TypeScript half has no seam to prove.
    #[test]
    fn the_typescript_mirror_equals_these_caps() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/lib/backgroundTypes.ts");
        let Ok(text) = std::fs::read_to_string(&path) else { return };
        let ours: &[(&str, u64)] = &[
            ("BG_BLOCK_MAX", BG_BLOCK_MAX as u64),
            ("BG_DETAIL_MAX", BG_DETAIL_MAX as u64),
            ("BG_TASK_FILES_MAX", BG_TASK_FILES_MAX as u64),
            ("BG_TASK_FILE_BYTES", BG_TASK_FILE_BYTES as u64),
            ("BG_WORK_TAIL", BG_WORK_TAIL as u64),
            ("BG_WORK_MAX", BG_WORK_MAX as u64),
            ("BG_RUNS_MAX", BG_RUNS_MAX as u64),
            ("BG_RUN_ENDED_MAX_S", BG_RUN_ENDED_MAX_S),
            ("BG_STARTED_LINES", BG_STARTED_LINES as u64),
            ("BG_AGENTS_MAX", BG_AGENTS_MAX as u64),
            ("BG_AGENT_FRESH_S", BG_AGENT_FRESH_S),
            ("BG_AGENT_TAIL_LINES", BG_AGENT_TAIL_LINES as u64),
            ("BG_AGENT_LINE_CUT", BG_AGENT_LINE_CUT as u64),
            ("BG_LOGS_MAX", BG_LOGS_MAX as u64),
            ("BG_DETAIL_TAIL", BG_DETAIL_TAIL as u64),
            ("BG_JOURNAL_LINES", BG_JOURNAL_LINES as u64),
            ("BG_RUN_AGENTS_MAX", BG_RUN_AGENTS_MAX as u64),
            ("BG_TERMINAL_MAX", BG_TERMINAL_MAX as u64),
            ("BG_MODEL_LIST_ROWS", BG_MODEL_LIST_ROWS as u64),
        ];
        for (name, value) in ours {
            let needle = format!("export const {name} = ");
            let at = text.find(&needle).unwrap_or_else(|| panic!("{name} is not exported by the mirror"));
            let rest = &text[at + needle.len()..];
            let literal: String = rest[..rest.find(';').unwrap()].chars().filter(|c| *c != '_').collect();
            assert_eq!(literal.parse::<u64>().unwrap(), *value, "{name}");
        }
        assert!(text.contains("export const BG_DETAIL_KEY_RE = /^(task|agent|run|codex):[A-Za-z0-9_-]{1,64}$/;"));
    }

    /// Every `@NAME@` in the two scripts has a value, and the text parses under /bin/sh.
    #[test]
    fn the_scripts_carry_no_unfilled_name_and_parse_under_sh() {
        let text = format!("lane=walklane\n{}{}", background_block(), detail_block("task:bshella01"));
        let names = regex::Regex::new(r"@[A-Z_]+@").unwrap();
        assert!(!names.is_match(&text), "unfilled: {:?}", names.find(&text));
        let status = Command::new("/bin/sh").arg("-n").arg("-c").arg(&text).status().unwrap();
        assert!(status.success(), "the far side text does not parse under /bin/sh");
    }

    #[test]
    #[ignore]
    fn dump_the_remote_text_for_timing() {
        let Ok(out) = std::env::var("DMUX_BG_DUMP") else { return };
        let lane = std::env::var("DMUX_BG_LANE").unwrap_or_else(|_| "dmux".into());
        let detail = std::env::var("DMUX_BG_DETAIL").ok();
        let host = Host::new("dump");
        let fake = host.root.join("fake-dump");
        crate::write_executable_fixture(&fake, format!("#!/bin/sh\nfor c; do :; done\nprintf '%s' \"$c\" > '{out}'\n"));
        let _ = lane_intel_detail_with(fake.to_str().unwrap(), "", &lane, detail.as_deref());
        let full = std::fs::read_to_string(&out).unwrap();
        let base = &full[..full.find("\nlane=").expect("the background block follows the host line")];
        std::fs::write(format!("{out}.base"), base).unwrap();
    }

    const MODEL_LANE: &str = "modellane";

    /// An agent transcript as Claude Code writes one: the prompt, a long preamble of attachments
    /// (321,541 bytes of it on a real workflow agent), then the first assistant message, whose
    /// `message` object opens with the model it ran on.
    fn transcript_with(model: Option<&str>) -> String {
        let mut body = String::from("{\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":\"Build the bar\"}}\n");
        body.push_str(&format!(
            "{{\"attachment\":{{\"type\":\"skill_listing\",\"content\":\"{}\"}},\"type\":\"attachment\"}}\n",
            "x".repeat(40_000)
        ));
        body.push_str("{\"attachment\":{\"type\":\"model\",\"identity\":{\"modelId\":\"claude-fable-5-1\"}},\"type\":\"attachment\"}\n");
        if let Some(model) = model {
            body.push_str(&format!(
                "{{\"message\":{{\"model\":\"{model}\",\"id\":\"msg_1\",\"type\":\"message\",\"role\":\"assistant\",\"content\":[]}},\"type\":\"assistant\"}}\n"
            ));
            body.push_str("{\"message\":{\"model\":\"claude-haiku-4-5\",\"role\":\"assistant\",\"content\":[]},\"type\":\"assistant\"}\n");
        }
        body
    }

    fn model_block(host: &Host) -> Vec<String> {
        match host.read(MODEL_LANE, None) {
            LaneIntel::Read { background: Some(SidecarFile::File { base64 }), .. } => lines_of(&unb64(&base64)),
            other => panic!("expected a background block, got {other:?}"),
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn each_agent_model_is_read_once_from_its_own_transcript_head_and_then_remembered() {
        let mut host = Host::new("models");
        let pid = host.claude();
        host.register(pid, MODEL_LANE, SID);
        std::fs::create_dir_all(host.tasks_dir()).unwrap();
        host.put(&host.transcript(), "{\"type\":\"user\"}\n");
        let run = "wf_m0d3l5aa-001";
        let dir = host.run_dir(run);
        host.put(
            &dir.join("journal.jsonl"),
            "{\"type\":\"launched\"}\n\
             {\"type\":\"started\",\"key\":\"k1\",\"agentId\":\"am1\",\"label\":\"Write the sheet\",\"phase\":\"Build\"}\n\
             {\"type\":\"started\",\"key\":\"k2\",\"agentId\":\"am2\",\"label\":\"Write the pill\",\"phase\":\"Build\"}\n\
             {\"type\":\"started\",\"key\":\"k3\",\"agentId\":\"am3\",\"label\":\"Check the pill\",\"phase\":\"Check\"}\n\
             {\"type\":\"result\",\"key\":\"k1\",\"agentId\":\"am1\",\"result\":{\"done\":true}}\n",
        );
        host.put(&dir.join("agent-am1.jsonl"), &transcript_with(Some("claude-opus-5-5")));
        host.put(&dir.join("agent-am2.jsonl"), &transcript_with(Some("claude-sonnet-5-5")));
        host.put(&dir.join("agent-am3.jsonl"), &transcript_with(None));

        let lines = model_block(&host);
        let am: Vec<&String> = tagged(&lines, "AM");
        /* The done agent is named too, because a workflow's facts line counts its whole team; the
         * first assistant message decides, never a later one and never the preamble's identity. */
        assert!(am.iter().any(|l| l.as_str() == "AM am1 claude-opus-5-5"), "{lines:?}");
        assert!(am.iter().any(|l| l.as_str() == "AM am2 claude-sonnet-5-5"), "{lines:?}");
        assert!(!am.iter().any(|l| l.starts_with("AM am3 ")), "an agent with no assistant message yet has no model: {lines:?}");
        assert_eq!(am.len(), 2, "{lines:?}");
        /* The open agents are learnt first, the rest of the team after them. */
        assert_eq!(known_models(crate::TEST_HOST, MODEL_LANE), " am2=claude-sonnet-5-5 am1=claude-opus-5-5 ");

        /* READ ONCE: the transcript now says another model, and the block still names the one it
         * learnt, because the far side printed it from the memory and never opened the file. */
        host.put(&dir.join("agent-am1.jsonl"), &transcript_with(Some("claude-fable-5-1")));
        host.put(&dir.join("agent-am3.jsonl"), &transcript_with(Some("claude-sonnet-5-5")));
        let lines = model_block(&host);
        let am: Vec<&String> = tagged(&lines, "AM");
        assert!(am.iter().any(|l| l.as_str() == "AM am1 claude-opus-5-5"), "{lines:?}");
        assert!(am.iter().any(|l| l.as_str() == "AM am3 claude-sonnet-5-5"), "the new head is read: {lines:?}");
        assert_eq!(am.len(), 3, "{lines:?}");

        /* An agent the block no longer lists leaves the memory. */
        host.put(&dir.join("journal.jsonl"), "{\"type\":\"launched\"}\n");
        let lines = model_block(&host);
        assert!(tagged(&lines, "AM").is_empty(), "{lines:?}");
        assert_eq!(known_models(crate::TEST_HOST, MODEL_LANE), " ");
    }

    #[test]
    fn a_codex_round_names_its_model_from_its_own_log_head_and_the_setting_rides_with_its_time() {
        let host = Host::new("codexmodels");
        let named = host.root.join("named.log");
        host.put(
            &named,
            "ASTRA-ROUND-START lane=modellane model=gpt-6-sol label=Print the frame\n\
             Reading additional input from stdin...\nOpenAI Codex v0.155.1\n--------\nworkdir: /tmp\n\
             model: gpt-6-astra\nprovider: openai\n--------\nturn 1 done\n",
        );
        let bare = host.root.join("bare.log");
        host.put(&bare, "turn 1\nmodel: is not a header this far down\n");
        host.put(
            &host.state(&format!("codex-workers/{MODEL_LANE}.json")),
            &format!(
                "{{\"schema\": \"codex_workers@1\", \"lane\": \"{MODEL_LANE}\", \"items\": [{{\"pid\": 4242, \"label\": \"one\", \
                 \"log\": \"{}\"}}, {{\"pid\": 4243, \"label\": \"two\", \"log\": \"{}\"}}]}}",
                named.display(),
                bare.display()
            ),
        );
        host.put(
            &host.home().join("fixtures/codex-model.conf"),
            "# the estate's Codex model\nCODEX_MODEL=gpt-6-sol\nCODEX_MODEL=gpt-6-astra\nCODEX_MODEL_NEXT_WORDS=gpt-6,astra\n",
        );
        let lines = model_block(&host);
        /* The log's own header, never the wrapper's claim on its first line. */
        assert_eq!(tagged(&lines, "LM").iter().map(|l| l.as_str()).collect::<Vec<_>>(), vec!["LM 0 gpt-6-astra"], "{lines:?}");
        let cm = tagged(&lines, "CM");
        assert_eq!(cm.len(), 1, "{lines:?}");
        let f = fields(cm[0]);
        assert_eq!(f[1], "gpt-6-astra", "the last CODEX_MODEL line decides, as the conf's readers take it");
        assert!(f[2].parse::<u64>().is_ok(), "the setting carries its file's time: {lines:?}");
    }

    #[test]
    fn the_hosts_model_list_rides_the_read_and_a_bad_row_is_skipped() {
        let host = Host::new("modellist");
        let none = model_block(&host);
        for tag in ["MF", "ML", "MS"] {
            assert!(tagged(&none, tag).is_empty(), "a host with no list prints no {tag}: {none:?}");
        }
        assert!(none.iter().all(|l| !l.starts_with("X ML")), "{none:?}");
        let list = host.home().join("fixtures/model-list.conf");
        host.put(
            &list,
            "# model-list.conf: id|family|display|added\n\
             claude-opus-5-5|opus|Opus 5.5|2026-09-22\n \
             claude-opus-6 | opus | Opus 6 | 2026-11-11 \n\
             Bad-Id|opus|Upper|2026-11-11\n\
             -x|opus|Option|2026-11-11\n\
             claude-x|Opus|Upper family|2026-11-11\n\
             claude-y|opus||2026-11-11\n\
             claude-z|opus|Zed|soon\n\
             three|fields|only\n\
             claude-c|opus|Ctl\u{2}mark|2026-11-11\n\
             switch=ids-1\n",
        );
        let lines = model_block(&host);
        assert_eq!(lines[0], "V 1", "{lines:?}");
        assert!(lines[1].starts_with("MF "), "the list comes right after V: {lines:?}");
        assert!(fields(&lines[1])[1].parse::<u64>().is_ok(), "{lines:?}");
        let rows: Vec<String> = tagged(&lines, "ML")
            .iter()
            .map(|l| {
                let f = fields(l);
                format!("{} {} {} {}", f[1], f[2], unb64(f[3]), f[4])
            })
            .collect();
        assert_eq!(
            rows,
            vec![
                "claude-opus-5-5 opus Opus 5.5 2026-09-22",
                "claude-opus-6 opus Opus 6 2026-11-11",
                "claude-z opus Zed -",
                "claude-c opus Ctlmark 2026-11-11",
            ],
            "{lines:?}"
        );
        assert_eq!(tagged(&lines, "MS").iter().map(|l| l.as_str()).collect::<Vec<_>>(), vec!["MS ids-1"]);
        /* Over the cap: one named absence and not one row. */
        host.put(&list, &"a".repeat(BG_MODEL_LIST_MAX + 1));
        let over = model_block(&host);
        assert!(tagged(&over, "MF").is_empty() && tagged(&over, "ML").is_empty(), "{over:?}");
        let x: Vec<&String> = tagged(&over, "X").into_iter().filter(|l| l.starts_with("X ML ")).collect();
        assert_eq!(x.len(), 1, "{over:?}");
        assert!(unb64(fields(x[0])[2]).contains("over the 16384"), "{over:?}");
    }

    #[test]
    fn the_model_memory_admits_only_safe_ids_and_a_cut_block_adds_rather_than_replaces() {
        use base64::Engine as _;
        let enc = |text: &str| SidecarFile::File { base64: base64::engine::general_purpose::STANDARD.encode(text) };
        let lane = "memorylane";
        remember_models("h", lane, Some(&enc("V 1\nAM ok1 claude-opus-5-5\nAM bad'id claude-opus-5-5\nAM ok2 gpt'6\nAM ok3 gpt-6-sol extra\n")));
        assert_eq!(known_models("h", lane), " ok1=claude-opus-5-5 ");
        /* A block the time budget cut short of its model section keeps what was known. */
        remember_models("h", lane, Some(&enc("V 1\nX AM c2tpcHBlZA==\nAM ok4 claude-sonnet-5-5\n")));
        assert_eq!(known_models("h", lane), " ok1=claude-opus-5-5 ok4=claude-sonnet-5-5 ");
        /* A block the cap cut mid line adds too, and never reads the cut line, whose model may be
         * cut short ("claude-opus-5" of "claude-opus-5-5"). */
        remember_models("h", lane, Some(&enc("V 1\nAM ok5 gpt-6-astra\nAM ok7 claude-opus-5")));
        assert_eq!(known_models("h", lane), " ok1=claude-opus-5-5 ok4=claude-sonnet-5-5 ok5=gpt-6-astra ");
        /* A whole block replaces, and a failed read changes nothing. */
        remember_models("h", lane, Some(&enc("V 1\nAM ok6 claude-opus-5-5\n")));
        assert_eq!(known_models("h", lane), " ok6=claude-opus-5-5 ");
        remember_models("h", lane, None);
        remember_models("h", lane, Some(&SidecarFile::Unreadable { detail: "no".into() }));
        assert_eq!(known_models("h", lane), " ok6=claude-opus-5-5 ");
        /* The memory is the host's and the lane's own. */
        assert_eq!(known_models("other", lane), " ");
        assert!(background_block_for("h", lane).starts_with("bg_mk=' ok6=claude-opus-5-5 '\n"));
        /* Never past the cap. */
        let many: String = (0..(BG_MODEL_AGENTS_MAX + 9)).map(|n| format!("AM m{n} claude-opus-5-5\n")).collect();
        remember_models("h", lane, Some(&enc(&format!("V 1\n{many}"))));
        assert_eq!(known_models("h", lane).matches('=').count(), BG_MODEL_AGENTS_MAX);
    }
}
