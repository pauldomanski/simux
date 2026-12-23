

import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store/useStore';
import type { Project } from '../types/estate';
import { LANE_FACE_GLYPHS, SET_GLYPHS } from '../components/avatar/glyphSet';
import { SUBAGENTS_READ_MAX_AGE_MS, type HostSubagentsRead, type LaneAgentNode } from './laneIntel';
import { liveWorkWords } from './laneHelpers';
import { projectHost } from './lanes';
import { subagentProvesWork } from './seatReading';
import type { ProjectLens } from './projectLenses';

/** One helper at work, as the panel draws it. */
export interface ProjectHelper {
  /** Stable across reads: the lane and the item's own id. */
  key: string;
  /** The lane that started it (the project's Lead, in a project of one Lead). */
  lane: string;
  /** Its one plain sentence. */
  words: string;
  /** The lens it serves, or null. */
  lens: string | null;
  /** The glyph the lane named for it, or null. */
  icon: string | null;
  /** When it started, ms since the epoch, or null when no start is on record. */
  since: number | null;
}

/** One helper that ended today with what it found. */
export interface ProjectHelperLanded {
  key: string;
  lane: string;
  /** What it was doing, its own sentence. */
  words: string;
  /** What it found, one plain sentence, as it wrote it. */
  landed: string;
  lens: string | null;
  icon: string | null;
  /** When it ended, ms since the epoch. */
  at: number;
}

/** The plain helper mark, for a helper whose glyph and lens are both unknown: the set's own small orbit. */
export const HELPER_MARK = 'face-system';

/** A glyph by name from the set or the lane drawings, or null for a name neither holds. */
/** ICON WORDS A LEAD WRITES THAT THE SET NAMES OTHERWISE. A Lead names a helper's icon in its own words on the prompt's
 *  first line ("icon: hammer", the steward's hook proof of 17 Nov 2026), and the set holds lane pictures, so the common
 *  tool words are read as the picture nearest them. A word the set holds itself is never rewritten. */
export const ICON_WORDS: Readonly<Record<string, string>> = {
  hammer: 'face-dmux', anvil: 'face-dmux', build: 'face-dmux', builds: 'face-dmux', wrench: 'face-dmux', tools: 'face-dmux',
  search: 'face-scout', find: 'face-scout', research: 'face-scout', read: 'face-scout',
  check: 'face-auditor', checks: 'face-auditor', review: 'face-auditor', audit: 'face-auditor', test: 'face-auditor',
  tests: 'face-auditor',
};

/** The set's own name for an icon word: the word itself when the set holds it, else its entry in {@link ICON_WORDS}. */
export function iconName(name: string | null | undefined): string | null {
  if (typeof name !== 'string' || name.trim() === '') return null;
  if ((SET_GLYPHS[name] ?? LANE_FACE_GLYPHS[name]) !== undefined) return name;
  const word = name.trim().toLowerCase();
  if ((SET_GLYPHS[word] ?? LANE_FACE_GLYPHS[word]) !== undefined) return word;
  const alias = ICON_WORDS[word];
  return alias !== undefined && (SET_GLYPHS[alias] ?? LANE_FACE_GLYPHS[alias]) !== undefined ? alias : null;
}

export function glyphByName(name: string | null | undefined): string | null {
  const resolved = iconName(name);
  return resolved === null ? null : SET_GLYPHS[resolved] ?? LANE_FACE_GLYPHS[resolved] ?? null;
}

/** THE ICON A HELPER WEARS: its own, else its lens's, else the plain helper mark. Returns the glyph's name. */
export function helperGlyph(
  helper: Pick<ProjectHelper, 'icon' | 'lens'>, lenses: readonly Pick<ProjectLens, 'id' | 'icon'>[],
): string {
  const own = iconName(helper.icon);
  if (own !== null) return own;
  const lens = helper.lens === null ? undefined : lenses.find((l) => l.id === helper.lens);
  const lensIcon = lens === undefined ? null : iconName(lens.icon);
  return lensIcon ?? HELPER_MARK;
}

const ms = (s: number | null | undefined): number | null => (
  s === null || s === undefined || !Number.isFinite(s) ? null : s * 1000
);

