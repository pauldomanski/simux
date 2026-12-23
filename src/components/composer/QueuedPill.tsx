

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  composerActions, sweepLaneQueues, useQueuedMessages, type QueuedMessage,
} from '../../lib/queuedMessages';
import {
  holdWaitingReply, releaseWaitingReply, waitingReplyState,
} from '../../lib/replyRetry';
import { cancelWaiting, saveWaitingEdit, sendWaitingNow } from '../../lib/queuedReplyActions';
import { reportNotice } from '../../lib/alert';
import { seatForAddress } from '../../lib/laneMap';
import { macZone, zoneLabel, zoneOffsetMinutes } from '../../lib/macClock';
import { useStore } from '../../store/useStore';
import { laneNamer, useLaneNames, type LaneNamer } from '../../lib/laneNames';
import { useTip } from '../../lib/tips';
import type { Project } from '../../types/estate';
import Plate from '../avatar/Plate';
import css from './QueuedPill.module.css';

/** How often the sheet re-reads while anything is listed. */
export const QUEUED_AGE_TICK_MS = 1_000;

/** The sheet's title (QUEUE.md section 3). */
export const SHEET_TITLE = 'Messages on their way';
/** The sheet's footer sentence (QUEUE.md section 3). */
export const SHEET_FOOT = 'Waiting messages go in by themselves. SIMUX checks that each one arrived.';
/** The status line of a row that is sent and being checked. */
export const CHECKING_SENTENCE = 'Sent. Checking that it arrived.';
/** The status line of a row nothing proved. */
export const NEEDS_LOOK_SENTENCE = 'SIMUX could not confirm it arrived. Send again to retry, or remove it.';

/** How many of the listed messages still wait (checking counts: it is still
 *  on its way) and how many need his look. A delivered row counts in neither. */
export function queueCounts(messages: readonly QueuedMessage[]): { waiting: number; needs: number } {
  let waiting = 0;
  let needs = 0;
  for (const m of messages) {
    if (m.status === 'needs-look') needs += 1;
    else if (m.status !== 'delivered') waiting += 1;
  }
  return { waiting, needs };
}

/** The count in words, joined by `join`: "1 waiting, 4 need a look", with
 *  "1 needs a look" for one, and "All delivered" when nothing is left. */
