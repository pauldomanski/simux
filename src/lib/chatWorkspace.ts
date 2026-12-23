import { docKind, extensionOf, isWebUrl } from './openTarget';
import type { ChatArtifact } from '../types/chat';
import type { DocLoad } from './doc';
import { unifiedDiffFromPair } from './chatDiff';
import { localFilePath } from './htmlPage';
import type { ReadableLocation } from '../types/estate';
import {
  MAX_PANES,
  addPane,
  closePane,
  focusPane,
  nameChatWorkspace,
  openArtifact,
  openWorkspace,
  type ArtifactDoor,
  type WorkspaceState,
} from './detachedWorkspace';

export type ViewerKind =
  | 'diff' | 'file' | 'html' | 'image' | 'markdown' | 'opener' | 'pdf';

interface ViewerTabBase {
  id: string;
  kind: ViewerKind;
  title: string;
  /** WHAT THE PANE'S BAR HAS TO SAY ABOUT THIS READING, when the file did not
   *  come from the place the answer named. Today there are three: a document
   *  read out of the workspace server's copy of his Mac folder
   *  (`chatDoors.SERVER_COPY_NOTE`), one read off this Mac's own disk for a
   *  door that named the server's spelling of a mounted file whose Mac copy is
   *  provably at or newer, which the bar says nothing about, and that same Mac
   *  copy served when the server could not be asked which is newer, which says
   *  so and gives the copy's date (`docLocalFirst.unaskedCopyNote`). Absent is
   *  the ordinary case and draws nothing: a bar that always carries a sentence
   *  is a bar nobody reads. */
  note?: string;
}

export interface DocumentViewerTab extends ViewerTabBase {
  kind: 'file' | 'markdown';
  path?: string;
  host?: string;
  body?: string;
  language?: string;
  error?: string;
}



export interface HtmlViewerTab extends ViewerTabBase {
  kind: 'html';
  path?: string;
  host?: string;
  body?: string;
  error?: string;
}



export interface ImageViewerTab extends ViewerTabBase {
  kind: 'image';
  path: string;
  host?: string;
  src?: string;
  error?: string;
}

export interface PdfViewerTab extends ViewerTabBase {
  kind: 'pdf';
  path: string;
  host?: string;
  status?: string;
  error?: string;
}

/** A file DMUX has no reader for. The tab does not pretend: it holds the
 *  path, the sentence that says why, and the one door that helps, which is
 *  the Mac's own opener. PDF keeps its older sibling tab below because its
 *  words are its own; every other unreadable kind lands here. */
export interface OpenerViewerTab extends ViewerTabBase {
  kind: 'opener';
  path: string;
  host?: string;
  /** Why DMUX hands this file to the Mac, named so the route reads as a
   *  decision rather than as the feature not working. */
  reason: string;
  status?: string;
  error?: string;
}

export interface DiffViewerTab extends ViewerTabBase {
  kind: 'diff';
  path?: string;
  host?: string;
  body?: string;
  beforePath?: string;
  beforeHost?: string;
  afterPath?: string;
  afterHost?: string;
  error?: string;
}

export type ViewerTab =
  | DiffViewerTab
  | DocumentViewerTab
  | HtmlViewerTab
  | ImageViewerTab
  | OpenerViewerTab
  | PdfViewerTab;

export interface ChatViewerState {
  tabs: ViewerTab[];
  activeId: string | null;
  visible: boolean;
}

