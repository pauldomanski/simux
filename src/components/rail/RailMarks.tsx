


import { memo, useState, type CSSProperties, type ReactNode } from 'react';
import type { Project } from '../../types/estate';
import { useStore } from '../../store/useStore';
import { laneForSeat } from '../../lib/laneMap';
import { useProjectKind } from '../../lib/projectKind';
import { LANE_FACE_GLYPHS, laneFace, linePickName, liveChoice, projectMark, projectPicture } from '../avatar/glyphSet';
import AssistantMark from '../avatar/AssistantMark';
import { GlyphMarkup, ProjectMarkGlyph } from '../avatar/SetGlyph';
import SetGlyph from '../avatar/SetGlyph';
import Plate from '../avatar/Plate';
import { bothMark, type OneDotTone } from './oneDot';
import StatusDot from './StatusDot';
import css from './RailMarks.module.css';
import { neutralToken, useSafeProjectName } from '../../lib/safeView';

/** The face column: 20 px square, the face centred in it. */
export const FACE_COLUMN_PX = 20;
/** A line face's size, and the filled tile's. */
export const FACE_PX = 17;
export const FACE_TILE_PX = 18;

function RailFaceBody({ agentId }: { agentId: string }): JSX.Element {
  const chosen = useStore((s) => s.images[`agent:${agentId}`]);
  /* THE NAMES THE LANE IS KNOWN BY, most specific first, one per line, exactly as the plate reads them: its lane
   * address by the estate's map, then its workspace and its id. One string, so the row draws again only when a name
   * really changes. */
  const names = useStore((s) => {
    for (const project of s.projects) {
      const agent = project.agents.find((a) => a.id === agentId);
      if (agent) return [laneForSeat(s.laneMap, project, agent), agent.workspace, agent.id].join('\n');
    }
    return agentId;
  });
  const lane = laneFace(names.split('\n'), { rail: true });
  /* WHAT HE CHOSE, ON THIS RAIL AND ON EVERY PLATE ALIKE (14 Oct 2026; avatar/glyphSet, A PICK OF THE SET). An old
   * chosen glyph is read as no choice at all, so the lane draws its job's glyph (it gave way to the job here alone
   * from the join's receipt, check-E followup 2, and now gives way everywhere, also where no job answers). A picture
   * he gave the seat is drawn on its plate; a pick of the set is drawn bare, as the face is. */
  const live = liveChoice(chosen);
  const pick = linePickName(live);
  if (live && pick === null) {
    return (
      <span className={css.col} data-rail-face="chosen">
        <Plate kind="agent" id={agentId} size={FACE_TILE_PX} />
      </span>
    );
  }
  const face = pick !== null && LANE_FACE_GLYPHS[pick]
    ? { source: 'pick' as const, name: pick, svg: LANE_FACE_GLYPHS[pick], filled: false, picture: undefined }
    : lane;
  return (
    <span
      className={`${css.col} ${css.face}`}
      data-rail-face={face.source}
      {...(face.filled ? { 'data-face-filled': '' } : {})}
    >
      {face.picture ? (
        /* ASSISTANT'S MARK, DRAWN FROM SHAPES (the badge, 12 Oct 2026), in the filled face's one slot. A face that carries a
         * picture is hers; the picture itself is a plate's from 56 points up, never this row's. */
        <AssistantMark size={FACE_TILE_PX} name={face.name} className={css.faceFilled} />
      ) : (
        <GlyphMarkup
          svg={face.svg}
          name={face.name}
          size={face.filled ? FACE_TILE_PX : FACE_PX}
          className={face.filled ? css.faceFilled : css.faceLine}
        />
      )}
    </span>
  );
}

/** One lane's face for its rail row. */
export const RailFace = memo(RailFaceBody);

/** The mark's size on a project head, and on a row that stands for a whole project (a one lane project, a Needs you
 *  row). */
export const MARK_HEAD_PX = 22;
export const MARK_ROW_PX = 20;



