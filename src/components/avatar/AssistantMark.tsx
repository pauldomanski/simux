

import { memo, useId, useMemo } from 'react';
import { cleanSvg } from './glyphSet';
import { ASSISTANT_MARK_SHAPES } from './assistantMarkShapes';

/** Her mark is drawn under this many points. From it up a surface draws her swirl, as it did before the badge. */
export const ASSISTANT_MARK_UNDER_PX = 56;

/** Under 23 points the 18 box is drawn, from 23 to under 34 the 28 box, from 34 up the 40 box (the note's sizes). */
const BOX_18_UNDER_PX = 23;
const BOX_28_UNDER_PX = 34;

/** Each drawing as the app puts a file inline: no title, no fixed size, hidden from the accessibility tree. */
const DRAWN = {
  box18: cleanSvg(ASSISTANT_MARK_SHAPES.box18),
  box28: cleanSvg(ASSISTANT_MARK_SHAPES.box28),
  box40: cleanSvg(ASSISTANT_MARK_SHAPES.box40),
};

/** One drawing at the size asked, its one gradient under an id of this mark's own: the linearGradient's id and every
 *  `url(#...)` in the drawing name that id. The viewBox is the file's. */
function drawnAt(svg: string, size: number, gid: string): string {
  return svg
    .replace('<svg', `<svg width="${size}" height="${size}"`)
    .replace(/(<linearGradient\b[^>]*?\sid=")[^"]*"/, `$1${gid}"`)
    .replace(/url\(#[^)]*\)/g, `url(#${gid})`);
}

interface Props {
  /** The size asked, in CSS pixels (points). */
  size: number;
  className?: string;
  /** The lane address a face is drawn for, where her mark is a lane's face: carried as `data-glyph`, as every face of
   *  the set carries its file's name. */
  name?: string;
}

/** Drawn at the size it is given. The line height is none, so the drawing fills the box from its top left corner with
 *  no line of text's room around it. */
function AssistantMarkBody({ size, className, name }: Props): JSX.Element {
  /* The id React hands this mark, in the note's own form: nothing but letters and digits. */
  const gid = `assistantG${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const html = useMemo(() => {
    const svg = size < BOX_18_UNDER_PX ? DRAWN.box18 : size < BOX_28_UNDER_PX ? DRAWN.box28 : DRAWN.box40;
    return drawnAt(svg, size, gid);
  }, [size, gid]);
  return (
    <span
      className={className}
      data-assistant-mark=""
      data-glyph={name}
      aria-hidden="true"
      style={{ display: 'block', flex: 'none', width: size, height: size, lineHeight: 0 }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

const AssistantMark = memo(AssistantMarkBody);
export default AssistantMark;
