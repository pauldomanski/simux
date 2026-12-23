


import type { ChatArtifact, ChatArtifactKind } from '../types/chat';
import type { Agent, Project, ReadableLocation } from '../types/estate';
import { answerHeader, unquoteScalar } from './answerHeader';
import {
  answerDelivers, answerId, filingStampTime, rowHost,
  type AnswerRowRead, type Delivery,
} from './answers';
import { deliveryTarget, inboxDeliveryHost } from './artifactDelivery';
import { isHubHost } from './hub';
import { markFor, type AskForm, type AskItem, type AskMark, type GalleryVerdict } from './ask';
import { askGeneration, type AskMemory } from './askMemory';
import { chatDeliveryTarget } from './chatDoors';
import {
  laneAddressKey, laneSeat, seatForAddress,
  type LaneAddress, type LaneMapFeed,
} from './laneMap';
import { extensionOf } from './openTarget';

/* ---------------------------------------------------------------- the model */

/** Whose shelf an item is on, in the app's own stable ids. */
export interface LockerOwner {
  /** {@link Agent.id}, the seat's presentation id, stable across renames. */
  agentId: string;
  /** {@link Project.id} of the project that holds the seat. */
  projectId: string;
  /** The lane the seat runs as, host qualified. Blank host is the estate
   *  server, exactly as `lib/laneMap` spells it. */
  lane: LaneAddress;
}

/** A moment the app KNOWS, or an honest unknown with the reason.
 *
 *  Never a zero and never a now: a reader that needs a number for an unknown
 *  moment is sorting on a lie. {@link knownAt} is the only way to a number and
 *  it answers null for an unknown. */
export type LockerMoment =
  | { kind: 'known'; at: number }
  | { kind: 'unknown'; why: string };

/** Which machine holds the bytes, in a closed vocabulary the surface can turn
 *  into a sentence. `mac` is his Mac (a local location); `hub` is the hub, his
 *  old Mac, where rule 16 put the estate's files for him (a remote location on
 *  `hub.HUB_HOST`); `estate` is the workspace server (a remote location with the
 *  blank host); `host` is a named box, relayed as the record spelled it and
 *  never resolved to one of the others. */
export type LockerMachine =
  | { kind: 'mac' }
  | { kind: 'hub' }
  | { kind: 'estate' }
  | { kind: 'host'; host: string };

/** What the shelf files an item as. `media` is what the gallery and the
 *  lightbox draw; `document` is what the document pane draws; `other` is a
 *  file neither can (an archive, a binary), which still has a Finder and a
 *  Download door.
 *
 *  A BROWSING CLASSIFICATION, NEVER AN OPENING CAPABILITY. It sorts and
 *  filters a shelf. What actually opens is the existing document action and
 *  `lib/openTarget.docKind`'s answer, and the two differ on purpose: an SVG is
 *  a picture to browse by and is served as TEXT by the door, which openTarget
 *  records as a decision rather than an oversight. A surface that chose a
 *  viewer off this word would hand the wrong one a file the app already opens
 *  correctly. Astra's audit, finding 4, asked for the line to be drawn here. */
export type LockerKind = 'document' | 'media' | 'other';

/** WHAT PUT THIS ITEM ON THE SHELF, in the source record's own ids so the
 *  surface can walk back to the note, the thread or the gallery it came from. */
export type LockerEvidence =
  | {
    kind: 'delivery';
    /** The note as the inbox keys it: {@link answerId} of host, lane and file. */
    noteId: string;
    /** Where the note is: the lane that filed it, on the box it filed from. */
    note: LaneAddress & { file: string };
    /** WHICH FILING of that name, from {@link noteGeneration}. */
    generation: string;
    /** The lane's own label for the file, or none, exactly as the lane wrote
     *  it. The DISPLAY title is {@link LockerItem.title}, which refuses
     *  operator text; this keeps what was said. */
    label: string | null;
  }
  | {
    kind: 'chat-artifact';
    artifactId: string;
    threadId: string;
    messageId: string;
    artifactKind: ChatArtifactKind;
  }
  | {
    kind: 'gallery';
    noteId: string;
    note: LaneAddress & { file: string };
    /** WHICH FILING of that name, from {@link noteGeneration}. With the three
     *  fields above it is the whole of `lib/askMemory.AskMemoryKey`, so a
     *  surface can walk back from a shelf row to the memory his verdict was
     *  written into. */
    generation: string;
    questionId: string;
    itemId: string;
  }
  | {
    /** An explicit open in an existing viewer, recorded by the slice that
     *  captures presses. Nothing in this file produces one from a record. */
    kind: 'open';
  };

/** WHICH BYTES an item is about. A content hash when the record carries one
 *  (a gallery tile does), otherwise unknown with the reason. Two references to
 *  one path with different revisions are the same shelf row and NOT two
 *  recoverable versions: nobody kept the earlier bytes. */
export type LockerRevision =
  | { kind: 'sha256'; sha256: string }
  | { kind: 'unknown'; why: string };

/** The verdict and the words he gave one revision.
 *
 *  `standing` is the line Astra asked for between unsent review activity and a
 *  reply confirmed delivered. `held` is what `lib/askMemory` holds in this
 *  session until he sends; `sent` is a reply the estate confirmed, which no
 *  record in the app produces today and which the durable journal will. */
export interface LockerReview {
  verdict: GalleryVerdict | null;
  note: string;
  revision: LockerRevision;
  standing: 'held' | 'sent';
}

/** The door tokens the media viewer already draws by, off {@link AskItem}.
 *  The tile is `/t/<thumbSha256>`, a film's poster `/t/<posterSha256>`, and the
 *  numbers hold the box before a byte loads. A document has none in version
 *  one: the steward ruled titles first and a capture at open later.
 *
 *  ABSENT MEANS ABSENT, and a sound is why. `lib/ask.itemRefusal` accepts an
 *  audio tile with no thumb sha and no shape, because the estate's writer
 *  files neither for a sound and the door's index therefore holds nothing to
 *  serve. This used to be built anyway, out of the empty token and the zero
 *  shape, which is an address the door answers 404 for (Astra's audit, finding
 *  4). A tile with no thumb token carries no thumb. */
export interface LockerThumb {
  thumbSha256: string;
  posterSha256: string | null;
  w: number;
  h: number;
}

/** THE FACTS THE MEDIA VIEWER ALREADY DRAWS BY, carried whole off the gallery
 *  tile that put an item on the shelf.
 *
 *  `kind` IS THE NOTE'S OWN WORD ({@link AskItem.kind}) AND NEVER A READING OF
 *  THE FILE'S ENDING, which is the whole of it: a sound filed at
 *  `voice/take-three` has no ending to read, and Astra's audit (finding 4)
 *  reproduced exactly that tile losing both the word `audio` and its thirteen
 *  seconds on the way to the shelf. {@link LockerKind} answers a different
 *  question, which is how to browse it.
 *
 *  `compare` is the earlier version or the product shot this one tile is
 *  judged against, held as the tile holds it: the path and the sha separately,
 *  because `components/inbox/GalleryQuestion` builds the lightbox's compare
 *  source off the sha and its captions off the path. */
