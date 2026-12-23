

import { kindSlugOf } from '../components/kinds/slug';
import { handedPageRead } from '../components/kinds/page/pageDoc';
import { useStore, showAgent, yieldAssistantCover, standsOverProjectChat } from '../store/useStore';
import { assistantSeatFor } from './assistantSeat';
import type { EvalOf } from '../types/estate';
import { answerDelivers, noteRowOf, rowAnswerHeadline, rowHost, type AnswerRowRead, type Delivery } from './answers';
import { deliveryPath } from './artifactDelivery';
import type { AskItem } from './ask';
import { deliveredName } from './deliveryDownload';
import { stageFold } from './laneStage';
import { seatForAddress } from './laneMap';
import { findLivePage, heldLivePage } from './livePage';
import { heldMediaDoorOrigin, mediaDoorReading } from './mediaDoor';
import { weighPage } from './pageWeight';
import { openPageChat, pageChatKey } from './pageChatFold';
import { prototypeDeliveryOf } from './protoAddress';
import { putNoteOnStage, stageNoteOf } from './stageNote';
import type { LinkTarget } from './termLinks';

/** The id a page on the stage carries, as an ask item does: it names the tile in a reply line, and a window has one. */
export const STAGE_PAGE_ID = 'page';

/** One page door, ready to be asked: the note it belongs to, the page's path on the server and the words that name it. */
export interface StagePageDoor {
  of: EvalOf;
  media: string;
  label: string;
}

/**
 * THE PAGE DOOR A DELIVERY IS, or null for one that opens as it always did. `note` is the note the row belongs to;
 * a press that names none (a door on the row itself) is the door of the note standing on the stage, when the row is
 * one of that note's own, and of none otherwise.
 */
export function stagePageDoor(
  item: Delivery,
  target: LinkTarget,
  host: string,
  note?: { lane: string; file: string },
): StagePageDoor | null {
  const s = useStore.getState();
  if (!s.stageProto.openOnStage) return null;
  if ((item.kindWord ?? '').trim().toLowerCase() !== 'html') return null;
  /* THE DOOR IS ON THE ESTATE'S OWN SERVER (MEDIA-DOOR-SPEC.md section 1): a page on his Mac, on the hub or on a client
   * box is not one it can serve. */
  if (target.kind !== 'remote' || target.host !== '' || host !== '') return null;
  const of = note === undefined ? noteOnStageWith(item, host) : { host, lane: note.lane, file: note.file };
  if (of === null) return null;
  const row = noteRowOf(s.answers, of);
  

  const word = row === undefined ? undefined : handedPageRead(row);
  const slug = row === undefined ? null : kindSlugOf(row, word);
  if (slug === 'document' || (slug === 'update' && word === 'document')) return null;
  return { of, media: target.path, label: (item.label ?? '').trim() || deliveredName(target.path) };
}

/** The note on the stage of the seat in front, when it is a card on this host whose own deliveries hold this row. */
function noteOnStageWith(item: Delivery, host: string): EvalOf | null {
  const s = useStore.getState();
  const up = stageNoteOf(s.agent);
  if (up === null || up.kind !== 'card' || up.host !== host) return null;
  const row = noteRowOf(s.answers, up);
  if (row === undefined || typeof row.body !== 'string') return null;
  const path = deliveryPath(item);
  if (path === null || !answerDelivers(row.body).some((d) => deliveryPath(d) === path)) return null;
  return { host: up.host, lane: up.lane, file: up.file };
}

/** The page as the window draws it: an ask item of kind page, its design size the one its sidecar names (none: the
 *  window's own size). */
function pageItem(door: StagePageDoor, sha: string, w: number, h: number): AskItem {
  return {
    id: STAGE_PAGE_ID, media: door.media, sha256: sha, thumbSha256: '', posterSha256: null, w, h, kind: 'page',
    duration: null, alt: door.label, compare: null, compareSha256: null, checks: [], refusal: null,
  };
}

/**
 * PUT A PAGE ON ITS LANE'S STAGE. A note from another lane takes the rail to that lane first, as the inbox's own press
 * does; the seat's page is put away (one thing on the stage at a time), and the page stands in the note's place. True
 * when it is up; false when the note's lane has no seat here to stand on.
 */
