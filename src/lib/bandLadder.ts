


import type { MutableRefObject } from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { nextBandDrops, unitsAt } from './bandDrops';

export interface BandLadder<Unit extends string> {
  /** Hand this to the row that is measured. */
  rowRef: MutableRefObject<HTMLDivElement | null>;
  /** The rung the band is on, for the surface's own `data-band-drops`. */
  drops: number;
  /** What is still drawn at that rung. */
  units: Record<Unit, boolean>;
  /** Measure the row again. Call it whenever what the row DRAWS changes,
   *  the rung included: a unit leaving changes the width of the next read. */
  remeasure: () => void;
  /** The row's SOURCE content changed, before this ladder filtered any of it.
   *  Every failed width on record is about a row that is no longer there, so
   *  it is dropped and the band measures again with nothing held against it.
   *  Key this on the UNFILTERED content, never on the rung or on anything the
   *  ladder already removed, and never run it per render: see the header.
   *  `source` is that unfiltered content as one string; with it the ladder
   *  remembers where each source settled in each room (see `useBandLadder`). */
  contentChanged: (source?: string) => void;
}

/* WHERE EACH SOURCE SETTLED, IN WHICH ROOM, READ ONCE THE ROW IS LAID OUT (silk build S2; repair round and third
 * round, 20 Oct 2026).
 *
 * A lane press changes the dock band's source (the lane's name, its model, its readings), and the dock calls
 * `contentChanged` from its effect, which React runs inside the press's own task: a measurement there was the first
 * layout forced from script in every held press frame (the profile at four times slower: 56 ms of style and 26 ms of
 * layout over four presses, paid inside the click). A band switching between lanes it has drawn before needs no
 * measurement inside the press to know where it will settle: a source in a room it settled in before settles on the
 * same rung again (the walk clears its failures and moves until the row fits, whichever rung it starts from). But the
 * room is not known inside the press without forcing the layout it is trying to avoid: each lane keeps its own stage
 * width (narrower beside an inbox panel), and the window can be resized, or a lane's inbox panel come or go, while the
 * lane is away. The repair round put a source back on the rung it last settled on, wherever it settled, and a lane whose
 * room had widened while it was away painted that stale rung, fewer units than the base drew, for one to four frames
 * (the second check, failure 4; the base measured at once and drew the new room's rung from the first frame).
 *
 * SO THE DECISION WAITS FOR THE ROOM, NOT FOR THE PAINT. A source this band has settled before measures nothing in the
 * call: the row is observed afresh, and its observer's first notice comes in the very frame the press paints, after
 * that frame's layout and before its paint, where the row's room and content read without forcing anything. There:
 *   - the source settled in THIS room on two visits: its rung is put back, with the failures a fresh walk leaves. The
 *     same rung needs nothing drawn (the notice's own reading confirms it); another rung is drawn at once, inside the
 *     notice (`flushSync`), so the frame paints it, and the row is measured again in the task after that paint;
 *   - this room is new to the source (the room changed while it was away), or its rung there is not yet agreed (see
 *     below): the notice takes exactly the measurement the base took at once inside the press (the same row, laid out
 *     the same way) and walks on from it inside the notice, each step drawn and the row read again, so the frame
 *     paints the rung the base's walk settled on, with none of the steps between.
 * Between the call and that notice, and between a rung drawn by the notice and its paint, nothing else measures the
 * row (the walk's own reading after each step it draws aside): the row on screen is not yet the row the decision is
 * about, and a measurement there is a layout forced from script inside the press frame. A notice that never comes (a
 * row with no size) gives way to a measurement in the task after the next frame. A source never settled is measured at
 * once, exactly as before, and so is every call with no source (the chat composer's band).
 *
 * A RECORD IS PUT BACK ONLY WHERE TWO WALKS AGREED. The base cleared its failures on every press and walked afresh, so
 * after a press it stood on the first rung that fits the room, with the rung above it failed in that room. A rung the
 * band settles on is written down only when it stands so (the rung above it failed in this room or a wider one, and no
 * text face is loading), and it is put back only once the walks of two separate visits of the source have settled on
 * it in this room; until then a returning source is measured on its notice and walks as the base did. Measured in the
 * third round: the marketing lane's band at 900 px fits rung 3 exactly (room 234, content 234) and fails rung 2 by 5 px
 * on every visit, while once, on a first visit, a passing state made rung 3 fail by a pixel or two and the band settled
 * on rung 4; a record of that one walk was put back on every press after it, where the base, walking afresh, rested on
 * 3 (WebKit once, Chromium at 4x once; frame test logs comp-band-wt and comp-band-wt3; the step log comp-diag2-wt). How
 * near a failure was cannot tell the two apart (5 px is the marketing lane's own narrowest unit), but a second walk can.
 * A rung held by the climb margin after a resize (the rung above it failed in a narrower room) is not written down. A
 * record the band moves off when it is checked (on the notice's own reading, or in the task after a put back's paint,
 * in the same room) is let go at once. A rung put back takes the failures the base's fresh walk would have left from the
 * rung the band stood on, so a resize after it climbs exactly as the base's would. Each source keeps at most
 * {@link SETTLED_ROOMS_MAX} rooms and the band at most {@link SETTLED_MAX} sources, the oldest let go first. */
