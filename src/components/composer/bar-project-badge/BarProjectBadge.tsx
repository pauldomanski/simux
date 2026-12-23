

import { memo, type ReactNode } from 'react';
import { useStore } from '../../../store/useStore';
import { useTip } from '../../../lib/tips';
import Plate from '../../avatar/Plate';
import type { StripIdentity } from '../StatusStrip';
import soul from '../BottomBarSoul.module.css';
import badge from './BarProjectBadge.module.css';

/** The bar's mark, as today's: 24 points, the largest even size the row's content box holds. */
const MARK_PX = 24;
/** The lane's own mark as a badge on the project's picture. */
const BADGE_PX = 12;

/** The lane's state as one word for the sheet, as StatusStrip's own mark says it: his question first, then the dot's. */
function markState(identity: StripIdentity): string {
  return identity.asking === true ? 'asking' : identity.dot ?? 'none';
}

/** The project the bar's lane belongs to, found as the plate finds a seat's lane; null for a project's own band. Read as
 *  two strings, so the bar renders again only when the lane's project or its name changes, never because a seat's
 *  status gave the project list a new object. */
function useLaneProject(identity: StripIdentity): { id: string; name: string } | null {
  const laneId = identity.plate.kind === 'agent' ? identity.plate.id : null;
  const holder = (s: ReturnType<typeof useStore.getState>) => (laneId !== null ? s.projects.find((p) => p.agents.some((a) => a.id === laneId)) : undefined);
  const id = useStore((s) => holder(s)?.id ?? null);
  const name = useStore((s) => holder(s)?.name ?? null);
  return id !== null && name !== null ? { id, name } : null;
}

/** The project's picture at the mark's 24. Held on its id and name: a switch between two lanes of one project draws the
 *  same picture, so it does not render again, and a lane switch costs no more renders than it did before the badge
 *  (tests/perfRenders.test.tsx). The plate still follows its own picture and name through the store. */
const ProjectPicture = memo(function ProjectPicture({ id, name }: { id: string; name: string }): JSX.Element {
  const tip = useTip();
  return (
    <span className={badge.badgedPicture} data-bar-project-picture={id} data-tip={tip(name)}>
      <Plate kind="project" id={id} size={MARK_PX} />
    </span>
  );
});

export default function BarProjectBadge({ identity, children }: { identity: StripIdentity; children: ReactNode }): JSX.Element {
  const project = useLaneProject(identity);
  if (project === null) return <>{children}</>;

  return (
    <span
      className={`${soul.presence} ${badge.badged}`}
      data-bar-mark="presence"
      data-bar-state={markState(identity)}
      data-bar-badge=""
    >
      <span className={`${soul.presencePulse} ${badge.badgedPulse}`} aria-hidden="true" />
      <ProjectPicture id={project.id} name={project.name} />
      <span className={badge.laneBadge} data-bar-lane-badge="">
        <Plate kind={identity.plate.kind} id={identity.plate.id} size={BADGE_PX} active inHerChat={identity.herChat === true} />
      </span>
    </span>
  );
}
