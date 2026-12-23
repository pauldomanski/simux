

import { answerDelivers, rowHeadText, type AnswerRowRead } from './answers';
import { rowTitle } from './inboxPanelLook';
import { browserProjectOf } from './browserPage';
import { browserTabPage, ownedBrowserTab } from './browserTabs';
import { browserDoorLinks, openLinkOnStage } from './laneStageDoor';
import { stageFold } from './laneStage';
import { browserNoteOf, keepBrowserNote, keepNotePlace, noteKey, notePlace, type NoteOf } from './notePlace';
import { routeWebLink } from './openTarget';
import { takeNoteOffStage } from './stageNote';
import { foldOf } from '../components/kinds/fold';

/** What the door needs of the store, read at the press. */
export interface FoldDoorStore {
  projects: Parameters<typeof browserProjectOf>[0];
  browserPages: Readonly<Record<string, { address?: string } | undefined>>;
  ensureBrowserPage: (projectId: string | null) => string | null;
  setBrowserAddress: (view: string, address: string) => void;
  markAnswerRead: (lane: string, file: string, host?: string) => void;
}

/** The web address a note hands him: its first `url` row, or any row whose door is a web address. */
export function noteAddress(row: AnswerRowRead): string | null {
  const head = rowHeadText(row);
  if (head === null) return null;
  for (const item of answerDelivers(head)) {
    const href = (item.href ?? '').trim();
    if (/^https?:\/\//i.test(href)) return href;
  }
  return null;
}

/** THE WEBSITE: the lane's own browser, on its stage, at the note's address or the page he walked to from it. True when
 *  the browser took it; false leaves the note to the stage's card. */
function openWebsite(row: AnswerRowRead, of: NoteOf, seat: string, store: () => FoldDoorStore): boolean {
  const address = noteAddress(row);
  if (address === null) return false;
  const origin = typeof window === 'undefined' ? undefined : window.location?.origin;
  const route = routeWebLink(address, { appOrigin: origin });
  if (route.kind !== 'tab' && route.kind !== 'stage') return false;
  const s = store();
  const project = browserProjectOf(s.projects, seat);
  const view = s.ensureBrowserPage(project);
  if (view === null) return false;
  const key = noteKey(of);
  const before = browserNoteOf(view);
  /* The note that had the browser keeps where he walked from it, before this note takes the view: the page of its own
   * tab, never the page of a link's tab that may stand shown now. */
  if (before !== undefined && before !== key) {
    const its = ownedBrowserTab(view, before);
    const walked = its === null ? '' : browserTabPage(view, its, store().browserPages[view]?.address ?? '');
    const [host = '', lane = '', file = ''] = before.split('\u0000');
    if (walked !== '') keepNotePlace({ host, lane, file }, { address: walked });
  }
  /* Its own tab, while he has it, is shown where he walked in it (the link door reads it by the note's key); without
   * one, its page opens as a new tab of its own, where he last walked from this note, else at its address. */
  const goTo = notePlace(of).address ?? route.url;
  const shown = openLinkOnStage(
    seat,
    { project, address: goTo, name: rowTitle(row), owner: key },
    {
      ensure: (id) => store().ensureBrowserPage(id),
      addressOf: (name) => store().browserPages[name]?.address ?? '',
      setAddress: (name, next) => store().setBrowserAddress(name, next),
      ...browserDoorLinks(),
    },
  );
  if (shown === null) return false;
  keepBrowserNote(view, key);
  /* One thing on the stage at a time: the browser stands there now, not the note it came from. */
  takeNoteOffStage(seat);
  return true;
}

/**
 * THE DOOR: open a listed note by its kind's fold where that is not the stage's note. True when it did (the note is then
 * marked read here); false hands the note back to the store's own path, which puts it on the stage. `seat` is the note's
 * lane's seat, already in front.
 */
export function foldDoor(row: AnswerRowRead, of: NoteOf, seat: string, store: () => FoldDoorStore): boolean {
  const rule = foldOf(row);
  if (rule.opens === 'lane') {
    /* The job's line: its lane, its chat in front, nothing over it. */
    stageFold(seat);
    takeNoteOffStage(seat);
    store().markAnswerRead(of.lane, of.file, of.host);
    return true;
  }
  if (rule.opens === 'browser' && openWebsite(row, of, seat, store)) {
    store().markAnswerRead(of.lane, of.file, of.host);
    return true;
  }
  return false;
}

/** Forget which note had each browser, for a test (kept in lib/notePlace, whose reset forgets it too). */
export { resetNotePlacesForTest as resetNoteFoldForTest } from './notePlace';
