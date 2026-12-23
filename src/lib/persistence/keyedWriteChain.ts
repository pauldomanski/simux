/** Ordered writes for independent persistence resources. */
export class KeyedWriteChain<Key> {
  private readonly chains = new Map<Key, Promise<void>>();

  run<T>(key: Key, job: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(key) ?? Promise.resolve();
    const run = previous.then(job, job);
    const tail = run.then(() => undefined, () => undefined);
    this.chains.set(key, tail);
    void tail.then(() => {
      if (this.chains.get(key) === tail) this.chains.delete(key);
    });
    return run;
  }

  /** Wait until every chain, including chains added during this drain, ends. */
  async flush(): Promise<void> {
    while (this.chains.size > 0) {
      await Promise.all([...this.chains.values()]);
    }
  }
}
