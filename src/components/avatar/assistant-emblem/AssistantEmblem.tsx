

import { memo, useId, useMemo } from 'react';
import { cleanSvg } from '../glyphSet';
import { ASSISTANT_SWIRL } from './assistantEmblemShapes';

/** Under 23 points the 18 box is drawn, from 23 to under 34 the 28 box, from 34 up the 40 box (her badge's sizes). */
const BOX_18_UNDER_PX = 23;
const BOX_28_UNDER_PX = 34;
/** The plate's edge, in points: the drawing shows the window inside it. */
const RIM_PX = 1;

/** One drawing at the size asked, inside the plate's rim, its one gradient under an id of this emblem's own. */
function drawnAt(svg: string, size: number, gid: string): string {
  const inner = Math.max(0, size - 2 * RIM_PX);
  return svg
    .replace(/viewBox="0 0 (\d+) (\d+)"/, (_all, w: string, h: string) => (
      `viewBox="${RIM_PX} ${RIM_PX} ${Number(w) - 2 * RIM_PX} ${Number(h) - 2 * RIM_PX}"`))
    .replace('<svg', `<svg width="${inner}" height="${inner}"`)
    .replace(/(<linearGradient\b[^>]*?\sid=")[^"]*"/, `$1${gid}"`)
    .replace(/url\(#[^)]*\)/g, `url(#${gid})`);
}

interface Props {
  /** The plate's size, in CSS pixels (points). */
  size: number;
  /** The plate's picture class: the box inside the edge. */
  className?: string;
  /** The lane address her face is drawn for, carried as `data-glyph` as every face carries its file's name. */
  name?: string;
}

function AssistantEmblemBody({ size, className, name }: Props): JSX.Element {
  const gid = `assistantE${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const html = useMemo(() => {
    const svg = cleanSvg(size < BOX_18_UNDER_PX ? ASSISTANT_SWIRL.box18 : size < BOX_28_UNDER_PX ? ASSISTANT_SWIRL.box28 : ASSISTANT_SWIRL.box40);
    return drawnAt(svg, size, gid);
  }, [size, gid]);
  return (
    <span
      className={className}
      data-assistant-emblem="swirl"
      data-glyph={name}
      aria-hidden="true"
      style={{ lineHeight: 0 }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

const AssistantEmblem = memo(AssistantEmblemBody);
export default AssistantEmblem;
