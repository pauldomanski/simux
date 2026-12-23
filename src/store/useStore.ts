import type { LaneKept } from '../lib/laneSaved';
import { type ThemeId } from '../lib/themes';
/* The single UI store.
 *
 * Shape follows the handoff's `UiState` one-for-one. Two rules this file
 * enforces on everyone else's behalf:
 *
 *   1. Sessions are per agent and are NEVER reset. Selecting a seat restores
 *      its tabs, panes and focus exactly as they were left.
 *   2. `status` is derived. `setStatus` is the only way it changes, and only
 *      the PTY liveness watcher calls it.
 */

import { takeHeldDraft } from '../lib/draftBuffer';
import { create } from 'zustand';
import { STAGE_PROTO_ON, type StageProto } from '../lib/stageProto';
import { askInboxOpen, inboxColumnOn } from '../lib/inboxFold';
import type { InboxTrigger } from '../lib/inboxCadence';
import type { ChatDoor, ComposerField } from '../lib/persistence/estateContract';
import { MAX_PANES, TERMINAL_SCALE_DEFAULT, TERMINAL_SCALE_MAX, TERMINAL_SCALE_MIN, documentKey, mkPane, mkTabId, paneKind, sameLaneOrigin, ADOPTED_LANE, type Agent, type AgentStatus, type BrowserPage, type ChatWorkspace, type EvalOf, type Pane, type ReadableLocation, type Layout, type LaneOrigin, type PaneKind, type Project, type Look, type SeatIdentity, type SeatRuntimeEdit, type Session, type Tab, type TerminalTarget } from '../types/estate';
import { isRestorableSurface, type ProjectSurfaceKind, type ProjectSurfaceSelection } from '../types/surfaces';
import { SEED_PROJECTS } from '../data/estate.seed';
import { sessionsOn } from '../lib/cmux';
import { journalPresence } from '../lib/presenceJournal';
import {
  changeDockList, type DockAttachments, type DockListChange, type DockListName, type DockPasted,
} from '../lib/dockDraft';
import { canonicalHost, hostTarget, laneStatus, projectHost, type LaneBirth } from '../lib/lanes';
import { validPrefix } from '../lib/projectPrefix';
import { mappingConflict } from '../lib/mapping';
import {
  NO_ADOPT_RECORD, formerlyOf, noteRemoved, sweptOf, withoutSwept, type HoldDrop, type LaneAdoptRecord,
} from '../lib/laneAdoptRecord';
import type { DocPlaces } from '../lib/docPlace';
import { withSaved, withoutSaved, type SavedPlace, type SavedPlaces } from '../lib/savedPlaces';
import type { RequestPictureRecord } from '../lib/requestPictureRecord';
import { LAYOUT_INTENT, noteLayoutIntent } from '../lib/resizeLog';
/* The live twin of the intent note above: the intent rides the DIAGNOSTIC
 * ledger and is recorded only while it is armed; the pulse is always on and
 * is what lets a discrete layout act refit at once. See lib/layoutPulse. */
import { noteLayoutPulse } from '../lib/layoutPulse';
import { webAddressKey, webTabLabel } from '../lib/webAddress';
import { isWebUrl } from '../lib/openTarget';
import { browserProjectOf, browserViewName } from '../lib/browserPage';
import { dropVisited, noteVisit } from '../lib/browserVisited';
import { chatInFront, laneTabOf, sessionsOnChat } from '../lib/chatView';
import { sheetKindOf, stageBlank, stageFold, stageLeave, stageOpen, stagePiece, type StagePieceKind } from '../lib/laneStage';
import { noteStands, putNoteOnStage, takeNoteOffStage } from '../lib/stageNote';
import { pressPageOf, rereadStandingPageOf } from '../components/kinds/page/pageDoc';
import { foldThreadAnswers, keepRawAnswers, onThreadHoldEnd, rawAnswers } from '../lib/noteThread';
import { followThreadNotes } from '../lib/threadFollow';
import { foldDoor } from '../lib/noteFold';
import { foldOf } from '../components/kinds/fold';
import { projectChatStanding } from '../lib/projectChatPlace';
import { takeNoteOutOfChat } from '../lib/chatNote';
import { askInboxNote } from '../lib/inboxNote';
import { evalDoorPlacement, notePlacement } from '../components/kinds/placement';
import { browserDoorLinks, openBrowserOnStage, openOnStage } from '../lib/laneStageDoor';
import { browserTabsOf, forgetBrowserTabs, noteBrowserTabTitle } from '../lib/browserTabs';
import { claudeStageName, isClaudeStageLink } from '../lib/claudeStage';
import {
  distinctHosts, firstReaskDelay, hostKey, hostsDue, laneStatusLearnedNothing, listingLearnedNothing, observedLater,
  pointDue, proofFresh, provenAt, readActivity, readLaneStatus, readListing, seatPresence,
  type HostKey, type HostPresence, type PointFact, type Presence, type SeatEvidence,
} from '../lib/presence';
import {
  acknowledgeAnswersRead, answerId, answerPath, answersReadEmpty, answersReadTimedOut, dispositionOf, estateLinked, fetchAnswers, harnessFeed, markCleared, markRead,
  clearFault, clearFaults, mergeAnswers, pruneFaults, sameAnswersFeed, unclear,
  answerGroups, currentGroup, groupFilings, groupFinished, groupKey, struckAnswers, feedRows, rowHost, rowAnswerHeadline,
  filingStampTime, groupIds, laneRows, notifyingGroups, rowHeadText, rowId,
  type AnswerFault, type AnswerFaultMarks, type AnswerGroup, type AnswerMarks, type AnswersFeed, type AnswersFetch, type HostAnswers,
} from '../lib/answers';
import {
  clearLastGoodStorageForTest, forgetLastGood, lastGoodReady, loadLastGood, saveLastGood,
} from '../lib/answersLastGood';
import { inboxMarkDigest, inboxMarksFrozen, sendInboxMark, type InboxMarkKind } from '../lib/inboxMarks';
import { foldPhoneMarks } from '../lib/phoneMarkFold';
import { followNoteMarks, recordNoteMark, type AnswerNoteMarks } from '../lib/noteMarkFollow';
import { forgetKeys, loadInboxSeen, saveInboxSeen, seeKeys, type InboxSeen } from '../lib/inboxSeen';
import { answerAsk } from '../lib/ask';
import { isEvalForm } from '../lib/evalReview';
import {
  dueBetween, nextReturn, snooze, snoozeOf, unsnooze, type AnswerSnoozes,
} from '../lib/inboxSnooze';
import {
  endedBetween, laneIsQuiet, nextQuietEnd, quietLane as quietLaneIn, unquietLane as unquietLaneIn, type QuietLanes,
} from '../lib/laneQuiet';
import {
  endProjectQuiet as endProjectQuietIn, quietProject as quietProjectIn, type QuietProjects,
} from '../lib/projectQuiet';
import {
  fetchLaneMap, laneForSeat, lanesCovered, lanesToClear, markLaneArchived, normalizeLaneAddress,
  laneAddressKey, sameLaneAddress, seatForAddress, seatForWorkspace, seatSwept,
  type LaneAddress, type LaneMapFeed,
} from '../lib/laneMap';
import { reportFailure, reportNotice } from '../lib/alert';
import { LANE_LIFE_CLOSED, notedPressCopy } from '../lib/pressCopy';
import {
  ATTENTION_HOST_CONCURRENCY, carryOutageSince, fetchAttentionIndex, fetchSubagentsIndex,
  SUBAGENTS_HOST_CONCURRENCY,
  type AttentionFeed, type AttentionFeedsByHost, type SubagentsFeed,
} from '../lib/laneIntel';
import { publishEstateWaits } from '../lib/waitingOnLane';

import type { PressedAttach } from '../lib/seatStage';
import { selectionFor, useSurfaceStore } from './useSurfaceStore';
import { refreshAttentionSnapshot } from '../lib/attentionSnapshot';
import { onPaneScanChange } from '../lib/veil';
import { noteLaneUse, type LaneShow, type LaneUse } from '../lib/laneUse';
import * as railFolders from '../lib/railFolders';
import * as railPins from '../lib/railPins';
import type { RailDest, RailFolder } from '../lib/railFolders';
import { type AttachGuard, currentAddress, presenceAddress, seatAttachGuard, laneNamer, onLaneNamesChange, setFaceFormer } from '../lib/laneNames';
import { planFormerSeats } from '../lib/formerSeats';
import { DEFAULT_INBOX_SOUND, inboxSoundName } from '../lib/inboxSoundNames';
import type { InboxSoundName } from '../lib/inboxSoundNames';
import { isAssistantLane } from '../lib/assistantLane';
import { isAssistantSeat, assistantSeatFor } from '../lib/assistantSeat';

/** One host's reading into the lane waits channel: its waits when it read, an empty map (so a
 *  failed or unread host clears at once) otherwise. */
function publishHostWaits(host: HostKey, reading: SubagentsFeed[HostKey]): void {
  if (reading.kind === 'read') publishEstateWaits(host, reading.waitLanes ?? {}, reading.readAt);
  else publishEstateWaits(host, {}, reading.kind === 'unread' ? 0 : reading.readAt);
}

function mkTab(label: string, target?: TerminalTarget): Tab {
  return {
    id: mkTabId(), label, layout: 'single', focus: 0, panes: [mkPane('MAIN', 'terminal', target)],
  };
}

export function mkSession(agent: Agent): Session {
  const labels = agent.tabs.length ? agent.tabs : ['Shell'];
  return { active: 0, tabs: labels.map((label) => mkTab(label)) };
}

function seedSessions(projects: Project[]): Record<string, Session> {
  const out: Record<string, Session> = {};
  projects.forEach((p) => p.agents.forEach((a) => { out[a.id] = mkSession(a); }));
  return out;
}

/**
 * May ANY seat be deleted right now?
 *
 * False only when the estate is down to its last one. `persist.readEstateText`
 * refuses a file in which no project has a usable agent, so an estate with zero
 * seats is a file the app will not read: the operator would relaunch into the
 * seed while their real estate sat on disk, unread and unwritable. A delete
 * control must therefore ask this BEFORE it offers itself, the same way the
 * split rows ask the pane cap.
 */
export function canRemoveAgent(projects: Project[]): boolean {
  return projects.reduce((n, p) => n + p.agents.length, 0) > 1;
}

/**
 * May THIS project be ungrouped right now?
 *
 * The same cliff {@link canRemoveAgent} guards, asked a module at a time. The
 * arithmetic differs and the difference is the point: that one is asked BEFORE
 * its own seat goes, so it needs more than one seat to be safe; this one counts
 * what would be LEFT, so one surviving seat anywhere in the estate is enough.
 *
 * A project with NO seats can always go: it takes nothing with it, so there is
 * no cliff to fall off. That is the common case now that Add project creates a
 * group and no lanes.
 *
 * Exported because the panel has to say WHY: a REMOVE PROJECT that is dead with
 * nothing on screen explaining it is treated in this codebase as the same defect
 * as no check at all.
 */
export function canRemoveProject(projects: Project[], projectId: string): boolean {
  const going = projects.find((p) => p.id === projectId);
  if (!going) return false;
  if (going.agents.length === 0) return true;
  return projects.reduce(
    (n, p) => n + (p.id === projectId ? 0 : p.agents.length),
    0,
  ) >= 1;
}

/** The one sentence REMOVE PROJECT is refused with, so the panel's reason and
 *  the store's refusal are the same fact. `seatEditRefusal` states the law this
 *  keeps: one copy of a rule, or the reason and the refusal drift apart. */
export const LAST_SEATS_REFUSAL = 'These are the estate’s last seats, and SIMUX will not leave itself a file it cannot read. Move a seat to another project first.';

/**
 * Why this edit cannot be saved, or null when it can.
 *
 * One copy of the rule, because the sentence on screen and the refusal in the
 * store have to be the same fact. A control that refuses without saying why is
 * treated in this codebase as the same defect as no check at all
 * (AddProjectDialog states that law where the operator can read it), and two
 * copies of a rule is how the reason and the refusal drift apart.
 *
 * A blank name is the only refusal, and it is a data rule rather than fussiness.
 * `persist.str` keeps '' verbatim and only falls back on non-strings, so a
 * cleared name reads back as '' on every launch from here on rather than
 * healing to the seat id: the rail row, the agent header, the palette row and
 * the inspector's REMOVE ... CONFIRM label all print nothing, and the operator
 * is left with a seat they cannot find again.
 *
 * Title and description are free text INCLUDING blank. The create dialog
 * substitutes 'Untitled seat' and a description because a brand new seat has to
 * say something on the rail before anyone has seen it. After that the seat is
 * the operator's, and an edit surface that writes back a string they
 * deliberately cleared is DMUX putting words in their mouth.
 */
export function seatEditRefusal(fields: SeatIdentity): string | null {
  if (!fields.name.trim()) {
    return 'A seat with no name is a rail row with nothing in it, so SIMUX will not save one.';
  }
  return null;
}



export type SeatTarget =
  | { kind: 'keep' }
  | { kind: 'move'; workspace: string; origin: LaneOrigin; laneCwd?: string };

/**
 * This seat's presence, derived from the receipts on record.
 *
 * A function of the evidence and nothing else, exported rather than exposed as a
 * store method so a surface can be tested against a hand-written set of facts
 * with no store and no network. Presence is never stored per seat: a stored
 * verdict is a copy that can go stale while the evidence it came from moves on.
 *
 * The seat's OWN host, always, through `lane_host_or`'s semantics. Proving a
 * seat on the workspace server and attaching it on a client box is the lie this
 * whole axis exists to prevent, and it can only be prevented by both sides
 * asking the same question of the same host.
 */
function guardOf(
  s: { projects: Project[]; sessions?: Record<string, Session> },
  agentId: string,
): AttachGuard {
  for (const project of s.projects) {
    const agent = project.agents.find((a) => a.id === agentId);
    if (agent) return seatAttachGuard(s, agent);
  }
  return {};
}

export function presenceOf(
  s: Pick<State, 'hostPresence' | 'absentFacts'> & { sessions: Record<string, Session> },
  project: Pick<Project, 'host'>,
  agent: Pick<Agent, 'id' | 'workspace' | 'launch'>,
): Presence {
  return seatPresence({
    host: s.hostPresence[hostKey(project)],
    point: s.absentFacts[agent.id],
    workspace: presenceAddress(agent.workspace, projectHost(project), seatAttachGuard(s, agent)),
  });
}

/**
 * Is this seat still in the estate?
 *
 * ASKED BEFORE ANY EVIDENCE IS FILED, because a probe outlives the seat it was
 * asked about. `removeAgent` deletes a seat's point fact and its arm on the way
 * out, and states in its own comment why: `seatIdFor` derives the id from the
 * workspace name, so a seat deleted and a lane of that name created again land
 * on the SAME id, and an inherited point fact is a recorded fact about a session
 * that no longer exists - one that `RepairFacts` would then pick a repair from.
 * An ssh already in the air when the seat goes writes that fact straight back,
 * which is that guarantee undone by an eight second window the operator is
 * looking straight at: the GONE panel carries DELETE SEAT beside the RE-CHECK
 * that started the probe.
 */
function hasAgent(projects: Project[], id: string): boolean {
  return projects.some((p) => p.agents.some((a) => a.id === id));
}

/**
 * The evidence on record for one seat, found from the seat's id alone.
 *
 * ONE LOOKUP ANSWERS TWO QUESTIONS, and that is the point of it being one
 * function. {@link hasAgent} asks whether the seat is still in the estate;
 * `hostKey(project)` asks which host its evidence is a fact about. A caller that
 * answered those separately could file a receipt read on one host against a seat
 * that lives on another, which is never-must 5, and no signature can stop it
 * from happening. Here the project the seat was FOUND IN is the project the
 * evidence is built from, so there is no path on which the two can disagree.
 *
 * Null means no such seat, which is the only honest answer to "what is the
 * evidence for a seat that is not there".
 */
function evidenceOf(
  s: Pick<State, 'projects' | 'hostPresence' | 'absentFacts' | 'sessions'>,
  agentId: string,
): SeatEvidence | null {
  for (const project of s.projects) {
    for (const agent of project.agents) {
      if (agent.id !== agentId) continue;
      return {
        host: s.hostPresence[hostKey(project)],
        point: s.absentFacts[agentId],
        workspace: presenceAddress(agent.workspace, projectHost(project), seatAttachGuard(s, agent)),
      };
    }
  }
  return null;
}

/**
 * Is this answer still about the seat it was ASKED about?
 *
 * {@link hasAgent} asks a weaker question - does an agent with this id exist
 * now - and an id is not an identity here. `seatIdFor` derives the id from the
 * workspace name, so a seat deleted and a seat added back under that name land
 * on the SAME id: the guard passes and the dead session's receipt is filed
 * against the newborn, which is the inheritance `removeAgent` deletes evidence
 * to prevent, happening through the front door instead.
 *
 * A POINT FACT IS A FACT ABOUT (HOST, WORKSPACE) AND NOTHING ELSE, so all three
 * are captured when the question goes out and compared when the answer lands:
 *
 *   - the workspace, because that is the name the far side was asked about;
 *   - the HOST, because never-must 5 is proof on host A carrying a mount on host
 *     B. Delete a seat while its probe is in the air, add it back under a
 *     project on a different box, and the Mac's answer decides a seat that now
 *     lives on the workspace server. No host edit is needed to reach that, which is
 *     why the check cannot rest on `project.host` having no edit path;
 *   - and the seat's epoch, because a delete and an add of the SAME name on the
 *     SAME host is invisible to the other two. {@link State.seatEpoch} is the
 *     only thing that can tell those two seats apart, and telling them apart is
 *     the whole of `removeAgent`'s guarantee.
 */
function stillTheSameSeat(
  s: Pick<State, 'projects' | 'seatEpoch'> & { sessions?: Record<string, Session> },
  id: string,
  host: string,
  workspace: string,
  epoch: number,
): boolean {
  if ((s.seatEpoch[id] ?? 0) !== epoch) return false;
  for (const project of s.projects) {
    for (const agent of project.agents) {
      if (agent.id !== id) continue;
      const guard = seatAttachGuard(s, agent);
      return presenceAddress(agent.workspace, projectHost(project), guard) === presenceAddress(workspace, projectHost(project), guard) && hostKey(project) === host;
    }
  }
  return false;
}

/**
 * WHICH HOSTS AND SEATS THE CADENCE ALREADY HAS AN SSH OUT FOR.
 *
 * Module level because it is a fact about this process's in-flight work and
 * never about the estate: nothing renders it, nothing persists it, and a store
 * field would invite a surface to subscribe to it.
 *
 * A window restore used to start one sweep from `focus` and another from
 * `visibilitychange` in the same task. The shared shown signal now folds that
 * pair, while this guard remains the store's protection against any other
 * overlapping caller.
 *
 * ONLY THE SWEEP CONSULTS THIS. `recheckSeat` is a pressed control and a press
 * is owed its own look; silently reusing somebody else's in-flight probe is how
 * a hand-pressed verb becomes a no-op.
 */
const sweeping = { hosts: new Set<string>(), seats: new Set<string>() };
/** A host whose first read failed and whose one quick re-ask is pending or in the air (task 623). */
const firstReasks = new Map<string, {
  timer: ReturnType<typeof setTimeout> | null; firing: boolean; firstMs: number;
  /** True when the read that scheduled this re-ask learned nothing (the wire gate's words) rather than failed. */
  busy?: boolean;
}>();
/** Hosts that never answered whose first read learned nothing (the wire gate's own words) and were asked once more
 *  soon after. Once per host per run: after that the cadence asks, every tick, because a host with no record is due. */
const busyReasked = new Set<string>();

/** Did this project's HOST fail to answer? A host fact, drawn once per host
 *  rather than once per seat, because a blind host is one thing that happened
 *  and not one thing per row. Unproven is not blind: a host nobody has asked yet
 *  has not failed to answer. */
export function hostIsBlind(
  s: Pick<State, 'hostPresence'>,
  project: Pick<Project, 'host'>,
): boolean {
  return s.hostPresence[hostKey(project)]?.kind === 'blind';
}

/**
 * Drop every pressed attach a PROOF has since superseded.
 *
 * A press is the reason a terminal is mounted only until a receipt arrives. Once
 * one does - the ATTACH ANYWAY probe answering, the listing that BRING UP's
 * `online` brought back - presence carries the mount by itself and the press is
 * spent. Left standing, a stale arm would go on holding a terminal open across
 * the NEXT answer, so a lane that died an hour later would keep a live pane over
 * it: exactly the class of lie the whole axis exists to close, rebuilt out of
 * the machinery that was supposed to prevent it.
 *
 * ONLY A PRESENT RECEIPT SPENDS IT, and that asymmetry is the whole of it. BRING
 * UP is pressed on a seat that is proven ABSENT, and the cadence will go on
 * proving it absent for as long as `online` takes to boot the lane; a rule that
 * dropped the arm on any later proof would unmount the resurrection it just
 * started. What ends a pressed attach that does not come up is the ATTACH's own
 * exit, which is where `disarmAttach` is called from.
 *
 * Called from every one of the four receipt writers - `probeHost`, `probeSeat`,
 * `provePresent` and `proveByActivity` - because those are the only ways a
 * receipt reaches this store, and a fifth would have to come here too.
 *
 * AND ARRIVING HERE IS NOT THE SAME AS SPENDING ONE, which the fourth writer
 * makes visible. This test is `provenAt` against the press, and `provenAt`
 * answers a pane re-file at the ask moment of the proof it continues rather than
 * at the classifier call it landed on. So a re-file whose proof is older than the
 * press cannot spend that press however often it re-files: the arm waits for a
 * receipt that really did look after the operator's hand, which is L4 in the
 * words `tests/presenceMatrix.test.ts` states it in, and where it is pinned.
 */
function settleArms(s: Pick<State, 'pressedAttach' | 'projects' | 'hostPresence' | 'absentFacts' | 'sessions'>):
Record<string, PressedAttach> {
  const held = Object.keys(s.pressedAttach);
  if (!held.length) return s.pressedAttach;
  const kept: Record<string, PressedAttach> = {};
  for (const project of s.projects) {
    for (const agent of project.agents) {
      const arm = s.pressedAttach[agent.id];
      if (!arm) continue;
      const evidence = {
        host: s.hostPresence[hostKey(project)],
        point: s.absentFacts[agent.id],
        workspace: presenceAddress(agent.workspace, projectHost(project), seatAttachGuard(s, agent)),
      };
      const at = provenAt(evidence);
      if (seatPresence(evidence) === 'PRESENT' && at !== null && at >= arm.at) continue;
      kept[agent.id] = arm;
    }
  }
  // Identity matters: this runs inside every probe's `set`, and a fresh object
  // per answer would re-render every subscriber on a cadence tick that changed
  // nothing.
  return Object.keys(kept).length === held.length ? s.pressedAttach : kept;
}

/** The lanes one seat stands for: its workspace, and the estate's own lane name for it when the lane map says the
 *  two differ (an alias such as `starkdigital-sales` for `stark-sales`). */
function seatLanes(s: Pick<State, 'laneMap'>, project: Project, agent: Agent): string[] {
  const lane = laneForSeat(s.laneMap, project, agent);
  return lane && lane !== agent.workspace ? [agent.workspace, lane] : [agent.workspace];
}

/** Every seat in rail order, flattened. Drives ⌘[ / ⌘] and the palette. */
export function flatten(projects: Project[]): { p: Project; a: Agent }[] {
  const out: { p: Project; a: Agent }[] = [];
  projects.forEach((p) => p.agents.forEach((a) => out.push({ p, a })));
  return out;
}



export type GlyphOwner = 'add-agent' | 'edit-agent' | 'add-project' | 'edit-project';

/** An open picker: who asked, what they wear now, and where a dropped file is
 *  staged for them. */
export interface GlyphPick {
  owner: GlyphOwner;
  /**
   * What the owner's tile holds RIGHT NOW, in the images map's own terms: '' for
   * nothing, `preset:<token>`, a file path or a data URL. The picker opens with
   * it marked, so a seat that already wears a glyph does not open a grid that
   * says nothing is chosen.
   */
  value: string;
  /**
   * Where a file dropped INSIDE the picker is written before the thing that will
   * own it exists. It is the OWNER'S staging key and not the picker's, so a
   * picture dropped on the picker and a picture dropped on the tile behind it
   * are the same file under the same key, and the owner's own release path
   * covers both. See `lib/nativeDrop` and `persist.saveImageBytes`.
   */
  stage: string;
  /**
   * WHO this picker is picking for, in the head's own scope slot: `Content ·
   * Dovetail` on the page.
   *
   * Supplied by the owner rather than derived here, because for two of the four
   * owners the subject does not exist yet: Add agent's seat is a draft in a
   * dialog and Add project's client is a name being typed. A picker that read
   * the store for it would say `Dovetail · no seat` over a form that has a
   * perfectly good name in its NAME field.
   */
  scope: string;
}

/** The picker's answer, waiting for the tile that asked. */
export interface GlyphAnswer {
  owner: GlyphOwner;
  /** The chosen value, in the images map's own terms. '' means the owner asked
   *  for nothing at all, which is how a glyph is taken back off a tile. */
  value: string;
}



export interface ProjectEdit {
  name: string;
  path: string;
  branch: string;
  /** The ssh target this project's lanes live on. Blank means the estate
   *  server, so blank DELETES the key rather than writing an empty string. */
  host: string;
  /** The project's directory on the lane host. Blank, or a repeat of `path`,
   *  means "the same string" and deletes the key. */
  hostPath: string;
  /** The code that leads this project's session names. Written when it is
   *  a valid prefix; blank or malformed deletes the key and the project goes
   *  back to deriving one from its name; absent leaves the key as it is, for
   *  a caller that is not editing it. See `Project.prefix`. */
  prefix?: string;
  /**
   * WHERE THE CHAT RUNS, or `null` for where the lane runs.
   *
   * THE ONE MEMBER THAT IS NOT A STRING, said out loud because the paragraph
   * above sets the rule it breaks. The other five are fields, and a field's
   * empty value is a blank string. This one is a CHOICE with a path under it,
   * and the choice has three answers, of which "where the lane runs" is not a
   * path at all. Spelling that as a blank `chatCwd` would make the operator's
   * pick and a half-typed path the same state, so the panel could not tell a
   * choice he made from a field he had not finished.
   *
   * `null` DELETES `Project.chat`, which is what every project written before
   * the field existed means. See {@link Project.chat}.
   */
  chat: ChatWorkspace | null;
}

export interface State {
  projects: Project[];
  /** THE PAGES OF THE BROWSERS, by view name (`lib/browserPage`): one for each
   *  project that has opened its browser, and General's. Not a pane of any
   *  seat's tabs. Each one's address and title are kept in estate.json since
   *  the basics batch (15 Nov 2026, lib/browserPagesSaved), and boot puts them
   *  back; the page loads only when he opens the browser. */
  browserPages: Record<string, BrowserPage>;
  proj: string;
  agent: string;
  /** Runtime only: Assistant opens at her corner, independently of the stage. */
  assistantChatAgent: string | null;
  sessions: Record<string, Session>;
  themeId: ThemeId;
  matchMac: boolean;
  dayTheme: ThemeId;
  nightTheme: ThemeId;
  /** Runtime only. Each window reads the Mac before its first paint. */
  macDark: boolean;
  

  look: Look;
  /** Saved fold choices. Only toggleProject changes a live choice; hydration restores missing choices. */
  collapsed: Record<string, boolean>;
  

  archiveOpen: boolean;
  /**
   * ONLY THE LANES HE USES (slim line 2, passed 8 Oct 2026): the last time each seat was opened or left, epoch ms, by
   * seat id. The app kept no such record before this build; lib/laneUse.ts states the rule that reads it. Beside
   * `collapsed` because it is the same class of thing: how the rail sits for him, kept in the estate file.
   */
  laneUse: LaneUse;
  /** His own choice per seat, by seat id: Always show, or Hide from the list. No entry is the 14 day rule. */
  laneShow: Record<string, LaneShow>;
  /** When this app started its record of use, epoch ms, or null before it has (lib/laneUse.ts: no record hides
   *  nothing). Set once, by the persistence boot. */
  laneUseSince: number | null;
  

  folders: RailFolder[];
  /** The top level's keys, "p:<project id>" or "f:<folder id>"; empty while there is no folder. */
  railOrder: string[];
  

  pinnedLanes: string[];
  /** The folder just made, until the rail has opened its name field (runtime only, never saved). */
  newFolder: string | null;
  query: string;
  palette: boolean;
  paletteQuery: string;
  paletteIndex: number;
  inspector: boolean;
  /** The estate Search pop-up. */
  files: boolean;
  /** Every lane at a glance (⌘G): one row per lane, its task, its state and
   *  its latest confirmed update. An overlay like Search, never a rail mark. */
  glance: boolean;
  

  usage: boolean;
   
  findSaid: boolean;
  /** The one dialog session. The five booleans below are derived selectors for
   * existing callers and never independent state. */
  dialog: DialogSession;
  addAgentOpen: boolean;
  /**
   * WHICH project the open Add agent dialog is creating a seat in.
   *
   * Creation is scoped to a project now and the dialog carries no project chips.
   * There are exactly TWO doors into it and this field is what tells them apart:
   * the greyed `+ ADD AGENT` row under a module, which names its own project,
   * and the palette's `add-agent` row, which names none and therefore means the
   * SELECTED one. (No native menu item opens this dialog. A note here used to
   * claim a third door; `menu.rs` has never had one.) Holding it here rather
   * than in the dialog's own state is what makes the dialog's host and cwd
   * inherited facts it displays rather than fields it asks for, and it is read
   * fresh on every open for the same reason the form is: the estate moves while
   * the dialog is shut.
   */
  addAgentProject: string;
  addProjectOpen: boolean;
  editAgentOpen: boolean;
  

  editProjectOpen: boolean;
  /** The project the open Edit project panel is about. Settled at open time,
   *  never re-read from `proj` while the panel is up. */
  editProjectId: string;
  

  /* `path` IS THE THIRD DOOR AND IT COMES FROM THE THREAD (2026-08-25). A chat
   * turn whose project names a workspace its host does not have now says so in
   * the thread and offers FIX THE PROJECT PATH; that door is about REPO PATH,
   * so the caret lands there. Opening the panel on CLIENT NAME from a bubble
   * about a path would be the same half repair the host mark would have been.
   */
  editProjectFocus: 'name' | 'host' | 'path';
  /** Settings. An overlay like the three above, and counted as one by
   *  `shortcuts.overlayIsOpen`, so ⌘T cannot open a tab behind it. */
  settingsOpen: boolean;
  

  glyphPicker: GlyphPick | null;
  /**
   * WHAT THE PICKER SETTLED ON, waiting for its owner to take it.
   *
   * The picker closes on USE GLYPH and the owner reads this on its next render,
   * writes it into its own draft and clears it. It is a HANDOFF and not a
   * store of record: nothing is persisted from here, and the owning dialog's
   * SAVE or CREATE is still the only write.
   */
  glyphAnswer: GlyphAnswer | null;
  

  renaming: string | null;
  images: Record<string, string>;
  /** Terminal type size, 11-16px. */
  terminalScale: number;
  compact: boolean;
  

  tooltips: boolean;
  

  chatDoor: ChatDoor;
   
  composerField: ComposerField;
  

  inboxSound: boolean;
  

  inboxSoundPick: InboxSoundName;
  

  simpleMode: boolean;
  /** The build the What's new card was last closed on, as its full commit, or
   *  null when it never has been. The card shows once per build: closed on
   *  this build, it stays closed (lib/whatsNew/whatsNew). Persists in
   *  estate.json, written only once it is set; `setWhatsNewShown` is its one
   *  writer, called by the card's Close and Escape. */
  whatsNewShown: string | null;
  

