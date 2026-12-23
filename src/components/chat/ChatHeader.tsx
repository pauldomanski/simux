


import { useTip } from '../../lib/tips';
import type { Project } from '../../types/estate';
import dp from '../terminal/DocPane.module.css';
import HeartbeatPulse from './HeartbeatPulse';

interface Props {
  project: Project;
  /** The thread is standing in the detached window. */
  detached: boolean;
  /** DETACH, armed: it opens the detached window (DetachedChat). */
  onDetach: () => void;
}

export default function ChatHeader({ project, detached, onDetach }: Props): JSX.Element {
  const tip = useTip();

  return (
    <div className={`${dp.bar} ${dp.barFocused}`} data-chat-header="">
      <span className={dp.title}>{`CHAT · ${project.name}`}</span>
      {
}
      <HeartbeatPulse projectId={project.id} />
      <button
        type="button"
        className={dp.barButton}
        data-chat-detach=""
        aria-label="Detach this thread"
        aria-pressed={detached}
        data-tip={tip('Open this thread in its own window, with its own register')}
        onClick={onDetach}
      >
        DETACH
      </button>
    </div>
  );
}
