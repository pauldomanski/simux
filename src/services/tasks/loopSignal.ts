


export interface TaskWake {
  projectId: string;
  threadId: string;
  /** The event sentence the turn runs on, already written for the model. */
  text: string;
  /** Production settlements name their durable row. A signal without this
   *  identity is the live compatibility seam used by older callers. */
  settlementId?: string;
}

const subs = new Set<(wake: TaskWake) => void>();

export function announceTaskWake(wake: TaskWake): void {
  subs.forEach((cb) => cb(wake));
}

export function onTaskWake(cb: (wake: TaskWake) => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}