  laneAdopt: LaneAdoptRecord;
  

  docPlaces: DocPlaces;
  

  savedPlaces: SavedPlaces;
  /** THE PICTURE A PROJECT REQUEST SET, by request id: kept as it was read from estate.json and written back unchanged,
   *  so a saved file keeps its pictures. Nothing in SIMUX sets a new one. */
  requestPictures: Record<string, RequestPictureRecord>;
  

  laneKept: LaneKept;
  /** Runtime drafts use stable pane ids, so a remount or reattach keeps text. */
  composerDrafts: Record<string, string>;
  /** The pictures and files beside each of those drafts, on the same key.
   *  Runtime only, like the words: see lib/dockDraft. */
  composerAttachments: Record<string, DockAttachments>;
  railVisible: boolean;
  /**
   * Ticks every time the store settles WHICH PANE the operator is working in -
   * including when the answer is the same pane it already was.
   *
   * A pane cannot be given the keyboard off the focused FLAG alone. Closing an
   * unfocused pane leaves the survivor's flag exactly as it was, still true, so
   * an effect keyed on it does not run - while the pointer press that did the
   * closing has already taken the keyboard off that terminal, because a press on
   * something that cannot hold focus moves focus to the document. The operator
   * was left looking at a focus ring, typing into nothing, with a click the only
   * way back. A boolean can only report a CHANGE, and the defect is precisely
   * the case where nothing changed; this counter reports the EVENT - focus was
   * asserted - which is what a terminal has to hear.
   *
   * Runtime only. Which pane is focused is persisted; the assertions are not.
   */
  focusSeq: number;
  

  /** From `cmux --version` at launch. null renders as `CMUX -`. */
  cmuxVersion: string | null;

  /**
   * What the lane host reported when it CREATED this seat's lane, keyed by agent
   * id. Runtime only, and evidence like everything else in this store that is:
   * it is what ONE receipt said at ONE moment, and a later run did not see that
   * receipt. `persist.toEstate` names its keys one by one, so this is excluded
   * from the file by construction rather than by anyone remembering to exclude
   * it - the same guarantee `status` and `hostPresence` have.
   *
   * It exists because the dialog that read the receipt closes the instant the
   * seat exists, and `lane-lifecycle.py` only registers AT CREATE: a lane that
   * came up on a client box with no `.lanes.conf` is unprotected for the whole
   * run, and §7 puts that fact on the seat rather than in a notice that
   * disappeared.
   */
  laneBirths: Record<string, LaneBirth>;

  /* ---- PRESENCE, and it is RUNTIME ONLY ----
   *
   * What each HOST last answered, keyed by the trimmed `project.host` with blank
   * meaning the workspace server. Per host and never per seat, for two reasons: one
   * ssh answers every seat on that host at once, and blindness is a fact about a
   * host rather than about a seat. A seat's own presence is DERIVED at read time
   * by `lib/presence.seatPresence`, never stored, so it cannot go stale on its
   * own.
   *
   * Nothing here is ever written to estate.json. `persist.toEstate` names the
   * keys it saves one by one, so a runtime field is excluded by construction
   * rather than by anyone remembering to exclude it, the same guarantee
   * `status` has had since the file was written. Presence is evidence, and
   * evidence belongs to the run that gathered it.
   */
  hostPresence: Record<string, HostPresence>;
  /** What a POINT probe said about one seat, keyed by agent id. Carries the
   *  registered and declared bits, which only the point probe can know and which
   *  are what the state panel's repair verbs are chosen by. */
  absentFacts: Record<string, PointFact>;
  

  /** When each lane's current run started, so a finish can say how long it was.
   *  Cleared at the edge it is read on, because a run length that outlives its
   *  run would date the next one from the wrong moment. */
  beltRunStarted: Record<string, number>;
  /**
   * HOW MANY TIMES A SEAT OF THIS ID HAS BEEN DELETED, keyed by agent id.
   *
   * Seat ids are REUSED by construction: `seatIdFor` derives the id from the
   * workspace name, so deleting the seat for `soylent-sales` and adding one of
   * that name back yields the same id. Every other guard in this file reads the
   * id, so to every one of them those are the same seat - and an ssh that was in
   * the air across the delete files the dead session's receipt against the
   * newborn, which is exactly the inheritance `removeAgent` deletes the evidence
   * to prevent. This counter is the one thing that survives the delete and can
   * say they are different, so an answer captures it on the way out and
   * {@link stillTheSameSeat} compares it on the way in.
   *
   * Monotonic and never cleaned up: it is a handful of integers, and forgetting
   * one is the bug. Runtime only, like every evidence field above it.
   */
  seatEpoch: Record<string, number>;
  /**
   * WHICH SEATS HAVE AN ATTACH THE OPERATOR PRESSED, keyed by agent id.
   *
   * The two lawful spawns below PRESENT, and the record of which hand started
   * them. `lib/seatStage.seatStage` reads exactly this to let a terminal mount
   * on a seat no receipt has proven, so a mount that is not earned by a proof
   * has to be earned by a press - and nothing in the probe path, the cadence or
   * the selection path may write here. Cleared the moment the attach ends, so a
   * pressed resurrection that failed falls back to the state panel with its
   * verbs rather than sitting in a dead terminal.
   *
   * Runtime only, like every other evidence field on this store.
   */
  pressedAttach: Record<string, PressedAttach>;

  


  /** What the answers tree last said. `unread` until the first sweep lands, and
   *  never drawn as an empty inbox: unknown is drawn as unknown. RUNTIME ONLY, like every evidence field
   *  above: the answers are files on the estate, so re-reading them beats
   *  replaying a copy of what they said. */
  answers: AnswersFeed;
  /**
   * WHICH ESTATE LANE IS WHICH SEAT, as the estate itself publishes it.
   *
   * `~/.dmux/estate/lane-workspace-map.conf`, swept beside the answers tree
   * because it answers the question the answers tree keeps asking: a filed note
   * carries a LANE name, and the seat it belongs to may wear a different word.
   * `unread` until the first sweep lands and never drawn as an empty mapping,
   * the rule {@link State.answers} keeps for the same reason. RUNTIME ONLY: it
   * is a file on the estate, so re-reading it beats replaying a copy.
   */
  laneMap: LaneMapFeed;
  /**
   * WHAT IS RUNNING UNDER EACH LANE, keyed by host, for the rail's orbit rings
   * (DATAFEED, 2026-08-22).
   *
   * One sweep of `~/.dmux/state/lane-subagents/<lane>.json` on every watched
   * host, each ledger's writer pid proven alive far side before its bytes
   * cross, parsed by the SAME reader the dock's own chip trusts. `unread`
   * until the first sweep lands, and unknown is drawn as unknown: the rail
   * derives its `below` map from this and from nothing else, and a lane this
   * feed cannot answer for stays ringless, which is the rail states page's
   * "neither is ever inferred" law. RUNTIME ONLY, like every evidence field
   * in this store: the ledgers are files on the estate, so re-reading them
   * beats replaying a copy of what they said.
   */
  subagentsFeed: SubagentsFeed;
  

  attentionFeed: AttentionFeedsByHost;
  /** Bumped only when the indexed attention answer changes. */
  attentionVersion: number;
  

  answerDispositions: AnswerMarks;
  /** The same marks kept by the NOTE (its host, file and digest), so a lane rename cannot bring a cleared note back
   *  (lib/noteMarkFollow, fix A of 10 Nov 2026). `answersNoteMarks` in estate.json. */
  answerNoteMarks: AnswerNoteMarks;
  

  answerFaultsCleared: AnswerFaultMarks;
  

  answerSnoozes: AnswerSnoozes;
  /**
   * THE LANES HE HAS QUIETED FOR AN HOUR (lib/laneQuiet), by lane address key. PERSISTED beside the snoozes, and
   * decided against `snoozeClock` like them: a quiet lane's notes read as filed (lib/inboxWaiting.alertMarks) until
   * its hour ends, then arrive together as new.
   */
  lanesQuiet: QuietLanes;
  /**
   * THE PROJECTS HE HAS QUIETED UNTIL MORNING (lib/projectQuiet, ask cea239), by project id. PERSISTED, written only
   * while one is quiet. Unlike a quiet lane, nothing waits: the notes land and count, only their sound stops, decided
   * against the real clock at the moment each note lands.
   */
  projectsQuiet: QuietProjects;
  /**
   * THE TIME EVERY SNOOZE IS DECIDED AGAINST, epoch ms. Runtime only. It moves
   * when a snooze falls due (a timer armed for the next return, and the answers
   * sweep for a Mac that slept through the timer) and when he snoozes, and at
   * no other time, so a note leaves and returns on exactly those moves.
   */
  snoozeClock: number;
  

  answersLane: LaneAddress | null;
  

  inboxProject: string | null;
  /** THE INBOX ROW IS CHOSEN only after he pressed it (or the top bar inbox key): never merely because no scope is set. A
   *  lane or project pressed, or any scope set to a lane or project, clears it. Runtime only. */
  inboxChosen: boolean;
  

  answersTab: InboxTab;
  /** THE STAGE'S CHANGES (lib/stageProto), each behind its own flag, all on by default: the app draws the stage. A
   *  test may set them off to draw the old look. Runtime only, never written to estate.json. */
  stageProto: StageProto;
  setStageProto: (patch: Partial<StageProto>) => void;

  selectAgent: (id: string) => void;
  toggleProject: (id: string) => void;
  /** Make a project active without touching its fold. */
  focusProject: (id: string) => void;
  setQuery: (q: string) => void;
  setTheme: (id: ThemeId) => void;
  setMatchMac: (match: boolean) => void;
  setDayTheme: (id: ThemeId) => void;
  setNightTheme: (id: ThemeId) => void;
  toggleInspector: () => void;
  toggleFiles: () => void;
  setFiles: (open: boolean) => void;
  /** Open or close the glance overlay. Opening is refused under a dialog and
   *  shuts the palette and Search, the rule `setFiles` keeps. */
  setGlance: (open: boolean) => void;
  toggleGlance: () => void;
  /** Open or close the usage dashboard. Opening is refused under a dialog and
   *  shuts the palette, Search and glance, the rule `setGlance` keeps. */
  setUsage: (open: boolean) => void;
  /** Open or close find across every lane. Opening is refused under a dialog and shuts the palette, Search, glance
   *  and usage, the rule `setGlance` keeps. */
  setFindSaid: (open: boolean) => void;
  setPalette: (open: boolean) => void;
  setPaletteQuery: (q: string) => void;
  setPaletteIndex: (i: number) => void;
  /** Open or close Add agent. `projectId` names the module the seat is being
   *  created in; omitted means the selected project, which is what the palette's
   *  `add-agent` row means. Those are the only two callers. */
  setAddAgentOpen: (open: boolean, projectId?: string) => void;
  setAddProjectOpen: (open: boolean) => void;
  setEditAgentOpen: (open: boolean) => void;
  /** Open or close Edit project. `projectId` names the module the door was on;
   *  omitted means the selected one, exactly as `setAddAgentOpen` reads it. */
  setEditProjectOpen: (
    open: boolean,
    projectId?: string,
    focus?: 'name' | 'host' | 'path',
  ) => void;
  /** Open or close Settings. Clears the palette on the way in, like every other
   *  overlay setter here, so the palette row that opens it needs no `close()`
   *  of its own. */
  setSettingsOpen: (open: boolean) => void;
  /** Raise the glyph picker for one tile. Refused unless that tile's OWN dialog
   *  is open and no picker is already up; see {@link State.glyphPicker}. */
  openGlyphPicker: (pick: GlyphPick) => void;
  /** Put the picker away with no answer: ✕, CANCEL, Escape, a click outside. */
  closeGlyphPicker: () => void;
  /** USE GLYPH. Files the answer for the owner and closes the picker in one
   *  write, so there is no frame in which both are true. */
  takeGlyph: (value: string) => void;
  /** The owner has taken its answer and written it into its own draft. */
  clearGlyphAnswer: () => void;
  closeOverlays: () => void;
  setImage: (key: string, path: string | null) => void;
  setStatus: (agentId: string, status: AgentStatus) => void;
  setCmuxVersion: (v: string | null) => void;

  /* ---- the probes. READ ONLY, ALL THREE ----
   *
   * None of these may spawn, heal, register or delete, now or ever. They ask a
   * host a question and write down what it said. The verbs that ACT on an answer
   * are pressed by an operator and live elsewhere; a probe that could start a
   * lane would turn every cadence tick into an act nobody performed.
   */

  /** Ask ONE host which sessions it has, and record the answer with the round
   *  trip it cost. */
  probeHost: (host: string) => Promise<void>;
  /** Ask every distinct host in the estate, in parallel, so one blind host holds
   *  only its own seats for the connect timeout. `due` asks only the hosts the
   *  cadence says are stale; without it every host is asked. Then, on either
   *  path, one point probe for each seat the listings cannot answer for and
   *  whose own proof has gone stale - `lib/presence.pointDue` names them, and
   *  names nothing else. */
  sweepPresence: (opts?: { due?: boolean }) => Promise<void>;
  /** Point-probe ONE seat on ONE host. The prover of record for a reachable host
   *  whose tmux server is down, which a listing can only read as blind. */
  probeSeat: (agentId: string, host: string, workspace: string) => Promise<void>;
  /**
   * Re-prove ONE seat: the host's listing, and then the point probe when the
   * listing did not leave it PRESENT AND FRESH.
   *
   * THE ONE RE-PROVE, and the reason it is one function is that three surfaces
   * ask the same question for three reasons and must not ask it three different
   * ways: the attach path before it spawns on a stale proof, a selection that
   * lands on a seat that is not PRESENT-fresh, and the RE-CHECK verb. The point
   * probe is the second half rather than a parallel one because a listing
   * answers every seat on the host for one ssh, and asking twice for a seat the
   * listing already proved is an ssh nobody needed.
   *
   * It is also what fills in the `registered` bit a GONE panel chooses its
   * repair by: a listing proves the session gone and nothing more.
   *
   * BOTH HALVES ARE ASKED ABOUT THE PROOF, never about a host RECORD and never
   * about the verdict alone, and that is the whole of what makes this function
   * able to prove anything. Two ways it could not:
   *
   *   A host-record freshness question is KIND-AGNOSTIC, so a blind answer ten
   *   seconds old counted as fresh and suppressed the listing - a re-prove whose
   *   first half was skipped because the host had recently failed to answer.
   *   `provenAt` is null under a blind host, and null is never fresh, so
   *   blindness can no longer buy a seat out of being asked.
   *
   *   A verdict-only question skips the point probe for a seat that is PRESENT
   *   off an arbitrarily old point receipt while its host reads blind: a blind
   *   host never outranks a proof, so that seat derives PRESENT forever, never
   *   reaches HOST UNREACHED, and the attach path spawns a live surface over an
   *   hour-old proof having asked nobody anything. That is exactly the
   *   dead-listing edge the point probe exists for, so it is what gets asked.
   *
   * READ ONLY, exactly like the three above. `force` re-asks the host even when
   * the proof is fresh, which is what a pressed RE-CHECK means and what a
   * selection does not.
   */
  recheckSeat: (
    agentId: string,
    host: string,
    workspace: string,
    opts?: { force?: boolean },
  ) => Promise<void>;

  /* ---- the pressed acts. NOT probes ---- */

  /** File a receipt that PROVES this seat present, with the moment it arrived.
   *  Written by the two create paths and by nothing else: `AddAgentDialog`'s
   *  create and `seatVerbs.recreate`, both on a `createLane` `done`, which is a
   *  receipt in exactly the way a point probe's `running: true` is - tmux
   *  printed the name of a session it had just made. Nothing else may call it,
   *  and nothing may call it to record an assumption. */
  provePresent: (agentId: string, at?: number) => void;
  /**
   * File the FOURTH receipt: this seat's PTY classifier is producing activity
   * readings, so the attach a proof already earned is still alive.
   *
   * Written by the status watcher and by nothing else - `lib/status.pollStatuses`
   * folds one reading per seat and hands it straight here, which is the same
   * shape as every other answer in this store: the file that asks writes down
   * what it was told and derives nothing.
   *
   * `status` is the seat's folded reading, `at` the moment the classifier
   * answered and `ms` what that round trip cost, so the record says when it
   * LOOKED rather than only when it landed. Most calls file nothing:
   * `lib/presence.readActivity` holds the rule, and it is deliberately narrow.
   *
   * NOT A PROBE AND NOT AN ACT. It reaches no host, and it cannot spawn, heal,
   * register or delete - it only writes down a reading the watcher already took
   * for the dots.
   */
  proveByActivity: (agentId: string, status: AgentStatus, at: number, ms: number) => void;
  /** Record that the OPERATOR pressed an attach on a seat no receipt has proven.
   *  The only writer of {@link State.pressedAttach}. */
  armAttach: (agentId: string, verb: PressedAttach['verb']) => void;
  /** Drop that record. Called when the pressed attach ends, however it ends. */
  disarmAttach: (agentId: string) => void;
  /** Forget every PTY id this seat's panes are holding, so the next mount
   *  attaches instead of rebinding a terminal whose attach is over. The
   *  terminals themselves are ended by TerminalColumn's reaper, which runs off
   *  this same change - a pane nothing references is a pane whose PTY nothing
   *  will ever show. Pressed-verb machinery only: a live seat's panes are never
   *  cleared out from under it. */
  resetSeatPtys: (agentId: string) => void;
  setTerminalScale: (n: number) => void;
  /** Rail density. Comfortable (false) is 32px plates with titles; compact
   *  (true) is 26px plates, tighter rows and no titles. */
  setCompact: (compact: boolean) => void;
  /** The one writer of {@link State.tooltips}. Settings is the only surface that
   *  calls it; there is deliberately no palette row, because a sixth preference
   *  verb in the palette is the pile-up the Settings dialog exists to end. */
  setTooltips: (on: boolean) => void;
  /** The one writer of {@link State.chatDoor}; Settings is the only surface
   *  that calls it, on the same terms as `setTooltips`. */
  setChatDoor: (door: ChatDoor) => void;
  setComposerField: (field: ComposerField) => void;
  /** The one writer of {@link State.inboxSound}. */
  setInboxSound: (on: boolean) => void;
  /** The one writer of {@link State.inboxSoundPick}; an unknown name is clay. */
  setInboxSoundPick: (name: InboxSoundName) => void;
  /** The one writer of {@link State.simpleMode}. */
  setSimpleMode: (on: boolean) => void;
  /** The one writer of {@link State.whatsNewShown}: the What's new card, closed. */
  setWhatsNewShown: (commit: string | null) => void;
  /** The adopt sweep's writer of {@link State.laneAdopt}. A deleted seat notes its lane through
   *  `removeAgent` and `removeProject` themselves. */
  setLaneAdopt: (record: LaneAdoptRecord) => void;
  /** The one writer of {@link State.docPlaces} (lib/docPlace `writeDocPlace`). */
  setDocPlaces: (places: DocPlaces) => void;
  /** Saves a page in a browser's list (lib/savedPlaces withSaved): the one writer, with removePlace. */
  savePlace: (view: string, place: SavedPlace) => void;
  /** Removes an address from a browser's list (lib/savedPlaces withoutSaved). */
  removePlace: (view: string, address: string) => void;
  /** The one writer of {@link State.laneKept} (lib/laneSaved `keepThing`, `dropKept`). */
  setLaneKept: (laneKept: LaneKept) => void;
  setComposerDraft: (pane: string, value: string | ((draft: string) => string)) => void;
  /** Change one list of one pane's held attachments, for the route the write
   *  was made on. Every caller names its own draft, never the one on screen, so
   *  an upload lands in the lane it started in. See lib/dockDraft. */
  changeComposerAttachments: <K extends DockListName>(
    pane: string, route: string, list: K, change: DockListChange<K>,
    stale?: (dropped: DockPasted[]) => void,
  ) => void;
  toggleRail: () => void;

  newTab: (target?: TerminalTarget) => void;
  renameTab: (index: number, name: string) => void;
  closeTab: (index: number) => void;
  selectTab: (index: number) => void;
  

  moveTab: (from: number, to: number) => void;
  

  openDocTab: (location: ReadableLocation, name: string) =>
    | { ok: true; existed: boolean }
    | { ok: false; detail: string };
  /** Open one inbox review in its own tab, full width and alone; a second
   *  press selects the tab it already has. */
  openEvalTab: (of: EvalOf, name: string) => { ok: boolean; existed?: boolean; detail?: string };
  /** THE STAGE PROTOTYPE'S CHANGES D AND E (lib/stageProto): a note pressed in the inbox. A note from another lane takes
   *  the rail to that lane first (d); then, with e on, the note goes up full on its lane's stage, over the chat (one
   *  thing at a time: a page standing there is put away first). True when the note is on the stage; false leaves the
   *  press to the inbox, which unfolds the note in place as it always did. */
  openNoteOnStage: (of: EvalOf, kind: 'card' | 'eval') => boolean;
  /** THE ROOM A NOTE'S OWN BUTTON ASKS FOR: the note on its lane's stage whatever its type's place, for the press that
   *  wants its whole page or file read large (an update's "Read the full update", a file's "Read it all"). True when the
   *  note is on the stage; false leaves the press to the caller's own way. */
  openNoteFull: (of: EvalOf) => boolean;
  

  openWebTab: (url: string) =>
    | { ok: true; existed: boolean }
    | { ok: false; detail: string };
  /**
   * A CLAUDE DESIGN OR ARTIFACT LINK ON THE LANE'S STAGE. Holds the page as a browser tab WITHOUT selecting it and puts
   * it on the seat's stage as a web piece. False, and nothing changed, unless the seat takes the stage (Chat on, a
   * Claude Code lane, its chat in front) and the link is a claude.ai design or artifact.
   */
  openWebOnLaneStage: (url: string) => boolean;
  /** What a browser tab's page reported: where it is now, and its title, which
   *  the tab then wears. Any seat's tab, since a page loads while he looks at
   *  another lane. A pane that is gone changes nothing. */
  setWebPage: (paneId: string, page: { url?: string; title?: string }) => void;
  /** Make sure the browser of project `projectId` (null: General's) has its
   *  record, with an empty address the first time, and answer its view name. A
   *  second call changes nothing and answers the same name. Null, and nothing
   *  made, for an id the native half could not name. */
  ensureBrowserPage: (projectId: string | null) => string | null;
  /** Set the address of the browser record named `view`. Nothing changes for a
   *  name with no record, or an address that is not a web address. */
  setBrowserAddress: (view: string, address: string) => void;
  /** THE RECORD HOLDS NO PAGE NOW (the Chrome quality row's New Tab, lib/browserTabs `openNewBrowserTab`): its address
   *  and title are emptied while its view lives on, hidden, so the browser shows its empty face; the next address set
   *  is the New Tab's page. Nothing changes for a name with no record. */
  clearBrowserAddress: (view: string) => void;
  /** Drop the record named `view`; the watcher in `lib/webTab` then closes its view. */
  dropBrowserPage: (view: string) => void;
  /**
   * Pin or unpin the document tab at `index`. A pinned tab moves to the left
   * of the document tabs and cannot be closed; an unpinned one moves to just
   * after the last pinned one and closes like any tab. Anything that is not a
   * document tab, or a tab already in the asked state, changes nothing.
   */
  setTabPinned: (index: number, pinned: boolean) => void;
  split: (dir: 'right' | 'down', target?: TerminalTarget | 'chooser') => void;
  closePane: (index: number) => void;
  focusPane: (index: number) => void;
  /** Records the PTY a pane attached to. False when that pane is already gone -
   *  the caller then owns a terminal nothing will ever show. */
  setPanePty: (paneId: string, ptyId: string) => boolean;
  cycleAgent: (delta: number) => void;
  /** Point a pane at a surface: the chooser's tiles, and later the composer
   *  asking for something to be opened on the right. */
  setPaneKind: (index: number, kind: PaneKind, location?: ReadableLocation) => void;
  /** Turn a chooser into one of the three terminal targets. */
  setPaneTerminal: (index: number, target: TerminalTarget) => void;
  /** Show a document, the way Cowork shows an artifact: in the pane already
   *  doing that job when there is one, in a fresh split when there is not.
   *  Answers, rather than failing silently, when there is nowhere to put it.
   *  The location names both the path and its filesystem. */
  openDoc: (location: ReadableLocation) => { ok: true } | { ok: false; detail: string };

  /* ---- the answers inbox's four verbs ---- */

  /** Pin the estate-wide answers inbox, through the same ladder a document
   *  uses. `address` filters it to one seat's answers on the
   *  way in; null, and the default, is the whole estate. A tab already full
   *  opens it in a tab of its own, or selects the tab that already shows it. */
  openAnswers: (address?: LaneAddress | null) => { ok: true } | { ok: false; detail: string };
  

  openLaneInbox: (address: LaneAddress, tab?: InboxTab) => LaneInboxOpen;
  

  closeLaneInbox: (address: LaneAddress) => boolean;
  /** Show the Queue or the notes in a lane's inbox. */
  setAnswersTab: (tab: InboxTab) => void;
  

  autoOpenLaneInbox: (address: LaneAddress) => InboxAutoOpen;
  /** Move the filter without reopening the pane: the pane's own ALL / lane
   *  control. */
  setAnswersLane: (address: LaneAddress | null) => void;
  /** The Inbox row's own mark: true after its press, false when it is pressed again or a lane or project is pressed. */
  setInboxChosen: (chosen: boolean) => void;
  /** The inbox panel on This project: every row of that project's agents and helpers (lib/inboxShares). */
  setInboxProject: (projectId: string) => void;
  /**
   * OPEN ONE ANSWER, which is the whole gesture: the note lands in a doc pane
   * through the machinery that already reads lane paths, and the row stops
   * being unread.
   *
   * READ IS RECORDED ONLY ON AN OPEN THAT LANDED. A refusal means he never saw
   * it, and a badge that counted down on a pane that never opened would be the
   * inbox lying about the one thing it is for.
   */
  openAnswer: (
    lane: string,
    file: string,
    /** WHICH BOX THE NOTE IS ON, blank for the workspace server. A value and never
     *  an omission: an empty remote host names the default lane, while a local
     *  location would read the right path off the wrong filesystem. */
    host?: string,
  ) => { ok: true } | { ok: false; detail: string };
  

  markAnswerRead: (lane: string, file: string, host?: string) => void;
  

  inboxSeen: InboxSeen;
  /** Record these keys as seen. Writes nothing when none of them is new. */
  seeInbox: (keys: readonly string[]) => void;
  /** He is finished with this one: it leaves the list. Never written by an
   *  open, only by the tick. */
  markAnswerCleared: (lane: string, file: string, host?: string) => void;
  /** THE TICK OF A WHOLE ANSWER: every filing in the group, each written once,
   *  so a group ticked twice (a queued reply, then its delivery) logs one
   *  archive as one. The inbox's tick, its sweep and a sent reply all end here. */
  clearAnswerGroup: (group: AnswerGroup) => void;
  

  tickAnswerGroup: (lane: string, file: string, host?: string) => AnswerGroup | null;
  /** The fold's unread toggle: the note's mark leaves the map, so it reads
   *  unread again. Logged to the marks log like every other mark. */
  markAnswerUnread: (lane: string, file: string, host?: string) => void;
  

  clearAnswerFault: (fault: AnswerFault) => void;
  clearAnswerFaults: (faults: readonly AnswerFault[]) => void;
  

  unclearAnswer: (lane: string, file: string, host?: string) => void;
  /** SNOOZE one answer until `until`: it leaves the waiting list, the pill and
   *  the tray, and comes back at that time. The estate is untouched. */
  snoozeAnswer: (group: AnswerGroup, until: number) => void;
  /** Take the snooze off one answer, by group key: it is back on the list now. */
  unsnoozeAnswer: (key: string) => void;
  /** Move the snooze clock to now when a snooze has fallen due since it last
   *  moved. The timer and the sweep call this; nothing else needs to. */
  wakeSnoozes: () => void;
  /** QUIET A LANE FOR AN HOUR, or end it early (Unquiet). The clock moves to now so the lane goes quiet on this press. */
  quietLane: (address: LaneAddress) => void;
  unquietLane: (address: LaneAddress) => void;
  /** QUIET A PROJECT UNTIL 07:00 (SAST), or end it early (End quiet). Its notes still land; only their sound stops. */
  quietProject: (projectId: string) => void;
  endProjectQuiet: (projectId: string) => void;
  

  sweepAnswers: (trigger?: InboxTrigger) => Promise<void>;
  /** Write down what the answers tree said. The only writer of
   *  {@link State.answers}, and the one place a fresh READING takes the cleared
   *  fault marks whose files are gone off {@link State.answerFaultsCleared}. */
  setAnswers: (next: AnswersFetch) => void;
  /** Ask the estate host which lane is which seat, and write down what it
   *  said. READ ONLY, like every probe on this store. */
  sweepLaneMap: () => Promise<void>;
  /** Write down what the mapping said. The only writer of
   *  {@link State.laneMap}. */
  setLaneMap: (next: LaneMapFeed) => void;
  /** Ask every watched host for every lane's subagent ledger, and write down
   *  what it said. READ ONLY, like every probe on this store. */
  sweepSubagents: () => Promise<void>;
  /** Write down what the sweep said. The only writer of
   *  {@link State.subagentsFeed}. */
  setSubagentsFeed: (next: SubagentsFeed) => void;
  /** Ask each due watched host which lanes are waiting on a human, and write down
   *  what it said. READ ONLY: it lists files, reads them, and runs one
   *  `kill -0` liveness probe per marker. A flash is a read. */
  sweepAttention: (hosts?: readonly HostKey[]) => Promise<void>;
  /** Write down what the attention sweep said, and bump the version. The only
   *  writer of {@link State.attentionFeed}. */
  setAttentionFeed: (next: AttentionFeed, host?: HostKey) => void;
  /** Add one seat and open it. `keepDialogs` leaves any open dialog where it
   *  is: an agent Add Agent started in the background arrives while he may be
   *  typing in another one, and that dialog is his. */
  addAgent: (projectId: string, agent: Agent, opts?: { keepDialogs?: boolean }) => void;
  

  holdRegisteredLanes: (plan: {
    adopt: ReadonlyArray<{ projectId: string; agent: Agent }>;
    archive: readonly string[];
    restore: readonly string[];
    /** A hub seat whose lane was renamed: the seat stays (id, session, place on the rail) and points at the new lane. */
    carry?: ReadonlyArray<{ agentId: string; to: string }>;
    /** A renamed lane's seat whose stored name still reads the lane's old address: named the new address, and only
     *  while its name is still `from` when this runs (14 Nov 2026). Assistant's seat is never renamed. */
    names?: ReadonlyArray<{ agentId: string; from: string; to: string }>;
  }) => HoldDrop[];
  /** Write down what the lane host said when it created this seat's lane. Called
   *  only by the create flow, and only on a `done`: a receipt is the only thing
   *  that may become one. */
  recordLaneBirth: (agentId: string, birth: LaneBirth) => void;
  /** Re-point every live seat still stored under a lane's FORMER name at the lane's current name (16 Nov 2026,
   *  lib/formerSeats). Nothing is archived or deleted. Answers how many seats moved; 0 once they have. */
  followFormerLaneNames: () => number;
  /** Delete a seat, its session and its avatar. A no-op when it is the last
   *  seat in the estate - see {@link canRemoveAgent}. */
  removeAgent: (id: string) => void;
  

