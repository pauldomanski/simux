


import { create } from 'zustand';

/** Why a start stopped, as the one fix it needs. */
export type StartFailure =
  | 'unreachable'
  | 'folder'
  | 'nameTaken'
  | 'running'
  | 'noRoom'
  | 'didNotStart'
  | 'timedOut'
  | 'other';

export interface AgentStart {
  /** This start's own key, unique for the life of the app. */
  key: string;
  projectId: string;
  /** The name he typed, which is what the row says. */
  name: string;
  /** The session name the create asked for. */
  lane: string;
  state: 'starting' | 'failed';
  /** The one plain sentence, when it failed. */
  sentence?: string;
  failure?: StartFailure;
  /** THE FACE A LANE ADDED IN TWO CLICKS SHOWS WHILE IT STARTS (ask 031924): the glyph preset its name named, or ''
   *  for the set's default face. Absent on a start Add agent made, whose row draws as it always did. */
  face?: string;
}

 
export interface AgentDraft {
  projectId: string;
  name: string;
  title: string;
  desc: string;
  avatar: string;
}

interface AgentStartsState {
  starts: AgentStart[];
  draft: AgentDraft | null;
  /** Write one start, replacing the one with the same key. */
  putStart: (start: AgentStart) => void;
  /** Forget one start. */
  dropStart: (key: string) => void;
  setDraft: (draft: AgentDraft | null) => void;
  /** Hand the draft to the dialog opening for this project, once. */
  takeDraft: (projectId: string) => AgentDraft | null;
}

export const useAgentStarts = create<AgentStartsState>((set, get) => ({
  starts: [],
  draft: null,
  putStart: (start) => set((s) => {
    const at = s.starts.findIndex((row) => row.key === start.key);
    if (at === -1) return { starts: [...s.starts, start] };
    const starts = [...s.starts];
    starts[at] = start;
    return { starts };
  }),
  dropStart: (key) => set((s) => ({ starts: s.starts.filter((row) => row.key !== key) })),
  setDraft: (draft) => set({ draft }),
  takeDraft: (projectId) => {
    const { draft } = get();
    if (!draft || draft.projectId !== projectId) return null;
    set({ draft: null });
    return draft;
  },
}));
