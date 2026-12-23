/* EACH SOUND'S OWN SHAPE, read from its own bytes (the sound type, components/kinds/sound).
 *
 * The board draws every row at once with a flat line the width of its sound, so nothing waits on a fetch and nothing
 * moves; the bars take the line's place the moment a sound is decoded. All of a set's sounds decode side by side, and
 * a shape once read is kept for the life of the window, so a board opened again draws its bars at once. An engine that
 * cannot decode a sound keeps the line for good. */
import { useEffect, useState } from 'react';

/** How finely a sound's shape is kept, before it is drawn at the bars its row has room for. */
const FINE = 240;

type Shape = Float32Array | 'none';

const shapes = new Map<string, Shape>();
const reading = new Map<string, Promise<Shape>>();

function offlineContext(): (new (channels: number, length: number, rate: number) => OfflineAudioContext) | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.OfflineAudioContext
    ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
}

async function readShape(address: string): Promise<Shape> {
  const Offline = offlineContext();
  if (Offline === undefined) return 'none';
  try {
    const answer = await fetch(address);
    if (!answer.ok) return 'none';
    const decoded = await new Offline(1, 1, 22_050).decodeAudioData(await answer.arrayBuffer());
    const data = decoded.getChannelData(0);
    const out = new Float32Array(FINE);
    const step = data.length / FINE;
    let loudest = 1e-6;
    for (let slot = 0; slot < FINE; slot += 1) {
      let peak = 0;
      const end = Math.min(data.length, Math.floor((slot + 1) * step));
      for (let i = Math.floor(slot * step); i < end; i += 1) {
        const v = Math.abs(data[i]!);
        if (v > peak) peak = v;
      }
      out[slot] = peak;
      if (peak > loudest) loudest = peak;
    }
    for (let slot = 0; slot < FINE; slot += 1) out[slot] = out[slot]! / loudest;
    return out;
  } catch {
    return 'none';
  }
}

function shapeOf(address: string): Promise<Shape> {
  const known = shapes.get(address);
  if (known !== undefined) return Promise.resolve(known);
  let pending = reading.get(address);
  if (pending === undefined) {
    pending = readShape(address).then((shape) => {
      shapes.set(address, shape);
      reading.delete(address);
      return shape;
    });
    reading.set(address, pending);
  }
  return pending;
}

/** The shapes of every address named, as they land: a shape, or null while it is read and for good when it cannot be. */
export function useShapes(addresses: readonly string[]): Readonly<Record<string, Float32Array | null>> {
  const key = addresses.join('\n');
  const known = (): Record<string, Float32Array | null> => {
    const out: Record<string, Float32Array | null> = {};
    for (const address of addresses) {
      const shape = shapes.get(address);
      out[address] = shape === undefined || shape === 'none' ? null : shape;
    }
    return out;
  };
  const [held, setHeld] = useState<Record<string, Float32Array | null>>(known);
  useEffect(() => {
    let live = true;
    setHeld(known());
    for (const address of addresses) {
      if (address === '' || shapes.has(address)) continue;
      void shapeOf(address).then((shape) => {
        if (!live || shape === 'none') return;
        setHeld((was) => ({ ...was, [address]: shape }));
      });
    }
    return () => { live = false; };
    // key names every address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return held;
}

/** A shape drawn at `bars` bars: the loudest of each bar's share of the fine shape, on the ear's own curve (a square
 *  root), so a sound's quiet tail reads as its tail and not as a row of dots, and never below a hair. */
export function barsOf(shape: Float32Array, bars: number): number[] {
  const out: number[] = [];
  const per = shape.length / bars;
  for (let bar = 0; bar < bars; bar += 1) {
    let peak = 0;
    const end = Math.min(shape.length, Math.max(Math.floor(bar * per) + 1, Math.floor((bar + 1) * per)));
    for (let i = Math.floor(bar * per); i < end; i += 1) peak = Math.max(peak, shape[i]!);
    out.push(Math.max(0.1, Math.sqrt(peak)));
  }
  return out;
}

/** Tests only. */
export function forgetShapesForTest(): void {
  shapes.clear();
  reading.clear();
}
