

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../../../store/useStore';
import { isCleared, rowHost, rowId, rowLeadSentence, type AnswerRowRead } from '../../../lib/answers';
import { revealFailed } from '../../../lib/reveal';
import { isWebUrl } from '../../../lib/openTarget';
import { openWebLink, openWebLinkHere } from '../../../lib/webLink';
import { writeClipboard } from '../../../lib/pasteboard';
import { reportFailure } from '../../../lib/alert';
import { useTip } from '../../../lib/tips';
import { linkLeavesSimux } from '../../../lib/linkLeaves';
import { OPENED_WORDS } from '../../../lib/actWords';
import { openedSaid } from '../../../lib/inFront';
import SetGlyph from '../../avatar/SetGlyph';
import NoteRead, { NoteDoor, NoteDoors } from '../NoteRead';
import { useDoneWithNote } from '../NoteBox';
import type { KindProps } from '../types';
import { linksOf, placeLine, wordsOf, type LinkItem, type PlaceMark } from './place';
import css from './Link.module.css';

/** How long a press's quiet line stands before it goes. */
export const LINK_SAID_MS = 2_400;

/** How long the stage holds a filed note before the chat comes back, as the inbox's own card on the stage does. */
export const LINK_FILED_MS = 1_500;

/** Every word this type puts on screen besides the note's own, in one place. */
export const LINK_WORDS = {
  copy: 'Copy link',
  copied: 'Link copied.',
  opened: OPENED_WORDS.short,
  /* Said only once the page is in front (lib/inFront); while Assistant's chat covers it, OPENED_WORDS.covered. */
  covered: OPENED_WORDS.covered,
  /* A download handed to SIMUX's own browser, which then says the one save sentence itself (lib/savedLine). */
  downloading: 'Downloading in SIMUX.',
  /* A download the Mac's own browser takes: the one case it leaves SIMUX. */
  downloadingOut: 'Downloading in your browser.',
  done: 'Done',
  filed: 'Filed in Done.',
  copyFailed: 'Could not copy this link.',
} as const;

/* THE KIND OF PLACE, as a small mark in the set's own line (avatar/glyphSet: a 24 grid, one 1.25 line with round ends
 * and corners, currentColor). The globe is the set's own Browser glyph, drawn the same way. */
const MARKS: Readonly<Record<PlaceMark, JSX.Element>> = {
  web: (
    <>
      <circle cx="12" cy="12" r="8.75" />
      <path d="M12 3.25c-2.6 2.4-3.9 5.3-3.9 8.75s1.3 6.35 3.9 8.75" />
      <path d="M12 3.25c2.6 2.4 3.9 5.3 3.9 8.75s-1.3 6.35-3.9 8.75" />
      <path d="M3.6 9.25h16.8M3.6 14.75h16.8" />
    </>
  ),
  post: (
    <>
      <path d="M5.25 4.75h13.5a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H11.5l-4.75 3.5v-3.5h-1.5a2 2 0 0 1-2-2v-8.5a2 2 0 0 1 2-2Z" />
      <path d="M7.75 9.25h8.5M7.75 12.75h5.5" />
    </>
  ),
  mail: (
    <>
      <rect x="3.25" y="5.5" width="17.5" height="13" rx="2.5" />
      <path d="m3.75 7.25 8.25 6 8.25-6" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.75" y="5.25" width="16.5" height="15" rx="2.5" />
      <path d="M3.75 9.75h16.5M8.25 3.25v4M15.75 3.25v4" />
      <circle cx="12" cy="15" r="1.25" fill="currentColor" stroke="none" />
    </>
  ),
  doc: (
    <>
      <rect x="5.25" y="3.25" width="13.5" height="17.5" rx="2.5" />
      <path d="M8.75 8.5h6.5M8.75 12h6.5M8.75 15.5h4" />
    </>
  ),
  shop: (
    <>
      <path d="M5.5 8.25h13l-1 11a1.75 1.75 0 0 1-1.75 1.5h-7.5a1.75 1.75 0 0 1-1.75-1.5Z" />
      <path d="M9 10.5V7a3 3 0 0 1 6 0v3.5" />
    </>
  ),
  pay: (
    <>
      <rect x="3.25" y="6" width="17.5" height="12" rx="2.5" />
      <path d="M3.25 10h17.5M6.75 14.5h3.5" />
    </>
  ),
};

