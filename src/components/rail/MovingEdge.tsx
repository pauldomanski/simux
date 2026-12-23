

import { useEffect, useState } from 'react';
import css from './MovingEdge.module.css';

const TAIL = Array.from({ length: 16 }, (_, k) => k);
const INNER = Array.from({ length: 6 }, (_, k) => k);

/** Is the window hidden right now? The page's own reading, never a guess. */
function useWindowHidden(): boolean {
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden === true);
  useEffect(() => {
    const read = () => setHidden(document.hidden === true);
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, []);
  return hidden;
}

export default function MovingEdge(): JSX.Element {
  const still = useWindowHidden();
  return (
    <span className={css.edge} data-moving-edge="" aria-hidden="true" {...(still ? { 'data-edge-still': '' } : {})}>
      <span className={css.ring}>
        {TAIL.map((k) => <i key={k} className={`${css.seg} ${css[`o${k}`]}`} />)}
        <i className={`${css.seg} ${css.f1}`} />
        <i className={`${css.seg} ${css.f2}`} />
      </span>
      <span className={css.inner}>
        {INNER.map((k) => <i key={k} className={`${css.seg} ${css[`i${k}`]}`} />)}
      </span>
    </span>
  );
}
