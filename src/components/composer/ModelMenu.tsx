import { usePointerProof } from '../../lib/pointerProof';



import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent,
} from 'react';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { EFFORT_SAVED_TIP } from '../../lib/laneConfigDir';
import { effortClosedReason } from '../../lib/effortSupport';
import { readClaudeModel, sameClaudeModel } from '../../lib/modelName';
import { seenModelVersion } from '../../lib/seenModels';
import { catalogModels, hostTakesModelIds, useModelCatalog, type CatalogModel, type ModelCatalogState } from '../../lib/modelCatalog';
import { lanePinWord, MODEL_ID_SWITCH_MISSING_FOR } from '../../lib/lanePins';
import { readingNamesPick } from '../../lib/modelPickEnd';
import { SESSION_ONLY_EFFORTS } from '../../lib/modelCommand';
import Glyph from './Glyph';
import { DrawnMark, modelFamilyOf, modelVersionOf } from './picker-looks/ModelMark';
import pl from './picker-looks/PickerIdentity.module.css';
import { modelEffortWord } from './StatusStrip';
import css from './ComposerDock.module.css';
import EffortLook from './picker-looks/EffortLook';
import { effortModelLabel } from './picker-looks/modelLabel';

function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** Which surface is rendering the menu. The drawing is one; the sentences
 *  that describe what a pick DOES differ, because the acts differ. */
export type ModelMenuSurface = 'dock' | 'chat';

/** One model as the menu draws it. The table is the page's, transcribed. */
interface MenuModel {
  id: string;
  /** The exact model id sent to the provider. Display copy never supplies it. */
  wire: string;
  name: string;
  note: string;
  glyph: 'fable' | 'opus' | 'model' | 'codex';
  

  console?: string;
  /** The model's full name for a sentence about the row, where the drawn name
   *  may not carry digits. Set only where the wire names one version: a
   *  family alias's version moves under it, so its tip says the family. */
  spoken?: string;
  

  short?: string;
}

/* The page's own glyph words are star / chevrons / bars / brackets; the app's
 * Glyph table already carries the same four drawings as fable / opus / model /
 * codex, so the rows name Glyph's ids rather than duplicating the shapes. */


export const CLAUDE_MENU_MODELS: readonly MenuModel[] = [
  {
    id: 'opus-5-5', wire: 'claude-opus-5-5', name: 'Opus', console: 'opus 5.5', spoken: 'Opus 5.5',
    note: 'The standard for everything', short: 'Standard', glyph: 'opus',
  },
  {
    id: 'fable-5', wire: 'fable', name: 'Fable', console: 'fable', note: 'For your toughest challenges',
    short: 'Hardest work', glyph: 'fable',
  },
  {
    id: 'sonnet-5', wire: 'sonnet', name: 'Sonnet', console: 'sonnet 5.5', note: 'Most efficient for everyday tasks',
    short: 'Everyday', glyph: 'model',
  },
  {
    id: 'haiku-4-5', wire: 'haiku', name: 'Haiku', console: 'haiku 5.5', note: 'Fastest for quick answers',
    short: 'Fastest', glyph: 'model',
  },
];



/** One rung of an effort ladder. `note` is the CLI's own caption for the
 *  rung where that CLI prints one: the Claude ladder carries two (Max and
 *  Ultracode), and the Codex picker prints captions on none of its rows, so
 *  every Codex rung leaves it unset. */
interface CodexLevel { id: string; word: string; isDefault?: boolean; note?: string; hint?: string }

/** One stop on the effort slider, whichever ladder it comes from. `note` is
 *  the vendor's own caption and rides the stop's tip; `hint` is the one short
 *  line the panel draws under the slider while that stop is selected. */
interface EffortStop { id: string; word?: string; isDefault?: boolean; note?: string; hint?: string }
export interface CodexMenuModel {
  id: string;
  /** The exact model id sent to Codex. */
  wire: string;
  /** The model word read back from the Codex statusline. */
  console: string;
  /** The label the picker draws. It carries no wire meaning. */
  name: string;
  note: string;
  digit: string;
  levels: readonly CodexLevel[];
}



