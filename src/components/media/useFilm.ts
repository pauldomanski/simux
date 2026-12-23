/**
 * ONE FILM'S FETCH, AS A HOOK. The cache is `lib/filmCache`; this only lets a
 * component redraw as the bytes arrive. `start` fetches it now, ahead of any
 * prefetch; without it the hook only reads what is already held, which is what
 * the big view does so it never opens a second download of the same film.
 */

import { useEffect, useState } from 'react';
import { fetchFilm, FILM_IDLE, peekFilm, watchFilm, type FilmLoad } from '../../lib/filmCache';

export function useFilm(address: string | undefined, start: boolean, stream = false): FilmLoad {
  const [load, setLoad] = useState<FilmLoad>(() => (
    address === undefined ? FILM_IDLE : peekFilm(address)
  ));
  useEffect(() => {
    if (address === undefined) { setLoad(FILM_IDLE); return undefined; }
    const stop = watchFilm(address, setLoad);
    setLoad(start ? fetchFilm(address, stream ? { stream: true } : undefined) : peekFilm(address));
    return stop;
  }, [address, start, stream]);
  return load;
}