export interface LockerMedia {
  kind: AskItem['kind'];
  /** A film's or a sound's length in seconds, or null. Carried so a viewer
   *  can draw its track before the element loads, which is the reason the
   *  lightbox's own frame carries it. */
  duration: number | null;
  compare: string | null;
  compareSha256: string | null;
}

/** One thing on the shelf, as one record put it there. Repeated references to
 *  one file are folded by {@link groupLocker}, not here. */
export interface LockerItem {
  /** WHICH RECORD THIS IS: the evidence kind and the record's own ids, and for
   *  anything read off a note the FILING those ids belong to
   *  ({@link noteGeneration}) as well. Stable across listings, so a durable
   *  journal can key on it and a refiling of one note name cannot inherit the
   *  row the earlier filing earned. */
  id: string;
  owner: LockerOwner;
  kind: LockerKind;
  /** The file's own name, the one line always known. */
  name: string;
  /** Words a lane or a seat gave it that say more than the name, or null. A
   *  document title read off its HTML is a later, transport owned reader and
   *  arrives through {@link withTitle}. */
  title: string | null;
  /** What the existing viewer opens, resolved the way the inbox row or the
   *  chat door already resolves it. `local` is his Mac, `remote` with a blank
   *  host is the workspace server. */
  location: ReadableLocation;
  /** WHICH MACHINE HOLDS THE FILE, in the closed vocabulary, so a surface
   *  never has to read a host string or a path to say where a file is.
   *
   *  IT AGREES WITH {@link location} ON EVERY ITEM THIS MODULE MAKES, and
   *  tests/locker.test.ts pins that across all four readers. IT DID NOT
   *  ALWAYS, and the correction is task 168 rather than anything here: this
   *  field took the delivery's declared host while the delivery door resolved
   *  through `lib/termLinks.locationForPath`, which reads a `/Users/` or
   *  `/var/folders/` path off the Mac whatever host a note declared, so a
   *  `/Users/...` path a server lane declared as its own said "on the estate
   *  server" and opened his Mac. `lib/artifactDelivery.deliveryTarget` now
   *  resolves a declaration through `declaredTarget`, which takes the machine
   *  whole, so the Finder door and the document door give ONE answer for one
   *  row and this field carries that answer.
   *
   *  DO NOT FILL THIS FIELD FROM A PATH'S SHAPE. A second reading of the
   *  machine here is the defect task 168 removed, wearing this field's
   *  clothes: it would say one thing while the viewer opened another.
   *
   *  A DOOR MAY STILL DIFFER FROM THE HOST A RECORD DECLARED, which is the
   *  door's business and not this field's. The chat door keeps two exceptions
   *  for the app's own files on his Mac (a `/var/folders/` clipboard path and
   *  a `/Users/` path under the app's data folder), so a clipboard picture a
   *  server lane announced resolves local and this field says his Mac, because
   *  that is where the viewer will read it.
   *
   *  THIS FIELD IS FOR DISPLAY, NOT IDENTITY. The fold ({@link lockerFoldKey})
   *  reads {@link location}, the target a viewer would open, and never this
   *  field. The two carry the same answer today and the fold does not lean on
   *  that: a reader added later that filled this field from anywhere but the
   *  resolved location would make the fold wrong instead of making one field
   *  wrong. */
  machine: LockerMachine;
  evidence: LockerEvidence;
  generated: LockerMoment;
  delivered: LockerMoment;
  opened: LockerMoment;
  reviewed: LockerMoment;
  revision: LockerRevision;
  review: LockerReview | null;
  thumb: LockerThumb | null;
  /** THE VIEWER'S OWN FACTS when a gallery tile put this here, or null when
   *  the record cannot vouch for them. A delivery, a chat artifact and an open
   *  each name a file and say nothing about its subtype, so they answer null
   *  rather than a subtype guessed off the ending. */
  media: LockerMedia | null;
}

/** WHY A RECORD IS NOT ON THE SHELF. Counted and named rather than dropped,
 *  which is the inbox's own rule for anything it cannot classify. */
export interface LockerExclusion {
  /** THE CLOSED WORD, and the only part of this a surface may draw. */
  reason: 'no-owner' | 'not-a-file' | 'no-body' | 'unresolved';
  /** The record, in its own ids. A DIAGNOSTIC: it spells lanes, hosts and
   *  note names. */
  source: string;
  /** The sentence for a log and for a test. A DIAGNOSTIC AND NEVER A CAPTION:
   *  it carries lane addresses, thread ids and a lane's own word for a kind
   *  this app does not know. {@link lockerFaults} is what a surface reads. */
  why: string;
}

/** What one reader answered: the items it could vouch for, and every record it
 *  could not, with the reason. */
export interface LockerRead {
  items: LockerItem[];
  excluded: LockerExclusion[];
}

/* -------------------------------------------------------------- the moments */

export function knownMoment(at: number): LockerMoment {
  return { kind: 'known', at };
}

export function unknownMoment(why: string): LockerMoment {
  return { kind: 'unknown', why };
}

/** The number behind a known moment, or null. The ONLY way to a number. */
export function knownAt(moment: LockerMoment): number | null {
  return moment.kind === 'known' ? moment.at : null;
}

/** The later of two moments, unknown losing to known and two unknowns keeping
 *  the first. */
function laterMoment(a: LockerMoment, b: LockerMoment): LockerMoment {
  if (a.kind !== 'known') return b.kind === 'known' ? b : a;
  if (b.kind !== 'known') return a;
  return b.at > a.at ? b : a;
}

/** THE FOUR THINGS A MOMENT CAN BE ABOUT, in the order a tie breaks: a review
 *  outranks an open, an open outranks a delivery, a delivery outranks the
 *  making, because the later verb is the one he did. */
export type LockerActivityKind = 'reviewed' | 'opened' | 'delivered' | 'generated';

const ACTIVITY_ORDER: readonly LockerActivityKind[] = ['reviewed', 'opened', 'delivered', 'generated'];

/** The latest KNOWN moment and what it was, or null when nothing is known. This
 *  is what "Opened today" and "Reviewed yesterday" draw from, and what the
 *  default sort orders by. */
export function latestActivity(
  moments: Pick<LockerItem, LockerActivityKind>,
): { kind: LockerActivityKind; at: number } | null {
  let best: { kind: LockerActivityKind; at: number } | null = null;
  for (const kind of ACTIVITY_ORDER) {
    const at = knownAt(moments[kind]);
    if (at === null) continue;
    if (best === null || at > best.at) best = { kind, at };
  }
  return best;
}

/* -------------------------------------------------------------- the machine */

