

import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { answerAsk, type AskForm } from '../../../lib/ask';
import { askGeneration } from '../../../lib/askMemory';
import { isCleared, rowAnswerHeadline, rowHost, rowId, type AnswerRowRead } from '../../../lib/answers';
import { useEvalKeyOwner } from '../../../lib/evalKeyOwner';
import { lanePane } from '../../../lib/reply';
import { useStore } from '../../../store/useStore';
import AskCard, { ReplyScope, useReplyScopeIfMounted, type ReplyTarget } from '../../inbox/AskCard';
import type { KindProps } from '../types';
import SoundBoard from './SoundBoard';
import { SoundRowsPlace } from './SoundRows';
import { formHasSounds, soundSetOf, type SoundSet } from './soundSet';
import css from './Sound.module.css';

/** How long a sent card stays on the stage, so "Sent." is seen before the chat comes back (as the stage's own card). */
const CARD_SENT_MS = 1_500;

/** The note's reply target, as every surface that answers it builds it. */
function useTargetOf(row: AnswerRowRead): ReplyTarget {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const host = rowHost(row);
  return {
    host,
    lane: row.lane,
    note: row.file,
    ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
    id: rowId(row),
    generation: askGeneration(row.body as string),
    headline: rowAnswerHeadline(row),
  };
}

/** A card the board does not take whole, under its row (or in the lane's chat): the inbox's own card, in the row's
 *  own reply scope, its sounds drawn as the board's rows. */
function InlineCard({ row, form }: { row: AnswerRowRead; form: AskForm }): JSX.Element {
  const target = useTargetOf(row);
  return (
    <div className={css.inline} data-kind-sound="card">
      <AskCard form={form} target={target} headline={target.headline}
        {...(row.reply === undefined ? {} : { sentReply: row.reply })} />
    </div>
  );
}

/** The same card on the stage, in the board's own column, its sounds drawn as the board draws them there. */
function StageCard({ row, form, onClose }: { row: AnswerRowRead; form: AskForm; onClose: () => void }): JSX.Element {
  const target = useTargetOf(row);
  /* ANSWERED IS GONE FROM THE INBOX: once the note is filed, the stage goes back to the chat after "Sent." is seen. */
  const cleared = useStore((s) => isCleared(s.answerDispositions, row));
  useEffect(() => {
    if (!cleared) return undefined;
    const timer = window.setTimeout(onClose, CARD_SENT_MS);
    return () => window.clearTimeout(timer);
  }, [cleared, onClose]);
  return (
    <div className={css.stage} data-stage-note="sound">
      <div className={`${css.column} ${css.cardColumn}`} data-kind-sound="card">
        <SoundRowsPlace.Provider value="stage">
          {/* The stage's head already says the card's title, so the card does not say it twice. */}
          <AskCard form={form} target={target} headline={form.title}
            {...(row.reply === undefined ? {} : { sentReply: row.reply })} />
        </SoundRowsPlace.Provider>
      </div>
    </div>
  );
}

/** On the stage the board holds the keys, as the eval screen does, so P, F and the arrows never type into the box. */
function StageKeys({ rootRef }: { rootRef: RefObject<HTMLDivElement> }): null {
  useEvalKeyOwner(rootRef);
  return null;
}

function StageSounds({ row, set, onClose }: { row: AnswerRowRead; set: SoundSet; onClose: () => void }): JSX.Element {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const rootRef = useRef<HTMLDivElement>(null);
  const host = rowHost(row);
  const generation = askGeneration(row.body as string);
  const target: ReplyTarget = {
    host,
    lane: row.lane,
    note: row.file,
    ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
    id: rowId(row),
    generation,
    headline: rowAnswerHeadline(row),
  };
  return (
    <div className={css.stage} data-stage-note="sound">
      <div className={css.column}>
        <ReplyScope key={generation} target={target}>
          <StageKeys rootRef={rootRef} />
          <SoundBoard
            set={set}
            memory={{ host, lane: row.lane, note: row.file, generation }}
            {...(row.reply === undefined ? {} : { sentReply: row.reply })}
            where="stage"
            onSent={onClose}
            rootRef={rootRef}
          />
        </ReplyScope>
      </div>
    </div>
  );
}

function InlineSounds({ row, set }: { row: AnswerRowRead; set: SoundSet }): JSX.Element {
  const host = rowHost(row);
  return (
    <div className={css.inline} data-kind-sound="inline">
      <SoundBoard
        set={set}
        memory={{ host, lane: row.lane, note: row.file, generation: askGeneration(row.body as string) }}
        {...(row.reply === undefined ? {} : { sentReply: row.reply })}
        where="inline"
      />
    </div>
  );
}

export default function SoundPresenter({ row, where, today, onClose }: KindProps): JSX.Element {
  const body = row === null ? null : row.body;
  const set = useMemo(() => (row === null ? null : soundSetOf(row)), [body]);
  /* A CARD THE BOARD DOES NOT TAKE WHOLE that still carries a sound in a gallery: drawn as the card, sounds as rows. */
  const card = useMemo(() => {
    if (row === null || set !== null || typeof body !== 'string') return null;
    const form = answerAsk(body);
    return formHasSounds(form) ? form : null;
  }, [body, set === null]);
  /* Inline, the board answers through the row's own reply scope; with none above it, it draws what SIMUX draws. */
  const scope = useReplyScopeIfMounted();
  if (row === null) return <>{today}</>;
  if (set === null) {
    if (card === null) return <>{today}</>;
    if (where !== 'stage') return scope === null ? <>{today}</> : <InlineCard row={row} form={card} />;
    return <StageCard row={row} form={card} onClose={onClose} />;
  }
  /* Under its row, and in the lane's chat, where a door other than the row opens it (the chat note's scope). */
  if (where !== 'stage') return scope === null ? <>{today}</> : <InlineSounds row={row} set={set} />;
  return <StageSounds row={row} set={set} onClose={onClose} />;
}