  moveAgent: (projectId: string, agentId: string, to: number) => void;
  /** Move one seat OUT of its project and into another one, at the end of that
   *  project's list. The seat OBJECT is carried across unchanged, so its id, its
   *  origin, its boot home and its workspace are the same values they were, and
   *  every surface keyed by the seat id (sessions, images, births, evidence) is
   *  untouched by construction. A seat already in the named project, and a
   *  project this estate does not have, move nothing. See the action. */
  moveAgentToProject: (agentId: string, toProjectId: string) => void;
  /** Put one seat in the Archived drawer without moving it out of its project. */
  archiveAgent: (agentId: string) => void;
  /** Restore one seat to the end of its owning project's active seat flow. */
  unarchiveAgent: (agentId: string) => void;
  /** Rewrite what a seat is CALLED and what it RUNS, and, through a SETTLED
   *  target and only through one, which lane it points AT. The id, the session
   *  and the avatar always stay put. See {@link SeatIdentity},
   *  {@link SeatTarget} and the action's own note. */
  editAgent: (
    seatId: string,
    identity: SeatIdentity,
    target?: SeatTarget,
    runtimeEdit?: SeatRuntimeEdit,
  ) => void;
  

  setLaneCwd: (seatId: string, cwd: string) => void;
  addProject: (project: Project) => void;
  

  moveProject: (projectId: string, to: number) => void;
  /** Make a folder at the end of the list, empty or holding one project; returns its id. */
  addRailFolder: (name?: string, withProject?: string) => string;
  /** The rail has seen the new folder and opened its name field. */
  ackNewFolder: () => void;
  /** Rename a folder (the trimmed name; empty or unchanged writes nothing). */
  renameRailFolder: (folderId: string, name: string) => void;
  /** Fold or open a folder; its stored state, which a search never touches. */
  toggleRailFolder: (folderId: string) => void;
  /** Delete a folder: its projects go back on the list at its place. Returns what stood before, for Undo. */
  deleteRailFolder: (folderId: string) => { folders: RailFolder[]; railOrder: string[] } | null;
  /** Put the folders and the order back as they were (Undo). */
  restoreRail: (before: { folders: RailFolder[]; railOrder: string[] }) => void;
  /** Move a project to a place on the list or inside a folder. */
  placeProjectInRail: (projectId: string, dest: RailDest) => void;
  /** Move a folder among the list's entries, in front of the entry with this key (null is the end). */
  placeFolderInRail: (folderId: string, before: string | null) => void;
  /** Put a project back on the list right after the folder it was in. */
  takeOutOfFolder: (projectId: string) => void;
  /** Pin a lane to the top of the left side, last among the pinned (lib/railPins). Pinning a pinned lane writes nothing. */
  pinLane: (agentId: string) => void;
  /** Unpin a lane: it goes back to its own place in its project. Unpinning a lane not pinned writes nothing. */
  unpinLane: (agentId: string) => void;
  /** Put one project in the archive drawer: out of the rail's main flow, with
   *  every seat, session and live lane inside it untouched. See the action. */
  archiveProject: (projectId: string) => void;
  /** Take one project back out of the drawer, to the END of the main flow. */
  unarchiveProject: (projectId: string) => void;
  /** Open or close the archive drawer. The operator's own record of how they
   *  want the rail to sit, exactly as `collapsed` is. */
  toggleArchive: () => void;
  /** Always show one lane on the rail, hide it from the list, or (null) hand it back to the 14 day rule. */
  setLaneShow: (agentId: string, show: LaneShow | null) => void;
  /** Stamp these seats as used now (an open, a send). Unknown ids are stamped too; the rail only reads live seats. */
  noteLaneUse: (agentIds: readonly string[], at?: number) => void;
  

  renameProject: (projectId: string, name: string) => void;
   
  setProjectKind: (projectId: string, kind: 'own' | 'client') => void;
  /** Rewrite a project's own fields. The id and every key the reader carries
   *  but this panel does not draw stay where they are. A host change clears the
   *  old host's lane CWD receipts. See {@link ProjectEdit} and the action. */
  editProject: (projectId: string, fields: ProjectEdit) => void;
  

  removeProject: (projectId: string) => void;
  /** Say that the row with this id has an open rename field, or that none has.
   *  Written by the field on mount and on unmount; see {@link State.renaming}. */
  setRenaming: (id: string | null) => void;
  hydrate: (patch: Partial<State>, options?: { restoreFolds?: boolean }) => void;
}

/** Layout that results from splitting a tab that currently has `n` panes. */
function layoutFor(n: number, dir: 'right' | 'down'): Layout {
  if (n <= 1) return dir === 'right' ? 'h' : 'v';
  return 'tri';
}

/**
 * WHY A PIN CAN BE REFUSED, in one sentence and one copy.
 *
 * A pane cap reached silently would look exactly like the open having failed,
 * which is the defect the whole "never a control that does nothing" rule exists
 * to prevent. Nothing in this app ever takes a TERMINAL pane away to make space:
 * a lane he is working in is not scratch space for a document, and it is not
 * scratch space for a list of questions either.
 *
 * Spelled once because two ladders now use it. Two copies of a refusal is how
 * the reason on screen and the rule in the store drift apart, which is the
 * defect class `seatEditRefusal` is written the way it is to avoid.
 */
export const TAB_FULL = `this tab is full at ${MAX_PANES} panes, and SIMUX will not close one of your terminals to make room`;



export type DialogSession =
  | 'none'
  | 'addAgent'
  | 'addProject'
  | 'editAgent'
  | 'editProject'
  | 'settings';

export interface DialogState {
  addAgentOpen: boolean;
  addProjectOpen: boolean;
  editAgentOpen: boolean;
  editProjectOpen: boolean;
  settingsOpen: boolean;
  /** Only its presence is read here. Typed loosely enough that a caller
   *  modelling the question without modelling the picker's payload - the
   *  keyboard layer, a fixture - still satisfies the shape. */
  glyphPicker: { owner: GlyphOwner } | null;
}

type DialogSelectorKey =
  | 'addAgentOpen'
  | 'addProjectOpen'
  | 'editAgentOpen'
  | 'editProjectOpen'
  | 'settingsOpen';

const DIALOG_SELECTOR: Record<Exclude<DialogSession, 'none'>, DialogSelectorKey> = {
  addAgent: 'addAgentOpen',
  addProject: 'addProjectOpen',
  editAgent: 'editAgentOpen',
  editProject: 'editProjectOpen',
  settings: 'settingsOpen',
};

const DIALOG_SESSIONS = Object.keys(DIALOG_SELECTOR) as Array<Exclude<DialogSession, 'none'>>;

/** One source and the five selector answers existing surfaces already read. */
function dialogPatch(dialog: DialogSession): Pick<
  State,
  'dialog' | DialogSelectorKey
> {
  return {
    dialog,
    addAgentOpen: dialog === 'addAgent',
    addProjectOpen: dialog === 'addProject',
    editAgentOpen: dialog === 'editAgent',
    editProjectOpen: dialog === 'editProject',
    settingsOpen: dialog === 'settings',
  };
}

function closeDialog(s: State, dialog: Exclude<DialogSession, 'none'>): ReturnType<typeof dialogPatch> | Record<string, never> {
  return s[DIALOG_SELECTOR[dialog]] ? dialogPatch('none') : {};
}

function pickerBelongsTo(dialog: DialogSession, picker: { owner: GlyphOwner }): boolean {
  return (picker.owner === 'add-agent' && dialog === 'addAgent')
    || (picker.owner === 'add-project' && dialog === 'addProject')
    || (picker.owner === 'edit-agent' && dialog === 'editAgent')
    || (picker.owner === 'edit-project' && dialog === 'editProject');
}

/** Read an old overlay snapshot without guessing between two open drafts. */
function hydratedDialogs(s: State, patch: Partial<State>): Partial<State> {
  const record = patch as Partial<Record<DialogSelectorKey, boolean>> & { dialog?: unknown };
  let dialog = s.dialog;
  if (Object.prototype.hasOwnProperty.call(record, 'dialog')) {
    dialog = record.dialog === 'none' || DIALOG_SESSIONS.includes(record.dialog as never)
      ? record.dialog as DialogSession
      : 'none';
  } else {
    const supplied = (Object.values(DIALOG_SELECTOR) as DialogSelectorKey[])
      .filter((key) => Object.prototype.hasOwnProperty.call(record, key));
    const opened = DIALOG_SESSIONS.filter((name) => record[DIALOG_SELECTOR[name]] === true);
    if (opened.length > 1) dialog = 'none';
    else if (opened.length === 1) [dialog] = opened;
    else if (dialog !== 'none' && supplied.includes(DIALOG_SELECTOR[dialog])) dialog = 'none';
  }
  const selectors = dialogPatch(dialog);
  const picker = patch.glyphPicker === undefined ? s.glyphPicker : patch.glyphPicker;
  return {
    ...patch,
    ...selectors,
    ...(picker && !pickerBelongsTo(dialog, picker) ? { glyphPicker: null } : {}),
  };
}



export function dialogHeld(s: DialogState): boolean {
  return s.addAgentOpen || s.addProjectOpen || s.editAgentOpen || s.editProjectOpen
    || s.settingsOpen || s.glyphPicker !== null;
}



export function glyphOwnerOpen(s: DialogState, owner: GlyphOwner): boolean {
  if (owner === 'add-agent') return s.addAgentOpen;
  if (owner === 'edit-agent') return s.editAgentOpen;
  if (owner === 'add-project') return s.addProjectOpen;
  return s.editProjectOpen;
}

/**
 * A DIALOG CLOSING TAKES ITS PICKER WITH IT.
 *
 * The picker layers over exactly one dialog, so a dialog going away while its
 * grid is raised would leave a modal surface standing over nothing, with the
 * background inert behind it and no owner left to hand an answer to. Every
 * `false` write below spreads this, which is why the sweep is stated once here
 * rather than repeated at four call sites and forgotten at the fifth.
 *
 * Empty on an OPEN, and empty when no picker is up, so a `set` that would change
 * nothing changes nothing: an unconditional `glyphPicker: null` in every close
 * would make each of them a notify for subscribers reading that field.
 */
function closingPicker(s: State, open: boolean): { glyphPicker: null; glyphAnswer: null } | Record<string, never> {
  return !open && (s.glyphPicker || s.glyphAnswer) ? { glyphPicker: null, glyphAnswer: null } : {};
}

/** Is any modal surface up, the palette included? The question the focus
 *  assertion asks; see {@link assertFocus}.
 *
 *  AN OPEN RENAME FIELD COUNTS HERE AND NOWHERE ELSE. It is not modal and it
 *  refuses nothing, so it is not in `dialogHeld`; but it is a caret in a field
 *  with a hand on the keyboard, which is exactly what the focus assertion must
 *  not walk over. See {@link State.renaming}. */
function overlayHeld(s: DialogState & { palette: boolean; files: boolean; glance: boolean; usage: boolean; findSaid?: boolean; assistantChatAgent?: string | null; renaming: string | null }): boolean {
  return s.palette || s.files || s.glance || s.usage || s.findSaid === true || s.assistantChatAgent != null || s.renaming !== null || dialogHeld(s);
}

/**
 * THE STORE SAYING "THIS IS THE PANE", or holding its tongue because a modal
 * surface has the operator.
 *
 * `focusSeq` is not a counter, it is an ASSERTION: every pane focus effect in
 * the app (TerminalPane, PaneChooser) takes the keyboard the moment it ticks,
 * on purpose, because a tick is the only signal that survives nothing else
 * having changed. That is exactly right when the operator is working in panes
 * and exactly wrong when they are typing into a dialog.
 *
 * The reachable path is not hypothetical and it is asynchronous, which is why
 * it reads as random: `App.openDefinition` probes the far side for AGENTS.md
 * and calls `openDoc` when the probe ANSWERS, which can be seconds after the
 * palette that started it closed. If the operator has opened Add agent in the
 * meantime, that delivery lands `setPaneKind`, ticks the sequence, and a
 * terminal behind the dialog takes the keyboard away from the field being
 * typed into. Any other slow delivery into a pane does the same.
 *
 * So the tick is withheld while a surface is up, and only the tick: the pane's
 * own focus index still moves, the split still opens, the document still lands.
 * The keyboard is not moved, and it does not need to be moved afterwards
 * either, because `useModalFocus` hands focus back to the opener on close and
 * `App.focusTerminal` catches the case where the opener is gone.
 */
function assertFocus(s: State): number {
  return overlayHeld(s) ? s.focusSeq : s.focusSeq + 1;
}

/**
 * THE PIN LADDER, in one copy, for every surface DMUX pins into a split.
 *
 * The operator's framing, given for documents and true of the inbox for the
 * same reason: "when a document, Markdown, PDF, website, or anything is
 * spawned, it uses that pane dynamically, the same way that CoWork does it." So
 * the order of preference is REUSE first:
 *
 *   1. a pane of this KIND that is already open, because a second delivery is an
 *      update to the thing he is reading, not a second thing to read;
 *   2. a chooser, which is a split that has not been told what it is for yet;
 *   3. a new split, when the tab has room.
 *
 * And when there is no room it says so, with {@link TAB_FULL}.
 *
 * The answers inbox takes the same function rather than a second reading of
 * the same paragraph: a ladder that evicted a terminal for one kind and not the
 * other would be one edit away whichever way the two were spelled separately.
 */
function pinPane(
  get: () => State,
  set: (patch: Partial<State>) => void,
  kind: 'doc' | 'answers',
  nothingOpen: string,
  location?: ReadableLocation,
): { ok: true } | { ok: false; detail: string } {
  const s = get();
  /* THE INBOX IS A PERMANENT PANEL (the stage prototype, change b, lib/stageProto): every door that would pin it as a
   * pane finds it already standing at the right of the stage, showing the scope the door set. */
  if (kind === 'answers' && s.stageProto.inboxPanel) return { ok: true };
  const sess = s.sessions[s.agent];
  const tab = sess?.tabs[sess.active];
  if (!sess || !tab) return { ok: false, detail: nothingOpen };

  const reusable = tab.panes.findIndex((p) => paneKind(p) === kind);
  const empty = tab.panes.findIndex((p) => paneKind(p) === 'chooser');
  const target = reusable >= 0 ? reusable : empty;

  if (target >= 0) {
    get().setPaneKind(target, kind, location);
    set({ focusSeq: assertFocus(get()) });
    return { ok: true };
  }

  if (tab.panes.length >= MAX_PANES) return { ok: false, detail: TAB_FULL };

  // `split` mints a chooser and focuses it; pointing that same pane at the
  // surface is what turns the split into the open. Read back off the store
  // rather than assumed: split decides the index, not this.
  get().split('right', 'chooser');
  const after = get().sessions[get().agent]?.tabs[get().sessions[get().agent].active];
  const opened = after ? after.panes.length - 1 : -1;
  if (opened < 0) return { ok: false, detail: 'the split did not open' };
  get().setPaneKind(opened, kind, location);
  return { ok: true };
}

/**
 * A DOCUMENT IN A TAB OF ITS OWN, in one copy, for the two acts that make one. `openDocTab` brings the tab to the
 * front (`front` true), exactly as it always has. The lane's stage holds the document WITHOUT bringing it to the front
 * (`front` false; the stage, wave one, 10 Oct 2026): `PaneStage` draws only the tab in front, so selecting the
 * document's tab would take the chat off screen, and the piece is meant to stand beside the chat.
 *
 * Either way the document is kept as every document tab is: written to the estate file, restored after a restart, and
 * listed by `heldTabs`, so the command palette lists it. Held quietly, nothing on screen changes its box, so no layout pulse
 * fires, and the keyboard is not moved: no focus tick, because a tick hands the keyboard to the panes of the tab in
 * front and the piece's own card decides where the keyboard goes.
 *
 * It answers with the document pane's own id and the tab's label, which is what a stage piece is named by.
 */
function holdDocTab(
  get: () => State,
  set: (patch: Partial<State>) => void,
  location: ReadableLocation,
  name: string,
  front: boolean,
): { ok: true; existed: boolean; paneId: string; label: string } | { ok: false; detail: string } {
  yieldAssistantCover();
  const s = get();
  const sess = s.sessions[s.agent];
  if (!sess) return { ok: false, detail: 'no seat is open to show it in' };
  /* ONE TAB PER DOCUMENT. The key is the one every document read is keyed
   * by, so the same file on the same machine is the same tab however it was
   * reached, and the same path on another machine is a different one. */
  const key = documentKey(location);
  const same = (p: Pane): boolean => paneKind(p) === 'doc' && p.location !== undefined && documentKey(p.location) === key;
  const existing = sess.tabs.findIndex((t) => t.docTab && t.panes.some(same));
  if (existing >= 0) {
    const tab = sess.tabs[existing];
    const paneId = tab.panes.find(same)?.id ?? '';
    if (front) {
      get().selectTab(existing);
      set({ focusSeq: assertFocus(get()) });
    }
    return { ok: true, existed: true, paneId, label: tab.label };
  }
  if (front) {
    noteLayoutIntent(LAYOUT_INTENT.tabOpen);
    noteLayoutPulse();
  }
  const label = name.trim() || location.path.split('/').pop() || 'Document';
  const pane: Pane = { ...mkPane('DOC', 'doc'), location };
   
  const tab: Tab = {
    id: mkTabId(),
    label,
    layout: 'single',
    focus: 0,
    panes: [pane],
    docTab: { pinned: false },
  };
  const at = sess.tabs.length;
  const tabs = [...sess.tabs, tab];
  if (front) {
    set({
      sessions: { ...s.sessions, [s.agent]: { active: at, tabs } },
      focusSeq: assertFocus(s),
    });
  } else {
    set({ sessions: { ...s.sessions, [s.agent]: { ...sess, tabs } } });
  }
  return { ok: true, existed: false, paneId: pane.id, label };
}



function laneStageTakes(s: State, location: ReadableLocation): Exclude<StagePieceKind, 'web'> | null {
  /* An HTML page, or since the one sheet (14 Oct 2026) any other document DMUX draws (lib/laneStage `sheetKindOf`). */
  const kind = sheetKindOf(location);
  if (kind === null) return null;
  return laneSeatTakesStage(s) ? kind : null;
}

/** THE SEAT HALF OF THE STAGE'S TAKING: Chat is on, the seat is a Claude Code lane with a lane tab, and its chat is in
 *  front. A document and a web page both need it. */
function laneSeatTakesStage(s: State): boolean {
  if (!s.simpleMode) return false;
  const sess = s.sessions[s.agent];
  if (!sess) return false;
  const runtime = s.projects.flatMap((p) => p.agents).find((a) => a.id === s.agent)?.runtime;
  if (runtime !== 'Claude Code') return false;
  return laneTabOf(sess.tabs) !== -1 && chatInFront(s.agent, sess);
}



function openAnswersTab(
  get: () => State,
  set: (patch: Partial<State>) => void,
  label: string,
  nothingOpen: string,
): { ok: true } | { ok: false; detail: string } {
  const s = get();
  /* The permanent panel (change b) is the inbox's one place: no tab of its own. */
  if (s.stageProto.inboxPanel) return { ok: true };
  const sess = s.sessions[s.agent];
  if (!sess) return { ok: false, detail: nothingOpen };

  const existing = sess.tabs.findIndex((t) => t.panes.some((p) => paneKind(p) === 'answers'));
  if (existing >= 0) {
    get().selectTab(existing);
    const now = get().sessions[get().agent]?.tabs[existing];
    const pane = now ? now.panes.findIndex((p) => paneKind(p) === 'answers') : -1;
    /* THE TAB IT SELECTS SHOWS THE LANE THE DOOR NAMED, as it did while every
     * inbox read the one scope: `setPaneKind` writes that lane on the pane. */
    if (pane >= 0) get().setPaneKind(pane, 'answers');
    if (pane >= 0) get().focusPane(pane);
    return { ok: true };
  }

  noteLayoutIntent(LAYOUT_INTENT.tabOpen);
  noteLayoutPulse();
  const tab: Tab = {
    id: mkTabId(),
    label,
    layout: 'single',
    focus: 0,
    panes: [{ ...mkPane('INBOX', 'answers'), inboxLane: normalizeLaneAddress(s.answersLane) }],
  };
  const tabs = [...sess.tabs, tab];
  set({
    sessions: { ...s.sessions, [s.agent]: { ...sess, active: tabs.length - 1, tabs } },
    focusSeq: assertFocus(s),
  });
  return { ok: true };
}

/**
 * THE INBOX, PINNED WITHOUT TAKING THE KEYBOARD.
 *
 * The pin ladder above, minus its focus assertion, for the one caller that is
 * not a press: `autoOpenLaneInbox`. See {@link State.autoOpenLaneInbox} for the
 * ruling and {@link State.focusSeq} for what a tick would have cost him.
 *
 * IT IS A SECOND FUNCTION RATHER THAN A FLAG ON THE FIRST, and the reason is
 * that the two ladders differ in more than a boolean: this one refuses to touch
 * a pane that is already showing the inbox, mints its split inline so `focus`
 * stays where it is, and answers in states rather than in ok/detail because
 * nothing here has anybody to apologise to. A `quiet` parameter threaded through
 * `pinPane`, `setPaneKind` and `split` would have made three shared functions
 * conditional for one silent caller.
 *
 * THE LAYOUT PULSE STILL FIRES. A pane appearing is a discrete geometry change
 * whatever started it, and the terminal beside it must refit in the same frame
 * rather than wait out the drag debounce. See lib/layoutPulse.
 */
function pinAnswersQuietly(
  get: () => State,
  set: (patch: Partial<State>) => void,
  address: LaneAddress,
): InboxAutoOpen {
  const s = get();
  /* The panel on the right (change b) is the inbox, and it comes up by itself when a note comes into it while it stands
   * folded for being empty (components/terminal/InboxPanel, lib/inboxFold `openWhenFilled`); nothing opens itself
   * beside the chat. */
  if (s.stageProto.inboxPanel) return 'already';
  const sess = s.sessions[s.agent];
  const tab = sess?.tabs[sess.active];
  if (!sess || !tab) return 'nowhere';
  if (tab.panes.some((pane) => paneKind(pane) === 'answers')) return 'already';
  

  if (tab.docTab) return 'document';

  const empty = tab.panes.findIndex((pane) => paneKind(pane) === 'chooser');
  if (empty < 0 && tab.panes.length >= MAX_PANES) return 'full';

  noteLayoutIntent(LAYOUT_INTENT.paneSplit);
  noteLayoutPulse();

  const panes = empty >= 0
    ? tab.panes.map((pane, i) => (i === empty ? { ...pane, kind: 'answers' as const, inboxLane: address } : pane))
    : [...tab.panes, { ...mkPane(`PANE ${tab.panes.length + 1}`, 'answers'), inboxLane: address }];
  /* `focus` RIDES THROUGH THE SPREAD UNTOUCHED, which is the whole of the
   * promise. `split` sets it to the new pane, because a man who pressed split
   * wants to be in what he split; nobody pressed this. */
  const next: Tab = empty >= 0
    ? { ...tab, panes }
    : { ...tab, panes, layout: layoutFor(tab.panes.length, 'right') };
  const tabs = sess.tabs.map((t, i) => (i === sess.active ? next : t));
  /* THE SCOPE AND THE PANE LAND IN ONE WRITE, which is `openAnswers`' rule made
   * exact: a chooser being pointed at the inbox repaints as THIS lane's messages
   * rather than showing the estate-wide list for a frame first. And the write
   * only happens past the three refusals above, so a lane whose inbox did not
   * open never moves the filter under a pane he is reading. */
  set({ answersLane: address, inboxProject: null, sessions: { ...s.sessions, [s.agent]: { ...sess, tabs } } });
  return 'opened';
}

/**
 * WHAT A WALK INTO A LANE'S INBOX DID.
 *
 * `seat` is the seat it moved him to, or null when no seat on this rail carries
 * that lane and the inbox therefore opened where he was standing. A refusal is
 * the pin ladder's own and means nothing opened at all.
 */
/** The two tabs of a lane's inbox. */
export type InboxTab = 'queue' | 'inbox';

/**
 * A TAB WITH ONE PANE TAKEN OUT, as a pane's own close mark leaves it: the
 * layout steps down, the focus stays on the pane it was on when that pane is
 * still there, a document tab that lost its document becomes an ordinary tab.
 * Null when the index names no pane or the pane is the tab's last.
 */
function tabWithoutPane(tab: Tab, index: number): Tab | null {
  if (tab.panes.length <= 1) return null;
  // An index that names no pane closes nothing. A second click on a ✕ that
  // has already gone, or any index from a frame the store has moved on
  // from, used to filter nothing out and demote the layout anyway, which is
  // three panes in a two-pane grid.
  const doomed = tab.panes[index];
  if (!doomed) return null;
  const panes = tab.panes.filter((p) => p !== doomed);
  const layout: Layout = panes.length === 1 ? 'single' : tab.layout === 'tri' ? 'h' : tab.layout;
  const kept = tab.panes[tab.focus];
  const stillThere = kept ? panes.indexOf(kept) : -1;
  const focus = stillThere >= 0
    ? stillThere
    : Math.min(Math.max(index, 0), panes.length - 1);
  /* A DOCUMENT TAB THAT NO LONGER HOLDS ITS DOCUMENT IS AN ORDINARY TAB. He
   * can split a document tab and close the document's own pane; the tab
   * used to stay a document tab, pinned and closeable by no door, around a
   * shell. A restart already reads such a tab as ordinary (lib/persist);
   * this makes the live tab agree. */
  const { docTab: _held, ...ordinary } = tab;
  const base = tab.docTab && !panes.some((p) => paneKind(p) === 'doc' && p.location !== undefined)
    ? ordinary : tab;
  return { ...base, panes, layout, focus };
}

export type LaneInboxOpen =
  | { ok: true; seat: string | null }
  | { ok: false; detail: string };

/**
 * WHAT AN INBOX THAT OPENED ITSELF DID, in four words rather than a boolean.
 *
 * `opened` is the pane on screen. `already` is a pane that was standing here
 * before, which is not a failure and is not a second open either. `full` is his
 * own three terminals, and DMUX does not close one of those for a message.
 * `document` is a document tab, which holds its document alone. And
 * `nowhere` is the app before there is a seat to open anything in, which is the
 * one ending a caller must NOT count as spoken for: it proves nothing about
 * this lane and the next tick can honestly try again.
 */
export type InboxAutoOpen = 'opened' | 'already' | 'full' | 'nowhere' | 'document';

/**
 * WHICH SEAT OWNS A LANE'S MESSAGES, by workspace name alone, or none.
 *
 * THE LAW ITSELF NOW LIVES IN `lib/laneMap.seatForWorkspace`, unchanged, and
 * this is the name the rest of the app already calls it by. It moved because it
 * became one rung of a ladder rather than the whole answer: a lane is matched
 * against the ESTATE'S OWN MAPPING first, then against a workspace, then against
 * a seat id. See `lib/laneMap.laneSeat` for the ladder and for the defect that
 * made it necessary, which is the lane `stark-sales` whose seat's workspace is
 * `starkdigital-sales`.
 *
 * WHAT THIS ONE STILL ANSWERS is the walk: `openLaneInbox` moves the selection
 * to the seat that carries the lane's own name, which is a claim about where a
 * terminal is and not about whose face a message wears.
 */
export function seatForLane(projects: Project[], lane: string): Agent | null {
  return seatForWorkspace(projects, lane);
}



export function openAnswersLane(s: State): LaneAddress | null {
  const session = s.sessions[s.agent];
  const tab = session?.tabs[session.active];
  const inbox = tab?.panes.find((pane) => paneKind(pane) === 'answers');
  return inbox ? inboxPaneLane(s, inbox) : null;
}



export function inboxPaneLane(s: Pick<State, 'answersLane'>, pane: Pane | undefined): LaneAddress | null {
  return normalizeLaneAddress(pane && pane.inboxLane !== undefined ? pane.inboxLane : s.answersLane);
}

/** Does this tab hold an inbox pane that shows this lane? */
function tabShowsInbox(s: Pick<State, 'answersLane'>, tab: Tab, address: LaneAddress | null): boolean {
  return tab.panes.some((pane) => paneKind(pane) === 'answers' && sameLaneAddress(inboxPaneLane(s, pane), address));
}



export function seatInboxOpen(s: State, agentId: string, address: LaneAddress): boolean {
  const shows = (tabs: Tab[] | undefined): boolean =>
    tabs?.some((t) => tabShowsInbox(s, t, address)) ?? false;
  if (shows(s.sessions[agentId]?.tabs)) return true;
  return shows(s.sessions[s.agent]?.tabs);
}

/** OPENING THE INBOX IS LOOKING AT IT (ask-20261002-pane-7c7ef8). Every door
 *  that opens one, scoped to a lane or the whole inbox, records the notifying
 *  notes it shows as seen, so the rail's new dot clears on the open itself, on
 *  rows that are not drawn at this moment too. The requests that wait on him
 *  are recorded by the inbox pane while it is in front of him
 *  (`AnswersBadge.InboxSeenWhileInView`), because their feed is read there and
 *  not in this store.
 *
 *  ONLY WHEN THE INBOX IT OPENED IS IN FRONT OF HIM AFTER THE OPEN (his pick,
 *  rule 8 of the left side, 11 Oct 2026): the tab he is on, in the seat he is
 *  on, shows that inbox. An open that left it anywhere else records nothing. */
function seeInboxScope(get: () => State, address: LaneAddress | null): void {
  const s = get();
  const sess = s.sessions[s.agent];
  const front = sess?.tabs[sess.active];
  /* THE PANEL IS ALWAYS IN FRONT OF HIM (the stage, change b, lib/stageProto): no tab ever shows an inbox pane, and the
   * door that set the scope has just put that scope in the panel beside the stage, so the open is the look. */
  if (!s.stageProto.inboxPanel && (!front || !tabShowsInbox(s, front, address))) return;
  const rows = laneRows(feedRows(s.answers), address);
  const ids = groupIds(notifyingGroups(rows, s.answerDispositions));
  if (ids.length > 0) s.seeInbox(ids);
}

/** OPENING A NOTE IS SEEING IT (ask 730bb3, 21 Oct 2026). The permanent inbox panel no longer records what it lists
 *  (`AnswersBadge.InboxSeenWhileInView`), so the press that opens a note, from the panel or any other door, records it:
 *  every filing of its answer as the listing holds it now (`currentGroup`, the keys the lane's new dot stands on), and
 *  the opened filing itself in case the listing does not carry it yet. Recorded on the agent instance too: the seen
 *  memory is the dot's alone, never a read mark (see `seeInbox`). */
function seeOpenedNote(get: () => State, lane: string, file: string, host: string): void {
  const s = get();
  const rows = feedRows(s.answers);
  const named = host.trim();
  const listed = rows.find((row) => row.lane === lane && row.file === file && rowHost(row) === named);
  const group = listed === undefined ? undefined : currentGroup(rows, groupKey(listed));
  const ids = group === undefined ? [] : groupIds([group]);
  s.seeInbox([...ids, answerId(lane, file, named)]);
}

/** THE NOTES A QUIET LANE HELD BACK, FORGOTTEN BY THE DOT'S MEMORY. When a lane's quiet ends (its hour runs out or
 *  Unquiet), the notes filed after the press arrive as new, so the dot forgets them and draws them until he opens the
 *  inbox again. A note filed before the press was never held, so its memory stays. */
function forgetLaneIds(s: State, laneKeys: readonly string[]): InboxSeen {
  if (laneKeys.length === 0) return s.inboxSeen;
  const keys = new Set(laneKeys);
  const ids = feedRows(s.answers)
    .filter((row) => {
      const key = laneAddressKey({ host: rowHost(row), lane: row.lane });
      if (!keys.has(key)) return false;
      const entry = s.lanesQuiet[key];
      const filed = filingStampTime(row.asked ?? '');
      return entry !== undefined && filed !== null && filed > entry.at;
    })
    .map((row) => rowId(row));
  return ids.length === 0 ? s.inboxSeen : forgetKeys(s.inboxSeen, ids);
}

