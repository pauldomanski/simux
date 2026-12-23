

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { rowHost, type AnswerRowRead, type Delivery } from '../../lib/answers';
import { deliveryTarget } from '../../lib/artifactDelivery';
import { answerAsk } from '../../lib/ask';
import { reviewItems } from '../../lib/evalReview';
import { PROTO_GLYPH } from '../../lib/laneProto';
import { findLivePage, type LivePageFound } from '../../lib/livePage';
import { mediaDoorReading } from '../../lib/mediaDoor';
import {
  PROTOTYPE_WORDS, pairOption, pictureOption, prototypeThis, roundOption, type PrototypeOption,
} from '../../lib/prototypeThis';
import type { StageNote } from '../../lib/stageNote';
import { useTip } from '../../lib/tips';
import SetGlyph from '../avatar/SetGlyph';
import css from './Prototype.module.css';

/** THE KEY: its words, its tip, and one press that puts the option on the design stage with his line sent. */
export default function PrototypeKey({ option, slot, letter }: {
  option: PrototypeOption | null;
  /** The sheet head's doors slot. */
  slot: HTMLElement | null;
  /** A pair's side, which the key then names. */
  letter?: 'A' | 'B';
}): JSX.Element | null {
  const tip = useTip();
  if (option === null || slot === null) return null;
  const words = letter === undefined ? PROTOTYPE_WORDS.key : PROTOTYPE_WORDS.side(letter);
  const said = letter === undefined ? PROTOTYPE_WORDS.tip : PROTOTYPE_WORDS.sideTip(letter);
  return createPortal(
    <button
      type="button"
      className={css.key}
      data-prototype-this={option.item.id}
      data-tip={tip(said)}
      /* The keyboard stays where it was, on the eval, whose letters are its own shortcuts. */
      onMouseDown={(event) => { event.preventDefault(); }}
      onClick={() => { prototypeThis(option); }}
    >
      <SetGlyph name={PROTO_GLYPH} size={14} className={css.keyGlyph} />
      {words}
    </button>,
    slot,
  );
}

/** THE OPTION IN FRONT, read off the eval's own screen: `attr` of the first element matching `selector` in the sheet that
 *  holds `slot`, kept current as he moves through the round. Null while there is none (the pick, a note still loading). */
export function useSheetAttr(slot: HTMLElement | null, selector: string, attr: string): string | null {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    const sheet = slot?.closest('[data-lane-sheet]') ?? null;
    if (sheet === null) {
      setValue(null);
      return undefined;
    }
    const read = (): void => { setValue(sheet.querySelector(selector)?.getAttribute(attr) ?? null); };
    read();
    if (typeof MutationObserver === 'undefined') return undefined;
    const watch = new MutationObserver(read);
    watch.observe(sheet, { subtree: true, childList: true, attributes: true, attributeFilter: [attr] });
    return () => { watch.disconnect(); };
  }, [slot, selector, attr]);
  return value;
}

/** The note's form, read once per body. */
function useForm(row: AnswerRowRead | null): ReturnType<typeof answerAsk> {
  const body = row !== null && typeof row.body === 'string' ? row.body : null;
  return useMemo(() => (body === null ? null : answerAsk(body)), [body]);
}

/** THE KEYS FOR THE EVAL SCREEN'S OPTION IN FRONT (components/eval/EvalScreen, drawn for a pair, a round of pages and any
 *  round the light table leaves to it): one for a picture or a page, Prototype A and Prototype B for a pair. */
export function EvalKeys({ row, note, doorsSlot }: {
  row: AnswerRowRead | null;
  note: StageNote | null;
  doorsSlot: HTMLElement | null;
}): JSX.Element | null {
  const form = useForm(row);
  const key = useSheetAttr(doorsSlot, '[data-eval-hero]', 'data-eval-hero');
  const options = useMemo((): Array<{ letter?: 'A' | 'B'; option: PrototypeOption | null }> => {
    if (form === null || note === null || key === null) return [];
    const review = reviewItems(form).find((one) => one.key === key);
    if (review === undefined) return [];
    if (review.pair !== null) {
      return (['A', 'B'] as const).map((letter) => ({ letter, option: pairOption(note, form, review.question.id, letter) }));
    }
    return [{ option: roundOption(note, form, key) }];
  }, [form, note, key]);
  if (options.length === 0) return null;
  return (
    <>
      {options.map(({ letter, option }) => (
        <PrototypeKey key={letter ?? 'one'} option={option} slot={doorsSlot} {...(letter === undefined ? {} : { letter })} />
      ))}
    </>
  );
}

/** THE KEY FOR THE LIGHT TABLE'S PICTURE IN FRONT (components/kinds/gallery/LightTable). */
export function LightTableKey({ row, note, doorsSlot }: {
  row: AnswerRowRead | null;
  note: StageNote | null;
  doorsSlot: HTMLElement | null;
}): JSX.Element | null {
  const form = useForm(row);
  const key = useSheetAttr(doorsSlot, '[data-gallery-item]', 'data-gallery-item');
  const option = useMemo(
    () => (form === null || note === null || key === null ? null : roundOption(note, form, key)),
    [form, note, key],
  );
  return <PrototypeKey option={option} slot={doorsSlot} />;
}

/** THE KEY FOR A PICTURE A LANE HANDED HIM (components/kinds/picture), drawn once the media door says it serves the
 *  picture on the estate's own server (lib/livePage `findLivePage`, asked for a picture): only a file the door serves can
 *  be followed as the lane draws its new versions. A picture the door does not serve has no key. */
export function HandedPictureKey({ row, delivery, caption, doorsSlot }: {
  row: AnswerRowRead;
  delivery: Delivery;
  /** The picture's own name, as its stage shows it. */
  caption: string;
  doorsSlot: HTMLElement | null;
}): JSX.Element | null {
  const host = rowHost(row);
  const target = useMemo(() => deliveryTarget(delivery, '~', host), [delivery, host]);
  /* THE DOOR IS ON THE ESTATE'S OWN SERVER (MEDIA-DOOR-SPEC.md section 1), as for a page (lib/stagePage). */
  const media = target !== null && target.kind === 'remote' && target.host === '' && host === '' ? target.path : null;
  const [found, setFound] = useState<LivePageFound | null>(null);
  useEffect(() => {
    setFound(null);
    if (media === null) return undefined;
    let here = true;
    void mediaDoorReading()
      .then((origin) => (origin === null ? null : findLivePage(media, origin, 'image')))
      .then((answer) => { if (here) setFound(answer); }, () => undefined);
    return () => { here = false; };
  }, [media]);
  const option = useMemo(() => (found === null || media === null ? null : pictureOption(
    { host, lane: row.lane, file: row.file },
    { media, sha: found.sha, w: found.w, h: found.h, caption },
  )), [found, media, host, row.lane, row.file, caption]);
  return <PrototypeKey option={option} slot={doorsSlot} />;
}
