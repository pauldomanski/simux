# Host runtime agents

The contract for `host-runtime/agents/`: seats (sign in, status, usage), agent
boot, and the inbox tool. Owned by onboarding Track 2, which fills this file in
as its programs land.

## Status

T2.1: the four programs, the booter, the templates and the model list exist and
are pinned in `SHA256SUMS`.

T2.2: the Add seat screens call `dmux-account tools`, `create`, `status` and
`login`, and `dmux-usage collect` and `seats`. `tools` is new in T2.2: it says
which provider CLIs the machine has, with their versions, and whether Claude
Code reports a sign in of its own outside every seat, so Codex is offered only
on a machine that has it. T2.3 to T2.5 call the rest.

T2.3: the project step calls `dmux-agent folder` (`check`, `create`, `git`,
`recent`) on This Mac and on a server alike. The JSON it prints is the contract
in the header of `src/components/onboarding/project/folder.ts`.

## Programs

| Program | Verbs | What it does |
| --- | --- | --- |
| `dmux-account` | `list`, `tools`, `create`, `login`, `status`, `bind`, `isolation` | Creates a seat folder, signs it in, reports its status and identity, and proves two seats do not share a sign in |
| `dmux-usage` | `collect`, `statusline`, `seats`, `show` | Saves the usage figures Claude Code hands its status line and asks Codex for its own; never reads a sign in file |
| `dmux-agent` | `create`, `show`, `list`, `trust`, `plan`, `models`, `folder check`, `folder create`, `folder git`, `folder recent` | Writes and reads an agent's settings, records the folder trust answer, and prints the exact launch line; checks, makes, clones and starts Git in a project folder, and lists recent folders |
| `dmux-agent-boot` | `NAME` | Starts an agent in its lane: the seat's folder, the model, the permission mode, prompt suggestions off, the resume id and DMUX's instructions |
| `dmux-inbox` | `ask`, `note`, `file`, `check`, `replies`, `ack`, `due` | Files a note or a question, reads the person's answers, and acknowledges them; `due` hands out a decision's default once its deadline passes unanswered |

## Output

Output follows who reads it, and never depends on whether stdout is a terminal.

- The verbs the app runs through `host_runtime_exec` print exactly one JSON
  value on stdout whatever their exit code. A refusal, a command line the
  program cannot read, an interruption or an unexpected error prints
  `{"ok": false, "code": ..., "message": ...}` with one sentence.
- The verbs an agent runs from its own shell (`dmux-inbox ask`, `note`, `file`,
  `replies` and `due`) print plain text: `ask`, `note` and `file` print the filed
  note's path. Each takes `--json`.
- The verbs the app opens in a visible terminal end with one marker line on
  every ending, failures included: `DMUX-SEAT-RESULT <json>` after
  `dmux-account login`, and `DMUX-AGENT-EXITED <code> (<name>)` after
  `dmux-agent-boot`.
- `dmux-usage statusline` is Claude Code's status line command. It never
  refuses and prints the one line Claude Code shows.

## Rules

- A sign in always goes into a new seat folder, `ai-accounts/homes/<provider>-<n>`
  in the home folder. Nothing is copied from the person's own Claude Code or
  Codex settings, and every credential, token and endpoint variable is cleared
  before a provider's program runs.
- A seat is proven signed in by the provider's own status output in that seat's
  folder, never by a file check, because Claude Code keeps its credential in the
  Keychain on a Mac.
- A reading that is missing, out of date, rate limited or signed out is never
  shown as room. A seat with no reading can still start an agent.
- Every launch turns prompt suggestions off, in the seat's settings and in the
  environment. The permission mode follows the agent's autonomy, and "Works
  without asking" is never the default.
- Every Claude seat carries the plain name guard, `plain-name-guard.py`, as a
  `PreToolUse` hook on `Agent|Task|Workflow`, by its stable path through
  `runtime/current`. `dmux-account` writes it when a seat is made and
  `dmux-agent-boot` again at every boot; an entry that already runs the guard
  is kept as the person left it. The guard refuses a sub-agent whose name is
  not a plain sentence (a code such as `rt-s6`, a file name, a hash, capitals,
  title case, fewer than 3 or more than 16 words), and for a workflow, any
  `agent()` call whose label is not one or that has none. It ships no words to
  avoid; a person adds their own in `~/.dmux/plain-name-guard.words`, one word
  per line. It fails open: a guard that crashes, or a label it can't read,
  never holds an agent.
- The folder trust answer is written only by `dmux-agent trust`, after the
  person's press in DMUX. Nothing is written into the person's project.
- `dmux-agent folder` writes only what its verb names: `create` makes the
  folder and its missing parents, never outside the home folder (links
  resolved), and takes back every folder it made when a clone or `git init`
  fails; `git` adds only `.git`. A refusal from the system is the code `denied`.
  Git runs with no prompt, no pager and no terminal; a clone stops after 50
  seconds, inside the app's 60 second wait.
- `dmux-inbox` checks a note with the same rules the app's reader applies before
  it files it, and files atomically. `tests/hostRuntime/inbox.script.test.ts`
  runs the app's own listing encoder and readers against the checker.
- The programs find their code and data through their real path, so an
  installed `bin/` of links or of copies both work. Anything an agent reads
  names the stable `runtime/current` path, never a versioned one.
