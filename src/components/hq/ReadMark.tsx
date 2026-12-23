

import { OneDot } from '../rail/RailMarks';
import { WaitMark } from '../projectChat/WaitMark';
import type { HqAgentRead } from './agentReading';

/** What a row's mark draws: the both mark, the left side's tone, the wait, or none. */
export function readMarkOf(read: Pick<HqAgentRead, 'both' | 'tone' | 'state'>): string {
  return read.both ? 'both' : read.tone ?? (read.state === 'waiting' ? 'waiting' : 'none');
}

export function ReadMark({ read, className }: { read: HqAgentRead; className?: string }): JSX.Element {
  return (
    <span className={className} data-read-mark={readMarkOf(read)} aria-hidden="true">
      {read.tone !== null ? <OneDot tone={read.tone} motion="row" working={read.state === 'working'} />
        : read.state === 'waiting' ? <WaitMark /> : null}
    </span>
  );
}
