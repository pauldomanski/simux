/* THE SAMPLE PROJECT (ask 3c9f7c, 26 Oct 2026): what "Try a sample project first" on the first screen opens, in the
 * public edition only, over setup and in place of it.
 *
 * One made up project, The Bakery (lib/sampleProject), drawn in the app's own register: its six lanes on the left, the
 * picked lane's chat in the middle in the chat's own classes, and a message box under it. A band across the top says
 * "Sample project. Nothing here runs." and holds the one way out, "Set up SIMUX for real", which closes the sample and
 * draws setup again where it was.
 *
 * NOTHING HERE RUNS, BY CONSTRUCTION. This file and lib/sampleProject import nothing of the app's core, its estate
 * store, its persistence or any network: a typed message shows one step, "Reading your message", then the next of the
 * canned replies, and that is all. Everything typed lives in this component's own state, so leaving the sample (which
 * unmounts it) removes it entirely, and the real setup and the app after it never hear of a sample lane. The test
 * tests/onboarding/sampleProject.test.tsx holds both claims. */

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  SAMPLE_BAND,
  SAMPLE_LANES,
  SAMPLE_LEAVE,
  SAMPLE_PROJECT_NAME,
  SAMPLE_READ_MS,
  SAMPLE_READING,
  answerBlocks,
  sampleReply,
  type SampleExchange,
} from '../../../lib/sampleProject';
import { useOnboardingStore } from '../../../store/onboardingStore';
import SetGlyph from '../../avatar/SetGlyph';
import chat from '../../chat/ProjectChat.module.css';
import overlay from '../../dialogs/overlay.module.css';
import bakeryMark from '../../../assets/sample/bakery.svg?raw';
import css from './SampleProject.module.css';

const MARK_SRC = `data:image/svg+xml,${encodeURIComponent(bakeryMark.trim())}`;

/** A message typed in the sample, still being "read". */
interface Pending {
  lane: string;
  ask: string;
}

function Steps({ steps, live = false }: { steps: readonly string[]; live?: boolean }): JSX.Element {
  return (
    <ol className={css.steps} aria-label="Steps">
      {steps.map((step, i) => (
        <li key={`${i} ${step}`} className={css.step} data-sample-step={live && i === steps.length - 1 ? 'live' : 'done'}>
          <span className={live && i === steps.length - 1 ? css.dotLive : css.dot} aria-hidden="true" />
          {step}
        </li>
      ))}
    </ol>
  );
}

function Answer({ text }: { text: string }): JSX.Element {
  return (
    <div className={chat.mdBody} data-sample-answer="">
      {answerBlocks(text).map((block, i) => (block.kind === 'para'
        ? <p key={i} className={chat.para}>{block.text}</p>
        : (
          <ul key={i} className={chat.mdList}>
            {block.items.map((item) => <li key={item} className={chat.mdItem}>{item}</li>)}
          </ul>
        )))}
    </div>
  );
}

function Exchange({ exchange }: { exchange: SampleExchange }): JSX.Element {
  return (
    <>
      <div className={chat.turnUser}>
        <div className={chat.bubble} data-sample-ask="">{exchange.ask}</div>
      </div>
      <div className={chat.turnAssistant}>
        <Steps steps={exchange.steps} />
        <Answer text={exchange.answer} />
      </div>
    </>
  );
}

export default function SampleProject(): JSX.Element {
  const [laneId, setLaneId] = useState(SAMPLE_LANES[0]!.id);
  /** What was typed this visit, and each reply, by lane. */
  const [typed, setTyped] = useState<Record<string, SampleExchange[]>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [draft, setDraft] = useState('');
  const sent = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thread = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLTextAreaElement | null>(null);

  const lane = SAMPLE_LANES.find((l) => l.id === laneId) ?? SAMPLE_LANES[0]!;
  const exchanges = useMemo(() => [...lane.history, ...(typed[lane.id] ?? [])], [lane, typed]);
  const waiting = pending?.lane === lane.id ? pending : null;

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  /* The newest turn in view, as a chat opens and as it grows. */
  useEffect(() => {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [laneId, exchanges.length, waiting]);

  const send = (): void => {
    const ask = draft.trim();
    if (!ask || pending) return;
    const n = sent.current;
    sent.current += 1;
    const at = lane.id;
    setDraft('');
    setPending({ lane: at, ask });
    timer.current = setTimeout(() => {
      timer.current = null;
      setTyped((now) => ({ ...now, [at]: [...(now[at] ?? []), { ask, steps: [SAMPLE_READING], answer: sampleReply(n) }] }));
      setPending(null);
    }, SAMPLE_READ_MS);
  };

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    send();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className={css.window} data-sample-project="">
      <div className={css.band} data-tauri-drag-region data-sample-band="">
        <span className={css.bandMark} aria-hidden="true">SIMUX</span>
        <p className={css.bandWords} role="status">{SAMPLE_BAND}</p>
        <span className={css.bandSpace} data-tauri-drag-region />
        <button
          type="button"
          className={overlay.primary}
          onClick={() => useOnboardingStore.getState().openSample(false)}
          data-sample-leave=""
        >
          {SAMPLE_LEAVE}
        </button>
      </div>
      <div className={css.body}>
        <nav className={css.rail} aria-label={SAMPLE_PROJECT_NAME}>
          <div className={css.project}>
            <img className={css.projectMark} src={MARK_SRC} width={20} height={20} alt="" draggable={false} />
            <span className={css.projectName}>{SAMPLE_PROJECT_NAME}</span>
          </div>
          <ul className={css.lanes}>
            {SAMPLE_LANES.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  className={l.id === lane.id ? `${css.lane} ${css.laneOn}` : css.lane}
                  aria-current={l.id === lane.id ? 'true' : undefined}
                  onClick={() => { setLaneId(l.id); box.current?.focus(); }}
                  data-sample-lane={l.id}
                >
                  <SetGlyph name={l.glyph} size={18} className={css.laneGlyph} />
                  <span className={css.laneWords}>
                    <span className={css.laneName}>{l.name}</span>
                    <span className={css.laneTitle}>{l.title}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section className={css.chat} aria-label={`${lane.name}, ${SAMPLE_PROJECT_NAME}`}>
          <header className={css.chatHead}>
            <span className={css.chatName}>{lane.name}</span>
            <span className={css.chatTitle}>{lane.title}</span>
          </header>
          <div ref={thread} className={`${chat.thread} ${css.thread}`} data-sample-thread="">
            {exchanges.map((exchange, i) => <Exchange key={`${lane.id} ${i}`} exchange={exchange} />)}
            {waiting && (
              <>
                <div className={chat.turnUser}>
                  <div className={chat.bubble} data-sample-ask="">{waiting.ask}</div>
                </div>
                <div className={chat.turnAssistant} data-sample-pending="">
                  <Steps steps={[SAMPLE_READING]} live />
                </div>
              </>
            )}
          </div>
          <form className={css.composer} onSubmit={onSubmit}>
            <textarea
              ref={box}
              className={css.box}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={`Write to ${lane.name}`}
              aria-label={`Message ${lane.name}`}
              data-sample-box=""
              autoFocus
            />
            <button
              type="submit"
              className={`${overlay.primary} ${!draft.trim() || pending ? overlay.primaryOff : ''}`}
              disabled={!draft.trim() || !!pending}
              data-sample-send=""
            >
              SEND
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
