

import { useSyncExternalStore } from 'react';
import { zoneLabel, zoneOffsetMinutes } from './macClock';
import { savedSentence } from './actWords';
import { macOffsetMs, macZone } from './macClock';

/* ------------------------------------------------------------------------------------------------------------------
 * WHAT A THING IS.
 * --------------------------------------------------------------------------------------------------------------- */

/** WHAT A FILED THING IS, in the order the kind keys are drawn: what it is to him, never its file's ending alone. A
 *  logo in any setting is a Logo; a presentation is a Deck whatever its format; a page that runs in SIMUX is a
 *  Prototype. */
export const DRIVE_KINDS = [
  'logo', 'prototype', 'document', 'pdf', 'picture', 'film', 'page', 'sheet', 'deck', 'link', 'sound', 'file',
] as const;

export type DriveKind = (typeof DRIVE_KINDS)[number];

 
export const DRIVE_KIND_WORDS: Readonly<Record<DriveKind, { one: string; many: string }>> = {
  logo: { one: 'Logo', many: 'Logos' },
  prototype: { one: 'Prototype', many: 'Prototypes' },
  document: { one: 'Document', many: 'Documents' },
  pdf: { one: 'PDF', many: 'PDFs' },
  picture: { one: 'Picture', many: 'Pictures' },
  film: { one: 'Film', many: 'Films' },
  page: { one: 'Page', many: 'Pages' },
  sheet: { one: 'Sheet', many: 'Sheets' },
  deck: { one: 'Deck', many: 'Decks' },
  link: { one: 'Web link', many: 'Web links' },
  sound: { one: 'Sound', many: 'Sounds' },
  file: { one: 'File', many: 'Files' },
};

