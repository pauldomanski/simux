

import {
  useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject,
} from 'react';
import {
  composeAskReply, initialPicks, markFor, OTHER, otherOn, pickedLabels, readSentReply, setMark, togglePick, type AskMarks,
  type AskPicks, type AskWords,
} from '../../../lib/ask';
import { recallAsk, rememberAsk, type AskMemoryKey } from '../../../lib/askMemory';
import { landedReplyFile, subscribeReplyAttempt } from '../../../lib/replyRetry';
import { useReplyScopeIfMounted } from '../../inbox/AskCard';
import { useSoundRows } from './SoundRows';
import { SOUND_WORDS, soundTally, tallyLine, type SoundSet } from './soundSet';
import css from './Sound.module.css';

/** A sent set on the stage closes itself after he has seen it was sent, as a sent eval does. */
const SENT_CLOSE_MS = 1500;

export interface SoundBoardProps {
  set: SoundSet;
  /** The note his marks are remembered against: the reply scope's own key. */
  memory: AskMemoryKey;
  /** The reply on file, when he has answered before. */
  sentReply?: string;
  where: 'stage' | 'inline';
  /** Called once a send is on its way, after he has seen it said. */
  onSent?: () => void;
  /** The board's root, for the stage's key owner. */
  rootRef?: RefObject<HTMLDivElement>;
}

type Mode = 'open' | 'sent' | 'answered';

