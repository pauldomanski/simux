# The subagent sidecar hook: which copy is which

Written 2026-09-19T04:48:53Z by the dmux lane, on the system steward's ruling of 2026-09-19 04:44Z. This file exists
because the answer was not written down anywhere, and the copies drifted for weeks with nothing saying so.

## The two copies, and the one rule

| path | role |
|---|---|
| `scripts/subagent-sidecar-hook.sh` in ~/dmux-stack-20260916 (THIS tree, branch stack-20260916) | THE SOURCE. Change it here. |
| `~/.dmux/bin/subagent-sidecar-hook.sh` (server) | THE ESTATE COPY. Every lane binds this path. |

The client box kit's payload copy is a separate question, answered in its own section below.

THE CHECKOUT ~/dmux IS NOT A THIRD COPY. It sat on codex-account-picker, 182 commits behind this tree
with three of its own, until the steward's brief of 2026-09-19 05:19Z retired that branch. All three
of its commits were already here in substance (f4800a45, d5b21d46, 9ea1e860), so nothing came over.
start-ship.sh builds from THIS tree, so this tree is the trunk. The codex-account-picker branch name
stays in place, unmerged, for the record.

THE RULE FOR ~/dmux, a steward ruling of 2026-09-19 05:32Z. A DETACHED HEAD IN ~/dmux IS CORRECT; DO
NOT "FIX" IT. ~/dmux sits detached at the head of stack-20260916 and is never a place to commit. It
cannot hold the branch itself: git refuses one branch in two worktrees, and forcing it would make every
commit here read in ~/dmux as a staged reversion, so a commit made there would revert the trunk. After
EVERY commit to stack-20260916, move it forward on purpose with
`git -C ~/dmux checkout --detach stack-20260916`, and check that `git -C ~/dmux rev-parse HEAD` equals
`git rev-parse stack-20260916`.

THE RULE: the source decides, and the deployed copy is a byte for byte copy of it. The cure for any
difference is to copy the source over the deployed path, NEVER the reverse.

## Why never the reverse
On 2026-09-19 the deployed copy was 335 lines shorter than the source. It was missing the `status` mode,
whose only reader is `tests/subagentSidecarHook.script.test.ts`, and the whole `work` record. Taking the
deployed copy as the base, which looks like the tidy choice, would have deleted both.

## What the drift actually cost, and why nothing noticed
All fifteen lane `settings.json` files bind PreToolUse to
`$HOME/.dmux/bin/subagent-sidecar-hook.sh work`. The deployed copy's MODE gate had no `work` arm, so
every one of those invocations exited 0 having done nothing AND WITHOUT LOGGING A REFUSAL. There was no
error, no red line, no row anywhere: the defect's entire signature was an ABSENCE. The first `work` line
ever written to `~/.dmux/state/lane-subagents/hook.log` appeared seconds after the copies were made
equal.

## What keeps them equal now
`desk-check.sh` carries the invariant `sidecar:hook copies`, run every ten minutes on the SERVER. It
reports the md5 of both, goes DRIFT on a mismatch naming both digests and both paths, and says in its own
line that the source decides. An unreadable path reads UNVER, not DRIFT, because "I could not check" is
not "it is broken". It is deliberately not a Mac side test: the deployed copy does not exist on the hub.

## The kit payload is a third copy, and since 2026-09-19 it is byte for byte the source
`scripts/client-box-kit/payload/subagent-sidecar-hook.sh` is what the client box kit installs on a box as
`~/.dmux/bin/subagent-sidecar-hook.sh`. Until 2026-09-19 it was 837 lines behind the source (1090 against
1927): no stopped list, no status mode, no work record, no harness ledger, and the old refusal, so a box lane
carried the bug 2920834e cured. The Acme box's own `hook.log` showed it that morning: "waxwing refused
stop: writer pid 747137 is gone, so only a start may claim this lane".

The dmux hand brought it forward on the steward's word of 2026-09-19 11:06Z, copying the source at 2920834e
(md5 0cdcc9f880cafdba6e0983a70ae2ef7e) over it with no change. Nothing box specific was needed: both copies
use only `$HOME/.dmux/state/lane-subagents`, tmux for the lane name, `/proc` for the lane's claude, python3
and flock, and read the session's agent records relative to the transcript path the hook is handed.

WHAT KEEPS THEM EQUAL: `tests/clientBoxKit.script.test.ts` asserts the payload copy equals the source byte for
byte, so a change to the source that is not carried into the payload turns the kit suite red. The server side
`desk-check.sh` invariant above still covers only the estate copy.

THE STAGED TREE hand-20260916T2010Z (`~/.dmux/state/steward-tmp/hand-20260916T2010Z/`) holds a
`SHA256SUMS` photographed from this payload on 2026-09-16, and its row for this file reads a6a4d629, the old
copy. That tree is the steward's 16 September send of the seat reader to the Acme box, and its own
install note has two routes. The DIRECT route checks only `seat-usage.py` by its digest ef65b447, which is
unchanged, so it is untouched. The KIT route (refresh the kit's payload from the sent files and rerun
`install.sh`) checks the whole photographed `SHA256SUMS`, and against today's payload that gate REFUSES on
this file's row. It already refused before this change, on `CLIENT-LANE-RULES.md` (re-pinned 2026-09-19 09:54Z)
and since on `client-box-card.py`. So re-pinning adds a third mismatched row to a gate that was already closed,
and the refusal is the gate working: that photograph must never be used to verify a newer kit. That landing is SPENT in any case:
the box read `seat-usage.py` ef65b447 on 2026-09-19 at 11:2xZ, so nothing it carries is still waiting to land. The box has
since been updated by the kit route with this tree's own `SHA256SUMS`, which is the one that decides.
