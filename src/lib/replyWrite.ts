


import { answerCategory, answerOptions } from './answers';
import {
  answerAsk, composeAskReply, replyBoxText, replyFileRequest,
  type AskMarks, type AskPicks, type AskWords,
} from './replyGrammar';

export const REPLY_CHANNELS = ['phone', 'desktop'] as const;
export type ReplyChannel = typeof REPLY_CHANNELS[number];

/** One reply as the phone API hands it over. Exactly one of `option` and `ask`
 *  may be present; `text` is his note (the reply box), `attachments` are paths
 *  already on the estate host. */
export interface ReplyWriteRequest {
  lane: string;
  note: string;
  channel: ReplyChannel;
  /** A decision's option, zero based, in the order the note lists them. */
  option?: number;
  ask?: { picks: AskPicks; words?: AskWords; marks?: AskMarks };
  text?: string;
  attachments?: readonly string[];
}

export type ComposedReply =
  | {
    kind: 'composed'; lane: string; note: string; channel: ReplyChannel;
    body: string; name: string; bytes: string;
  }
  | { kind: 'refused'; detail: string };

const refused = (detail: string): ComposedReply => ({ kind: 'refused', detail });

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Read an untrusted JSON value into a request, or say why not. */
export function readReplyWriteRequest(raw: unknown): ReplyWriteRequest | string {
  if (!isRecord(raw)) return 'the request is not a JSON object';
  const { lane, note, channel, option, ask, text, attachments } = raw;
  if (typeof lane !== 'string' || lane === '') return 'lane is required';
  if (typeof note !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(note) || note.includes('..')) {
    return 'note must be the note\'s own file name';
  }
  if (typeof channel !== 'string' || !(REPLY_CHANNELS as readonly string[]).includes(channel)) {
    return `channel must be one of ${REPLY_CHANNELS.join(', ')}`;
  }
  if (option !== undefined && (typeof option !== 'number' || !Number.isInteger(option) || option < 0)) {
    return 'option must be a zero based whole number';
  }
  if (option !== undefined && ask !== undefined) return 'a reply carries an option or ask answers, never both';
  if (text !== undefined && typeof text !== 'string') return 'text must be a string';
  if (attachments !== undefined && !isStrings(attachments)) return 'attachments must be a list of paths';
  let form: ReplyWriteRequest['ask'];
  if (ask !== undefined) {
    if (!isRecord(ask) || !isRecord(ask.picks) || !Object.values(ask.picks).every(isStrings)) {
      return 'ask.picks must map each question id to a list of labels';
    }
    if (ask.words !== undefined && (!isRecord(ask.words) || !Object.values(ask.words).every((w) => typeof w === 'string'))) {
      return 'ask.words must map each question id to a string';
    }
    if (ask.marks !== undefined && !isRecord(ask.marks)) return 'ask.marks must be an object';
    form = {
      picks: ask.picks as AskPicks,
      ...(ask.words !== undefined ? { words: ask.words as AskWords } : {}),
      ...(ask.marks !== undefined ? { marks: ask.marks as AskMarks } : {}),
    };
  }
  return {
    lane, note, channel: channel as ReplyChannel,
    ...(option !== undefined ? { option: option as number } : {}),
    ...(form !== undefined ? { ask: form } : {}),
    ...(text !== undefined ? { text: text as string } : {}),
    ...(attachments !== undefined ? { attachments: attachments as string[] } : {}),
  };
}

/** The reply's body, name and file bytes, composed by the app's own calls
 *  against the note as it stands on disk (`noteText`) at clock `at`. */
export function composeReplyFile(req: ReplyWriteRequest, noteText: string, at: number): ComposedReply {
  let picked = '';
  if (req.option !== undefined) {
    const options = answerCategory(noteText, req.note, req.lane) === 'DECISION' ? answerOptions(noteText) : [];
    if (options.length === 0) return refused('that note is not a decision with options');
    const option = options[req.option];
    if (option === undefined) return refused(`that decision has ${options.length} options`);
    picked = option;
  } else if (req.ask !== undefined) {
    const form = answerAsk(noteText);
    if (form === null) return refused('that note carries no ask form');
    picked = composeAskReply(form, req.ask.picks, req.ask.words ?? {}, false, req.ask.marks ?? {});
  }
  const body = replyBoxText(picked, req.text ?? '', req.attachments ?? []);
  if (body.trim() === '') return refused('there is nothing to send');
  const file = replyFileRequest({ lane: req.lane, note: req.note, text: body, at });
  return {
    kind: 'composed', lane: req.lane, note: req.note, channel: req.channel,
    body, name: file.name, bytes: file.text,
  };
}
