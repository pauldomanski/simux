

import { useCallback, useEffect, useRef } from 'react';
import type { ReplyScopeValue } from '../../inbox/AskCard';
import { sentTimeOf } from './cardFootLook';
import { dropAnswer, keepAnswer, keptAnswerOf, replyParts, replyPictureOf, type KeptPicture } from './replyPictures';

export interface ActionFootAnswer {
  label: string | null;
  words: string;
  pictures: readonly KeptPicture[];
  at: number | null;
  pending: boolean;
  waiting: boolean;
}

const KEYS = new Set(['Done', 'Could not']);

/** The press's own keeper, which the answer calls the moment it goes, and `read`: his answer as the card's foot draws
 *  it, or null while the keys and the box stand. */
export function useActionFoot(key: string, scope: ReplyScopeValue, reply: string | undefined): {
  keep: (label: string) => void;
  read: (sentWith: string | null, landed: boolean, steps: readonly string[]) => ActionFootAnswer | null;
} {
  const attempt = scope.attemptState;
  useEffect(() => {
    if (attempt === 'failed') dropAnswer(key);
  }, [attempt, key]);
  const fresh = useRef(reply === undefined && keptAnswerOf(key) === null);
  const { draft, attachments } = scope;
  const keep = useCallback((label: string) => {
    keepAnswer(key, {
      label: KEYS.has(label) ? label : null,
      words: draft.trim(),
      pictures: attachments.filter((item) => item.state === 'uploaded')
        .map((item) => ({ name: item.name, src: replyPictureOf(item.id) })),
    });
  }, [key, draft, attachments]);
  const read = (sentWith: string | null, landed: boolean, steps: readonly string[]): ActionFootAnswer | null => {
    const kept = keptAnswerOf(key);
    const live = kept !== null && attempt !== 'failed' && attempt !== 'idle';
    const fromRow = reply === undefined || reply.trim() === '' ? null : replyParts(reply, steps);
    if (sentWith === null && !live && fromRow === null) return null;
    const moving = attempt === 'submitting' || attempt === 'delivering' || attempt === 'queued';
    const pending = sentWith !== null ? !landed : fromRow === null && moving;
    return {
      label: (sentWith !== null && KEYS.has(sentWith) ? sentWith : null) ?? kept?.label ?? fromRow?.label ?? null,
      words: kept?.words ?? fromRow?.words ?? '',
      pictures: kept?.pictures ?? (fromRow?.paths ?? []).map((path) => ({ name: path.split('/').pop() || path, src: null })),
      at: sentTimeOf(key, !pending, fresh.current),
      pending,
      waiting: pending && attempt === 'queued',
    };
  };
  return { keep, read };
}