/** The machine a location is on, read off the location's own convention:
 *  ABSENT host is his Mac, a PRESENT blank host is the workspace server, anything
 *  else is a named box. Right for a location a viewer READ (an open) and for
 *  the chat door, which builds its location off the declared host; for a
 *  delivery use {@link machineOfDeliveryHost}, because the document door's
 *  location is shape read (see {@link LockerItem.machine}). */
export function machineOf(location: ReadableLocation): LockerMachine {
  if (location.kind === 'local') return { kind: 'mac' };
  return machineOfDeliveryHost(location.host);
}

/** The machine a delivery's DECLARED host names, in `lib/artifactDelivery.
 *  deliveryHost`'s own convention: undefined is his Mac, a blank string is the
 *  estate server, and any other word is a named box relayed as written. Never
 *  off a path's shape, which that module records the estate paying for once
 *  already. */
export function machineOfDeliveryHost(host: string | undefined): LockerMachine {
  if (host === undefined) return { kind: 'mac' };
  const named = host.trim();
  /* The hub's ssh line is a transport, not a name a shelf may print. */
  if (isHubHost(named)) return { kind: 'hub' };
  return named === '' ? { kind: 'estate' } : { kind: 'host', host: named };
}

/** A stable key for a machine, for an id that names one. Not the fold's: the
 *  fold reads the target ({@link lockerTargetKey}), never the declared machine. */
export function machineKey(machine: LockerMachine): string {
  switch (machine.kind) {
    case 'mac': return 'mac';
    case 'hub': return 'hub';
    case 'estate': return 'estate';
    case 'host': return `host:${machine.host}`;
  }
}

/** THE TARGET A LOCATION OPENS, as a key: its kind, its host and its path, and
 *  nothing a resolver added beside them. A `base` says how a relative path was
 *  resolved and a chat door's `serverCopy` says where a second copy sits;
 *  neither changes which file a viewer reads, so two references to one
 *  absolute path, one spelled relative and one not, key the same. That is why
 *  `types/estate.documentKey` is NOT reused here: it keys the base too, which
 *  is right for a pane that must remember how it got there and wrong for a
 *  shelf that asks only what would open. Built as a JSON array so a path with
 *  a colon in it cannot collide with another key, and a blank remote host (the
 *  estate server) stays distinct from a local location. */
export function lockerTargetKey(location: ReadableLocation): string {
  return location.kind === 'local'
    ? JSON.stringify(['local', location.path])
    : JSON.stringify(['remote', location.host, location.path]);
}

/** THE FOLD KEY: one target on one seat's shelf. TWO REFERENCES FOLD ONLY WHEN
 *  THEY OPEN THE SAME TARGET, which is the resolved location's own identity
 *  ({@link lockerTargetKey}) and never the machine a record declared.
 *
 *  Astra's audit (finding 1) reproduced why, and its own example has since
 *  been closed at the source: `/Users/operator/report.html` declared on the server
 *  resolved LOCAL through the delivery adapter, because that adapter went
 *  through the seen text door, and REMOTE on the estate through the chat door,
 *  which trusts the declaration. Task 168 gave the delivery its declared host
 *  whole, so THAT PAIR now names one machine and one file.
 *
 *  THE FINDING SURVIVES ITS EXAMPLE. The chat door still overrides a declared
 *  host for the app's own files on his Mac, so `/var/folders/xy/clip.png`
 *  announced by a server lane resolves LOCAL through the chat door and REMOTE
 *  through the delivery door: one file name, two open destinations, and a fold
 *  on the declared machine would make them one row whose opening depended on
 *  which reference was head. tests/locker.test.ts holds that pair as two rows.
 *  Two doors disagree for reasons each documents; this module does not
 *  reconcile them, it refuses to let the disagreement become one file.
 *
 *  The agent is in the key so a mixed list handed to {@link groupLocker} by
 *  mistake cannot fold two seats' shelves into one row.
 *
 *  LIMITATION, named so nobody reads the fold as cleverer than it is: the path
 *  is compared as the door resolved it, so `~/x.md` and its expanded spelling on
 *  the same box are two rows. Expanding a tilde needs the home of the host,
 *  which is a transport fact and not this module's. */
export function lockerFoldKey(item: Pick<LockerItem, 'owner' | 'location'>): string {
  return JSON.stringify([item.owner.agentId, lockerTargetKey(item.location)]);
}

/* ----------------------------------------------------------------- the kind */

const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg', 'heic', 'tif', 'tiff']);
const VIDEO = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi']);
const AUDIO = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'aiff']);
/** Things no viewer in the app draws. They keep the Finder and Download doors. */
const PACKAGE = new Set(['zip', 'tgz', 'tar', 'gz', 'bz2', 'xz', '7z', 'dmg', 'pkg', 'app', 'exe', 'bin', 'iso']);

/** What the shelf files a path as, by its ending. A file with no ending is a
 *  document, which is the estate's own habit (READMEs, batons, scripts) and the
 *  reading `lib/openTarget.docKind` already makes. */
export function lockerKindOf(path: string): LockerKind {
  const ext = extensionOf(path);
  if (IMAGE.has(ext) || VIDEO.has(ext) || AUDIO.has(ext)) return 'media';
  if (PACKAGE.has(ext)) return 'other';
  return 'document';
}

function pathName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

/** A token that begins a path: absolute, or rooted at a home. No word in a
 *  sentence begins with a slash. */
const PATH_TOKEN = /^~?\//;

/** A token that is a digest and nothing else. Thirty two hex characters is
 *  the shortest hash this estate writes. */
const DIGEST_TOKEN = /^[0-9a-f]{32,}$/i;



function isOperatorText(words: string): boolean {
  return words.split(/\s+/).some((token) => PATH_TOKEN.test(token) || DIGEST_TOKEN.test(token));
}

/** A label is a title only when it says more than the file's own name and can
 *  be read as words. The one place a title is made, so a title on an item is
 *  safe to draw without a surface remembering to check; the label itself is
 *  kept verbatim on the evidence. */
function titleBeyondName(label: string | null | undefined, name: string): string | null {
  const words = label?.trim() ?? '';
  if (words === '') return null;
  if (words.toLowerCase() === name.toLowerCase()) return null;
  return isOperatorText(words) ? null : words;
}

/** The one constructor. `machine` is the caller's fact about the declared
 *  host, and every reader below says which convention it read it from. */
function makeItem(fields: LockerItem): LockerItem {
  return { ...fields };
}

/* ---------------------------------------------------------------- the owner */

/** An owner from the seat and the project that holds it, on the lane it runs
 *  as. The lane address is the caller's fact: a filed note carries it, a chat
 *  proof recorded it when the turn began. */
export function lockerOwner(project: Pick<Project, 'id'>, agent: Pick<Agent, 'id'>, lane: LaneAddress): LockerOwner {
  return { agentId: agent.id, projectId: project.id, lane };
}

