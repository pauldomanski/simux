

import type { ComponentType } from 'react';
import type { KindSlug } from './slug';
import type { KindProps } from './types';
import PicturePresenter from './picture';
import GalleryPresenter from './gallery';
import FilmPresenter from './film';
import SoundPresenter from './sound';
import PagePresenter from './page';
import DocumentPresenter from './document';
import WritingPresenter from './writing';
import PairPresenter from './pair';
import QuestionPresenter from './question';
import DecisionPresenter from './decision';
import ActionPresenter from './action';
import UpdatePresenter from './update';
import FilePresenter from './file';
import LinkPresenter from './link';

/** Each type's presenter. Written once by the seam; a designer edits the presenter's own file, never this map. */
export const PRESENTERS: Readonly<Record<KindSlug, ComponentType<KindProps>>> = {
  picture: PicturePresenter,
  gallery: GalleryPresenter,
  film: FilmPresenter,
  sound: SoundPresenter,
  page: PagePresenter,
  document: DocumentPresenter,
  writing: WritingPresenter,
  pair: PairPresenter,
  question: QuestionPresenter,
  decision: DecisionPresenter,
  action: ActionPresenter,
  update: UpdatePresenter,
  file: FilePresenter,
  link: LinkPresenter,
};

/* ---- PLACEMENT: WHERE EACH TYPE OPENS, ONE LINE PER TYPE, NOW IN ./placement ------------------------------------------
 * 'stage', 'inline' and 'chat' (17 Oct 2026). The table moved to ./placement so the store's doors can read it without
 * importing every presenter; it is re-exported here, so every reader of the registry reads it as before. */
export { PLACEMENT, placementOf } from './placement';

/** The presenter for a type. */
export function presenterOf(slug: KindSlug): ComponentType<KindProps> {
  return PRESENTERS[slug];
}