export function openPageOnStage(of: EvalOf, page: AskItem): boolean {
  const s = useStore.getState();
  if (!s.stageProto.openOnStage) return false;
  const seat = seatForAddress(s.projects, { host: of.host, lane: of.lane });
  if (seat === null) return false;
  if (assistantSeatFor(s, seat.id) !== null) return false;
  yieldAssistantCover();
  /* Over the project's chat, where he opened it, when the page is from one of the project's own agents (the store's
   * `standsOverProjectChat`): its close leaves the project's chat in front as he left it. */
  const stand = standsOverProjectChat(s, seat.id) ? s.agent : seat.id;
  if (stand !== s.agent) showAgent(seat.id);
  stageFold(stand);
  putNoteOnStage(stand, { host: of.host, lane: of.lane, file: of.file, kind: 'page', page });
  

  const up = stageNoteOf(stand);
  if (up !== null && up.kind === 'page') openPageChat(pageChatKey(up));
  useStore.getState().markAnswerRead(of.lane, of.file, of.host);
  return true;
}

/**
 * ASK THE DOOR, THEN PUT THE PAGE UP: true when the page is running on the stage. False, and nothing changed, when the
 * door is shut, has no page it trusts at that path, or the note has no seat here; the caller then opens the page the
 * way it always did. `still` is asked once the door has answered, so a caller that is no longer there (a note taken off
 * the stage while the door was asked) puts nothing up.
 */
export async function openPageDoor(
  door: StagePageDoor,
  still: () => boolean = () => true,
  /** Told the door's first word: true when it serves the page, false when it does not or is shut. */
  first?: (served: boolean) => void,
): Promise<boolean> {
  const origin = await mediaDoorReading();
  if (origin === null) {
    first?.(false);
    return false;
  }
  const found = await findLivePage(door.media, origin, 'page', (heard) => {
    first?.(heard !== null);
    

    if (heard !== null) void weighPage(origin, heard.sha);
  });
  if (found === null || !still()) return false;
  return openPageOnStage(door.of, pageItem(door, found.sha, found.w, found.h));
}

/* ---- A PROTOTYPE AT A WEB ADDRESS ------------------------------------------------------------------------------------ */

/** One prototype address, ready to put up: the note it belongs to, the address as the note writes it, and its name. */
export interface StageAddressDoor {
  of: EvalOf;
  address: string;
  label: string;
}

/**
 * THE PROTOTYPE ADDRESS A NOTE HANDS HIM, as a door, or null for a note that hands none (lib/protoAddress
 * `prototypeDeliveryOf`) and while notes do not open on the stage. `only` asks of one delivers row alone, a press on it.
 * Its name is the row's own label, else the note's lead, else its host.
 */
export function stageAddressDoor(row: AnswerRowRead | null, only?: Delivery): StageAddressDoor | null {
  if (row === null || !useStore.getState().stageProto.openOnStage) return null;
  const found = prototypeDeliveryOf(row, only);
  if (found === null) return null;
  const label = (found.delivery.label ?? '').trim() || rowAnswerHeadline(row).trim() || hostWords(found.address);
  return { of: { host: rowHost(row), lane: row.lane, file: row.file }, address: found.address, label };
}

/** An address's host, as a name of last resort. */
function hostWords(address: string): string {
  try {
    return new URL(address).hostname;
  } catch {
    return address;
  }
}

/** THE PAGE A PROTOTYPE ADDRESS IS, as the stage draws it: an ask item of kind page whose media is the address itself.
 *  It has no sha (the door serves nothing of it; the page follows the lane by reloading itself) and names no design
 *  size, so the window lays it out at its own size, as a browser window lays out a page. */
export function addressPageItem(address: string, label: string): AskItem {
  return {
    id: STAGE_PAGE_ID, media: address, sha256: '', thumbSha256: '', posterSha256: null, w: 0, h: 0, kind: 'page',
    duration: null, alt: label, compare: null, compareSha256: null, checks: [], refusal: null,
  };
}

/** PUT A PROTOTYPE ADDRESS ON ITS LANE'S STAGE, running, the lane's chat beside it ({@link openPageOnStage}). True when
 *  it is up; false, and nothing changed, when it cannot go up here, and the caller opens it the way it always did. */
export function openAddressDoor(door: StageAddressDoor): boolean {
  return openPageOnStage(door.of, addressPageItem(door.address, door.label));
}



export function openHeldPageDoor(door: StagePageDoor): boolean {
  const origin = heldMediaDoorOrigin();
  if (origin === null) return false;
  const found = heldLivePage(door.media, origin);
  if (found === null) return false;
  if (!openPageOnStage(door.of, pageItem(door, found.sha, found.w, found.h))) return false;
  void findLivePage(door.media, origin).catch(() => null);
  return true;
}