/** WHICH SEAT OWNS A LANE ADDRESS, down the estate's own ladder and nothing
 *  else. The workspace server's lanes walk `laneSeat` (the mapping, then the
 *  workspace, then the id); a named box walks `seatForAddress`, which is the
 *  same refusal to guess: one seat or none. Null is "not proven", and a reader
 *  handed null EXCLUDES the record rather than filing it under a guess. */
export function lockerOwnerForLane(
  projects: readonly Project[],
  feed: LaneMapFeed,
  address: LaneAddress,
): LockerOwner | null {
  if (address.host === '') {
    const { seat, project } = laneSeat(projects, feed, address.lane);
    return seat && project ? lockerOwner(project, seat, address) : null;
  }
  const seat = seatForAddress(projects, address);
  if (!seat) return null;
  const project = projects.find((p) => p.agents.some((a) => a.id === seat.id)) ?? null;
  return project ? lockerOwner(project, seat, address) : null;
}

/** The items on ONE seat's shelf. The only per agent filter, and it reads the
 *  owner each record was filed under, never a selection. */
export function itemsForAgent(items: readonly LockerItem[], agentId: string): LockerItem[] {
  return items.filter((item) => item.owner.agentId === agentId);
}

/* -------------------------------------------------------- lane deliveries */

/** The inbox's own root for a relative delivery path, spelled as
 *  `AnswersPane` spells it. A delivery is ABSOLUTE by convention, so this is
 *  the fallback for a note that broke it, and it resolves the same way there. */
const ANSWER_LINK_ROOT = '~';

/** The `delivered:` stamp off a note's own header, or null when the note does
 *  not carry that key. Read here rather than off `row.asked` because the core
 *  relays the delivered stamp in the asked slot for a DELIVERY note and the
 *  asked stamp there for an ANSWER note that also delivers, and an ask is not a
 *  delivery: reading the asked slot as "delivered" would be exactly the field
 *  borrowing rule 1 forbids. */
function deliveredStamp(body: string): string | null {
  for (const line of answerHeader(body).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('delivered:')) continue;
    const raw = trimmed.slice('delivered:'.length).trim();
    if (raw === '') return null;
    const value = unquoteScalar(raw);
    return value === '' ? null : value;
  }
  return null;
}

/** The filing stamp a note's own name carries, `<utc-stamp>-<slug>.md` under
 *  the convention, as a time. Null when the name does not carry one. */
export function fileNameStampTime(file: string): number | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z(?:-|\.md$|$)/.exec(file);
  if (!match) return null;
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? '00'}Z`;
  return filingStampTime(iso);
}

/** WHEN A NOTE'S FILES REACHED HIM. The lane's own `delivered:` stamp first,
 *  the filing stamp in the note's name second, and an honest unknown third.
 *  Never `asked`: that is when he asked. */
export function deliveredMoment(row: Pick<AnswerRowRead, 'file' | 'body'>): LockerMoment {
  const stamped = typeof row.body === 'string' ? deliveredStamp(row.body) : null;
  const fromHeader = stamped === null ? null : filingStampTime(stamped);
  if (fromHeader !== null) return knownMoment(fromHeader);
  const fromName = fileNameStampTime(row.file);
  if (fromName !== null) return knownMoment(fromName);
  return unknownMoment('the note carries no filing stamp this app can read');
}

/**
 * WHICH FILING OF A NOTE NAME A RECORD CAME OFF, in the app's own word for it.
 *
 * `lib/askMemory.askGeneration` is a digest of the note's body, and
 * `components/terminal/AnswersPane` keys his half written reply on exactly
 * this, so a note refiled under one name cannot replay his old verdicts onto
 * the replacement. A shelf that identified a record by the file name alone
 * gave two filings one id and could not walk back to the filing he judged:
 * Astra's audit, finding 5.
 *
 * THE FALLBACK IS THE PANE'S OWN, spelled the same way here so the two cannot
 * key one note differently: a row over the core's preload ceiling travels with
 * no body, and its `asked` stamp stands in for the digest.
 */
export function noteGeneration(row: Pick<AnswerRowRead, 'body' | 'asked'>): string {
  return typeof row.body === 'string' ? askGeneration(row.body) : (row.asked ?? '');
}

const NOT_GENERATED_BY_FILING = 'a note says when it was filed, not when the file was made';
const NOT_GENERATED_BY_ANNOUNCEMENT = 'the thread record cannot tell a write from an announcement of an older file';
const NOT_OPENED_ON_RECORD = 'no record of him opening it; an explicit open is captured at the press';
const NOT_REVIEWED_ON_RECORD = 'no verdict or note on record for it';
const NO_HASH_ON_NOTE = 'the note names the file and carries no hash of its bytes';

function deliveryWhyNotAFile(item: Delivery): string {
  if (item.kind === 'url') return 'a url is an address that moved, not a file to pull off the shelf';
  if (item.kind === 'deploy') return 'a deploy is a statement about the world with nothing to open';
  if (item.kindWord !== null) return `a delivery of kind "${item.kindWord}" names no file path`;
  return 'the delivery names no file path';
}

/**
 * EVERY FILE THE LANES HANDED HIM, off the inbox listing.
 *
 * Ingested BEFORE the inbox's read and archive filtering, exactly as Astra
 * asked: a row he has ticked off his inbox is still a file on his shelf. Owner
 * comes from the ROW's own lane and host through `owner`, which is the estate
 * ladder ({@link lockerOwnerForLane}) in the app and a table in a test, and a
 * lane the ladder cannot place is excluded rather than guessed.
 *
 * A row whose body did not travel (a note over the core's preload ceiling) has
 * deliveries this reader cannot see, and says so rather than answering none.
 */
export function lockerItemsFromDeliveries(
  rows: readonly AnswerRowRead[],
  owner: (address: LaneAddress) => LockerOwner | null,
): LockerRead {
  const items: LockerItem[] = [];
  const excluded: LockerExclusion[] = [];
  for (const row of rows) {
    const host = rowHost(row);
    const noteId = answerId(row.lane, row.file, host);
    if (typeof row.body !== 'string') {
      excluded.push({
        reason: 'no-body',
        source: noteId,
        why: 'the note travelled without its body, so its deliveries cannot be read',
      });
      continue;
    }
    const deliveries = answerDelivers(row.body);
    if (deliveries.length === 0) continue;
    const address: LaneAddress = { host, lane: row.lane };
    const who = owner(address);
    if (!who) {
      excluded.push({
        reason: 'no-owner',
        source: noteId,
        why: `no seat is proven to own the lane ${laneAddressKey(address)}`,
      });
      continue;
    }
    const delivered = deliveredMoment(row);
    const generation = noteGeneration(row);
    deliveries.forEach((item, index) => {
      const location = deliveryTarget(item, ANSWER_LINK_ROOT, host);
      if (!location) {
        excluded.push({
          reason: 'not-a-file',
          source: `${noteId}#${index}`,
          why: deliveryWhyNotAFile(item),
        });
        return;
      }
      const name = pathName(location.path);
      items.push(makeItem({
        id: `delivery:${noteId}@${generation}#${index}`,
        owner: who,
        kind: lockerKindOf(location.path),
        name,
        title: titleBeyondName(item.label, name),
        location,
        /* THE DECLARED HOST, the note's own box when the delivery names none:
         * the reading the inbox's open door asks first. See the field. */
        machine: machineOfDeliveryHost(inboxDeliveryHost(item, host)),
        evidence: {
          kind: 'delivery',
          noteId,
          note: { host, lane: row.lane, file: row.file },
          generation,
          label: item.label,
        },
        generated: unknownMoment(NOT_GENERATED_BY_FILING),
        delivered,
        opened: unknownMoment(NOT_OPENED_ON_RECORD),
        reviewed: unknownMoment(NOT_REVIEWED_ON_RECORD),
        revision: { kind: 'unknown', why: NO_HASH_ON_NOTE },
        review: null,
        thumb: null,
        media: null,
      }));
    });
  }
  return { items, excluded };
}

