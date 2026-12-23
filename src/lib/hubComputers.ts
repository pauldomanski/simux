


export interface HubComputer {
  number: number;
  name: string;
  fact: string | null;
}

/** The second fact for each kind of slot value, keyed by the value without its trailing number. */
export const HUB_COMPUTER_FACTS: Readonly<Record<string, string>> = {
  browser: 'A browser on the hub',
  desktop: "The hub's whole screen",
  vm: 'A virtual Mac',
};

function slotNumber(slot: string): number | null {
  // A desktop job runs alone on the hub, so it is the hub's first computer.
  if (slot === 'desktop') return 1;
  const m = /-(\d+)$/.exec(slot);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function slotKind(slot: string): string {
  return slot.replace(/-\d+$/, '');
}

/** Names every computer shown at once, in the order given. A null or empty slot is the one job hub of
 * before section 9g and gets null: the caller draws exactly what it drew before. */
export function hubComputers(slots: ReadonlyArray<string | null | undefined>): Array<HubComputer | null> {
  const numbers = slots.map((s) => (s ? slotNumber(s) : null));
  let next = Math.max(0, ...numbers.filter((n): n is number => n !== null));
  return slots.map((s, i) => {
    if (!s) return null;
    let n = numbers[i];
    if (n === null) {
      next += 1;
      n = next;
    }
    return { number: n, name: `Computer ${n}`, fact: HUB_COMPUTER_FACTS[slotKind(s)] ?? null };
  });
}

/** One computer on its own, for a surface that shows a single job. */
export function hubComputer(slot: string | null | undefined): HubComputer | null {
  return hubComputers([slot])[0];
}
