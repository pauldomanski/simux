import { useEffect, useRef, useState } from 'react';
import type { ReadableLocation } from '../../types/estate';
import { queueThumbnail, requestThumbnail, thumbnailKey, thumbnailSrc, type ThumbnailResult } from '../../lib/fileThumbnail';
import css from './FilesOverlay.module.css';
import { useTip } from '../../lib/tips';

/** `retry` false draws a failure as the mark alone, for a thumbnail that sits
 *  inside a control of its own (a Search tile is one button), where a Retry
 *  button would be a button inside a button. */
type Props = { location: ReadableLocation; revision?: string; label: string; mark: string; compact?: boolean; retry?: boolean };
export function FileThumbnail({ location, revision, label, mark, compact = false, retry = true }: Props): JSX.Element {
  const tip = useTip();
  const frame = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; result?: ThumbnailResult; decoded?: boolean }>({ key: '' });
  const key = `${thumbnailKey(location, revision, compact ? 64 : 480)}:${attempt}`;
  const current = state.key === key ? state : undefined;
  const result = current?.result;
  const supported = /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|avif|pdf|mp4|mov|m4v|webm|mkv|avi)$/i.test(location.path);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setNear(true); observer.disconnect(); }
    }, { rootMargin: '200px' });
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!near || !supported) return;
    let stopped = false;
    let cancel: (() => void) | null = null;
    setState({ key });
    const work = async () => {
      const read = async (force: boolean): Promise<ThumbnailResult> => {
        let answer = await requestThumbnail(location, revision, compact ? 64 : 480, force);
        while (answer.kind === 'preparing' && !stopped) {
          await new Promise<void>(resolve => setTimeout(resolve, 1000));
          if (stopped) return answer;
          answer = await requestThumbnail(location, revision, compact ? 64 : 480, force);
        }
        return answer;
      };
      let answer = await read(attempt > 0);
      if (stopped) return;
      if (answer.kind === 'failed' && answer.retryable) {
        await new Promise<void>(resolve => { setTimeout(resolve, 500); });
        if (stopped) return;
        answer = await read(true);
      }
      if (!stopped) setState({ key, result: answer });
    };
    const enqueue = () => {
      if (stopped) return;
      cancel = queueThumbnail(location, work);
      if (!cancel && !stopped) setTimeout(enqueue, 300);
    };
    enqueue();
    return () => { stopped = true; cancel?.(); /* Let an active retry settle and release its slot. */ };
  // The serialized key includes every request input; object identity does not.
  }, [key, near, attempt, supported]);
  useEffect(() => {
    if (attempt !== 0 || result?.kind !== 'failed' || !result.reason.startsWith('Image could not')) return;
    const timer = setTimeout(() => setAttempt(1), 500);
    return () => clearTimeout(timer);
  }, [key, attempt, result]);
  const status = !supported ? 'unsupported' : result?.kind === 'ready' ? (current?.decoded ? 'ready' : 'loading') : result?.kind ?? (near ? 'loading' : 'idle');
  return <span ref={frame} className={compact ? css.thumbnailCompact : css.thumbnail}
    data-thumbnail-state={status} aria-busy={status === 'loading'}>
    {result?.kind === 'ready' && <img key={`${key}:${attempt}`} src={thumbnailSrc(result)} alt={label}
      className={css.thumbnailImage} style={{ visibility: current?.decoded ? 'visible' : 'hidden' }}
      onLoad={event => {
        const image = event.currentTarget;
        const decode = typeof image.decode === 'function' ? image.decode() : Promise.resolve();
        void decode.then(() => setState(value => value.key === key ? { ...value, decoded: true } : value))
          .catch(() => setState(value => value.key === key ? { key, result: { kind: 'failed', reason: 'Image could not be decoded', retryable: true } } : value));
      }}
      onError={() => setState(value => value.key === key ? { key, result: { kind: 'failed', reason: 'Image could not be decoded', retryable: true } } : value)} />}
    {status !== 'ready' && (compact && status === 'failed' && retry
      ? <button type="button" className={css.mark} aria-label="Retry preview"
          data-tip={tip(result?.kind === 'failed' ? result.reason : undefined)} onClick={() => setAttempt(value => value + 1)}>{mark}</button>
      : <span className={`${css.mark} ${compact ? '' : css.previewMark}`} aria-hidden="true">{mark}</span>)}
    {status === 'loading' && <span className="sr-only">Loading preview</span>}
    {status === 'failed' && !compact && retry && <span className={css.thumbnailFailure}>
      <span>The preview did not load.</span>
      <button type="button" aria-label="Retry preview" data-tip={tip(result?.kind === 'failed' ? result.reason : undefined)} onClick={() => setAttempt(value => value + 1)}>Retry</button>
    </span>}
  </span>;
}