/* ----------------------------------------------------------- chat artifacts */

/** WHAT A CALLER HAS TO PROVE before a thread's artifact reaches a shelf: which
 *  seat the thread belongs to, and the workspace its turns ran in (the host and
 *  the directory `lanes.chatWorkspaceFor` answers), which the chat door needs
 *  to resolve a relative path the same way the rail does. Recorded WHEN THE
 *  THREAD OR TURN STARTED, never looked up from the selection at read time. */
export interface ChatArtifactProof {
  owner: LockerOwner;
  workspace: { host: string; cwd: string };
}

function chatWhyNotAFile(artifact: ChatArtifact): string {
  switch (artifact.source.kind) {
    case 'web': return 'a fetched web page is an address, not a file on a machine';
    case 'inline': return 'an inline artifact has no file to pull off the shelf';
    case 'comparison': return 'a comparison names two files and is neither of them';
    case 'file': return 'the artifact names no path this app can resolve';
  }
}

/**
 * THE FILES A CHAT SEAT LEFT BESIDE ITS PROSE, off the thread's confirmed
 * artifact index.
 *
 * `proof` answers for an artifact's THREAD or answers null, and null EXCLUDES:
 * a `ChatThread` carries a project id and no agent id, so nothing on the record
 * can say which seat's shelf it belongs on, and putting a project's threads in
 * every seat's locker is the guess the brief forbids.
 *
 * `generated` IS UNKNOWN, on purpose. `lib/chatArtifacts.sourceFor` builds a
 * file artifact from a `wrote` block and from a `delivered` block alike and
 * collapses them to one shape, and a delivered block is frequently an
 * ANNOUNCEMENT of a file that already existed. `types/chat.ChatArtifact`
 * carries no block kind, so the record cannot tell a write from an
 * announcement, and this reader must not guess: Astra's audit (finding 2)
 * probed it and found last week's agenda, announced today, recorded as
 * generated today. What `createdAt` does evidence is that the artifact
 * APPEARED IN THE THREAD, the seat handing it to him there, which is the
 * shelf's `delivered` moment and is filed under that name.
 *
 * THE DURABLE FIX IS UPSTREAM AND IS DELIBERATELY NOT TAKEN HERE: recording the
 * block kind on `ChatArtifact` would let a `wrote` block earn `generated`
 * honestly. That changes a shared type in `types/chat`, which is outside this
 * module's remit; until it lands, generated stays unknown for every chat file.
 */
export function lockerItemsFromChatArtifacts(
  artifacts: readonly ChatArtifact[],
  proof: (artifact: ChatArtifact) => ChatArtifactProof | null,
): LockerRead {
  const items: LockerItem[] = [];
  const excluded: LockerExclusion[] = [];
  for (const artifact of artifacts) {
    if (artifact.source.kind !== 'file') {
      excluded.push({ reason: 'not-a-file', source: artifact.id, why: chatWhyNotAFile(artifact) });
      continue;
    }
    const proven = proof(artifact);
    if (!proven) {
      excluded.push({
        reason: 'no-owner',
        source: artifact.id,
        why: `no seat is proven to own thread ${artifact.threadId}; a thread names a project and no agent`,
      });
      continue;
    }
    const location = chatDeliveryTarget(
      { path: artifact.source.path, host: artifact.source.host ?? null },
      proven.workspace,
    );
    if (!location) {
      excluded.push({
        reason: 'unresolved',
        source: artifact.id,
        why: 'a relative path with no workspace directory to be relative to',
      });
      continue;
    }
    const createdAt = Date.parse(artifact.createdAt);
    const name = pathName(location.path);
    items.push(makeItem({
      id: `chat:${artifact.id}`,
      owner: proven.owner,
      kind: lockerKindOf(location.path),
      name,
      title: titleBeyondName(artifact.title, name),
      location,
      /* The chat door builds its location off the declared host and the
       * workspace, with two exceptions that are the app's own files on the
       * Mac, so the location's machine IS the declared one here. */
      machine: machineOf(location),
      evidence: {
        kind: 'chat-artifact',
        artifactId: artifact.id,
        threadId: artifact.threadId,
        messageId: artifact.messageId,
        artifactKind: artifact.kind,
      },
      generated: unknownMoment(NOT_GENERATED_BY_ANNOUNCEMENT),
      /* When it appeared in the thread: the one event createdAt evidences. */
      delivered: Number.isFinite(createdAt)
        ? knownMoment(createdAt)
        : unknownMoment('the artifact record carries a creation stamp this app cannot read'),
      opened: unknownMoment(NOT_OPENED_ON_RECORD),
      reviewed: unknownMoment(NOT_REVIEWED_ON_RECORD),
      revision: { kind: 'unknown', why: 'the artifact index names the file and carries no hash of its bytes' },
      review: null,
      thumb: null,
      media: null,
    }));
  }
  return { items, excluded };
}

/* --------------------------------------------------------- gallery verdicts */

/** Is this mark a review? A verdict, or words he saved. An empty mark is a tile
 *  he has not judged, and an open is not a mark at all. */
export function markIsReview(mark: Pick<AskMark, 'verdict' | 'note'>): boolean {
  return mark.verdict !== null || mark.note.trim() !== '';
}

/** THE TILE'S THUMBNAIL, or none. A sound carries no thumb token and no
 *  shape, and an address built out of the empty one is an address the door
 *  answers 404 for. See {@link LockerThumb}. */
function tileThumb(tile: AskItem): LockerThumb | null {
  if (tile.thumbSha256.trim() === '') return null;
  return {
    thumbSha256: tile.thumbSha256,
    posterSha256: tile.posterSha256,
    w: tile.w,
    h: tile.h,
  };
}

