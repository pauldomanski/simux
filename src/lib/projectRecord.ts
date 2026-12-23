/* A PROJECT'S FILING RECORD, AND THE FOLDER IT DRAWS (files ask 14d2e8; the files design of 15 Nov 2026, section 2:
 * "For each delivers row it appends one line to the project's filing record (project, thing, name, kind, folder, time,
 * lane, note, path or address, checksum) ... The current version is the newest filing").
 *
 * THE RECORD'S SHAPE IS THE FILER'S ({@link RecordProject}): each thing with its newest filing (`latest`) and the earlier
 * ones, newest first, and the things that wait in To file for the Lead's daily tidy. No core keeps such a record yet, so
 * the app makes it from the project's own notes (lib/projectFiling, read by lib/projectFolder through the inbox's own
 * lane read, by host and project); the day the estate writes one, the same shape is what it hands over, and this file
 * draws it unchanged.
 *
 * WHAT THE LOADER FILLS IN ({@link driveFromRecord}), so the folder has every field it draws while the record stays
 * exactly as it was made:
 *   the tree          the canonical tree for the project's kind (lib/projectDrive `CANONICAL_TREES`), read from the
 *                     folders the record files into, only when they name the canon's own folders: a project whose
 *                     lanes name no folder and whose kind nobody wrote down draws no kind's tree at all, since a wrong
 *                     tree misleads more than a short one; then any other folder it names, the folder kept apart for
 *                     legal and financial papers (shown by name only) when the record marks any, and To file last
 *   the kind          a living kind's word for the tile ("Agenda", "Report"), and the format SIMUX draws its mark by
 *                     (a page, a PDF, a film), from the version's own file
 *   the versions      oldest first and the newest last, so the newest is current even where two share one moment
 *   the lanes         a renamed lane's filings under the address it has now, so "who filed it" is the name SIMUX shows;
 *                     the note keeps the address it was filed under, so it still opens
 *   the opening       a file by its path, an address in the lane's browser, and the note that handed it over, whose
 *                     own door opens it as the inbox does; nothing for a thing kept apart
 *   the picture       the current version's file, for the caller's own picture loader, never for a thing kept apart or
 *                     one the record marks no picture
 * Plain data: nothing here depends on one Mac, its zone or its locale. */
import {
  CANONICAL_TREES, DRIVE_WORDS, type DriveFiling, type DriveFolder, type DriveKind, type DriveOpen, type ProjectDrive,
  type ProjectKind,
} from './projectDrive';

/* ------------------------------------------------------------------------------------------------------------------
 * THE RECORD.
 * --------------------------------------------------------------------------------------------------------------- */

/** ONE FILING: one delivery of a thing. */
export interface RecordFiling {
  /** The delivery's own label, in the lane's words: what this version is. */
  name: string;
  /** The lane that filed it, by the address it filed under. */
  lane: string;
  /** When it was filed, ISO 8601 in UTC. */
  time: string;
  /** Its file on the project's host, or null for an address. */
  path?: string | null;
  /** Its address, for a page on the web or a live prototype. */
  address?: string | null;
  /** Its file's checksum, when the filer read one. */
  sha256?: string | null;
  /** The note that handed it over, by its file name in the lane's folder. */
  note?: string | null;
  /** The delivery row's own kind word (html, pdf, file, media, url). */
  deliveryKind?: string | null;
  /** The machine the note is on: blank, or absent, is the workspace server. */
  host?: string;
  /** It is its note's main delivery, the one the note's own door opens (lib/primaryAction). */
  main?: boolean;
  /** The lane's own words for its press (`action:`). */
  action?: string | null;
  /** The folder the lane named for it (`folder:`). */
  folder?: string;
  /** IT IS A PROTOTYPE, by its note (lib/projectFiling): a lane's live prototype address, or a page or an address on a note
   *  of kind prototype. Its details then offer Open as prototype (components/projectDrive/driveOpen). */
  prototype?: boolean;
}

/** ONE THING: a slot with a stable name in the project, its newest filing and the earlier ones (newest first). */
export interface RecordThing {
  id: string;
  /** Its plain name ("Meeting agenda"): the tile's title. */
  thing: string;
  /** A living kind (agenda, brief, proposal, prototype, report, deck) or the delivery's own kind. */
  kind: string;
  /** The folder it is filed in, by name ("Meetings", "To file"). */
  folder: string;
  latest: RecordFiling;
  earlier: readonly RecordFiling[];
  /** A legal or financial paper: kept apart, in the folder shown by name only, and never opened or listed. A thing the
   *  record files in that folder ("Legal and financial") is kept apart the same way. */
  apart?: boolean;
  /** No picture of it is drawn: its picture would show a name kept off his screen, or there is none to give. Its tile is
   *  words only, and it opens, downloads and is found like any other thing. */
  noPicture?: boolean;
  /** No lane named this thing: the app read it from the notes (lib/projectFiling), and its Lead has not filed it. */
  unfiled?: boolean;
}