/** THE NOTES WHOSE SNOOZE TIME FALLS IN (from, to], FORGOTTEN BY THE DOT'S
 *  MEMORY (lib/inboxSeen.forgetKeys). A woken note is back on the count, so it
 *  must be back on the dot too, until he opens the inbox again. Every filing of
 *  the group on the listing goes, and the snooze's own head id with them in
 *  case the listing no longer carries the group. The lanes whose quiet ended in
 *  the same span are forgotten too (forgetLaneIds). */
function forgetWoken(s: State, from: number, to: number): InboxSeen {
  const ids: string[] = [];
  let groups: AnswerGroup[] | null = null;
  for (const [key, entry] of Object.entries(s.answerSnoozes)) {
    if (!(entry.until > from && entry.until <= to)) continue;
    ids.push(entry.head);
    groups ??= answerGroups(feedRows(s.answers));
    const group = groups.find((candidate) => candidate.key === key);
    if (group) for (const row of groupFilings(group)) ids.push(rowId(row));
  }
  const quietEnded = forgetLaneIds(s, endedBetween(s.lanesQuiet, from, to));
  const base = quietEnded === s.inboxSeen ? s.inboxSeen : quietEnded;
  return ids.length === 0 ? base : forgetKeys(base, ids);
}

/** Move the snooze clock to `now`, and let the dot see every note that woke on
 *  the way. One place, because two actions move the clock. */
function snoozeClockTo(s: State, now: number): Partial<State> {
  const inboxSeen = forgetWoken(s, s.snoozeClock, now);
  if (inboxSeen === s.inboxSeen) return { snoozeClock: now };
  saveInboxSeen(inboxSeen);
  return { snoozeClock: now, inboxSeen };
}

const subagentSweepGeneration = new Map<HostKey, number>();
const attentionSweepGeneration = new Map<HostKey, number>();

/** Visit a host list under one explicit link cap. */
async function visitHosts(
  hosts: readonly HostKey[],
  concurrency: number,
  visit: (host: HostKey) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < hosts.length) {
      const host = hosts[cursor];
      cursor += 1;
      await visit(host);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, hosts.length) }, () => worker()),
  );
}



const answersHostIssued = new Map<string, number>();
/** The issue number, per host, of the reading on screen. Monotonic, like the counter. */
const answersHostCommitted = new Map<string, number>();
/** The read of each host still out, so an ordinary sweep waits on it instead of starting another. */
const answersHostInFlight = new Map<string, Promise<void>>();
/** Client boxes whose last read hit the listing's deadline: the next ordinary sweep skips them once. Never the estate. */
const answersHostSkipOnce = new Set<string>();
/** Each host's latest committed reading, for a host with no listing kept (a named absence stays named). */
const answersHostLatest = new Map<string, HostAnswers & { raw: AnswersFetch }>();
/** What a host not read in this commit hands the last good rule: never a reading, so it can only stand one in. */
const ANSWERS_NOT_READ: AnswersFetch = { kind: 'absent', detail: 'this host is still being read' };

/** A host's listing for a commit it did not land in: its last good listing under the usual quiet and age rules, else
 *  its own latest reading (a named absence, or a proven empty inbox), else nothing yet, and the commit then waits for
 *  that host's own landing rather than draw an absence for a box that has not answered. */
function answersStandIn(host: string): (HostAnswers & { raw: AnswersFetch }) | undefined {
  const kept = answersWithLastGood(host, ANSWERS_NOT_READ);
  if (kept.kind === 'read') return { host, name: hostTarget(host) || 'the workspace server', raw: ANSWERS_NOT_READ, feed: kept };
  return answersHostLatest.get(host);
}

function resetAnswersSweepState(): void {
  answersHostIssued.clear();
  answersHostCommitted.clear();
  answersHostInFlight.clear();
  answersHostSkipOnce.clear();
  answersHostLatest.clear();
}



/*
 * AND IT SURVIVES A RESTART, AND IT SAYS HOW OLD IT IS (2026-09-25). On a slow
 * travel network his read timed out at about 23 s, and a cold start whose first
 * read fails had nothing in memory, so it said his messages could not be reached
 * over a list he had read an hour before. Each good listing is now also kept in
 * `lib/answersLastGood` and loaded here at startup, and a stand in carries the
 * time of the read it stands in for (`lastRead`), which the footer draws as
 * "Last read HH:MM (SAST)".
 *
 * ONLY A FAILED READ IS STOOD IN FOR. A host that genuinely answered that
 * nothing is filed is telling the truth, so its kept listing is dropped rather
 * than drawn over that truth.
 */


/** How old an in session listing may be and still stand in without a word:
 *  past one failed read at its worst (a 45 s tick, a minute in the
 *  background, and the listing's own 40 s deadline), short of a failure that
 *  lasts. */
export const STAND_IN_QUIET_MS = 120_000;
/** `stored`: loaded from disk at start, not read by this session. */
interface LastGood { feed: Extract<AnswersFetch, { kind: 'read' }>; at: number; stored?: true }
const lastGoodAnswers = new Map<string, LastGood>();
/** Has the stored listing been added since the last load? Once is enough: it is parsed once, not at every sweep. */
let lastGoodHydrated = false;

/** Load every host's stored listing into the in memory map. Runs once when the
 *  store loads, which is app start. Exported so a test can load again. */
export function loadLastGoodAnswers(): void {
  lastGoodAnswers.clear();
  lastGoodHydrated = false;
  for (const [host, kept] of loadLastGood()) {
    lastGoodAnswers.set(host, { feed: { kind: 'read', rows: kept.rows, refused: [] }, at: kept.at, stored: true });
  }
}
loadLastGoodAnswers();

/** The app's file was read after the load above: add every host's stored listing that no read of this session has
 *  already replaced. Called once the cache file is ready (lib/cacheBoot); a browser has nothing to add. */
export function hydrateLastGoodAnswers(): void {
  if (lastGoodHydrated) return;
  lastGoodHydrated = true;
  for (const [host, kept] of loadLastGood()) {
    if (lastGoodAnswers.has(host)) continue;
    lastGoodAnswers.set(host, { feed: { kind: 'read', rows: kept.rows, refused: [] }, at: kept.at, stored: true });
  }
}

/** A host's reading, or its last good one when this read failed: silently
 *  while it is this session's own and recent (STAND_IN_QUIET_MS), else marked
 *  with when it was read. Exported for tests; `now` is the read's own time. */
export function answersWithLastGood(host: string, feed: AnswersFetch, now = Date.now()): AnswersFetch {
  if (feed.kind === 'read') {
    lastGoodAnswers.set(host, { feed, at: now });
    saveLastGood(host, feed.rows, now);
    return feed;
  }
  if (answersReadEmpty(feed)) {
    lastGoodAnswers.delete(host);
    forgetLastGood(host);
    return feed;
  }
  const kept = lastGoodAnswers.get(host);
  if (kept === undefined) return feed;
  const age = now - kept.at;
  if (kept.stored !== true && age >= 0 && age < STAND_IN_QUIET_MS) return kept.feed;
  return { ...kept.feed, lastRead: kept.at };
}

/** Test seam: forget every host's last good listing, the stored copy too. */
export function resetLastGoodAnswersForTest(): void {
  lastGoodAnswers.clear();
  clearLastGoodStorageForTest();
  resetAnswersSweepState();
}

/** THE MAPPING SWEEP'S OWN COUNTER, beside the answers one above and kept for
 *  the same reason: the two are started together from all four of `App`'s
 *  callers, so two mapping reads over one slow link are ordinary rather than
 *  rare, and the LAST ONE TO SETTLE would otherwise win whether or not it was
 *  the newest. */
let laneMapSweepGeneration = 0;






function pushArchiveMarkers(
  projects: readonly Project[],
  feed: LaneMapFeed,
  project: Project,
  agent: Agent | undefined,
  archived: boolean,
): void {
  const host = project.host ?? '';
  

  if (notedPressCopy() !== null) {
    const who = agent ? laneNamer().name(agent.workspace, agent.name, host) : project.name;
    reportNotice(
      archived ? `${who} is archived here, and the server was not told.` : `${who} is back here, and the server was not told.`,
      LANE_LIFE_CLOSED,
    );
    return;
  }
  

  if (!archived && (feed.kind === 'unread' || feed.kind === 'unreadable')) {
    const why = feed.kind === 'unread'
      ? 'SIMUX has not read the estate\'s lane mapping yet'
      : `SIMUX could not read the estate's lane mapping: ${feed.detail}`;
    reportFailure(
      `${agent ? laneNamer().name(agent.workspace, agent.name, host) : project.name} is back here, and the estate may still have it stopped.`,
      `${why}, so it cleared the archived markers under the names it has. If the estate calls one `
        + 'of these lanes something else, that lane\'s marker is still there and its booter will go '
        + 'on refusing it.',
    );
  }
  const lanes = archived
    ? lanesCovered(feed, project, agent)
    : lanesToClear(projects, feed, project, agent);
  

  for (const lane of lanes) {
    

    if (isAssistantLane(lane)) {
      if (!archived) void markLaneArchived(host, lane, false);
      continue;
    }
    void markLaneArchived(host, lane, archived).then((wrote) => {
      if (wrote.kind === 'done') return;
      const detail = wrote.kind === 'refused'
        ? wrote.detail
        : 'ssh is not installed on this Mac, so the estate host cannot be reached';
      reportFailure(
        archived
          ? `The ${laneNamer().words(lane, lane, host)} lane is archived here, and the server was not told.`
          : `The ${laneNamer().words(lane, lane, host)} lane is back here, and the server was not told.`,
        detail,
      );
    });
  }
}

function selectAgentPatch(s: State, id: string): Partial<State> | State {
  const owner = s.projects.find((p) => p.agents.some((a) => a.id === id));
  if (!owner) return s;
   
  /* THE RECORD OF USE (lib/laneUse.ts): the lane he opens, and the lane he leaves, which he had open until now. The
   * same map when neither moves. */
  const laneUse = noteLaneUse(s.laneUse, s.agent === id ? [id] : [s.agent, id], Date.now());
  const walked = laneUse === s.laneUse
    ? { agent: id, proj: owner.id }
    : { agent: id, proj: owner.id, laneUse };
  const currentAddress = normalizeLaneAddress(s.answersLane);
  if (currentAddress === null) return walked;
  const session = s.sessions[id];
  const tab = session?.tabs[session.active];
  const inbox = tab?.panes.find((pane) => paneKind(pane) === 'answers');
  if (!inbox) return walked;
  /* AN INBOX THAT CARRIES ITS OWN LANE (8 Oct 2026) is shown by that lane and
   * by nothing else, so the scope follows the pane he walked to and no pane
   * follows the scope: the inbox he left keeps showing its own lane. */
  if (inbox.inboxLane !== undefined) {
    const own = normalizeLaneAddress(inbox.inboxLane);
    return sameLaneAddress(own, currentAddress) ? walked : { ...walked, answersLane: own, inboxProject: null };
  }
  const lane = owner.agents.find((a) => a.id === id)?.workspace ?? null;
  if (!lane) return walked;
  const address = { host: hostKey(owner), lane };
  if (sameLaneAddress(address, currentAddress)) return walked;
  return { ...walked, answersLane: address, inboxProject: null };
}

function agentNavigationState(s: State, agentId: string, patch: Partial<State>): State {
  const base = { ...s, ...patch };
  const selected = selectAgentPatch(base, agentId);
  return selected === base ? base : { ...base, ...selected };
}

/* THE INBOX MARKS LOG (2026-09-26): a mark that CHANGED a note's disposition
 * is appended to inbox-marks.ndjson on the note's host, so the phone agrees
 * with this Mac. Called after the local mark is made, compares the rung before
 * and after, and never throws: a failed log never costs the press. See
 * `lib/inboxMarks` and `dmux_pty::inbox_mark_write`. */
/** A mark just made on one row, with the same mark written to its note (lib/noteMarkFollow, fix A), so a lane rename
 *  that lists the note under a new address cannot bring it back. The note is untouched when the row is not listed. */
function withNoteMark(
  s: Pick<State, 'answers' | 'answerNoteMarks'>, answerDispositions: AnswerMarks, lane: string, file: string, host: string,
): Pick<State, 'answerDispositions' | 'answerNoteMarks'> {
  return {
    answerDispositions,
    answerNoteMarks: recordNoteMark(s.answerNoteMarks, answerDispositions, feedRows(s.answers), lane, file, host),
  };
}

function logInboxMark(before: AnswerMarks, lane: string, file: string, host: string, mark: InboxMarkKind): void {
  try {
    const s = useStore.getState();
    const id = answerId(lane, file, host);
    if (dispositionOf(before, id) === dispositionOf(s.answerDispositions, id)) return;
    const listed = feedRows(s.answers).find((r) => r.lane === lane && r.file === file && rowHost(r) === host);
    sendInboxMark({ host, lane, note: file }, mark, inboxMarkDigest(listed));
  } catch {
    /* The mark in estate.json stands whatever happens here. */
  }
}

/** The rail's folders and order, cleaned against these projects (lib/railFolders.ts: the rule that keeps nothing lost),
 *  as a patch for a store write that changes the projects; empty when nothing needed cleaning. */
function railPatch(projects: Project[], s: Pick<State, 'folders' | 'railOrder'>): Partial<State> {
  const clean = railFolders.reconcileRail(projects, { folders: s.folders, railOrder: s.railOrder });
  return clean.folders === s.folders && clean.railOrder === s.railOrder ? {} : { folders: clean.folders, railOrder: clean.railOrder };
}

/** A rail change as one store write: the folders and order, and the projects array laid in the rail's reading order so an
 *  older app that reads the file sees the same order (lib/railFolders.ts). A step that changes nothing writes nothing. */
function railWrite(s: State, next: railFolders.RailState): Partial<State> {
  const full = railFolders.reconcileRail(s.projects, next, true);
  const projects = railFolders.projectsInRailOrder(s.projects, full) as Project[];
  const stored = railFolders.reconcileRail(projects, full);
  const same = railFolders.sameRail(stored, { folders: s.folders, railOrder: s.railOrder });
  return {
    ...(same ? {} : { folders: stored.folders, railOrder: stored.railOrder }),
    ...(projects === s.projects ? {} : { projects }),
  };
}

/** A rail write as a store update: the state itself when nothing changed. */
function railSet(s: State, next: railFolders.RailState): State | Partial<State> {
  const patch = railWrite(s, next);
  return Object.keys(patch).length === 0 ? s : patch;
}