export function countWords(messages: readonly QueuedMessage[], join = ', '): string {
  const { waiting, needs } = queueCounts(messages);
  const parts = [
    waiting > 0 ? `${waiting} waiting` : '',
    needs > 0 ? `${needs} ${needs === 1 ? 'needs' : 'need'} a look` : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(join) : 'All delivered';
}

/** The sheet's count line. */
export function countLine(messages: readonly QueuedMessage[]): string {
  return countWords(messages, ', ');
}

/** The pill's words, the count line's own: "1 waiting · 4 need a look". */
export function pillWord(messages: readonly QueuedMessage[]): string {
  return countWords(messages, ' · ');
}

/** The bar's one word: "1 needs a look", "2 need a look", and null while
 *  nothing needs his look, when the bar draws nothing for the queue. */
export function barWord(messages: readonly QueuedMessage[]): string | null {
  const { needs } = queueCounts(messages);
  return needs > 0 ? `${needs} ${needs === 1 ? 'needs' : 'need'} a look` : null;
}

/** Whether anything listed is still on its way or needs a look: the palette
 *  offers "Waiting messages" only then. */
export function anythingWaits(messages: readonly QueuedMessage[]): boolean {
  const { waiting, needs } = queueCounts(messages);
  return waiting + needs > 0;
}

/* THE SHEET'S OTHER DOOR. A mounted QueuedPill registers how to open its
 * sheet; the palette asks whether one is mounted before it offers the row, so
 * the row never opens nothing. A bar with nothing listed refuses: an open
 * sheet that draws nothing would still hold Escape and open by itself on the
 * next send. */
const sheetOpeners = new Set<() => boolean>();

/** Open the sheet of the mounted bar; false when no bar is mounted or
 *  nothing is listed. */
export function openQueuedSheet(): boolean {
  const open = sheetOpeners.values().next().value as (() => boolean) | undefined;
  return open ? open() : false;
}

/** Whether a bar that can open the sheet is mounted. */
export function queuedSheetReachable(): boolean {
  return sheetOpeners.size > 0;
}

/** "1 image", "2 images". */
export function picturesWord(n: number): string {
  return `${n} ${n === 1 ? 'image' : 'images'}`;
}

/** "1 file", "2 files". */
export function filesWord(n: number): string {
  return `${n} ${n === 1 ? 'file' : 'files'}`;
}

/** "Arrived at 12:46 (SAST).", in `zone`'s wall clock, never Z or UTC. */
export function arrivedSentence(at: number, zone = macZone()): string {
  const offset = zoneOffsetMinutes(zone, at) ?? 0;
  const wall = new Date(at + offset * 60_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `Arrived at ${two(wall.getUTCHours())}:${two(wall.getUTCMinutes())} (${zoneLabel(zone, at)}).`;
}

/** The status line's one sentence for a row. A reply's waiting reason is read
 *  live from its outbox (`replyWhy`), because a reply waits for more reasons
 *  than a busy lane. */
export function statusSentence(m: QueuedMessage, replyWhy?: string, zone?: string, namer: LaneNamer = laneNamer()): string {
  switch (m.status) {
    case 'checking': return CHECKING_SENTENCE;
    case 'delivered': return arrivedSentence(m.deliveredAt ?? Date.now(), zone);
    case 'needs-look': return NEEDS_LOOK_SENTENCE;
    default:
      return replyWhy || `Waiting for ${namer.words(m.lane, m.lane, m.host)} to finish its current step. It goes in by itself.`;
  }
}

/** One lane's head and its messages. */
export interface QueuedGroup {
  key: string;
  lane: string;
  host: string;
  /** The seat's id, for its own mark, when DMUX knows the seat. */
  seat: string | null;
  /** The project chip: the project's name, else the machine's. */
  chip: string;
  messages: QueuedMessage[];
}

/** The rows grouped by lane, each lane where its oldest message falls. */
export function groupByLane(messages: readonly QueuedMessage[], projects: readonly Project[]): QueuedGroup[] {
  const groups = new Map<string, QueuedGroup>();
  for (const m of messages) {
    const key = `${m.machine}\u0000${m.host}\u0000${m.lane}`;
    let group = groups.get(key);
    if (!group) {
      const seat = seatForAddress(projects, { host: m.host, lane: m.lane });
      const project = seat ? projects.find((p) => p.agents.some((a) => a.id === seat.id)) : undefined;
      group = { key, lane: m.lane, host: m.host, seat: seat?.id ?? null, chip: project?.name ?? m.machine, messages: [] };
      groups.set(key, group);
    }
    group.messages.push(m);
  }
  return [...groups.values()];
}

/** A text that may run past two lines where nothing can be measured. */
function longByCount(text: string): boolean {
  return text.split('\n').length > 2 || text.length > 160;
}

/**
 * WHOLE ROWS ONLY (QUEUE.md section 3): the list's visible height ends on a
 * row's own bottom, so the sheet's edge and its footer never cut one; the rest
 * scrolls. Self contained (it reads nothing but the page it runs in), so the
 * Chromium case runs this very function over the drawn sheet.
 */
export function fitQueuedSheet(panel: HTMLElement): void {
  const list = panel.querySelector<HTMLElement>('[data-queued-scroll]');
  if (!list) return;
  const scrolled = list.scrollTop;
  list.style.maxHeight = '';
  const panelBox = panel.getBoundingClientRect();
  const listBox = list.getBoundingClientRect();
  const styles = getComputedStyle(panel);
  const cap = parseFloat(styles.maxHeight);
  const own = parseFloat(getComputedStyle(list).maxHeight);
  const panelRoom = (Number.isFinite(cap) ? cap : window.innerHeight) - (panelBox.height - listBox.height);
  const room = Number.isFinite(own) ? Math.min(own, panelRoom) : panelRoom;
  if (list.scrollHeight <= room + 0.5) return;
  /* Offsets from the list's top at a scroll of zero. A row's own bottom is the
   * line: the list's bottom padding shows only at the end of the list, so any
   * of it counted here would show the top of the next row instead. */
  const top = listBox.top - list.scrollTop;
  let fit = 0;
  for (const row of Array.from(list.querySelectorAll<HTMLElement>('[data-queued-row]'))) {
    const bottom = row.getBoundingClientRect().bottom - top;
    if (bottom > room + 0.5) break;
    fit = bottom;
  }
  list.style.maxHeight = `${Math.max(0, Math.floor(fit > 0 ? fit : room))}px`;
  list.scrollTop = scrolled;
}

interface Editing { id: string; attemptId: string; lane: string; host: string; text: string }

export default function QueuedPill({ pillClassName }: { pillClassName?: string }): JSX.Element | null {
  const messages = useQueuedMessages();
  const projects = useStore((s) => s.projects);
  const tip = useTip();
  const namer = useLaneNames();
  /* A lane as the sheet's sentences name it: its locked name (and its project where the name is not unique), else the
   * address. The address itself still goes to every act. */
  const laneWords = (lane: string, host: string): string => namer.words(lane, lane, host);
  const count = messages.length;
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  const [place, setPlace] = useState<{ right: number; bottom: number } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [long, setLong] = useState<ReadonlySet<string>>(() => new Set());
  /* A row's own note (what Send now or a save answered) stands only while the
   * lane still reads as it did when the note was written: `live` is the row's
   * live reason at that moment. Once the lane moves on the live reason shows
   * again, so the row never says "busy" beside a Send now that is offered. */
  const [rowNotes, setRowNotes] = useState<Record<string, { text: string; live: string }>>({});
  const [sending, setSending] = useState<string | null>(null);
  const pillRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const editRef = useRef<Editing | null>(null);
  editRef.current = editing;

  const countRef = useRef(count);
  countRef.current = count;
  useEffect(() => {
    const opener = (): boolean => {
      if (countRef.current === 0) return false;
      setOpen(true);
      return true;
    };
    sheetOpeners.add(opener);
    return () => { sheetOpeners.delete(opener); };
  }, []);

  /* The sheet re-reads while something is listed; the timer goes with the
   * last one. The tick also re-reads why each reply waits, off the lane's
   * live scan. */
  useEffect(() => {
    if (count === 0) return undefined;
    const timer = setInterval(() => { setTick((n) => n + 1); sweepLaneQueues(); }, QUEUED_AGE_TICK_MS);
    return () => clearInterval(timer);
  }, [count === 0]); // eslint-disable-line react-hooks/exhaustive-deps

  /* THE EDITED REPLY LEFT THE LIST while he was editing it: its hold ran out
   * and it landed, or it went another way. Nothing of his edit was applied. */
  useEffect(() => {
    if (!editing || messages.some((m) => m.id === editing.id)) return;
    reportNotice('No longer waiting.', `Your reply to ${laneWords(editing.lane, editing.host)} left the queue before the edit was saved. Nothing was changed.`);
    setEditing(null);
  }, [messages, editing]);

  useEffect(() => { if (count === 0) { setOpen(false); setConfirming(null); } }, [count]);

  /* A closed list or an unmounted pill never keeps a reply held. */
  useEffect(() => {
    if (open) return undefined;
    const held = editRef.current;
    if (held) { releaseWaitingReply(held.attemptId); setEditing(null); }
    setConfirming(null);
    setRowNotes({});
    setExpanded(new Set());
    return undefined;
  }, [open]);
  useEffect(() => () => {
    const held = editRef.current;
    if (held) releaseWaitingReply(held.attemptId);
  }, []);

  /* Above the word when it draws, else above the bar's right end (the
   * permission control, or the bar itself), so a sheet the palette opened
   * stands where the word would. */
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = pillRef.current
      ?? document.querySelector<HTMLElement>('[data-dock-door="perm"]')
      ?? document.querySelector<HTMLElement>('footer');
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    setPlace({
      right: Math.max(8, window.innerWidth - rect.right),
      bottom: Math.max(8, window.innerHeight - rect.top + 6),
    });
  }, [open]);

  /* Which texts run past their two lines, measured where a layout exists and
   * counted where none does; then the list is fitted to whole rows. */
  useLayoutEffect(() => {
    const panel = listRef.current;
    if (!open || !panel) return;
    const next = new Set<string>();
    panel.querySelectorAll<HTMLElement>('[data-queued-text]').forEach((el) => {
      const id = el.closest<HTMLElement>('[data-queued-id]')?.dataset.queuedId;
      if (!id) return;
      const measured = el.clientHeight > 0;
      const over = expanded.has(id)
        ? long.has(id)
        : measured ? el.scrollHeight > el.clientHeight + 1 : longByCount(el.textContent ?? '');
      if (over) next.add(id);
    });
    if (next.size !== long.size || [...next].some((id) => !long.has(id))) setLong(next);
    fitQueuedSheet(panel);
  });

  useEffect(() => {
    if (!open) return undefined;
    const refit = () => { if (listRef.current) fitQueuedSheet(listRef.current); };
    window.addEventListener('resize', refit);
    return () => window.removeEventListener('resize', refit);
  }, [open]);

  /* The keyboard follows the list in: the first control takes focus. */
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>('button, textarea')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      const held = editRef.current;
      if (held) {
        releaseWaitingReply(held.attemptId);
        setEditing(null);
        return;
      }
      setOpen(false);
      pillRef.current?.focus();
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && (pillRef.current?.contains(target) || listRef.current?.contains(target))) return;
      if (editRef.current) return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown, true);
    };
  }, [open]);

  if (count === 0) return null;
  const word = barWord(messages);
  const line = countLine(messages);
  const { needs } = queueCounts(messages);
  const label = `${line}. ${count === 1 ? 'Show it.' : 'Show them.'}`;
  const groups = groupByLane(messages, projects);

  const liveWhy = (m: QueuedMessage): string => (m.attemptId ? waitingReplyState(m.attemptId).why : '');
  const note = (m: QueuedMessage, text: string | null) => setRowNotes((all) => {
    const next = { ...all };
    if (text) next[m.id] = { text, live: liveWhy(m) }; else delete next[m.id];
    return next;
  });
  const startEdit = (m: QueuedMessage) => {
    if (!m.attemptId || editing) return;
    if (!holdWaitingReply(m.attemptId)) {
      reportNotice('Already going in.', `Your reply is being typed into ${laneWords(m.lane, m.host)}, so it cannot be edited now.`);
      return;
    }
    setConfirming(null);
    note(m, null);
    setEditing({ id: m.id, attemptId: m.attemptId, lane: m.lane, host: m.host, text: m.text });
  };
  const saveEdit = () => {
    if (!editing) return;
    if (saveWaitingEdit(editing.attemptId, editing.lane, editing.text, editing.host) === 'done') { setEditing(null); return; }
    const row = messages.find((m) => m.id === editing.id);
    if (row) note(row, 'A reply needs some words. Remove it instead to take it back.');
  };
  const discardEdit = () => {
    if (!editing) return;
    releaseWaitingReply(editing.attemptId);
    setEditing(null);
  };
  const sendNow = (m: QueuedMessage) => {
    if (!m.attemptId || sending) return;
    setSending(m.id);
    void sendWaitingNow(m.attemptId, m.lane, m.host).then((why) => {
      note(m, why);
    }).finally(() => setSending(null));
  };
  const cancel = (m: QueuedMessage) => {
    if (!m.attemptId) return;
    void cancelWaiting(m.attemptId, m.host, m.lane);
    setConfirming(null);
  };
  const toggle = (id: string) => setExpanded((all) => {
    const next = new Set(all);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const row = (m: QueuedMessage) => {
    const reply = m.source === 'reply' && !!m.attemptId;
    const state = reply ? waitingReplyState(m.attemptId!) : null;
    const replyWhy = reply && m.status === 'waiting' ? state!.why : undefined;
    const sentence = statusSentence(m, replyWhy, undefined, namer);
    const choices = !reply ? composerActions(m.id) : null;
    const isEditing = editing?.id === m.id;
    const isConfirming = confirming === m.id;
    const held = rowNotes[m.id];
    const rowNote = held && (!reply || held.live === sentence) ? held.text : undefined;
    const open$ = expanded.has(m.id);
    const pictures = m.images.length;
    return (
      <li
        key={m.id}
        className={css.row}
        data-queued-id={m.id}
        data-queued-row={m.source}
        data-queued-status={m.status}
        data-queued-failed={m.failed}
        data-queued-attempt={m.attemptId}
      >
        {m.headline ? (
          <div className={css.note} data-queued-note="" data-tip={tip(m.headline)}>
            Answers “{m.headline}”
          </div>
        ) : null}
        {isEditing ? (
          <textarea
            className={css.editor}
            data-queued-editor=""
            aria-label={`Edit your reply to ${laneWords(m.lane, m.host)}`}
            value={editing.text}
            rows={4}
            autoFocus
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); saveEdit(); }
            }}
          />
        ) : m.text ? (
          <p className={open$ ? css.textAll : css.text} data-queued-text="">{m.text}</p>
        ) : null}
        {!isEditing && m.text && (long.has(m.id) || open$) ? (
          <button type="button" className={css.more} data-queued-more="" aria-expanded={open$} onClick={() => toggle(m.id)}>
            {open$ ? 'Show less' : 'Show all'}
          </button>
        ) : null}
        {pictures > 0 || m.files > 0 ? (
          <div className={css.attach} data-queued-attachments="">
            {m.images.slice(0, 3).map((image, i) => (image.src
              ? <img key={i} className={css.thumb} src={image.src} alt="" draggable={false} />
              : <span key={i} className={`${css.thumb} ${css.thumbBlank}`} aria-hidden="true" />))}
            <span className={css.attachWords}>
              {[pictures > 0 ? picturesWord(pictures) : '', m.files > 0 ? filesWord(m.files) : '']
                .filter(Boolean).join(', ')}
            </span>
          </div>
        ) : null}
        <p className={css.status} data-queued-why="" data-tone={m.status}>
          <span className={css.dot} aria-hidden="true" />
          <span className={css.statusWords}>{rowNote ?? sentence}</span>
        </p>
        {reply && isConfirming ? (
          <div className={css.actions} data-queued-confirm="">
            <span className={css.ask}>
              {state?.gone
                ? 'Remove this reply? Its words go to your clipboard.'
                : `Remove this reply? Its words go back to ${laneWords(m.lane, m.host)}'s message field.`}
            </span>
            <button type="button" className={css.act} data-queued-act="confirm-remove" onClick={() => cancel(m)}>
              Remove reply
            </button>
            <button type="button" className={css.act} data-queued-act="keep" onClick={() => setConfirming(null)}>
              Keep it
            </button>
          </div>
        ) : reply && isEditing ? (
          <div className={css.actions}>
            <button type="button" className={css.act} data-queued-act="save" onClick={saveEdit}>
              Save
            </button>
            <button type="button" className={css.act} data-queued-act="discard" onClick={discardEdit}>
              Discard edit
            </button>
          </div>
        ) : reply && !m.delivering ? (
          <div className={css.actions}>
            <button
              type="button"
              className={css.act}
              data-queued-act="edit"
              disabled={editing !== null}
              onClick={() => startEdit(m)}
            >
              Edit
            </button>
            <button
              type="button"
              className={css.act}
              data-queued-act="send-now"
              disabled={!state!.ready || sending !== null || editing !== null}
              data-tip={tip(state!.ready ? `Send it to ${laneWords(m.lane, m.host)} now` : state!.why)}
              onClick={() => sendNow(m)}
            >
              {sending === m.id ? 'Sending' : 'Send now'}
            </button>
            <button
              type="button"
              className={css.act}
              data-queued-act="remove"
              disabled={editing !== null}
              onClick={() => { setConfirming(m.id); note(m, null); }}
            >
              Remove
            </button>
          </div>
        ) : choices && m.status === 'needs-look' ? (
          <div className={css.actions}>
            <button
              type="button"
              className={`${css.act} ${css.actMain}`}
              data-queued-act="send-again"
              data-tip={tip(`Clear its words out of ${laneWords(m.lane, m.host)}'s box and send it once.`)}
              onClick={() => choices.retry()}
            >
              Send again
            </button>
            <button
              type="button"
              className={css.act}
              data-queued-act="remove"
              data-tip={tip('Take it off this list. Nothing more is sent, and its words return to the message box.')}
              onClick={() => choices.cancel()}
            >
              Remove
            </button>
          </div>
        ) : choices && m.status === 'waiting' ? (
          <div className={css.actions}>
            <button
              type="button"
              className={css.act}
              data-queued-act="remove"
              data-tip={tip('Take it back. Its words return to the message box.')}
              onClick={() => choices.cancel()}
            >
              Remove
            </button>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <>
      {word !== null ? (
        <button
          ref={pillRef}
          type="button"
          className={pillClassName}
          data-dock-door="queued"
          data-queued-count={String(count)}
          data-queued-failed={String(needs)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={label}
          onClick={() => setOpen((v) => !v)}
        >
          <span>{word}</span>
        </button>
      ) : null}
      {open ? createPortal(
        <div
          ref={listRef}
          role="dialog"
          aria-label={SHEET_TITLE}
          className={css.panel}
          data-queued-list=""
          style={place ? {
            right: place.right, bottom: place.bottom, maxHeight: Math.max(160, window.innerHeight - place.bottom - 8),
          } : undefined}
        >
          <div className={css.head}>
            <div className={css.title} data-queued-title="">{SHEET_TITLE}</div>
            <div className={css.count} data-queued-count-line="">{line}</div>
          </div>
          <ul className={css.list} data-queued-scroll="">
            {groups.map((group) => (
              <li key={group.key} className={css.group} data-queued-group="">
                <div className={css.laneHead} data-queued-lane-head="">
                  <span className={css.face} aria-hidden="true">
                    {group.seat
                      ? <Plate kind="agent" id={group.seat} size={20} />
                      : <Plate kind="lane" id={group.lane} size={20} />}
                  </span>
                  <span className={css.lane} data-queued-lane={group.lane}>{laneWords(group.lane, group.host)}</span>
                  <span className={css.chip} data-queued-project="">{group.chip}</span>
                </div>
                <ul className={css.messages}>
                  {group.messages.map(row)}
                </ul>
              </li>
            ))}
          </ul>
          <p className={css.foot} data-queued-foot="">{SHEET_FOOT}</p>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