/**
 * THE MEDIA HE HAS JUDGED ON ONE GALLERY NOTE, and only that: a tile with no
 * verdict and no words is not on the shelf from here, because "media he
 * reviewed" is the half of his sentence this reader serves.
 *
 * `memory` is `recallAsk` for the note (`lib/askMemory`), which is THIS
 * SESSION'S and is cleared when his reply goes out. So every review this
 * answers is `held`, its moment is unknown (the gallery keeps the verdict and
 * not the clock), and nothing here reaches a reply he already sent. The
 * durable journal is a later slice; until it lands this is the whole reviewed
 * half, and a surface must not draw it as history.
 *
 * A tile's `media` is the absolute path on the note's own host, which the
 * gallery reads for the caption and opens THROUGH THE DOOR by sha; the shelf
 * keeps both, the path for folding and search and the tokens for the lightbox.
 */
export function lockerItemsFromGallery(
  row: AnswerRowRead,
  form: Pick<AskForm, 'questions'>,
  memory: Pick<AskMemory, 'marks'> | null,
  owner: (address: LaneAddress) => LockerOwner | null,
): LockerRead {
  const items: LockerItem[] = [];
  const excluded: LockerExclusion[] = [];
  const host = rowHost(row);
  const noteId = answerId(row.lane, row.file, host);
  if (!memory) return { items, excluded };
  const address: LaneAddress = { host, lane: row.lane };
  const who = owner(address);
  const delivered = deliveredMoment(row);
  const generation = noteGeneration(row);
  for (const question of form.questions) {
    if (question.kind !== 'gallery') continue;
    for (const tile of question.items) {
      const mark = markFor(memory.marks, question.id, tile.id);
      if (!markIsReview(mark)) continue;
      const source = `${noteId}#${question.id}/${tile.id}`;
      if (!who) {
        excluded.push({
          reason: 'no-owner',
          source,
          why: `no seat is proven to own the lane ${laneAddressKey(address)}`,
        });
        continue;
      }
      if (tile.refusal !== null || !tile.media.startsWith('/')) {
        excluded.push({
          reason: 'unresolved',
          source,
          why: tile.refusal === 'unservable'
            ? 'the tile carries no hash the door can serve'
            : 'the tile names no absolute path on the note\'s host',
        });
        continue;
      }
      const location: ReadableLocation = { kind: 'remote', host, path: tile.media };
      const name = pathName(tile.media);
      const revision: LockerRevision = { kind: 'sha256', sha256: tile.sha256 };
      items.push(makeItem({
        id: `gallery:${noteId}@${generation}#${question.id}/${tile.id}`,
        owner: who,
        kind: 'media',
        name,
        title: titleBeyondName(tile.alt, name),
        location,
        machine: machineOf(location),
        evidence: {
          kind: 'gallery',
          noteId,
          note: { host, lane: row.lane, file: row.file },
          generation,
          questionId: question.id,
          itemId: tile.id,
        },
        generated: unknownMoment(NOT_GENERATED_BY_FILING),
        delivered,
        opened: unknownMoment(NOT_OPENED_ON_RECORD),
        reviewed: unknownMoment('the gallery keeps his verdict and not the moment he pressed it'),
        revision,
        review: { verdict: mark.verdict, note: mark.note, revision, standing: 'held' },
        thumb: tileThumb(tile),
        /* THE TILE'S OWN WORDS ABOUT ITSELF, carried rather than re-derived.
         * See {@link LockerMedia}: the ending answers a different question. */
        media: {
          kind: tile.kind,
          duration: tile.duration,
          compare: tile.compare,
          compareSha256: tile.compareSha256,
        },
      }));
    }
  }
  return { items, excluded };
}

/* ------------------------------------------------------------ explicit opens */

/** ONE OPEN HE MADE, for the slice that captures presses to file. The owner is
 *  the argument on purpose: the caller reads it AT THE PRESS, before any
 *  asynchronous read, and hands it here whole. `at` is the caller's clock at
 *  the press, which is the one moment an open can honestly claim. */
export function lockerItemFromOpen(open: {
  owner: LockerOwner;
  location: ReadableLocation;
  at: number;
  title?: string | null;
}): LockerItem {
  const name = pathName(open.location.path);
  /* An open's location is where a viewer actually read the file, which is the
   * one fact about its machine an open can claim. */
  const machine = machineOf(open.location);
  return makeItem({
    id: `open:${machineKey(machine)}:${open.location.path}@${open.at}`,
    owner: open.owner,
    kind: lockerKindOf(open.location.path),
    name,
    title: titleBeyondName(open.title, name),
    location: open.location,
    machine,
    evidence: { kind: 'open' },
    generated: unknownMoment('an open says nothing about when the file was made'),
    delivered: unknownMoment('an open says nothing about whether the file was delivered'),
    opened: knownMoment(open.at),
    reviewed: unknownMoment('opening is not reviewing'),
    revision: { kind: 'unknown', why: 'an open does not read the bytes it opened' },
    review: null,
    thumb: null,
    media: null,
  });
}

/** The same item with a title a later reader found (the HTML title or the
 *  first heading). Blank leaves the item as it was. */
export function withTitle(item: LockerItem, title: string | null): LockerItem {
  const words = title?.trim() ?? '';
  return words === '' ? item : { ...item, title: titleBeyondName(words, item.name) };
}

/* ---------------------------------------------------------------- reviewed */

/** REVIEWED MEANS A VERDICT OR SAVED WORDS, and nothing else. An opened item is
 *  opened. This is the one reading, so the filter, the sort and the surface
 *  cannot disagree about the word. */
export function isReviewed(item: Pick<LockerItem, 'review'>): boolean {
  return item.review !== null && markIsReview(item.review);
}

/* ---------------------------------------------------------------- the rows */

/** THE REVIEW A ROW SHOWS, carried WHOLE from one reference: verdict, words,
 *  revision, standing and the moment he gave it travel together so they cannot
 *  describe two events. Astra's audit (finding 3) reproduced the split: the
 *  verdict taken from the first review by ANY activity and the moment taken as
 *  the maximum across references drew an older Pass with a newer Fail's clock. */
export interface LockerRowReview extends LockerReview {
  /** When THIS verdict was given, the same reference's own reviewed moment. */
  at: LockerMoment;
  /** The reference it was read off, by {@link LockerItem.id}. */
  referenceId: string;
}

/** THE THUMB A ROW SHOWS, with where it came from, so a surface can tell an
 *  earlier preview from the current reference: the revision the thumb depicts
 *  and the reference that carried it. A thumb whose `referenceId` is not the
 *  head's, or whose revision differs from the head's, previews older bytes. */
export interface LockerRowThumb extends LockerThumb {
  revision: LockerRevision;
  referenceId: string;
}



export interface LockerRowTitle {
  words: string;
  referenceId: string;
}

/** THE VIEWER FACTS A ROW SHOWS, and the reference that vouched for them. A
 *  fold that kept the subtype on a reference the surface never reads is a
 *  subtype the surface still has to guess: the head of a judged sound is
 *  frequently a later OPEN, which knows nothing about it. */
export interface LockerRowMedia extends LockerMedia {
  referenceId: string;
}

/** One target on one shelf, with every reference to it behind it. Every
 *  reference resolves to the same target ({@link lockerFoldKey}), so opening
 *  the head opens what any of them would. */