const SETTLED_MAX = 256;
const SETTLED_ROOMS_MAX = 8;

/** Whether a text face is still loading: the row is then laid out in a stand-in face, wider or narrower than its own. */
function facesLoading(): boolean {
  return typeof document !== 'undefined' && document.fonts?.status === 'loading';
}

/** The failures a fresh walk leaves when it settles on rung `to` in `room` from rung `from`: walking down, every rung it
 *  left failed in this room; climbing, or standing, its one climb past `to` failed in this room. */
function walkFailures(from: number, to: number, room: number): Map<number, number> {
  const failed = new Map<number, number>();
  if (from < to) {
    for (let rung = from; rung < to; rung += 1) failed.set(rung, room);
  } else if (to > 0) {
    failed.set(to - 1, room);
  }
  return failed;
}

/** Where a source settled in one room: the rung, how many visits' walks have agreed on it (two is enough), and the
 *  visit that last agreed, so one visit's many readings count once. */
interface Settled { drops: number; agreed: number; visit: number }

/** Run `next` in a task after the frame being drawn now is painted (a posted message runs after the frame's rendering,
 *  never inside it). The message is not null: React's scheduler posts null, and a reader holding those posts (the press
 *  frame test's pictures) must not take this one for one of them. */
function afterPaint(next: () => void): void {
  if (typeof MessageChannel !== 'function') {
    setTimeout(next, 0);
    return;
  }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    next();
  };
  channel.port2.postMessage('band');
}

/**
 * The measured ladder for one band.
 *
 * `order` is a module constant on both call sites, so its identity is stable
 * and the effect below runs once per mount rather than once per render.
 */