/** ONE PROJECT'S RECORD. */
export interface RecordProject {
  id: string;
  name: string;
  things: readonly RecordThing[];
  /** The things that wait in To file for the Lead's daily tidy. */
  toFile?: readonly RecordThing[];
}

/** A lane that filed, as SIMUX shows it: its name, and the address it has now when it was renamed since. */
export interface RecordLane {
  name: string;
  now?: string;
}

/* ------------------------------------------------------------------------------------------------------------------
 * WHAT THE LOADER FILLS IN.
 * --------------------------------------------------------------------------------------------------------------- */

/** The folder a thing waits in until the Lead's tidy files it, by its id. */
export const TO_FILE_FOLDER = 'to-file';

/** The folder kept apart for legal and financial papers, by its id: shown by name only. */
export const APART_FOLDER = 'legal-and-financial';

/** The record's own name for that folder. */
const TO_FILE_NAME = 'to file';

/** A legal or financial paper: marked apart, or filed by the record in the folder kept apart. */
function keptApart(thing: RecordThing): boolean {
  return thing.apart === true || folderIdOf(thing.folder) === APART_FOLDER;
}

 
export const LIVING_KIND_WORDS: Readonly<Record<string, string>> = {
  agenda: 'Agenda',
  brief: 'Brief',
  proposal: 'Proposal',
  prototype: 'Prototype',
  report: 'Report',
  deck: 'Deck',
};

/** A folder's id from its name: "Sponsors and partners" is `sponsors-and-partners`. */
export function folderIdOf(name: string): string {
  const id = name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return id === '' ? 'folder' : id;
}

/** WHICH CANONICAL TREE THE RECORD FILES INTO: the kind whose tree holds the most of the folders it names, the first
 *  kind in the canon's order on a tie; null when it names none of the canon's folders (nobody filed into a tree yet). */
export function projectKindOf(folderNames: readonly string[]): ProjectKind | null {
  const named = [...new Set(folderNames.map((f) => f.trim().toLowerCase()))]
    .filter((f) => f !== '' && f !== TO_FILE_NAME && folderIdOf(f) !== APART_FOLDER);
  let best: ProjectKind | null = null;
  let most = 0;
  for (const kind of Object.keys(CANONICAL_TREES) as ProjectKind[]) {
    const tree = new Set(CANONICAL_TREES[kind].map((f) => f.name.toLowerCase()));
    const holds = named.filter((f) => tree.has(f)).length;
    if (holds > most) { most = holds; best = kind; }
  }
  return best;
}

const EXT = /\.([A-Za-z0-9]{1,5})$/;

/** THE FORMAT A VERSION IS DRAWN BY: its file's ending, else what kind of delivery it was. A prototype and a deck are
 *  what they are whatever their format, as the folder's kinds say. */
export function driveKindFor(thingKind: string, filing: Pick<RecordFiling, 'path' | 'address' | 'deliveryKind'>): DriveKind {
  if (thingKind === 'prototype') return 'prototype';
  if (thingKind === 'deck') return 'deck';
  const ending = EXT.exec(filing.path ?? '')?.[1]?.toLowerCase() ?? '';
  if (ending !== '') {
    if (ending === 'html' || ending === 'htm') return 'page';
    if (ending === 'pdf') return 'pdf';
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'heic'].includes(ending)) return 'picture';
    if (['mp4', 'mov', 'm4v', 'webm'].includes(ending)) return 'film';
    if (['mp3', 'wav', 'm4a', 'aac', 'ogg'].includes(ending)) return 'sound';
    if (['xlsx', 'xls', 'csv', 'numbers'].includes(ending)) return 'sheet';
    if (['pptx', 'ppt', 'key'].includes(ending)) return 'deck';
    if (['md', 'txt', 'doc', 'docx', 'rtf', 'pages'].includes(ending)) return 'document';
    return 'file';
  }
  if ((filing.address ?? '') !== '') return 'link';
  switch (filing.deliveryKind) {
    case 'html': return 'page';
    case 'pdf': return 'pdf';
    case 'media': return 'film';
    case 'url': return 'link';
    default: return 'file';
  }
}

/** The endings whose first page or frame the app can picture (lib/fileThumbnail, scripts/file-thumbnail.py), and a page,
 *  whose first screen it draws itself (components/projectDrive/PagePicture). */
const PICTURED = /\.(?:png|jpe?g|webp|gif|avif|heic|pdf|mp4|mov|m4v|webm|html?)$/i;

/** How a version opens: its file by path, or its address in the lane's browser; null with neither. */
function openOf(filing: RecordFiling): DriveOpen | null {
  const path = (filing.path ?? '').trim();
  if (path !== '') return filing.sha256 ? { kind: 'doc', path, sha256: filing.sha256 } : { kind: 'doc', path };
  const address = (filing.address ?? '').trim();
  if (address !== '') return { kind: 'web', address };
  return null;
}