export interface LinkModifiers {
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export type ChatLinkRoute =
  | { kind: 'file'; path: string }
  | { kind: 'outside'; target: string };

export function emptyChatViewer(): ChatViewerState {
  return { tabs: [], activeId: null, visible: false };
}

/** The seat may move a page only while the browser is the viewer the chat is
 * actually showing. A held background tab and a closed split are not an open
 * browser workspace. */
function pathName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

function pathTabId(kind: ViewerKind, path: string, host?: string): string {
  return `${kind}:${host ?? 'mac'}:${path}`;
}

export function viewerTabForPath(path: string, host?: string, label?: string): ViewerTab {
  const ext = extensionOf(path);
  const title = label?.trim() || pathName(path);
  if (ext === 'diff' || ext === 'patch') {
    return { id: pathTabId('diff', path, host), kind: 'diff', title, path, ...(host !== undefined ? { host } : {}) };
  }
  if (ext === 'pdf') {
    return { id: pathTabId('pdf', path, host), kind: 'pdf', title, path, ...(host !== undefined ? { host } : {}) };
  }
  const readable = docKind(path);
  if (readable === 'image') {
    return { id: pathTabId('image', path, host), kind: 'image', title, path, ...(host !== undefined ? { host } : {}) };
  }
  if (readable === 'html') {
    /* THE HTML TAB IS NAMED BY THE FILE and never by the label the caller
     * passed. Every other kind takes the label because a delivered object's
     * label is a title somebody chose; a path door has no title to pass and
     * hands the raw path, which elides in a 190px tab to `/Users/...`. The
     * path is not lost: `viewerPaneLabel` puts it on the pane bar. */
    return {
      id: pathTabId('html', path, host),
      kind: 'html',
      title: pathName(path),
      path,
      ...(host !== undefined ? { host } : {}),
    };
  }
  /* A KIND DMUX CANNOT DRAW is offered to the Mac's own opener with the
   * reason named, the same honesty routeOpen writes down. It never lands in
   * the text reader: a pane of mojibake claims an understanding the app does
   * not have. */
  if (readable === null) {
    return {
      id: pathTabId('opener', path, host),
      kind: 'opener',
      title,
      path,
      reason: `SIMUX has no reader for .${ext}, so this file opens in the app the Mac uses for it`,
      ...(host !== undefined ? { host } : {}),
    };
  }
  const kind = readable === 'markdown' ? 'markdown' : 'file';
  return { id: pathTabId(kind, path, host), kind, title, path, ...(host !== undefined ? { host } : {}) };
}

export function viewerTabForBody(
  label: string,
  body: string,
  language?: string,
): DocumentViewerTab | DiffViewerTab | HtmlViewerTab {
  const lowerLanguage = language?.toLowerCase();
  if (lowerLanguage === 'diff' || lowerLanguage === 'patch'
    || extensionOf(label) === 'diff' || extensionOf(label) === 'patch') {
    return {
      id: `inline:diff:${label}:${body.length}`,
      kind: 'diff',
      title: label,
      body,
    };
  }
  if (lowerLanguage === 'html' || extensionOf(label) === 'html' || extensionOf(label) === 'htm') {
    return { id: `inline:html:${label}:${body.length}`, kind: 'html', title: label, body };
  }
  const markdown = lowerLanguage === 'markdown'
    || lowerLanguage === 'md'
    || extensionOf(label) === 'md'
    || extensionOf(label) === 'markdown';
  const kind = markdown ? 'markdown' : 'file';
  return {
    id: `inline:${kind}:${label}:${body.length}`,
    kind,
    title: label,
    body,
    ...(language ? { language } : {}),
  };
}

/**
 * One durable artifact into the viewer's presentation model. The artifact id
 * remains the tab id, so reopening the same record updates its reader instead
 * of creating a duplicate tab.
 *
 * IT NO LONGER TAKES A PROJECT, and that is this round's ruling written into a
 * signature. The project was here for one reason: a record carrying a web
 * address became a tab of the project's own browser, which has one profile and
 * one real tab book. A web address is a page in the split now, and a page in
 * the split belongs to the reading rather than to the project, so there is
 * nothing left for the project to decide here.
 */
export function viewerTabForArtifact(
  artifact: ChatArtifact,
  resolvedPath?: string,
  host?: string,
): ViewerTab {
  

  

  switch (artifact.source.kind) {
    case 'web': {
      const { url } = artifact.source;
      if (isWebUrl(url)) {
        return {
          id: artifact.id,
          kind: 'opener',
          title: artifact.title,
          path: url,
          reason: 'Web pages open in the default browser.',
        };
      }
      /* WHAT THE URL NAMES ON A DISK, whatever kind of file it is.
       * `localPagePath` answered this for html alone, which is why a pdf behind
       * a `file:` url had nowhere to go but the browser. */
      const urlFile = localFilePath(url);
      if (urlFile !== null) {
        return {
          ...viewerTabForPath(resolvedPath ?? urlFile, host, artifact.title),
          title: artifact.title,
        };
      }
      /* A URL THAT IS NEITHER THE WEB NOR A FILE, in one plain sentence. A
       * seat writing `mailto:` or a `data:` url into a page block has named
       * something this window has no reading for. */
      return {
        id: artifact.id,
        kind: 'file',
        title: artifact.title,
        error: `SIMUX opens web pages and files, and ${shortUrl(url)} is neither.`,
      };
    }
    case 'comparison': {
      const defaultHost = host;
      return {
        id: artifact.id,
        kind: 'diff',
        title: artifact.title,
        beforePath: artifact.source.left.path,
        ...(artifact.source.left.host !== undefined
          ? { beforeHost: artifact.source.left.host }
          : defaultHost !== undefined ? { beforeHost: defaultHost } : {}),
        afterPath: artifact.source.right.path,
        ...(artifact.source.right.host !== undefined
          ? { afterHost: artifact.source.right.host }
          : defaultHost !== undefined ? { afterHost: defaultHost } : {}),
      };
    }
    case 'inline': {
      if (artifact.kind === 'diff') {
        return {
          id: artifact.id,
          kind: 'diff',
          title: artifact.title,
          body: artifact.source.body,
        };
      }
      return {
        ...viewerTabForBody(artifact.title, artifact.source.body, artifact.source.language),
        id: artifact.id,
        title: artifact.title,
      };
    }
    case 'file': {
      /* THE FILE THIS RECORD NAMES, resolved against the surface's own
       * workspace when the caller has one. The bytes still decide what is
       * drawn; the path decides what can be done with it. */
      const path = resolvedPath ?? artifact.source.path;
      const fileHost = host ?? artifact.source.host;
      if (artifact.kind === 'diff') {
        return {
          id: artifact.id,
          kind: 'diff',
          title: artifact.title,
          path,
          ...(fileHost !== undefined ? { host: fileHost } : {}),
          ...(artifact.source.body !== undefined ? { body: artifact.source.body } : {}),
        };
      }
      if (artifact.source.body !== undefined) {
        return {
          ...viewerTabForBody(artifact.source.path, artifact.source.body),
          id: viewerTabForPath(path, fileHost).id,
          title: artifact.title,
          path,
          ...(fileHost !== undefined ? { host: fileHost } : {}),
        };
      }
      return {
        ...viewerTabForPath(path, fileHost, artifact.title),
        title: artifact.title,
      };
    }
  }
}

/** A url short enough to sit in a sentence. A `data:` url is a whole document
 *  and would otherwise put the file it encodes into a refusal. */
function shortUrl(url: string): string {
  return url.length > 60 ? `${url.slice(0, 57)}...` : url;
}

/**
 * WHAT A PANE BAR CALLS THIS TAB.
 *
 * A pane's title is `SURFACE · subject`, and the subject is the thing the pane
 * owns. For a document that is the file, and for an html page the file's PATH
 * is what an operator needs to see: these arrive from a seat naming a place on
 * a disk, and `day31.html` alone does not say which outputs folder it came out
 * of. The pane bar has the width for it and truncates from its own rule; the
 * 190px viewer tab does not, which is why the tab keeps the short name.
 */
export function viewerPaneLabel(tab: ViewerTab): string {
  return tab.kind === 'html' && tab.path ? tab.path : tab.title;
}

export interface ArtifactViewerReaders {
  load: (location: ReadableLocation, kind: 'image' | 'text') => Promise<DocLoad>;
  probe: (location: ReadableLocation) => Promise<{ ok: true } | { ok: false; detail: string }>;
}

function viewerLocation(path: string, host?: string): ReadableLocation {
  return host === undefined ? { kind: 'local', path } : { kind: 'remote', host, path };
}



export async function loadArtifactViewerTab(
  tab: ViewerTab,
  readers: ArtifactViewerReaders,
  /* THE NOTE IS OPTIONAL ON BOTH, because a reading the estate could prove is
   * the ordinary one and says nothing. See `docLocalFirst.LocalFirstChoice`. */
  second?: { path: string; note?: string },
  local?: { path: string; note?: string },
): Promise<ViewerTab> {
  /* A DIFF BUILT FROM TWO FILES IS LEFT ALONE. Its reading is the PAIR, and
   * one local path could only replace one of them, so a local first attempt
   * there would read a Mac path for one side and a server path for the other.
   * A diff that is a single file on disk takes the same door everything else
   * does. */
  const pairDiff = tab.kind === 'diff' && !!tab.beforePath && !!tab.afterPath;
  if (local && !pairDiff) {
    const here = await readArtifactViewerTab(
      { ...tab, path: local.path, host: undefined } as ViewerTab,
      readers,
    );
    if (!here.error) {
      return { ...here, note: local.note };
    }
  }
  const first = await readArtifactViewerTab(tab, readers);
  if (!second) return first;
  if (!first.error) return first;
  const again = await readArtifactViewerTab(
    { ...tab, path: second.path } as ViewerTab,
    readers,
  );
  if (again.error) return first;
  return { ...again, note: second.note };
}

/** One reading, at the path the tab names. */
async function readArtifactViewerTab(
  tab: ViewerTab,
  readers: ArtifactViewerReaders,
): Promise<ViewerTab> {
  /* A LIVE PAGE IS NOT READ OFF A DISK. Its frame asks the site, and what the
   * site says is the frame's to report; a reader that tried a path here would
   * refuse an address as a missing file. */
  if (tab.error) return tab;
  if (tab.kind === 'diff') {
    if (tab.body !== undefined) return tab;
    if (tab.beforePath && tab.afterPath) {
      const [before, after] = await Promise.all([
        readers.load(viewerLocation(tab.beforePath, tab.beforeHost ?? tab.host), 'text'),
        readers.load(viewerLocation(tab.afterPath, tab.afterHost ?? tab.host), 'text'),
      ]);
      if (before.kind !== 'text') {
        return { ...tab, error: before.kind === 'failed' ? before.detail : 'SIMUX could not read the earlier file.' };
      }
      if (after.kind !== 'text') {
        return { ...tab, error: after.kind === 'failed' ? after.detail : 'SIMUX could not read the later file.' };
      }
      return {
        ...tab,
        body: unifiedDiffFromPair(before.text, after.text, tab.beforePath, tab.afterPath),
      };
    }
    if (!tab.path) return { ...tab, error: `The diff ${tab.title} names no text or file pair to open.` };
    const read = await readers.load(viewerLocation(tab.path, tab.host), 'text');
    return read.kind === 'text'
      ? { ...tab, body: read.text }
      : { ...tab, error: read.kind === 'failed' ? read.detail : 'SIMUX could not read this diff.' };
  }
  if ((tab.kind === 'file' || tab.kind === 'html' || tab.kind === 'markdown')
    && tab.body !== undefined) return tab;
  if (tab.kind === 'pdf' || tab.kind === 'opener') {
    const found = await readers.probe(viewerLocation(tab.path, tab.host));
    return found.ok ? tab : { ...tab, error: found.detail };
  }
  if (!tab.path) return tab;
  const read = await readers.load(
    viewerLocation(tab.path, tab.host),
    tab.kind === 'image' ? 'image' : 'text',
  );
  if (tab.kind === 'image') {
    return read.kind === 'image'
      ? { ...tab, src: read.src }
      : { ...tab, error: read.kind === 'failed' ? read.detail : 'SIMUX could not read this image.' };
  }
  return read.kind === 'text'
    ? { ...tab, body: read.text }
    : { ...tab, error: read.kind === 'failed' ? read.detail : 'SIMUX could not read this document.' };
}

export function openViewerTab(state: ChatViewerState, tab: ViewerTab): ChatViewerState {
  const alias = viewerAlias(state, tab);
  const at = alias === undefined ? -1 : state.tabs.findIndex((held) => held.id === alias);
  const tabs = at < 0
    ? [...state.tabs, tab]
    : state.tabs.map((held, index) => (index === at ? { ...held, ...tab } as ViewerTab : held));
  return { tabs, activeId: tab.id, visible: true };
}

export function updateViewerTab(
  state: ChatViewerState,
  id: string,
  patch: Partial<ViewerTab>,
): ChatViewerState {
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } as ViewerTab : tab)),
  };
}

