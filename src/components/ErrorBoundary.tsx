


import { Component, type ErrorInfo, type ReactNode } from 'react';
import { errorMessage, noteRenderError, oneLine, stackFrames } from '../lib/errorJournal';
import css from './ErrorBoundary.module.css';

/** Every region with a boundary, as the journal names it. */
export type BoundaryRegion =
  | 'app'
  | 'bottom-bar'
  | 'bottom-bar-pills'
  | 'terminal-area'
  | 'terminal-pane'
  | 'inbox-pane'
  | 'doc-pane'
  | 'eval-pane'
  | 'chooser-pane'
  | 'inbox-tray'
  | 'page-chat';

 
export const REGION_WORDS: Record<BoundaryRegion, string> = {
  app: 'SIMUX could not draw this window.',
  'bottom-bar': 'The bottom bar could not draw.',
  'bottom-bar-pills': 'The background counts could not draw.',
  'terminal-area': "This lane's terminal area could not draw.",
  'terminal-pane': 'This terminal could not draw.',
  'inbox-pane': 'This inbox could not draw.',
  'doc-pane': 'This document could not draw.',
  'eval-pane': 'This review could not draw.',
  'chooser-pane': 'This pane could not draw.',
  'inbox-tray': 'The inbox tray could not draw.',
  'page-chat': 'This chat could not draw.',
};

/** The line under the region's sentence, for every region but the root. */
export const REST_STILL_WORKS = 'The rest of SIMUX still works.';

/** The one control on the fallback. */
export const TRY_AGAIN = 'Try again';

/** How many component stack lines the fallback shows. */
export const FALLBACK_FRAMES = 5;

interface Props {
  region: BoundaryRegion;
  /** The pane spanned the tri layout's bottom row, so its fallback does too. */
  span?: boolean;
  /** One quiet line in the region's place instead of the panel, for a region one line high inside
   *  a region that still works (the pills row inside the dock). */
  quiet?: boolean;
  /** A failed region draws again by itself when this moves (the pills scope, which moves on a lane
   *  switch). */
  retryKey?: string;
  /** A failed region draws again by itself on the next window resize. */
  retryOnResize?: boolean;
  children?: ReactNode;
}

interface State {
  error: unknown;
  failed: boolean;
  componentStack: string | null;
}

export class RegionBoundary extends Component<Props, State> {
  state: State = { error: null, failed: false, componentStack: null };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error, failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    const componentStack = typeof info?.componentStack === 'string' ? info.componentStack : null;
    this.setState({ componentStack });
    noteRenderError(this.props.region, error, componentStack);
    this.armResize();
  }

  /* A pane that became another kind (a chooser pointed at the inbox) is a new
   * thing to draw, so the old failure does not stand over it; nor does it stand
   * over a new retryKey (the pills row on another lane). */
  componentDidUpdate(prev: Props): void {
    if (!this.state.failed) return;
    if (prev.region !== this.props.region || prev.retryKey !== this.props.retryKey) this.reset();
  }

  componentWillUnmount(): void {
    this.disarmResize();
  }

  /** The window resize listener, armed only while a region that asks for it is failed. */
  private resizeArmed = false;

  private readonly onResize = (): void => {
    if (this.state.failed) this.reset();
  };

  private armResize(): void {
    if (this.props.retryOnResize !== true || this.resizeArmed) return;
    window.addEventListener('resize', this.onResize);
    this.resizeArmed = true;
  }

  private disarmResize(): void {
    if (!this.resizeArmed) return;
    window.removeEventListener('resize', this.onResize);
    this.resizeArmed = false;
  }

  private readonly reset = (): void => {
    this.disarmResize();
    this.setState({ error: null, failed: false, componentStack: null });
  };

  render(): ReactNode {
    if (!this.state.failed) return this.props.children ?? null;
    if (this.props.quiet === true) {
      return (
        <span className={css.quiet} data-render-error={this.props.region}>
          {REGION_WORDS[this.props.region]}
        </span>
      );
    }
    return (
      <RegionFallback
        region={this.props.region}
        span={this.props.span === true}
        error={this.state.error}
        componentStack={this.state.componentStack}
        onRetry={this.reset}
      />
    );
  }
}

/** The quiet panel that stands in the failed region's place. Reads the error
 *  defensively: a fallback that threw would take the region above it too. */
function RegionFallback({ region, span, error, componentStack, onRetry }: {
  region: BoundaryRegion;
  span: boolean;
  error: unknown;
  componentStack: string | null;
  onRetry: () => void;
}): JSX.Element {
  const frames = stackFrames(componentStack).slice(0, FALLBACK_FRAMES).map(oneLine);
  const root = region === 'app';
  const panel = (
    <div
      className={`${css.panel} ${span ? css.span : ''} ${root ? css.rootPanel : ''}`}
      role="alert"
      data-render-error={region}
    >
      <p className={css.words}>{REGION_WORDS[region]}</p>
      {!root && <p className={css.rest}>{REST_STILL_WORKS}</p>}
      <p className={`mono ${css.message}`} data-render-error-message="">{errorMessage(error)}</p>
      {frames.length > 0 && (
        <pre className={`mono ${css.stack}`} data-render-error-stack="">{frames.join('\n')}</pre>
      )}
      <button type="button" className={`mono ${css.again}`} onClick={onRetry} data-render-error-retry="">
        {TRY_AGAIN}
      </button>
    </div>
  );
  if (!root) return panel;
  return <div className={css.window} data-render-error-window="">{panel}</div>;
}

export default RegionBoundary;