const CODEX_LEVEL_ROWS: Record<string, CodexLevel> = Object.fromEntries(
  ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
    .map((word) => [word, { id: modelEffortWord(word), word }]),
);

const codexLadder = (fallback: string, words: readonly string[]): readonly CodexLevel[] =>
  words.map((w) => ({ ...CODEX_LEVEL_ROWS[w], isDefault: w === fallback }));

/** The four-level ladder every non-5.6 model takes: low through xhigh. */
const CODEX_FOUR = ['low', 'medium', 'high', 'xhigh'] as const;
const CODEX_SIX = [...CODEX_FOUR, 'max', 'ultra'] as const;

export const CODEX_MENU_MODELS: readonly CodexMenuModel[] = [
  { id: 'gpt-5-6-sol', wire: 'gpt-5.6-sol', console: 'gpt-5.6-sol', name: 'GPT-5.6-Sol', note: 'Latest frontier agentic coding model.',
    digit: '1', levels: codexLadder('low', CODEX_SIX) },
  { id: 'gpt-5-6-terra', wire: 'gpt-5.6-terra', console: 'gpt-5.6-terra', name: 'GPT-5.6-Terra',
    note: 'Balanced agentic coding model for everyday work.',
    digit: '2', levels: codexLadder('medium', CODEX_SIX) },
  { id: 'gpt-5-6-luna', wire: 'gpt-5.6-luna', console: 'gpt-5.6-luna', name: 'GPT-5.6-Luna',
    note: 'Fast and affordable agentic coding model.',
    digit: '3', levels: codexLadder('medium', [...CODEX_FOUR, 'max']) },
  { id: 'gpt-5-5', wire: 'gpt-5.5', console: 'gpt-5.5', name: 'GPT-5.5',
    note: 'Frontier model for complex coding, research, and real-world work.',
    digit: '4', levels: codexLadder('medium', CODEX_FOUR) },
  { id: 'gpt-5-4', wire: 'gpt-5.4', console: 'gpt-5.4', name: 'GPT-5.4', note: 'Strong model for everyday coding.',
    digit: '5', levels: codexLadder('medium', CODEX_FOUR) },
  { id: 'gpt-5-4-mini', wire: 'gpt-5.4-mini', console: 'gpt-5.4-mini', name: 'GPT-5.4-Mini',
    note: 'Small, fast, and cost-efficient model for simpler coding tasks.',
    digit: '6', levels: codexLadder('medium', CODEX_FOUR) },
  { id: 'gpt-5-3-codex-spark', wire: 'gpt-5.3-codex-spark', console: 'gpt-5.3-codex-spark', name: 'gpt-5.3-codex-spark',
    note: 'Ultra-fast coding model.',
    digit: '7', levels: codexLadder('high', CODEX_FOUR) },
];

/** The row's wire id resolved against the picker table, or null for an id the picker does not list, which is a relay
 *  and never a guess. */
export const codexMenuModel = (word: string | null): CodexMenuModel | null => {
  const slug = (word ?? '').trim().toLowerCase();
  if (slug === '') return null;
  return CODEX_MENU_MODELS.find((m) => m.console === slug || m.wire === slug) ?? null;
};



export const modelPickName = (word: string): string => {
  const slug = word.trim().toLowerCase();
  const claude = CLAUDE_MENU_MODELS.find((m) => m.wire === slug || m.id === slug);
  if (claude) return claude.name;
  const codex = codexMenuModel(slug);
  if (codex) return codex.name;
  return slug.charAt(0).toUpperCase() + slug.slice(1);
};