/** The lane that keeps the folder: the one that filed the most, the first to file on a tie. */
function busiestLane(filings: readonly DriveFiling[]): string {
  const counts = new Map<string, number>();
  for (const f of filings) counts.set(f.lane, (counts.get(f.lane) ?? 0) + 1);
  let best = filings[0]?.lane ?? '';
  for (const [lane, n] of counts) if (n > (counts.get(best) ?? 0)) best = lane;
  return best;
}

/** THE PROJECT'S FOLDER FROM ITS RECORD: the canonical tree (when the record names one) with To file last, every thing's
 *  filings oldest first with its newest last, each with the fields the folder draws. */
export function driveFromRecord(record: RecordProject, options: {
  /** The lane that keeps the folder, by its address: the project's Lead. */
  keptBy?: string;
  /** When the Lead last tidied it, epoch ms. */
  at?: number;
  lanes?: Readonly<Record<string, RecordLane>>;
  kind?: ProjectKind | null;
  /** A thing's picture by its key (its file), as a picture's address, or null: the caller's own loader. */
  thumb?: (key: string) => Promise<string | null>;
  /** The folder's own way to open an address, where the caller has one (lib/projectDrive `ProjectDrive.openWeb`). */
  openWeb?: (address: string) => boolean;
} = {}): ProjectDrive {
  const placed = record.things ?? [];
  const waiting = record.toFile ?? [];
  const all = [...placed, ...waiting];
  const kind = options.kind ?? projectKindOf(placed.map((t) => t.folder));
  const folders: DriveFolder[] = kind === null ? [] : CANONICAL_TREES[kind].map((f, order) => ({
    id: folderIdOf(f.name), parent: null, name: f.name, order, about: f.holds,
  }));
  const known = new Set(folders.map((f) => f.id));
  for (const thing of placed) {
    const id = folderIdOf(thing.folder);
    /* The folder kept apart is the sealed one below, never an open folder of the same name. */
    if (keptApart(thing) || thing.folder.trim().toLowerCase() === TO_FILE_NAME || known.has(id)) continue;
    known.add(id);
    folders.push({ id, parent: null, name: thing.folder.trim(), order: folders.length });
  }
  if (all.some(keptApart)) {
    folders.push({ id: APART_FOLDER, parent: null, name: DRIVE_WORDS.apartFolder, order: 999, sealed: true });
  }
  folders.push({ id: TO_FILE_FOLDER, parent: null, name: DRIVE_WORDS.toFile, order: 1000, about: DRIVE_WORDS.toFileAbout });

  const lanes = options.lanes ?? {};
  const laneOf = (address: string): string => lanes[address]?.now ?? address;
  const laneNames: Record<string, string> = {};
  for (const [address, lane] of Object.entries(lanes)) {
    laneNames[address] = lane.name;
    if (lane.now !== undefined) laneNames[lane.now] = lane.name;
  }

  const filings: DriveFiling[] = [];
  const waits = new Set(waiting);
  for (const thing of all) {
    const apart = keptApart(thing);
    const pictured = !apart && thing.noPicture !== true;
    const folder = apart ? APART_FOLDER
      : waits.has(thing) || thing.folder.trim().toLowerCase() === TO_FILE_NAME ? TO_FILE_FOLDER : folderIdOf(thing.folder);
    const what = LIVING_KIND_WORDS[thing.kind];
    /* Oldest first and the newest last, so the newest is current even where two filings share one moment. */
    const versions = [...(thing.earlier ?? [])].reverse().concat([thing.latest]);
    for (const version of versions) {
      const at = Date.parse(version.time);
      if (!Number.isFinite(at)) continue;
      const said = version.name.trim();
      const key = version.sha256 ?? version.path ?? null;
      filings.push({
        thing: thing.id,
        name: thing.thing.trim() === '' ? said : thing.thing.trim(),
        kind: driveKindFor(thing.kind, version),
        folder,
        at,
        lane: laneOf(version.lane),
        ...(what !== undefined ? { what } : {}),
        ...(said !== '' ? { said } : {}),
        open: apart ? null : openOf(version),
        ...(!apart && version.note ? { note: { host: version.host ?? '', lane: version.lane, file: version.note } } : {}),
        ...(version.main === true ? { main: true } : {}),
        ...(!apart && version.prototype === true ? { prototype: true } : {}),
        ...(thing.unfiled === true ? { unfiled: true } : {}),
        ...(pictured && options.thumb !== undefined && key !== null && PICTURED.test(version.path ?? '') ? { thumb: key } : {}),
        words: [said, what ?? ''].join(' ').trim(),
      });
    }
  }
  return {
    projectId: record.id,
    name: record.name,
    kind,
    keptBy: options.keptBy ?? busiestLane(filings),
    ...(options.at !== undefined && Number.isFinite(options.at) ? { tidiedAt: options.at } : {}),
    toFile: TO_FILE_FOLDER,
    laneNames,
    folders,
    filings,
    ...(options.thumb !== undefined ? { thumb: options.thumb } : {}),
    ...(options.openWeb !== undefined ? { openWeb: options.openWeb } : {}),
  };
}
