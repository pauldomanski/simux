# CHAT_DATA — types, persistence, migration

## 1. Types (`src/types/chat.ts`)

```ts
export interface ChatThread {
  id: string;                    // 'thr_' + ulid
  projectId: string;
  title?: string;                // absent until the first user message names it
  providerBinding: ProviderBinding;
  createdAt: string;             // ISO 8601, always UTC
  updatedAt: string;
  archivedAt?: string;
}

export type ChatContentBlock =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string; ms?: number }
  | { kind: 'read'; path: string; lines?: number; host?: string }
  | { kind: 'wrote'; path: string; created?: boolean }
  | { kind: 'delivered'; label: string; path?: string; body?: string; language?: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'error'; detail: string; provider?: string; retryable: boolean };

export interface ChatReference {
  kind: 'file' | 'agent' | 'task' | 'browser-tab';
  id: string;                    // path, agentId, taskId, tabId
  label: string;
}

export interface ChatMessage {
  id: string;                    // 'msg_' + ulid, monotonic so a jsonl tail sorts
  threadId: string;
  projectId: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: ChatContentBlock[];
  references?: ChatReference[];
  createdAt: string;
  stopped?: true;                // a cancelled run keeps what it said
  providerRunId?: string;        // metadata, never identity
  taskIds?: string[];
  contextSnapshotId?: string;    // joins to the provenance record
}
```

**Why blocks and not markdown:** a receipt, a thinking pass and a delivered file are
different FACTS, and the thread has to be able to draw each one its own way (`CHAT_SPEC`
§5). Markdown in a text block is still markdown and still rendered; the block kinds are
the things markdown cannot say.

**Why `providerRunId` is metadata:** provider-native thread identity is theirs and it
changes when the account or the lab changes. The canonical conversation is DMUX's, which is
the whole reason a switch cannot lose it.

## 2. Provider binding (`src/types/providers.ts`)

```ts
export interface ProviderBinding {
  provider: 'anthropic' | 'openai' | string;
  accountId?: string;            // the estate's own account name, e.g. 'claude-alpha'
  model: string;                 // the provider's model id, verbatim
  effort?: 'low' | 'medium' | 'high' | 'max';
  credentialRef?: string;        // 'anthropic:account:ops' — never a secret
}
```

## 3. On disk

```
~/Library/Application Support/DMUX/
  estate.json                              + per-project { surfaces, defaultChat }
  projects/<projectId>/
    chat/
      index.json                           threads, ordered, with updatedAt
      threads/<threadId>.jsonl             one ChatMessage per line, append only
    memory/
      project.md                           curated conclusions, human-editable
      state.json                           structured memory metadata
    activity/events.jsonl
```

Rules, each one taken from `persist.ts`'s existing behaviour rather than invented:

1. **Append, never rewrite.** A message is one line. A run that streams writes ONE line at
   the end, not a line per token; the in-flight text lives in memory until the run settles.
2. **Atomic index, under a leased and fenced publish.** `index.json` is built in a
   sibling temp file and renamed over the old one, debounced 2s and on shutdown. Two
   windows share the file, so a writer takes a LEASE on that index from the Tauri core
   (`src-tauri/src/chatindex.rs`) and holds it across the read, the merge and the
   publish. The publish is a core command carrying the lease's token: the core compares
   the token with the current holder and does the temp write and the rename inside the
   same critical section, so a writer whose lease has moved on publishes nothing and is
   told `lost`, and it reads, merges and publishes again under a fresh lease. A write
   that cannot take the lease writes nothing, says so, and stays pending. A lease is
   released when its window is destroyed, and a contender may reclaim one held longer
   than 60s; reclaiming from a writer that is still alive costs that writer a retry and
   never costs anybody a thread, because its publish is fenced. The merge itself stays
   in TypeScript (`chatIndexMerge.ts`) and is still the one merge rule.
3. **Defensive read.** A malformed jsonl line is skipped, counted, and reported once in the
   thread as a system line — never silently dropped and never fatal.
4. **Unknown fields carried forward.** A message written by a newer build keeps its extra
   keys when an older build rewrites the index.
5. **A partial write costs one message, not the thread.** Recovery is: read every complete
   line, ignore a trailing partial.
6. **No secrets, ever.** `credentialRef` is a name. The token is in the Keychain.
7. **Bodies stay out of `estate.json`.** The plan's §3.8 is explicit and it is the reason
   this tree exists.

## 4. Migration

`VERSION = 1` today. Bump to `2` **only** when `SavedProjectExtensions` is really being
written, and in the same commit as `migrateEstate.ts`. The migration is additive: no key
is renamed, none is removed, and the unknown-field carry-forward must still pass its test
afterwards. A v1 file must load on a v2 build and a v2 file must load on a v1 build with
the extensions ignored — that second direction is what makes a rollback survivable.

## 5. What is NOT persisted

The stream in flight, the token count of a live run, the provider's socket, the composer's
focus, the popover state, the assembled prompt (only its PROVENANCE record is kept), and
any inferred agent status. Same law as the runtime evidence rule the app already keeps.
