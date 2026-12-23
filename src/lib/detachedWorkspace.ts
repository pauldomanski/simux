/** The detached chat has one sheet. Chat and document panes share its grid. */
export type WorkspacePaneKind = 'chat' | 'doc';

export interface WorkspacePane {
  sid: string;
  kind: WorkspacePaneKind;
  /** A document record in ChatViewerState. */
  viewerTabId?: string;
  label?: string;
}

export type StageLayout = 'single' | 'h' | 'v' | 'tri';

export interface WorkspaceSheet {
  label: string;
  panes: WorkspacePane[];
  layout: StageLayout;
  focus: number;
}

export interface WorkspaceState {
  sheet: WorkspaceSheet;
  /** The pure id minter for panes. */
  seq: number;
}

export const MAX_PANES = 4;

export function layoutFor(count: number, down: boolean): StageLayout {
  if (count <= 1) return 'single';
  if (count === 2) return down ? 'v' : 'h';
  return 'tri';
}

export type PaneSeam = '' | 'left' | 'top' | 'corner';
export type PaneArrival = 'right' | 'down';

export function paneArrival(layout: StageLayout, at: number): PaneArrival {
  if (layout === 'v') return 'down';
  if (layout === 'tri' && at > 1) return 'down';
  return 'right';
}

export function paneSeam(layout: StageLayout, at: number): PaneSeam {
  if (at === 0) return '';
  if (layout === 'h') return 'left';
  if (layout === 'v') return 'top';
  if (layout === 'tri') return at === 1 ? 'left' : at === 2 ? 'top' : 'corner';
  return '';
}

/** The first split retracts the threads rail. Closing back to one opens it. */
export function railAfterPanes(before: number, after: number, open: boolean): boolean {
  if (before === 1 && after === 2) return false;
  if (before === 2 && after === 1) return true;
  return open;
}

export function openWorkspace(threadTitle: string): WorkspaceState {
  return {
    sheet: {
      label: threadTitle,
      panes: [{ sid: 'p1', kind: 'chat' }],
      layout: 'single',
      focus: 0,
    },
    seq: 1,
  };
}

export function hasOpenedWork(state: WorkspaceState): boolean {
  return state.sheet.panes.length > 1;
}

export function activeSheet(state: WorkspaceState): WorkspaceSheet {
  return state.sheet;
}

function editSheet(
  state: WorkspaceState,
  change: (sheet: WorkspaceSheet) => Partial<WorkspaceSheet>,
): WorkspaceState {
  return { ...state, sheet: { ...state.sheet, ...change(state.sheet) } };
}

export function focusPane(state: WorkspaceState, at: number): WorkspaceState {
  if (at < 0 || at >= state.sheet.panes.length) return state;
  return editSheet(state, () => ({ focus: at }));
}

export function addPane(
  state: WorkspaceState,
  surface: Omit<WorkspacePane, 'sid'>,
  down: boolean,
): WorkspaceState {
  if (state.sheet.panes.length >= MAX_PANES) return state;
  const seq = state.seq + 1;
  return {
    ...editSheet(state, (sheet) => ({
      panes: sheet.panes.concat([{ ...surface, sid: `p${seq}` }]),
      layout: layoutFor(sheet.panes.length + 1, down),
      focus: sheet.panes.length,
    })),
    seq,
  };
}

/** The final chat pane is the window's conversation and cannot be closed. */
export function closablePane(sheet: WorkspaceSheet, at: number): boolean {
  if (sheet.panes.length <= 1) return false;
  const pane = sheet.panes[at];
  if (pane === undefined) return false;
  if (pane.kind !== 'chat') return true;
  return sheet.panes.filter((row) => row.kind === 'chat').length > 1;
}

export function closePane(state: WorkspaceState, at: number): WorkspaceState {
  if (!closablePane(state.sheet, at)) return state;
  return editSheet(state, (sheet) => {
    const panes = sheet.panes.filter((_pane, index) => index !== at);
    return {
      panes,
      layout: layoutFor(panes.length, sheet.layout === 'v'),
      focus: sheet.focus > at
        ? sheet.focus - 1
        : Math.min(sheet.focus, panes.length - 1),
    };
  });
}

export function splitLocked(state: WorkspaceState): boolean {
  return state.sheet.panes.length >= MAX_PANES;
}

export function nameChatWorkspace(state: WorkspaceState, label: string): WorkspaceState {
  return editSheet(state, () => ({ label }));
}

export type ArtifactDoor = 'right' | 'down';

/** A click opens beside the chat. A later right opening reuses that document pane. */
export function openArtifact(
  state: WorkspaceState,
  surface: Omit<WorkspacePane, 'sid'>,
  door: ArtifactDoor,
): WorkspaceState {
  const neighbour = state.sheet.panes.findIndex(
    (pane, index) => index > 0 && pane.kind === 'doc',
  );
  if (neighbour > 0 && door === 'right') {
    return editSheet(state, (sheet) => ({
      panes: sheet.panes.map((pane, index) => (
        index === neighbour ? { ...pane, ...surface, sid: pane.sid } : pane
      )),
      focus: neighbour,
    }));
  }
  return addPane(state, surface, door === 'down');
}

export function kindWord(state: WorkspaceState): string {
  const words: string[] = [];
  for (const pane of state.sheet.panes) {
    const word = surfaceWord(pane.kind);
    if (!words.includes(word)) words.push(word);
  }
  return words.join(' · ');
}

export function surfaceWord(kind: WorkspacePaneKind): string {
  return kind === 'chat' ? 'Chat' : 'Document';
}

export function paneTitle(pane: WorkspacePane, subjects: {
  thread: string;
  project: string;
}): string {
  const word = surfaceWord(pane.kind).toUpperCase();
  const subject = pane.kind === 'chat' ? subjects.thread : docSubject(pane.label);
  return subject ? `${word} · ${subject}` : word;
}

function docSubject(label: string | undefined): string {
  const held = label ?? '';
  return held.split('/').filter(Boolean).pop() ?? held;
}
