


import type { Pane } from '../../types/estate';
import DocPane from '../terminal/DocPaneView';
import css from './StageDocument.module.css';

export interface StageDocumentProps {
  /** The held document pane the piece names. */
  pane: Pane;
  /** The card head's doors slot; the document portals Copy and its one menu into it. Null draws no doors yet. */
  doorsSlot: HTMLElement | null;
}

export default function StageDocument({ pane, doorsSlot }: StageDocumentProps): JSX.Element {
  return (
    <div className={css.box} data-lane-stage-document="">
      <DocPane
        pane={pane}
        paneIndex={-1}
        multi={false}
        focused={false}
        span={false}
        stage={{ doorsSlot }}
      />
    </div>
  );
}