export default function SoundBoard({ set, memory, sentReply, where, onSent, rootRef }: SoundBoardProps): JSX.Element {
  const scope = useReplyScopeIfMounted();
  const ownRoot = useRef<HTMLDivElement>(null);
  const root = rootRef ?? ownRoot;
  const qid = set.question.id;

  /* THE REPLY ON FILE: the listing's, else the one his own landed answer left, so a set answered moments ago reads as
   * answered before the next sweep brings the file. */
  const subscribeLanded = useCallback((listener: () => void) => subscribeReplyAttempt(memory, listener),
    [memory.host, memory.lane, memory.note]);
  const readLanded = useCallback(() => landedReplyFile(memory), [memory.host, memory.lane, memory.note]);
  const landed = useSyncExternalStore(subscribeLanded, readLanded, readLanded);
  const onFile = sentReply ?? landed ?? undefined;
  const sent = useMemo(() => (onFile === undefined ? null : readSentReply(set.form, onFile)), [set.form, onFile]);

  const [marks, setMarks] = useState<AskMarks>(() => sent?.marks ?? recallAsk(memory)?.marks ?? {});
  /* The pick a set may end on: what he picked before, else the note's own preselect. */
  const [picks, setPicks] = useState<AskPicks>(() => recallAsk(memory)?.picks ?? initialPicks(set.form));
   
  const [words, setWords] = useState<AskWords>(() => recallAsk(memory)?.words ?? {});
  const [unlocked, setUnlocked] = useState(false);
  const [pressed, setPressed] = useState(false);
  const attempt = scope?.attemptState ?? 'idle';
  const inFlight = attempt === 'queued' || attempt === 'delivering' || (attempt === 'delivered' && pressed);
  const mode: Mode = inFlight ? 'sent' : sent !== null && !unlocked && attempt !== 'failed' ? 'answered' : 'open';
  const readOnly = mode !== 'open' || scope === null || scope.sending;

  useEffect(() => {
    if (mode === 'open') rememberAsk(memory, { marks, picks, words });
  }, [marks, picks, words, mode, memory.host, memory.lane, memory.note, memory.generation]);

   
  const sentRef = useRef(onSent);
  sentRef.current = onSent;
  useEffect(() => {
    if (mode !== 'sent' || !pressed || sentRef.current === undefined) return undefined;
    const timer = window.setTimeout(() => sentRef.current?.(), SENT_CLOSE_MS);
    return () => { window.clearTimeout(timer); };
  }, [mode, pressed]);

  /* ---- SENDING ---- */
  const text = composeAskReply(set.form, picks, words, false, marks);
  const choose = (question: (typeof set.choices)[number], label: string): void => {
    if (readOnly) return;
    setPicks((was) => togglePick(question, was, label));
  };
  const draft = scope?.draft ?? '';
  const uploaded = scope?.attachments.some((item) => item.state === 'uploaded') ?? false;
  const canSend = mode === 'open' && scope !== null && !scope.sending && !scope.uploading && !scope.picking
    && (text !== '' || draft.trim() !== '' || uploaded);

  /* ---- THE ROWS: every sound's own drawing and keys (./SoundRows), its marks held here ---- */
  const sounds = useSoundRows({
    list: set,
    marks,
    onMark: (itemId, change) => setMarks((was) => setMark(was, qid, itemId, change)),
    readOnly,
    where,
    rootRef: root,
    takeKeysAtOpen: true,
    onPick: (at) => {
      const question = set.choices[0];
      const option = question?.options[at];
      if (question !== undefined && option !== undefined) choose(question, option.label);
    },
    onSend: () => send(),
  });

  function send(): void {
    if (!canSend || scope === null) return;
    sounds.stop();
    setPressed(true);
    scope.send(text);
  }

  const tally = soundTally(set, marks);

  return (
    <div
      ref={root}
      className={css.board}
      data-where={where}
      data-sound-board={mode}
      tabIndex={-1}
      onKeyDown={sounds.onKeyDown}
    >
      {sounds.head}
      {sounds.players}
      <p className={css.ask}>{set.question.text}</p>
      {where === 'stage' && set.form.intro !== null && <p className={css.intro}>{set.form.intro}</p>}
      {sounds.groups}
      {set.choices.map((question) => {
        const picked = pickedLabels(question, picks);
        return (
          <fieldset key={question.id} className={css.choice} data-sound-choice={question.id} disabled={readOnly}>
            <legend className={css.choiceAsk}>{question.text}</legend>
            {question.options.map((option, at) => {
              const on = picked.includes(option.label);
              return (
                <button key={option.label} type="button" className={css.option} role="radio" aria-checked={on}
                  data-sound-option={option.label} onClick={() => choose(question, option.label)}>
                  <span className={css.optionDot} aria-hidden="true" />
                  <span className={css.optionLabel}>{option.label}</span>
                  {option.gloss !== null && <span className={css.optionGloss}>{option.gloss}</span>}
                  {option.recommended === true && <span className={css.optionHint}>{SOUND_WORDS.recommended}</span>}
                  {question === set.choices[0] && <kbd className={css.cap} aria-hidden="true">{at + 1}</kbd>}
                </button>
              );
            })}
            {
}
            {question.other && (
              <button type="button" className={css.option} role="radio" aria-checked={otherOn(question, picks)}
                data-sound-option="other" onClick={() => choose(question, OTHER)}>
                <span className={css.optionDot} aria-hidden="true" />
                <span className={css.optionLabel}>{SOUND_WORDS.somethingElse}</span>
              </button>
            )}
            {question.other && otherOn(question, picks) && (
              <input
                className={css.anything}
                type="text"
                value={words[question.id] ?? ''}
                placeholder={SOUND_WORDS.ownWords}
                aria-label={`${SOUND_WORDS.somethingElse}: ${question.text}`}
                disabled={readOnly}
                data-sound-other={question.id}
                onChange={(event) => {
                  const typed = event.target.value;
                  setWords((was) => ({ ...was, [question.id]: typed }));
                }}
              />
            )}
          </fieldset>
        );
      })}
      <div className={css.foot}>
        <div className={css.tally}>
          <span className={css.cells} aria-hidden="true">
            {set.sounds.map((entry) => (
              <span key={entry.item.id} className={css.cell}
                data-verdict={markFor(marks, qid, entry.item.id).verdict ?? undefined} />
            ))}
          </span>
          <span className={css.tallyWords} data-sound-tally="">
            {mode === 'sent' ? `${SOUND_WORDS.sent} ${tallyLine(tally)}` : tallyLine(tally)}
          </span>
        </div>
        {mode === 'answered' ? (
          <div className={css.answered}>
            <span className={css.answeredWord}>{SOUND_WORDS.answered}</span>
            <button type="button" className={css.quiet} onClick={() => setUnlocked(true)}>{SOUND_WORDS.change}</button>
          </div>
        ) : (
          <>
            <input
              className={css.anything}
              type="text"
              value={draft}
              placeholder={SOUND_WORDS.anything}
              aria-label={SOUND_WORDS.anything}
              disabled={readOnly}
              data-sound-anything=""
              onChange={(event) => scope?.setDraft(event.target.value)}
              onPaste={(event) => scope?.paste(event)}
            />
            <div className={css.sendRow}>
              <p className={css.onSend}>
                {attempt === 'failed' ? SOUND_WORDS.failed
                  : scope?.attemptReason ?? (set.form.onSend ?? (text === '' ? SOUND_WORDS.nothingYet : ''))}
              </p>
              <button type="button" className={css.send} data-sound-send="" disabled={!canSend} onClick={send}>
                {scope?.sending ? SOUND_WORDS.sending : mode === 'sent' ? SOUND_WORDS.sent : SOUND_WORDS.send}
              </button>
            </div>
          </>
        )}
        <p className={css.keys} aria-hidden="true">
          {SOUND_WORDS.keys.map(([cap, word]) => (
            <span key={word} className={css.keyPair}><kbd className={css.cap}>{cap}</kbd>{word}</span>
          ))}
          {set.choices.length > 0 && (
            <span className={css.keyPair}><kbd className={css.cap}>{SOUND_WORDS.pickKey[0]}</kbd>{SOUND_WORDS.pickKey[1]}</span>
          )}
        </p>
      </div>
    </div>
  );
}