export const CLAUDE_EFFORTS: readonly EffortStop[] = [
  { id: modelEffortWord('low'), word: 'low' }, { id: modelEffortWord('medium'), word: 'medium' },
  { id: modelEffortWord('high'), word: 'high', isDefault: true },
  { id: modelEffortWord('xhigh'), word: 'xhigh' },
  { id: modelEffortWord('max'), word: 'max',
    note: 'May use excessive tokens resulting in long response times or '
      + 'overthinking. Use sparingly for the hardest tasks.',
    hint: 'Heavy on tokens. Keep it for the hardest tasks.' },
  { id: modelEffortWord('ultracode'), word: 'ultracode',
    note: 'Extra High, plus workflows.', hint: 'Extra High, plus workflows.' },
];




/** THE CHAT THREAD'S LADDER IS THE SAME ONE MINUS ULTRACODE, and that is the
 *  only row on which the two surfaces differ.
 *
 *  A LANE'S PICK IS A COMMAND TYPED AT A RUNNING CLI; a chat thread's pick is
 *  a FIELD ON A BINDING that the seat adapter turns into a launch flag. The
 *  CLI's own `--effort <level>` takes five words and neither of the two this
 *  round added: `claude --help` on 2.1.241 reads "(low, medium, high, xhigh,
 *  max)", which is the same list SeatAdapter's SEAT_EFFORT_LEVELS carries and
 *  advertises as a capability. Ultracode is not a launch level at all, it is
 *  a running session's mode, and the binary says so itself: "interactive
 *  toggles never persist it".
 *
 *  So the rung is not drawn where it could not be honoured, rather than drawn
 *  and refused. A rung that always refuses is the dead control this menu
 *  already learned once. The typed grammar agrees from the other side:
 *  `chatModelCommand` refuses `ultracode` on a thread in its own sentence. */
export const CHAT_EFFORTS = CLAUDE_EFFORTS.filter((e) => e.word !== 'ultracode');

/** The word the Effort head draws for a relayed level: the ladder row's own
 *  name where a row carries that vendor word, else the band's own word for it
 *  (`modelEffortWord`), so a level the ladder does not list (ultracode on a
 *  thread, minimal, auto) is shown in the band's spelling and never mapped
 *  onto a row it is not. */
function effortRowName(
  effort: string,
  ladder: readonly { id: string; word?: string }[],
): string {
  const row = ladder.find((e) => e.word === effort);
  return row ? row.id : modelEffortWord(effort);
}



export function useEscapeCloses(onClose: () => void): void {
  useEffect(() => armEscapeLayer(() => onClose()), [onClose]);
}



/** The empty list a surface with no lane work passes, by default: one constant, so the default never reads as a
 *  new list on every render. */

/** The most rows a single number key can reach. Ten would need a two key
 *  press this menu does not have, and no family draws that many rows. */
const MENU_DIGITS = 9;

/** Is this wire a bare family alias, which names no version of its own? (`fable` is; `claude-opus-5-5` is not.) */
function aliasWire(wire: string): boolean {
  const read = readClaudeModel(wire);
  return read !== null && read.version === null;
}



export interface CatalogMenuRow {
  id: string;
  wire: string;
  name: string;
  note: string;
  glyph: 'model';
  console: string;
  spoken?: string;
  short?: string;
  /** The sentence a pick earns on a host that cannot switch a lane to it, or null when it can. */
  refusal: string | null;
}

/** The version an alias row draws on this host for a lane reading, as the row itself draws it. */
function aliasRowVersion(row: MenuModel, currentModel: string | null, host: string): string | null {
  const family = modelFamilyOf(row.name);
  if (family === null) return null;
  const reading = readClaudeModel(currentModel);
  return (reading !== null && reading.family === family ? reading.version : null)
    ?? seenModelVersion(family, host)
    ?? modelVersionOf(row.console);
}

