


import { useEffect, useState } from 'react';

/** How long a connection problem must hold before anything is drawn for it. */
export const CONNECTION_SETTLE_MS = 4_000;

/** True once `flag` has been true, without a break, for `ms`. False the moment
 *  it is not. */
export function useHeldFor(flag: boolean, ms: number = CONNECTION_SETTLE_MS): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!flag) {
      setHeld(false);
      return undefined;
    }
    const t = setTimeout(() => setHeld(true), ms);
    return () => clearTimeout(t);
  }, [flag, ms]);
  return flag && held;
}
