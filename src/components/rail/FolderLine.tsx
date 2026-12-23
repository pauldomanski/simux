


import type { KeyboardEvent, MouseEvent } from 'react';
import SetGlyph from '../avatar/SetGlyph';
import RowRename from './RowRename';
import { OneDot } from './RailMarks';
import type { OneDotTone } from './oneDot';
import { folderSaid } from '../../lib/railFolders';
import { useTip } from '../../lib/tips';
import type { RailGrip } from './RailDrag';
import type { RailFolder } from '../../lib/railFolders';
import css from './FolderLine.module.css';

const FOLDER_GLYPH = <SetGlyph name="ctl-folder" size={17} />;
const FOLD_GLYPH = <SetGlyph name="ctl-fold" size={12} />;

/** What each tone says after "something inside". The head's gold is a question or a note, and both say the same here. */
const INSIDE_SAID: Readonly<Record<OneDotTone, string>> = Object.freeze({
  fault: 'has a fault',
  account: 'has account trouble',
  question: 'has something for you',
  read: 'has something for you',
  working: 'is working',
});

/** The point a menu opens at when it comes from the keyboard: under the line, a little in from its left. */
export function menuPointOf(el: HTMLElement): { clientX: number; clientY: number } {
  const r = el.getBoundingClientRect();
  return { clientX: r.left + 40, clientY: r.bottom };
}

interface Props {
  folder: RailFolder;
  /** Its live projects, all of them (a search never changes the count). */
  count: number;
  open: boolean;
  /** A search is holding it open: the line is not a toggle then. */
  forced: boolean;
  /** The one mark over every live lane inside, read only while folded. */
  tone: OneDotTone | null;
  /** A project in the air is aimed at this line: it wears the selection ring. */
  ring: boolean;
  /** A project just landed in it while folded: the ring shows once. */
  flash: boolean;
  renaming: boolean;
  onRenameSubmit: (name: string) => void;
  onRenameCancel: () => void;
  onToggle: () => void;
  onMenu: (point: Pick<MouseEvent, 'clientX' | 'clientY' | 'preventDefault' | 'stopPropagation'>) => void;
  grip?: RailGrip;
}

export default function FolderLine({
  folder, count, open, forced, tone, ring, flash, renaming, onRenameSubmit, onRenameCancel, onToggle, onMenu, grip,
}: Props) {
  const tip = useTip();
  const mark = open ? null : tone;
  const said = folderSaid(folder.name, count, mark === null ? null : INSIDE_SAID[mark]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (renaming) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!forced) onToggle();
      return;
    }
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      onMenu({ ...menuPointOf(e.currentTarget), preventDefault: () => undefined, stopPropagation: () => undefined });
    }
  };

  return (
    <div
      className={`${css.line} ${ring ? css.ring : ''} ${flash ? css.flash : ''}`}
      role="button"
      tabIndex={0}
      aria-expanded={open}
      aria-label={renaming ? undefined : said}
      data-folder-line={folder.id}
      data-folder-open={open ? 'true' : 'false'}
      {...(ring ? { 'data-folder-ring': '' } : {})}
      {...(flash ? { 'data-folder-flash': '' } : {})}
      {...(mark !== null ? { 'data-one-dot-tone': mark } : {})}
      onClick={renaming || forced ? undefined : onToggle}
      onKeyDown={onKeyDown}
      onContextMenu={onMenu}
      {...(renaming ? {} : (grip ?? {}))}
    >
      <span className={css.glyph} aria-hidden="true">{FOLDER_GLYPH}</span>
      {renaming ? (
        <RowRename
          id={folder.id}
          value={folder.name}
          className={`${css.name} ${css.nameField}`}
          what={`folder ${folder.name}`}
          onCommit={onRenameSubmit}
          onCancel={onRenameCancel}
        />
      ) : (
        <span className={css.name} data-folder-name="">{folder.name}</span>
      )}
      {!renaming && mark !== null && (
        <span
          className={css.dot}
          data-folder-dot={mark}
          role="img"
          aria-label={`Something inside ${INSIDE_SAID[mark]}`}
          data-tip={tip(`Something inside ${INSIDE_SAID[mark]}`)}
        >
          <OneDot tone={mark} motion="head" />
        </span>
      )}
      { }
      <span className={`${css.chevron} ${open ? css.chevronOpen : ''}`} data-fold={open ? 'open' : 'shut'} aria-hidden="true">
        {FOLD_GLYPH}
      </span>
    </div>
  );
}
