# TASKS — the durable contract between chat and execution

## 1. Types (`src/types/tasks.ts`)

Exactly the plan's §10, with two additions marked NEW:

```ts
export type TaskStatus =
  | 'queued' | 'dispatching' | 'dispatched'   // NEW: bytes left DMUX, nothing acknowledged
  | 'acknowledged'                            // NEW: the far side answered
  | 'running' | 'blocked' | 'review'
  | 'completed' | 'failed' | 'cancelled';
```

**Why the two extra states exist:** `dispatching` → `dispatched` → `acknowledged` is the
difference between "we are sending", "we sent" and "something on the other side said it
has it". Collapsing them is how a surface comes to claim a task is running because a
string was written to a terminal. The plan's §11.3 asks for exactly this distinction; this
is its spelling.

`Task` and `TaskEvent` are the plan's, unchanged. Events are append-only in
`tasks/events/<taskId>.jsonl`; the index is `tasks/index.json`.

## 2. Creation

Two doors, one result:

1. **Explicit** — CREATE TASK in the composer, or ⇧⌘Enter, opens the task composer:
   objective, instructions, assignee, acceptance criteria. The instructions are seeded from
   the selected thread text if there is a selection.
2. **Proposed** — the model calls the `create_task` tool. The task is created in
   `queued` and the card in the thread carries a CONFIRM. **Nothing dispatches without a
   human press** in v1, for any instruction. Policy can loosen it later per project; the
   default is a press.

   The per-project loosening exists since 2026-08-29, on Operator's word ("Of course
   Acme may dispatch without my confirmed press"): a project named `true` in
   `task-policy.json` in the app's data folder dispatches a model-proposed task the
   moment it is created, through `dispatchByPolicy`, which spends no press and writes
   `chat` / `project-policy` provenance where a pressed dispatch writes `human` and its
   control. Every project the file does not name keeps the press.

## 3. The task composer

`overlay.module.css` dress, the same family as Add Agent:

```
// CREATE TASK                                            Dovetail

  OBJECTIVE      one line, required
  INSTRUCTIONS   the packet's body, multi-line
  ASSIGNEE       [ Anvil ] [ Reviewer ] [ … ]   the project's own roster
  ACCEPTANCE     one per line, optional

  This sends a packet, not this conversation.        CANCEL    CREATE
```

That last sentence is load-bearing: the worker gets `TaskDispatch`, never the transcript
(§11.1).

## 4. The task card in the thread

```
+-------------------------------------------------------------+
| ◆ TASK · ANVIL                                    QUEUED    |
| Implement task persistence                                  |
| index.json + events jsonl, atomic writes, recovery test     |
| created from this thread · 2 acceptance criteria            |
|                                        [ DISPATCH ] [ OPEN ]|
+-------------------------------------------------------------+
```

- the status word is the task's own, live, and it never skips a state;
- `DISPATCH` is the human press. After it: `dispatching`, then `dispatched` with the time,
  then `acknowledged` only when the far side answered;
- an unacknowledged task after a timeout says so on the card: `sent 4m ago, nothing back`.
  It does not become `running` and it does not become `failed` — neither is known;
- `OPEN` goes to the tasks surface, filtered to it.

## 5. Dispatch

```
TaskService.dispatch(task)
  -> TaskDispatcher.dispatch(agent, packet)
       -> ClaudeCodeDispatcher | CodexDispatcher | ShellDispatcher
            -> the existing runtime delivery path
```

The packet is the plan's `TaskDispatch`. The dispatcher's job is to render it for the
runtime it is talking to and to return a receipt or a refusal. **It must not be a
`writeStringToPty` call at the call site** — wrap it, so a future daemon protocol is a new
dispatcher rather than a rewrite.

## 6. Acknowledgment and progress

An acknowledgment is anything the far side emits that names the task id. Progress arrives
the same way. Until the estate grows a real task protocol, the honest reading is:

- `acknowledged` — the lane echoed the task id;
- `running` — the lane emitted at least one progress event for it;
- `blocked` — the lane said it is blocked, with its reason;
- `completed` — the lane said so AND named a result (files, commit, PR);
- `failed` — the lane said so, with its reason.

Anything else stays where it is, and the card says what it is waiting for. This is the
receipt discipline the whole app runs on (§39.3).

## 7. Back into the thread

A completed task appends one assistant turn: the result summary, the files, the commit or
PR, and a door to the diff. The card in the thread updates in place — the same object, not
a second card.

And since 2026-08-29 the thread also WAKES: every settled task (completed, failed, or a
dispatch that died at the transport) announces on the loop wire
(`services/tasks/loopSignal.ts`), and the runner answers with an ordinary turn whose
message wears `origin: 'task-loop'` — the event line, never the human's bubble. Lane and
transport words ride that sentence quoted and capped. An archived thread is offered no
wake, and a wake the send refuses is said on the composer's fault band, never dropped in
silence.