export const useStore = create<State>((set, get) => ({
  projects: SEED_PROJECTS,
  browserPages: {},
  proj: SEED_PROJECTS[0].id,
  agent: SEED_PROJECTS[0].agents[0].id,
  assistantChatAgent: null,
  sessions: seedSessions(SEED_PROJECTS),
  themeId: 'ink',
  matchMac: false,
  dayTheme: 'office',
  nightTheme: 'ink',
  macDark: false,
  look: 'studio',
  collapsed: {},
  archiveOpen: false,
  laneUse: {},
  laneShow: {},
  laneUseSince: null,
  folders: [],
  railOrder: [],
  pinnedLanes: [],
  newFolder: null,
  query: '',
  palette: false,
  paletteQuery: '',
  paletteIndex: 0,
  inspector: false,
  files: false,
  glance: false,
  usage: false,
  findSaid: false,
  ...dialogPatch('none'),
  addAgentProject: SEED_PROJECTS[0].id,
  editProjectId: SEED_PROJECTS[0].id,
  editProjectFocus: 'name',
  glyphPicker: null,
  glyphAnswer: null,
  renaming: null,
  images: {},
  terminalScale: TERMINAL_SCALE_DEFAULT,
  compact: false,
  tooltips: true,
  chatDoor: 'hidden',
  composerField: 'open',
  inboxSound: true,
  inboxSoundPick: DEFAULT_INBOX_SOUND,
  simpleMode: false,
  whatsNewShown: null,
  laneAdopt: NO_ADOPT_RECORD,
  docPlaces: [],
  savedPlaces: {},
  requestPictures: {},
  laneKept: {},
  composerDrafts: {},
  composerAttachments: {},
  railVisible: true,
  focusSeq: 0,
  cmuxVersion: null,
  laneBirths: {},
  hostPresence: {},
  absentFacts: {},
  beltRunStarted: {},
  seatEpoch: {},
  pressedAttach: {},
  answers: { kind: 'unread' },
  laneMap: { kind: 'unread' },
  subagentsFeed: {},
  attentionFeed: {},
  attentionVersion: 0,
  answerDispositions: {},
  answerNoteMarks: {},
  inboxSeen: loadInboxSeen(),
  answerFaultsCleared: {},
  answerSnoozes: {},
  lanesQuiet: {},
  projectsQuiet: {},
  snoozeClock: Date.now(),
  answersLane: null,
  inboxProject: null,
  inboxChosen: false,
  answersTab: 'inbox',
  stageProto: STAGE_PROTO_ON,
  setStageProto: (patch) => set((s) => ({ stageProto: { ...s.stageProto, ...patch } })),

  selectAgent: (id) => showAgent(id),

  toggleProject: (id) => set((s) => ({
    proj: id,
    collapsed: { ...s.collapsed, [id]: !s.collapsed[id] },
  })),

  // Focusing a project preserves his fold choice, as selecting one of its seats does.
  focusProject: (id) => set({ proj: id }),

  setQuery: (query) => set({ query }),
  // A named theme is a manual choice, including a palette press while matching.
  setTheme: (themeId) => set({ themeId, matchMac: false }),
  setMatchMac: (matchMac) => set({ matchMac }),
  setDayTheme: (dayTheme) => set({ dayTheme }),
  setNightTheme: (nightTheme) => set({ nightTheme }),
  toggleInspector: () => set((s) => ({ inspector: !s.inspector })),
  // Search always opens across the estate and archive.
  toggleFiles: () => set((s) => dialogHeld(s) ? s : { files: !s.files, palette: false, glance: false, usage: false }),
  setFiles: (open: boolean) => set((s) => open && dialogHeld(s) ? s : { files: open, ...(open ? { palette: false, glance: false, usage: false } : {}) }),
  setGlance: (open: boolean) => set((s) => open && dialogHeld(s) ? s : { glance: open, ...(open ? { palette: false, files: false, usage: false } : {}) }),
  toggleGlance: () => set((s) => dialogHeld(s) ? s : { glance: !s.glance, palette: false, files: false, usage: false }),
  setUsage: (open: boolean) => set((s) => open && dialogHeld(s) ? s : { usage: open, ...(open ? { palette: false, files: false, glance: false } : {}) }),
  setFindSaid: (open: boolean) => set((s) => open && dialogHeld(s) ? s : { findSaid: open, ...(open ? { palette: false, files: false, glance: false, usage: false } : {}) }),
  setPalette: (open) => set((s) => {
    if (open && dialogHeld(s)) return s;
    return open
      ? {
        palette: true,
        files: false,
        glance: false,
        usage: false,
        paletteQuery: '',
        paletteIndex: 0,
        ...dialogPatch('none'),
        glyphPicker: null,
      }
      : { palette: false };
  }),

  setPaletteQuery: (paletteQuery) => set({ paletteQuery, paletteIndex: 0 }),
  setPaletteIndex: (paletteIndex) => set({ paletteIndex }),
  /* The project is settled HERE, at the moment of opening, and never inside the
   * dialog's render. A dialog that read `proj` while it was open would follow a
   * selection change the operator made behind it - and `addAgent` moves the
   * selection itself, so the form would chase its own result. */
  setAddAgentOpen: (open, projectId) => set((s) => {
    /* Refused while ANY dialog is up, this one included: a second open request
     * for a different project would re-scope a form already being filled in.
     * See {@link dialogHeld}. */
    if (open && dialogHeld(s)) return s;
    return open
      ? { ...dialogPatch('addAgent'), addAgentProject: projectId ?? s.proj, palette: false }
      : { ...closeDialog(s, 'addAgent'), palette: false, ...closingPicker(s, false) };
  }),
  setAddProjectOpen: (open) => set((s) => (open && dialogHeld(s)
    ? s
    : {
      ...(open ? dialogPatch('addProject') : closeDialog(s, 'addProject')),
      palette: false,
      ...closingPicker(s, open),
    })),
  setEditAgentOpen: (open) => set((s) => (open && dialogHeld(s)
    ? s
    : {
      ...(open ? dialogPatch('editAgent') : closeDialog(s, 'editAgent')),
      palette: false,
      ...closingPicker(s, open),
    })),
  /* Settled at the moment of opening, exactly as `setAddAgentOpen` settles its
   * project and for the same reason: a panel that re-read `proj` while it was
   * up would follow a selection change the operator made behind it. */
  setEditProjectOpen: (open, projectId, focus) => set((s) => {
    if (open && dialogHeld(s)) return s;
    return open
      ? {
        ...dialogPatch('editProject'),
        editProjectId: projectId ?? s.proj,
        /* WRITTEN ON EVERY OPEN, including the ones that ask for nothing, so a
         * panel raised from the menu can never inherit the host caret a fault
         * mark asked for an hour ago. */
        editProjectFocus: focus ?? 'name',
        palette: false,
      }
      : { ...closeDialog(s, 'editProject'), palette: false, ...closingPicker(s, false) };
  }),
  setSettingsOpen: (open) => set((s) => (open && dialogHeld(s)
    ? s
    : { ...(open ? dialogPatch('settings') : closeDialog(s, 'settings')), palette: false })),

  /* THE ONE LAYERING LICENCE, fenced at the door. `glyphOwnerOpen` is the whole
   * permission: a tile may raise the picker over ITS OWN dialog, and nothing
   * else may raise it at all. A picker already up refuses a second, because
   * re-raising it would re-scope which tile gets the answer under a grid that is
   * already on screen. */
  openGlyphPicker: (pick) => set((s) => {
    if (s.glyphPicker) return s;
    if (!glyphOwnerOpen(s, pick.owner)) return s;
    /* A STALE ANSWER IS DROPPED HERE. One left over from a picker the owner
     * never consumed - it closed first, it went away - would be taken by the
     * next owner to render, and a face chosen for one seat would land on
     * another. The picker being raised again is the moment nothing can still
     * legitimately be owed. */
    return { glyphPicker: pick, glyphAnswer: null, palette: false };
  }),
  closeGlyphPicker: () => set((s) => (s.glyphPicker ? { glyphPicker: null } : s)),
  /* ONE WRITE, so there is no frame in which the picker is up AND the answer is
   * filed: an owner rendering in that frame would take the answer and leave the
   * grid standing over a tile that had already changed. */
  takeGlyph: (value) => set((s) => (s.glyphPicker
    ? { glyphPicker: null, glyphAnswer: { owner: s.glyphPicker.owner, value } }
    : s)),
  clearGlyphAnswer: () => set((s) => (s.glyphAnswer ? { glyphAnswer: null } : s)),

  /* ESCAPE CLOSES THE TOPMOST SURFACE, and the picker is the only surface that
   * can be on top of another. Without this one branch a single Escape would
   * close the picker AND the dialog that raised it, so a hand reaching for the
   * grid's way out would destroy the form behind it - which is the very defect
   * `dialogHeld` exists for, arriving through the newest door.
   *
   * The full sweep still clears the picker, so no path can leave one raised
   * over a dialog that has gone. */
  closeOverlays: () => set((s) => (s.glyphPicker
    ? { glyphPicker: null }
    : {
      palette: false,
      files: false,
      glance: false,
      usage: false,
      findSaid: false,
      assistantChatAgent: null,
      ...dialogPatch('none'),
      glyphPicker: null,
      glyphAnswer: null,
    })),

  setImage: (key, path) => set((s) => {
    const images = { ...s.images };
    if (path === null) delete images[key];
    else images[key] = path;
    return { images };
  }),

  setStatus: (agentId, status) => {
    /* THE RUN'S START, kept for the lane's stop control and the running tray: set when the lane turns working and
     * cleared when it stops, so a run length that outlived its run never dates the next one. */
    set((s) => {
      const beltRunStarted = { ...s.beltRunStarted };
      if (status === 'working') {
        if (beltRunStarted[agentId] === undefined) beltRunStarted[agentId] = Date.now();
      } else {
        delete beltRunStarted[agentId];
      }
      return {
        /* ONLY THE OWNING PROJECT IS REBUILT. Every other project keeps its identity, so a flip in one lane
         * does not wake the subscribers of the others. A flip to the status the lane already holds changes nothing. */
        projects: s.projects.map((p) => {
          if (!p.agents.some((a) => a.id === agentId && a.status !== status)) return p;
          return {
            ...p,
            agents: p.agents.map((a) => (a.id === agentId ? { ...a, status } : a)),
          };
        }),
        beltRunStarted,
      };
    });
  },

  setCmuxVersion: (cmuxVersion) => set({ cmuxVersion }),

  /* The elapsed time is recorded beside every answer because the decision says
   * in as many words that 30s, 60s and 5 minutes are STARTING POINTS and the
   * estate's real cost is what should set them. A number nobody measured is a
   * number nobody can defend, so the measurement is taken on every probe rather
   * than in a one-off exercise that ages out. */
  probeHost: async (host) => {
    const key = canonicalHost(host);
    const started = Date.now();
    const listing = await sessionsOn(key);
    const at = Date.now();
    /* CLAMPED, BECAUSE THE WALL CLOCK CAN STEP BACKWARDS while an ssh is in the
     * air. This is a desktop app that sweeps on `focus`, which is exactly the
     * moment a slept Mac wakes and NTP corrects it. A negative round trip puts
     * {@link askedAt} in the FUTURE, and `observedLater` then refuses every
     * later answer on this channel until real time passes the poisoned mark: the
     * host record freezes, a pressed RE-CHECK reads the frozen record as a fresh
     * proof and skips its own probe, and the rail keeps a filled dot on a dead
     * lane for the size of the step. Zero degrades the ordering rule to arrival
     * order, which is what it was before there was a round trip to measure.
     *
     * WHAT THE ZERO THROWS AWAY, recorded here rather than cured, because it was
     * measured and then decided (L3-3 in the night baton, ruled in
     * SEAT-LIFECYCLE 16 on 2026-08-17). The one thing a negative span knows is
     * that the clock moved backwards DURING this flight, and a record carrying
     * ms 0 is indistinguishable from an instantaneous round trip. The sentence
     * above is still true of the ordering: measured on both trees, a clamped
     * record `{names:['sales'],at:4059000,ms:0}` has an `askedAt` equal to its
     * own arrival, and the next answer at 4059300 is ACCEPTED. Un-clamped, the
     * future `askedAt` rejects everything, so the clamp is the cure and not the
     * disease.
     *
     * AND NO RULE WANTS THE SIGNAL, which is why nothing here writes it down.
     * The backwards step that actually freezes a channel happens BETWEEN probes,
     * where no flight and no clamp are involved at all, and `observedLater`
     * catches it from `at` and `ms` alone: a standing rank later than this
     * answer's arrival is a clock that moved, whatever any span says. A field
     * recording the step would be a fourth writer with no reader, which is the
     * defect this file already carries one of (`PointFact.by`). If a rule ever
     * needs it, it gets its own field beside `ms` and this comment is the place
     * that says so; un-clamping to carry it would restore the freeze. */
    const ms = Math.max(0, at - started);
    /* NOTHING LEARNED, NOTHING WRITTEN (hub press SLOWHQ, 22 Nov 2026). An answer that opens with the wire gate's own
     * words never reached the host's tmux, so it is neither a receipt nor a failure: the record stays exactly as it
     * was, it adds no failure, and it never takes the first re-ask's failed path below. See
     * `lib/presence.listingLearnedNothing`. */
    if (listingLearnedNothing(listing)) {
      const pending = firstReasks.get(key);
      if (pending?.firing) {
        firstReasks.delete(key);
        journalPresence(`re-ask learned nothing after ${ms} ms, the connection was busy, the next sweep asks`);
      } else if (get().hostPresence[key] === undefined && !pending && !busyReasked.has(key)) {
        /* A HOST THAT HAS NEVER ANSWERED gets one quick ask more, so a busy minute at launch does not hold its seats
         * on PROVING until the next tick. Once only: the cadence asks such a host on every tick anyway. */
        busyReasked.add(key);
        const delay = firstReaskDelay();
        journalPresence(`first read learned nothing after ${ms} ms, the connection was busy, asking again in ${Math.round(delay / 1000)} s`);
        const entry = { timer: null as ReturnType<typeof setTimeout> | null, firing: false, firstMs: ms, busy: true };
        entry.timer = setTimeout(() => {
          entry.timer = null;
          entry.firing = true;
          void get().probeHost(key).catch(() => firstReasks.delete(key));
        }, delay);
        firstReasks.set(key, entry);
      }
      return;
    }
    /* The PREVIOUS answer travels in, so a blindness can carry forward the
     * moment this host was last sighted. That is the HOST UNREACHED panel's
     * LAST PROVEN line, and it has to come from the host's own record rather
     * than from a second map that could disagree with it. Read at the moment of
     * writing rather than before the await: another probe may have answered
     * while this ssh was out. */
    set((s) => {
      /* AND AN OLDER OBSERVATION MAY NOT OVERWRITE A NEWER ONE. Probes of one
       * host overlap by design here (the launch sweep, the focus sweep, the
       * cadence and a pressed RE-CHECK all reach for this same listing), and
       * ssh replies in no order at all: an eight second timeout started before
       * a one second answer lands after it. Written down, that late arrival
       * replaces the newer answer with a staler one - which is how a listing
       * taken before a lane died flips the seat back to PRESENT, and how a slow
       * timeout paints HOST UNREACHED over a host that answered fine. */
      if (!observedLater({ at, ms }, s.hostPresence[key])) return s;
      const hostPresence = {
        ...s.hostPresence,
        [key]: readListing(listing, at, ms, s.hostPresence[key]),
      };
      return { hostPresence, pressedAttach: settleArms({ ...s, hostPresence }) };
    });
    /* THE FIRST FAILED READ IS ASKED AGAIN WITHIN 6 S (task 623). The cadence would wait for the 60 s mark and
     * miss it by half a second, so a handshake a throttling server dropped at a cold start left every seat BLIND
     * until about +120 s. One re-ask only: a second failure goes back to the cadence's own back-off, and a host
     * that answers (this probe or any other) cancels it. */
    const record = get().hostPresence[key];
    const pending = firstReasks.get(key);
    if (record?.kind === 'proven') busyReasked.delete(key);
    if (pending?.firing) {
      firstReasks.delete(key);
      if (record?.kind === 'proven') {
        journalPresence(`re-ask answered after ${ms} ms, ${record.names.length} sessions, after 1 ${pending.busy ? 'busy' : 'failed'} try`);
      } else if (record?.kind === 'blind') {
        journalPresence(`re-ask failed ${pending.busy ? 'after a busy first read' : 'too'} after ${ms} ms, the next sweep asks (while the window is hidden, only if an attach is owed)`);
      }
    } else if (record?.kind === 'proven') {
      if (pending?.timer) clearTimeout(pending.timer);
      firstReasks.delete(key);
    } else if (record?.kind === 'blind' && record.failures === 1 && record.at === at && !pending) {
      const delay = firstReaskDelay();
      journalPresence(`first read failed after ${ms} ms, asking again in ${Math.round(delay / 1000)} s`);
      const entry = { timer: null as ReturnType<typeof setTimeout> | null, firing: false, firstMs: ms };
      entry.timer = setTimeout(() => {
        entry.timer = null;
        entry.firing = true;
        void get().probeHost(key).catch(() => firstReasks.delete(key));
      }, delay);
      firstReasks.set(key, entry);
    }
  },

  sweepPresence: async (opts) => {
    const s = get();
    const hosts = distinctHosts(s.projects);
    /* AND NEVER ONE THIS SWEEP ALREADY HAS AN SSH OUT FOR. The view cadence now
     * coalesces restore signals before they reach this action, and this guard
     * still covers any other overlap. See {@link sweeping} for why a pressed
     * RE-CHECK is deliberately not covered by this. */
    const asking = (opts?.due ? hostsDue(hosts, s.hostPresence, Date.now()) : hosts)
      .filter((host) => !sweeping.hosts.has(host));
    for (const host of asking) sweeping.hosts.add(host);
    // In parallel, and that is the whole reason the sweep is per host: a client
    // box that is off the network costs its own seats one connect timeout and
    // costs the estate's seats nothing at all.
    try {
      await Promise.all(asking.map((host) => get().probeHost(host)));
    } finally {
      // Released however the probes ended, or one rejected ssh locks this host
      // out of the cadence for the life of the process.
      for (const host of asking) sweeping.hosts.delete(host);
    }

    /* AND THE SEATS NO LISTING CAN ANSWER FOR, which is the cadence's own blind
     * spot: on a host whose tmux server is down the listing proves nothing
     * whatever, so a seat holding a POINT proof is re-asked by nothing at all
     * and goes on reading PRESENT off a receipt hours old. `pointDue` names
     * exactly those seats and no others: blind host, a PRESENT point proof, and
     * older than the blind clock.
     *
     * WHAT THIS COSTS, stated rather than waved at. A host that REFUSES bounds
     * itself: the first probe writes a blind fact, a blind fact is not a proof
     * going stale, and that seat asks nothing again until something proves it.
     * A host that ANSWERS does not, and it is the answering one this pass exists
     * for - reachable box, tmux server down, `lane-lifecycle.py status` replying
     * `running: true` every time. Each such seat costs one ssh per blind
     * interval for as long as it stays alive: seats x (one hour /
     * BLIND_REFRESH_MS) per hour, forever, one connection each. That is the
     * price of not drawing a filled dot on a dead lane, and it is bounded per
     * interval rather than in time. `lane_status` is per lane, so batching it
     * per host would need a new command on the far side.
     *
     * AND THAT COUNT IS A PROPERTY OF `probeSeat`, not of this paragraph. The
     * clock {@link pointDue} reads is selected by the point fact's provenance:
     * the proof clock on a pane re-file, and the fact's arrival on the other two
     * present shapes. The pane re-file is the case
     * the number above is about, and the moment the record itself LANDED on every
     * record that carries none, which is every point probe and every create
     * receipt. The seat this paragraph budgets is the one holding a re-file, so
     * the clock that bounds it is the carried one; a plain probe answering into
     * the same seat is re-asked one round trip later than the ask it is measured
     * against, which is presence.ts's own note beside {@link pointDue} and is
     * worth seconds against a five minute interval.
     *
     * IT IS THE POINT RECORD, NOT THE RECORD DECIDING THE SEAT, and the two can
     * differ. `pointDue` asks for a blind host and a PRESENT point fact and never
     * asks `decide` who won, so a point proof that the blind host's retirement
     * carry has disqualified is re-asked on this clock while the seat itself
     * reads BLIND. That costs one read-only ssh per blind interval on a host
     * answering nothing else, which is the conservative direction, and it leaves
     * the budget above unchanged because the seat that budget counts is holding a
     * re-file that IS deciding its seat. What matters either way is that an
     * answer WRITTEN DOWN moves the clock and an answer DISCARDED does not: a
     * seat whose answers are being thrown away comes due again on the very next
     * tick, and the interval stops bounding anything. (HISTORICAL, kept because
     * the arithmetic is what went wrong rather than the intent. While a pane
     * re-file could still veto a probe answer, this exact seat class was
     * measured at 235 probes across four wall hours where the line above budgets
     * 48: every answer that landed inside a re-file was thrown away, so nothing
     * ever moved the clock. `probeSeat` ranking the record it is replacing at
     * `continues` is what makes the number above true.)
     *
     * READ ONLY, exactly like the listings above it. Asked AFTER them, and off
     * the answers they just wrote, so a host that came back is decided by its
     * own listing and never point-probed for nothing. */
    const answered = get();
    const now = Date.now();
    const due: { id: string; host: string; workspace: string }[] = [];
    for (const project of answered.projects) {
      const key = hostKey(project);
      for (const agent of project.agents) {
        const evidence = {
          host: answered.hostPresence[key],
          point: answered.absentFacts[agent.id],
          workspace: presenceAddress(agent.workspace, projectHost(project), seatAttachGuard(answered, agent)),
        };
        // Same in-flight rule as the listings above: an overlapping sweep must
        // not spend a second ssh asking the question this one already asked.
        if (pointDue(evidence, now) && !sweeping.seats.has(agent.id)) {
          due.push({ id: agent.id, host: key, workspace: presenceAddress(agent.workspace, projectHost(project), seatAttachGuard(answered, agent)) });
        }
      }
    }
    for (const seat of due) sweeping.seats.add(seat.id);
    try {
      await Promise.all(due.map((seat) => get().probeSeat(seat.id, seat.host, seat.workspace)));
    } finally {
      for (const seat of due) sweeping.seats.delete(seat.id);
    }
  },

  probeSeat: async (agentId, host, workspace) => {
    const key = canonicalHost(host);
    /* WHAT THIS QUESTION IS ABOUT, read before the ssh goes out and checked
     * against the estate when the answer lands. See {@link stillTheSameSeat}. */
    const epoch = get().seatEpoch[agentId] ?? 0;
    const started = Date.now();
    const answer = await laneStatus({ host: key, name: presenceAddress(workspace, host, guardOf(get(), agentId)) });
    const at = Date.now();
    // Never negative: see the clamp in `probeHost` for what a backwards clock
    // step does to `askedAt`.
    const ms = Math.max(0, at - started);
    set((s) => {
      /* NOT FOR A SEAT THAT IS GONE OR HAS BECOME A DIFFERENT ONE, and not from
       * an observation older than the one already on record. The
       * identity check is `removeAgent`'s guarantee held shut across the round
       * trip (see {@link stillTheSameSeat}); the ordering check is the one
       * `probeHost` makes, for the same reason and with worse consequences: a
       * stale `running: true` landing on top of a proven absence is a live
       * composer over a lane a newer probe watched go. The ordering check binds
       * this writer and `proveByActivity`, which are the two that ask it;
       * `provePresent` files a create receipt over whatever is on record and
       * runs no ordering check at all, which is HEAD's behaviour and is spelled
       * out at `proveByActivity`, the other writer that does check. WHICH MOMENT a record is
       * ranked at is the paragraph below, and it is not always its own round
       * trip. */
      if (!stillTheSameSeat(s, agentId, key, workspace, epoch)) return s;
      /* A STATUS THE WIRE GATE NEVER LET START LEARNED NOTHING, so the point record stays as it was (hub press SLOWHQ,
       * 22 Nov 2026). See `lib/presence.laneStatusLearnedNothing`. */
      if (laneStatusLearnedNothing(answer)) return s;
      const previous = s.absentFacts[agentId];
      /* AND THE RECORD ALREADY ON RECORD IS RANKED AT THE MOMENT ITS EVIDENCE
       * LOOKED, which is a second rule and not a softening of the first.
       * {@link observedLater} is handed two stamps and ranks each by its own
       * round trip: an ssh answer's question left when the ssh left, up to the
       * far side's `LIFECYCLE_TIMEOUT` (45 seconds, in
       * `crates/dmux-pty/src/lib.rs`) ago, while the fourth receipt's went to the
       * local classifier and is a few milliseconds old whenever it was filed (see
       * {@link readActivity}). Ranked that way the ordering rule ALONE throws
       * away every probe whose flight spans one re-file, and on a pane that is
       * drawing that is a certainty rather than a coincidence: a flight longer
       * than one re-file period (`ACTIVITY_REFRESH_MS` plus at most one 1.2
       * second poll) spans one every time.
       * Measured on this store: a cadence probe out at T+299880 answering
       * `running: false` at T+302000 lost to a re-file that landed at T+299996,
       * so the seat went on reading PRESENT off a receipt while an ssh had
       * proven the lane gone, and a REFUSAL was discarded by the same line, so
       * the seat could not even reach BLIND.
       *
       * So a record carrying `continues` is ranked HERE at `continues`, the ask
       * moment of the proof it stands on. That is the same number
       * {@link lookedAt} names and the same number {@link decide} ranks the
       * receipt at, so the slot rule and the cross-channel ranking now measure
       * this record from one moment instead of two. The two records answer
       * different questions: a classifier reading is the later observation of the
       * PANE, which is what {@link observedLater} on its own is written for,
       * while this answer is the later observation of the SESSION. Ranking the
       * reading at its own classifier call let a re-file mint an ask moment no
       * host ever gave it.
       *
       * AND THE ORDERING TEST IS STILL RUN, recorded here because the code no
       * longer shows the shape that got this wrong. Loop 2's first guard EXEMPTED
       * a `pty activity` record from {@link observedLater} outright, and
       * exempting the record threw away the rank of the PROOF IT WAS CARRYING
       * along with the reading's own. Measured on this store: a hung RE-CHECK ssh
       * that looked five seconds BEFORE the lane was made landed after BRING UP
       * had proven it present and after the pane had re-filed, overwrote both,
       * and left the seat ABSENT while the pane went on drawing. Permanently,
       * because `readActivity` files nothing once `seatPresence` is ABSENT and
       * {@link pointDue} will not re-ask a proven absence, so on a blind host no
       * listing arrives to contradict it either.
       *
       * AND WHAT THE SUBSTITUTION CAN DO IS BOUNDED, checked rather than
       * assumed, because it still lets an ssh that left forty seconds ago
       * overwrite a receipt filed two seconds ago. The line narrows to
       * `pty activity`, because that is the only present shape allowed to carry
       * `continues`. That number is
       * the ask moment of a proof ALREADY ON RECORD when the reading was filed,
       * so it is never a moment this store invented and never later than the
       * proof it names. On the seat this matters for - a re-file whose carried
       * proof is minutes old while the classifier answered milliseconds ago - it
       * ranks the record minutes earlier than its own round trip would, which is
       * exactly what lets a real ssh answer take the slot. Where the carried
       * proof is itself seconds old the two stamps sit within a round trip of
       * each other and the ranking is the ordinary one. The provenance union
       * makes that carried clock exclusive to `pty activity`. A refusal writes a
       * blindness carrying `retires`/`retiresMs` off the receipt's `continues`,
       * so the retired proof goes on reaching exactly as far back as it did. */
      const stands = previous?.kind === 'present' && previous.by === 'pty activity'
        ? { at: previous.continues }
        : previous;
      if (!observedLater({ at, ms }, stands)) return s;
      const absentFacts = {
        ...s.absentFacts,
        [agentId]: readLaneStatus(answer, at, ms, previous),
      };
      return { absentFacts, pressedAttach: settleArms({ ...s, absentFacts }) };
    });
  },

  recheckSeat: async (agentId, host, workspace, opts) => {
    const key = canonicalHost(host);
    /* Read fresh on both sides of the ssh rather than closed over: the first
     * half is what the second half is asking ABOUT, and a snapshot taken before
     * the round trip would ask the question the listing was meant to answer. */
    const evidence = () => {
      const s = get();
      return { host: s.hostPresence[key], point: s.absentFacts[agentId], workspace: presenceAddress(workspace, host, guardOf(s, agentId)) };
    };
    if (opts?.force || !proofFresh(provenAt(evidence()), Date.now())) {
      await get().probeHost(key);
    }
    /* The listing answered every seat on this host at once. Only a seat it did
     * not leave PRESENT AND FRESHLY PROVEN costs a second ssh - which is both
     * the dead-listing edge (a reachable host whose tmux server is down reads
     * BLIND by listing and `running: false` by point probe, and reading PRESENT
     * off a point receipt of any age is what leaves that seat unaskable) and the
     * registry question a listing cannot answer at all. */
    const settled = evidence();
    if (seatPresence(settled) !== 'PRESENT' || !proofFresh(provenAt(settled), Date.now())) {
      await get().probeSeat(agentId, key, workspace);
    }
  },

  provePresent: (agentId, at) => set((s) => {
    // The create flow adds the seat before it files this, so a receipt with no
    // seat is a caller that has lost track of one. See {@link hasAgent}.
    if (!hasAgent(s.projects, agentId)) return s;
    const absentFacts: Record<string, PointFact> = {
      ...s.absentFacts,
      [agentId]: { kind: 'present', by: 'create receipt', at: at ?? Date.now() },
    };
    return { absentFacts, pressedAttach: settleArms({ ...s, absentFacts }) };
  }),

  proveByActivity: (agentId, status, at, ms) => set((s) => {
    /* THE SEAT'S OWN PROJECT, or nothing at all. `evidenceOf` is the whole
     * identity guard on this path: it proves the seat is still in the estate
     * (the receipt a deleted seat must never inherit) and it resolves the host
     * the evidence is a fact about, from the one project the seat was found in.
     * The probes need `stillTheSameSeat` on top of this because an ssh outlives
     * the question it asked; a classifier reading is folded against the store as
     * it is now, so there is no window here for the seat to become another one.
     */
    const evidence = evidenceOf(s, agentId);
    if (!evidence) return s;
    /* WHAT THE READING IS ALLOWED TO PROVE lives in `lib/presence`, with the
     * other two receipt readers, and it returns null far more often than not:
     * see {@link readActivity} for the live-reading rule, for why this receipt
     * may continue a proof and never mint one, and for the refresh interval. */
    const fact = readActivity(evidence, status, at, ms);
    if (!fact) return s;
    /* AND NEVER AN OLDER OBSERVATION OVER A NEWER ONE. The record this must not
     * overwrite is a point probe that went out after the core was asked and
     * landed before it answered, which is what a slow classifier answer and a
     * fast ssh look like together.
     *
     * WHO IS ACTUALLY UNDER THIS RULE, named rather than generalised, because
     * this channel has three writers and they are not all bound the same way.
     * This one and `probeSeat` both run {@link observedLater} before they write;
     * `provePresent` runs no ordering check at all, and files a create receipt
     * over whatever is on record. That is HEAD's behaviour and not this loop's,
     * and it is defensible on its own terms - the create flow watched tmux print
     * the name, so there is nothing older for it to be - but it is not a check,
     * and calling it one here would be the false sentence this comment used to
     * carry. The two writers that DO check rank the previous record differently:
     * see `probeSeat`, which ranks a re-file at `continues`, and
     * {@link lookedAt} for why the two callers differ. */
    if (!observedLater(fact, evidence.point)) return s;
    const absentFacts = { ...s.absentFacts, [agentId]: fact };
    return { absentFacts, pressedAttach: settleArms({ ...s, absentFacts }) };
  }),

  armAttach: (agentId, verb) => set((s) => ({
    pressedAttach: { ...s.pressedAttach, [agentId]: { verb, at: Date.now() } },
  })),

  disarmAttach: (agentId) => set((s) => {
    if (!s.pressedAttach[agentId]) return s;
    const pressedAttach = { ...s.pressedAttach };
    delete pressedAttach[agentId];
    return { pressedAttach };
  }),

  resetSeatPtys: (agentId) => set((s) => {
    const sess = s.sessions[agentId];
    if (!sess || !sess.tabs.some((t) => t.panes.some((p) => p.ptyId))) return s;
    const tabs = sess.tabs.map((t) => ({
      ...t,
      panes: t.panes.map((p) => (p.ptyId ? { ...p, ptyId: '' } : p)),
    }));
    return { sessions: { ...s.sessions, [agentId]: { ...sess, tabs } } };
  }),

  setTerminalScale: (n) => set({
    terminalScale: Math.min(TERMINAL_SCALE_MAX, Math.max(TERMINAL_SCALE_MIN, n)),
  }),
  setCompact: (compact) => set({ compact }),
  setTooltips: (tooltips) => set({ tooltips }),
  setChatDoor: (chatDoor) => set({ chatDoor }),
  setComposerField: (composerField) => set({ composerField }),
  setInboxSound: (inboxSound) => set({ inboxSound }),
  setInboxSoundPick: (name) => set({ inboxSoundPick: inboxSoundName(name) }),
  setSimpleMode: (simpleMode) => set({ simpleMode }),
  setWhatsNewShown: (whatsNewShown) => set({ whatsNewShown }),
  setLaneAdopt: (laneAdopt) => set({ laneAdopt }),
  setDocPlaces: (docPlaces) => set({ docPlaces }),
  savePlace: (view, place) => {
    /* IN A BROWSER PAGE'S OWN WINDOW the save goes to main, which writes it (see `setSavedPlacesRelay`). */
    if (savedPlacesRelay !== null) { savedPlacesRelay({ op: 'save', view, place }); return; }
    set((s) => ({ savedPlaces: withSaved(s.savedPlaces, view, place) }));
  },
  removePlace: (view, address) => {
    if (savedPlacesRelay !== null) { savedPlacesRelay({ op: 'remove', view, address }); return; }
    set((s) => {
      const next = withoutSaved(s.savedPlaces, view, address);
      return next === s.savedPlaces ? s : { savedPlaces: next };
    });
  },
  setLaneKept: (laneKept) => set({ laneKept }),
  setComposerDraft: (pane, value) => set((s) => {
    /* The box may be holding words the store has not seen (lib/draftBuffer): a function builds on them, and a plain
     * value replaces them, so no writer ever works from a stale copy. */
    const held = takeHeldDraft(pane);
    const next = typeof value === 'function' ? value(held ?? s.composerDrafts[pane] ?? '') : value;
    const composerDrafts = { ...s.composerDrafts };
    if (next) composerDrafts[pane] = next;
    else delete composerDrafts[pane];
    return { composerDrafts };
  }),
  changeComposerAttachments: (pane, route, list, change, stale) => set((s) => {
    const composerAttachments = changeDockList(s.composerAttachments, pane, route, list, change, stale);
    return composerAttachments === s.composerAttachments ? {} : { composerAttachments };
  }),
  toggleRail: () => set((s) => ({ railVisible: !s.railVisible })),

  newTab: (target = 'mac') => {
    noteLayoutIntent(LAYOUT_INTENT.tabOpen);
    noteLayoutPulse();
    set((s) => {
      const sess = s.sessions[s.agent];
      if (!sess) return s;
      const tabs = [...sess.tabs, mkTab(target === 'lane' ? 'Lane' : 'Shell', target)];
      return { sessions: { ...s.sessions, [s.agent]: { active: tabs.length - 1, tabs } } };
    });
  },

  renameTab: (index, name) => set((s) => {
    const next = name.trim();
    const sess = s.sessions[s.agent];
    const tab = sess?.tabs[index];
    if (!sess || !tab || !next || next === tab.label) return s;
    const tabs = sess.tabs.map((item, i) => (i === index ? { ...item, label: next } : item));
    return { sessions: { ...s.sessions, [s.agent]: { ...sess, tabs } } };
  }),

  closeTab: (index) => set((s) => {
    const sess = s.sessions[s.agent];
    if (!sess || sess.tabs.length <= 1) return s;
    /* A PINNED DOCUMENT TAB IS NOT CLOSED, by any door: the strip draws no
     * close mark on it and Delete lands here too. Unpin it first. */
    if (sess.tabs[index]?.docTab?.pinned) return s;
    const tabs = sess.tabs.filter((_, i) => i !== index);
    const active = Math.min(sess.active > index ? sess.active - 1 : sess.active, tabs.length - 1);
    return { sessions: { ...s.sessions, [s.agent]: { active, tabs } } };
  }),

  moveTab: (from, to) => set((s) => {
    const sess = s.sessions[s.agent];
    if (!sess) return s;
    if (!Number.isInteger(from) || from < 0 || from >= sess.tabs.length) return s;
    const clamped = Math.max(0, Math.min(sess.tabs.length - 1, Math.trunc(to)));
    if (clamped === from) return s;
    /* THE SAME OBJECTS IN A NEW ORDER, nothing rebuilt: every pane, its
     * ptyId, its scrollback claim and its focus ride the tab reference, so
     * the mounted terminals reconcile in place and no PTY is respawned or
     * dropped by a reorder. No layout pulse either: the selected tab's
     * content is unchanged, so no pane refits. */
    const tabs = sess.tabs.slice();
    const [moved] = tabs.splice(from, 1);
    tabs.splice(clamped, 0, moved);
    const active = sess.active === from
      ? clamped
      : sess.active > from && sess.active <= clamped
        ? sess.active - 1
        : sess.active < from && sess.active >= clamped
          ? sess.active + 1
          : sess.active;
    return { sessions: { ...s.sessions, [s.agent]: { ...sess, active, tabs } } };
  }),

  openDocTab: (location, name) => {
    const held = holdDocTab(get, set, location, name, true);
    return held.ok ? { ok: true, existed: held.existed } : held;
  },

  openNoteOnStage: (of, kind) => {
    const s = get();
    const assistant = seatForAddress(s.projects, of);
    if (assistant && assistantSeatFor(s, assistant.id) !== null) return false;
    const { inboxThisLane, openOnStage } = s.stageProto;
    if (!inboxThisLane && !openOnStage) return false;
    const seat = seatForAddress(s.projects, { host: of.host, lane: of.lane });
    const listed = feedRows(s.answers).find((r) => r.lane === of.lane && r.file === of.file && rowHost(r) === of.host);
    

    const overChat = seat !== null && (listed === undefined || foldOf(listed).opens !== 'lane') && standsOverProjectChat(s, seat.id);
    const stageSeat = seat === null ? null : overChat ? s.agent : seat.id;
    if (seat !== null && stageSeat !== s.agent) showNoteSeat(seat.id);
    if (!openOnStage || seat === null || stageSeat === null) return false;
    

    const row = listed;
    /* AN EVAL WHOSE BODY DID NOT TRAVEL (a note over the core's preload ceiling, ANSWERS_BODY_MAX) lists as a status
     * note, so its type says the inbox. The eval door's caller has read it (the open note's Open eval, openAnswer), so
     * that door takes the stage, where the eval pane reads it in full; honouring the listed type sent Open eval back to
     * where it was pressed (Evals, 18 Oct 2026 05:40Z). */
    const evalUnread = kind === 'eval' && row !== undefined && typeof row.body !== 'string';
    /* An eval opens where its door's place says (components/kinds/placement `evalDoorPlacement`): the sound board under
     * its row, else the stage; never back into the row it was pressed in with nothing drawn there to judge it. */
    

    const place = row === undefined || evalUnread ? 'stage' : kind === 'eval' ? evalDoorPlacement(row) : notePlacement(row, inboxColumnOn());
    if (row !== undefined && place !== 'stage') {
      if (!s.stageProto.inboxPanel) return false;
      if (!noteStands(of)) pressPageOf(row);
      else rereadStandingPageOf(row);
      askInboxNote({ host: of.host, lane: of.lane, file: of.file });
      askInboxOpen();
      get().markAnswerRead(of.lane, of.file, of.host);
      return true;
    }
    /* THE FOLD BY ITS KIND (lib/noteFold, components/kinds/fold): a job's line opens its lane, a website the lane's own
     * browser on the right; every other kind goes on the stage below. */
    yieldAssistantCover();
    if (row !== undefined && kind === 'card' && foldDoor(row, of, stageSeat, get)) return true;
    takeNoteOutOfChat(stageSeat);
    stageFold(stageSeat);
    /* A PRESS (components/kinds/page/pageDoc, the one freshness rule): the note's page, if it hands one, is read behind
     * what is held, before the note goes up. The same note already standing is a return and reads nothing. */
    if (!noteStands(of)) pressPageOf(row);
    else rereadStandingPageOf(row);
    putNoteOnStage(stageSeat, { host: of.host, lane: of.lane, file: of.file, kind });
    get().markAnswerRead(of.lane, of.file, of.host);
    return true;
  },

  openNoteFull: (of) => {
    const s = get();
    const assistant = seatForAddress(s.projects, of);
    if (assistant && assistantSeatFor(s, assistant.id) !== null) return false;
    if (!s.stageProto.openOnStage) return false;
    const seat = seatForAddress(s.projects, { host: of.host, lane: of.lane });
    if (seat === null) return false;
    /* Over the project's chat, where he opened it, as the one door above does. */
    const stand = standsOverProjectChat(s, seat.id) ? s.agent : seat.id;
    if (stand !== s.agent) showNoteSeat(seat.id);
    /* The note stays open under its row in the inbox, so Close finds it where he left it. */
    stageFold(stand);
    /* A PRESS (components/kinds/page/pageDoc, the one freshness rule). */
    const fullRow = feedRows(s.answers).find((r) => r.lane === of.lane && r.file === of.file && rowHost(r) === of.host);
    if (!noteStands(of)) pressPageOf(fullRow);
    else rereadStandingPageOf(fullRow);
    putNoteOnStage(stand, { host: of.host, lane: of.lane, file: of.file, kind: 'card' });
    get().markAnswerRead(of.lane, of.file, of.host);
    return true;
  },

  openEvalTab: (of, name) => {
    /* AN EVAL OPENS FULL ON THE STAGE in the stage prototype (change e), never in a tab of its own. */
    if (get().stageProto.openOnStage && get().openNoteOnStage(of, 'eval')) return { ok: true, existed: false };
    const s = get();
    const sess = s.sessions[s.agent];
    if (!sess) return { ok: false, detail: 'no seat is open to show it in' };
    /* ONE TAB PER REVIEW, keyed by the note it reviews. */
    const same = (p: Pane): boolean => paneKind(p) === 'eval' && p.evalOf !== undefined
      && p.evalOf.host === of.host && p.evalOf.lane === of.lane && p.evalOf.file === of.file;
    const existing = sess.tabs.findIndex((t) => t.panes.some(same));
    if (existing >= 0) {
      get().selectTab(existing);
      set({ focusSeq: assertFocus(get()) });
      return { ok: true, existed: true };
    }
    noteLayoutIntent(LAYOUT_INTENT.tabOpen);
    noteLayoutPulse();
    const tab: Tab = {
      id: mkTabId(),
      label: name.trim() || 'Review',
      layout: 'single',
      focus: 0,
      panes: [{ ...mkPane('REVIEW', 'eval'), evalOf: { ...of } }],
      /* A DOCUMENT TAB IN EVERY WAY THAT MATTERS TO HIM: beside the main tab,
       * pinnable, and closed with its own mark. */
      docTab: { pinned: false },
    };
    const tabs = [...sess.tabs, tab];
    set({
      sessions: { ...s.sessions, [s.agent]: { active: tabs.length - 1, tabs } },
      focusSeq: assertFocus(s),
    });
    return { ok: true, existed: false };
  },

  openWebTab: (url) => {
    const s = get();
    const sess = s.sessions[s.agent];
    if (!sess) return { ok: false, detail: 'no seat is open to show it in' };
    const address = url.trim();
    /* ONE TAB PER ADDRESS, as documents are one tab per document. A new tab
     * waiting for an address is never the same tab as another. */
    if (address) {
      const key = webAddressKey(address);
      const existing = sess.tabs.findIndex((t) => t.docTab && t.panes.some(
        (p) => paneKind(p) === 'web' && p.url !== undefined && webAddressKey(p.url) === key,
      ));
      if (existing >= 0) {
        get().selectTab(existing);
        set({ focusSeq: assertFocus(get()) });
        return { ok: true, existed: true };
      }
    }
    const owner = s.projects.find((p) => p.agents.some((a) => a.id === s.agent));
    noteLayoutIntent(LAYOUT_INTENT.tabOpen);
    noteLayoutPulse();
    const tab: Tab = {
      id: mkTabId(),
      label: webTabLabel(address),
      layout: 'single',
      focus: 0,
      /* THE BROWSER OF THE LANE'S PROJECT: the tab's sign ins live in that project's own store. A lane in no
       * project leaves it off, which is General. */
      panes: [{
        ...mkPane('WEB', 'web'),
        ...(address ? { url: address } : {}),
        ...(owner ? { browserProject: owner.id } : {}),
      }],
      /* A DOCUMENT TAB IN EVERY WAY THAT MATTERS TO HIM: beside the main tab,
       * pinnable, and closed with its own mark. */
      docTab: { pinned: false },
    };
    const tabs = [...sess.tabs, tab];
    set({
      sessions: { ...s.sessions, [s.agent]: { active: tabs.length - 1, tabs } },
      focusSeq: assertFocus(s),
    });
    return { ok: true, existed: false };
  },

  openWebOnLaneStage: (url) => {
    if (!isClaudeStageLink(url) || !laneSeatTakesStage(get())) return false;
    const agentId = get().agent;
    /* THE LINK OPENS IN THE LANE'S PROJECT'S BROWSER, on the stage (browser build 1, step A2): the same page on the same
     * stage as when it was a tab held for the purpose, and the About line names where the browser is. A project the
     * native half cannot name a browser for opens nothing here, and the link falls to a tab as every web link did. */
    const shown = openBrowserOnStage(
      agentId,
      { project: browserProjectOf(get().projects, agentId), address: url.trim(), name: claudeStageName(url) },
      {
        ensure: (project) => get().ensureBrowserPage(project),
        addressOf: (view) => get().browserPages[view]?.address ?? '',
        setAddress: (view, address) => get().setBrowserAddress(view, address),
        ...browserDoorLinks(),
      },
    );
    return shown !== null;
  },

  ensureBrowserPage: (projectId) => {
    const view = browserViewName(projectId);
    if (view === null) return null;
    if (!get().browserPages[view]) {
      set((s) => (s.browserPages[view] ? s : {
        browserPages: { ...s.browserPages, [view]: { project: projectId, address: '', title: '' } },
      }));
    }
    return view;
  },

  setBrowserAddress: (view, address) => set((s) => {
    const page = s.browserPages[view];
    if (!page || !isWebUrl(address) || page.address === address.trim()) return s;
    const to = address.trim();
    /* A TAB SHOWN BRINGS ITS OWN TITLE (slice 4, the SIMUX lead's check of 21 Nov 2026, finding 3). With one live view per
     * tab, a tab pressed, a neighbour shown as a tab closes, or a link's tab is only SHOWN, never loaded, so no title event
     * follows, and the record kept the title of the page he left: the save star then saved one tab's address under
     * another's name. Every such road moves the list's shown tab first (lib/browserTabs), so when the shown tab holds the
     * address the record moves to, the record takes that tab's kept title, or none when it has none yet. An address he
     * moves to inside the same tab (typed, or his own page's) is not the shown tab's kept one, and keeps the old title
     * until the page tells its own, as before. The tab's address follows each page that tells it a title, so its kept
     * title is always its kept address's (the lead's follow up of 21 Nov 2026, item 2): its first address typed again
     * after he browsed on is not the tab's kept one either, and is never given the later page's title. Written straight
     * to the record: the tab already holds this title, so it is never handed back to it (`setWebPage` would). The page's
     * history takes it too: a title the page then tells again changes nothing in the record, so `setWebPage` would not
     * note the visit with it. */
    const held = browserTabsOf(view);
    const showing = held?.tabs.find((t) => t.id === held.shown);
    const fromTab = showing !== undefined && showing.address === to;
    const title = fromTab ? (showing.title ?? '') : page.title;
    noteVisit(view, to, fromTab ? title : '');
    return { browserPages: { ...s.browserPages, [view]: { ...page, address: to, title } } };
  }),

  clearBrowserAddress: (view) => set((s) => {
    const page = s.browserPages[view];
    if (!page || (page.address === '' && page.title === '')) return s;
    return { browserPages: { ...s.browserPages, [view]: { ...page, address: '', title: '' } } };
  }),

  dropBrowserPage: (view) => set((s) => {
    if (!s.browserPages[view]) return s;
    const { [view]: _gone, ...rest } = s.browserPages;
    dropVisited(view);
    return { browserPages: rest };
  }),

  setWebPage: (paneId, page) => {
    /* A TITLE THE BROWSER TOLD IS ITS SHOWN TAB'S (the Chrome quality row, lib/browserTabs `noteBrowserTabTitle`): handed
     * on as it comes, changed or not, before the record takes it, and never copied from the record by another road. */
    const browser = get().browserPages[paneId];
    if (browser && page.title !== undefined) {
      noteBrowserTabTitle(paneId, page.title, page.url !== undefined && isWebUrl(page.url) ? page.url.trim() : browser.address);
    }
    set((s) => {
      /* A BROWSER'S VIEW NAME is the pane the native half reports under, so its
       * page and title events reach the record unchanged. Only a web address is kept, as for a tab. */
      const record = s.browserPages[paneId];
      if (record) {
        const address = page.url !== undefined && isWebUrl(page.url) ? page.url.trim() : record.address;
        const title = page.title ?? record.title;
        if (address === record.address && title === record.title) return s;
        /* A new address with no title yet is not given the old page's title. */
        noteVisit(paneId, address, address !== record.address && page.title === undefined ? '' : title);
        return { browserPages: { ...s.browserPages, [paneId]: { ...record, address, title } } };
      }
      for (const [agentId, sess] of Object.entries(s.sessions)) {
        const tabIndex = sess.tabs.findIndex((t) => t.panes.some((p) => p.id === paneId));
        if (tabIndex < 0) continue;
        const tab = sess.tabs[tabIndex];
        const pane = tab.panes.find((p) => p.id === paneId);
        if (!pane || paneKind(pane) !== 'web') return s;
        /* ONLY A WEB ADDRESS IS KEPT. A page that goes to about:blank or a data:
         * page keeps the last web address it had, which is what a restart can
         * reopen; anything else would come back as a terminal. */
        const url = page.url !== undefined && isWebUrl(page.url) ? page.url.trim() : pane.url;
        const label = tab.docTab && tab.panes.length === 1
          ? webTabLabel(url ?? '', page.title ?? (url === pane.url ? tab.label : undefined))
          : tab.label;
        if (url === pane.url && label === tab.label) return s;
        const panes = tab.panes.map((p) => (p.id === paneId ? { ...p, ...(url ? { url } : {}) } : p));
        const tabs = sess.tabs.map((t, i) => (i === tabIndex ? { ...t, label, panes } : t));
        return { sessions: { ...s.sessions, [agentId]: { ...sess, tabs } } };
      }
      return s;
    });
  },

  setTabPinned: (index, pinned) => set((s) => {
    const sess = s.sessions[s.agent];
    const tab = sess?.tabs[index];
    if (!sess || !tab?.docTab || tab.docTab.pinned === pinned) return s;
    const moved: Tab = { ...tab, docTab: { pinned } };
    const rest = sess.tabs.filter((_, i) => i !== index);
    let lastPinned = -1;
    rest.forEach((t, i) => { if (t.docTab?.pinned) lastPinned = i; });
    const firstDoc = rest.findIndex((t) => t.docTab);
    /* PINNED TABS LEAD THE DOCUMENT TABS. A pin lands after the last pinned
     * tab, or in front of the first document tab when none is pinned yet; an
     * unpin lands just after the pinned ones. A tab already where it belongs
     * stays put. */
    const at = lastPinned >= 0
      ? lastPinned + 1
      : pinned && firstDoc >= 0 ? Math.min(firstDoc, index) : index;
    const tabs = rest.slice();
    tabs.splice(Math.min(at, tabs.length), 0, moved);
    const activeId = sess.tabs[sess.active]?.id;
    const active = Math.max(0, tabs.findIndex((t) => t.id === activeId));
    return { sessions: { ...s.sessions, [s.agent]: { ...sess, active, tabs } } };
  }),

  selectTab: (index) => {
    noteLayoutIntent(LAYOUT_INTENT.tabSwitch);
    noteLayoutPulse();
    set((s) => {
      const sess = s.sessions[s.agent];
      if (!sess || !sess.tabs[index]) return s;
      return { sessions: { ...s.sessions, [s.agent]: { ...sess, active: index } } };
    });
  },

  split: (dir, target = 'mac') => {
    noteLayoutIntent(LAYOUT_INTENT.paneSplit);
    noteLayoutPulse();
    set((s) => {
      const sess = s.sessions[s.agent];
      if (!sess) return s;
      const tab = sess.tabs[sess.active];
      if (!tab || tab.panes.length >= MAX_PANES) return s;
      const nextPane = target === 'chooser'
        ? mkPane(`PANE ${tab.panes.length + 1}`, 'chooser')
        : mkPane(`PANE ${tab.panes.length + 1}`, 'terminal', target);
      const panes = [...tab.panes, nextPane];
      const next: Tab = { ...tab, panes, layout: layoutFor(tab.panes.length, dir), focus: panes.length - 1 };
      const tabs = sess.tabs.map((t, i) => (i === sess.active ? next : t));
      return { sessions: { ...s.sessions, [s.agent]: { ...sess, tabs } }, focusSeq: assertFocus(s) };
    });
  },

  /* Closing a pane, and where the keyboard goes afterwards.
   *
   * `focus` is stored as an index, but what it MEANS is a pane, and a close
   * renumbers every pane standing after it. So the survivor the operator was
   * working in is found by identity and its new index read back off the
   * surviving list - arithmetic on the old index would be the same claim made
   * less legibly, and would go wrong the first time this list is reordered
   * rather than shortened. Only when the closed pane WAS the focused one does a
   * choice have to be made, and it is the obvious one: the pane that moves into
   * the empty slot, or the last pane if the slot was at the end.
   *
   * `focusSeq` ticks either way. Keeping focus on the same pane is exactly the
   * case where nothing about that pane's props changes, and it is the case that
   * left the operator typing into nothing - see the field's own note. */
  closePane: (index) => {
    noteLayoutIntent(LAYOUT_INTENT.paneClose);
    noteLayoutPulse();
    set((s) => {
      const sess = s.sessions[s.agent];
      if (!sess) return s;
      const tab = sess.tabs[sess.active];
      if (!tab) return s;
      const left = tabWithoutPane(tab, index);
      if (left === null) return s;
      const tabs = sess.tabs.map((t, i) => (i === sess.active ? left : t));
      return { sessions: { ...s.sessions, [s.agent]: { ...sess, tabs } }, focusSeq: assertFocus(s) };
    });
  },

  focusPane: (index) => set((s) => {
    const sess = s.sessions[s.agent];
    if (!sess) return s;
    const tab = sess.tabs[sess.active];
    if (!tab || !tab.panes[index]) return s;
    const tabs = sess.tabs.map((t, i) => (i === sess.active ? { ...t, focus: index } : t));
    // Ticks even when the operator clicked the pane that already had focus:
    // the press itself can have taken the keyboard off the terminal, and this
    // is the store saying where it belongs.
    return { sessions: { ...s.sessions, [s.agent]: { ...sess, tabs } }, focusSeq: assertFocus(s) };
  }),

  /* Addressed by pane id, never by seat/tab/pane index.
   *
   * A spawn takes as long as `mosh` takes, and the operator is free to close a
   * pane, close a tab or walk to another seat while it runs. Indices identify a
   * POSITION, so the answer used to land wherever that position now pointed -
   * a stranger's pane, or a pane the operator had just closed. The id identifies
   * the pane that asked, so a late answer either finds it, wherever it has
   * drifted to, or finds nothing and says so. */
  setPanePty: (paneId, ptyId) => {
    let applied = false;
    set((s) => {
      for (const [agentId, sess] of Object.entries(s.sessions)) {
        if (!sess.tabs.some((t) => t.panes.some((p) => p.id === paneId))) continue;
        const tabs = sess.tabs.map((t) => (t.panes.some((p) => p.id === paneId)
          ? { ...t, panes: t.panes.map((p) => (p.id === paneId ? { ...p, ptyId } : p)) }
          : t));
        applied = true;
        return { sessions: { ...s.sessions, [agentId]: { ...sess, tabs } } };
      }
      return s;
    });
    return applied;
  },

  cycleAgent: (delta) => {
    const s = get();
    const flat = flatten(s.projects);
    const at = flat.findIndex((e) => e.a.id === s.agent);
    if (at < 0 || !flat.length) return;
    const next = flat[(at + delta + flat.length) % flat.length];
    showAgent(next.a.id);
  },

  /* Turn a pane into the surface the operator picked.
   *
   * The pane KEEPS ITS IDENTITY. `mkPane`'s whole reason for existing is that a
   * pane's id must not move, because the React key, the xterm registry and the
   * spawn callback all name a pane by it; minting a replacement here would park
   * a live terminal offscreen exactly the way closing the first of two splits
   * used to (R3-P1-2). So the kind changes and the id does not.
   *
   * A pane leaving `terminal` keeps its `ptyId` untouched, because the PTY is
   * the core's to end and the pane liveness watcher is what notices. Nothing
   * here kills a terminal as a side effect of changing a view. */
  setPaneKind: (index, kind, location) => set((s) => {
    const sess = s.sessions[s.agent];
    if (!sess) return s;
    const tab = sess.tabs[sess.active];
    if (!tab || !tab.panes[index]) return s;
    const panes = tab.panes.map((pane, i) => {
      if (i !== index) return pane;
      /* A location replaces whole. A local document cannot retain a remote
       * host or base because its type has nowhere to carry either one, and a
       * non-document pane carries no stale document location at all. */
      const { location: _previousLocation, inboxLane: _previousLane, ...held } = pane;
      return {
        ...held,
        kind,
        ...(kind === 'terminal' ? { terminalTarget: undefined } : {}),
        ...(location ? { location } : {}),
        /* AN INBOX CARRIES ITS OWN LANE (8 Oct 2026, `Pane.inboxLane`): the
         * one every door sets just before it pins the pane, so an inbox he
         * walks away from keeps showing it. */
        ...(kind === 'answers' ? { inboxLane: normalizeLaneAddress(s.answersLane) } : {}),
      };
    });
    const tabs = sess.tabs.map((t, i) => (i === sess.active ? { ...t, panes } : t));
    return {
      sessions: { ...s.sessions, [s.agent]: { ...sess, tabs } },
      // The operator just chose what this pane is for, so it is the pane they
      // are working in.
      focusSeq: assertFocus(s),
    };
  }),

  setPaneTerminal: (index, target) => set((s) => {
    const sess = s.sessions[s.agent];
    if (!sess) return s;
    const tab = sess.tabs[sess.active];
    if (!tab || !tab.panes[index]) return s;
    const panes = tab.panes.map((pane, i) => (i === index
      ? { ...pane, kind: 'terminal' as const, terminalTarget: target }
      : pane));
    const tabs = sess.tabs.map((t, i) => (i === sess.active ? { ...t, panes } : t));
    return {
      sessions: { ...s.sessions, [s.agent]: { ...sess, tabs } },
      focusSeq: assertFocus(s),
    };
  }),

  /**
   * Open a document, Cowork-style.
   *
   * The operator's framing: "when a document, Markdown, PDF, website, or
   * anything is spawned, it uses that pane dynamically, the same way that
   * CoWork does it. When CoWork delivers me an artifact and updates it, then it
   * opens it in [that pane]." So the order of preference is REUSE first:
   *
   *   1. a doc pane that is already open, because a second delivery is an
   *      update to the thing he is reading, not a second thing to read;
   *   2. a chooser, which is a split that has not been told what it is for yet;
   *   3. a new split, when the tab has room.
   *
   * And when there is no room it says so. A pane cap reached silently would
   * look exactly like the open having failed, which is the defect the whole
   * "never a control that does nothing" rule exists to prevent. Nothing here
   * ever takes a TERMINAL pane away from him to make space: a lane he is
   * working in is not scratch space for a document.
   */
  /* A FULL TAB NO LONGER REFUSES A DOCUMENT (a hub desk press, 2026-09-25
   * 08:1xZ: a note opened over three panes said only "This message could not
   * be opened."). DMUX still never closes a terminal for it; the document
   * opens in its own tab instead, full width, the Cmd+Click tab. */
  /* AN HTML DOCUMENT OPENED FROM THE CHAT GOES TO THE LANE'S STAGE (the stage, wave one, 10 Oct 2026; STAGE-SPEC.md
   * section 3: what he reads goes to the side, and the chat stays readable beside it). This is the one act every
   * document door calls (the chat's file door, a path pressed in the terminal, a delivers row, the answers door), so
   * the rule lives here once. The document becomes a held document tab of the seat, never brought to the front, and
   * the stage names that tab's pane by its own id. A document already held is found and reused, never opened twice; a
   * second document takes the first one's place on the stage and the first stays held. Every other case below is
   * exactly the door it was.
   *
   * THE STAGE'S DOOR PUTS IT UP, AND THIS DOES NOT WAIT FOR IT (the flip, 10 Oct 2026). A page opens beside the chat or
   * filling the stage by what it is (lib/laneStageRule) and by his own last choice, so the door reads the page first
   * (lib/laneStageDoor `openOnStage`), for a quarter of a second at most. The document is held on the tick of the
   * press, as it always was, and the answer is given on the tick: the piece follows when the door has it. */
  openDoc: (location) => {
    const kind = laneStageTakes(get(), location);
    if (kind !== null) {
      const agentId = get().agent;
      /* ONE THING ON THE STAGE (the stage prototype, change e): a page that opens takes a note's place. */
      if (get().stageProto.openOnStage) takeNoteOffStage(agentId);
      const held = holdDocTab(get, set, location, location.path.split('/').pop() ?? '', false);
      if (!held.ok) return held;
      /* A FILE GOES STRAIGHT UP IN THE ONE SHEET (14 Oct 2026): the sheet has one size, so there is no page to measure
       * first. A page still goes through the stage's door, which reads it once for the pane that draws it. */
      if (kind === 'doc') {
        stageOpen(agentId, { paneId: held.paneId, kind, state: 'side', location, name: held.label });
        return { ok: true };
      }
      void openOnStage(agentId, { paneId: held.paneId, kind, location, name: held.label });
      return { ok: true };
    }
    const opened = pinPane(get, set, 'doc', 'no seat is open to show it in', location);
    if (opened.ok || opened.detail !== TAB_FULL) return opened;
    const tab = get().openDocTab(location, location.path.split('/').pop() ?? '');
    return tab.ok ? { ok: true } : tab;
  },

  

  openAnswers: (address = null) => {
    set({ answersLane: address, inboxProject: null });
    const nothingOpen = 'no seat is open to show them in';
    let opened = pinPane(get, set, 'answers', nothingOpen);
    /* A FULL TAB OPENS THE INBOX IN A TAB OF ITS OWN, as a note does. */
    if (!opened.ok && opened.detail === TAB_FULL) {
      opened = openAnswersTab(get, set, address ? `${laneNamer().words(address.lane, address.lane, address.host)} inbox` : 'Inbox', nothingOpen);
    }
    /* OPENING IT IS LOOKING AT IT: the rail's new dots clear on the open. */
    if (opened.ok) seeInboxScope(get, address);
    return opened;
  },

  /* THE WALK. See {@link State.openLaneInbox} for the ruling and the laws it
   * composes with.
   *
   * THE ORDER IS SEAT, THEN SCOPE, THEN PIN, and it has to be. `pinPane` reads
   * `s.agent` to decide whose tab it is opening in, so the seat has to be
   * selected BEFORE it runs or the inbox lands in the tab he is leaving. The
   * scope goes in before the pin for `openAnswers`'s own reason: a pane being
   * REUSED repaints as this seat's own inbox rather than showing the estate
   * wide list for a frame first.
   *
   * NOTHING HERE FORCES A TERMINAL. The seat's tab already holds one in every
   * shape this app mints (`mkTab`), and whether that terminal ATTACHES is the
   * mount gate's decision and stays the mount gate's: a lane that is not PRESENT
   * keeps its honest state and the inbox half still opens beside it. */
  openLaneInbox: (address, tab) => {
    const found = seatForAddress(get().projects, address);
    if (found && openAssistantChat(found.id)) return { ok: true, seat: get().assistantChatAgent };
    if (found) showAgent(found.id);
    

    set({ answersLane: address, answersTab: tab ?? 'inbox', inboxProject: null });
    const nothingOpen = 'no seat is open to show them in';
    let opened = pinPane(get, set, 'answers', nothingOpen);
    /* A FULL TAB OPENS THE INBOX IN A TAB OF ITS OWN (hub desk press,
     * 2026-09-25 10:4xZ: the door of a lane with three panes did nothing). */
    if (!opened.ok && opened.detail === TAB_FULL) {
      opened = openAnswersTab(get, set, `${laneNamer().words(address.lane, address.lane, address.host)} inbox`, nothingOpen);
    }
    if (!opened.ok) return opened;
    /* THE PANEL FOLDED AWAY OPENS FOR A DOOR THAT ASKS FOR THE INBOX, with the keys in it (lib/inboxFold). */
    if (get().stageProto.inboxPanel) askInboxOpen();
    /* OPENING IT IS LOOKING AT IT: this lane's new dot clears on the open. */
    seeInboxScope(get, address);
    return { ok: true, seat: found ? found.id : null };
  },

  /* THE INBOX OPENING ITSELF. The whole of it is the quiet ladder above; see
   * {@link State.autoOpenLaneInbox} for the ruling. It is one line because the
   * refusals and the scope belong together in the ladder: a second copy of
   * "when may this open" here is how the rule and the write drift apart. */
  autoOpenLaneInbox: (address) => {
    const opened = pinAnswersQuietly(get, set, address);
    /* A NOTE OPENED IT, SO IT SHOWS THE NOTES: the Queue is the rail button's
     * tab, and an inbox that opened itself for a new note behaves as it did
     * before the Queue existed. */
    if (opened === 'opened') set({ answersTab: 'inbox' });
    return opened;
  },

  closeLaneInbox: (address) => {
    const s = get();
    /* THE INBOX THAT SHOWS THIS LANE, read off each pane (8 Oct 2026), so the
     * press closes what its row says is open and never another lane's inbox. */
    const isIt = (pane: Pane) => paneKind(pane) === 'answers' && sameLaneAddress(inboxPaneLane(s, pane), address);
    const holds = (t: Tab) => t.panes.some(isIt);
    const found = seatForAddress(s.projects, address);
    const own = found && s.sessions[found.id]?.tabs.some(holds) ? found.id : null;
    const here = own === null && s.sessions[s.agent]?.tabs.some(holds) ? s.agent : null;
    const seatId = own ?? here;
    if (seatId === null) return false;
    const sess = s.sessions[seatId];
    const at = holds(sess.tabs[sess.active]) ? sess.active : sess.tabs.findIndex(holds);
    const tab = sess.tabs[at];
    const left = tabWithoutPane(tab, tab.panes.findIndex(isIt));
    let next: Session;
    if (left !== null) {
      next = { ...sess, tabs: sess.tabs.map((t, i) => (i === at ? left : t)) };
    } else if (sess.tabs.length > 1) {
      const tabs = sess.tabs.filter((_, i) => i !== at);
      next = { ...sess, tabs, active: Math.min(sess.active > at ? sess.active - 1 : sess.active, tabs.length - 1) };
    } else {
      return false;
    }
    noteLayoutIntent(LAYOUT_INTENT.paneClose);
    noteLayoutPulse();
    set({ sessions: { ...s.sessions, [seatId]: next }, focusSeq: assertFocus(s) });
    return true;
  },

  setAnswersTab: (tab) => set({ answersTab: tab }),

  /* THE INBOX IN FRONT OF HIM CHANGES WHAT IT SHOWS (its own lane pills and
   * its All messages door). Since 8 Oct 2026 each inbox pane carries its own
   * lane, so the write lands on the inbox panes of the tab on screen as well
   * as on the scope; an inbox in any other tab or seat is left as it was. */
  setAnswersLane: (address) => set((s) => {
    const sess = s.sessions[s.agent];
    const tab = sess?.tabs[sess.active];
    if (!sess || !tab || !tab.panes.some((pane) => paneKind(pane) === 'answers')) return { answersLane: address, inboxProject: null, ...(address ? { inboxChosen: false } : {}) };
    const lane = normalizeLaneAddress(address);
    const panes = tab.panes.map((pane) => (paneKind(pane) === 'answers' ? { ...pane, inboxLane: lane } : pane));
    const tabs = sess.tabs.map((t, i) => (i === sess.active ? { ...t, panes } : t));
    return { answersLane: address, inboxProject: null, ...(address ? { inboxChosen: false } : {}), sessions: { ...s.sessions, [s.agent]: { ...sess, tabs } } };
  }),
  setInboxChosen: (chosen) => set({ inboxChosen: chosen }),
  setInboxProject: (projectId) => {
    get().setAnswersLane(null);
    set({ inboxProject: projectId, inboxChosen: false });
  },

  

  seeInbox: (keys) => {
    const was = get().inboxSeen;
    const next = seeKeys(was, keys);
    if (next === was) return;
    set({ inboxSeen: next });
    saveInboxSeen(next);
  },

  /* ONE ANSWER, OPENED, and the read mark is the receipt for it.
   *
   * THE PATH IS BUILT FROM FIELDS THE CORE ALREADY WHITELISTED. `dmux_pty`
   * refuses a lane name that is not a plain identifier, and a file name it
   * could not open, before either ever becomes a row, so nothing that reaches
   * here can become a path that surprises the far side.
   *
   * THE HOST IS THE EMPTY STRING AND THAT IS A VALUE, not an omission: present
   * and empty means the estate's default lane host, which is where the answers
   * tree lives, while ABSENT would mean this Mac and read the right path off
   * the wrong filesystem. The remote location states that distinction; this
   * caller keeps it. */
  openAnswer: (lane, file, host = '') => {
    

    const listed = feedRows(get().answers).find((r) => r.lane === lane && r.file === file && rowHost(r) === host);
    const head = listed !== undefined ? rowHeadText(listed) : null;
    const form = head !== null ? answerAsk(head) : null;
    /* A LISTED NOTE OPENS WHERE ITS TYPE OPENS (the stage prototype; components/kinds/placement): under its own row in
     * the inbox panel, or on the stage for one he judges, by the one door every other door takes, which records it read. */
    if (listed !== undefined && get().stageProto.openOnStage
      && get().openNoteOnStage({ host, lane, file }, form !== null && isEvalForm(form) ? 'eval' : 'card')) return { ok: true };
    if (form !== null && isEvalForm(form)) {
      const tab = get().openEvalTab({ host, lane, file }, form.title.trim() || rowAnswerHeadline(listed!) || 'Eval');
      if (!tab.ok) return { ok: false, detail: tab.detail ?? 'no seat is open to show it in' };
    } else {
      const opened = get().openDoc({ kind: 'remote', host, path: answerPath(lane, file) });
      if (!opened.ok) return opened;
    }
    

    seeOpenedNote(get, lane, file, host);
    if (inboxMarksFrozen()) return { ok: true };
    const before = get().answerDispositions;
    set((s) => withNoteMark(s, markRead(s.answerDispositions, answerId(lane, file, host)), lane, file, host));
    logInboxMark(before, lane, file, host, 'read');
    return { ok: true };
  },

  

  markAnswerRead: (lane, file, host = '') => {
    /* THE NOTE IS SEEN FIRST, for the lane's new dot (`seeOpenedNote`): every door that opens a note, the panel row's
     * unfold included, comes through here, and the seen memory is not a mark the agent instance holds back. */
    seeOpenedNote(get, lane, file, host);
    /* THE AGENT INSTANCE CHANGES NO MARK (steward item 8): the unfold, the
     * tick and every door below end here and leave the note as it was. */
    if (inboxMarksFrozen()) return;
    const before = get().answerDispositions;
    set((s) => withNoteMark(s, markRead(s.answerDispositions, answerId(lane, file, host)), lane, file, host));
    logInboxMark(before, lane, file, host, 'read');
  },

  /* THE FOLD'S UNREAD TOGGLE, moved here from the pane so its mark is logged
   * like every other: the note's mark leaves the map, which is `unread`. */
  markAnswerUnread: (lane, file, host = '') => {
    if (inboxMarksFrozen()) return;
    const before = get().answerDispositions;
    const id = answerId(lane, file, host);
    if (!(id in before)) return;
    set((s) => {
      const answerDispositions = { ...s.answerDispositions };
      delete answerDispositions[id];
      return withNoteMark(s, answerDispositions, lane, file, host);
    });
    logInboxMark(before, lane, file, host, 'unread');
  },

  /* THE TICK CLEARS, AND CLEARING CARRIES READ INSIDE IT. One rung, not two
   * writes: a note he dismisses off its question line alone, without ever
   * opening it, has still been dealt with, so it lands straight on `cleared` and
   * leaving it "unread" is impossible. The reverse never happens here: reading
   * one never clears it. `markCleared` owns the bound. */
  markAnswerCleared: (lane, file, host = '') => {
    if (inboxMarksFrozen()) return;
    const before = get().answerDispositions;
    set((s) => withNoteMark(s, markCleared(s.answerDispositions, answerId(lane, file, host)), lane, file, host));
    logInboxMark(before, lane, file, host, 'cleared');
  },

  /* THE WHOLE ANSWER, AND EACH FILING ONCE. A row already cleared is not
   * written again: a reply that queued ticks its group when the card closes on
   * the queue and again when the delivery is accepted, so a filing that
   * arrived in between leaves with its group, and the second pass touches only
   * what the first missed. Through `markAnswerCleared`, so every write is the
   * one logged tick. */
  clearAnswerGroup: (group) => {
    const marks = get().answerDispositions;
    for (const row of groupFilings(group)) {
      const host = rowHost(row);
      if (dispositionOf(marks, answerId(row.lane, row.file, host)) === 'cleared') continue;
      get().markAnswerCleared(row.lane, row.file, host);
    }
  },

  /* A REPLY SENT FROM ANYWHERE BUT AN INBOX ROW, which is the eval's own tab.
   * The inbox row knows its group and ticks it (AnswersPane's onDelivered); a
   * tab holds one filing, so this reads the group that filing belongs to off
   * the listing as it is NOW, which is also what lets a filing that landed
   * while the reply waited leave with it. The same group an inbox send ticks,
   * read the same way (lib/answers currentGroup). */
  tickAnswerGroup: (lane, file, host = '') => {
    const rows = feedRows(get().answers);
    const named = host.trim();
    const listed = rows.find((row) => row.lane === lane && row.file === file && rowHost(row) === named);
    const group = listed === undefined ? undefined : currentGroup(rows, groupKey(listed));
    if (group === undefined) {
      if (dispositionOf(get().answerDispositions, answerId(lane, file, named)) !== 'cleared') {
        get().markAnswerCleared(lane, file, named);
      }
      return null;
    }
    get().clearAnswerGroup(group);
    return group;
  },

  /* CLEARING A REFUSAL, and it is the same promise the tick makes: this app
   * writes its own mark and touches no file. The strip exists so nothing goes
   * missing quietly, which is exactly why the key carries the file's mtime: a
   * file the lane rewrites is a different key and its row comes back on its
   * own. `clearFault` owns the key and the bound. */
  clearAnswerFault: (fault) => {
    set((s) => ({ answerFaultsCleared: clearFault(s.answerFaultsCleared, fault) }));
  },

  /* CLEAR ALL, in one gesture and one write, over exactly the faults the sheet
   * was drawing. The list is passed in rather than read back off the feed here:
   * what he cleared is what he was looking at, and a sweep landing mid press
   * must not put away a row he never saw. */
  clearAnswerFaults: (faults) => {
    set((s) => ({ answerFaultsCleared: clearFaults(s.answerFaultsCleared, faults) }));
  },

  /* THE PUT BACK, and it is the tick's own inverse and nothing wider: `cleared`
   * steps down to `read`, so the answer stands back in its list while the read
   * receipt stays true - he read what he read, and dropping it to unread would
   * put a note he has seen back on the badge. `unclear` moves only a cleared
   * rung and leaves everything else, so a read or unread note is untouched. */
  unclearAnswer: (lane, file, host = '') => {
    if (inboxMarksFrozen()) return;
    const before = get().answerDispositions;
    set((s) => withNoteMark(s, unclear(s.answerDispositions, answerId(lane, file, host)), lane, file, host));
    logInboxMark(before, lane, file, host, 'uncleared');
  },

  /* THE SNOOZE, and it writes only this app's own mark. The clock moves to now
   * with it, so the note leaves on this very press and not on the next wake. */
  snoozeAnswer: (group, until) => {
    const now = Date.now();
    if (!(until > now)) return;
    set((s) => ({ ...snoozeClockTo(s, now), answerSnoozes: snooze(s.answerSnoozes, group, until, now) }));
  },

  unsnoozeAnswer: (key) => {
    set((s) => {
      const next = unsnooze(s.answerSnoozes, key);
      return next === s.answerSnoozes ? {} : { answerSnoozes: next };
    });
  },

  wakeSnoozes: () => {
    const now = Date.now();
    const s = get();
    if (now > s.snoozeClock
      && (dueBetween(s.answerSnoozes, s.snoozeClock, now) || endedBetween(s.lanesQuiet, s.snoozeClock, now).length > 0)) {
      set(snoozeClockTo(s, now));
    }
  },

  quietLane: (address) => {
    const now = Date.now();
    set((s) => ({ ...snoozeClockTo(s, now), lanesQuiet: quietLaneIn(s.lanesQuiet, address, now) }));
  },

  quietProject: (projectId) => {
    const now = Date.now();
    set((s) => ({ projectsQuiet: quietProjectIn(s.projectsQuiet, projectId, now) }));
  },

  endProjectQuiet: (projectId) => {
    set((s) => {
      const next = endProjectQuietIn(s.projectsQuiet, projectId);
      return next === s.projectsQuiet ? {} : { projectsQuiet: next };
    });
  },

  unquietLane: (address) => {
    const now = Date.now();
    const s = get();
    if (!laneIsQuiet(s.lanesQuiet, address, now)) return;
    /* ENDED EARLY: the lane's waiting notes arrive at once, as they do when the hour runs out, so the dot's memory
     * forgets them first, on top of whatever the clock's own move forgets. */
    const clock = snoozeClockTo(s, now);
    const inboxSeen = forgetLaneIds({ ...s, inboxSeen: clock.inboxSeen ?? s.inboxSeen }, [laneAddressKey(address)]);
    if (inboxSeen !== s.inboxSeen) saveInboxSeen(inboxSeen);
    set({ ...clock, inboxSeen, lanesQuiet: unquietLaneIn(s.lanesQuiet, address) });
  },

  /* THE SWEEP. One ssh, on a slow tick, and it never throws: `fetchAnswers`
   * answers a named absence for every failure there is, so a scheduler with
   * nowhere to put a catch cannot turn a dropped link into an unhandled
   * rejection. READ ONLY, like every probe on this store: it lists files and
   * opens none. Overlapping issues carry a monotonic generation, and a
   * completion commits only when it is newer than the reading on screen; see `answersHostIssued` (per host since 19 Nov 2026) for
   * the four callers that make overlap ordinary rather than rare. */
  sweepAnswers: async (trigger = 'tick') => {
    /* THE HARNESS'S OWN INBOX, and it writes NOTHING unless a fixture is there.
     *
     * There is no estate link in a browser, so the inbox would be undrawable in
     * the one place its dress is reviewed: the contrast audit and the
     * Playwright walk. `lib/answers.harnessAnswers` is the fixture and this is
     * the one call that reads it.
     *
     * AN UNSEEDED PAGE IS LEFT EXACTLY AS IT WAS. Writing an absence here would
     * turn every ordinary browser load from "nothing has asked the estate yet"
     * into "the estate was asked and could not answer", which is a different
     * claim about the same screen, and the mail icon draws the two differently.
     *
     * AND IT GOES THROUGH `setAnswers` LIKE EVERY OTHER READING. Read BB, on
     * round two: this branch wrote `answers` straight into the store, so the
     * pruning that hangs off the one writer never ran here, and a fixture that
     * dropped a refused file left its cleared mark behind in the harness. A
     * seeded fixture IS a reading: same shape, same store field, same rules.
     * There is one writer of that field and this is not a second one. */
    if (!estateLinked()) {
      const seeded = harnessFeed();
      if (seeded) get().setAnswers(seeded);
      return;
    }
    

    const hostsNow = () => ['', ...distinctHosts(get().projects).filter((host) => host !== '')];
    const freshDial = trigger === 'wake' || trigger === 'online';
    const commit = (landed: HostAnswers & { raw: AnswersFetch }) => {
      const readings: (HostAnswers & { raw: AnswersFetch })[] = [];
      for (const host of hostsNow()) {
        const reading = host === landed.host ? landed : answersStandIn(host);
        /* A host with nothing at all to show yet is still being read: its own landing commits, so no absence is drawn
         * for a box that has not answered. */
        if (reading === undefined) return;
        readings.push(reading);
      }
      get().setAnswers(mergeAnswers(readings));
      acknowledgeAnswersRead(landed.raw, landed.feed);
    };
    const readHost = async (host: string): Promise<void> => {
      const issue = (answersHostIssued.get(host) ?? 0) + 1;
      answersHostIssued.set(host, issue);
      const raw = await fetchAnswers(host, undefined, trigger);
      /* THE CACHED LISTING IS STILL LOADING IS NOT EMPTY: in the app the stored listing is read from a file, so a read
       * that failed waits for it before it decides what stands in (lib/cacheFiles). Instant in a browser. */
      await lastGoodReady();
      hydrateLastGoodAnswers();
      if (issue <= (answersHostCommitted.get(host) ?? 0)) return;
      answersHostCommitted.set(host, issue);
      if (host !== '' && answersReadTimedOut(raw)) answersHostSkipOnce.add(host);
      else answersHostSkipOnce.delete(host);
      const reading = { host, name: hostTarget(host) || 'the workspace server', raw, feed: answersWithLastGood(host, raw) };
      answersHostLatest.set(host, reading);
      commit(reading);
    };
    const waits = hostsNow().map((host) => {
      const out = answersHostInFlight.get(host);
      if (out !== undefined && !freshDial) return out;
      if (!freshDial && answersHostSkipOnce.delete(host)) return undefined;
      const read = readHost(host).finally(() => {
        if (answersHostInFlight.get(host) === read) answersHostInFlight.delete(host);
      });
      answersHostInFlight.set(host, read);
      return read;
    });
    await Promise.all(waits);
  },

  /* AND A FRESH READING TAKES OFF THE MARKS WHOSE FAULTS ARE GONE. A cleared
   * refusal whose file the lane has since fixed can never be drawn again, so
   * keeping its mark would hold a slot in a bounded map and ride to estate.json
   * on every save. `pruneFaults` owns the rule that only a READING prunes: an
   * unreachable host is not evidence that a file was fixed. It returns the same
   * map when nothing is dropped, so an ordinary sweep writes nothing new. */
  setAnswers: (next) => {
    keepRawAnswers(next);
    set((s) => {
      

      const listed = feedRows(next);
      const shown = foldThreadAnswers(next, (note) => dispositionOf(s.answerDispositions, answerId(note.lane, note.file, note.host)) !== 'cleared'
        && listed.some((row) => row.lane === note.lane && row.file === note.file && rowHost(row) === note.host));
      /* AN UNCHANGED READING KEEPS THE FEED IT HAS, so a tick that brought
       * nothing new re-renders nothing. See `sameAnswersFeed`. */
      const answers = sameAnswersFeed(s.answers, shown) ? s.answers : shown;
      

      followThreadNotes(shown, (note) => dispositionOf(s.answerDispositions, answerId(note.lane, note.file, note.host)) === 'cleared');
      /* A STAND IN IS NOT A READING (2026-09-25). Its rows are an older read's,
       * and one loaded at startup carries no refusals at all, so pruning from it
       * would un-clear marks and spend snoozes on evidence of nothing, which is
       * the rule `pruneFaults` exists to keep. */
      const standIn = next.kind === 'read' && next.lastRead !== undefined;
      const answerFaultsCleared = standIn ? s.answerFaultsCleared : pruneFaults(s.answerFaultsCleared, next);
      const answerSnoozes = standIn ? s.answerSnoozes : pruneSnoozes(s.answerSnoozes, next, s.answerDispositions);
      

      /* AND A MARK FOLLOWS ITS NOTE (fix A, 10 Nov 2026): a row his marks do not name takes the mark its note holds
       * (same file, same digest), so a lane rename that lists the note under a new address cannot bring it back; a row
       * they do name writes its mark to the note. Same guards as the phone's fold. lib/noteMarkFollow. */
      const followed = standIn || inboxMarksFrozen()
        ? { marks: s.answerDispositions, notes: s.answerNoteMarks }
        : followNoteMarks(foldPhoneMarks(s.answerDispositions, feedRows(answers)), s.answerNoteMarks, feedRows(answers));
      const answerDispositions = followed.marks;
      const answerNoteMarks = followed.notes;
      if (answers === s.answers && answerFaultsCleared === s.answerFaultsCleared
        && answerSnoozes === s.answerSnoozes && answerDispositions === s.answerDispositions
        && answerNoteMarks === s.answerNoteMarks) return s;
      return {
        answers, answerFaultsCleared, answerSnoozes,
        ...(answerDispositions === s.answerDispositions ? {} : { answerDispositions }),
        ...(answerNoteMarks === s.answerNoteMarks ? {} : { answerNoteMarks }),
      };
    });
    get().wakeSnoozes();
  },

  /* THE MAPPING SWEEP. SIMUX keeps no shared lane map (lib/laneMap `fetchLaneMap` asks nothing and answers that none is
   * published), so this only sets that reading. It keeps its generation so an older caller's answer never lands last. */
  sweepLaneMap: async () => {
    const generation = ++laneMapSweepGeneration;
    const next = await fetchLaneMap();
    if (generation !== laneMapSweepGeneration) return;
    get().setLaneMap(next);
  },

  setLaneMap: (next) => set({ laneMap: next }),

  /* THE SUBAGENT SWEEP (DATAFEED). One read per distinct watched host, with at
   * most SUBAGENTS_HOST_CONCURRENCY links open together. Each host commits its
   * own row, so a failed client cannot erase an estate reading. READ ONLY: it
   * lists ledgers and signals nothing beyond the far side's own `kill -0`
   * liveness probe. Each host carries its own monotonic generation, so a slow
   * issue can never replace a newer reading for that same host. */
  sweepSubagents: async () => {
    const hosts = distinctHosts(get().projects);
    const issues = new Map<HostKey, number>();
    for (const host of hosts) {
      const generation = (subagentSweepGeneration.get(host) ?? 0) + 1;
      subagentSweepGeneration.set(host, generation);
      issues.set(host, generation);
    }
    set((s) => {
      const next: SubagentsFeed = {};
      for (const host of hosts) next[host] = s.subagentsFeed[host] ?? { kind: 'unread' };
      return { subagentsFeed: next };
    });
    await visitHosts(hosts, SUBAGENTS_HOST_CONCURRENCY, async (host) => {
      const next = await fetchSubagentsIndex(host);
      if (subagentSweepGeneration.get(host) !== issues.get(host)) return;
      if (!distinctHosts(get().projects).includes(host)) return;
      set((s) => ({ subagentsFeed: { ...s.subagentsFeed, [host]: next } }));
      /* THE LANE WAITS FEED rides this same reading (the rail row's blue dot for a lane no dock
       * draws): published in the same commit that stores it, so a failed sweep, which carries no
       * waits, clears this host's at once. */
      publishHostWaits(host, next);
    });
  },

  /* A whole feed set at once (the harness, a restore) keeps the lane waits channel in step with it. */
  setSubagentsFeed: (next) => {
    set({ subagentsFeed: next });
    for (const [host, reading] of Object.entries(next)) publishHostWaits(host, reading);
  },

  /* THE ATTENTION SWEEP. One read per due watched host, under a three link
   * cap, on the existing three second cadence. It never throws:
   * `fetchAttentionIndex` answers a named absence for every failure there is.
   * READ ONLY: it lists markers and signals nothing beyond the far side's own
   * `kill -0`. Each host has its own issue generation, so a late client read
   * can replace neither a newer client read nor any estate fact. */
  sweepAttention: async (requested) => {
    const watched = distinctHosts(get().projects);
    const wanted = requested === undefined
      ? watched
      : watched.filter((host) => requested.includes(host));
    const issues = new Map<HostKey, number>();
    for (const host of wanted) {
      const generation = (attentionSweepGeneration.get(host) ?? 0) + 1;
      attentionSweepGeneration.set(host, generation);
      issues.set(host, generation);
    }
    set((s) => {
      /* WHEN EVERY WATCHED HOST ALREADY HAS ITS ENTRY AND NO OTHER HOST IS HELD, there is nothing to seed: hand the
       * state back as it is, so the first write of every sweep stops waking the feed's subscribers. */
      const held = Object.keys(s.attentionFeed);
      if (held.length === watched.length && watched.every((host) => s.attentionFeed[host] !== undefined)) return s;
      const next: AttentionFeedsByHost = {};
      for (const host of watched) next[host] = s.attentionFeed[host] ?? { kind: 'unread' };
      return { attentionFeed: next };
    });
    await visitHosts(wanted, ATTENTION_HOST_CONCURRENCY, async (host) => {
      const next = await fetchAttentionIndex(host);
      if (attentionSweepGeneration.get(host) !== issues.get(host)) return;
      if (!distinctHosts(get().projects).includes(host)) return;
      get().setAttentionFeed(next, host);
    });
  },

  /* AND A RUN OF FAILURES KEEPS ITS FIRST STAMP, which is what lets the rail
   * measure a grace against the OUTAGE rather than against the latest miss.
   * Every failed sweep carries a fresh `readAt`, so without this the window
   * would reset on every tick and a link that had been down for an hour would
   * never once clear it. `carryOutageSince` holds the rule; this is the only
   * writer of the field, and it is the only place that can see what the feed
   * was before. */
  setAttentionFeed: (next, host = '') => {
    const key = hostKey({ host });
    set((s) => ({
      attentionFeed: {
        ...s.attentionFeed,
        [key]: carryOutageSince(s.attentionFeed[key] ?? { kind: 'unread' }, next),
      },
    }));
  },

  addAgent: (projectId, agent, opts) => {
    commitNavigation(
      () => set((s) => agentNavigationState(s, agent.id, {
        projects: s.projects.map((p) =>
          p.id === projectId ? { ...p, agents: [...p.agents, agent] } : p),
        sessions: { ...s.sessions, [agent.id]: mkSession(agent) },
        ...(opts?.keepDialogs ? {} : dialogPatch('none')),
      })),
      () => useSurfaceStore.getState().setSurface({ kind: 'agent', projectId, agentId: agent.id }),
    );
  },

  holdRegisteredLanes: ({ adopt, archive, restore, carry = [], names = [] }) => {
    /* EVERY LANE THAT IS NOT PLACED IS SAID, EACH BY ITS OWN READING (11 Oct 2026). These three were bare
     * `continue`s, so a lane the sweep meant to add could vanish between the plan and the rail with no word
     * anywhere. The rows are the action's answer; lib/laneAdopt keeps them with the sweep's own readings. */
    const dropped: HoldDrop[] = [];
    set((s) => {
      dropped.length = 0;
      const drop = (agent: Agent, reading: HoldDrop['reading']): void => {
        dropped.push({ lane: agent.workspace, agentId: agent.id, reading });
      };
      let projects = s.projects;
      let sessions = s.sessions;
      const joined: string[] = [];
      for (const { projectId, agent } of adopt) {
        const into = projects.find((p) => p.id === projectId);
        if (!into) { drop(agent, 'project missing'); continue; }
        if (into.archived) { drop(agent, 'project archived'); continue; }
        if (mappingConflict(projects, agent.workspace) !== null) { drop(agent, 'name taken'); continue; }
        projects = projects.map((p) => (p.id === projectId
          ? { ...p, agents: [...p.agents, agent] }
          : p));
        sessions = { ...sessions, [agent.id]: mkSession(agent) };
        joined.push(agent.id);
      }
      /* A SEAT CARRIED OVER A RENAME (7 Nov 2026): the seat keeps its id and session and points at the new lane. It is
       * carried only when the new lane's name is free, and its name follows the lane when it was the lane's own name. */
      for (const { agentId, to } of carry) {
        if (mappingConflict(projects, to, agentId) !== null) continue;
        

        if (projects.some((p) => p.agents.some((a) => a.id === agentId && isAssistantLane(a.workspace)))) continue;
        projects = projects.map((p) => (p.agents.some((a) => a.id === agentId)
          ? { ...p, agents: p.agents.map((a) => (a.id === agentId
            ? { ...a, workspace: to, name: a.name === a.workspace ? to : a.name }
            : a)) }
          : p));
      }
      

      for (const { agentId, from, to } of names) {
        projects = projects.map((p) => (p.agents.some((a) => a.id === agentId && a.name.trim() === from && !isAssistantLane(a.workspace))
          ? { ...p, agents: p.agents.map((a) => (a.id === agentId ? { ...a, name: to } : a)) }
          : p));
      }
      /* A LANE THAT JOINS HIS RAIL STANDS ON THE LIST (the full look's integration, 9 Oct 2026). The rail draws a lane
       * only when he opened it in 14 days, it needs him, or he chose Always show (lib/laneUse.ts, slim line 2), and a lane
       * the sweep has just placed was never opened: without this it would join straight into the hidden lanes, and the
       * lane he asked an agent for would not be in front of him. Its arrival is its first use, so it stands for its first
       * 14 days like a lane he opened today. A seat made in the app is selected as it lands, which records it the same
       * way (selectAgentPatch). The record is written below, once the restores are known, because a seat that comes
       * back is new to him in the same way. */
      const archiving = new Set(archive);
      const restoring = new Set(restore);
      if (archiving.size || restoring.size) {
        projects = projects.map((project) => {
          let moved = false;
          const agents = project.agents.map((agent) => {
            

            if (archiving.has(agent.id) && !agent.archived && !isAssistantLane(agent.workspace)) {
              moved = true;
              return { ...agent, archived: true };
            }
            if (restoring.has(agent.id) && agent.archived && !project.archived) {
              moved = true;
              /* A LANE THAT CAME BACK IS NEW TO HIM (10 Oct 2026). A seat archived weeks ago keeps its old use time, so
               * the 14 day rule would put it straight among the hidden lanes the moment it is restored. Coming back
               * onto his rail is a use, exactly as joining it is. */
              joined.push(agent.id);
              const { archived: _archived, ...back } = agent;
              return back;
            }
            return agent;
          });
          return moved ? { ...project, agents } : project;
        });
      }
      const laneUse = joined.length > 0 ? noteLaneUse(s.laneUse, joined, Date.now()) : s.laneUse;
      if (projects === s.projects && sessions === s.sessions && laneUse === s.laneUse) return s;
      return laneUse === s.laneUse ? { projects, sessions } : { projects, sessions, laneUse };
    });
    return dropped;
  },

  followFormerLaneNames: () => {
    const before = get();
    const moves = planFormerSeats(before.projects, currentAddress, (id) => (
      before.images[`agent:${id}`] !== undefined || before.laneBirths[id] !== undefined
    ));
    if (moves.length === 0) return 0;
    const dropped = new Set(moves.flatMap((m) => m.drop ?? []));
    set((s) => {
      /* An empty archived placeholder that held the current name goes in the same write, with the records keyed
       * to its id (never noteRemoved: the lane is still on the rail under the live row). */
      const sessions = { ...s.sessions };
      const absentFacts = { ...s.absentFacts };
      const pressedAttach = { ...s.pressedAttach };
      const seatEpoch = { ...s.seatEpoch };
      dropped.forEach((id) => {
        delete sessions[id]; delete absentFacts[id]; delete pressedAttach[id];
        seatEpoch[id] = (s.seatEpoch[id] ?? 0) + 1;
      });
      return {
        projects: s.projects.map((p) => (p.agents.some((a) => dropped.has(a.id) || moves.some((m) => m.agentId === a.id))
          ? {
            ...p,
            agents: p.agents.filter((a) => !dropped.has(a.id)).map((a) => {
              const move = moves.find((m) => m.agentId === a.id);
              return move === undefined ? a : { ...a, workspace: move.to, name: a.name === a.workspace ? move.to : a.name };
            }),
          }
          : p)),
        ...(dropped.size > 0 ? { sessions, absentFacts, pressedAttach, seatEpoch } : {}),
      };
    });
    return moves.length;
  },
  recordLaneBirth: (agentId, birth) => set((s) => ({
    laneBirths: { ...s.laneBirths, [agentId]: birth },
  })),

  /* Remove a seat, and everything that was only ever about that seat.
   *
   * EVERYTHING KEYED BY THE SEAT ID GOES TOGETHER or the estate is left
   * inconsistent: the agent, its session (tabs, layout, focus), its avatar key,
   * its birth receipt, its point fact and any attach it had armed. A record left
   * behind keyed to a deleted id is invisible until the operator recreates a
   * seat with the same id and inherits somebody else's tabs, somebody else's
   * registration state, or a receipt about a session that is gone. That is not a
   * hypothetical: `seatIdFor` derives the id from the workspace name, so a
   * delete followed by a create of the same name lands on the same id every
   * time.
   *
   * The selection is moved BEFORE the seat disappears, because every action in
   * this store indexes `sessions[agent]` and a selection pointing at a deleted
   * seat is a broken app, not a cosmetic wrong. The next seat in rail order is
   * the one a list normally leaves you on after a delete.
   *
   * **The last seat in the estate is refused**, and that is a data rule rather
   * than a preference. `readEstateText` rejects a file in which no project has
   * a usable agent - so an estate emptied to zero seats would be REFUSED on the
   * next launch, and the operator would open DMUX to the seed while their real
   * file sat on disk unread. Deleting your way into that is not a choice anyone
   * would make knowingly, so `canRemoveAgent` answers first and the surface
   * disables the control and says why.
   */
  removeAgent: (id) => {
    const before = get();
    if (!canRemoveAgent(before.projects)) return;
    const owner = before.projects.find((p) => p.agents.some((a) => a.id === id));
    if (!owner) return;
    const order = flatten(before.projects);
    const at = order.findIndex(({ a }) => a.id === id);
    const next = order[at + 1] ?? order[at - 1];
    const moving = before.agent === id ? next : undefined;
    const write = (): void => set((s) => {
      const projects = s.projects.map((p) => (p.id === owner.id
        ? { ...p, agents: p.agents.filter((a) => a.id !== id) }
        : p));
      const sessions = { ...s.sessions };
      delete sessions[id];
      const images = { ...s.images };
      delete images[`agent:${id}`];
    /* The birth receipt goes too, for the same reason the session does: a
     * record keyed to a deleted id is invisible until a seat with that id
     * exists again, and it would then wear another lane's registration state. */
      const laneBirths = { ...s.laneBirths };
      delete laneBirths[id];
    /* AND SO DOES THE EVIDENCE, because seat ids are REUSED by construction.
     * `seatIdFor` derives the id from the workspace name, so deleting the seat
     * for `soylent-sales` and creating a lane of that name again yields the
     * same id - and the newborn would inherit the dead seat's point fact, which
     * is a RECORDED fact about a session that no longer exists. `RepairFacts`
     * chooses a repair by `registered`, so the inheritance is not cosmetic: it
     * would offer a repair picked from a receipt about something else. The
     * pressed attach goes for the same reason; an arm is a record of a hand
     * reaching for THIS seat. (Host presence stays: it is a fact about a host,
     * not about a seat, and other seats on that host are still using it.) */
      const absentFacts = { ...s.absentFacts };
      delete absentFacts[id];
      const pressedAttach = { ...s.pressedAttach };
      delete pressedAttach[id];
    /* AND THE DELETION IS RECORDED, because deleting the evidence only closes
     * the window in one direction. An ssh already in the air was asked about the
     * session that just went, and it lands AFTER these deletes: with nothing to
     * tell the two seats apart it writes the dead lane's receipt straight back
     * onto a seat added under the same name. Bumping the count is what makes
      * that answer identifiably about the previous occupant. */
      const seatEpoch = { ...s.seatEpoch, [id]: (s.seatEpoch[id] ?? 0) + 1 };
    /* AND ITS LANE IS NEVER ADOPTED BACK (lib/laneAdopt). Deleting the seat of a lane DMUX did not make leaves the
     * lane running on its host and in the registry, where the adopt sweep would otherwise find it with no seat and
     * put it straight back on the rail he just took it off. */
      const gone = owner.agents.find((a) => a.id === id);
      const laneAdopt = gone ? noteRemoved(s.laneAdopt, seatLanes(s, owner, gone)) : s.laneAdopt;
      const patch = { projects, sessions, images, laneBirths, absentFacts, pressedAttach, seatEpoch, laneAdopt };
      return moving ? agentNavigationState(s, moving.a.id, patch) : patch;
    });
    if (!moving) {
      write();
      return;
    }
    commitNavigation(
      write,
      () => useSurfaceStore.getState().setSurface({
        kind: 'agent', projectId: moving.p.id, agentId: moving.a.id,
      }),
    );
  },

  /* Reordering writes ONE array in ONE project and nothing else. Every refusal
   * returns `s` itself, this store's no-op idiom (see `moveAgent`), so a
   * drop that changes nothing notifies no subscriber. The rails, in the order
   * they answer:
   *   - a project this estate does not have moves nothing;
   *   - a seat that is not IN the named project moves nothing, which is the
   *     store's half of the "within a project" ruling: the rail's gesture
   *     refuses a cross-project drop too, but a gesture bug upstream must not
   *     be able to become a cross-project move down here;
   *   - an archived seat is outside the active flow and moves nothing;
   *   - a `to` that is not an integer moves nothing, because NaN inside a
   *     splice index silently lands on 0 and would look like a real move;
   *   - `to` is clamped to the active flow, and the reordered active seats are
   *     laid back into its slots so archived seats do not move;
   *   - the seat's own active index is the identity no-op.
   * Sessions, images, selection, births and evidence are all keyed by the seat
   * id and none of them appear in the write, which is what makes reordering
   * safe for every keyed surface. */
  moveAgent: (projectId, agentId, to) => set((s) => {
    const project = s.projects.find((p) => p.id === projectId);
    if (!project) return s;
    const moving = project.agents.find((a) => a.id === agentId);
    if (!moving || moving.archived) return s;
    const flow = project.agents.filter((a) => !a.archived);
    const from = flow.findIndex((a) => a.id === agentId);
    if (from === -1) return s;
    if (!Number.isInteger(to)) return s;
    const at = Math.max(0, Math.min(flow.length - 1, to));
    if (at === from) return s;
    const [seat] = flow.splice(from, 1);
    flow.splice(at, 0, seat);
    let live = 0;
    const agents = project.agents.map((agent) => (agent.archived ? agent : flow[live++]));
    return {
      projects: s.projects.map((p) => (p.id === projectId ? { ...p, agents } : p)),
    };
  }),

  

  moveAgentToProject: (agentId, toProjectId) => {
    const before = get();
    const followed = before.agent === agentId;
    set((s) => {
      const owner = s.projects.find((p) => p.agents.some((a) => a.id === agentId));
      if (!owner) return s;
      const target = s.projects.find((p) => p.id === toProjectId);
      if (!target || target.id === owner.id) return s;
      const moving = owner.agents.find((a) => a.id === agentId);
      if (!moving) return s;
      return {
        projects: s.projects.map((p) => {
          if (p.id === owner.id) return { ...p, agents: p.agents.filter((a) => a.id !== agentId) };
          if (p.id === target.id) return { ...p, agents: [...p.agents, moving] };
          return p;
        }),
      };
    });
    /* Read AFTER the write, so a refused move moves no selection either: the
     * seat is still where it was and `showAgent` would be an act of its own. */
    if (followed && get().projects.some((p) => p.id === toProjectId
      && p.agents.some((a) => a.id === agentId))) {
      showAgent(agentId);
    }
  },

  /* Archive is one presentation flag on the seat itself. It stays nested in
   * its owning project, so origin is structural and every id-keyed surface is
   * untouched. The current terminal stays selected, as project archive does. */
  archiveAgent: (agentId) => {
    

    const before = get();
    const owned = before.projects.find((p) => p.agents.some((a) => a.id === agentId));
    const pressed = owned?.agents.find((a) => a.id === agentId);
    if (owned && pressed && !pressed.archived) {
      pushArchiveMarkers(before.projects, before.laneMap, owned, pressed, true);
    }
    set((s) => {
    const owner = s.projects.find((p) => p.agents.some((a) => a.id === agentId));
    if (!owner) return s;
    const seat = owner.agents.find((a) => a.id === agentId);
    if (!seat || seat.archived) return s;
    return {
      projects: s.projects.map((project) => (project.id === owner.id
        ? {
            ...project,
            agents: project.agents.map((agent) => (agent.id === agentId
              ? { ...agent, archived: true }
              : agent)),
          }
        : project)),
    };
    });
  },

  /* Restore into the same project, at the end of its active flow. Other
   * archived seats keep their relative order, and the flag is deleted from disk. */
  unarchiveAgent: (agentId) => {
    

    const before = get();
    const owned = before.projects.find((p) => p.agents.some((a) => a.id === agentId));
    const pressed = owned?.agents.find((a) => a.id === agentId);
    if (owned && pressed && pressed.archived && !owned.archived) {
      pushArchiveMarkers(before.projects, before.laneMap, owned, pressed, false);
    }
    set((s) => {
    const owner = s.projects.find((p) => p.agents.some((a) => a.id === agentId));
    if (!owner) return s;
    const from = owner.agents.findIndex((a) => a.id === agentId);
    if (from === -1 || !owner.agents[from].archived) return s;
    const { archived: _archived, ...back } = owner.agents[from];
    const agents = [...owner.agents];
    agents.splice(from, 1);
    let at = 0;
    for (let i = 0; i < agents.length; i += 1) if (!agents[i].archived) at = i + 1;
    agents.splice(at, 0, back);
    const projects = s.projects.map((project) => (project.id === owner.id
      ? { ...project, agents }
      : project));
    /* HIS OWN RESTORE ENDS THE LEAVE RULE'S CLAIM ON THE SEAT (10 Oct 2026). A seat the adopt sweep archived is on
     * the record's swept list, which is what keeps its notes in his inbox (lib/laneMap `laneArchived`). Once he has
     * brought the seat back himself it is his: taken off the list here, in the same write, so a seat he then
     * archives is a lane he put away from that moment and not at the next sweep. */
    const laneAdopt = seatSwept(sweptOf(s.laneAdopt), owner, owner.agents[from])
      ? withoutSwept(s.laneAdopt, [back.workspace])
      : s.laneAdopt;
    return laneAdopt === s.laneAdopt ? { projects } : { projects, laneAdopt };
    });
  },

  

  editAgent: (seatId, identity, target, runtimeEdit) => set((s) => {
    if (seatEditRefusal(identity)) return s;
    const runtimeModel = runtimeEdit?.model.trim() ?? '';
    if (runtimeEdit && !runtimeModel) return s;
    const name = identity.name.trim();
    const title = identity.title.trim();
    const desc = identity.desc.trim();
    const line = identity.launch.trim();
    const move = target?.kind === 'move' ? target : null;

    let found = false;
    let changed = false;
    /* DID THE SEAT ACTUALLY MOVE, as opposed to being handed a move target?
     *
     * The two are not the same and the evidence reset depends on the difference.
     * `saveSeat` settles some branches onto the workspace the seat ALREADY holds
     * - an exact re-resolve of its own name, an `existed: true` refusal on its
     * own session, a `rowExisted` create over its own registry row - and passes a
     * `move` for each because that is the one door the ownership answer travels
     * through. Nothing about the lane changed in those, so the evidence below is
     * still evidence about THIS seat's lane. Gated on the target's kind, this
     * block deleted the birth receipt of a lane the seat had just re-confirmed it
     * owns, and nothing re-files one. */
    let moved = false;
    const projects = s.projects.map((p) => ({
      ...p,
      agents: p.agents.map((a) => {
        if (a.id !== seatId) return a;
        found = true;
        const moves = Boolean(move) && (
          move!.workspace !== a.workspace
          || !sameLaneOrigin(move!.origin, a.origin)
          || (move!.laneCwd ?? '') !== (a.laneCwd ?? '')
        );
        /* THE WORKSPACE, and only the workspace. The evidence this resets is a
         * fact about (host, workspace) and about a create on that lane; an
         * ownership answer that leaves the seat on the same lane changes neither.
         * `moves` is the wider question, because a save that re-answers ownership
         * and nothing else still has to WRITE. */
        if (move && move.workspace !== a.workspace) moved = true;
        if (!moves
          && a.name === name && a.title === title && a.desc === desc
          && (a.launch ?? '') === line
          && (!runtimeEdit || (a.runtime === runtimeEdit.runtime && a.model === runtimeModel))) {
          return a;
        }
        changed = true;
        // Dropped and only then re-added, because an absent key and an empty one
        // are different things in the file. Same idiom as `toEstate` dropping
        // `status`.
        const { launch: _cleared, ...kept } = a;
        const renamed = {
          ...kept,
          name,
          title,
          desc,
          ...(runtimeEdit ? { runtime: runtimeEdit.runtime, model: runtimeModel } : {}),
          ...(line ? { launch: line } : {}),
        };
        if (!move) return renamed;
        /* A MOVE RE-POINTS THE WORKSPACE AND RE-ANSWERS OWNERSHIP IN ONE WRITE,
         * and the ownership answer is now ONE assignment rather than six
         * conditional keys. The settlement said where the lane it points at came
         * from; this writes that down. Nothing can be left behind, because there
         * is nothing left to leave: the identity and the boot home ride inside
         * the origin, so a re-pointed seat cannot keep a destroy right or a boot
         * home about the lane it just stopped naming.
         *
         * The lane CWD still follows the launch line's dropped-not-blanked rule,
         * because it is a field of its own and a CWD left behind would resolve
         * links against the old lane's directory. */
        const { laneCwd: _cwd, ...rest } = renamed;
        return {
          ...rest,
          workspace: move.workspace,
          origin: move.origin,
          ...(move.laneCwd ? { laneCwd: move.laneCwd } : {}),
        };
      }),
    }));

    // An id no seat answers to. Nothing to write, and nothing written.
    if (!found) return s;
    /* A save that changes nothing still CLOSES, because the operator's click is
     * an act and a dialog that sits there is a control that did nothing. The
     * projects array is returned by IDENTITY in that case, so no seat object
     * moves, no rail row re-renders, and `persist.schedule` finds an unchanged
     * fingerprint and writes no file.
     *
     * Closed from inside the same write, the way `addAgent` closes its own flag,
     * so the dialog and the estate cannot be one frame out of step. The
     * SELECTION does not move: an edit is not a selection event, and this seat
     * was already the one being looked at. */
    if (!changed) return dialogPatch('none');
    if (!moved) return { projects, ...dialogPatch('none') };
    /* THE EVIDENCE GOES WITH THE OLD LANE, in this same write, and ONLY when the
     * seat really stopped pointing at one: `moved` is the workspace question and
     * not the target's kind, because a settlement can land a seat back on its own
     * workspace with a new ownership answer and nothing about its lane changed.
     * A point fact is a
     * fact about (host, workspace) and a birth receipt is a fact about a create,
     * so both describe the lane this seat has just stopped pointing at; an arm
     * is a hand reaching for a lane that is no longer the seat's. Left behind,
     * they would pick a repair on the GONE panel from a receipt about something
     * else, which is exactly what `removeAgent` deletes them for. The epoch bump
     * is the other half of that guarantee: an ssh already in the air about the
     * old lane loses `stillTheSameSeat` when it lands rather than filing a
     * receipt about the wrong session. `hostPresence` stays: it is a fact about
     * a host, and every other seat on that host is still using it. */
    const absentFacts = { ...s.absentFacts };
    delete absentFacts[seatId];
    const laneBirths = { ...s.laneBirths };
    delete laneBirths[seatId];
    const pressedAttach = { ...s.pressedAttach };
    delete pressedAttach[seatId];
    const seatEpoch = { ...s.seatEpoch, [seatId]: (s.seatEpoch[seatId] ?? 0) + 1 };
    return {
      projects, absentFacts, laneBirths, pressedAttach, seatEpoch, ...dialogPatch('none'),
    };
  }),

  

  setLaneCwd: (seatId, cwd) => set((s) => {
    const want = cwd.trim();
    let found = false;
    let changed = false;
    const projects = s.projects.map((p) => ({
      ...p,
      agents: p.agents.map((a) => {
        if (a.id !== seatId) return a;
        found = true;
        if ((a.laneCwd ?? '') === want) return a;
        changed = true;
        // Dropped and only then re-added, the same idiom `editAgent` keeps for
        // the launch line: an absent key and an empty one are different things
        // in the estate file.
        const { laneCwd: _cleared, ...kept } = a;
        return want ? { ...kept, laneCwd: want } : kept;
      }),
    }));
    /* An id no seat answers to, or a folder the seat already had. The state is
     * returned BY IDENTITY, this store's no-op idiom, so no row re-renders and
     * `persist.schedule` finds an unchanged fingerprint and writes no file. */
    if (!found || !changed) return s;
    return { projects };
  }),

  /* A NEW PROJECT ARRIVES WITH NO SEATS. With no saved fold it starts open;
   * a project id with a saved fold keeps that choice. The operator creates
   * the first lane from there like any other. So the selection stays
   * where it was - there is no seat here to move it to, and moving it to
   * nothing is what would break every action that indexes `sessions[agent]`.
   * `seedSessions` over an empty agent list is an empty map, so the spread
   * below is a no-op in that case rather than a special path. */
  addProject: (project) => {
    const first = project.agents[0];
    const write = (): void => set((s) => {
      const patch = {
        projects: [...s.projects, project],
        ...railPatch([...s.projects, project], s),
        sessions: { ...s.sessions, ...seedSessions([project]) },
        proj: project.id,
        ...dialogPatch('none'),
      };
      return first ? agentNavigationState(s, first.id, patch) : patch;
    });
    if (!first) {
      write();
      return;
    }
    commitNavigation(
      write,
      () => useSurfaceStore.getState().setSurface({
        kind: 'agent', projectId: project.id, agentId: first.id,
      }),
    );
  },

  

  moveProject: (projectId, to) => set((s) => {
    const held = s.projects.find((p) => p.id === projectId);
    if (!held) return s;
    // A drawer row is not in the flow, and it has no drag grip either. This is
    // the second half of that: even a placement built by hand moves nothing.
    if (held.archived) return s;
    if (!Number.isInteger(to)) return s;
    const flow = s.projects.filter((p) => !p.archived);
    const from = flow.indexOf(held);
    const at = Math.max(0, Math.min(flow.length - 1, to));
    if (at === from) return s;
    flow.splice(from, 1);
    flow.splice(at, 0, held);
    const projects = [...s.projects];
    let next = 0;
    for (let i = 0; i < projects.length; i += 1) {
      if (!projects[i].archived) {
        projects[i] = flow[next];
        next += 1;
      }
    }
    return { projects };
  }),

  

  addRailFolder: (name = 'New folder', withProject) => {
    const id = railFolders.newFolderId(get().folders);
    set((s) => ({
      ...railWrite(s, railFolders.addFolder(s.projects, { folders: s.folders, railOrder: s.railOrder }, {
        id, name: railFolders.folderNameOf(name) || 'New folder', folded: false, projects: [],
      }, withProject)),
      newFolder: id,
    }));
    return id;
  },

  ackNewFolder: () => set((s) => (s.newFolder === null ? s : { newFolder: null })),

  renameRailFolder: (folderId, name) => set((s) => {
    const next = railFolders.renameFolder({ folders: s.folders, railOrder: s.railOrder }, folderId, name);
    return next.folders === s.folders ? s : { folders: next.folders };
  }),

  toggleRailFolder: (folderId) => set((s) => {
    const was = s.folders.find((f) => f.id === folderId);
    if (!was) return s;
    const next = railFolders.setFolded({ folders: s.folders, railOrder: s.railOrder }, folderId, !was.folded);
    return { folders: next.folders };
  }),

  deleteRailFolder: (folderId) => {
    const before = get();
    if (!before.folders.some((f) => f.id === folderId)) return null;
    const snapshot = { folders: before.folders, railOrder: before.railOrder };
    set((s) => railSet(s, railFolders.deleteFolder(s.projects, { folders: s.folders, railOrder: s.railOrder }, folderId)));
    return snapshot;
  },

  restoreRail: (before) => set((s) => railSet(s, before)),

  placeProjectInRail: (projectId, dest) => set((s) => railSet(
    s, railFolders.placeProject(s.projects, { folders: s.folders, railOrder: s.railOrder }, projectId, dest),
  )),

  placeFolderInRail: (folderId, before) => set((s) => railSet(
    s, railFolders.placeFolder(s.projects, { folders: s.folders, railOrder: s.railOrder }, folderId, before),
  )),

  takeOutOfFolder: (projectId) => set((s) => railSet(
    s, railFolders.takeOut(s.projects, { folders: s.folders, railOrder: s.railOrder }, projectId),
  )),

  /* PIN A LANE (ask 1b0670, item 115): one pure step from lib/railPins.ts, written as one store write; a step that changes
   * nothing returns the state itself, so pinning a pinned lane writes nothing. */
  pinLane: (agentId) => set((s) => {
    const pinnedLanes = railPins.withPin(s.pinnedLanes, agentId);
    return pinnedLanes === s.pinnedLanes ? s : { pinnedLanes };
  }),

  unpinLane: (agentId) => set((s) => {
    const pinnedLanes = railPins.withoutPin(s.pinnedLanes, agentId);
    return pinnedLanes === s.pinnedLanes ? s : { pinnedLanes };
  }),

  

  archiveProject: (projectId) => {
    /* EVERY SEAT IN IT IS A LANE THE ARCHIVE COVERS. The steward's own example
     * is Vandelay, which covers `vandelay` and `demo-watch`. */
    const before = get();
    const pressed = before.projects.find((p) => p.id === projectId);
    if (pressed && !pressed.archived) {
      pushArchiveMarkers(before.projects, before.laneMap, pressed, undefined, true);
    }
    set((s) => {
    const at = s.projects.findIndex((p) => p.id === projectId);
    if (at === -1) return s;
    if (s.projects[at].archived) return s;
    const projects = [...s.projects];
    // Spread rather than mutate: the agents array comes through by reference,
    // which is what makes "the seats were not touched" checkable by identity.
    projects[at] = { ...projects[at], archived: true };
    const first = projects.find((p) => !p.archived);
    return s.proj === projectId && first
      ? { projects, proj: first.id, ...railPatch(projects, s) }
      : { projects, ...railPatch(projects, s) };
    });
  },

  

  unarchiveProject: (projectId) => {
    const before = get();
    const pressed = before.projects.find((p) => p.id === projectId);
    if (pressed && pressed.archived) {
      for (const seat of pressed.agents) {
        if (!seat.archived) pushArchiveMarkers(before.projects, before.laneMap, pressed, seat, false);
      }
    }
    set((s) => {
    const from = s.projects.findIndex((p) => p.id === projectId);
    if (from === -1) return s;
    if (!s.projects[from].archived) return s;
    const { archived: _archived, ...back } = s.projects[from];
    const projects = [...s.projects];
    projects.splice(from, 1);
    // The end of the flow: after the last project not in the drawer, which is
    // index 0 when the drawer holds everything.
    let at = 0;
    for (let i = 0; i < projects.length; i += 1) if (!projects[i].archived) at = i + 1;
    projects.splice(at, 0, back);
    return { projects, ...railPatch(projects, s) };
    });
  },

  /* The drawer is the operator's own record of how they want the rail to sit,
   * and it outlives the run, so it follows `collapsed`'s law exactly: it may
   * only change when they can see it change. The rail is what enforces that
   * half, by not offering the press at all while a search is holding the drawer
   * open. */
  toggleArchive: () => set((s) => ({ archiveOpen: !s.archiveOpen })),

  /* HIDE FROM THE LIST AND ALWAYS SHOW (slim line 2): his choice, by seat id, kept in the estate file beside the folds.
   * The same map when nothing changes, so a press that repeats the choice he already made writes nothing. */
  setLaneShow: (agentId, show) => set((s) => {
    if ((s.laneShow[agentId] ?? null) === show) return s;
    const laneShow = { ...s.laneShow };
    if (show === null) delete laneShow[agentId];
    else laneShow[agentId] = show;
    return { laneShow };
  }),

  noteLaneUse: (agentIds, at = Date.now()) => set((s) => {
    const laneUse = noteLaneUse(s.laneUse, agentIds, at);
    return laneUse === s.laneUse ? s : { laneUse };
  }),

  

  setProjectKind: (projectId, kind) => set((s) => {
    const at = s.projects.findIndex((p) => p.id === projectId);
    if (at === -1 || s.projects[at].kind === kind) return s;
    const projects = [...s.projects];
    projects[at] = { ...projects[at], kind };
    return { projects };
  }),

  renameProject: (projectId, name) => set((s) => {
    const next = name.trim();
    if (!next) return s;
    const at = s.projects.findIndex((p) => p.id === projectId);
    if (at === -1) return s;
    if (s.projects[at].name === next) return s;
    const projects = [...s.projects];
    // Spread, so the agents array comes through by reference and a rename is
    // provably not a seat event.
    projects[at] = { ...projects[at], name: next };
    return { projects };
  }),

  setRenaming: (renaming) => set({ renaming }),

  

  editProject: (projectId, fields) => set((s) => {
    const name = fields.name.trim();
    if (!name) return s;
    const at = s.projects.findIndex((p) => p.id === projectId);
    if (at === -1) return s;
    const was = s.projects[at];
    const path = fields.path.trim();
    const hostPath = fields.hostPath.trim();
    const next: Project = { ...was, name, path, branch: fields.branch.trim() || 'main' };
    if (canonicalHost(fields.host)) next.host = fields.host;
    else delete next.host;
    // Dropped when blank AND when it merely repeats the repo path: absent means
    // "the same string", and a second copy of one string is a second thing to
    // keep in step. See `Project.hostPath`.
    if (hostPath && hostPath !== path) next.hostPath = hostPath;
    else delete next.hostPath;
    /* THE PREFIX IS WRITTEN ONLY IN ITS OWN SHAPE. A blank or malformed field
     * deletes the key, and the project derives one from its name again. */
    if (fields.prefix !== undefined) {
      const prefix = fields.prefix.trim();
      if (validPrefix(prefix)) next.prefix = prefix;
      else delete next.prefix;
    }
    /* WHERE THE CHAT RUNS, on the same terms as the two paths above: a choice
     * that names no directory is not a workspace, so it deletes the key and the
     * chat follows the lane again. The host rides byte for byte when it is not
     * blank, exactly as `host` does, because it is the same kind of line about
     * the same kind of machine. See `Project.chat`. */
    const chatCwd = (fields.chat?.cwd ?? '').trim();
    if (chatCwd) {
      next.chat = {
        host: canonicalHost(fields.chat?.host) ? (fields.chat?.host ?? '') : '',
        cwd: chatCwd,
      };
    } else delete next.chat;
    const hostChanged = canonicalHost(was.host) !== canonicalHost(next.host);
    if (hostChanged) {
      next.agents = was.agents.map((agent) => {
        const moved = { ...agent, origin: ADOPTED_LANE };
        delete moved.laneCwd;
        return moved;
      });
    }
    const projects = [...s.projects];
    projects[at] = next;
    if (!hostChanged) return { projects };

    const sessions = { ...s.sessions };
    const absentFacts = { ...s.absentFacts };
    const laneBirths = { ...s.laneBirths };
    const pressedAttach = { ...s.pressedAttach };
    const seatEpoch = { ...s.seatEpoch };
    for (const agent of was.agents) {
      const session = sessions[agent.id];
      if (session) {
        const tabs = session.tabs.map((tab) => ({
          ...tab,
          panes: tab.panes.map((pane) => (
            paneKind(pane) === 'terminal'
              && (pane.terminalTarget ?? 'lane') !== 'mac'
              && pane.ptyId
              ? { ...pane, ptyId: '' }
              : pane
          )),
        }));
        sessions[agent.id] = { ...session, tabs };
      }
      delete absentFacts[agent.id];
      delete laneBirths[agent.id];
      delete pressedAttach[agent.id];
      seatEpoch[agent.id] = (s.seatEpoch[agent.id] ?? 0) + 1;
    }
    return { projects, sessions, absentFacts, laneBirths, pressedAttach, seatEpoch };
  }),

  

  removeProject: (projectId) => {
    const before = get();
    const going = before.projects.find((p) => p.id === projectId);
    if (!going || !canRemoveProject(before.projects, projectId)) return;
    const remaining = before.projects.filter((p) => p.id !== projectId);
    const moving = going.agents.some((a) => a.id === before.agent) ? flatten(remaining)[0] : undefined;
    const write = (): void => set((s) => {
      const projects = s.projects.filter((p) => p.id !== projectId);
    // The estate must still hold a usable seat afterwards. Same cliff
    // `canRemoveAgent` guards, asked of what would be LEFT rather than of what
    // is here now, which is why the reading is `>= 1` and not that function's
    // `> 1`: it is asked before its own subject goes, and this is asked after.
      const sessions = { ...s.sessions };
      const images = { ...s.images };
      const laneBirths = { ...s.laneBirths };
      const absentFacts = { ...s.absentFacts };
      const pressedAttach = { ...s.pressedAttach };
      const seatEpoch = { ...s.seatEpoch };
      /* The project's browser goes with it; lib/webTab's watcher closes its view. */
      const browserPages = { ...s.browserPages };
      const browserView = browserViewName(projectId);
      /* Its tabs go too (the browser audit's fix 2), so no list of a gone project is kept or written. */
      if (browserView !== null) { delete browserPages[browserView]; dropVisited(browserView); forgetBrowserTabs(browserView); }
      delete images[`proj:${projectId}`];
      for (const a of going.agents) {
        delete sessions[a.id];
        delete images[`agent:${a.id}`];
        delete laneBirths[a.id];
        delete absentFacts[a.id];
        delete pressedAttach[a.id];
        seatEpoch[a.id] = (s.seatEpoch[a.id] ?? 0) + 1;
      }
      const proj = s.proj === projectId && projects[0] ? projects[0].id : s.proj;
      // Every lane of a removed project stays off the rail, as a deleted seat's does (removeAgent).
      const laneAdopt = noteRemoved(s.laneAdopt, going.agents.flatMap((a) => seatLanes(s, going, a)));
      const patch = {
        projects,
        ...railPatch(projects, s),
        browserPages,
        sessions,
        images,
        laneBirths,
        absentFacts,
        pressedAttach,
        seatEpoch,
        laneAdopt,
        ...dialogPatch('none'),
        proj,
      };
      return moving ? agentNavigationState(s, moving.a.id, patch) : patch;
    });
    if (!moving) {
      write();
      return;
    }
    commitNavigation(
      write,
      () => useSurfaceStore.getState().setSurface({
        kind: 'agent', projectId: moving.p.id, agentId: moving.a.id,
      }),
    );
  },

  hydrate: (patch, options) => set((s) => {
    // Only boot restores saved folds. A live fold choice wins even if pressed while the file was loading.
    const collapsed = options?.restoreFolds && patch.collapsed
      && Object.keys(patch.collapsed).some((id) => s.collapsed[id] === undefined)
      ? { ...patch.collapsed, ...s.collapsed }
      : s.collapsed;
    return hydratedDialogs(s, { ...patch, collapsed });
  }),
}));