export function activateViewerTab(state: ChatViewerState, id: string): ChatViewerState {
  return state.tabs.some((tab) => tab.id === id)
    ? { ...state, activeId: id, visible: true }
    : state;
}

export function closeViewerTab(state: ChatViewerState, id: string): ChatViewerState {
  const at = state.tabs.findIndex((tab) => tab.id === id);
  if (at < 0) return state;
  const tabs = state.tabs.filter((tab) => tab.id !== id);
  if (tabs.length === 0) return emptyChatViewer();
  if (state.activeId !== id) return { ...state, tabs };
  const next = tabs[Math.min(at, tabs.length - 1)];
  return { tabs, activeId: next.id, visible: state.visible };
}

export function cycleViewerTab(state: ChatViewerState, direction: -1 | 1): ChatViewerState {
  if (state.tabs.length < 2 || state.activeId === null) return state;
  const at = state.tabs.findIndex((tab) => tab.id === state.activeId);
  const next = (Math.max(0, at) + direction + state.tabs.length) % state.tabs.length;
  return { ...state, activeId: state.tabs[next].id, visible: true };
}

export function toggleViewer(state: ChatViewerState): ChatViewerState {
  if (state.tabs.length === 0) return state;
  return { ...state, visible: !state.visible };
}

export interface ArtifactSettlementPlacement {
  threadId: string;
  messageId: string;
}

