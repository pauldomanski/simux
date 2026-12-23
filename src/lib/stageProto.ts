


export interface StageProto {
  noBand: boolean;
  inboxPanel: boolean;
  dockUnderStage: boolean;
  inboxThisLane: boolean;
  openOnStage: boolean;
  attachmentsShown: boolean;
}

/** The app as it was before the stage: every change off, for a test that draws the old look. */
export const STAGE_PROTO_OFF: StageProto = {
  noBand: false,
  inboxPanel: false,
  dockUnderStage: false,
  inboxThisLane: false,
  openOnStage: false,
  attachmentsShown: false,
};

/** The app: every change on, the store's own default. */
export const STAGE_PROTO_ON: StageProto = {
  noBand: true,
  inboxPanel: true,
  dockUnderStage: true,
  inboxThisLane: true,
  openOnStage: true,
  attachmentsShown: true,
};

/** The words of the inbox's scope keys (change d). */
export const STAGE_PROTO_WORDS = {
  thisLane: 'This lane',
  /** The inbox's first key while the project in front is folded: every agent's and helper's rows of that project. */
  thisProject: 'This project',
  allLanes: 'All lanes',
  everyLane: 'Every lane',
  scope: 'Which notes the inbox shows',
} as const;