let pendingNavigation: (() => void) | null = null;

useStore.subscribe(() => {
  const commit = pendingNavigation;
  if (!commit) return;
  pendingNavigation = null;
  commit();
});

/* A HELD STOP NOTE'S HOLD RAN OUT (lib/noteThread `holdOfStopNote`): the listing is read again through the one writer, so a
 * note whose turn never ended in view is drawn as the row it is. */
onThreadHoldEnd(() => {
  const again = rawAnswers();
  if (again !== null) useStore.getState().setAnswers(again);
});

function commitNavigation(main: () => void, surface: () => void): void {
  pendingNavigation = surface;
  main();
  const commit = pendingNavigation;
  if (!commit) return;
  pendingNavigation = null;
  commit();
}





export function standsOverProjectChat(s: Pick<State, 'agent' | 'collapsed' | 'projects'>, seatId: string): boolean {
  if (seatId === s.agent) return false;
  const chat = projectChatStanding(s.agent, s.collapsed);
  return chat !== null && s.projects.some((p) => p.id === chat.projectId && p.agents.some((a) => a.id === seatId));
}

export function showNoteSeat(agentId: string): void {
  showAgent(agentId);
}

/** A regular stage seat, retaining the current selection when possible. */
function regularStageSeat(s: State) {
  const seats = flatten(s.projects).filter(({ p, a }) => !p.archived && !a.archived && !isAssistantSeat(p, a, s.laneMap));
  return seats.find(({ a }) => a.id === s.agent) ?? seats[0] ?? null;
}

 
export function openAssistantChat(agentId: string): boolean {
  const s = useStore.getState();
  const assistant = assistantSeatFor(s, agentId);
  if (assistant === null) return false;
  const selected = flatten(s.projects).find(({ a }) => a.id === s.agent);
  if (selected && isAssistantSeat(selected.p, selected.a, s.laneMap)) {
    const regular = regularStageSeat(s);
    const proj = regular?.p.id ?? s.proj;
    const agent = regular?.a.id ?? '';
    commitNavigation(
      () => useStore.setState({ proj, agent, assistantChatAgent: assistant.seat.id }),
      () => useSurfaceStore.getState().setSurface({ kind: 'agent', projectId: proj, agentId: agent }),
    );
  } else {
    useStore.setState({ assistantChatAgent: assistant.seat.id });
  }
  return true;
}

