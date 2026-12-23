

import { reportNotice } from './alert';
import { seatForAddress } from './laneMap';
import { projectHost } from './lanes';
import { writeClipboard } from './pasteboard';
import { laneNamer } from './laneNames';
import { isImagePath } from './pastedPill';
import { dockAttachRoute, type DockFile, type DockPasted } from './dockDraft';
import {
  cancelWaitingReply, editWaitingReply, flushReplyOutbox, laneGoneWhy, sendWaitingReplyNow, waitingReplies,
} from './replyRetry';
import { useStore } from '../store/useStore';
import { paneHasComposer, paneKind, paneTerminalTarget, type Pane, type Session } from '../types/estate';

/** The pane the dock types into for this seat's lane, if any. */
function laneDraftPane(sessions: Readonly<Record<string, Session>>, seatId: string): Pane | undefined {
  const session = sessions[seatId];
  const tab = session?.tabs[session.active];
  const focused = tab?.panes[tab.focus];
  if (focused && paneKind(focused) === 'terminal') return focused;
  const panes = (session?.tabs ?? []).flatMap((t) => t.panes);
  return panes.find((p) => paneHasComposer(p) && p.label === 'MAIN') ?? panes.find((p) => paneHasComposer(p));
}

/** The draft key the dock uses for this seat's lane. */
export function laneDraftKey(sessions: Readonly<Record<string, Session>>, seatId: string): string {
  return laneDraftPane(sessions, seatId)?.id ?? `unseated:${seatId}`;
}

/** A picture line as a reply carries it: an absolute image path, alone on its
 *  line, with the one trailing space lib/pastedPill writes. */
const PICTURE_LINE = /^(\/\S+) ?$/;
/** Any other attachment line: one path, with that trailing space. */
const FILE_LINE = /^(\S*\/\S*) $/;

 
export function splitAttachmentLines(text: string): { words: string; pictures: string[]; files: string[] } {
  const lines = text.split('\n');
  let cut = lines.length;
  while (cut > 0) {
    const line = lines[cut - 1];
    const picture = PICTURE_LINE.exec(line);
    if (picture && isImagePath(picture[1])) { cut -= 1; continue; }
    if (FILE_LINE.test(line)) { cut -= 1; continue; }
    break;
  }
  const tail = lines.slice(cut).map((line) => line.replace(/ $/, ''));
  return {
    words: lines.slice(0, cut).join('\n').trim(),
    pictures: tail.filter((path) => isImagePath(path)),
    files: tail.filter((path) => !isImagePath(path)),
  };
}

let restoredSerial = 0;
/** Ids for restored pills. Negative, so they never meet the dock's own. */
function restoredId(): number { restoredSerial -= 1; return restoredSerial; }

/** Put words into a lane's message field, after anything already there, and
 *  its pictures and files back beside them as the field's own pills. */
function returnToDraft(host: string, lane: string, text: string): boolean {
  const s = useStore.getState();
  const seat = seatForAddress(s.projects, { host, lane });
  if (!seat) return false;
  const project = s.projects.find((p) => p.agents.some((a) => a.id === seat.id));
  const pane = laneDraftPane(s.sessions, seat.id);
  const key = pane?.id ?? `unseated:${seat.id}`;
  const split = splitAttachmentLines(text);
  const route = project && pane
    ? dockAttachRoute(projectHost(project), seat.workspace, paneTerminalTarget(pane) !== 'mac')
    : null;
  const held = s.composerAttachments[key];
  /* Inbox replies carry paths on the lane's host, so only a remote route can
   * take them, and never over a draft that holds another route's pictures. */
  const asPills = route !== null && route.endsWith('\u0000remote')
    && (split.pictures.length + split.files.length) > 0
    && (!held || held.route === route);
  const words = asPills ? split.words : text;
  if (asPills) {
    const pasted: DockPasted[] = split.pictures.map((path) => ({
      id: restoredId(), path, url: null, name: path.slice(path.lastIndexOf('/') + 1), state: 'uploaded' }));
    const files: DockFile[] = split.files.map((path) => ({
      id: restoredId(), name: path.slice(path.lastIndexOf('/') + 1), image: false,
      state: 'uploaded', remotePath: path, failure: null }));
    if (pasted.length) s.changeComposerAttachments(key, route!, 'pasted', (list) => [...list, ...pasted]);
    if (files.length) s.changeComposerAttachments(key, route!, 'files', (list) => [...list, ...files]);
  }
  if (words !== '') s.setComposerDraft(key, (was) => (was.trim() === '' ? words : `${was}\n\n${words}`));
  return true;
}

