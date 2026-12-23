#!/usr/bin/env bash
# tmux-isolation-guard.sh: prove a test run left the estate's default tmux
# server untouched. Born 2026-09-01 after a round's "scoped" probes, run as
# env TMUX_TMPDIR=$(mktemp -d) tmux ..., killed the production server at
# 07:20Z and locked Operator out of the whole estate. $TMUX beats TMUX_TMPDIR:
# a client with $TMUX set ignores TMUX_TMPDIR entirely. See AGENTS.md.
#
# Usage:
#   scripts/tmux-isolation-guard.sh snapshot > before.txt
#   ... tmux-touching work, every command under
#       `env -u TMUX -u TMUX_PANE tmux -S <own socket>` ...
#   scripts/tmux-isolation-guard.sh assert before.txt
#
# snapshot: writes one line per session on the DEFAULT server (id, name,
#   created stamp), sorted, or NO-SERVER if none answers. Read only.
# assert: recomputes and diffs. Exit 0 when identical. Exit 2 with the diff
#   when the default server changed, which means isolation FAILED and the
#   run must stop and say so. A legitimate concurrent change to the estate
#   during your run also trips this; that is deliberate, investigate rather
#   than retry.
set -u

DEFAULT_SOCK="/tmp/tmux-$(id -u)/default"

snapshot() {
  env -u TMUX -u TMUX_PANE tmux -S "$DEFAULT_SOCK" \
    list-sessions -F '#{session_id} #{session_name} #{session_created}' \
    2>/dev/null | sort
  # list-sessions exits nonzero both when no server runs and when the server
  # holds zero sessions; either way an empty body means "nothing to protect
  # changed shape", so stamp it explicitly.
  return 0
}

case "${1:-}" in
  snapshot)
    out="$(snapshot)"
    if [ -n "$out" ]; then printf '%s\n' "$out"; else echo "NO-SERVER"; fi
    ;;
  assert)
    before_file="${2:?usage: tmux-isolation-guard.sh assert <snapshot file>}"
    [ -r "$before_file" ] || { echo "GUARD ERROR: cannot read $before_file" >&2; exit 3; }
    now="$(snapshot)"
    [ -n "$now" ] || now="NO-SERVER"
    if [ "$now" = "$(cat "$before_file")" ]; then
      echo "GUARD OK: default tmux server unchanged"
    else
      echo "GUARD FAILED: the default tmux server changed during this run" >&2
      diff <(cat "$before_file") <(printf '%s\n' "$now") >&2 || true
      exit 2
    fi
    ;;
  *)
    echo "usage: tmux-isolation-guard.sh snapshot | assert <snapshot file>" >&2
    exit 3
    ;;
esac
