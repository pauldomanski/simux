


import { useEffect, useState, type DragEvent } from 'react';
import { useStore } from '../../store/useStore';
import { useModalFocus } from '../../lib/modalFocus';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { adoptImageFile, cssImageUrl } from '../../lib/images';
import { releaseStagedImages } from '../../lib/persist';
import { DROP_KEY_ATTR, registerDropSurface } from '../../lib/nativeDrop';
import { isPreset } from '../avatar/glyphs';
import { LANE_FACE_GLYPHS, LIBRARY_CELLS, PICKER_GLYPHS, linePickValue, liveChoice, pickerGlyphLabel } from '../avatar/glyphSet';
import { GlyphMarkup } from '../avatar/SetGlyph';
import Plate from '../avatar/Plate';
import { pickDialogImage } from './AddAgentDialog';
import { useBackdropDismiss } from './useBackdropDismiss';
import ov from './overlay.module.css';
import agentCss from './AddAgentDialog.module.css';
import css from './GlyphPicker.module.css';

/** Join class names, dropping the empty conditional branches. */
function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export function GlyphPicker() {
  const pick = useStore((s) => s.glyphPicker);
  const open = pick !== null;

  /** WHAT THE OPERATOR HAS CHOSEN IN THIS PICKER, before USE GLYPH. Seeded from
   *  what the tile wears now, so a seat that already has a glyph opens with its
   *  own mark pressed rather than with a grid that says nothing is chosen.
   *
   *  SEEDED IN THE INITIALISER AS WELL AS ON THE TRANSITION, because this
   *  component can be MOUNTED with a picker already raised - which is exactly
   *  what a test harness does, and what a hot reload does. The transition below
   *  never fires in that case, and without this line the grid would open marking
   *  nothing over a tile that wears something. */
  const [chosen, setChosen] = useState(() => liveChoice(pick?.value) ?? '');
  /** Why the last dropped or picked file was refused. Its own state, said under
   *  the cell it was aimed at. */
  const [imageError, setImageError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  /* Starts SHUT, whatever the flag reads: this surface is its own chunk now
   * (components/LazyView), and one first mounted by the press that opened it
   * must still count that press as an opening, fresh form and fresh key. */
  const [wasOpen, setWasOpen] = useState(false);
  /* The one focus trap, the same one the palette and the four dialogs use.
   * `aria-modal` on the panel below is a claim about this. */
  const panelRef = useModalFocus(open);

  /* Refilled on every open AND close transition, adjusted during render rather
   * than in an effect so the operator never sees one frame of the last pick.
   * React re-renders this component before committing, which is what makes
   * setting state here legal. The four dialogs all reset this way. */
  if (open !== wasOpen) {
    setWasOpen(open);
    /* An old chosen glyph opens as no choice (14 Oct 2026): the grid has no cell for it. */
    setChosen(liveChoice(pick?.value) ?? '');
    setImageError(null);
  }

  const close = () => useStore.getState().closeGlyphPicker();

  /* A press that began on a glyph and a release on the dim area is a drag that
   * overshot the panel, not a dismissal. See useBackdropDismiss. */
  const backdrop = useBackdropDismiss(close);

  /* The picker takes the shared stack's top slot from its owner. One Escape
   * puts the grid away and leaves the form. */
  useEffect(() => {
    if (!open) return undefined;
    return armEscapeLayer(() => close());
  }, [open]);

  /* A native Finder drop is delivered by the WINDOW, not by the DOM, so the `+`
   * cell says where it is while this panel is up. Under the OWNER'S key: the
   * tile behind this panel registered the same key, `lib/nativeDrop` resolves a
   * drop by the key under the cursor, and two elements naming one key is two
   * places to aim at a single intake. */
  const stage = pick?.stage ?? '';
  useEffect(() => {
    if (!open || !stage) return undefined;
    return registerDropSurface({
      key: stage,
      kind: 'image',
      onOver: setOver,
      onResult: ({ src, reason }) => {
        setImageError(reason);
        if (src) setChosen(src);
      },
    });
  }, [open, stage]);

  if (!pick) return null;

  /* The two intakes, through the same calls every other surface uses, so a
   * picture picked or dropped here is refused for exactly what it is refused for
   * on a tile and stored in exactly the same shape. */
  const pickFile = async () => {
    setImageError(null);
    // The key this opening of the picker is picking for, captured so a sheet
    // that returns after the picker has closed or reopened for another owner
    // does not press a choice into the grid that is no longer its own. The
    // sheet path stages no file, so a stale one is simply dropped.
    const token = pick.stage;
    const picked = await pickDialogImage(setImageError).catch(() => null);
    if (useStore.getState().glyphPicker?.stage !== token) return;
    if (picked) setChosen(picked);
  };

  const drop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const token = pick.stage;
    const { src, reason } = await adoptImageFile(token, file);
    // The picker may have closed, or reopened for another owner, while the
    // bytes were being written. If it has, this file is staged under a key
    // nobody holds now, so it is let go here rather than left in images/, and
    // the choice never lands on whatever the picker is picking for now.
    if (useStore.getState().glyphPicker?.stage !== token) {
      if (src) releaseStagedImages(token);
      return;
    }
    setImageError(reason);
    if (src) setChosen(src);
  };

  /** The operator's own picture is the choice, rather than one of the marks. */
  const own = Boolean(chosen) && !isPreset(chosen);

  return (
    <div className={`${ov.overlay} ${ov.overlayEdit}`} role="presentation" {...backdrop}>
      <div
        ref={panelRef}
        className={`${ov.panel} ${css.panel}`}
        role="dialog"
        aria-modal="true"
        aria-label="Pick a glyph"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={ov.head}>
          <span className={`mono ${ov.eyebrow}`}>// PICK A GLYPH</span>
          {/* WHO this is picking for, supplied by the tile that raised it. */}
          <span className={`mono ${ov.scope}`}>{pick.scope}</span>
          <button type="button" className={`${ov.close} hit-target`} aria-label="Close" onClick={close}>
            ✕
          </button>
        </div>

        <div className={css.body}>
          <div className={css.ownRow}>
            {/* BRING YOUR OWN, first, because it is the half of this dialog the
                grid cannot do. Dashed like every other drop surface in the app,
                so the affordance is learned once. It lights while a native drag
                is over either this cell or the tile behind the panel: both name
                one staging key and either one takes the drop. */}
            <button
              type="button"
              className={cn(agentCss.preset, agentCss.presetDrop, css.ownCell,
                own && agentCss.presetOn, over && agentCss.presetOver)}
              {...{ [DROP_KEY_ATTR]: pick.stage }}
              // Longhand only. A `background` shorthand would wipe the image on
              // the next render, and `cssImageUrl` is what makes a stored FILE
              // PATH loadable in the WebView: a path is not a URL.
              style={own ? { backgroundImage: cssImageUrl(chosen), backgroundSize: 'cover' } : undefined}
              aria-pressed={own || undefined}
              aria-label="Use my own image"
              onClick={() => void pickFile()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => void drop(e)}
            >
              {!own && <span className={`mono ${agentCss.presetNone}`}>+</span>}
            </button>
            {imageError ? (
              <span className={`mono ${ov.warn}`} role="status" data-dmux-glyph-refusal>
                {imageError}
              </span>
            ) : (
              null
            )}
          </div>

          {
}
          <div className={css.scroller}>
            <div className={css.grid} data-glyph-grid="">
              {PICKER_GLYPHS.map((name) => {
                const value = linePickValue(name);
                const on = chosen === value;
                return (
                  <button
                    key={name}
                    type="button"
                    className={cn(agentCss.preset, css.lineCell, on && agentCss.presetOn)}
                    aria-pressed={on}
                    aria-label={pickerGlyphLabel(name)}
                    data-glyph-pick={name}
                    onClick={() => setChosen(on ? '' : value)}
                  >
                    <GlyphMarkup svg={LANE_FACE_GLYPHS[name]} name={name} size={24} />
                  </button>
                );
              })}
              {/* THE PICTURE LIBRARY (22 Oct 2026): the generic project pictures, one more run of cells after the
                  drawings, each named by its idea and drawn by the plate as the tile draws it. The house (12 Oct
                  2026, The Estate's logo) is the library's third cell and keeps its own value. They press and clear
                  exactly as a drawing does. */}
              {LIBRARY_CELLS.map(({ name, value }) => (
                <button
                  key={value}
                  type="button"
                  className={cn(agentCss.preset, chosen === value && agentCss.presetOn)}
                  aria-pressed={chosen === value}
                  aria-label={name}
                  onClick={() => setChosen(chosen === value ? '' : value)}
                >
                  <Plate kind="agent" id="" size={44} preset={value} />
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className={ov.footer}>
          <span className={ov.note} />
          <button type="button" className={`mono ${ov.cancel}`} onClick={close}>
            CANCEL
          </button>
          <button
            type="button"
            className={`mono ${ov.primary}`}
            onClick={() => useStore.getState().takeGlyph(chosen)}
          >
            USE GLYPH
          </button>
        </div>
      </div>
    </div>
  );
}