function PlaceGlyph({ mark }: { mark: PlaceMark }): JSX.Element {
  return (
    <span className={css.mark} data-link-mark={mark} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round">
        {MARKS[mark]}
      </svg>
    </span>
  );
}



export async function openLink(href: string): Promise<boolean> {
  try {
    if (isWebUrl(href)) await openWebLinkHere(href);
    else await openWebLink(href);
    return true;
  } catch (err) {
    revealFailed('link')(err);
    return false;
  }
}

/** DOES THE ROW ABOVE SHOW THE LEAD SENTENCE WHOLE? Measured on the row's own title (it clamps at two lines), so the
 *  dropdown says the sentence again only when the row cut it short, and stops the day an open row shows its title
 *  whole. Null when there is nothing to measure (no row drawn, or no layout, as under a test). */
export function rowShowsWhole(from: HTMLElement | null, lead: string): boolean | null {
  const press = from?.closest('[data-answer-row]')?.querySelector('[data-answer-arrow]') ?? null;
  if (press === null || lead === '') return null;
  const titles = [...press.querySelectorAll('span')].filter((span) => (span.textContent ?? '').trim() === lead);
  const laid = titles.filter((span) => span.clientHeight > 0);
  if (laid.length === 0) return null;
  return laid.every((span) => span.scrollHeight <= span.clientHeight + 1);
}

/** The inbox's own tick for this row, when the row is drawn: its press files the note with the inbox's sweep. */
function rowTick(row: AnswerRowRead): HTMLButtonElement | null {
  const id = rowId(row);
  for (const tick of document.querySelectorAll<HTMLButtonElement>('[data-answer-tick]')) {
    if (tick.getAttribute('data-answer-tick') === id) return tick;
  }
  return null;
}

function LinkCard({ item, index, onSaid }: {
  item: LinkItem;
  index: number;
  onSaid: (text: string) => void;
}): JSX.Element {
  const tip = useTip();
  const place = placeLine(item.place);
  const download = item.download;
  return (
    <div
      className={`${css.card} ${item.refused === null ? '' : css.refused}`}
      data-link-card={index}
      {...(item.refused === null ? {} : { 'data-link-refused': String(index) })}
    >
      <PlaceGlyph mark={item.place.mark} />
      <span className={css.place} data-link-place="">{place}</span>
      <span className={css.label} data-link-label="">{item.label}</span>
      <div className={css.keys}>
        {item.refused === null ? (
          /* THE ONE QUIET DOOR, worded by the delivers row's own `action:` (../NoteRead): it opens the address where View
           * always opened it, and Download, for an address that has a document to save, stands beside it as its second key. */
          <NoteDoor
            action={item.action}
            name={item.label}
            onOpen={() => {
              void openLink(item.href).then(async (went) => {
                if (went) onSaid(linkLeavesSimux(item.href) ? LINK_WORDS.opened : await openedSaid(LINK_WORDS.opened));
              });
            }}
            download={download === null ? null : {
              attrs: { 'data-link-download': String(index) },
              press: () => {
                void openLink(download).then((went) => {
                  if (went) onSaid(linkLeavesSimux(download) ? LINK_WORDS.downloadingOut : LINK_WORDS.downloading);
                });
              },
            }}
            attrs={{
              /* The inbox's own hooks for a url door, so a check that looks for one still finds it; the full address is
               * in its tip. */
              'data-link-open': String(index),
              'data-answer-delivery-url': `link-${index}`,
              'data-answer-link-chip': '',
              'data-tip': tip(item.href),
            }}
          />
        ) : (
          /* AN ADDRESS SIMUX CANNOT OPEN draws as words with its reason, and no key that would refuse. */
          <span className={css.reason} data-link-reason="">{item.refused}.</span>
        )}
        <button
          type="button"
          className={css.copy}
          data-link-copy={index}
          aria-label={`${LINK_WORDS.copy}: ${item.label}`}
          onClick={(event) => {
            event.stopPropagation();
            writeClipboard(item.href).then(
              () => onSaid(LINK_WORDS.copied),
              () => reportFailure(LINK_WORDS.copyFailed),
            );
          }}
        >
          {LINK_WORDS.copy}
        </button>
      </div>
    </div>
  );
}

