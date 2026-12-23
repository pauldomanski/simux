

import { useStore } from '../store/useStore';
import type { ReadableLocation } from '../types/estate';
import {
  answerDelivers, answerPath, answerQuestion, answerType, leadingDelivery, remainingDelivers,
  rowAnswerHeadline, rowHost, rowQaQuestion, rowType, typeAsksHim,
  type AnswerRowRead, type Delivery,
} from './answers';
import { deliveryPath, deliveryTarget } from './artifactDelivery';
import {
  DOOR_FAULT_WORDS, DOOR_WORDS, deliveredName, doorFaultLine, downloadDelivery,
  isDoorFault, openDeliveryOnThisMac, viewDeliveryInDmux, viewDeliveryInFinder,
  type DoorFaultKind, type DoorName,
} from './deliveryDownload';
import { failureText, reportFailure } from './alert';
import { FINDER_WORDS, OPENED_WORDS, PACKED_WORDS, SAVING_WORDS, finderShows, savedSentence } from './actWords';
import { openedSaid } from './inFront';
import { sayFileSaved } from './savedLine';
import { loadDoc } from './doc';
import { docKind, isPdfPath, isWebUrl } from './openTarget';
import { openWebLinkHere } from './webLink';
import { linkTarget } from './termLinks';
import { primaryAction, primaryDeliveryIndex } from './primaryAction';
import { openAddressDoor, openPageDoor, stageAddressDoor, stagePageDoor } from './stagePage';
import { pressPageOfDelivery } from '../components/kinds/page/pageDoc';

/** The root a note's relative paths resolve against: the estate home, as the inbox's own `ANSWER_LINK_ROOT`. */
const ANSWER_LINK_ROOT = '~';

/** The one sentence under a door, as the inbox draws it. A failure's sentence always leads with its kind; `detail` is
 *  the core's own words, offered as a tooltip only. */
export interface DoorSaid {
  tone: 'working' | 'done' | 'fault';
  kind: DoorFaultKind | null;
  text: string;
  detail: string | null;
}

/** What a press tells the caller's status line, in order: `working` once (with the words to show, or null to keep what
 *  the line said), then `settled` with the sentence and where a download put the file. `refused` is a press that never
 *  started, because DMUX could not tell which file the row names. */
export type DeliveryPressStep =
  | { kind: 'working'; door: DoorName; said: DoorSaid | null }
  | { kind: 'settled'; door: DoorName; said: DoorSaid; saved?: string }
  | { kind: 'refused'; door: DoorName; said: DoorSaid };

/** What only the caller has. Every field is optional; see the file's header for the defaults. */
export interface DeliveryPressHooks {
  /** The list of deliveries the caller drew, which `index` counts in. The inbox passes its own (it may hold a note read
   *  on demand); without it the list is the row's own, by the inbox's rule ({@link pressableDelivers}). */
  delivers?: readonly Delivery[];
  /** Where a document is shown in place. The inbox passes its own pane. Without it a document opens in its own tab. */
  openDoc?: (location: ReadableLocation) => { ok: boolean; detail?: string };
  /** Open the document in its own tab (Cmd+click in the inbox). Defaults to true when no `openDoc` is given. */
  inTab?: boolean;
  /** Open a link the note names (the browser route). Defaults to the inbox's link reader over `openDoc`. */
  onLink?: (href: string) => void;
  /** The door row's status line. With it a press never rejects: what happened is said here, as the inbox says it. */
  report?: (step: DeliveryPressStep) => void;
  /** The note the row belongs to, for a page that runs on the stage in its place (lib/stagePage). A press that names
   *  none is the door of the note standing on the stage, when the row is one of its own. */
  note?: { lane: string; file: string };
}



export function openAnswerLink(
  href: string,
  openDoc: (location: ReadableLocation) => { ok: boolean; detail?: string },
): void {
  const target = href.trim();
  if (target === '') return;
  if (isWebUrl(target)) {
    void openWebLinkHere(target).catch(() => reportFailure('Could not open that link.'));
    return;
  }
  const where = linkTarget(
    target,
    { kind: 'remote', host: '', path: ANSWER_LINK_ROOT },
    'answer note convention',
  );
  if (!where) {
    reportFailure('SIMUX could not open that link.');
    return;
  }
  if (!docKind(where.path)) {
    reportFailure('SIMUX has no reader for that file.');
    return;
  }
  const opened = openDoc(where);
  if (!opened.ok) reportFailure('There was nowhere to open that file.');
}

/** The store's own document opener, which shows a document in a doc pane of the seat on screen. */
function storeOpenDoc(location: ReadableLocation): { ok: boolean; detail?: string } {
  return useStore.getState().openDoc(location);
}

/** The words a Download, or a door that had to download first, says about the copy: the one save sentence (lib/actWords),
 *  for a fresh copy and a reused one alike, and a second sentence when a folder came packed as one file. */
