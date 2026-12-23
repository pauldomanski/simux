


let chatReads = 0;
let cardPreloads = 0;
const idleWaiters = new Set<() => void>();

function wake(): void {
  if (chatReads > 0 || cardPreloads > 0) return;
  for (const done of Array.from(idleWaiters)) {
    idleWaiters.delete(done);
    done();
  }
}

/** One chat read has started. The answer ends it, once; a second call does nothing. */
export function beginChatRead(): () => void {
  chatReads += 1;
  let over = false;
  return () => {
    if (over) return;
    over = true;
    chatReads -= 1;
    wake();
  };
}

/** Run one chat read and count it for its whole life, a throw included. */
export async function countedChatRead<T>(read: () => Promise<T>): Promise<T> {
  const end = beginChatRead();
  try {
    return await read();
  } finally {
    end();
  }
}

/** One opened card's own preload has started. The end is called once, when it finishes or is stopped. */
export function beginCardPreload(): () => void {
  cardPreloads += 1;
  let over = false;
  return () => {
    if (over) return;
    over = true;
    cardPreloads -= 1;
    wake();
  };
}

/** How many chat reads are in flight now. */
export function chatReadsInFlight(): number {
  return chatReads;
}

/** How many opened cards are walking their own items now. */
export function cardPreloadsInFlight(): number {
  return cardPreloads;
}

/** Resolves when no chat read and no opened card's preload is in flight. */
export function whenReadsIdle(): Promise<void> {
  if (chatReads === 0 && cardPreloads === 0) return Promise.resolve();
  return new Promise((done) => { idleWaiters.add(done); });
}

/** Tests: forget every count and every waiter. */
export function resetChatReadsForTest(): void {
  chatReads = 0;
  cardPreloads = 0;
  idleWaiters.clear();
}