export interface LockerRow {
  /** {@link lockerFoldKey} of every reference. */
  key: string;
  /** The reference with the latest known activity, the one the row opens. */
  head: LockerItem;
  /** Every reference, latest activity first, the head included. Not versions:
   *  nobody kept the earlier bytes. */
  references: LockerItem[];
  /** Each of these three is the latest KNOWN one across the references, or
   *  unknown with the head's reason when none is. */
  generated: LockerMoment;
  delivered: LockerMoment;
  opened: LockerMoment;
  /** THE MOMENT OF THE REVIEW THE ROW SHOWS, the same as `review.at`, so the
   *  verdict and the clock cannot come from different references. Only when
   *  no reference carries a review does this fall back to the latest known
   *  reviewed moment across them, which no reader today produces. */
  reviewed: LockerMoment;
  /** The review with the latest known moment among the references that carry
   *  one, unknown moments after known ones, or null. Whole, with its moment. */
  review: LockerRowReview | null;
  /** The words the row is recognised by: the head's own title when it has
   *  one, else the first any reference carries in activity order. Null when no
   *  reference ever earned any, and the surface draws {@link LockerItem.name}. */
  title: LockerRowTitle | null;
  /** The first thumb any reference carries, with its provenance, or null. */
  thumb: LockerRowThumb | null;
  /** The viewer facts of the first reference that carries any, or null. Read
   *  the same way as the thumb and for the same reason, and separately from
   *  it, because a sound has facts and no thumbnail. */
  media: LockerRowMedia | null;
  /** The latest known moment and its verb, for "Opened today". */
  activity: { kind: LockerActivityKind; at: number } | null;
}

function activityAt(item: Pick<LockerItem, LockerActivityKind>): number | null {
  return latestActivity(item)?.at ?? null;
}

/** Newest activity first; the unknown after every known; a stable name order
 *  behind that so two runs draw the same shelf. */
function byActivity(a: LockerItem, b: LockerItem): number {
  const at = compareKnownDesc(activityAt(a), activityAt(b));
  return at !== 0 ? at : byName(a, b);
}

/** THE REVIEW'S OWN ORDERING: the reference reviewed latest first, an unknown
 *  reviewed moment after every known one, and a tie among unknowns broken by
 *  the reference's activity so the choice is stable. A review is never chosen
 *  by an open or a delivery that happened to it later. */
function byReviewedMoment(a: LockerItem, b: LockerItem): number {
  const at = compareKnownDesc(knownAt(a.reviewed), knownAt(b.reviewed));
  return at !== 0 ? at : byActivity(a, b);
}

/** The review a row shows: chosen by the review's own clock and carried whole
 *  off that one reference. Null when no reference carries a review. */
function rowReview(references: readonly LockerItem[]): LockerRowReview | null {
  const reviewed = references.filter((item) => item.review !== null).sort(byReviewedMoment);
  const chosen = reviewed[0];
  if (!chosen || chosen.review === null) return null;
  return { ...chosen.review, at: chosen.reviewed, referenceId: chosen.id };
}

/** The thumb a row shows, the first any reference carries in activity order,
 *  with the revision and the reference it came from. */
function rowThumb(references: readonly LockerItem[]): LockerRowThumb | null {
  const carrier = references.find((item) => item.thumb !== null);
  if (!carrier || carrier.thumb === null) return null;
  return { ...carrier.thumb, revision: carrier.revision, referenceId: carrier.id };
}

/** The title a row shows, the first any reference carries in activity order,
 *  which is the head's own whenever the head has one. Explicit, so the overlay
 *  does not invent a second fold to find the words. */
function rowTitle(references: readonly LockerItem[]): LockerRowTitle | null {
  const carrier = references.find((item) => item.title !== null);
  return carrier && carrier.title !== null
    ? { words: carrier.title, referenceId: carrier.id }
    : null;
}

/** The viewer facts a row shows, the first any reference carries in activity
 *  order, with the reference that carried them. */
function rowMedia(references: readonly LockerItem[]): LockerRowMedia | null {
  const carrier = references.find((item) => item.media !== null);
  if (!carrier || carrier.media === null) return null;
  return { ...carrier.media, referenceId: carrier.id };
}

/**
 * FOLD REPEATED REFERENCES TO ONE TARGET INTO ONE ROW. A file delivered twice
 * and opened once is one row with three references behind it, the row standing
 * where its newest activity stands. The same name that resolves to ANOTHER
 * target is another row: Astra's own line, "no automatic merging of Mac and
 * server copies merely because their filenames match", and the fold key
 * carries the resolved target ({@link lockerFoldKey}).
 *
 * The row's verdict is chosen by the review's own clock and carried whole
 * ({@link rowReview}); `reviewed` is that review's moment, so the two cannot
 * describe different events. The title ({@link rowTitle}), the thumb
 * ({@link rowThumb}) and the viewer facts ({@link rowMedia}) are each chosen
 * here and each say which reference they came off, so a surface reads one row
 * and never folds a second time to find the words or the picture.
 */
export function groupLocker(items: readonly LockerItem[]): LockerRow[] {
  const byKey = new Map<string, LockerItem[]>();
  for (const item of items) {
    const key = lockerFoldKey(item);
    const held = byKey.get(key);
    if (held) held.push(item);
    else byKey.set(key, [item]);
  }
  const rows: LockerRow[] = [];
  for (const [key, held] of byKey) {
    const references = [...held].sort(byActivity);
    const head = references[0];
    const merged = (kind: LockerActivityKind): LockerMoment =>
      references.reduce<LockerMoment>((best, item) => laterMoment(best, item[kind]), head[kind]);
    const review = rowReview(references);
    const moments = {
      generated: merged('generated'),
      delivered: merged('delivered'),
      opened: merged('opened'),
      reviewed: review ? review.at : merged('reviewed'),
    };
    rows.push({
      key,
      head,
      references,
      ...moments,
      review,
      title: rowTitle(references),
      thumb: rowThumb(references),
      media: rowMedia(references),
      activity: latestActivity(moments),
    });
  }
  return rows.sort(byRecent);
}

/* --------------------------------------------------------------- the query */

export type LockerFilter = 'all' | 'documents' | 'media' | 'reviewed';
export type LockerSort = 'recent' | 'generated' | 'reviewed' | 'name' | 'kind';

/** Recent activity, which is what he sees first and what "Opened today" reads. */
export const DEFAULT_LOCKER_SORT: LockerSort = 'recent';

/** Is any reference on the row reviewed? One is enough: the shelf shows the
 *  file, and a file he judged once is a file he judged. */
export function rowIsReviewed(row: Pick<LockerRow, 'references'>): boolean {
  return row.references.some(isReviewed);
}

export function filterLocker(rows: readonly LockerRow[], filter: LockerFilter): LockerRow[] {
  switch (filter) {
    case 'all': return [...rows];
    case 'documents': return rows.filter((row) => row.head.kind === 'document');
    case 'media': return rows.filter((row) => row.head.kind === 'media');
    case 'reviewed': return rows.filter(rowIsReviewed);
  }
}