export type DocumentPlacementOutcome = (
  | { kind: 'placed'; documentId: string; paneId: string }
  | {
    kind: 'rebound';
    documentId: string;
    paneId: string;
    replacedDocumentId: string;
  }
  | {
    kind: 'rejected';
    documentId: string;
    reason: 'pane-cap' | 'missing-document';
  }
) & { settlement?: ArtifactSettlementPlacement };

/** Documents and the panes that place them are one state. A load generation
 * belongs to one document, so unrelated reads may settle in any order while a
 * reopened document rejects the result from its earlier read. */
export interface ChatDocumentState {
  viewer: ChatViewerState;
  workspace: WorkspaceState;
  loadGenerations: Record<string, number>;
  /** A pane an automatic settle opened may receive that thread's next
   *  same-kind artifact. A manual open removes the claim. */
  paneOwners: Record<string, string>;
  placement: DocumentPlacementOutcome | null;
}

export type ChatDocumentAction =
  | {
    kind: 'open';
    tab: ViewerTab;
    door: ArtifactDoor;
    generation: number;
    settlement?: ArtifactSettlementPlacement;
  }
  | { kind: 'loadSettled'; id: string; generation: number; tab: ViewerTab }
  | { kind: 'activate'; id: string }
  | { kind: 'close'; id: string }
  | { kind: 'place'; id: string; door: ArtifactDoor }
  | { kind: 'reset'; threadTitle: string }
  | { kind: 'toggle' }
  | { kind: 'name'; threadTitle: string }
  | { kind: 'addChat' }
  | { kind: 'focusPane'; at: number }
  | { kind: 'closePane'; at: number };

