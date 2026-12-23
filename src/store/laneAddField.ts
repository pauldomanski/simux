


import { create } from 'zustand';

interface LaneAddFieldState {
  /** The project whose field is open, or null. */
  projectId: string | null;
  /** What the field opens on. */
  draft: string;
  /** Open the field under this project's head, closing any other. */
  open: (projectId: string, draft?: string) => void;
  /** Put the field away. Nothing is left behind. */
  close: () => void;
}

export const useLaneAddField = create<LaneAddFieldState>((set) => ({
  projectId: null,
  draft: '',
  open: (projectId, draft = '') => set({ projectId, draft }),
  close: () => set({ projectId: null, draft: '' }),
}));