/** The host's listed models no ruled row covers, as menu rows, in the list's order. Empty with no readable list. */
export function catalogMenuRows(
  state: ModelCatalogState | undefined, host: string, currentModel: string | null,
): CatalogMenuRow[] {
  if (state === undefined || state.kind !== 'found') return [];
  const listed = catalogModels(host, state).filter((m): m is CatalogModel & { id: string } => m.listed && m.id !== null);
  const covered = (m: CatalogModel & { id: string }): boolean => CLAUDE_MENU_MODELS.some((row) => {
    if (!aliasWire(row.wire)) return row.wire === m.id;
    if (readClaudeModel(row.wire)?.family !== m.family) return false;
    const drawn = aliasRowVersion(row, currentModel, host);
    return drawn !== null
      ? drawn === m.version
      : listed.filter((other) => other.family === m.family).length === 1;
  });
  const takesIds = hostTakesModelIds(host);
  return listed.filter((m) => !covered(m)).map((m) => {
    const drawn = modelFamilyOf(m.family) !== null && m.version !== null;
    const name = drawn ? `${m.family.charAt(0).toUpperCase()}${m.family.slice(1)}` : m.name;
    const switchable = takesIds || lanePinWord(m.id) !== null;
    return {
      id: `catalog-${m.id}`, wire: m.id, name, glyph: 'model' as const,
      console: m.name.toLowerCase(),
      ...(drawn ? { spoken: m.name } : null),
      note: `${m.name}, from this server's model list`,
      refusal: switchable ? null : MODEL_ID_SWITCH_MISSING_FOR(m.name),
    };
  });
}