export function openChatDocuments(threadTitle: string): ChatDocumentState {
  return {
    viewer: emptyChatViewer(),
    workspace: openWorkspace(threadTitle),
    loadGenerations: {},
    paneOwners: {},
    placement: null,
  };
}

function placeDocument(
  workspace: WorkspaceState,
  viewer: ChatViewerState,
  paneOwners: Record<string, string>,
  tab: ViewerTab,
  door: ArtifactDoor,
  settlement?: ArtifactSettlementPlacement,
): { workspace: WorkspaceState; outcome: DocumentPlacementOutcome; claim: boolean } {
  const withSettlement = <T extends DocumentPlacementOutcome>(outcome: T): T => (
    settlement === undefined ? outcome : { ...outcome, settlement }
  );
  const existing = workspace.sheet.panes.findIndex((pane) => pane.viewerTabId === tab.id);
  if (existing >= 0 && door === 'right') {
    return {
      workspace: settlement === undefined ? focusPane(workspace, existing) : workspace,
      outcome: withSettlement({
        kind: 'placed',
        documentId: tab.id,
        paneId: workspace.sheet.panes[existing].sid,
      }),
      claim: false,
    };
  }
  const neighbour = settlement === undefined
    ? workspace.sheet.panes.findIndex((pane, index) => index > 0 && pane.kind === 'doc')
    : workspace.sheet.panes.findIndex((pane, index) => {
      if (index === 0 || pane.kind !== 'doc' || pane.viewerTabId === undefined) return false;
      if (paneOwners[pane.sid] !== settlement.threadId) return false;
      return viewer.tabs.find((held) => held.id === pane.viewerTabId)?.kind === tab.kind;
    });
  if (neighbour > 0 && door === 'right') {
    const replacedDocumentId = workspace.sheet.panes[neighbour].viewerTabId;
    const next = settlement === undefined
      ? openArtifact(
        workspace,
        { kind: 'doc', viewerTabId: tab.id, label: viewerPaneLabel(tab) },
        door,
      )
      : {
        ...workspace,
        sheet: {
          ...workspace.sheet,
          panes: workspace.sheet.panes.map((pane, index) => (
            index === neighbour
              ? { ...pane, kind: 'doc' as const, viewerTabId: tab.id, label: viewerPaneLabel(tab) }
              : pane
          )),
        },
      };
    return {
      workspace: next,
      outcome: withSettlement(replacedDocumentId === undefined ? {
        kind: 'placed',
        documentId: tab.id,
        paneId: next.sheet.panes[neighbour].sid,
      } : {
        kind: 'rebound',
        documentId: tab.id,
        paneId: next.sheet.panes[neighbour].sid,
        replacedDocumentId,
      }),
      claim: settlement !== undefined,
    };
  }
  const chooser = settlement === undefined ? -1 : workspace.sheet.panes.findIndex(
    (pane, index) => index > 0 && pane.kind === 'doc' && pane.viewerTabId === undefined,
  );
  if (chooser > 0) {
    const paneId = workspace.sheet.panes[chooser].sid;
    return {
      workspace: {
        ...workspace,
        sheet: {
          ...workspace.sheet,
          panes: workspace.sheet.panes.map((pane, index) => (
            index === chooser
              ? { ...pane, viewerTabId: tab.id, label: viewerPaneLabel(tab) }
              : pane
          )),
        },
      },
      outcome: withSettlement({ kind: 'placed', documentId: tab.id, paneId }),
      claim: true,
    };
  }
  if (workspace.sheet.panes.length >= MAX_PANES) {
    return {
      workspace,
      outcome: withSettlement({ kind: 'rejected', documentId: tab.id, reason: 'pane-cap' }),
      claim: false,
    };
  }
  const surface = { kind: 'doc' as const, viewerTabId: tab.id, label: viewerPaneLabel(tab) };
  const opened = settlement === undefined
    ? openArtifact(workspace, surface, door)
    : addPane(workspace, surface, false);
  const next = settlement === undefined ? opened : {
    ...opened,
    sheet: { ...opened.sheet, focus: workspace.sheet.focus },
  };
  const paneId = opened.sheet.panes[opened.sheet.panes.length - 1].sid;
  return {
    workspace: next,
    outcome: withSettlement({
      kind: 'placed',
      documentId: tab.id,
      paneId,
    }),
    claim: settlement !== undefined,
  };
}

