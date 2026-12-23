/* S14's confirm pane: "Let {agent} work in {folder}?" (DESIGN.md S14).
 *
 * Claude Code asks this question itself the first time it runs in a folder. A
 * stranger answers it here, once, in the same sheet: ALLOW AND START is the
 * only press that lets DMUX write the answer for that folder and seat
 * (lib/agentCreate, `dmux-agent trust`), and BACK writes nothing. Nothing else
 * in Claude Code's first run is answered for the person. */

import type { ReactNode } from 'react';
import { StepFrame } from '../StepFrame';
import type { StepId } from '../../../lib/onboarding/types';
import * as copy from './copy';

export interface TrustFolderProps {
  step: StepId;
  agent: string;
  folder: string;
  onAllow: () => void;
  onBack: () => void;
  busy: boolean;
  announce?: string;
  children?: ReactNode;
}

export default function TrustFolder({
  step, agent, folder, onAllow, onBack, busy, announce, children,
}: TrustFolderProps): JSX.Element {
  return (
    <StepFrame
      step={step}
      heading={copy.trustTitle(agent, folder)}
      body={copy.TRUST_BODY}
      back={busy ? undefined : onBack}
      onEscape={busy ? () => undefined : onBack}
      primary={{ label: copy.ALLOW_AND_START, onPress: onAllow, disabled: busy }}
      announce={announce}
    >
      {children}
    </StepFrame>
  );
}