export default function ModelMenu(
  { surface, family, currentModel, currentEffort, modelBlock, effortBlock, onPick, onPickEffort,
    onClose, tip, host = '' }: {
    /** Who is rendering: the drawing is one, the sentences about what a
     *  pick does are the surface's own (see the file header). */
    surface: ModelMenuSurface;
    family: 'claude' | 'codex';
    /** The band's relayed model word, verbatim, or null when the row had none. */
    currentModel: string | null;
    /** The canonical effort the row relayed beside the model, or null: no row
     *  prints one until the estate half lands, and the control says so
     *  honestly rather than marking a guess. */
    currentEffort: string | null;
    

    modelBlock: string | null;
    /** Why an EFFORT pick cannot run right now, or null when it can. */
    effortBlock: string | null;
    /** The exact wire id a pick hands back. The DOCK resolves it to the
     *  family's own channel, so the menu never carries write knowledge of its
     *  own. */
    /** A model row's pick. A surface whose rows are blocked (`modelBlock`) passes none. */
    onPick?: (word: string, pointerProof?: true) => void;
    /** The picked level's vendor word, resolved to the family's own channel
     *  by the dock: `/effort <word>` on a Claude lane, the current model's
     *  picker keys on a Codex one. */
    onPickEffort: (word: string) => void;
    onClose: () => void;
    tip: (text: string | null | undefined) => string | undefined;
    /** The machine this lane runs on, as the dock names it, so an alias row's number is one a lane on THAT machine
     *  printed (lib/seenModels). A surface with no lane passes nothing and reads the app's own machine. */
    host?: string;
  },
): JSX.Element {
  const pointer = usePointerProof();
  const canPickModel = modelBlock === null;
  

  const pickRow = (wire: string, proof?: true): void => {
    onPick?.(wire, proof);
  };
  const canPickEffort = effortBlock === null;
  /* AND WHETHER THE MODEL ITSELF TAKES A LEVEL, which is a third gate and not
   * a case of the second. `effortBlock` is why a pick cannot RUN right now (no
   * lane, a pane that is not a terminal); this is the road being closed at the
   * far end, by the vendor, for as long as the lane is on that model.
   *
   * IT IS ASKED BEFORE A PRESS because it can be. Until this round the menu
   * drew every rung live on a Haiku lane and refused at the picker, one act
   * too late, with the operator's own dialog left standing (the independent
   * read of 2026-08-26 at this file's line 687). lib/effortSupport carries the
   * measurement and takes the lane's own picker over it, so a model the vendor
   * opens later needs no change here.
   *
   * THE DOCK'S CLAUDE LADDER ONLY, and the two exclusions are readings rather
   * than caution. A CHAT rung is a field on a thread's binding that the seat
   * adapter turns into a launch flag, which is a different act against a
   * different surface and nobody has measured that gate; a CODEX rung is a row
   * in that TUI's own picker, whose effort levels are per model already. A
   * rung closed on either would be this app guessing. */
  const effortClosed = surface === 'dock' && family === 'claude'
    ? effortClosedReason(currentModel)
    : null;
  /* ONE LAYER NOW. The flyout was the top layer while it stood, so Escape
   * peeled it first; with effort inside the one panel, the first press closes
   * the menu. */
  useEscapeCloses(useCallback(() => { onClose(); }, [onClose]));
  /* The stop a drag is resting on, or null when no drag is in flight. A drag
   * PREVIEWS: the thumb and the hint follow the pointer, and only the release
   * picks, so sweeping across the track never sends five picks. The ref is the
   * handlers' copy, read by pointer events that land before a re-render. */
  const [dragStop, setDragStop] = useState<number | null>(null);
  const dragging = useRef<number | null>(null);
  

  const withNote = (note: string, act: string): string => `${note.replace(/[.!?]$/, '')}. ${act}`;
  /* THE CUT STONES (picker-looks/ModelMark, ask-20261020-inbox-3633f2): a Claude row draws its own stone and its
   * version, read off the row's `spoken` or `console` words. Codex rows keep the brackets glyph. */
  const hostCatalog = useModelCatalog((state) => state.hosts[host]);
  const listedRows = family === 'claude' && surface === 'dock' ? catalogMenuRows(hostCatalog, host, currentModel) : [];
  const rows = family === 'codex'
    ? CODEX_MENU_MODELS.map((m) => ({
      id: m.id, name: m.name, note: m.note, glyph: 'codex' as const,
      short: undefined as string | undefined,
      said: m.name,
      console: m.console,
      wire: m.wire,
      pickTip: withNote(m.note, surface === 'chat'
        ? `Sets ${m.name} as this thread's model for its next turn.`
        : 'Model changes by command are not available for this lane.'),
    }))
    : CLAUDE_MENU_MODELS.map((m) => ({
      ...m,
      said: m.spoken ?? m.name,
      pickTip: withNote(m.note, surface === 'chat'
        ? `Sets ${m.spoken ?? m.name} as this thread's model for its next turn. The band shows it at once.`
        : `Pins ${m.spoken ?? m.name} for this lane and restarts it.`),
    })).concat(listedRows.map((m) => ({
      ...m,
      said: m.spoken ?? m.name,
      pickTip: withNote(m.note, m.refusal ?? `Pins ${m.spoken ?? m.name} for this lane and restarts it.`),
    })));
  

  const digits = useRef({ rows, canPickModel, pickRow });
  digits.current = { rows, canPickModel, pickRow };
  /* ENTER BELONGS TO NOBODY while this picker is open. The lane's terminal
   * sits behind the dialog and its capture path can otherwise submit Enter
   * before the dialog's own target sees it. Window capture is the first DOM
   * gate; it consumes Enter completely. The CLI selection path remains `s`,
   * in lib/modelPick, and this listener sends no replacement key. */
  useEffect(() => {
    const consumeEnter = (event: KeyboardEvent): void => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', consumeEnter, true);
    return () => window.removeEventListener('keydown', consumeEnter, true);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      /* An editable region, and anything nested inside one: the property is
       * asked first and the attribute walk second, because a key landing on a
       * child node of an editable is still the operator typing. */
      if (target?.isContentEditable) return;
      if (target?.closest?.('[contenteditable=""], [contenteditable="true"]')) return;
      const { rows: live, canPickModel: allowed, pickRow: pick } = digits.current;
      const n = Number(event.key);
      if (!Number.isInteger(n) || n < 1 || n > Math.min(live.length, MENU_DIGITS)) return;
      /* The key was this menu's whether or not the pick can run, so it never
       * falls through to another layer. A refused press changes nothing, and
       * the reason is already standing on the menu (item 5). */
      event.preventDefault();
      if (allowed) pick(live[n - 1].wire);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* THE CODEX LADDER IS PER MODEL: the slider offers the current model's own
   * levels, because those are the rows its picker will actually show. A row
   * naming no listed model leaves the ladder empty and the panel says why. */
  const codexHere = family === 'codex' ? codexMenuModel(currentModel) : null;
  /* The ladder this surface can honour: the Codex model's own, the chat
   * thread's five, or the lane's six. See CHAT_EFFORTS for the one row that
   * separates the last two and the measurement behind it. */
  const efforts: readonly EffortStop[] = family === 'codex'
    ? codexHere?.levels ?? []
    : surface === 'chat' ? CHAT_EFFORTS : CLAUDE_EFFORTS;

  /* ---- ULTRACODE IS A MODE BESIDE THE SLIDER, NOT ITS LAST STOP ----
   *
   * The slider's order is a claim: each stop spends more than the one before.
   * Ultracode would break it. The vendor's own caption is `xhigh + workflows`
   * and the binary resolves it to xhigh (the statusline relays `x-hi` for it),
   * so it spends Extra High and adds dynamic workflows; drawn after Max it
   * would say it spends more than Max, which is false. It is a running
   * session's mode, not a level, so it is a small toggle at the slider's foot,
   * pressed while the lane's composed reading says ultracode. It stays on the
   * lane only: a thread's launch flag cannot carry it (CHAT_EFFORTS). A level
   * picked on the slider leaves the mode, exactly as the CLI's own ladder
   * does when it moves off that rung. */
  const stops = efforts.filter((e) => e.word !== 'ultracode');
  const modeRow = efforts.find((e) => e.word === 'ultracode') ?? null;
  const hereStop = stops.findIndex((e) => e.word !== undefined && e.word === currentEffort);
  const here = hereStop < 0 ? null : hereStop;
  const modeHere = modeRow !== null && currentEffort === 'ultracode';
  const defaultStop = stops.findIndex((e) => e.isDefault);
  /* The stop the slider draws: a drag's preview first, else the relayed
   * level. Nothing when the row relays no level (the absence is named in the
   * head), and nothing while the lane is in Ultracode (the mode is lit). */
  const shown = dragStop ?? here;
  const shownRow = shown === null ? null : stops[shown] ?? null;
  const hint = dragStop === null && modeHere ? modeRow?.hint : shownRow?.hint;

  

  const delivered = canPickEffort;
  const pickable = delivered && effortClosed === null;

  /** One pick, the act. Every road on the slider ends here. */
  const pickStop = (index: number): void => {
    const stop = stops[index];
    if (!pickable || !stop?.word) return;
    onPickEffort(stop.word);
  };

  /* THE POINTER'S STOP is the column under it: the track and the labels share
   * one grid of equal columns, so the stop nearest a point is the column it
   * falls in. */
  const stopAt = (track: HTMLElement, clientX: number): number => {
    const box = track.getBoundingClientRect();
    const at = box.width > 0 ? (clientX - box.left) / box.width : 0;
    return Math.min(stops.length - 1, Math.max(0, Math.floor(at * stops.length)));
  };
  const onTrackDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!pickable || stops.length === 0 || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const at = stopAt(event.currentTarget, event.clientX);
    dragging.current = at;
    setDragStop(at);
  };
  const onTrackMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (dragging.current === null) return;
    const at = stopAt(event.currentTarget, event.clientX);
    if (at === dragging.current) return;
    dragging.current = at;
    setDragStop(at);
  };
  const onTrackUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const at = dragging.current;
    if (at === null) return;
    dragging.current = null;
    setDragStop(null);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    pickStop(at);
  };
  /* A cancelled drag picks nothing: the preview goes and the lane is left
   * where it was. */
  const onTrackCancel = (): void => {
    dragging.current = null;
    setDragStop(null);
  };
  /* THE KEYS, the slider pattern's own: Right and Up one stop up, Left and
   * Down one down, Home the lowest, End the highest. Each key is ONE pick.
   * With no level relayed (or the Ultracode mode on) the walk starts from the
   * resolved level where there is one and the default otherwise, and a key
   * that would land on the level the lane is already on picks nothing. */
  const onTrackKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const n = stops.length;
    if (n === 0) return;
    const resolved = modeHere ? stops.findIndex((e) => e.word === 'xhigh') : -1;
    const from = here ?? (resolved >= 0 ? resolved : Math.max(0, defaultStop));
    let to: number;
    switch (event.key) {
      case 'ArrowRight': case 'ArrowUp': to = Math.min(n - 1, from + 1); break;
      case 'ArrowLeft': case 'ArrowDown': to = Math.max(0, from - 1); break;
      case 'Home': to = 0; break;
      case 'End': to = n - 1; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (to === here) return;
    pickStop(to);
  };

  /* The sentence each stop's tip carries, which is what the old ladder's rows
   * carried, word for word, with the vendor's caption in front where the stop
   * has one. */
  const stopTip = (e: EffortStop): string => {
    if (effortClosed !== null) return effortClosed;
    if (!canPickEffort) return effortBlock ?? 'No lane to pick an effort level on';
    /* THE ULTRACODE PICK CANNOT PROMISE THE BAND WILL FOLLOW THE ROW, and
     * every other level can. Measured: the CLI hands the statusline the
     * RESOLVED level, and ultracode resolves to xhigh, so a lane running it
     * relays `x-hi` and the row can never say the word. What the band follows
     * instead is the lane's own rule, which the TUI badges `ultracode` for as
     * long as the mode is on and the scan already lifts (lib/chrome
     * `composedEffort`). */
    const readsBack = e.word === 'ultracode'
      ? 'The band shows it from the lane\'s own Ultracode rule, because the row '
        + 'can only ever say Extra High for it.'
      : 'The band shows it when the lane\'s statusline does.';
    const caption = e.note ? `${e.note.replace(/[.!?]$/, '')}. ` : '';
    const act = surface === 'chat'
      ? `Sets ${e.id} as this thread's effort for its next turn. The band shows it at once.`
      : family === 'codex'
        ? `Presses ${codexHere?.name ?? 'the current model'}'s own row in the `
          + `lane's /model picker, then its ${e.id} row, by their digits. `
          + 'The band shows the level when the lane\'s statusline does.'
        : `Presses ${e.id} on the lane's own picker, which types nothing into `
          + 'your composer and leaves a parked draft alone. '
          + (SESSION_ONLY_EFFORTS.has(e.word ?? '')
            ? 'This level lasts for this session only. '
            : `${EFFORT_SAVED_TIP} `)
          + readsBack;
    return caption + act + (currentEffort === null
      ? ' No level wears the mark yet, because the lane\'s row prints none.'
      : '');
  };

  const headTip = surface === 'chat'
    ? (currentEffort
      ? 'Effort is a property of the model, and it is a spend. The level '
        + 'shown is the one this thread sends with its next turn.'
      : 'Effort is a property of the model, and it is a spend. No level is '
        + 'picked for this thread, so the seat\'s own default applies.')
    : currentEffort
    ? 'Effort is a property of the model, and it is a spend. The level '
      + 'shown is the one the lane\'s own row relays.'
    : family === 'codex' && codexHere === null
      ? 'Effort is a property of the model, and it is a spend. The lane\'s '
        + 'row names no model the Codex picker lists, so there is no ladder '
        + 'to offer and nothing to mark.'
      : 'Effort is a property of the model, and it is a spend. The lane\'s '
        + 'row prints no effort yet, so no level is marked; picking still '
        + 'works and sends the level to the lane itself.';
  /* The absence, in the app's named absence grammar, and the chat's own:
   * with no level picked on a thread, the seat's default applies. */
  const absence = surface === 'chat' ? 'SEAT DEFAULT' : 'NO LEVEL ON THIS ROW';
  const valueText = modeHere && modeRow
    ? `${modeRow.id}, ${modeRow.hint ?? ''}`.replace(/,\s*$/, '')
    : shownRow ? shownRow.id : absence.charAt(0) + absence.slice(1).toLowerCase();
  return (
    <div className={css.modelWrap} data-dock-menu="model">
      <div role="dialog" aria-label="Model" className={css.menuPanel}>
        <div className={css.menuHead}>
          <span className={`mono ${css.menuTitle}`}>Model</span>
          <button
            type="button"
            className={`${css.taskClose} hit-target`}
            aria-label="Close model"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        {
}
        {modelBlock ? (
          <div className={css.menuBlock} data-menu-block="model">{modelBlock}</div>
        ) : null}
        <div className={css.menuList}>
          {rows.map((m) => {
            

            const hereModel = (currentModel ?? '').trim().toLowerCase();
            const isHere = hereModel !== '' && (family === 'claude'
              ? ('refusal' in m ? readingNamesPick(currentModel, m.wire, host) : sameClaudeModel(currentModel, m.wire))
              : hereModel === m.console || hereModel === m.wire);
            const markFamily = family === 'claude' ? modelFamilyOf(m.name) : null;
            /* THE NUMBER BESIDE THE NAME. A row whose wire names one version draws that version. A row whose wire is
             * a family alias draws what a session really printed: this lane's own reading when it is on the family,
             * else the newest one a lane on this machine printed, else the row's own console number if it has one. */
            const version = markFamily === null ? null : aliasWire(m.wire)
              ? (isHere ? readClaudeModel(currentModel)?.version ?? null : null)
                ?? seenModelVersion(markFamily, host)
                ?? modelVersionOf(m.console)
              : modelVersionOf('spoken' in m && m.spoken ? m.spoken : m.console);
            return (
              <button
                key={m.id}
                type="button"
                className={cn(css.modelRow, isHere && css.menuRowHere)}
                data-model-row={m.id}
                aria-pressed={isHere}
                disabled={!canPickModel}
                data-tip={tip(!canPickModel
                  ? modelBlock ?? 'No lane to send the model pick to'
                  : m.pickTip)}
                {...pointer.handlers}
                onClick={(event) => {
                  const proof = pointer.consume(event);
                  if (canPickModel) pickRow(m.wire, proof);
                }}
              >
                {markFamily === null ? (
                  <span className={css.modelRowGlyph} aria-hidden="true">
                    <Glyph name={m.glyph} size={14} />
                  </span>
                ) : (
                  <span className={css.modelRowGlyph} aria-hidden="true">
                    <DrawnMark family={markFamily} size={14} lit={isHere} />
                  </span>
                )}
                <span className={css.modelLine}>
                  {markFamily === null || version === null ? (
                    <span className={cn(css.menuRowName, isHere && css.menuRowNameHere)}>{m.name}</span>
                  ) : (
                    <span className={cn(css.menuRowName, isHere && css.menuRowNameHere)}>
                      {`${m.name} `}
                      <span className={cn(pl.version, isHere && pl.versionHere)} data-model-version={version}>{version}</span>
                    </span>
                  )}
                  {m.short ? <span className={css.modelCaption}>{m.short}</span> : null}
                </span>
                <span aria-hidden="true" className={css.menuRowMark}>{isHere ? '✓' : ''}</span>
              </button>
            );
          })}
        </div>

        {/* ---- EFFORT, IN THE SAME PANEL, THE SILK LIGHT SLIDER ----
            The head names the model and its version beside the level the
            row relays (or its absence, in the app's own grammar), the slider
            below it sets one (picker-looks/EffortLook). */}
        <EffortLook
          model={effortModelLabel(family, currentModel, rows)}
          level={currentEffort ? effortRowName(currentEffort, efforts) : null}
          effort={{
            stops, shown, here, dragStop, defaultStop, modeRow, modeHere, hint, pickable, delivered, effortClosed,
            effortBlock, ladderAbsent: family === 'codex' && codexHere === null, headTip, absence, valueText,
            currentEffort, onTrackDown, onTrackMove, onTrackUp, onTrackCancel, onTrackKey, pickStop, stopTip, tip,
            onPickEffort,
          }}
        />
      </div>
    </div>
  );
}