function viewerAlias(state: ChatViewerState, tab: ViewerTab): string | undefined {
  return state.tabs.find((held) => (
    held.id === tab.id
    || (
      held.kind === tab.kind
      && held.path !== undefined
      && held.path === tab.path
      && held.host === tab.host
    )
  ))?.id;
}

function rebindDocumentId(
  workspace: WorkspaceState,
  from: string,
  to: string,
): WorkspaceState {
  if (from === to) return workspace;
  return {
    ...workspace,
    sheet: {
      ...workspace.sheet,
      panes: workspace.sheet.panes.map((pane) => (
        pane.viewerTabId === from ? { ...pane, viewerTabId: to } : pane
      )),
    },
  };
}

function withoutGeneration(
  generations: Record<string, number>,
  id: string,
): Record<string, number> {
  if (!(id in generations)) return generations;
  const next = { ...generations };
  delete next[id];
  return next;
}

function retireIfUnplaced(
  state: ChatDocumentState,
  id: string | undefined,
): ChatDocumentState {
  if (id === undefined || state.workspace.sheet.panes.some((pane) => pane.viewerTabId === id)) {
    return state;
  }
  return {
    ...state,
    viewer: closeViewerTab(state.viewer, id),
    loadGenerations: withoutGeneration(state.loadGenerations, id),
  };
}