export function closeAssistantChat(): void {
  const s = useStore.getState();
  useStore.setState({ assistantChatAgent: null });
  /* HER INBOX GIVES THE COLUMN BACK: her press put her inbox in the column (rail/EstateRail), as the inbox folds page's
   * `pressAssistant` does, so when her chat closes, the column returns to the lane in front, whose chat is on the right again:
   * what the column shows always follows what is chosen on the left. */
  if (s.answersLane === null || !isAssistantLane(s.answersLane.lane)) return;
  const front = flatten(s.projects).find(({ a }) => a.id === s.agent);
  if (front && !isAssistantSeat(front.p, front.a, s.laneMap)) s.setAnswersLane({ host: projectHost(front.p), lane: front.a.workspace });
}



export function yieldAssistantCover(): void {
  if (useStore.getState().assistantChatAgent != null) closeAssistantChat();
}

/** Show one seat and commit its project and surface together, preserving every project fold. */
export function showAgent(agentId: string): void {
  if (openAssistantChat(agentId)) return;
  const owner = useStore.getState().projects.find((p) => p.agents.some((a) => a.id === agentId));
  if (!owner) return;
  const next: ProjectSurfaceSelection = { kind: 'agent', projectId: owner.id, agentId };
  commitNavigation(
    () => useStore.setState((s) => ({ ...selectAgentPatch(s, agentId), assistantChatAgent: null })),
    () => useSurfaceStore.getState().setSurface(next),
  );
}

