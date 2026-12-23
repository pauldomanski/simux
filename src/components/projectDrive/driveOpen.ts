

import { reportFailure } from '../../lib/alert';
import type { AskItem } from '../../lib/ask';
import { browserProjectOf } from '../../lib/browserPage';
import { backToLane, chatInFront } from '../../lib/chatView';
import { deliveredName, downloadDelivery } from '../../lib/deliveryDownload';
import { seatForAddress } from '../../lib/laneMap';
import { stageFold } from '../../lib/laneStage';
import { browserDoorLinks, openBrowserOnStage } from '../../lib/laneStageDoor';
import { hostKey } from '../../lib/presence';
import { primaryAction } from '../../lib/primaryAction';
import {
  closeProjectDrive, type DriveFiling, type DriveFormat, type ProjectDrive,
} from '../../lib/projectDrive';
import { putNoteOnStage } from '../../lib/stageNote';
import { noteRowOf } from '../../lib/answers';
import { pressPageOf } from '../kinds/page/pageDoc';
import { openAddressDoor, openPageDoor, openPageOnStage } from '../../lib/stagePage';
import { prototypeAddress } from '../../lib/protoPort';
import { isDetailsPage } from '../kinds/slug';
import type { EvalOf } from '../../types/estate';
import { showAgent, showNoteSeat, useStore } from '../../store/useStore';
import type { Agent, Project } from '../../types/estate';

/** The project the folder belongs to, from the store. */
export function driveProject(drive: ProjectDrive): Project | null {
  return useStore.getState().projects.find((p) => p.id === drive.projectId) ?? null;
}

/** The machine the project's files live on, as a remote location names it. */
export function driveHost(drive: ProjectDrive): string {
  const project = driveProject(drive);
  return project === null ? '' : hostKey(project);
}

/** A lane's name as SIMUX shows it (never its address): the project's own lane by that address, else the name the
 *  folder's record gives an address no lane carries any more (a lane renamed since), else its last word. */