function ProjectMarkBody({ project, size }: { project: Project; size: number }): JSX.Element {
  const kind = useProjectKind(project);
  /* SAFE VIEW (lib/safeView, ask 6d6f2d): while it is on, the mark is the letter frame with the project's neutral name's
   * last word ("A" for Client A, "2" for Project 2), never its picture, its chosen logo or its own mark. */
  const safeName = useSafeProjectName(project.id);
  /* An old chosen glyph is read as no choice at all (14 Oct 2026), so the project draws its own mark. A pick of the
   * set is drawn bare, as a line mark is. */
  const chosen = liveChoice(useStore((s) => s.images[`proj:${project.id}`]));
  const pick = linePickName(chosen);
  if (safeName !== null) {
    return (
      <span
        className={`${css.col} ${css.letter}`}
        style={{ width: size, height: size, fontSize: Math.round(size / 2) }}
        data-project-mark="letter"
        data-project-kind={kind}
        data-safe-mark=""
      >
        <SetGlyph name="mark-project" size={size} className={css.frame} />
        <span className={css.letterText} data-mark-letter="">{neutralToken(safeName)}</span>
      </span>
    );
  }
  if (pick !== null && LANE_FACE_GLYPHS[pick]) {
    return (
      <span className={`${css.col} ${css.mark}`} style={{ width: size, height: size }} data-project-mark="pick" data-project-kind={kind}>
        <GlyphMarkup svg={LANE_FACE_GLYPHS[pick]} name={pick} size={size} />
      </span>
    );
  }
  if (chosen) {
    return (
      <span className={css.col} style={{ width: size, height: size }} data-project-mark="chosen" data-project-kind={kind}>
        <Plate kind="project" id={project.id} size={size} />
      </span>
    );
  }
  

  if (projectPicture(project.id, project.name) !== null) {
    return (
      <span className={css.col} style={{ width: size, height: size }} data-project-mark="client" data-project-kind={kind}>
        <Plate kind="project" id={project.id} size={size} />
      </span>
    );
  }
  const mark = projectMark(project.id, project.name);
  if (mark) {
    /* A picture carries more ink than a line, so it sits a touch smaller and a step quieter (the passed sheet's own
     * rule): 20 on a 22 head, 18 on a 20 row. */
    const drawn = mark.kind === 'mask' ? size - 2 : size;
    return (
      <span
        className={`${css.col} ${css.mark} ${mark.kind === 'mask' ? css.markSolid : ''}`}
        style={{ width: size, height: size }}
        data-project-mark={mark.kind === 'mask' ? 'picture' : 'line'}
        data-project-kind={kind}
      >
        <ProjectMarkGlyph mark={mark} size={drawn} />
      </span>
    );
  }
  const letter = (project.name.trim() || project.id).slice(0, 1).toUpperCase();
  return (
    <span
      className={`${css.col} ${css.letter}`}
      style={{ width: size, height: size, fontSize: Math.round(size / 2) }}
      data-project-mark="letter"
      data-project-kind={kind}
    >
      <SetGlyph name="mark-project" size={size} className={css.frame} />
      <span className={css.letterText} data-mark-letter="">{letter}</span>
    </span>
  );
}

/** One project's mark. */
export const ProjectMark = memo(ProjectMarkBody);



export function useProjectHasLogo(project: Project | null | undefined): boolean {
  const chosen = useStore((s) => (project ? s.images[`proj:${project.id}`] : undefined));
  if (!project) return false;
  return Boolean(liveChoice(chosen)) || projectPicture(project.id, project.name) !== null || projectMark(project.id, project.name) !== null;
}



export type OneDotMotion = 'row' | 'head';

/** How far into its beat a mark starts, so a mark mounted late still turns or pings in step with the rest. Taken ONCE,
 *  when the moving element mounts (`useState`), never on a later render: a changed delay re-phases a running animation,
 *  so a row that draws again under the pointer would make its ring jump. */
function beat(periodMs: number): string {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return `${-Math.round(now % periodMs)}ms`;
}

/** One turn of the ring, and one beat of the ping, in ms (the passed page's values). */
export const RING_TURN_MS = 2400;
export const PING_BEAT_MS = 3200;

/* The ring's drawing, in its own box's units: the arc is 270 of 360 along the circle, with round ends. */
const RING_ROW = { box: 7, stroke: 1.1 } as const;
const RING_HEAD = { box: 6, stroke: 1 } as const;

function RingGlyph({ head }: { head: boolean }): JSX.Element {
  const [turn] = useState(() => beat(RING_TURN_MS));
  const g = head ? RING_HEAD : RING_ROW;
  const c = g.box / 2;
  const r = (g.box - g.stroke) / 2;
  return (
    <svg
      className={`${css.ringTurn} ${head ? css.ringHead : css.ringRow}`}
      viewBox={`0 0 ${g.box} ${g.box}`}
      aria-hidden="true"
      focusable="false"
      data-one-ring-glyph=""
      style={{ '--one-turn': turn } as CSSProperties}
    >
      <circle className={css.ringTrack} cx={c} cy={c} r={r} strokeWidth={g.stroke} fill="none" />
      <circle
        className={css.ringArc}
        cx={c}
        cy={c}
        r={r}
        strokeWidth={g.stroke}
        fill="none"
        pathLength={360}
        strokeDasharray="270 360"
        strokeLinecap="round"
      />
    </svg>
  );
}



const RING_WIDE_ROW = { box: 15, stroke: 1 } as const;
const RING_WIDE_HEAD = { box: 13, stroke: 1 } as const;

