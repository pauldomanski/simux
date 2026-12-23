


import { useCallback, useEffect, useLayoutEffect, useRef, useState, type JSX, type MutableRefObject, type RefObject } from 'react';
import { useStore } from '../../store/useStore';
import {
  currentGroup, feedRows, groupKey, rowAnswerHeadline, rowAnswerSubheadline, rowEvalForm, rowHost, rowId,
  rowImportant, rowQuestionLine, type AnswerRowRead,
} from '../../lib/answers';
import { noteRowId } from '../../lib/noteRouteId';
import { unmarkCut } from '../../lib/cutMark';
import { needWords, waitedWords, type SnoozedItem, type WaitingItem } from '../../lib/inboxWaiting';
import { reportFailure } from '../../lib/alert';
import { useTip } from '../../lib/tips';
import { AnswerCard, ImportantMark, useAnswerCards, useInPlaceReturn, useInboxKeyboard } from '../terminal/AnswersPane';
import { EvalRowButton } from '../eval/EvalOpenCard';
import DocPane from '../terminal/DocPaneView';
import { SnoozedList, SnoozeMenu } from '../inbox/SnoozeMenu';
import Plate from '../avatar/Plate';
import SetGlyph from '../avatar/SetGlyph';
import { laneNamer, useLaneNames, type LaneNamer } from '../../lib/laneNames';
import { passGrip, passNoteOf } from '../inbox/notePassGrip';
import ChatAskRow from '../inbox/ChatAskRow';
import { isChatAsk } from '../../lib/inboxChatAsks';
import css from './InboxTray.module.css';

/** What one row says: its headline and the line under it. */
export function rowWords(row: AnswerRowRead): { headline: string; line: string } {
  const question = rowQuestionLine(row);
  if (question) return { headline: question, line: rowAnswerHeadline(row) };
  const headline = rowAnswerHeadline(row);
  /* A DELIVERY LEADS WITH ITS LEAD SENTENCE and has no ask under it (audit cut
   * 9, 2026-10-04), so the line is the pane's own subheadline when it says
   * something the headline has not, and empty otherwise. The headline IS the
   * lead sentence whenever the note has one, so the lead is never offered
   * twice, and a delivery's detail is never this line: it shows only in the
   * opened note's attached list. */
  const said = (text: string | null) => text !== null && text !== ''
    && unmarkCut(text).replace(/[.!?]+$/, '') !== unmarkCut(headline).replace(/[.!?]+$/, '');
  const sub = rowAnswerSubheadline(row);
  return { headline, line: said(sub) ? sub : '' };
}

/** The screen reader's sentence for a row, which is where the lane is named. */
export function rowLabel(
  item: WaitingItem, words: { headline: string; line: string }, age: string | null, namer: LaneNamer = laneNamer(),
): string {
  const need = needWords(item);
  return [
    `From ${namer.words(item.row.lane, item.row.lane, rowHost(item.row))}: ${/[.!?]$/.test(words.headline) ? words.headline : `${words.headline}.`}`,
    need,
    words.line,
    age === null ? null : `Asked ${age}.`,
    item.back ? 'Back from snooze.' : null,
    item.unread ? 'Unread.' : null,
  ].filter((part): part is string => part !== null && part !== '').join(' ');
}

interface InboxTrayProps {
  items: readonly WaitingItem[];
  /** Every snoozed note, soonest back first, for the Snoozed list. */
  snoozed?: SnoozedItem[];
  /** Why the inbox cannot be read, or null when it was read. */
  unreadable: string | null;
  now: number;
  /** The drawer's scroll box, so the way back from a document keeps his place. */
  scroller: RefObject<HTMLDivElement | null>;
  /** Filled by this tray: Escape asks it first, and it answers true when it used the key. */
  escapeRef: MutableRefObject<(() => boolean) | null>;
  /** Put the tray away. Called after OPEN IN TAB, so the tab it opened is what
   *  he sees rather than the tray standing over it. */
  onLeave?: () => void;
}

const NO_SNOOZED: SnoozedItem[] = [];



export type TrayFilter = 'all' | 'needs' | 'delivered';

const TRAY_FILTERS: ReadonlyArray<{ id: TrayFilter; word: string; empty: string }> = [
  { id: 'all', word: 'All', empty: '' },
  { id: 'needs', word: 'Needs you', empty: 'Nothing needs you.' },
  { id: 'delivered', word: 'To read', empty: 'Nothing waits to be read.' },
];