export function driveLaneName(projects: readonly Project[], drive: ProjectDrive, lane: string): string {
  const project = projects.find((p) => p.id === drive.projectId);
  const agent = project?.agents.find((a) => a.workspace === lane) ?? null;
  if (agent !== null) return agent.name;
  const named = drive.laneNames?.[lane];
  if (named !== undefined && named.trim() !== '') return named;
  const word = lane.split('-').pop() ?? lane;
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

/** WHERE A PRESS TAKES A THING: the reader over the folder, its note's own door, the design stage, the lane's browser,
 *  or a download. Null: it does not open (a legal or financial paper, or a version whose file was replaced). */
export type OpensIn = 'reader' | 'note' | 'stage' | 'browser' | 'download';

export function opensIn(filing: DriveFiling): OpensIn | null {
  const open = filing.open;
  if (open === null) return null;
  if (open.kind === 'page') return 'stage';
  if (open.kind === 'web') return 'browser';
  /* The inbox's own reading of the delivery: a file it cannot draw goes to his Downloads. */
  const press = primaryAction({
    kind: 'file', kindWord: null, label: filing.name, path: open.path, host: null, href: null, detail: null, action: null,
  });
  if (press === null || press.route === 'outside') return 'download';
  if (/\.html?$/i.test(open.path) && filing.main === true && filing.note !== undefined) return 'note';
  return 'reader';
}

/** True when a thing stands on the design stage as an option: a picture or a logo whose file the door can name, or a
 *  page the record hands with its checksum. */
function opensAsOption(filing: DriveFiling): boolean {
  const open = filing.open;
  if (open === null || open.kind === 'web' || open.sha256 === undefined) return false;
  return open.kind === 'page' || /\.(?:png|jpe?g|webp|gif|avif)$/i.test(open.path);
}

/** A prototype by its record: its note hands it as one, or the folder calls it one. */
function isPrototype(filing: DriveFiling): boolean {
  return filing.prototype === true || filing.kind === 'prototype';
}

/** The prototype address a thing at a web address runs at, by the inbox's own rule (lib/protoPort): an address on the
 *  estate's own host on a prototype port, or on another port of it for a thing that is a prototype. Null otherwise. */
function prototypeAddressOf(filing: DriveFiling): string | null {
  const open = filing.open;
  if (open === null || open.kind !== 'web') return null;
  return prototypeAddress(open.address, isPrototype(filing) ? 'prototype' : null);
}

/** A page file a prototype runs from: an HTML file, never the estate's own details page (a report, read, never run). */
function prototypePagePath(filing: DriveFiling): string | null {
  const open = filing.open;
  if (open === null || open.kind !== 'doc' || !isPrototype(filing)) return null;
  return /\.html?$/i.test(open.path) && !isDetailsPage(open.path) ? open.path : null;
}

/** True when a thing offers Open as prototype: a picture or a logo whose file the door can name, and every prototype
 *  that can run on the stage, at a web address or from a page file. */
export function opensAsPrototype(filing: DriveFiling): boolean {
  return opensAsOption(filing) || prototypeAddressOf(filing) !== null || prototypePagePath(filing) !== null;
}

/** THE SEAT A THING OPENS ON: the lane that filed it, else (a lane put away since) the lane he opened the folder from,
 *  else the project's Lead, else its first seat. Null when the project has no seat here. */
export function seatToOpenOn(drive: ProjectDrive, lane: string, from: string | null): Agent | null {
  const s = useStore.getState();
  const host = driveHost(drive);
  const own = seatForAddress(s.projects, { host, lane });
  if (own !== null) return own;
  const pressed = from === null ? null : seatForAddress(s.projects, { host, lane: from });
  if (pressed !== null) return pressed;
  const project = driveProject(drive);
  return project?.agents.find((a) => a.name.trim().toLowerCase() === 'lead') ?? project?.agents[0] ?? null;
}

/** The seat in front with its chat in front, as the header's keys do before they open something on its stage. */
function frontSeat(seat: Agent): void {
  const s = useStore.getState();
  if (!s.simpleMode) s.setSimpleMode(true);
  if (useStore.getState().agent !== seat.id) showAgent(seat.id);
  const now = useStore.getState();
  if (!chatInFront(seat.id, now.sessions[seat.id])) backToLane(seat.id, useStore.getState());
}

/** BY ITS NOTE'S OWN DOOR, as the inbox's View opens it: on its lane's stage; on the stage of the lane he came from, or
 *  the Lead's, for a lane put away since; else where the inbox opens a note. The folder steps away first, keeping his
 *  place. True when it opened. */
export function openFiledNote(drive: ProjectDrive, filing: DriveFiling, from: string | null): boolean {
  const note = filing.note;
  if (note === undefined) return false;
  closeProjectDrive();
  const st = useStore.getState();
  if (seatForAddress(st.projects, { host: note.host, lane: note.lane }) !== null && st.openNoteFull(note)) return true;
  const seat = seatToOpenOn(drive, note.lane, from);
  if (seat !== null && useStore.getState().stageProto.openOnStage) {
    if (useStore.getState().agent !== seat.id) showNoteSeat(seat.id);
    frontSeat(seat);
    stageFold(seat.id);
    /* A PRESS (components/kinds/page/pageDoc, the one freshness rule). */
    pressPageOf(noteRowOf(useStore.getState().answers, note) ?? null);
    putNoteOnStage(seat.id, { host: note.host, lane: note.lane, file: note.file, kind: 'card' });
    useStore.getState().markAnswerRead(note.lane, note.file, note.host);
    return true;
  }
  const opened = useStore.getState().openAnswer(note.lane, note.file, note.host);
  if (!opened.ok) reportFailure('SIMUX could not open this.', opened.detail);
  return opened.ok;
}

/** The file a thing's design stage note is named by: the note that handed it over, else the thing itself. */
function noteFileOf(filing: DriveFiling): string {
  if (filing.open?.kind === 'page') return filing.open.note;
  return filing.note?.file ?? `drive-${filing.thing}.md`;
}

/** ON THE DESIGN STAGE: a prototype runs as a page; a picture or a logo stands as an option. The folder steps away first,
 *  keeping his place. True when it went up. */
export async function openOnDesignStage(drive: ProjectDrive, filing: DriveFiling, from: string | null = null): Promise<boolean> {
  const open = filing.open;
  if (open === null || open.kind === 'web' || open.sha256 === undefined) return false;
  try { await drive.ready?.(filing); } catch { /* the stage says what it could not show */ }
  const host = driveHost(drive);
  const seat = seatToOpenOn(drive, filing.note?.lane ?? filing.lane, from);
  if (seat === null) {
    reportFailure('SIMUX could not open this.', 'This project has no agent here to open it beside.');
    return false;
  }
  frontSeat(seat);
  const item: AskItem = {
    id: `drive-${filing.thing}`, media: open.path, sha256: open.sha256, thumbSha256: '', posterSha256: null,
    w: open.w ?? 0, h: open.h ?? 0, kind: open.kind === 'page' ? 'page' : 'image', duration: null, alt: filing.name,
    compare: null, compareSha256: null, checks: [], refusal: null,
  };
  closeProjectDrive();
  const up = openPageOnStage({ host, lane: filing.note?.lane ?? filing.lane, file: noteFileOf(filing) }, item);
  if (!up) reportFailure('SIMUX could not put this on the stage.');
  return up;
}

/** THE NOTE A PROTOTYPE STANDS IN THE PLACE OF on its lane's stage: the note that handed it over, on its own lane's seat;
 *  for a lane put away since, the same note's file on the seat it opens on ({@link seatToOpenOn}). Null with no seat. */
function prototypeNoteOf(drive: ProjectDrive, filing: DriveFiling, from: string | null): EvalOf | null {
  const s = useStore.getState();
  const note = filing.note;
  if (note !== undefined && seatForAddress(s.projects, { host: note.host, lane: note.lane }) !== null) {
    return { host: note.host, lane: note.lane, file: note.file };
  }
  const seat = seatToOpenOn(drive, filing.lane, from);
  return seat === null ? null : { host: driveHost(drive), lane: seat.workspace, file: noteFileOf(filing) };
}

/** OPEN AS PROTOTYPE: a picture or a logo stands on the design stage as an option ({@link openOnDesignStage}); any other
 *  prototype runs on its lane's stage, the lane's chat beside it, by the door a prototype note's own press uses: an
 *  address by the address door, a page file by the page door. `otherwise` is what Open does, run where the stage cannot
 *  take it, so the key is never dead. The folder steps away once it is up. */
export async function openAsPrototype(
  drive: ProjectDrive, filing: DriveFiling, from: string | null, otherwise: () => void,
): Promise<void> {
  if (opensAsOption(filing)) {
    await openOnDesignStage(drive, filing, from);
    return;
  }
  const of = prototypeNoteOf(drive, filing, from);
  const label = filing.name;
  const address = prototypeAddressOf(filing);
  if (address !== null) {
    if (of !== null && openAddressDoor({ of, address, label })) closeProjectDrive();
    else otherwise();
    return;
  }
  const page = prototypePagePath(filing);
  /* THE PAGE DOOR IS ON THE ESTATE'S OWN SERVER (lib/stagePage `stagePageDoor`): a page on a Mac or a client box is not
   * one it serves. */
  if (page !== null && of !== null && of.host === '' && driveHost(drive) === '') {
    let up = false;
    try { up = await openPageDoor({ of, media: page, label }); } catch { up = false; }
    if (up) closeProjectDrive();
    else otherwise();
    return;
  }
  otherwise();
}

/** IN THE LANE'S BROWSER, on its stage; a tab where the stage has no browser to give. The folder steps away first. */
export function openInLaneBrowser(drive: ProjectDrive, filing: DriveFiling, from: string | null = null): void {
  const open = filing.open;
  if (open === null || open.kind !== 'web') return;
  /* The folder's own door for an address, where whoever named it gave one; the folder stays where he was. */
  if (drive.openWeb?.(open.address) === true) return;
  const seat = seatToOpenOn(drive, filing.note?.lane ?? filing.lane, from);
  closeProjectDrive();
  const st = useStore.getState();
  if (seat !== null) {
    frontSeat(seat);
    const shown = openBrowserOnStage(seat.id, { project: browserProjectOf(st.projects, seat.id), address: open.address }, {
      ensure: (project) => useStore.getState().ensureBrowserPage(project),
      addressOf: (view) => useStore.getState().browserPages[view]?.address ?? '',
      setAddress: (view, address) => useStore.getState().setBrowserAddress(view, address),
      ...browserDoorLinks(),
    });
    if (shown !== null) return;
  }
  const tab = useStore.getState().openWebTab(open.address);
  if (!tab.ok) reportFailure('SIMUX could not open this page.', tab.detail ?? '');
}

/** The formats a thing downloads in, the default first; a thing with none downloads its own file. */
export function downloadFormats(filing: DriveFiling): readonly DriveFormat[] {
  if (filing.formats !== undefined && filing.formats.length > 0) return filing.formats;
  const open = filing.open;
  return open !== null && open.kind === 'doc' ? [{ label: 'File', path: open.path }] : [];
}

/** DOWNLOAD ONE FORMAT: the file lands in Downloads, and the answer says the name it landed as. */
export async function downloadFormat(drive: ProjectDrive, format: DriveFormat): Promise<{ ok: true; name: string } | { ok: false; detail: string }> {
  try {
    const saved = await downloadDelivery({ kind: 'remote', host: driveHost(drive), path: format.path });
    return { ok: true, name: deliveredName(saved.path) };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}