function savedWords(copy: { path: string; archived: boolean; reused?: boolean }): string {
  return `${savedSentence(deliveredName(copy.path))}${copy.archived ? ` ${PACKED_WORDS}` : ''}`;
}

function done(text: string): DoorSaid {
  return { tone: 'done', kind: null, text, detail: null };
}



export function pressDeliveryDoor(
  door: DoorName, item: Delivery, host: string, hooks: DeliveryPressHooks = {},
): Promise<void> {
  const openDoc = hooks.openDoc ?? storeOpenDoc;
  const inTab = hooks.inTab ?? hooks.openDoc === undefined;
  const report = hooks.report;
  /* A DOOR'S OWN REFUSAL CARRIES ITS KIND. Anything else thrown on the way is a fault in DMUX itself, and it still
     leads with the kind of the step it stopped, never with "could not open". */
  const failed = (err: unknown): DoorSaid => {
    if (isDoorFault(err)) {
      return { tone: 'fault', kind: err.doorFault, text: doorFaultLine(err), detail: err.detail ?? null };
    }
    const kind: DoorFaultKind = door === 'download' ? 'disk' : door === 'dmux' ? 'pane' : 'finder';
    return {
      tone: 'fault',
      kind,
      text: `${DOOR_FAULT_WORDS[kind]}: ${DOOR_WORDS[door]} stopped before it finished.`,
      detail: failureText(err),
    };
  };
  const settle = (said: DoorSaid, keep?: string): void => {
    if (report) {
      report({ kind: 'settled', door, said, ...(keep === undefined ? {} : { saved: keep }) });
      return;
    }
    if (said.tone === 'fault') throw new Error(said.text);
  };
  const target = deliveryTarget(item, ANSWER_LINK_ROOT, host);
  if (!target) {
    /* Unreachable while the answer root is `~`, which roots every relative path; kept so a row can never press into
       silence. */
    const said: DoorSaid = {
      tone: 'fault',
      kind: 'missing',
      text: `${DOOR_FAULT_WORDS.missing}: SIMUX cannot tell which file ${deliveredName(deliveryPath(item) ?? '')} names.`,
      detail: null,
    };
    if (report) {
      report({ kind: 'refused', door, said });
      return Promise.resolve();
    }
    return Promise.reject(new Error(said.text));
  }
  const working = door === 'download'
    ? `${SAVING_WORDS}…`
    : door === 'app'
      ? (target.kind === 'local' ? null : `${SAVING_WORDS}, then opening…`)
    : door === 'finder'
      ? (target.kind === 'local' ? `${FINDER_WORDS.working}…` : `${SAVING_WORDS}, then Finder…`)
      : target.kind !== 'local' && isPdfPath(target.path)
        ? `${SAVING_WORDS}, then SIMUX…`
        : null;
  report?.({
    kind: 'working',
    door,
    said: working ? { tone: 'working', kind: null, text: working, detail: null } : null,
  });
  if (door === 'download') {
    /* EVERY SAVE ENDS AT THE FILE (ask f87f14, fix 4): the row says the one save sentence, and the notice area says it
     * once more with its Show in Finder door (lib/savedLine). */
    return downloadDelivery(target).then(
      (copy) => {
        sayFileSaved(copy.path);
        settle(done(savedWords(copy)), copy.path);
      },
      (err: unknown) => settle(failed(err)),
    );
  }
  if (door === 'dmux') {
    

    let existed = false;
    const open = inTab
      ? (location: ReadableLocation) => {
        const opened = useStore.getState().openDocTab(location, deliveredName(target.path));
        if (opened.ok) existed = opened.existed;
        return opened;
      }
      : openDoc;
    /* OPENED IS SAID ONLY ONCE IT IS IN FRONT (ask f87f14, fix 6; lib/inFront): after the paint, and never while Assistant's
     * chat stands over it. */
    const view = (): Promise<void> => viewDeliveryInDmux(target, open).then(
      async (shown) => {
        const said = await openedSaid(!inTab ? OPENED_WORDS.inSimux : existed ? OPENED_WORDS.inItsTab : OPENED_WORDS.inNewTab);
        settle(
          done(shown.fetched ? `${savedWords(shown.fetched)} ${said}` : said),
          shown.fetched?.path,
        );
      },
      (err: unknown) => settle(failed(err)),
    );
    /* A LANE'S PAGE RUNS ON THE STAGE (the prototype window, ask 5cef1f, 16 Oct 2026; lib/stagePage). A delivers row of
     * kind html whose page the media door serves opens running, in the note's place on its lane's stage; Cmd+click
     * still opens its tab. Every other row, and a page the door does not serve, opens in SIMUX's reader as before. */
    const page = inTab ? null : stagePageDoor(item, target, host, hooks.note);
    if (page === null) return view();
    return openPageDoor(page).then(
      async (up) => (up ? settle(done(await openedSaid(OPENED_WORDS.inSimux))) : view()),
      () => view(),
    );
  }
  if (door === 'app') {
    return openDeliveryOnThisMac(target).then(
      (shown) => settle(
        done(shown.fetched ? `${savedWords(shown.fetched)} ${OPENED_WORDS.onThisMac}` : OPENED_WORDS.onThisMac),
        shown.fetched?.path,
      ),
      (err: unknown) => settle(failed(err)),
    );
  }
  return viewDeliveryInFinder(target).then(
    (shown) => settle(
      done(shown.fetched
        ? `${savedWords(shown.fetched)} ${FINDER_WORDS.showsIt}`
        : finderShows(deliveredName(shown.path))),
      shown.fetched?.path,
    ),
    (err: unknown) => settle(failed(err)),
  );
}

