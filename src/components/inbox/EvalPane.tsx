


import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../store/useStore';
import { answerAsk, type AskForm } from '../../lib/ask';
import { askGeneration } from '../../lib/askMemory';
import {
  answerBody, answerPath, noteRowOf, rowAnswerHeadline, rowHost, rowId, type AnswerRowRead,
} from '../../lib/answers';
import { loadDoc } from '../../lib/doc';
import { lanePane } from '../../lib/reply';
import { EVAL_WORDS } from '../../lib/evalReview';
import type { Pane } from '../../types/estate';
import type { ReplyTarget } from './AskCard';
import EvalScreen, { EvalScreenMessage } from '../eval/EvalScreen';

export interface EvalPaneProps {
  pane: Pane;
  paneIndex: number;
  multi: boolean;
  focused: boolean;
  span: boolean;
  /** Where the screen's own close goes, for an eval that stands somewhere other than its own tab (the stage prototype's
   *  note on the stage, lib/stageNote). Absent: the tab that holds this pane closes. */
  onClose?: () => void;
}

/** What the tab says when its note is not in the inbox listing, in words. */
export const EVAL_PANE_GONE = EVAL_WORDS.gone;
export const EVAL_PANE_LOADING = EVAL_WORDS.loading;

type BodyRead = { kind: 'reading' } | { kind: 'read'; text: string } | { kind: 'failed' };

interface Held {
  row: AnswerRowRead;
  text: string;
  form: AskForm;
}

export default function EvalPane({ pane, multi, focused, span, onClose }: EvalPaneProps): JSX.Element {
  const of = pane.evalOf;
  const feed = useStore((s) => s.answers);
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const closeTab = useStore((s) => s.closeTab);
  const row = useMemo(() => (of === undefined ? undefined : noteRowOf(feed, of)), [feed, of]);

  /* THE BODY, from the listing when it carried one and read once when it did
   * not (a note past the listing's size ceiling travels without it). */
  const [read, setRead] = useState<BodyRead | null>(null);
  const [tries, setTries] = useState(0);
  const listed = row !== undefined && typeof row.body === 'string' ? row.body : null;
  useEffect(() => {
    if (of === undefined || listed !== null || row === undefined) return undefined;
    let live = true;
    setRead({ kind: 'reading' });
    void loadDoc({ kind: 'remote', host: of.host, path: answerPath(of.lane, of.file) }, 'text').then((load) => {
      if (!live) return;
      setRead(load.kind === 'text' ? { kind: 'read', text: load.text } : { kind: 'failed' });
    }, () => {
      /* A READ THAT THREW IS A READ THAT FAILED, said with its one way on,
       * never a tab left saying it is loading. */
      if (live) setRead({ kind: 'failed' });
    });
    return () => { live = false; };
  }, [of?.host, of?.lane, of?.file, listed === null, row === undefined, tries]);
  const text = listed ?? (read?.kind === 'read' ? read.text : null);
  const form = useMemo(() => (text === null ? null : answerAsk(text)), [text]);

  const held = useRef<Held | null>(null);
  if (row !== undefined && text !== null && form !== null) {
    held.current = { row, text, form };
  }
  const now = held.current;

  const close = useCallback(() => {
    if (onClose !== undefined) { onClose(); return; }
    const state = useStore.getState();
    const sess = state.sessions[state.agent];
    const index = sess?.tabs.findIndex((tab) => tab.panes.some((p) => p.id === pane.id)) ?? -1;
    if (index >= 0) closeTab(index);
  }, [closeTab, pane.id, onClose]);

  const cls = ['sidePane', multi && focused ? 'sidePaneFocused' : '', span ? 'sidePaneSpan' : ''].join(' ');
  let body: JSX.Element;
  if (now !== null) {
    const headline = rowAnswerHeadline(now.row);
    const host = of?.host ?? rowHost(now.row);
    const target: ReplyTarget = {
      host,
      lane: now.row.lane,
      note: now.row.file,
      ptyId: lanePane(projects, sessions, { host, lane: now.row.lane }),
      id: rowId(now.row),
      generation: askGeneration(now.text),
      headline,
    };
    /* THE REPLY ON FILE, from the listing as it stands now: a reply he sends
     * here comes back on the next sweep and the tab reads it as answered. */
    const reply = row?.reply ?? now.row.reply;
    body = (
      <EvalScreen
        form={now.form}
        body={answerBody(now.text)}
        target={target}
        onClose={close}
        {...(reply === undefined ? {} : { sentReply: reply })}
      />
    );
  } else if (of === undefined || (feed.kind === 'read' && row === undefined)) {
    body = <EvalScreenMessage state="gone" words={EVAL_WORDS.gone} action={{ label: EVAL_WORDS.closeTab, press: close }} />;
  } else if (read?.kind === 'failed' || (text !== null && form === null)) {
    body = (
      <EvalScreenMessage
        state="failed"
        words={EVAL_WORDS.failed}
        action={{ label: EVAL_WORDS.tryAgain, press: () => setTries((n) => n + 1) }}
      />
    );
  } else {
    body = <EvalScreenMessage state="loading" words={EVAL_WORDS.loading} busy />;
  }
  

  return (
    <div className={cls} data-closed-card data-eval-pane={of === undefined ? '' : `${of.lane}/${of.file}`}>
      {body}
    </div>
  );
}
