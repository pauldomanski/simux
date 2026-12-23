

import { useCallback, useState, type SyntheticEvent } from 'react';

export interface ReplyFade {
  'data-cardfoot-scrolled'?: '';
  onScrollCapture: (event: SyntheticEvent<HTMLElement>) => void;
  onInput: (event: SyntheticEvent<HTMLElement>) => void;
}



export function useReplyFade(): ReplyFade {
  const [scrolled, setScrolled] = useState(false);
  const read = useCallback((event: SyntheticEvent<HTMLElement>) => {
    const field = event.target;
    if (field instanceof HTMLTextAreaElement && field.hasAttribute('data-reply-input')) setScrolled(field.scrollTop > 0);
  }, []);
  return scrolled
    ? { 'data-cardfoot-scrolled': '', onScrollCapture: read, onInput: read }
    : { onScrollCapture: read, onInput: read };
}
