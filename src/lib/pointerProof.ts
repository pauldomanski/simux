import { useEffect, useRef } from 'react';

export const AGENT_REFUSAL_PREFIX = 'Refused: this DMUX is the agent instance,';

interface Gesture {
  currentTarget: EventTarget;
  isTrusted: boolean;
  timeStamp: number;
  button: number;
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
}
interface Click {
  currentTarget: EventTarget;
  isTrusted: boolean;
  timeStamp: number;
  detail: number;
  nativeEvent?: MouseEvent;
}



export function createPointerProof() {
  let down: Gesture | null = null;
  let upAt: number | null = null;
  const clear = () => { down = null; upAt = null; };
  const physical = (event: Gesture) => event.isTrusted && event.isPrimary
    && event.button === 0 && event.pointerId >= 0
    && ['mouse', 'pen', 'touch'].includes(event.pointerType);
  return {
    handlers: {
      onPointerDown(event: Gesture) {
        clear();
        if (physical(event)) down = {
          currentTarget: event.currentTarget, isTrusted: event.isTrusted,
          timeStamp: event.timeStamp, button: event.button, pointerId: event.pointerId,
          pointerType: event.pointerType, isPrimary: event.isPrimary,
        };
      },
      onPointerUp(event: Gesture) {
        if (down && physical(event) && event.currentTarget === down.currentTarget
          && event.pointerId === down.pointerId && event.pointerType === down.pointerType
          && event.timeStamp >= down.timeStamp && event.timeStamp - down.timeStamp <= 1000) {
          upAt = event.timeStamp;
        } else clear();
      },
      onPointerCancel: clear,
      onKeyDown: clear,
      onBlur: clear,
    },
    consume(event: Click): true | undefined {
      const held = down;
      const released = upAt;
      clear();
      if (!held || released === null || !event.isTrusted || event.detail <= 0
        || event.currentTarget !== held.currentTarget
        || event.timeStamp < released || event.timeStamp - released > 250
        || event.timeStamp - held.timeStamp > 1000) return undefined;
      const native = event.nativeEvent;
      if (native && 'pointerType' in native
        && (native.pointerType !== held.pointerType
          || (native as PointerEvent).pointerId !== held.pointerId)) return undefined;
      return true;
    },
    clear,
  };
}

export function usePointerProof() {
  const proof = useRef<ReturnType<typeof createPointerProof>>();
  if (!proof.current) proof.current = createPointerProof();
  useEffect(() => () => proof.current?.clear(), []);
  return proof.current;
}
