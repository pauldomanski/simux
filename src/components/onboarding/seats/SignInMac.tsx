/* S11. Finish signing in, this Mac: the browser sign in, with DMUX waiting
 * visibly.
 *
 * `dmux-account login SEAT` runs on This Mac in a terminal; the CLI opens the
 * browser itself. DMUX waits with the elapsed time and moves to S12 by itself
 * once the marker line says the CLI in the seat's folder reported the account.
 * "Show terminal" shows that login terminal for anyone who wants to see it. */

import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import {
  BROWSER_DID_NOT_OPEN, CANCEL, COPY_LINK, LINK_COPIED, OPENING_SIGN_IN, OPEN_AGAIN, macBody, macTitle, mailCodeHeadsUp,
  waitingLine,
} from './copy';
import type { PendingSeat } from './flow';
import { SeatProblem, type Problem } from './SeatProblem';
import { TerminalDisclosure, WaitingLine, leaveSignIn, useSeatInHand, useSignInScreen } from './SignInShared';
import { elapsedText } from './signin';
import css from './Seats.module.css';

function MacSignIn(props: StepProps & { pending: PendingSeat }): JSX.Element {
  const { step, go, pending } = props;
  const { machine, signIn, problem, notice, copy, open } = useSignInScreen({ pending, go });
  const cancel = (): void => {
    signIn.stop();
    leaveSignIn(props);
  };
  const browserProblem: Problem | null = !problem && signIn.browserFailed && signIn.url ? {
    sentence: BROWSER_DID_NOT_OPEN,
    warning: true,
    action: { label: COPY_LINK, onPress: () => { void copy(signIn.url ?? '', LINK_COPIED); } },
  } : null;
  const shown = problem ?? browserProblem;

  return (
    <StepFrame
      step={step}
      heading={macTitle(pending.provider)}
      body={macBody(pending.provider)}
      primary={problem ? undefined : {
        label: OPEN_AGAIN, onPress: () => { void open(signIn.url); }, disabled: !signIn.url,
      }}
      secondary={{ label: CANCEL, onPress: cancel }}
      onEscape={cancel}
      announce={shown?.sentence ?? notice}
    >
      <div className={css.stack}>
        {!problem && <p className={css.muted} data-seat-mail-heads-up="">{mailCodeHeadsUp(pending.provider)}</p>}
        {!problem && (
          <WaitingLine text={signIn.ptyId ? waitingLine(elapsedText(signIn.elapsedMs)) : OPENING_SIGN_IN} />
        )}
        {shown && <SeatProblem problem={shown} />}
        <TerminalDisclosure ptyId={signIn.ptyId} machine={machine} replay={signIn.transcriptOf} />
      </div>
    </StepFrame>
  );
}

export default function SignInMac(props: StepProps): JSX.Element | null {
  /* A relaunch that resumes here has no seat in hand: the seat is found again
   * from S10, never trusted from the record (DESIGN.md section 9). Add seat
   * opened for a seat that exists hands this screen that seat. */
  const pending = useSeatInHand(props);
  return pending ? <MacSignIn {...props} pending={pending} /> : null;
}