/**
 * THE DELIVERIES A NOTE'S CARD DRAWS, by the inbox's own rule, from the note's whole text (the listing's body, or the
 * file read on demand). The lead sentence is the headline, so no delivery is promoted while a lead leads; a note with
 * no lead leads with its first label, and `remainingDelivers` keeps that one only if it carries a door. A note that
 * asks him a question (qa, ask) promotes nothing.
 */
export function pressableDelivers(row: AnswerRowRead, text?: string): Delivery[] {
  const listed = typeof row.body === 'string';
  const body = listed ? row.body as string : text;
  if (body === undefined) return [];
  const all = answerDelivers(body);
  const type = listed ? rowType(row) : answerType(body);
  const question = typeAsksHim(type) ? (listed ? rowQaQuestion(row) : answerQuestion(body)) : null;
  const promoted = question ? null : leadingDelivery(all, rowAnswerHeadline(row));
  return remainingDelivers(all, promoted);
}

/** Press the delivery at `index` in a list already in hand: the card face's one press, moved from the inbox's
 *  `pressPrimary` unchanged. Synchronous up to the door, so the working step lands in the press's own frame. */
function pressIn(
  row: AnswerRowRead, delivers: readonly Delivery[], index: number | undefined, hooks: DeliveryPressHooks,
): Promise<void> {
  const at = index ?? primaryDeliveryIndex(delivers);
  const item = at >= 0 ? delivers[at] ?? null : null;
  const primary = item ? primaryAction(item) : null;
  if (!item || !primary) return Promise.resolve();
  

  if (hooks.inTab !== true) {
    const address = stageAddressDoor(row, item);
    if (address !== null && openAddressDoor(address)) return Promise.resolve();
  }
  if (primary.route === 'browser') {
    if (item.href) {
      if (hooks.onLink) hooks.onLink(item.href);
      else openAnswerLink(item.href, hooks.openDoc ?? storeOpenDoc);
    }
    return Promise.resolve();
  }
  const door: DoorName = primary.route === 'outside' ? 'app' : 'dmux';
  /* A PRESS ON THE NOTE'S PAGE, OPENED IN SIMUX, IS A PRESS OF THE PAGE (components/kinds/page/pageDoc, the one freshness
   * rule): its held bytes stand and one read goes behind them. A page sent to the Mac's own app reads nothing here. */
  if (door === 'dmux') pressPageOfDelivery(row, item);
  return pressDeliveryDoor(door, item, rowHost(row), {
    ...hooks,
    /* A tab is only ever the DMUX door's; the Mac's own app has no tab to open in. */
    inTab: door === 'dmux' ? hooks.inTab : false,
    /* The note's own page runs in its place on the stage (lib/stagePage). */
    note: { lane: row.lane, file: row.file },
  });
}

/**
 * OPEN A NOTE'S DELIVERY: the one press the inbox's card face and the island's "Ready to open" card share.
 *
 * `index` counts in the card's delivery list ({@link pressableDelivers}, or `hooks.delivers`), and defaults to the
 * note's primary delivery (`primaryDeliveryIndex`), the one the card face names with `primaryAction`'s word. A web
 * address goes to the browser, a type DMUX can draw opens in DMUX, and one it cannot opens in the Mac's own app. A row
 * whose listing carried no body is read first, from the same file and by the same reader the inbox unfolds it with. A
 * note with nothing to open does nothing, as the inbox's press does.
 */
export function pressDelivery(row: AnswerRowRead, index?: number, hooks: DeliveryPressHooks = {}): Promise<void> {
  if (hooks.delivers !== undefined) return pressIn(row, hooks.delivers, index, hooks);
  if (typeof row.body === 'string') return pressIn(row, pressableDelivers(row), index, hooks);
  return loadDoc({ kind: 'remote', host: rowHost(row), path: answerPath(row.lane, row.file) }, 'text').then((load) => {
    if (load.kind !== 'text') throw new Error('This note did not open.');
    return pressIn(row, pressableDelivers(row, load.text), index, hooks);
  });
}