/** A kind from the address bar's word ("logos", "pdfs", "prototype"), or null. */
export function driveKindOf(word: string | null | undefined): DriveKind | null {
  const said = (word ?? '').trim().toLowerCase();
  if (said === '') return null;
  for (const kind of DRIVE_KINDS) {
    const words = DRIVE_KIND_WORDS[kind];
    if (said === kind || said === words.one.toLowerCase() || said === words.many.toLowerCase()) return kind;
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE CANONICAL TREES: one per kind of project, created empty the moment a project and its Lead are made.
 * --------------------------------------------------------------------------------------------------------------- */

export type ProjectKind = 'event' | 'store' | 'app' | 'pr' | 'proposal' | 'estate';

/** What each kind of project is, in a sentence's words ("Tyrell Film Festival is an event"). */
export const PROJECT_KIND_WORDS: Readonly<Record<ProjectKind, string>> = {
  event: 'an event',
  store: 'an online store',
  app: 'an app',
  pr: 'a PR client',
  proposal: 'a proposal',
  estate: 'an estate project',
};

/** One top level folder of a canonical tree: its name and what goes in it. */
export interface CanonFolder {
  name: string;
  holds: string;
}

/** THE CANONICAL TREE FOR EACH KIND OF PROJECT, the same lists FILING-RULES.md gives: the top level folders, in order,
 *  and one line of what goes where. An event's is the Tyrell Lead's own tree, the model. Every kind also keeps one
 *  folder apart for legal and financial papers, shown by name only. */
export const CANONICAL_TREES: Readonly<Record<ProjectKind, readonly CanonFolder[]>> = {
  event: [
    { name: 'Start here', holds: 'One page that maps the folder.' },
    { name: 'Brand and logo', holds: 'The logo in every format and setting, and the brand guide.' },
    { name: 'Press and media', holds: 'Press releases, the media kit, photos and video.' },
    { name: 'Sponsors and partners', holds: 'The sponsor presentation, packages and pitch angles.' },
    { name: 'Charities', holds: 'Documents for charity partners.' },
    { name: 'Programme', holds: 'Films and screenings, the jury and the awards night, named for the season (Season 3 programme).' },
    { name: 'Tickets', holds: 'Ticket information, once it is ready.' },
    { name: 'Website, social media and ads', holds: 'Site material and prototypes, posts and approved ads.' },
    { name: 'Meetings', holds: 'Agendas, minutes and recaps.' },
    { name: 'Operating procedures', holds: 'How things are run, added as each is written.' },
  ],
  store: [
    { name: 'Start here', holds: 'One page that maps the folder.' },
    { name: 'Brand and logo', holds: 'The logo in every format and setting, and the brand guide.' },
    { name: 'Store', holds: 'The live store, its pages and theme, and store prototypes.' },
    { name: 'Products', holds: 'Product photos, copy and the catalogue.' },
    { name: 'Ads', holds: 'Approved ads, creatives and campaign plans.' },
    { name: 'Social media and email', holds: 'Posts, footage and email campaigns.' },
    { name: 'Reports', holds: 'Sales, funnel and ad results.' },
    { name: 'Meetings', holds: 'Agendas, minutes and recaps.' },
    { name: 'Operating procedures', holds: 'How the store is run, added as each is written.' },
  ],
  app: [
    { name: 'Start here', holds: 'One page that maps the folder.' },
    { name: 'Brand and logo', holds: 'The logo, the app icon and the design system.' },
    { name: 'Product', holds: 'What the app does: specs, flows and decisions.' },
    { name: 'Prototypes', holds: 'Every prototype, newest first, each with its earlier versions folded.' },
    { name: 'Releases', holds: 'Builds, patch notes and store listings.' },
    { name: 'Marketing', holds: 'The site, launch material and posts.' },
    { name: 'Users and support', holds: 'First user rounds, feedback and help pages.' },
    { name: 'Meetings', holds: 'Agendas, minutes and recaps.' },
  ],
  pr: [
    { name: 'Start here', holds: 'One page that maps the folder.' },
    { name: 'Brand and logo', holds: 'The client’s logo and brand guide.' },
    { name: 'Press releases', holds: 'Every release, one current version each.' },
    { name: 'Media kit', holds: 'The kit, biographies and approved photos.' },
    { name: 'Coverage', holds: 'Published pieces and reports.' },
    { name: 'Events and interviews', holds: 'Briefs, run sheets and recordings.' },
    { name: 'Meetings', holds: 'Agendas, minutes and recaps.' },
  ],
  proposal: [
    { name: 'Start here', holds: 'One page that maps the folder.' },
    { name: 'Proposal', holds: 'The current proposal site or deck, built to R-PROP-01.' },
    { name: 'Their brand', holds: 'The logos and pictures the prospect gave us.' },
    { name: 'Research', holds: 'What we found about them and their market.' },
    { name: 'Meetings', holds: 'Agendas, minutes and recaps.' },
  ],
  estate: [
    { name: 'Start here', holds: 'One page that maps the folder.' },
    { name: 'Plans and decisions', holds: 'Plans, rulings and the reasons for them.' },
    { name: 'Builds and prototypes', holds: 'What was built, with its prototypes and versions.' },
    { name: 'Reports', holds: 'Measurements, audits and reviews.' },
    { name: 'Operating procedures', holds: 'How the work is run, added as each is written.' },
  ],
};

/* ------------------------------------------------------------------------------------------------------------------
 * THE RECORD.
 * --------------------------------------------------------------------------------------------------------------- */

/** HOW A FILED THING OPENS, the way SIMUX opens it everywhere else:
 *   doc   a file on the project's machine, in SIMUX's reader (a PDF in the stage's own PDF view, a picture whole and
 *         never above true size, words as text); its sha and size, when known, put it on the design stage as an option
 *   page  a page that runs on the design stage, the lane's chat on its left, by the note that handed it over
 *   web   an address, in that lane's browser on its stage */
export type DriveOpen =
  | { kind: 'doc'; path: string; sha256?: string; w?: number; h?: number }
  | { kind: 'page'; path: string; sha256: string; w: number; h: number; note: string }
  | { kind: 'web'; address: string };

/** One format a thing can be downloaded in: its words ("PNG, 2048 px") and its file. The first is the default. */
export interface DriveFormat {
  label: string;
  path: string;
}

/** ONE FILING: one thing put into the folder at one moment. The filings of one thing are its versions. */
export interface DriveFiling {
  /** The thing's own key: filings that share it are one thing's versions. Never drawn. */
  thing: string;
  /** Its name in plain words: never a file name, a date or a code. */
  name: string;
  kind: DriveKind;
  /** The folder it is filed in, by id. */
  folder: string;
  /** When it was filed, epoch ms. */
  at: number;
  /** The date its own name carried on the shared Drive ("Sponsor presentation, 7 Nov 2026.pdf"), epoch ms at the SAST
   *  day's start, when it differs from the day it was filed; the date column shows it. */
  dated?: number;
  /** The lane that filed it, by its address. */
  lane: string;
  /** WHAT IT IS TO HIM, when that is more than its format: a living kind's word ("Agenda", "Report", "Brief"), drawn in
   *  the kind's place on its tile and its details. Without it the kind's own word is drawn ("PDF", "Page"). */
  what?: string;
  /** What this version is, or what changed, in the lane's own words: one line. */
  said?: string;
  /** How it opens, or null: the record is kept, and its file was replaced by a newer version. */
  open: DriveOpen | null;
  /** The formats it can be downloaded in, the default first. None: it is a link, or its file was replaced. */
  formats?: readonly DriveFormat[];
  /** The key of its thumbnail, for the drive's own loader ({@link ProjectDrive.thumb}). */
  thumb?: string;
  /** More words search reads: what it is about. */
  words?: string;
  /** Its size in bytes, when it is one file. */
  bytes?: number;
  /** Only in SIMUX: a thing the shared Drive cannot hold (a prototype that runs on the stage). */
  simuxOnly?: boolean;
  /** THE NOTE THAT HANDED IT OVER, by its machine, its lane's address (the one it was filed under, which a renamed lane
   *  no longer carries) and its file: the note's own door opens it as the inbox does (components/projectDrive/driveOpen). */
  note?: { host: string; lane: string; file: string };
  /** It is its note's main delivery, the one the note's own door opens (lib/primaryAction `primaryDeliveryIndex`). */
  main?: boolean;
  /** Its note hands it as a prototype (lib/projectRecord `RecordFiling.prototype`): it offers Open as prototype. */
  prototype?: boolean;
  /** No lane named this thing: SIMUX read it from the notes (lib/projectFiling), and its Lead has not filed it. */
  unfiled?: boolean;
}

/** One folder of the tree. A null parent is the project's own top level. */
export interface DriveFolder {
  id: string;
  parent: string | null;
  /** Its name in plain words, the tree's number gone (the order keeps it). */
  name: string;
  /** Its place among its siblings: the canonical order. */
  order: number;
  /** One line of what goes in it, from the Lead's own map. */
  about?: string;
  /** Kept apart and shown by name only (the legal and financial papers): nothing inside is ever listed. */
  sealed?: boolean;
}

/** A PROJECT'S FOLDER. */
export interface ProjectDrive {
  projectId: string;
  /** The folder's name, the project's own ("Tyrell Film Festival"). */
  name: string;
  /** What kind of project it is, and so which canonical tree it keeps; null while nobody has filed into a tree or written
   *  its kind down, and then no kind's tree is drawn (a wrong tree misleads more than a short one). */
  kind: ProjectKind | null;
  /** The lane that keeps it, by its address: the project's Lead. */
  keptBy: string;
  /** The shared Drive it mirrors: its name in words and its address. */
  mirror?: { label: string; href: string };
  /** When the Lead last tidied it, epoch ms. */
  tidiedAt?: number;
  /** THE FOLDER WHERE A THING WAITS FOR THE LEAD'S DAILY TIDY ("To file"), by id: what the filer could not place. Its
   *  things are kept off the Latest shelf until they have a home. None: every thing has a home. */
  toFile?: string;
  /** The name SIMUX shows for a lane that filed something, by the address it filed under, for an address no lane on the
   *  left side carries any more (a lane renamed since). */
  laneNames?: Readonly<Record<string, string>>;
  folders: readonly DriveFolder[];
  filings: readonly DriveFiling[];
  /** A thumbnail by its key, as a picture's address, or null. Loaded when first drawn. */
  thumb?: (key: string) => Promise<string | null>;
  /** A PAGE'S WORDS FOR ITS FIRST SCREEN, by its file: the page drawn small and still on its tile, in a frame that runs
   *  none of its scripts (components/projectDrive/PagePicture); null when it has none to give. */
  page?: (path: string) => Promise<string | null>;
  /** A NAME THE PROJECT DOES NOT GO BY (lib/projectFiling `privateWordOf`): a page whose first screen carries it is not
   *  pictured. None: every page may be. */
  privateName?: RegExp;
  /** Made ready before it opens (its bytes fetched where they are not yet near). */
  ready?: (filing: DriveFiling) => Promise<void>;
  /** THE FOLDER'S OWN WAY TO OPEN AN ADDRESS, from whoever names the folder, where it has a better door than the lane's
   *  browser (a page that runs outside the app opens it in a tab of its own); true when it opened it. None: the lane's
   *  browser opens it, on its stage. */
  openWeb?: (address: string) => boolean;
}

/** ONE THING IN THE FOLDER: its newest filing, and the earlier ones folded under it. */
export interface DriveItem {
  /** The thing's key. */
  id: string;
  current: DriveFiling;
  /** The earlier versions, newest first. */
  earlier: readonly DriveFiling[];
}

/* ------------------------------------------------------------------------------------------------------------------
 * ONE CURRENT VERSION.
 * --------------------------------------------------------------------------------------------------------------- */

/** THE FILINGS FOLDED INTO THINGS: one item per `thing`, its newest filing current and the rest under it, newest first.
 *  Two filings at one moment keep the order they were given in, the later one newer. Items come in the order their
 *  things were first seen. */
export function foldVersions(filings: readonly DriveFiling[]): DriveItem[] {
  const groups = new Map<string, Array<{ filing: DriveFiling; index: number }>>();
  filings.forEach((filing, index) => {
    const list = groups.get(filing.thing);
    if (list === undefined) groups.set(filing.thing, [{ filing, index }]);
    else list.push({ filing, index });
  });
  const items: DriveItem[] = [];
  for (const [id, list] of groups) {
    const sorted = [...list].sort((a, b) => (b.filing.at - a.filing.at) || (b.index - a.index)).map((x) => x.filing);
    items.push({ id, current: sorted[0]!, earlier: sorted.slice(1) });
  }
  return items;
}

const folded = new WeakMap<ProjectDrive, DriveItem[]>();

/** The drive's things, folded once per drive. */
export function driveItems(drive: ProjectDrive): readonly DriveItem[] {
  const known = folded.get(drive);
  if (known !== undefined) return known;
  const items = foldVersions(drive.filings);
  folded.set(drive, items);
  return items;
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE TREE.
 * --------------------------------------------------------------------------------------------------------------- */

/** A folder by its id, or null. */
export function folderById(drive: ProjectDrive, id: string | null): DriveFolder | null {
  if (id === null) return null;
  return drive.folders.find((f) => f.id === id) ?? null;
}

/** A folder's own folders, in the canonical order. */
export function childFolders(drive: ProjectDrive, parent: string | null): DriveFolder[] {
  return drive.folders.filter((f) => f.parent === parent).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/** The folders from the top down to this one, this one last; empty for the top level. */
export function folderTrail(drive: ProjectDrive, id: string | null): DriveFolder[] {
  const trail: DriveFolder[] = [];
  let at = folderById(drive, id);
  const seen = new Set<string>();
  while (at !== null && !seen.has(at.id)) {
    seen.add(at.id);
    trail.unshift(at);
    at = folderById(drive, at.parent);
  }
  return trail;
}

/** A folder's place in words, from the top: "Brand and logo, Logo master files". */
export function folderWords(drive: ProjectDrive, id: string | null): string[] {
  return folderTrail(drive, id).map((f) => f.name);
}

/** True when `id` is `root` or inside it. The top level (null) holds everything. */
export function inFolder(drive: ProjectDrive, root: string | null, id: string): boolean {
  if (root === null) return true;
  return folderTrail(drive, id).some((f) => f.id === root);
}

/** True when the folder or one it sits in is sealed. */
export function sealedFolder(drive: ProjectDrive, id: string | null): boolean {
  return folderTrail(drive, id).some((f) => f.sealed === true);
}

/** The things filed right in this folder (none in a sealed one). */
export function itemsIn(drive: ProjectDrive, folder: string | null): DriveItem[] {
  if (folder !== null && sealedFolder(drive, folder)) return [];
  return driveItems(drive).filter((item) => item.current.folder === folder);
}

/** Every thing in this folder and the folders under it (none in a sealed one). */
export function itemsUnder(drive: ProjectDrive, folder: string | null): DriveItem[] {
  return driveItems(drive).filter((item) => inFolder(drive, folder, item.current.folder) && !sealedFolder(drive, item.current.folder));
}

/** How many things a folder holds, its folders' things included. */
export function folderCount(drive: ProjectDrive, folder: string): number {
  return itemsUnder(drive, folder).length;
}

/** A thing in To file that stands on the Latest shelf all the same: no lane has named it yet, and its own words name a
 *  living kind (its `what`, lib/projectRecord `LIVING_KIND_WORDS`). Its tile says where it waits. */
export function waitsOnShelf(item: DriveItem): boolean {
  return item.current.unfiled === true && item.current.what !== undefined;
}

/** The most tiles the Latest shelf draws: the living things changed most lately. */
export const LATEST_MAX = 8;

/** THE LATEST SHELF: one item per living thing, its current version only, newest change first whatever the folder's
 *  sort, at most `max`. A thing that waits in To file, or sits in a folder kept apart, is not on it. */
export function latestItems(drive: ProjectDrive, max: number = LATEST_MAX): DriveItem[] {
  const living = driveItems(drive).filter((item) => {
    const at = item.current.folder;
    if (drive.toFile !== undefined && at === drive.toFile) return waitsOnShelf(item);
    return !sealedFolder(drive, at);
  });
  return [...living].sort((a, b) => (b.current.at - a.current.at) || byName(a, b)).slice(0, Math.max(0, max));
}

/** A folder by its path of names from the top ("Brand and logo/Logo master files"), or null. The number a name may
 *  carry on the shared Drive ("01 Brand and logo") is read too, so either spelling finds it. */
export function folderAtPath(drive: ProjectDrive, path: string): DriveFolder | null {
  const names = path.split('/').map((p) => plainFolderName(p).toLowerCase()).filter((p) => p !== '');
  let parent: string | null = null;
  let found: DriveFolder | null = null;
  for (const name of names) {
    found = childFolders(drive, parent).find((f) => f.name.toLowerCase() === name) ?? null;
    if (found === null) return null;
    parent = found.id;
  }
  return found;
}

/* ------------------------------------------------------------------------------------------------------------------
 * PLAIN NAMES: the shared Drive's "01 Brand and logo" and "Sponsor presentation, 7 Nov 2026.pdf" read as words, the date
 * kept apart for the date column.
 * --------------------------------------------------------------------------------------------------------------- */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
const DAY_MS = 86_400_000;

/** A folder's name without the number the shared Drive orders it by: "01 Brand and logo" reads "Brand and logo". */
export function plainFolderName(name: string): string {
  return name.replace(/^\s*\d{1,3}[\s._-]+/, '').trim();
}

/** A FILE'S NAME AS WORDS, AND ITS DATE: "Sponsor presentation, 7 Nov 2026.pdf" reads "Sponsor presentation", dated 7 Nov
 *  2026 (the SAST day's start). A name with no date keeps its words; its ending always goes. */
export function plainFileName(name: string): { title: string; dated: number | null } {
  const stem = name.replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  const m = /^(.*?),?\s+(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/.exec(stem);
  if (m !== null) {
    const month = MONTHS.indexOf(m[3]!.toLowerCase() as (typeof MONTHS)[number]);
    if (month >= 0) {
      const utc = Date.UTC(Number(m[4]), month, Number(m[2]));
      const dated = utc - macOffsetMs(utc);
      return { title: m[1]!.trim(), dated };
    }
  }
  return { title: stem, dated: null };
}

/* ------------------------------------------------------------------------------------------------------------------
 * SORT, KIND AND SEARCH.
 * --------------------------------------------------------------------------------------------------------------- */

export type DriveSort = 'name' | 'date' | 'kind';

export const DRIVE_SORTS: readonly DriveSort[] = ['name', 'date', 'kind'];

/** The day a thing is shown under: the date its name carried, else the day it was filed. */
export function shownAt(filing: DriveFiling): number {
  return filing.dated ?? filing.at;
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator('en', { numeric: true, sensitivity: 'base' }) : null;

function byName(a: DriveItem, b: DriveItem): number {
  return collator !== null ? collator.compare(a.current.name, b.current.name) : a.current.name.localeCompare(b.current.name);
}

/** Things in the order he chose: by name, newest first, or by kind and then name. */
export function sortItems(items: readonly DriveItem[], sort: DriveSort): DriveItem[] {
  const out = [...items];
  if (sort === 'date') out.sort((a, b) => (b.current.at - a.current.at) || byName(a, b));
  else if (sort === 'kind') out.sort((a, b) => (DRIVE_KINDS.indexOf(a.current.kind) - DRIVE_KINDS.indexOf(b.current.kind)) || byName(a, b));
  else out.sort(byName);
  return out;
}

/** How many things of each kind, for the kind keys, in DRIVE_KINDS' order; kinds with none are left out. */
export function kindCounts(items: readonly DriveItem[]): Array<{ kind: DriveKind; count: number }> {
  const counts = new Map<DriveKind, number>();
  for (const item of items) counts.set(item.current.kind, (counts.get(item.current.kind) ?? 0) + 1);
  return DRIVE_KINDS.filter((kind) => (counts.get(kind) ?? 0) > 0).map((kind) => ({ kind, count: counts.get(kind)! }));
}

/** Only the things of one kind; every thing when no kind is chosen. */
export function ofKind(items: readonly DriveItem[], kind: DriveKind | null): DriveItem[] {
  return kind === null ? [...items] : items.filter((item) => item.current.kind === kind);
}

/** Words as search reads them: lower case, accents and marks gone. */
export function searchWords(text: string): string[] {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').filter((w) => w !== '');
}

/** A typed word matches when it starts a word; one that ends in "s" also matches its one ("logos", "logo"). */
function wordHits(typed: string, words: readonly string[]): boolean {
  const one = typed.length > 3 && typed.endsWith('s') ? typed.slice(0, -1) : null;
  return words.some((w) => w.startsWith(typed) || (one !== null && w.startsWith(one)));
}

/** What a search found: folders first, then things, best first. */
export interface DriveFound {
  folders: DriveFolder[];
  items: DriveItem[];
}

/** SEARCH THE WHOLE FOLDER, as Drive does: every typed word must start a word of the thing's name, its kind, the folders
 *  it sits in, the lane that filed it (by `laneName`), its formats, what its newest version said, or its own words.
 *  Things whose name holds the words come first, then the rest; newer first within each. Folders are found by their
 *  own names and the names above them; a sealed folder by its name only, and nothing inside it. */
export function searchDrive(drive: ProjectDrive, query: string, laneName: (lane: string) => string = (lane) => lane): DriveFound {
  const typed = searchWords(query);
  if (typed.length === 0) return { folders: [], items: [] };
  const folders = drive.folders
    .filter((f) => !sealedFolder(drive, f.parent))
    .filter((f) => {
      const words = searchWords(folderWords(drive, f.id).join(' '));
      return typed.every((t) => wordHits(t, words));
    })
    .sort((a, b) => folderTrail(drive, a.id).length - folderTrail(drive, b.id).length || a.order - b.order);
  const scored: Array<{ item: DriveItem; score: number }> = [];
  for (const item of driveItems(drive)) {
    const c = item.current;
    if (sealedFolder(drive, c.folder)) continue;
    const nameWords = searchWords(c.name);
    const kind = DRIVE_KIND_WORDS[c.kind];
    const rest = searchWords([
      kind.one, kind.many, ...folderWords(drive, c.folder), laneName(c.lane), c.words ?? '', c.said ?? '',
      ...(c.formats ?? []).map((f) => f.label),
    ].join(' '));
    let score = 0;
    let all = true;
    for (const t of typed) {
      if (wordHits(t, nameWords)) score += 3;
      else if (wordHits(t, rest)) score += 1;
      else { all = false; break; }
    }
    if (!all) continue;
    if (nameWords.join(' ').startsWith(typed.join(' '))) score += 2;
    scored.push({ item, score });
  }
  scored.sort((a, b) => (b.score - a.score) || (b.item.current.at - a.item.current.at) || byName(a.item, b.item));
  return { folders, items: scored.map((s) => s.item) };
}

/* ------------------------------------------------------------------------------------------------------------------
 * DATES AND SIZES, as the drive says them.
 * --------------------------------------------------------------------------------------------------------------- */

const MONTH_WORDS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DAY_WORDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

 

/** A moment on the wall clock of `zone`, as a Date read through its UTC fields; SAST arithmetic for SAST itself, and
 *  UTC for a zone the engine does not know. */
function wallClock(at: number, zone: string): Date {
  const minutes = zoneOffsetMinutes(zone, at) ?? 0;
  return new Date(at + minutes * 60_000);
}

/** The zone's short name in brackets' words: "SAST", "BST", "EDT". */
function zoneWord(at: number, zone: string): string {
  return zoneLabel(zone, at);
}

/** Days from `at` to `now` on the wall clock of `zone`: 0 the same day, 1 the day before. */
function daysBefore(at: number, now: number, zone: string): number {
  const day = (d: Date): number => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((day(wallClock(now, zone)) - day(wallClock(at, zone))) / DAY_MS);
}

function clockWords(at: number, zone: string): string {
  const d = wallClock(at, zone);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())} (${zoneWord(at, zone)})`;
}

/** THE DATE COLUMN: "Today", "Yesterday", "7 Nov", or "7 Nov 2025" in another year, on the reader's own clock (`zone`,
 *  SAST when none is named). Never a bare time: the moment in full is the details' ({@link driveMoment}). */
export function driveDay(at: number, now: number, zone: string = macZone()): string {
  const diff = daysBefore(at, now, zone);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const d = wallClock(at, zone);
  const year = d.getUTCFullYear() === wallClock(now, zone).getUTCFullYear() ? '' : ` ${d.getUTCFullYear()}`;
  return `${d.getUTCDate()} ${MONTH_WORDS[d.getUTCMonth()]}${year}`;
}

/** The moment in full, the zone in brackets: "08:43 (SAST)" today, "Fri 6 Nov, 10:14 (SAST)" before. */
export function driveMoment(at: number, now: number, zone: string = macZone()): string {
  if (daysBefore(at, now, zone) === 0) return clockWords(at, zone);
  const d = wallClock(at, zone);
  return `${DAY_WORDS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_WORDS[d.getUTCMonth()]}, ${clockWords(at, zone)}`;
}

/** WHEN THE LEAD LAST KEPT IT, as the folder's foot says it: "today, 09:10 (SAST)", "yesterday, 09:10 (SAST)", or
 *  "on Fri 13 Nov, 09:10 (SAST)", on the reader's own clock. A moment ahead of `now` (a clock that ran ahead) reads as
 *  today, never as a day to come. */
export function driveKeptWhen(at: number, now: number, zone: string = macZone()): string {
  const diff = Math.max(0, daysBefore(at, now, zone));
  if (diff === 0) return `today, ${clockWords(at, zone)}`;
  if (diff === 1) return `yesterday, ${clockWords(at, zone)}`;
  const d = wallClock(at, zone);
  return `on ${DAY_WORDS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_WORDS[d.getUTCMonth()]}, ${clockWords(at, zone)}`;
}

/** A size in plain words: "386 KB", "3.7 MB". */
export function driveSize(bytes: number | undefined): string | null {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE WORDS: one place, in the app's voice, no dashes.
 * --------------------------------------------------------------------------------------------------------------- */

/** A project's name inside "Open the ___ folder": a leading "The " is dropped so a project called The Estate reads
 *  "Open the Estate folder", never "Open the The Estate folder". */
export function nameInSentence(project: string): string {
  const name = project.trim();
  const bare = name.replace(/^the\s+/i, '');
  return bare === '' ? name : bare;
}

/** A lane's name as a sentence carries it: "the Lead", else its own name ("Site"). */
function theLane(lane: string): string {
  return lane.trim().toLowerCase() === 'lead' ? 'the Lead' : lane;
}

export const DRIVE_WORDS = {
  /** The rail head's key: its name and tip. */
  key: (project: string): string => `Open the ${nameInSentence(project)} folder`,
  /** A lane header's folder key: the project's folder, and how many things he saved in this lane. */
  laneKey: (project: string, saved: number): string => (saved > 0
    ? `Open the ${nameInSentence(project)} folder, ${saved} saved by you in this lane`
    : `Open the ${nameInSentence(project)} folder`),
  /** The rail menu's row. */
  menu: 'Open project folder',
  close: 'Close',
  closeSay: 'Close the folder',
  find: 'Search this folder',
  findClear: 'Clear the search',
  keptBy: (lane: string): string => `Kept by ${theLane(lane)}`,
  tidied: (when: string): string => `tidied ${when}`,
  mirrors: (label: string): string => `Mirrors the ${label}`,
  openMirror: 'Open in Google Drive',
  folders: 'Folders',
  files: 'Files',
  all: 'All',
  kindsSay: 'Show one kind',
  sortSay: 'Sort by',
  sorts: { name: 'Name', date: 'Date', kind: 'Kind' } as Readonly<Record<DriveSort, string>>,
  grid: 'Grid',
  list: 'List',
  viewSay: 'How the folder is drawn',
  columns: { name: 'Name', kind: 'Kind', date: 'Date', lane: 'Filed by' },
  up: 'Up one folder',
  items: (n: number): string => (n === 1 ? '1 item' : `${n} items`),
  lately: 'Filed lately',
  latest: 'Latest',
  latestSay: 'The newest version of each thing in this folder, newest change first',
  savedByYou: 'Saved by you',
  savedFold: 'Hide what you saved',
  savedUnfold: 'Show what you saved',
  savedOn: (day: string): string => `Saved ${day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day}`,
  savedNone: 'Nothing saved yet. Press Save to folder on anything a lane sends you, and it waits here.',
  toFile: 'To file',
  apartFolder: 'Legal and financial',
  toFileAbout: 'What the Lead has not filed yet. The Lead files each one in the daily tidy.',
  keptLine: (lane: string, when: string): string => `Kept by ${theLane(lane)} ${when}`,
  earlierShort: (n: number): string => `${n} earlier`,
  earlierVersions: 'Earlier versions',
  earlierShow: 'Show earlier versions',
  earlierHide: 'Hide earlier versions',
  openMiss: 'SIMUX could not open this file.',
  openApart: 'Legal and financial papers are kept apart. SIMUX shows this one by name only.',
  empty: 'Nothing is filed here yet.',
  emptyKind: (kind: string): string => `No ${kind.toLowerCase()} here.`,
  sealedTitle: 'Kept apart',
  sealed: 'Legal and financial papers are kept apart from the shared folder. SIMUX shows this folder by name only.',
  results: (n: number, query: string): string => `${n === 1 ? '1 result' : `${n} results`} for “${query}”`,
  noResults: (query: string): string => `Nothing in this folder matches “${query}”.`,
  inPlace: (where: string): string => `In ${where}`,
  earlier: (n: number): string => (n === 1 ? '1 earlier version' : `${n} earlier versions`),
  hideEarlier: 'Hide earlier versions',
  current: 'Current',
  open: 'Open',
  openPrototype: 'Open as prototype',
  openPrototypeSay: 'Open it on the design stage, with the lane’s chat beside it',
  openLink: 'Open in browser',
  download: 'Download',
  downloadAs: (label: string): string => `Download, ${label}`,
  formats: 'Formats',
  saving: 'Saving',
  saved: (name: string): string => savedSentence(name),
  notSaved: 'SIMUX could not save it.',
  noOpen: 'Its file was replaced by the newer version. The record stays.',
  simuxOnly: 'Only in SIMUX: a prototype runs here, not in the shared Drive.',
  details: {
    kind: 'Kind', date: 'Date', filed: 'Filed', where: 'Where', size: 'Size', formats: 'Formats', said: 'What it is',
  },
  dated: (day: string): string => `Dated ${day}`,
  filedBy: (when: string, lane: string): string => `${when} by ${lane}`,
  detailsClose: 'Close the details',
  backToFolder: 'Back to folder',
  reading: 'Reading it',
  pictureMiss: 'SIMUX could not draw this picture.',
  before: 'The thing before',
  after: 'The thing after',
  versions: 'Versions',
  whereYouAre: 'Where you are',
  treeSay: 'Folders',
  fold: (name: string): string => `Fold ${name}`,
  unfold: (name: string): string => `Unfold ${name}`,
  rulesKey: 'How this folder is kept',
  rulesTitle: 'How this folder is kept',
  rulesKind: (name: string, kind: string): string => `${name} is ${kind}, so its folder keeps the canonical tree for that kind.`,
  rulesNoKind: (name: string): string => `No lane has filed ${name} into its canonical tree yet, so its things wait in To file until its Lead files them.`,
  rulesTree: 'The tree',
  rulesApart: 'Kept apart, shown by name only',
  rulesHead: 'The rules',
  rulesClose: 'Close the rules',
} as const;

/** THE RULES, in the panel's words: the canon file's own, said short (FILING-RULES.md). */
export const DRIVE_RULES: readonly string[] = [
  'The Lead files every delivered thing once, the same day, into this tree. SIMUX and the shared Drive carry the same tree.',
  'Names are plain words. The date lives in the record, never in the name SIMUX shows.',
  'One current version of each thing. A newer version takes its place, and the older ones fold under it, never deleted.',
  'Every thing has one home: logos under Brand and logo, prototypes beside the product they show.',
  'Things, not news: notes, status pages and drafts stay in the inbox. A draft becomes a version or goes.',
  'Legal and financial papers stay in their own folder, shown here by name only.',
  'The Lead tidies the folder every day: duplicates go, misplaced things move, empty folders keep their place.',
];

/* ------------------------------------------------------------------------------------------------------------------
 * THE REGISTRY: which project has a folder.
 * --------------------------------------------------------------------------------------------------------------- */

let drives: ReadonlyMap<string, ProjectDrive> = new Map();
let drivesStamp = 0;
const driveListeners = new Set<() => void>();

function subscribeDrives(listen: () => void): () => void {
  driveListeners.add(listen);
  return () => { driveListeners.delete(listen); };
}

/** Name a project's folder (the project's Lead keeps it); every reader redraws. */
export function registerProjectDrive(drive: ProjectDrive): void {
  const next = new Map(drives);
  next.set(drive.projectId, drive);
  drives = next;
  drivesStamp += 1;
  driveListeners.forEach((listen) => listen());
}

/** A project's folder, or null. */
export function projectDriveOf(projectId: string): ProjectDrive | null {
  return drives.get(projectId) ?? null;
}

/** A project's folder, for a component: it redraws when one is named. */
export function useProjectDrive(projectId: string): ProjectDrive | null {
  useSyncExternalStore(subscribeDrives, () => drivesStamp, () => drivesStamp);
  return projectDriveOf(projectId);
}

/** Whether a project has a folder: a yes or no, so a change elsewhere redraws nothing. */
export function useHasProjectDrive(projectId: string): boolean {
  return useSyncExternalStore(subscribeDrives, () => drives.has(projectId), () => drives.has(projectId));
}

/* ------------------------------------------------------------------------------------------------------------------
 * WHERE HE STANDS: the one folder open, kept while the app runs, so opening it again returns where he was.
 * --------------------------------------------------------------------------------------------------------------- */

export type DriveLook = 'grid' | 'list';

/** Where he stands in the open folder. */
export interface DriveView {
  projectId: string;
  /** The folder he is in; null is the top level. */
  folder: string | null;
  query: string;
  kind: DriveKind | null;
  look: DriveLook;
  sort: DriveSort;
  /** The thing whose details stand open, by its key. */
  pick: string | null;
  /** Its earlier versions are unfolded. */
  versions: boolean;
  /** The rules panel stands open. */
  rules: boolean;
  /** THE LANE HE OPENED IT FROM, by its address, when he pressed a lane's own folder key: Saved by you then opens with
   *  that lane's saves first. Null from the left side's key. */
  from: string | null;
}

let open: DriveView | null = null;
const remembered = new Map<string, DriveView>();
let openStamp = 0;
const openListeners = new Set<() => void>();

function subscribeOpen(listen: () => void): () => void {
  openListeners.add(listen);
  return () => { openListeners.delete(listen); };
}

function wrote(): void {
  openStamp += 1;
  openListeners.forEach((listen) => listen());
}

function firstView(projectId: string): DriveView {
  return { projectId, folder: null, query: '', kind: null, look: 'grid', sort: 'name', pick: null, versions: false, rules: false, from: null };
}

/** OPEN A PROJECT'S FOLDER, full screen: where he left it, or at `at`. Nothing when the project has no folder. */
export function openProjectDrive(projectId: string, at: Partial<Omit<DriveView, 'projectId'>> = {}): boolean {
  if (!drives.has(projectId)) return false;
  open = { ...(remembered.get(projectId) ?? firstView(projectId)), ...at, projectId };
  remembered.set(projectId, open);
  wrote();
  return true;
}

/** Close the open folder; where he stood is kept for the next open. */
export function closeProjectDrive(): void {
  if (open === null) return;
  remembered.set(open.projectId, open);
  open = null;
  wrote();
}

/** Change where he stands in the open folder. */
export function setDriveView(next: Partial<Omit<DriveView, 'projectId'>>): void {
  if (open === null) return;
  open = { ...open, ...next };
  remembered.set(open.projectId, open);
  wrote();
}

/** The open folder's view, or null while none is open. */
export function driveView(): DriveView | null {
  return open;
}

/** The open folder's view, for a component. */
export function useDriveView(): DriveView | null {
  useSyncExternalStore(subscribeOpen, () => openStamp, () => openStamp);
  return open;
}

/** Back to the module's first state, for a test. */
export function resetProjectDriveForTest(): void {
  drives = new Map();
  drivesStamp += 1;
  open = null;
  remembered.clear();
  openStamp += 1;
  driveListeners.forEach((listen) => listen());
  openListeners.forEach((listen) => listen());
}