export function useBandLadder<Unit extends string>(
  order: readonly Unit[],
): BandLadder<Unit> {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [drops, setDrops] = useState(0);
  /* The width that failed at each rung the band left, kept so climbing back
   * needs more room than the rung below actually failed in. */
  const failedAt = useRef(new Map<number, number>());
  const max = order.length;
  /* Where each source settles, by source and then by room (`SETTLED_MAX` above), the source the row draws now, and
   * which visit of a source this is (one more at every source change). */
  const settled = useRef(new Map<string, Map<number, Settled>>());
  const source = useRef<string | null>(null);
  const visit = useRef(0);
  /* A source settled before is back on the row: its room is read, and its rung decided, on the row's next notice. */
  const returning = useRef(false);
  /* A rung drawn inside a notice and not yet painted: the row is measured again in the task after that paint. */
  const painting = useRef(false);
  const watching = useRef<ResizeObserver | null>(null);
  /* The number of the newest reading of the row (see `remeasure`): a step queued with an older one does nothing. */
  const readings = useRef(0);
  /* The rung as committed, so a notice that moves nothing renders nothing. */
  const shown = useRef(0);
  useLayoutEffect(() => { shown.current = drops; });

  /** Let go of where a source settles in one room: the band moved off it when it was checked. */
  const forget = useCallback((from: string, room: number): void => {
    settled.current.get(from)?.delete(room);
  }, []);

  /** One step of the walk from `held` for one reading of the row, with its records: a rung left is written against the
   *  room it failed in, and a rung that holds with the rung above it failed in this room or a wider one is where a
   *  fresh walk of this source settles in this room, agreed once more when another visit's walk settles there (see
   *  above). */
  const step = useCallback((held: number, measure: { room: number; content: number }): number => {
    const next = nextBandDrops(held, measure, failedAt.current, max);
    if (next > held) failedAt.current.set(held, measure.room);
    const from = source.current;
    if (next === held && from !== null && measure.room >= 1 && !facesLoading()
      && (held === 0 || (failedAt.current.get(held - 1) ?? -1) >= measure.room)) {
      const all = settled.current;
      const rooms = all.get(from) ?? new Map<number, Settled>();
      all.delete(from);
      const was = rooms.get(measure.room);
      rooms.delete(measure.room);
      const now = visit.current;
      let agreed = 1;
      if (was !== undefined && was.drops === held) agreed = was.visit === now ? was.agreed : Math.min(2, was.agreed + 1);
      rooms.set(measure.room, { drops: held, agreed, visit: now });
      while (rooms.size > SETTLED_ROOMS_MAX) rooms.delete(rooms.keys().next().value as number);
      all.set(from, rooms);
      while (all.size > SETTLED_MAX) all.delete(all.keys().next().value as string);
    }
    return next;
  }, [max]);

  const remeasure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    /* The row's notice decides a returning source, and the task after a notice's paint measures it: not before. */
    if (returning.current || painting.current) return;
    const measure = { room: row.clientWidth, content: row.scrollWidth };
    /* ONLY THE NEWEST READING STEPS. React runs this step later, after any other queued before it, against the rung as
     * it then stands. Two readings taken at one rung, the press's own (of the room before the lane's stage narrowed)
     * and the notice's (of the room after), ran one after the other in one render: the first climbed a rung on a room
     * that was gone, the second dropped it back, the rung came out where it started, nothing was drawn, and nothing
     * read the row again, so the band stood overflowing on the other lane's rung for good and never settled (WebKit at
     * 1x, where the two land in one render most often: the marketing lane at 900 px on rung 7 with 545 px in 234,
     * tests/bandRungFramesEngines.test.ts). A reading a newer one has replaced is about a row that is gone, so its
     * step stands still and the newest steps from the rung as it stands; any rung that moves is drawn, and the dock
     * reads the row again after it, so the walk goes on until the row fits. */
    readings.current += 1;
    const mine = readings.current;
    setDrops((held) => (readings.current === mine ? step(held, measure) : held));
  }, [step]);

  /* THE CHECK IN THE TASK AFTER A PAINT: the row measured as it stands, and the walk going on from there as the base's
   * did. A rung put back by a notice that the band moves off here, in the room it was put back in, was a wrong record:
   * it is let go. */
  const confirm = useCallback((put: { from: string; room: number } | null): void => {
    const row = rowRef.current;
    if (!row) return;
    const measure = { room: row.clientWidth, content: row.scrollWidth };
    /* This reading replaces any a queued step still holds (see `remeasure`). */
    readings.current += 1;
    const held = shown.current;
    const next = step(held, measure);
    if (next === held) return;
    if (put !== null && put.room === measure.room) forget(put.from, put.room);
    setDrops(next);
  }, [step, forget]);

  /* THE WALK, FINISHED BEFORE THE PAINT: from where the notice read the row, each step drawn at once (`flushSync`) and
   * the row read again, until it holds. The base walked these same steps in the tasks after a press and often finished
   * them before its first paint; one step a frame from the notice painted rungs the base never showed (the check's
   * probe on 43124f9b: the mobile lane back at 900 px drew `2 2 0` where the base drew `0 0 0`). Each read after the
   * first comes after a step's render, so it lays the band out again from script, only on a press whose rung moves.
   * The dock's own measurements are held while it runs (their renders are this walk's). */
  const walkNow = useCallback((from: number, first: { room: number; content: number }): void => {
    const row = rowRef.current;
    if (!row) return;
    let held = from;
    let reading = first;
    /* These readings replace any a queued step still holds (see `remeasure`). */
    readings.current += 1;
    painting.current = true;
    try {
      for (let i = 0; i <= 2 * max + 2; i += 1) {
        const next = step(held, reading);
        if (next === held) break;
        flushSync(() => { setDrops(next); });
        held = next;
        reading = { room: row.clientWidth, content: row.scrollWidth };
      }
    } finally {
      painting.current = false;
    }
  }, [max, step]);

  /* THE ROW'S NOTICE: after its frame's layout, before that frame's paint. For a returning source, its room is read
   * here and its rung decided (see above); any other notice is a resize, measured as it always was. */
  const noticed = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    if (!returning.current) {
      remeasure();
      return;
    }
    returning.current = false;
    /* Laid out by now: neither read forces anything. This reading replaces any a queued step still holds (see
     * `remeasure`). */
    const measure = { room: row.clientWidth, content: row.scrollWidth };
    readings.current += 1;
    const from = source.current;
    const record = from === null ? undefined : settled.current.get(from)?.get(measure.room);
    /* Put back only where two visits' walks agreed; until then the source walks from here as the base's did. */
    const kept = record !== undefined && record.agreed >= 2 ? record.drops : undefined;
    const held = shown.current;
    if (from === null || kept === undefined) {
      walkNow(held, measure);
      return;
    }
    failedAt.current = walkFailures(held, kept, measure.room);
    if (kept === held) {
      /* The notice's own reading moves the band off its record: let it go, and walk as the base would. */
      if (step(held, measure) !== held) {
        forget(from, measure.room);
        failedAt.current.clear();
        walkNow(held, measure);
      }
      return;
    }
    const put = { from, room: measure.room };
    painting.current = true;
    try {
      flushSync(() => { setDrops(kept); });
    } finally {
      afterPaint(() => {
        painting.current = false;
        confirm(put);
      });
    }
  }, [remeasure, step, forget, confirm, walkNow]);

  /* THE RECORD IS ABOUT A ROW, AND THE ROW JUST CHANGED. Nothing is guessed
   * here: the failures are dropped and the band is measured, so the next climb
   * is decided by what is on the row NOW. It moves at most one rung per call,
   * exactly as a resize does, and the caller's own remeasure carries it the
   * rest of the way as the rung moves. A source this band has settled before
   * is the one case not measured here (see above): it is measured on the row's
   * next notice, where its room reads without forcing a layout. */
  const contentChanged = useCallback((next?: string) => {
    failedAt.current.clear();
    returning.current = false;
    source.current = next ?? null;
    visit.current += 1;
    const row = rowRef.current;
    const watch = watching.current;
    if (next === undefined || row === null || watch === null || !settled.current.has(next)) {
      remeasure();
      return;
    }
    returning.current = true;
    /* Observed afresh, the row is noticed once its frame is laid out, and that notice decides. */
    watch.unobserve(row);
    watch.observe(row);
    /* A row with no size is never noticed: then it is measured in the task after the next frame, as at once. */
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => afterPaint(() => {
        if (!returning.current) return;
        returning.current = false;
        remeasure();
      }));
    }
  }, [remeasure]);

  useEffect(() => {
    const row = rowRef.current;
    if (row === null || typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(() => noticed());
    watch.observe(row);
    watching.current = watch;
    return () => {
      watch.disconnect();
      if (watching.current === watch) watching.current = null;
    };
  }, [noticed]);

  return { rowRef, drops, units: unitsAt(drops, order), remeasure, contentChanged };
}