/**
 * A NOTE FROM ANOTHER LANE TAKES THE RAIL TO ITS LANE (the stage prototype, changes d and e, lib/stageProto;
 * components/terminal/InboxScope): the rail selects the note's lane and the stage shows it, while the list stays on
 * All lanes. The store's `openNoteOnStage` does this first for every door but a note's own row; the row opens its note
 * under itself and never reaches that act, so it calls this (ship BT, 19 Oct 2026, journey J7: a note pressed under
 * All lanes left the rail and the stage on the lane before). Nothing happens with both changes off, for a note of the
 * lane in front, or for a lane the estate holds no seat for.
 */
export function followNoteLane(of: { host: string; lane: string }): void {
  const s = useStore.getState();
  if (!s.stageProto.inboxThisLane && !s.stageProto.openOnStage) return;
  const seat = seatForAddress(s.projects, { host: of.host, lane: of.lane });
  if (seat !== null && assistantSeatFor(s, seat.id) === null && seat.id !== s.agent) showNoteSeat(seat.id);
}



let laneOnScreen: string | null = null;



let laneLeaveHook: (() => void) | null = null;

/** One write to a browser's saved places, as a window that does not write estate.json hands it to main. */
export type SavedPlacesWrite =
  | { op: 'save'; view: string; place: SavedPlace }
  | { op: 'remove'; view: string; address: string };

/* THE SAVED PLACES RELAY (browser build C, step 2, 25 Oct 2026): a browser page's own window reads estate.json and never
 * writes it, so its two writers of the saved places hand each write to main (lib/browserSavedRelay), which writes it
 * through these same writers and sends the browser's new list back. Null, as in main, writes here. */
let savedPlacesRelay: ((write: SavedPlacesWrite) => void) | null = null;

/** lib/browserSavedRelay's hand to main, set only in a browser page's own window. Null takes it away. */
export function setSavedPlacesRelay(relay: ((write: SavedPlacesWrite) => void) | null): void {
  savedPlacesRelay = relay;
}

/** lib/webTab's act that hides every view on screen, run whenever the lane on screen changes. Null takes it away. */
export function setLaneLeaveHook(hook: (() => void) | null): void {
  laneLeaveHook = hook;
}



function projectOfSeat(agentId: string): string | null {
  return useStore.getState().projects.find((p) => p.agents.some((a) => a.id === agentId))?.id ?? null;
}

/** The project in front now: the lane on screen's own, else the surface's. */
function projectInFront(shown: string | null): string | null {
  if (shown !== null) return projectOfSeat(shown);
  return useSurfaceStore.getState().surface.projectId ?? null;
}

function noteLaneOnScreen(): void {
  const agent = useStore.getState().agent;
  const shown = agent !== '' && useSurfaceStore.getState().surface.kind === 'agent' ? agent : null;
  if (shown === laneOnScreen) return;
  const left = laneOnScreen;
  laneOnScreen = shown;
  if (left !== null) {
    const was = projectOfSeat(left);
    const now = projectInFront(shown);
    const anotherProject = was !== null && now !== null && was !== now;
    if (!anotherProject) {
      stageLeave(left);
      /* A note open in the chat he left goes with it: the lane opens on its chat when he comes back (lib/chatNote). */
      takeNoteOutOfChat(left);
    }
    laneLeaveHook?.();
  }
}

noteLaneOnScreen();
useStore.subscribe((state, previous) => { if (state.agent !== previous.agent) noteLaneOnScreen(); });



setFaceFormer(formerlyOf(useStore.getState().laneAdopt));
useStore.subscribe((state, previous) => {
  if (state.laneAdopt !== previous.laneAdopt) setFaceFormer(formerlyOf(state.laneAdopt));
});
/* A ROW UNDER A FORMER LANE NAME IS RE-POINTED ONCE (16 Nov 2026): checked at load, whenever the names table changes
 * and whenever the rail's seats change; a pass that finds nothing writes nothing, so it settles after one rewrite. */
const followFormer = (): void => { try { useStore.getState().followFormerLaneNames(); } catch { /* the rail stays as it was */ } };
followFormer();
onLaneNamesChange(followFormer);
useStore.subscribe((state, previous) => { if (state.projects !== previous.projects) followFormer(); });
useSurfaceStore.subscribe((state, previous) => {
  if (state.surface.kind !== previous.surface.kind) noteLaneOnScreen();
});

/**
 * EVERY LANE OPENS ON ITS CHAT AT LAUNCH (lib/chatView `sessionsOnChat`, 15 Oct 2026). No page stands in front of any
 * lane's chat: a held tab in front gives way to the lane's own tab, and a piece on a lane's stage (none survives a
 * restart, lib/laneStage; one an early door put up) folds as a lane he leaves does (`stageLeave`), held and one press
 * away. lib/persist runs this once, right after the boot read.
 */
export function openEveryLaneOnChat(): void {
  const s = useStore.getState();
  const sessions = sessionsOnChat(s.sessions);
  if (sessions !== s.sessions) useStore.setState({ sessions });
  for (const id of Object.keys(sessions)) if (stagePiece(id) !== null || stageBlank(id)) stageLeave(id);
}

/** Show one project surface without changing the selected seat. */
export function showSurface(projectId: string, kind: ProjectSurfaceKind): void {
  if (kind === 'agent') {
    returnToAgent(projectId);
    return;
  }
  const next = selectionFor(kind, projectId, useStore.getState().agent);
  commitNavigation(
    () => useStore.setState({ proj: projectId }),
    () => useSurfaceStore.getState().setSurface(next),
  );
}

/** Return a project to its live, remembered, or first seat in that order. */
export function returnToAgent(projectId: string): void {
  const main = useStore.getState();
  const project = main.projects.find((p) => p.id === projectId);
  if (!project) return;
  const remembered = useSurfaceStore.getState().lastAgentByProject[projectId];
  const agentId = project.agents.some((a) => a.id === main.agent)
    ? main.agent
    : (project.agents.some((a) => a.id === remembered) ? remembered : project.agents[0]?.id);
  if (!agentId) return;
  showAgent(agentId);
}

/** Restore the main selection and the remembered project surface together. */
export function restoreNavigation(
  byProject: Record<string, ProjectSurfaceKind>,
  proj: string,
  agent: string,
): void {
  const assistant = assistantSeatFor(useStore.getState(), agent);
  if (assistant !== null) {
    const regular = regularStageSeat(useStore.getState());
    proj = regular?.p.id ?? proj;
    agent = regular?.a.id ?? '';
  }
  const kept: Record<string, ProjectSurfaceKind> = {};
  for (const [id, kind] of Object.entries(byProject)) if (isRestorableSurface(kind)) kept[id] = kind;
  const kind = kept[proj] ?? 'agent';
  commitNavigation(
    () => useStore.setState({ proj, agent, assistantChatAgent: assistant?.seat.id ?? null }),
    () => useSurfaceStore.setState({
      surfaceByProject: kept,
      surface: selectionFor(kind, proj, agent),
      lastAgentByProject: agent ? { [proj]: agent } : {},
    }),
  );
}
function syncAttentionSnapshot(state: State): void {
  const assistant = state.assistantChatAgent == null ? null : assistantSeatFor(state, state.assistantChatAgent);
  const changed = refreshAttentionSnapshot(
    state.projects,
    state.sessions,
    state.attentionFeed,
    undefined, undefined, { map: state.laneMap, openHost: assistant ? hostKey(assistant.project) : null },
  );
  if (!changed) return;
  useStore.setState({ attentionVersion: useStore.getState().attentionVersion + 1 });
}

refreshAttentionSnapshot(
  useStore.getState().projects,
  useStore.getState().sessions,
  useStore.getState().attentionFeed,
);

useStore.subscribe((state, previous) => {
  if (state.projects === previous.projects
    && state.sessions === previous.sessions
    && state.attentionFeed === previous.attentionFeed
    && state.assistantChatAgent === previous.assistantChatAgent
    && state.laneMap === previous.laneMap) return;
  scanRefreshPending = false;
  syncAttentionSnapshot(state);
});

/* A SCAN THAT DID NOT CHANGE WHO IS ASKING REFRESHES THE SNAPSHOT ONCE A FRAME. About 36 hidden scans a second each rebuilt the whole snapshot, and
 * the snapshot's freshness bit (a scan read inside the refresh window) is judged when the refresh runs, so a refresh a
 * frame later still reads it right. A store write refreshes at once and takes any pending scan refresh with it. */
let scanRefreshPending = false;
let scanRefreshedAt = 0;
/* A timer one frame long, not requestAnimationFrame: a hidden window runs no frames, and the pane code counts its own.
 * The first scan after a quiet frame refreshes at once; only a scan that follows within the frame waits for the trailing
 * refresh, so a quiet lane never holds a timer. */
const SCAN_REFRESH_MS = 16;

let scanRefreshTimer: ReturnType<typeof setTimeout> | null = null;

function refreshFromScan(): void {
  if (scanRefreshTimer !== null) { clearTimeout(scanRefreshTimer); scanRefreshTimer = null; }
  scanRefreshPending = false;
  scanRefreshedAt = Date.now();
  syncAttentionSnapshot(useStore.getState());
}

function flushScanRefresh(): void {
  scanRefreshTimer = null;
  if (scanRefreshPending) refreshFromScan();
}

/* THE SPENT ACCOUNTS MOVED (lib/accountTrouble; the top bar's meter read, ask 7e7c2e): a lane on an account that just
 * ran out, or just came back, is re-read at once, so its dot and the stage's one slim line follow the meter. */

onPaneScanChange((urgent) => {
  /* A pane that started or stopped asking refreshes at once: a question reaches the rail without waiting a frame. */
  if (urgent !== false || Date.now() - scanRefreshedAt >= SCAN_REFRESH_MS) {
    refreshFromScan();
    return;
  }
  if (scanRefreshPending) return;
  scanRefreshPending = true;
  scanRefreshTimer = setTimeout(flushScanRefresh, SCAN_REFRESH_MS);
});

/* ==========================================================================
 * THE SNOOZE TIMER
 * ==========================================================================
 *
 * ONE TIMER, armed for the next return and re-armed whenever the snoozes or the
 * clock move. When it fires the clock moves to now and the note is back. A
 * browser timer cannot wait longer than about 24.8 days, so a far return is
 * reached in steps. A Mac that slept through the timer is caught by the answers
 * sweep, which asks `wakeSnoozes` after every reading. */
const SNOOZE_TIMER_MAX = 2_147_000_000;
let snoozeTimer: ReturnType<typeof setTimeout> | null = null;

function armSnoozeTimer(state: State): void {
  if (snoozeTimer !== null) { clearTimeout(snoozeTimer); snoozeTimer = null; }
  const snoozeNext = nextReturn(state.answerSnoozes, state.snoozeClock);
  const quietNext = nextQuietEnd(state.lanesQuiet, state.snoozeClock);
  const next = snoozeNext === null ? quietNext : quietNext === null ? snoozeNext : Math.min(snoozeNext, quietNext);
  if (next === null) return;
  const wait = Math.min(SNOOZE_TIMER_MAX, Math.max(0, next - Date.now()));
  snoozeTimer = setTimeout(() => {
    snoozeTimer = null;
    const before = useStore.getState().snoozeClock;
    useStore.getState().wakeSnoozes();
    /* A step short of a far return moves nothing, so arm again from here. */
    if (useStore.getState().snoozeClock === before) armSnoozeTimer(useStore.getState());
  }, wait);
}

useStore.subscribe((state, previous) => {
  if (state.answerSnoozes === previous.answerSnoozes && state.snoozeClock === previous.snoozeClock
    && state.lanesQuiet === previous.lanesQuiet) return;
  armSnoozeTimer(state);
});

/* A SNOOZE WHOSE NOTE IS FINISHED OR REFILED IS SPENT, and a fresh reading takes
 * it off, on `pruneFaults`' own terms: only a READING prunes, and only a snooze
 * whose answer that reading carries, because a note the listing no longer
 * holds proves nothing about it. The same map back when nothing is dropped. */
function pruneSnoozes(snoozes: AnswerSnoozes, next: AnswersFetch, marks: AnswerMarks): AnswerSnoozes {
  if (Object.keys(snoozes).length === 0 || next.kind !== 'read') return snoozes;
  const rows = feedRows(next);
  const struck = struckAnswers(rows);
  let out: AnswerSnoozes | null = null;
  for (const group of answerGroups(rows)) {
    if (!Object.prototype.hasOwnProperty.call(snoozes, group.key)) continue;
    const spent = groupFinished(marks, group, struck) || snoozeOf(snoozes, group, 0) === null;
    if (!spent) continue;
    out ??= { ...snoozes };
    delete out[group.key];
  }
  return out ?? snoozes;
}