export type ActOutcome = 'done' | 'kept';

/** A lane as these notices name it: its locked name (with its project where the name is not unique), else the
 *  address. The address still goes to every act. */
function laneWords(lane: string, host?: string): string {
  return laneNamer().words(lane, lane, host);
}

/** Save an edit. The notice says what happened when it was not the edit. */
export function saveWaitingEdit(attemptId: string, lane: string, text: string, host?: string): ActOutcome {
  const out = editWaitingReply(attemptId, text);
  switch (out.kind) {
    case 'changed': void flushReplyOutbox(); return 'done';
    case 'empty': return 'kept';
    case 'landed':
      reportNotice('Already sent.', `Your reply reached ${laneWords(lane, host)} before the edit. Nothing was changed.`);
      return 'done';
    case 'delivering':
      reportNotice('Already going in.', `Your reply was being typed into ${laneWords(lane, host)}, so nothing was changed.`);
      return 'done';
    case 'gone':
      reportNotice('No longer waiting.', 'That reply is not in the queue any more. Nothing was changed.');
      return 'done';
  }
}

/** Cancel a waiting reply and hand its words back: to the lane's draft, or
 *  to the clipboard when the lane is gone from DMUX. */
export async function cancelWaiting(attemptId: string, host: string, lane: string): Promise<ActOutcome> {
  const gone = laneGoneWhy(host, lane);
  if (gone) return cancelGone(attemptId, lane, gone, host);
  const s = useStore.getState();
  if (!seatForAddress(s.projects, { host, lane })) {
    reportNotice('Not cancelled.', `${laneWords(lane, host)} is not set up in SIMUX, so its words would have nowhere to go.`);
    return 'kept';
  }
  const out = cancelWaitingReply(attemptId);
  if (out.kind === 'cancelled') {
    returnToDraft(out.host, out.lane, out.text);
    void flushReplyOutbox();
    reportNotice('Reply cancelled.', `Your words are back in ${laneWords(out.lane, out.host)}'s message field.`);
    return 'done';
  }
  return raceNotice(out, lane, host);
}

/** The words go on the clipboard first; only then does the reply leave. */
async function cancelGone(attemptId: string, lane: string, gone: string, host?: string): Promise<ActOutcome> {
  const waiting = waitingReplies().find((r) => r.attemptId === attemptId);
  if (!waiting) {
    reportNotice('No longer waiting.', 'That reply is not in the queue any more. Nothing was changed.');
    return 'done';
  }
  try {
    await writeClipboard(waiting.text);
  } catch {
    reportNotice('Not cancelled.', 'SIMUX could not copy your words to the clipboard, so the reply keeps waiting.');
    return 'kept';
  }
  const out = cancelWaitingReply(attemptId);
  if (out.kind === 'cancelled') {
    void flushReplyOutbox();
    reportNotice('Reply cancelled.', `${gone.replace(/, so this reply cannot be sent\.$/, '')}, so your words are on your clipboard.`);
    return 'done';
  }
  return raceNotice(out, lane, host);
}

function raceNotice(out: Exclude<ReturnType<typeof cancelWaitingReply>, { kind: 'cancelled' }>, lane: string, host?: string): ActOutcome {
  switch (out.kind) {
    case 'landed':
      reportNotice('Already sent.', `Your reply reached ${laneWords(lane, host)} before the cancel. Nothing was changed.`);
      return 'done';
    case 'delivering':
      reportNotice('Already going in.', `Your reply was being typed into ${laneWords(lane, host)}, so nothing was changed.`);
      return 'done';
    case 'gone':
      reportNotice('No longer waiting.', 'That reply is not in the queue any more. Nothing was changed.');
      return 'done';
  }
}

/** Send a waiting reply now, through the outbox's own gates. The answer is
 *  the sentence to show on its row when it still waits, else null. */
export async function sendWaitingNow(attemptId: string, lane: string, host?: string): Promise<string | null> {
  const out = await sendWaitingReplyNow(attemptId);
  switch (out.kind) {
    case 'waiting': return out.why;
    case 'landed':
      reportNotice('Sent.', `Your reply went in to ${laneWords(lane, host)}.`);
      return null;
    case 'delivering': return null;
    case 'gone': return null;
  }
}