function ownersAfterPlacement(
  owners: Record<string, string>,
  outcome: DocumentPlacementOutcome,
  claim: boolean,
): Record<string, string> {
  if (outcome.kind === 'rejected') return owners;
  const next = { ...owners };
  if (outcome.settlement === undefined) delete next[outcome.paneId];
  else if (claim) next[outcome.paneId] = outcome.settlement.threadId;
  return next;
}

function ownersInWorkspace(
  owners: Record<string, string>,
  workspace: WorkspaceState,
): Record<string, string> {
  const standing = new Set(workspace.sheet.panes.map((pane) => pane.sid));
  return Object.fromEntries(Object.entries(owners).filter(([paneId]) => standing.has(paneId)));
}

function closeDocumentPanes(workspace: WorkspaceState, id: string): WorkspaceState {
  let next = workspace;
  for (let at = next.sheet.panes.length - 1; at >= 0; at -= 1) {
    if (next.sheet.panes[at].viewerTabId === id) next = closePane(next, at);
  }
  return next;
}

/** The one transition function for viewer documents and pane placement. */
export function chatDocumentReducer(
  state: ChatDocumentState,
  action: ChatDocumentAction,
): ChatDocumentState {
  switch (action.kind) {
    case 'open': {
      const alias = viewerAlias(state.viewer, action.tab);
      const workspace = alias === undefined
        ? state.workspace
        : rebindDocumentId(state.workspace, alias, action.tab.id);
      const placed = placeDocument(
        workspace, state.viewer, state.paneOwners, action.tab, action.door, action.settlement,
      );
      if (placed.outcome.kind === 'rejected') return { ...state, placement: placed.outcome };
      let next: ChatDocumentState = {
        ...state,
        viewer: openViewerTab(state.viewer, action.tab),
        workspace: placed.workspace,
        loadGenerations: { ...state.loadGenerations, [action.tab.id]: action.generation },
        paneOwners: ownersAfterPlacement(state.paneOwners, placed.outcome, placed.claim),
        placement: placed.outcome,
      };
      next = retireIfUnplaced(next, alias === action.tab.id ? undefined : alias);
      return retireIfUnplaced(next, placed.outcome.kind === 'rebound'
        ? placed.outcome.replacedDocumentId
        : undefined);
    }
    case 'loadSettled': {
      if (state.loadGenerations[action.id] !== action.generation
        || !state.viewer.tabs.some((tab) => tab.id === action.id)) return state;
      return {
        ...state,
        viewer: updateViewerTab(state.viewer, action.id, action.tab),
        loadGenerations: withoutGeneration(state.loadGenerations, action.id),
      };
    }
    case 'activate':
      return { ...state, viewer: activateViewerTab(state.viewer, action.id) };
    case 'close': {
      const workspace = closeDocumentPanes(state.workspace, action.id);
      return {
        ...state,
        viewer: closeViewerTab(state.viewer, action.id),
        workspace,
        loadGenerations: withoutGeneration(state.loadGenerations, action.id),
        paneOwners: ownersInWorkspace(state.paneOwners, workspace),
        placement: null,
      };
    }
    case 'place': {
      const tab = state.viewer.tabs.find((held) => held.id === action.id);
      if (tab === undefined) {
        return {
          ...state,
          placement: { kind: 'rejected', documentId: action.id, reason: 'missing-document' },
        };
      }
      const placed = placeDocument(
        state.workspace, state.viewer, state.paneOwners, tab, action.door,
      );
      const next = {
        ...state,
        workspace: placed.workspace,
        paneOwners: ownersAfterPlacement(state.paneOwners, placed.outcome, placed.claim),
        placement: placed.outcome,
      };
      return retireIfUnplaced(
        next,
        placed.outcome.kind === 'rebound' ? placed.outcome.replacedDocumentId : undefined,
      );
    }
    case 'reset':
      return openChatDocuments(action.threadTitle);
    case 'toggle':
      return { ...state, viewer: toggleViewer(state.viewer) };
    case 'name':
      return { ...state, workspace: nameChatWorkspace(state.workspace, action.threadTitle) };
    case 'addChat':
      return { ...state, workspace: addPane(state.workspace, { kind: 'chat' }, false) };
    case 'focusPane': {
      const pane = state.workspace.sheet.panes[action.at];
      return {
        ...state,
        workspace: focusPane(state.workspace, action.at),
        viewer: pane?.viewerTabId
          ? activateViewerTab(state.viewer, pane.viewerTabId)
          : state.viewer,
      };
    }
    case 'closePane': {
      const pane = state.workspace.sheet.panes[action.at];
      const workspace = closePane(state.workspace, action.at);
      if (workspace === state.workspace) return state;
      return retireIfUnplaced({
        ...state,
        workspace,
        paneOwners: ownersInWorkspace(state.paneOwners, workspace),
      }, pane?.viewerTabId);
    }
  }
}

