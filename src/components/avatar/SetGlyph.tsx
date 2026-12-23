/* ONE GLYPH OF THE SET, DRAWN INLINE so it takes currentColor (the full look, 9 Oct 2026).
 *
 * The markup is the file's own, from glyphSet.ts, and it is drawn as the file draws it: inline, so the theme's tone is
 * the glyph's tone. Any id the file declares (a mask, a gradient) is made unique to this drawing first, so two copies on
 * one page never share one. The glyph is decoration: the control it sits in carries the words.
 */
import { memo, useId, useMemo, type CSSProperties } from 'react';
import { scopeIds, setGlyph, type FacePicture, type ProjectMark } from './glyphSet';
import styles from './Plate.module.css';

/** An id React hands out, as a word an SVG id may carry. */
function useSvgSuffix(): string {
  return useId().replace(/[^A-Za-z0-9_-]/g, '');
}

/** MEMOISED (tests/perfRenders): its props are plain words and numbers, so a header's keys that render again on a lane
 *  switch no longer draw their glyphs again when nothing about the glyph changed. */
export const GlyphMarkup = memo(function GlyphMarkup(props: { svg: string; name: string; size: number; className?: string }): JSX.Element {
  const { svg, name, size, className } = props;
  const suffix = useSvgSuffix();
  const html = useMemo(() => scopeIds(svg, suffix), [svg, suffix]);
  return (
    <span
      className={className ? `${styles.setGlyph} ${className}` : styles.setGlyph}
      data-glyph={name}
      style={{ width: size, height: size }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

/** A glyph of the set by its file name, at a size in CSS pixels. Draws nothing for a name the set does not hold. */
const SetGlyph = memo(function SetGlyph(props: { name: string; size: number; className?: string }): JSX.Element | null {
  const svg = setGlyph(props.name);
  if (svg === null) return null;
  return <GlyphMarkup svg={svg} name={props.name} size={props.size} className={props.className} />;
});
export default SetGlyph;

/**
 * A project's mark. A line mark is drawn inline like any glyph; a picture (white on clear) is drawn as a MASK over the
 * current colour, so it takes the theme's tone like the rest of the set.
 */
export function ProjectMarkGlyph(props: { mark: ProjectMark; size: number; className?: string }): JSX.Element {
  const { mark, size, className } = props;
  if (mark.kind === 'svg') return <GlyphMarkup svg={mark.svg} name={mark.name} size={size} className={className} />;
  const style = { width: size, height: size, '--mark-src': `url("${mark.src}")` } as CSSProperties;
  return (
    <span
      className={className ? `${styles.maskMark} ${className}` : styles.maskMark}
      data-glyph={mark.name}
      style={style}
      aria-hidden="true"
    />
  );
}

/**
 * A face drawn as a picture (Assistant's, on a plate of 56 points or more; under that her face is her mark, avatar/AssistantMark,
 * since 12 Oct 2026): one tile on pure black, the browser choosing the twice or
 * three times picture for the screen, so the art is only ever scaled down. Decoration, like every face: the control it
 * sits in carries the words, so the picture says nothing to a screen reader and carries no native tooltip.
 */
export function FacePictureTile(props: { picture: FacePicture; name: string; size: number; className?: string }): JSX.Element {
  const { picture, name, size, className } = props;
  return (
    <span
      className={className ? `${styles.facePicture} ${className}` : styles.facePicture}
      data-glyph={name}
      data-face-picture=""
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img src={picture.x2} srcSet={`${picture.x2} 2x, ${picture.x3} 3x`} width={size} height={size} alt="" draggable={false} />
    </span>
  );
}
