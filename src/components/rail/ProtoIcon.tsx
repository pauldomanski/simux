

import { useState, type JSX } from 'react';
import { openLaneProto, PROTO_GLYPH, PROTO_KEY_WORDS, protoArrives, type LaneProto } from '../../lib/laneProto';
import { useTip } from '../../lib/tips';
import SetGlyph from '../avatar/SetGlyph';
import css from './ProtoIcon.module.css';

/** The glyph's side and its press's, in CSS pixels. */
export const PROTO_ICON_PX = 15;

export default function ProtoIcon({ proto, place }: { proto: LaneProto; place: 'row' | 'assistant' }): JSX.Element {
  const tip = useTip();
  /* Read once, as it mounts: a row drawn again later never plays it twice. */
  const [arrives, setArrives] = useState(() => protoArrives(proto));
  return (
    <button
      type="button"
      className={`${css.icon} ${place === 'assistant' ? css.assistant : ''} ${arrives ? css.arrive : ''}`}
      data-proto-icon={place}
      data-proto-arrived={arrives ? '' : undefined}
      aria-label={PROTO_KEY_WORDS.open}
      data-tip={tip(PROTO_KEY_WORDS.open)}
      onClick={(e) => { e.stopPropagation(); openLaneProto(proto); }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onAnimationEnd={() => setArrives(false)}
    >
      <SetGlyph name={PROTO_GLYPH} size={PROTO_ICON_PX} />
    </button>
  );
}