export default function LinkPresenter({ where, row, onClose, today }: KindProps): JSX.Element {
  const links = linksOf(row);
  const cleared = useStore((s) => (row === null ? false : isCleared(s.answerDispositions, row)));
  /* Whether the row above shows the lead whole, measured before the first paint, so the words never jump. */
  const box = useRef<HTMLDivElement>(null);
  const lead = row === null ? '' : rowLeadSentence(row)?.trim() ?? '';
  const [leadWhole, setLeadWhole] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    if (where === 'inline') setLeadWhole(rowShowsWhole(box.current, lead));
  }, [where, lead]);
  /* Once an address has opened, Done is the next act, and says so by standing a little brighter. */
  const [opened, setOpened] = useState(false);
  /* What the last press did, counted, so the same words said twice stand their full time again. */
  const [said, setSaid] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => {
    if (said === null) return undefined;
    const timer = window.setTimeout(() => setSaid(null), LINK_SAID_MS);
    return () => window.clearTimeout(timer);
  }, [said]);
  /* ON THE STAGE, A FILED NOTE GOES BACK TO THE CHAT a moment after it says so, as the inbox's card does there. */
  const filedHere = useRef(false);
  /* DONE CARRIES HIS NOTE under the row (../NoteBox): what he wrote goes to the lane as his reply, and its delivery
   * files the note with the row's own sweep. */
  const done = useDoneWithNote();
  useEffect(() => {
    if (where !== 'stage' || !cleared || !filedHere.current) return undefined;
    const timer = window.setTimeout(onClose, LINK_FILED_MS);
    return () => window.clearTimeout(timer);
  }, [where, cleared, onClose]);

  /* A note whose body did not travel, or that names no address after all, keeps what SIMUX draws for it today. */
  if (row === null || links.length === 0) return <>{today}</>;
  /* On the stage nothing above says the lead, so it is said; under the row, only when the row cut it short; in the chat
   * the note's head says it whole. */
  const words = wordsOf(row, where === 'stage' ? false : where === 'chat' ? true : leadWhole);
  const say = (text: string): void => {
    if (text === LINK_WORDS.opened) setOpened(true);
    setSaid((was) => ({ text, n: (was?.n ?? 0) + 1 }));
  };
  const fileIt = (): void => {
    filedHere.current = true;
    const tick = where === 'inline' ? rowTick(row) : null;
    if (tick !== null) tick.click();
    else useStore.getState().tickAnswerGroup(row.lane, row.file, rowHost(row));
    if (where === 'stage') say(LINK_WORDS.filed);
  };
  const cards = (
    <div className={css.cards}>
      {links.map((item, i) => <LinkCard key={`${i}-${item.href}`} item={item} index={i} onSaid={say} />)}
    </div>
  );
  

  if (where === 'inline') {
    return (
      <div ref={box} className={css.inline} data-link={where} data-link-count={links.length}>
        <NoteRead
          row={row}
          kind="link"
          doneAttrs={{ 'data-link-done': '', 'data-link-next': opened ? '' : undefined }}
        >
          <NoteDoors>
            {cards}
            <span className={css.said} role="status" data-link-said="">{said?.text ?? ''}</span>
          </NoteDoors>
        </NoteRead>
      </div>
    );
  }
  const body = (
    <div ref={box} className={css.link} data-link={where} data-link-count={links.length}>
      {words.length > 0 && (
        <div className={css.words} data-link-words="">
          {words.map((block, i) => (block.kind === 'para'
            ? <p key={i} className={css.para}>{block.text}</p>
            : (
              <ul key={i} className={css.bullets}>
                {block.items.map((item, j) => <li key={j}>{item}</li>)}
              </ul>
            )))}
        </div>
      )}
      {cards}
      <div className={css.foot}>
        <span className={css.said} role="status" data-link-said="">{said?.text ?? ''}</span>
        {!cleared && (
          <button
            type="button"
            className={css.done}
            data-link-done=""
            data-link-next={opened ? '' : undefined}
            aria-label={`${LINK_WORDS.done}: file this note`}
            onClick={() => done(fileIt)}
          >
            <SetGlyph name="state-done" size={13} />
            {LINK_WORDS.done}
          </button>
        )}
      </div>
    </div>
  );
  /* Under its row, and in the lane's chat. */
  if (where !== 'stage') return body;
  return (
    <div className={css.stage} data-stage-note="link">
      {body}
    </div>
  );
}
