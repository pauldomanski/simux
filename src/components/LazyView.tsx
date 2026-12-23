


import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { useStore, type State } from '../store/useStore';
import { afterAttachBurst } from '../lib/attachBurst';

export interface LazyViewComponent<P extends object> {
  (props: P): JSX.Element;
  /** Starts the chunk, once; every later call returns the same promise. */
  preload(): Promise<ComponentType<P>>;
  /** True once the chunk has arrived. */
  loaded(): boolean;
}



export const IDLE_PRELOAD_MS = 1200;

/** Runs `run` when the webview is idle, or after {@link IDLE_PRELOAD_MS} at the
 *  latest. Returns the cancel. */
export function onIdle(run: () => void): () => void {
  const w = typeof window === 'undefined' ? null : window;
  if (!w) return () => undefined;
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(run, { timeout: IDLE_PRELOAD_MS });
    return () => w.cancelIdleCallback(id);
  }
  const id = w.setTimeout(run, IDLE_PRELOAD_MS);
  return () => w.clearTimeout(id);
}

export function lazyView<P extends object>(
  load: () => Promise<ComponentType<P>>,
  /** What stands while the chunk is on its way: nothing, or for a view that
   *  holds a box in a grid, an empty box of the same shape. */
  fallback: ReactNode | ((props: P) => ReactNode) = null,
): LazyViewComponent<P> {
  let pending: Promise<ComponentType<P>> | null = null;
  let ready: ComponentType<P> | null = null;
  const preload = (): Promise<ComponentType<P>> => {
    pending ??= load().then(
      (component) => {
        ready = component;
        return component;
      },
      (error: unknown) => {
        // A failed fetch is not cached: the next want asks again.
        pending = null;
        throw error;
      },
    );
    return pending;
  };
  /* Typed as a plain component of P: `lazy` widens its props with a ref that
   * none of these views takes. One per mount rather than one per view, because
   * `lazy` keeps a rejection for ever: a mount after a failed fetch asks again. */
  const deferred = (): ComponentType<P> => lazy(
    () => preload().then((component) => ({ default: component })),
  ) as unknown as ComponentType<P>;

  function View(props: P): JSX.Element {
    const [direct] = useState(() => ready);
    const [Deferred] = useState(() => (direct ? null : deferred()));
    if (direct) {
      const Direct = direct;
      return <Direct {...props} />;
    }
    const Pending = Deferred as ComponentType<P>;
    return (
      <Suspense fallback={typeof fallback === 'function' ? fallback(props) : fallback}>
        <Pending {...props} />
      </Suspense>
    );
  }
  const view = View as LazyViewComponent<P>;
  view.preload = preload;
  view.loaded = () => ready !== null;
  return view;
}

/** Fetches every view's chunk once the webview is idle after mount. */
export function useIdlePreload(...views: ReadonlyArray<{ preload(): Promise<unknown> }>): void {
  useEffect(() => onIdle(() => {
    for (const view of views) void view.preload().catch(() => undefined);
  }), []);
}

/** An overlay that stays out of the tree until its chunk has arrived or it is
 *  wanted, and then stays in the tree for good, exactly as it did when it was
 *  bundled with the app: every one of these reads its own open flag and draws
 *  nothing while shut. The flag is read here, in a leaf, so opening one does
 *  not re-render the shell around it. */
function DeferredOverlay<P extends object>({
  view,
  wantedBy,
  props,
}: {
  view: LazyViewComponent<P>;
  wantedBy: (state: State) => boolean;
  props: P;
}): JSX.Element | null {
  const wanted = useStore(wantedBy);
  const [shown, setShown] = useState(() => wanted || view.loaded());
  /* Sticky, and set during render so a press before the chunk has arrived
   * mounts the view in the same commit that raised its flag. */
  if (wanted && !shown) setShown(true);
  useEffect(() => {
    if (shown) return undefined;
    let live = true;
    /* AFTER THE LAUNCH'S ATTACH BURST (speed pass, 17 Oct 2026): ten chunks fetched while 47 lanes attach crowd the same
     * window; a press before then still mounts the view at once, above. */
    const cancel = afterAttachBurst(() => {
      view.preload().then(() => { if (live) setShown(true); }, () => undefined);
    }, IDLE_PRELOAD_MS);
    return () => {
      live = false;
      cancel();
    };
  }, [shown, view]);
  if (!shown) return null;
  const View = view;
  return <View {...props} />;
}

/* NOR DOES THE SHELL RE-RENDER THE OVERLAYS (snappy round, 3 Oct 2026). The
 * shell renders on every lane switch and every inbox door, and each of its ten
 * overlays then rendered with it, its view and what that view draws, though
 * none of them had anything new to show: 30 of the 149 renders of a rail tray
 * press on ship L. Each overlay reads its own flag from the store, so the shell's render
 * is never the news; memoised, an overlay renders when its flag, its view or
 * one of its props changes. The shell hands it stable values (App.tsx) for
 * that compare to hold. The inner function keeps its name, so the render
 * counter in tests/perfRenders.test.tsx still counts it by name. */
const MemoOverlay = memo(DeferredOverlay) as typeof DeferredOverlay;
export { MemoOverlay as DeferredOverlay };
