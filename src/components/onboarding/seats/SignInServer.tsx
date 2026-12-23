/* S11b. Finish signing in, a server: the CLI runs on the server and the
 * browser runs on the Mac.
 *
 * Claude: step one opens the address the server printed in the Mac's browser;
 * step two takes the code Claude shows and DMUX types it into the server's
 * login terminal. Codex: a device code, shown large, with the page to open.
 * Either way DMUX waits with the elapsed time and moves to S12 once the marker
 * line says the CLI in the seat's folder on the server reported the account. */

import { useEffect, useState } from 'react';
import overlay from '../../dialogs/overlay.module.css';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import {
  BROWSER_DID_NOT_OPEN, CANCEL, CHECKING_CODE, CODE_COPIED, CODE_HINT, CODE_LABEL, COPY_CODE, COPY_LINK, LINK_COPIED,
  OPEN_SIGN_IN_PAGE, OPEN_THE_PAGE, SUBMIT_CODE, deviceLine, gettingCode, gettingLink, mailCodeHeadsUp, serverBody,
  serverTitle,
  waitingLine,
} from './copy';
import type { PendingSeat } from './flow';
import { SeatProblem, type Problem } from './SeatProblem';
import { TerminalDisclosure, WaitingLine, leaveSignIn, useSeatInHand, useSignInScreen } from './SignInShared';
import { elapsedText } from './signin';
import css from './Seats.module.css';

function ServerSignIn(props: StepProps & { pending: PendingSeat }): JSX.Element {
  const { step, go, pending } = props;
  const { machine, signIn, problem, notice, copy, open } = useSignInScreen({ pending, go });
  const [code, setCode] = useState('');
  const claude = pending.provider === 'claude';
  const address = claude ? signIn.url : signIn.device?.address ?? null;

  /* A new sign in (TRY AGAIN, GET A NEW CODE) starts with an empty field. */
  useEffect(() => {
    if (!signIn.codeSubmitted) setCode('');
  }, [signIn.ptyId, signIn.codeSubmitted]);

  const cancel = (): void => {
    signIn.stop();
    leaveSignIn(props);
  };

  const browserProblem: Problem | null = !problem && signIn.browserFailed && address ? {
    sentence: BROWSER_DID_NOT_OPEN,
    warning: true,
    action: { label: COPY_LINK, onPress: () => { void copy(address, LINK_COPIED); } },
  } : null;
  const shown = problem ?? browserProblem;
  const elapsed = waitingLine(elapsedText(signIn.elapsedMs));

  let waiting: string;
  if (claude) waiting = !signIn.url ? gettingLink(machine) : signIn.codeSubmitted ? CHECKING_CODE : elapsed;
  else waiting = !signIn.device ? gettingCode(machine) : elapsed;

  const primary = problem ? undefined : claude
    ? {
      label: SUBMIT_CODE,
      onPress: () => { void signIn.submitCode(code); },
      disabled: !signIn.ptyId || !code.trim() || signIn.codeSubmitted,
    }
    : { label: OPEN_THE_PAGE, onPress: () => { void open(address); }, disabled: !address };

  return (
    <StepFrame
      step={step}
      heading={serverTitle(pending.provider, machine)}
      body={serverBody(pending.provider, machine)}
      primary={primary}
      secondary={{ label: CANCEL, onPress: cancel }}
      onEscape={cancel}
      announce={shown?.sentence ?? notice}
    >
      <div className={css.stack}>
        {!problem && <p className={css.muted} data-seat-mail-heads-up="">{mailCodeHeadsUp(pending.provider)}</p>}
        {claude && !problem && (
          <>
            <div className={css.actions}>
              <button
                type="button"
                className={overlay.cancel}
                onClick={() => { void open(signIn.url); }}
                disabled={!signIn.url}
                data-seat-open-page=""
              >
                {OPEN_SIGN_IN_PAGE}
              </button>
            </div>
            <label className={overlay.field}>
              <span className={overlay.labelRow}>
                <span className={overlay.fieldLabel}>{CODE_LABEL}</span>
                <span className={overlay.aside}>{CODE_HINT}</span>
              </span>
              <input
                className={overlay.input}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && code.trim() && signIn.ptyId && !signIn.codeSubmitted) {
                    e.preventDefault();
                    e.stopPropagation();
                    void signIn.submitCode(code);
                  }
                }}
                disabled={signIn.codeSubmitted}
                autoComplete="off"
                spellCheck={false}
                data-seat-code=""
              />
            </label>
          </>
        )}
        {!claude && !problem && signIn.device && (
          <div className={css.question} data-seat-device="">
            <p className={css.line}>{deviceLine(signIn.device.address)}</p>
            <p className={css.code} data-seat-device-code="">{signIn.device.code}</p>
            <div className={css.actions}>
              <button
                type="button"
                className={overlay.cancel}
                onClick={() => { void copy(signIn.device?.code ?? '', CODE_COPIED); }}
              >
                {COPY_CODE}
              </button>
            </div>
          </div>
        )}
        {!problem && <WaitingLine text={waiting} />}
        {shown && <SeatProblem problem={shown} />}
        <TerminalDisclosure ptyId={signIn.ptyId} machine={machine} replay={signIn.transcriptOf} />
      </div>
    </StepFrame>
  );
}

export default function SignInServer(props: StepProps): JSX.Element | null {
  const pending = useSeatInHand(props);
  return pending ? <ServerSignIn {...props} pending={pending} /> : null;
}