export function routeChatLink(href: string, modifiers: LinkModifiers = {}): ChatLinkRoute | null {
  const target = href.trim();
  if (!target) return null;
  const outside = modifiers.altKey || modifiers.ctrlKey || modifiers.metaKey || modifiers.shiftKey;
  if (outside) return { kind: 'outside', target };
  if (isWebUrl(target)) return { kind: 'outside', target };
  /* A `file:` LINK IS A FILE, and it has to lose its scheme here or the reader
   * asks the disk for a path beginning `file://` and is told there is no such
   * file. The same call answers the bare paths, which arrive unchanged. */
  return { kind: 'file', path: localFilePath(target) ?? target };
}

/* `resolveChatPath` IS RETIRED, and `termLinks.linkTarget` is why (2026-08-25).
 * It answered half of a two-part question - what a relative path is relative to
 * - and left the other half, whose machine the result lives on, to whoever
 * called it. Its one caller then read every path off the seat's own host, so a
 * `/Users/operator` path named by a server seat went over ssh to a Linux box and
 * came back missing. `linkTarget` answers both parts in one call and is what
 * the artifact path has used all along through `deliveryTarget`. */

/* THE VIEWER DIVIDER IS RETIRED, ratio and browser store together (2026-08-25).
 * A dragged divider between the thread and the viewer was the arrangement this
 * surface had before the second workspace's tabs and panes replaced it. The
 * divider went; `readViewerDivider`, `writeViewerDivider`, `viewerDividerKey`,
 * `clampViewerRatio` and the three bounds did not, and for a fortnight the
 * whole set was kept alive by one test that exercised nothing the app runs. A
 * pane's share of a tab is `layoutFor`'s now, and it is arithmetic rather than
 * a stored number. */