/** The words a search reads: the title, the file name, and the path, on every
 *  reference. Nothing else, so a search cannot match a reason string. */
function searchable(row: Pick<LockerRow, 'references'>): string {
  return row.references
    .flatMap((item) => [item.title ?? '', item.name, item.location.path])
    .join('\n')
    .toLowerCase();
}

/** Every word of the query, anywhere in the title, the file name or the path.
 *  Blank matches everything. */
export function searchLocker(rows: readonly LockerRow[], query: string): LockerRow[] {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== '');
  if (words.length === 0) return [...rows];
  return rows.filter((row) => {
    const text = searchable(row);
    return words.every((word) => text.includes(word));
  });
}

/* ---------------------------------------------------------------- the sort */

/** Newest first among the known, then the unknown, which never take a number. */
function compareKnownDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

const KIND_ORDER: Record<LockerKind, number> = { document: 0, media: 1, other: 2 };

function byName(a: Pick<LockerItem, 'name' | 'id'>, b: Pick<LockerItem, 'name' | 'id'>): number {
  const names = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  return names !== 0 ? names : a.id.localeCompare(b.id);
}

function byRowName(a: LockerRow, b: LockerRow): number {
  const names = byName(a.head, b.head);
  return names !== 0 ? names : a.key.localeCompare(b.key);
}

function byRecent(a: LockerRow, b: LockerRow): number {
  const at = compareKnownDesc(a.activity?.at ?? null, b.activity?.at ?? null);
  return at !== 0 ? at : byRowName(a, b);
}

function byGenerated(a: LockerRow, b: LockerRow): number {
  const at = compareKnownDesc(knownAt(a.generated), knownAt(b.generated));
  return at !== 0 ? at : byRowName(a, b);
}

/** Reviewed rows first, the ones with a known moment newest first, then the
 *  reviewed rows whose moment is unknown, then everything he has not judged. An
 *  unknown review moment is the common case today (rule 3 in the header), so
 *  the reviewed rows must not fall behind the unreviewed ones for want of a
 *  clock. */
function byReviewed(a: LockerRow, b: LockerRow): number {
  const ra = rowIsReviewed(a);
  const rb = rowIsReviewed(b);
  if (ra !== rb) return ra ? -1 : 1;
  const at = compareKnownDesc(knownAt(a.reviewed), knownAt(b.reviewed));
  return at !== 0 ? at : byRowName(a, b);
}

function byKind(a: LockerRow, b: LockerRow): number {
  const kinds = KIND_ORDER[a.head.kind] - KIND_ORDER[b.head.kind];
  return kinds !== 0 ? kinds : byRowName(a, b);
}

const SORTS: Record<LockerSort, (a: LockerRow, b: LockerRow) => number> = {
  recent: byRecent,
  generated: byGenerated,
  reviewed: byReviewed,
  name: byRowName,
  kind: byKind,
};

export function sortLocker(rows: readonly LockerRow[], sort: LockerSort = DEFAULT_LOCKER_SORT): LockerRow[] {
  return [...rows].sort(SORTS[sort]);
}

/* --------------------------------------------------------- presentation */

/** THE MACHINE A SURFACE MAY DRAW. {@link LockerMachine} with one more arm:
 *  `elsewhere` is a named box whose name is not a word this app will print.
 *  A record's host field is free text a lane wrote, so it is checked here
 *  rather than trusted (Astra's audit, finding 6). */
export type LockerDisplayMachine =
  | { kind: 'mac' }
  | { kind: 'hub' }
  | { kind: 'estate' }
  | { kind: 'host'; host: string }
  | { kind: 'elsewhere' };

/** A host a surface may print: a name, in the characters a host name and the
 *  estate's own `user@address` spelling are made of, no longer than a DNS
 *  label. Nothing with a space, a slash or a colon in it, and nothing as long
 *  as a sha256. */
const HOST_WORD = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,62}$/;

/** The machine, safe to draw. His Mac and the workspace server are closed words
 *  already; a named box keeps its name only when the record spelled one. */
export function lockerDisplayMachine(machine: LockerMachine): LockerDisplayMachine {
  if (machine.kind !== 'host') return machine;
  return HOST_WORD.test(machine.host) ? machine : { kind: 'elsewhere' };
}

/** WHAT A SURFACE MAY DRAW ABOUT ONE THING ON THE SHELF, and it should read
 *  nothing else off an item. The name is the file's own and is not a path;
 *  the steward's version one draws it beside the title on purpose. */
export interface LockerDisplay {
  kind: LockerKind;
  name: string;
  title: string | null;
  machine: LockerDisplayMachine;
}

export function lockerDisplay(
  item: Pick<LockerItem, 'kind' | 'name' | 'title' | 'machine'>,
): LockerDisplay {
  return {
    kind: item.kind,
    name: item.name,
    title: item.title,
    machine: lockerDisplayMachine(item.machine),
  };
}

/** The same for a ROW, which is what a shelf actually draws: the row's own
 *  title selection ({@link LockerRowTitle}) rather than the head's, because a
 *  head that is an open carries no words. */
export function lockerRowDisplay(row: Pick<LockerRow, 'head' | 'title'>): LockerDisplay {
  return { ...lockerDisplay(row.head), title: row.title?.words ?? null };
}

/** HOW MANY RECORDS FELL OUT, UNDER EACH CLOSED REASON. The one thing a
 *  surface may say about an exclusion: {@link LockerExclusion.why} and
 *  `source` name lanes, threads and a lane's own words, which is exactly the
 *  operator text the ruling keeps off a surface. */
export interface LockerFaultCount {
  reason: LockerExclusion['reason'];
  count: number;
}

/** The order they draw in: whose it is, what it is, then the two the app could
 *  not read. */
const FAULT_ORDER: readonly LockerExclusion['reason'][] = ['no-owner', 'not-a-file', 'no-body', 'unresolved'];

/** The faults a surface may draw, in a fixed order, with the empty ones left
 *  out so a shelf with nothing missing says nothing. */
export function lockerFaults(excluded: readonly LockerExclusion[]): LockerFaultCount[] {
  return FAULT_ORDER
    .map((reason) => ({ reason, count: excluded.filter((one) => one.reason === reason).length }))
    .filter((one) => one.count > 0);
}

/** The shelf as the toolbar asks for it: filtered, searched, sorted, in that
 *  order. Defaults are the toolbar's own: everything, no words, recent. */
export function queryLocker(
  rows: readonly LockerRow[],
  query: { filter?: LockerFilter; search?: string; sort?: LockerSort } = {},
): LockerRow[] {
  return sortLocker(
    searchLocker(filterLocker(rows, query.filter ?? 'all'), query.search ?? ''),
    query.sort ?? DEFAULT_LOCKER_SORT,
  );
}
