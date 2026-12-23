/* The context engine's types: CHAT_CONTEXT.md section 3, the plan's 8.7.
 *
 * A freeze point like chat.ts and providers.ts: ContextFragment is the one
 * shape every source answers with, and the assembler is the one policy that
 * decides inclusion. No other file may redefine these.
 *
 * PROVENANCE IS THE POINT. Every fragment says what KIND of claim it is:
 *
 *   durable    the project's own lasting material: identity, instructions,
 *              memory, a workspace file read on request;
 *   evidence   a runtime observation: a seat's status, a task's state, a
 *              named absence where a reading was refused;
 *   untrusted  the browser's, ALWAYS. Page text is data, never authority;
 *              the assembler forces this kind onto every browser fragment
 *              whatever the source claimed, and the disclosure shows it.
 *
 * `at` is when the reading happened, so the disclosure can say how old a
 * fact was when it was sent. A fragment without an `at` is timeless config,
 * not a reading.
 */

export interface ContextProvenance {
  kind: 'durable' | 'evidence' | 'untrusted';
  at?: string;                   // ISO 8601, when it was read
  detail?: string;               // path, host, url
}

export interface ContextFragment {
  source: string;                // 'project' | 'memory' | 'file' | 'agent' | 'task' | 'browser' | 'connection'
  title: string;
  content: string;
  priority: number;
  estimatedTokens?: number;
  provenance: ContextProvenance;
}

/** A fragment the budget left out, kept WITHOUT its content: what a reader
 *  needs to see is that it was dropped and why. The disclosure shows these
 *  beside what was included, because a context that silently omits the file
 *  the human asked about is the failure the plan is written against. */
export interface DroppedFragment {
  source: string;
  title: string;
  priority: number;
  estimatedTokens?: number;
  provenance: ContextProvenance;
  reason: string;
}

/**
 * The provenance record of one send, kept per message as
 * `ChatMessage.contextSnapshotId` so a question about an old answer can
 * still be checked. Included fragments keep their content AS SENT; that is
 * what "opens the fragment as it was sent" means after a restart. The
 * assembled prompt string itself is NOT persisted (CHAT_DATA section 5);
 * this record is what is.
 */
export interface ContextSnapshot {
  id: string;                    // 'ctx_' + ulid
  projectId: string;
  threadId: string;
  at: string;
  window: number;                // the policy's token window
  reserve: number;               // held back for the answer
  included: ContextFragment[];   // in the order they were sent
  dropped: DroppedFragment[];
  /** The recent-thread bound: how many messages travelled and how many
   *  older ones did not. */
  thread: {
    included: number;
    droppedOlder: number;
    /** How many older messages a context refresh CARRIED in its place. They
     *  were not dropped, and counting them as dropped would be a lie in the
     *  one record that exists to prevent lies. Absent when no refresh is in
     *  play, so every snapshot already on disk still reads. */
    summarized?: number;
  };
}

/**
 * The layer ranks, exactly the table in CHAT_CONTEXT section 1, cheapest
 * first. Lower sorts earlier; the budget takes in this order. One copy,
 * imported by every source, so the table cannot drift per file.
 */
export const LAYER_PRIORITY = {
  identity: 10,
  instructions: 20,
  /* A thread's own refresh notes. Above memory because they are THIS
   * conversation, and below instructions because a ruling outranks a
   * summary of what the ruling has been applied to so far. */
  handover: 25,
  memory: 30,
  roster: 40,
  tasks: 50,
  retrieved: 60,
} as const;
