

import { useMemo } from 'react';
import { answerAsk } from '../../../lib/ask';
import { askGeneration } from '../../../lib/askMemory';
import { answerBody, rowAnswerHeadline, rowHost, rowId, type AnswerRowRead } from '../../../lib/answers';
import { lanePane } from '../../../lib/reply';
import type { StageNote } from '../../../lib/stageNote';
import { useStore } from '../../../store/useStore';
import { ReplyScope, type ReplyTarget } from '../../inbox/AskCard';
import { EvalKeys, LightTableKey } from '../../prototype/PrototypeKey';
import type { KindProps } from '../types';
import LightTable from './LightTable';
import { lightTableDraws } from './lightTableParts.ts';

function GalleryOnStage({ row, body, note, onClose, doorsSlot }: {
  row: AnswerRowRead;
  body: string;
  note: StageNote | null;
  onClose: () => void;
  doorsSlot: HTMLElement | null;
}): JSX.Element {
  const form = useMemo(() => answerAsk(body)!, [body]);
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const host = note?.host ?? rowHost(row);
  const ptyId = lanePane(projects, sessions, { host, lane: row.lane });
  const target = useMemo<ReplyTarget>(() => ({
    host,
    lane: row.lane,
    note: row.file,
    ptyId,
    id: rowId(row),
    generation: askGeneration(body),
    headline: rowAnswerHeadline(row),
  }), [host, row, ptyId, body]);
  const filing = target.generation ?? '';
  /* NO onDelivered: a send files the whole answer through the scope's own default, which ticks the note's group, so an
   * eval filed more than once under one question leaves his inbox whole, as on the eval screen. */
  return (
    <ReplyScope key={filing} target={target}>
      <LightTable
        key={filing}
        form={form}
        body={answerBody(body)}
        target={target}
        {...(row.reply === undefined ? {} : { sentReply: row.reply })}
        onClose={onClose}
        doorsSlot={doorsSlot}
      />
    </ReplyScope>
  );
}

/* PROTOTYPE THIS (lib/prototypeThis): the picture in front gets its key in the sheet's head, on the light table and on the
 * eval screen alike (components/prototype/PrototypeKey). */
export default function GalleryPresenter({ where, row, note, onClose, doorsSlot, today }: KindProps): JSX.Element {
  const body = row !== null && typeof row.body === 'string' ? row.body : null;
  const draws = useMemo(() => body !== null && lightTableDraws(answerAsk(body)), [body]);
  if (where !== 'stage') return <>{today}</>;
  if (row === null || body === null || !draws) {
    return (
      <>
        {today}
        <EvalKeys row={row} note={note} doorsSlot={doorsSlot} />
      </>
    );
  }
  return (
    <>
      <GalleryOnStage row={row} body={body} note={note} onClose={onClose} doorsSlot={doorsSlot} />
      <LightTableKey row={row} note={note} doorsSlot={doorsSlot} />
    </>
  );
}