/** A length for an SVG attribute, to three places, as the passed page writes its own. */
function fx(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/** The both mark's wide ring, inside the gold dot's box. Its own holder grows it out of the working ring's size as it
 *  fades in (a mount animation), and the ring itself turns on the one clock, taken once when it mounts. */
function WideRing({ head }: { head: boolean }): JSX.Element {
  const [turn] = useState(() => beat(RING_TURN_MS));
  const g = head ? RING_WIDE_HEAD : RING_WIDE_ROW;
  const c = g.box / 2;
  const r = (g.box - g.stroke) / 2;
  const len = 2 * Math.PI * r;
  return (
    <span className={`${css.bothGrow} ${head ? css.bothGrowHead : css.bothGrowRow}`} aria-hidden="true">
      <svg
        className={`${css.ringTurn} ${css.ringWide} ${head ? css.ringWideHead : css.ringWideRow}`}
        viewBox={`0 0 ${g.box} ${g.box}`}
        aria-hidden="true"
        focusable="false"
        data-one-ring-glyph=""
        data-one-both-ring={head ? 'head' : 'row'}
        style={{ '--one-turn': turn } as CSSProperties}
      >
        <circle className={css.ringTrack} cx={c} cy={c} r={r} strokeWidth={g.stroke} fill="none" />
        <circle
          className={css.ringArc}
          cx={c}
          cy={c}
          r={r}
          strokeWidth={g.stroke}
          fill="none"
          strokeDasharray={`${fx(len * 0.75)} ${fx(len)}`}
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}



export function OneDot({ tone, slot, motion, waiting, working }: {
  tone: OneDotTone; slot?: boolean; motion?: OneDotMotion; waiting?: boolean; working?: boolean;
}): JSX.Element {
  const ring = tone === 'account' && waiting === true;
  if (tone === 'working' && motion !== undefined) {
    return (
      <span
        className={`${css.oneDot} ${css.oneRing}`}
        data-one-dot="working"
        {...(slot ? { 'data-dot': 'working' } : {})}
        data-one-ring={motion}
        aria-hidden="true"
      >
        <RingGlyph head={motion === 'head'} />
      </span>
    );
  }
  if (slot && tone === 'working') return <StatusDot status="working" size={5} bare oneDot />;
  if (motion !== undefined && (tone === 'question' || tone === 'read' || tone === 'account')) {
    return <PingDot tone={tone} motion={motion} waiting={ring} both={bothMark(tone, working === true)} />;
  }
  const dress = tone === 'fault' ? css.oneDotFault : tone === 'working' ? css.oneDotWorking
    : tone === 'account' ? css.oneDotAccount : css.oneDotGold;
  return (
    <span
      className={`${css.oneDot} ${dress}${ring ? ` ${css.oneWaiting}` : ''}`}
      data-one-dot={tone}
      {...(ring ? { 'data-one-waiting': '' } : {})}
      aria-hidden="true"
    />
  );
}



function PingDot({ tone, motion, waiting = false, both = false }: {
  tone: 'question' | 'read' | 'account'; motion: OneDotMotion; waiting?: boolean; both?: boolean;
}): JSX.Element {
  const [at] = useState(() => beat(PING_BEAT_MS));
  const dress = tone === 'account' ? `${css.oneDotAccount} ${css.pingAccount}` : css.oneDotGold;
  const ping = both ? (motion === 'head' ? css.pingBothHead : css.pingBothRow) : motion === 'head' ? css.pingHead : css.pingRow;
  return (
    <span
      className={`${css.oneDot} ${dress} ${css.onePing} ${ping}${waiting ? ` ${css.oneWaiting}` : ''}`}
      data-one-dot={tone}
      {...(waiting ? { 'data-one-waiting': '' } : {})}
      data-one-ping={motion}
      {...(both ? { 'data-one-both': motion } : {})}
      aria-hidden="true"
      style={{ '--one-beat': at } as CSSProperties}
    >
      {both ? <WideRing head={motion === 'head'} /> : null}
    </span>
  );
}



export type OpenDotPlace = 'row' | 'project';

/** What a project's head says for its open Dot; a row says {@link OPEN_WORK_SAID} after its name. */
export const OPEN_WORK_SAID = 'your work is open here';
export const HEAD_OPEN_WORK_SAID = 'Your work is open in this project';

export function OpenDot({ place, said }: { place: OpenDotPlace; said?: string }): JSX.Element {
  const at = place === 'project' ? css.openDotProject : css.openDotRow;
  return (
    <span
      className={`${css.openDot} ${at}`}
      data-open-work={place}
      {...(said ? { role: 'img', 'aria-label': said } : { 'aria-hidden': 'true' as const })}
    />
  );
}

/** The fault's dot keeps the fault mark's 14 px press around it (FaultMark's `dot`); this hold centres that press, so
 *  the dot itself stands where a plain dot would, in the slot's middle. */
export function OneFaultHold({ children }: { children: ReactNode }): JSX.Element {
  return (
    <span className={css.oneHold} data-one-fault="">
      {children}
    </span>
  );
}