/** The start of the day `now` falls in, on this Mac's own clock. */
function dayStart(now: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** One line: whitespace folded, trimmed; null for nothing. */
function oneLine(words: string | null | undefined): string | null {
  if (typeof words !== 'string') return null;
  const line = words.replace(/\s+/g, ' ').trim();
  return line === '' ? null : line;
}

/** THE LENS LINE NEVER STANDS AS A HELPER'S WORDS. A Lead names a helper's lens and icon on the first line of its prompt
 *  ("SIMUX lens: week-list; icon: top-search", ~/scratch/dmux/day-20261117/lead-helpers/FIELD.md), and a workflow step
 *  is labelled from the head of its prompt, so until the ledger writer strips that line the label may open with it. */
export function withoutLensLine(label: string | null): string | null {
  if (label === null) return null;
  const rest = label.replace(/^\s*SIMUX lens:\s*[^\s;]+\s*;?\s*(?:icon:\s*[^\s;]+\s*;?)?\s*/i, '');
  return rest === label ? label : (rest.trim() === '' ? null : rest);
}

/**
 * THE PROJECT'S HELPERS, pure: every helper the sweep proves running in these lanes, oldest first, so a new one appears
 * at the foot of the list and nothing he is reading moves; and every helper that ended today with what it found, newest
 * first. Nothing for a sweep that has not answered or has aged past its window.
 */
export function projectHelpersOf(
  read: HostSubagentsRead | undefined, lanes: readonly string[], now: number,
): { live: ProjectHelper[]; landed: ProjectHelperLanded[] } {
  const live: ProjectHelper[] = [];
  const landed: ProjectHelperLanded[] = [];
  if (read === undefined || read.kind !== 'read' || now - read.readAt > SUBAGENTS_READ_MAX_AGE_MS) return { live, landed };
  const today = dayStart(now);
  for (const lane of lanes) {
    const ledger = read.lanes[lane];
    if (ledger === undefined || ledger.kind !== 'items' || ledger.dead !== null) continue;
    /* A HELPER'S OWN HELPERS (the writer's `helpers` list, read as `children`) are helpers of the project too, each
     * drawn on its own row; it wears its parent's lens and icon when it names none. */
    const walk = (items: readonly LaneAgentNode[], at: string, parent: Pick<ProjectHelper, 'lens' | 'icon'> | null): void => {
      items.forEach((item, i) => {
        const key = `${at}:${item.id ?? `at-${i}`}`;
        const lens = item.lens ?? parent?.lens ?? null;
        const icon = item.icon ?? parent?.icon ?? null;
        if (subagentProvesWork(item.proof)) {
          live.push({
            key, lane, words: liveWorkWords('subagent', withoutLensLine(item.label)), lens, icon, since: ms(item.startedAt),
          });
        }
        if (item.children !== undefined && item.children.length > 0) walk(item.children, key, { lens, icon });
      });
    };
    walk(ledger.items, lane, null);
    ledger.dropped.forEach((gone, i) => {
      const result = oneLine(gone.landed);
      const at = ms(gone.at);
      if (result === null || at === null || at < today || at > now + 60_000) return;
      landed.push({
        key: `${lane}:${gone.id ?? `gone-${i}`}`,
        lane,
        words: liveWorkWords('subagent', withoutLensLine(gone.label)),
        landed: result,
        lens: gone.lens ?? null,
        icon: gone.icon ?? null,
        at,
      });
    });
  }
  live.sort((a, b) => (a.since ?? Number.MAX_SAFE_INTEGER) - (b.since ?? Number.MAX_SAFE_INTEGER));
  landed.sort((a, b) => b.at - a.at);
  return { live, landed };
}

/** HOW LONG A HELPER HAS WORKED, as the Now card's own running clock ("02:41", then "1:02:41"). */
export function helperClock(since: number | null, now: number): string | null {
  if (since === null) return null;
  const whole = Math.max(0, Math.floor((now - since) / 1000));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${String(m).padStart(2, '0')}:${s}`;
}

/** The project's helpers, kept current: the sweep's reading, and a one second clock while any helper works, so each
 *  row's running clock moves and a reading that ages out goes dark. */
export function useProjectHelpers(project: Project): { live: ProjectHelper[]; landed: ProjectHelperLanded[]; now: number } {
  const read = useStore((s) => s.subagentsFeed[projectHost(project)]);
  const lanes = useMemo(() => project.agents.filter((a) => a.archived !== true).map((a) => a.workspace), [project]);
  const [now, setNow] = useState(() => Date.now());
  const helpers = useMemo(() => projectHelpersOf(read, lanes, now), [read, lanes, now]);
  const ticking = helpers.live.length > 0;
  useEffect(() => {
    setNow(Date.now());
    if (!ticking) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking, read]);
  return { ...helpers, now };
}