/** Whether a waiting note stands under a filter. */
export function inTrayFilter(item: WaitingItem, filter: TrayFilter): boolean {
  if (filter === 'needs') return item.need !== 'read';
  if (filter === 'delivered') return item.need === 'read' && item.primary !== null;
  return true;
}

export default function InboxTray({
  items, snoozed = NO_SNOOZED, unreadable, now, scroller, escapeRef, onLeave,
}: InboxTrayProps): JSX.Element {
  const tip = useTip();
  const namer = useLaneNames();
  const answers = useStore((s) => s.answers);
  const [opened, setOpened] = useState<{ key: string; row: AnswerRowRead } | null>(null);
  const [openRows, setOpenRows] = useState<Record<string, true>>({});
  const cards = useAnswerCards(openRows, setOpenRows, opened
    ? [opened.row, ...feedRows(answers).filter((row) => rowId(row) !== rowId(opened.row))]
    : feedRows(answers));
  const inPlace = useInPlaceReturn(cards.viewing, scroller);
  const opener = useRef<HTMLButtonElement | null>(null);
  const focusedMessage = useRef<string | null>(null);
  const pendingPrimary = useRef<string | null>(null);
  const keyboardRoot = useRef<HTMLDivElement>(null);
  /** Which note's snooze menu is open, by answer key, or null. */
  const [snoozing, setSnoozing] = useState<string | null>(null);
  /** Whether the Snoozed list is open. Closed by default: it is where things
   *  wait, not what he came to the tray for. */
  const [snoozedOpen, setSnoozedOpen] = useState(false);
  /** Which notes the list shows (`TrayFilter`). The tray opens on all of them. */
  const [filter, setFilter] = useState<TrayFilter>('all');
  const shown = filter === 'all' ? items : items.filter((item) => inTrayFilter(item, filter));

  /* THE WAY BACK FROM A DOCUMENT follows the drawer's own scroll box, which the
   * cluster draws; the listeners go on it here so the cluster carries none of
   * the inbox's state. */
  useEffect(() => {
    const box = scroller.current;
    if (!box) return undefined;
    const onScroll = () => inPlace.onScroll();
    const onFocus = (event: Event) => inPlace.onFocusCapture(event as unknown as React.SyntheticEvent);
    box.addEventListener('scroll', onScroll);
    box.addEventListener('focusin', onFocus, true);
    box.addEventListener('click', onFocus, true);
    return () => {
      box.removeEventListener('scroll', onScroll);
      box.removeEventListener('focusin', onFocus, true);
      box.removeEventListener('click', onFocus, true);
    };
  }, [scroller, inPlace]);

  const closeMessage = useCallback(() => {
    setOpenRows({});
    setOpened(null);
    opener.current?.focus();
  }, []);

  /* A NEW FILTER FOLDS THE OPEN NOTE, so no message stays open under a list that no longer shows its row, and the
   * keyboard goes back to the list. */
  const chooseFilter = (next: TrayFilter) => {
    if (next === filter) return;
    setOpenRows({});
    setOpened(null);
    setSnoozing(null);
    setFilter(next);
    keyboardRoot.current?.focus({ preventScroll: true });
  };

  const toggleMessage = (item: WaitingItem, button: HTMLButtonElement) => {
    if (opened && opened.key === item.key) { closeMessage(); return; }
    opener.current = button;
    setOpened({ key: item.key, row: item.row });
    setOpenRows({});
    cards.unfold(item.row);
  };

  /* A MESSAGE THAT OPENS TAKES THE KEYBOARD INTO ITS REPLY FIELD, the pane's
   * rule; a loaded ask can replace the plain field, so only lost focus is put
   * back. */
  useLayoutEffect(() => {
    if (!opened) { focusedMessage.current = null; return; }
    const id = rowId(opened.row);
    if (focusedMessage.current !== id || document.activeElement === document.body) {
      scroller.current?.querySelector<HTMLElement>('[data-reply-input]')?.focus();
    }
    focusedMessage.current = id;
  }, [opened, cards.bodies, scroller]);

  /* THE ROW'S OWN PRESS on a folded note opens it and then presses the card's
   * own button, so the tray and the card run one door and one status line. */
  useLayoutEffect(() => {
    const id = pendingPrimary.current;
    if (id === null) return;
    const message = [...(scroller.current?.querySelectorAll<HTMLElement>('[data-inbox-message]') ?? [])]
      .find((node) => node.getAttribute('data-inbox-message') === id);
    const button = message?.querySelector<HTMLButtonElement>('[data-answer-primary]');
    if (!button) return;
    pendingPrimary.current = null;
    button.click();
  });

  const pressPrimary = (item: WaitingItem, from: HTMLButtonElement) => {
    const id = rowId(item.row);
    if (!(opened && opened.key === item.key)) {
      const unfold = from.closest('[data-inbox-key-row]')?.querySelector<HTMLButtonElement>('[data-inbox-unfold]');
      pendingPrimary.current = id;
      toggleMessage(item, unfold ?? from);
      return;
    }
    const message = [...(scroller.current?.querySelectorAll<HTMLElement>('[data-inbox-message]') ?? [])]
      .find((node) => node.getAttribute('data-inbox-message') === id);
    message?.querySelector<HTMLButtonElement>('[data-answer-primary]')?.click();
  };

  const keyboard = useInboxKeyboard(
    keyboardRoot, cards.viewing === null, cards.toggleUnread, undefined,
    (key) => setSnoozing((was) => (was === key ? null : key)),
  );
  useEffect(() => { keyboardRoot.current?.focus(); }, []);

  /* THE SNOOZE FILES THE NOTE AWAY UNTIL ITS TIME, this app's own mark. The
   * row leaves at once and the keyboard stays on the list. The menu opens on
   * the `s` key only (audit cut 3, 4 Oct 2026: no Snooze button on a row), so
   * closing it puts the keyboard back on the row. */
  const closeSnooze = (key: string) => {
    setSnoozing(null);
    const item = items.find((candidate) => candidate.key === key);
    if (!item) return;
    const id = rowId(item.row);
    [...(keyboardRoot.current?.querySelectorAll<HTMLElement>('[data-inbox-key-row]') ?? [])]
      .find((node) => node.getAttribute('data-inbox-key-row') === id)?.focus({ preventScroll: true });
  };
  const snoozeItem = (item: WaitingItem, until: number) => {
    setSnoozing(null);
    if (opened?.key === item.key) { setOpenRows({}); setOpened(null); }
    useStore.getState().snoozeAnswer(item.group, until);
    keyboardRoot.current?.focus({ preventScroll: true });
  };

  escapeRef.current = () => {
    if (snoozing !== null) { closeSnooze(snoozing); return true; }
    if (cards.viewing !== null) { cards.back(); return true; }
    const active = document.activeElement;
    if (active instanceof HTMLElement && scroller.current?.contains(active)
        && active.matches('input, textarea, [contenteditable="true"]')) {
      active.blur();
      opener.current?.focus();
      return true;
    }
    if (opened) { closeMessage(); return true; }
    return false;
  };
  useEffect(() => () => { escapeRef.current = null; }, [escapeRef]);

  /* A TICK OR A DELIVERED REPLY FILES THE WHOLE ANSWER, every filing of it,
   * read off the feed as it is now so a filing that landed while he typed
   * leaves with its group. */
  const finishMessage = (row: AnswerRowRead) => {
    const key = groupKey(row);
    const group = currentGroup(
      feedRows(useStore.getState().answers), key, items.find((item) => item.key === key)?.group,
    );
    if (!group) return false;
    cards.tickGroup(group);
    if (cards.live.current && focusedMessage.current === rowId(row)) closeMessage();
    return true;
  };

  const message = (item: WaitingItem) => opened && opened.key === item.key ? (
    <div className={css.message} data-inbox-message={rowId(opened.row)}>
      <AnswerCard
        row={opened.row}
        cards={{ ...cards, unfold: closeMessage }}
        opts={{
          

          read: false, card: false, showLane: false, onTick: () => { finishMessage(opened.row); },
          tickWhat: `File the message from ${namer.words(opened.row.lane, opened.row.lane, rowHost(opened.row))}: ${opened.row.question}`,
          onDelivered: () => finishMessage(opened.row),
        }}
      />
    </div>
  ) : null;

  return (
    <>
      {inPlace.viewPane && (
        <div className={css.inPlace} data-estate-inbox-view="">
          <DocPane
            key="inbox-view"
            pane={inPlace.viewPane}
            paneIndex={-1}
            multi={false}
            focused
            span={false}
            back={{ onBack: cards.back }}
            {...(onLeave ? { onOpenedInTab: onLeave } : {})}
          />
        </div>
      )}
      <div
        {...keyboard.props}
        className={`${css.list} ${keyboard.className}`}
        data-estate-tray="inbox"
        onFocusCapture={keyboard.capture}
        onClickCapture={keyboard.capture}
        style={inPlace.viewPane ? { display: 'none' } : undefined}
      >
        {keyboard.help}
        {unreadable !== null && <p className={css.quiet} data-estate-inbox-why="">{unreadable}</p>}
        {/* THE FILTER, one segmented control under the head (tile 3). Drawn while there is a list to filter; each
            segment says its count, so a segment with nothing under it reads 0 and its list says so in a sentence. */}
        {unreadable === null && items.length > 0 && (
          <div className={css.filterRow} data-estate-inbox-filter={filter}>
            <span className={css.seg} role="group" aria-label="Which notes to show">
              {TRAY_FILTERS.map((each) => {
                const count = each.id === 'all' ? items.length : items.filter((item) => inTrayFilter(item, each.id)).length;
                return (
                  <button
                    key={each.id}
                    type="button"
                    className={`${css.segItem} ${filter === each.id ? css.segOn : ''}`}
                    aria-pressed={filter === each.id}
                    data-estate-inbox-filter-item={each.id}
                    data-estate-inbox-filter-count={String(count)}
                    onClick={() => chooseFilter(each.id)}
                  >
                    {each.word}
                    <span className={`mono ${css.segCount}`}>{count}</span>
                  </button>
                );
              })}
            </span>
          </div>
        )}
        {unreadable === null && items.length > 0 && shown.length === 0 && (
          <p className={css.quiet} data-estate-inbox-filter-empty="">
            {TRAY_FILTERS.find((each) => each.id === filter)?.empty}
          </p>
        )}
        {unreadable === null && shown.map((item) => {
          /* A QUESTION IN AN AGENT'S CHAT (lib/inboxChatAsks): its own row, whose one press opens that chat. It has no
             tick, no snooze and no mark, and the keys pass it by (it carries no `data-inbox-key-row`). */
          if (isChatAsk(item)) return <ChatAskRow key={item.key} item={item} panel={false} now={now} onOpened={onLeave} />;
          const words = rowWords(item.row);
          const need = needWords(item);
          const evalForm = rowEvalForm(item.row);
          const age = item.askedAt === null ? null : waitedWords(now - item.askedAt);
          const open = opened?.key === item.key;
          return (
            <div
              key={item.key}
              className={css.item}
              data-inbox-key-row={rowId(item.row)}
              data-inbox-snooze={item.key}
              data-estate-inbox-item={item.need}
              data-open={open ? '' : undefined}
              tabIndex={-1}
            >
              <div className={css.face}>
                <button
                  type="button"
                  className={css.open}
                  /* PASS IT ON: drag the note onto a lane's row on the rail (inbox/notePassGrip). */
                  {...passGrip(() => passNoteOf(item.row))}
                  data-estate-inbox-lane={item.row.lane}
                  data-inbox-unfold=""
                  id={noteRowId('tray', item.row.lane, item.row.file)}
                  aria-expanded={open}
                  aria-label={rowLabel(item, words, age, namer)}
                  onClick={(event) => toggleMessage(item, event.currentTarget)}
                >
                  <span className={css.dot} data-unread={item.unread ? '' : undefined} aria-hidden="true" />
                  {
}
                  <span className={css.from} data-inbox-face="" aria-hidden="true">
                    <Plate kind="lane" id={item.row.lane} size={22} />
                  </span>
                  <span className={css.words}>
                    <span className={css.headline} data-estate-inbox-headline="">{words.headline}</span>
                    {(need !== null || words.line !== '') && (
                      <span className={css.line} data-estate-inbox-line="">
                        {need !== null && <span className={css.need} data-estate-inbox-need={item.need}>{need}</span>}
                        {need !== null && words.line !== '' ? ' ' : null}
                        {words.line}
                      </span>
                    )}
                    {/* BACK FROM A SNOOZE, said quietly: it is at the top of
                        the list because he asked for it at this time, and
                        nothing else about it shouts. */}
                    {item.back && <span className={css.back} data-estate-inbox-back="">Back from snooze.</span>}
                  </span>
                </button>
                <span className={css.aside}>
                  <span className={css.top}>
                    {/* IMPORTANT, one quiet dot before the age (canon 1 Oct, item 4): the tray hides the card's own row
                        line, so the mark the pane draws there is drawn here too. No words, no fill. */}
                    {rowImportant(item.row) && <ImportantMark id={rowId(item.row)} />}
                    {age !== null && <span className={css.age} data-estate-inbox-age={age}>{age}</span>}
                    {/* NO SNOOZE BUTTON (audit cut 3, 4 Oct 2026): `s` on
                        the row opens the same menu under it. */}
                    {/* THE TICK FILES IT FROM HERE, the pane's own act on the
                        whole answer; `e` presses this same button. */}
                    <button
                      type="button"
                      className={css.tick}
                      data-answer-tick={rowId(item.row)}
                      aria-label={`File the message from ${namer.words(item.row.lane, item.row.lane, rowHost(item.row))}: ${words.headline}`}
                      data-tip={tip('File this one. It waits in the archive, untouched on the workspace.')}
                      onClick={() => { finishMessage(item.row); }}
                    >
                      {/* The set's done mark (tile 3), in place of the font's tick. */}
                      <SetGlyph name="state-done" size={12} />
                    </button>
                  </span>
                  {
}
                  {evalForm !== null && !open && (
                    <EvalRowButton
                      form={evalForm}
                      target={{ host: rowHost(item.row), lane: item.row.lane, note: item.row.file, id: rowId(item.row) }}
                      headline={rowAnswerHeadline(item.row)}
                      className={css.primary}
                      after={<SetGlyph name="ctl-open" size={12} className={css.doorGlyph} />}
                      {...(item.row.reply === undefined ? {} : { sentReply: item.row.reply })}
                    />
                  )}
                  {item.primary !== null && (
                    <button
                      type="button"
                      className={css.primary}
                      data-estate-inbox-primary={item.primary.kind}
                      aria-label={`${item.primary.word}: ${words.headline}`}
                      onClick={(event) => pressPrimary(item, event.currentTarget)}
                    >
                      {item.primary.word}
                      {/* THE DOOR'S ARROW, the set's open mark (tile 3: "See the fix" with its arrow). */}
                      <SetGlyph name="ctl-open" size={12} className={css.doorGlyph} />
                    </button>
                  )}
                </span>
              </div>
              {snoozing === item.key && (
                <div className={css.snoozeSlot}>
                  <SnoozeMenu onSnooze={(until) => snoozeItem(item, until)} onClose={() => closeSnooze(item.key)} />
                </div>
              )}
              {message(item)}
            </div>
          );
        })}
        {/* THE SNOOZED LIST, so nothing he snoozed is hidden for good: every
            snoozed note, when it comes back, and the press that brings it back
            now. It exists only while something is snoozed. */}
        {unreadable === null && snoozed.length > 0 && (
          <div className={css.snoozed} data-estate-inbox-snoozed={String(snoozed.length)}>
            <button
              type="button"
              className={css.snoozedHead}
              aria-expanded={snoozedOpen}
              data-estate-inbox-snoozed-toggle=""
              onClick={() => setSnoozedOpen((was) => !was)}
            >
              {snoozed.length === 1 ? '1 snoozed note' : `${snoozed.length} snoozed notes`}
            </button>
            {snoozedOpen && (
              <SnoozedList
                rows={snoozed.map((entry) => ({ key: entry.key, headline: rowWords(entry.row).headline, until: entry.entry.until }))}
                now={now}
                onUnsnooze={(key) => useStore.getState().unsnoozeAnswer(key)}
              />
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** THE FOOT: the keys, and the one door into the whole inbox, drawn in every
 *  state so there is never a tray with no way in. */
export function InboxTrayFoot({ onClose }: { onClose: () => void }): JSX.Element {
  const openAll = () => {
    useStore.getState().setAnswersLane(null);
    const opened = useStore.getState().openAnswers(null);
    onClose();
    if (!opened.ok) reportFailure('There was nowhere to open the inbox.');
  };
  return (
    <footer className={css.foot} data-estate-inbox-foot="">
      <span className={css.keys}>
        {/* THE ENTER KEY CAP CARRIES THE SET'S SEND GLYPH (tile 3); its name is still Enter to a screen reader. */}
        <kbd>j</kbd><kbd>k</kbd> move, <kbd aria-label="Enter"><SetGlyph name="compose-send" size={10} /></kbd> opens,{' '}
        {/* THE KEY e ASKS TWICE (src/lib/inboxKeyArm.ts), so the foot draws its cap twice, as j and k stand side by side. */}
        <kbd>r</kbd> replies, <kbd>e</kbd><kbd>e</kbd> ticks, <kbd>s</kbd> snoozes, <kbd>?</kbd> all keys
      </span>
      <button type="button" className={css.all} data-estate-inbox-all="" onClick={openAll}>Open inbox</button>
    </footer>
  );
}
