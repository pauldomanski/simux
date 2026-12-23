/* Tab strip.
 *
 * Tabs belong to the active seat's session and are never rebuilt on a seat
 * switch: the store owns that guarantee; this file only renders it.
 *
 * The ✕ appears only when more than one tab is open, so a single-tab seat has
 * no way to close its last terminal by accident.
 *
 * ── The tablist pattern, and why it is implemented rather than dropped ──
 *
 * `role="tablist"` is a promise about the keyboard: one tab stop for the whole
 * strip, and Left/Right to move between tabs inside it. R10-P1-3 found the role
 * claimed and the promise unkept: every tab was its own tab stop, the handler
 * answered only Enter and Space, and Right Arrow moved neither focus nor
 * selection. A keyboard-first tool does not get to drop the role instead: an
 * operator who never touches the mouse has to be able to change tabs.
 *
 * So: roving tabindex (only the selected tab is in the normal tab order),
 * Left/Right/Home/End move focus AND selection together (selecting a tab here
 * costs nothing, so automatic activation is right) and Delete closes.
 *
 * The ✕ is also a SIBLING of the tab now, not a child of it. Nested inside
 * `role="tab"`, macOS flattened the pair into one accessible object named
 * `MAIN Close Main` with no separately reachable close action. The wrapper
 * carries the tab's chrome; the two controls inside it stay two controls.
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { useStore } from '../../store/useStore';
import { tabAsking } from '../../lib/attention';
import { onVeilChange } from '../../lib/veil';
import type { TerminalTarget } from '../../types/estate';
import { TerminalTargetChoices } from './PaneChooser';
import RowMenu, { type RowMenuAt, type RowMenuItem } from '../rail/RowMenu';
import { paneCaptureDoor } from '../../lib/paneCapture';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import RowRename from '../rail/RowRename';
import { useRowReorder } from '../rail/RowReorder';
import { departingProps, EXIT_BELT_MS } from '../../lib/departures';
import css from './TabStrip.module.css';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { reportFailure } from '../../lib/alert';

interface Props {
  /**
   * An owning surface may freeze the whole strip without hiding its furniture.
   * `inert` removes pointer, keyboard and accessibility access in one browser
   * attribute. Lane proof does not drive this gate: bare tab and split creator
   * actions remain available without a lane.
   */
  inert?: boolean;
}



type Picker = { kind: 'tab' };

type TabInteraction =
  | { kind: 'menu'; tabId: string; x: number; y: number }
  | { kind: 'rename'; tabId: string };

interface MenuPlacement {
  left: number;
  top: number;
  maxHeight: number;
  side: 'above' | 'below';
}

const MENU_GAP = 6;
const MENU_MARGIN = 12;

export function placeAnchoredMenu(
  anchor: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
  menu: Pick<DOMRect, 'width' | 'height'>,
  viewport: { width: number; height: number },
): MenuPlacement {
  const availableWidth = Math.max(0, viewport.width - MENU_MARGIN * 2);
  const width = Math.min(menu.width, availableWidth);
  const maximumLeft = Math.max(MENU_MARGIN, viewport.width - MENU_MARGIN - width);
  const preferredLeft = anchor.left + width <= viewport.width - MENU_MARGIN
    ? anchor.left
    : anchor.right - width;
  const left = Math.min(maximumLeft, Math.max(MENU_MARGIN, preferredLeft));

  const roomBelow = Math.max(0, viewport.height - MENU_MARGIN - anchor.bottom - MENU_GAP);
  const roomAbove = Math.max(0, anchor.top - MENU_GAP - MENU_MARGIN);
  const side = menu.height <= roomBelow || roomBelow >= roomAbove ? 'below' : 'above';
  const maxHeight = side === 'below' ? roomBelow : roomAbove;
  const height = Math.min(menu.height, maxHeight);
  const top = side === 'below'
    ? anchor.bottom + MENU_GAP
    : anchor.top - MENU_GAP - height;

  return { left, top, maxHeight, side };
}



interface TabGhost {
  id: number;
  label: string;
  width: number;
  /** The index the tab held in the run when it was closed. */
  at: number;
  /** For the timeout belt: a ghost whose animationend never comes is
   *  unmounted a beat after the exit should have finished. */
  bornAt: number;
}

export default function TabStrip({ inert = false }: Props = {}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const agentId = useStore((s) => s.agent);
  const session = useStore((s) => s.sessions[s.agent]);
  const selectTab = useStore((s) => s.selectTab);
  const closeTab = useStore((s) => s.closeTab);
  const newTab = useStore((s) => s.newTab);
  const openWebTab = useStore((s) => s.openWebTab);
  const renameTab = useStore((s) => s.renameTab);
  const moveTab = useStore((s) => s.moveTab);
  const setTabPinned = useStore((s) => s.setTabPinned);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [menuPlacement, setMenuPlacement] = useState<MenuPlacement | null>(null);
  const [tabInteraction, setTabInteraction] = useState<TabInteraction | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  /* Where the roving tabindex has to put the keyboard. React re-renders the
   * strip after `selectTab`, but focus is not state: nothing moves it unless
   * this file does. */
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const focusAfterClose = useRef(false);

  /* Written as an ATTRIBUTE rather than as a prop, because React 18 has no
   * `inert` in its DOM typings and a value it does not know is a value it may
   * drop. The same imperative form the shell uses to seal the bands behind a
   * modal, for the same reason: this is a browser capability, not React state. */
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return undefined;
    if (inert) strip.setAttribute('inert', '');
    else strip.removeAttribute('inert');
    return () => strip.removeAttribute('inert');
  }, [inert]);

  

  const tabId = (t: { panes: readonly { id: string }[] }): string =>
    `tab:${t.panes[0]?.id ?? 'bare'}`;
  const tabIds = (session?.tabs ?? []).map(tabId);
  const tabIdsKey = tabIds.join('|');

  /* An interaction follows its tab through a slot change. If that tab leaves,
   * the interaction closes and focus follows the store's active survivor. */
  useLayoutEffect(() => {
    const interactionGone = tabInteraction !== null
      && !tabIds.includes(tabInteraction.tabId);
    if (!interactionGone && !focusAfterClose.current) return;
    if (interactionGone) setTabInteraction(null);
    focusAfterClose.current = false;
    tabRefs.current[session?.active ?? 0]?.focus();
  }, [session?.active, tabIdsKey, tabInteraction]);

  const reorder = useRowReorder({
    ids: tabIds,
    axis: 'x',
    /* .tabRun packs the tabs edge to edge; the step is the tab's own width. */
    gapPx: 0,
    enabled: tabInteraction?.kind !== 'rename' && tabIds.length > 1,
    dress: { lift: css.dragLift, part: css.dragPart, glide: css.dragGlide },
    place: (id, to) => {
      /* The CURRENT index of the tab the id names, never the slot the drag
       * began at. `-1` is a tab that closed mid-flight: nothing moves. */
      const from = (session?.tabs ?? []).findIndex((t) => tabId(t) === id);
      if (from !== -1) moveTab(from, to);
    },
  });

  useEffect(() => {
    if (!picker) return undefined;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && pickerRef.current?.contains(target)) return;
      setPicker(null);
    };
    /* ON THE ESCAPE LAYER STACK, not a bubble-phase document listener: the
     * empty message box hands Escape to the lane (lib/boxKeys), so a picker
     * that closed only in the bubble phase would close AND interrupt the lane
     * behind it. The stack spends the press in the capture phase. */
    const disarm = armEscapeLayer(() => setPicker(null));
    document.addEventListener('pointerdown', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      disarm();
    };
  }, [picker]);

  useLayoutEffect(() => {
    if (!picker) return undefined;
    const update = () => {
      const trigger = addRef.current;
      const menu = pickerRef.current;
      if (!trigger || !menu) return;
      const menuBounds = menu.getBoundingClientRect();
      setMenuPlacement(placeAnchoredMenu(
        trigger.getBoundingClientRect(),
        { width: menuBounds.width, height: Math.max(menuBounds.height, menu.scrollHeight) },
        { width: window.innerWidth, height: window.innerHeight },
      ));
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [picker]);

  const [tabGhosts, setTabGhosts] = useState<TabGhost[]>([]);
  const ghostSeq = useRef(0);
  const hasSession = session !== undefined;
  /* A session boundary cannot carry an exit decoration into the next strip. */
  useEffect(() => { setTabGhosts([]); }, [agentId, hasSession]);
  /* AN EXIT MUST END: the belt unmounts a ghost whose animationend was
   * dropped, and refuses a backward clock rather than trusting it. */
  useEffect(() => {
    if (tabGhosts.length === 0) return undefined;
    const timer = window.setTimeout(() => {
      setTabGhosts((all) => all.filter((ghost) => {
        const age = Date.now() - ghost.bornAt;
        return age >= 0 && age < EXIT_BELT_MS;
      }));
    }, EXIT_BELT_MS + 10);
    return () => window.clearTimeout(timer);
  }, [tabGhosts]);
  /* THE ATTENTION LAW (2026-08-24): a tab whose pane is asking a human
   * question flashes yellow, active or not, so a background question cannot
   * go invisible. The veil subscription keeps the answer current. */
  /* The snapshot is the string of which tabs ask, so only a tab starting or stopping to ask draws the strip again,
   * not every hidden pane's scan. */
  const askingNow = (): string => (session?.tabs ?? []).map((t) => (tabAsking(t) ? '1' : '0')).join('');
  useSyncExternalStore(onVeilChange, askingNow, askingNow);

  if (!session) return <div ref={stripRef} className={css.strip} />;

  const tabs = session.tabs;
  const closable = tabs.length > 1;
  const dropTabGhost = (id: number): void => {
    setTabGhosts((all) => all.filter((ghost) => ghost.id !== id));
  };
  /* Measured BEFORE closeTab runs, off the wrapper the strip is drawing right
   * now, because after the store moves there is nothing left to measure. */
  const noteTabExit = (i: number): void => {
    const id = tabs[i] ? tabId(tabs[i]) : '';
    const wrapper = stripRef.current?.querySelector<HTMLElement>(`[data-tab-hold="${id}"]`);
    ghostSeq.current += 1;
    setTabGhosts((all) => [...all, {
      id: ghostSeq.current,
      label: tabs[i]?.label ?? '',
      width: wrapper ? Math.round(wrapper.getBoundingClientRect().width) : 0,
      at: i,
      bornAt: Date.now(),
    }]);
  };

  /** Move selection and focus together. The tablist's automatic-activation
   *  form: the operator arrows onto a tab and is on it. */
  const goTo = (i: number) => {
    const at = (i + tabs.length) % tabs.length;
    selectTab(at);
    tabRefs.current[at]?.focus();
  };

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault();
        goTo(i + 1);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        goTo(i - 1);
        break;
      case 'Home':
        e.preventDefault();
        goTo(0);
        break;
      case 'End':
        e.preventDefault();
        goTo(tabs.length - 1);
        break;
      /* The same rule the ✕ keeps: a seat's last tab cannot be closed by
       * accident, so there is nothing to press when `closable` is false. */
      case 'Delete':
      case 'Backspace':
        /* A pinned document tab is kept by the same rule: nothing to press. */
        if (!closable || tabs[i]?.docTab?.pinned) return;
        e.preventDefault();
        noteTabExit(i);
        focusAfterClose.current = true;
        closeTab(i);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        selectTab(i);
        break;
      default:
    }
  };

  const onClose = (e: MouseEvent, i: number) => {
    // The ✕ is a sibling of the tab, not a child of it, so this stops nothing
    // of the tab's: it stops the strip from treating the press as a select.
    e.stopPropagation();
    noteTabExit(i);
    focusAfterClose.current = true;
    closeTab(i);
  };

  const openTabMenu = (e: MouseEvent, i: number) => {
    e.preventDefault();
    e.stopPropagation();
    const tab = tabs[i];
    if (!tab) return;
    setTabInteraction({ kind: 'menu', tabId: tabId(tab), x: e.clientX, y: e.clientY });
  };

  const pickTerminal = (target: TerminalTarget) => {
    if (!picker) return;
    newTab(target);
    setPicker(null);
  };

  /* A NEW BROWSER TAB, waiting for an address (browser tabs, 2026-09-26). */
  const pickBrowser = () => {
    setPicker(null);
    const opened = openWebTab('');
    if (!opened.ok) reportFailure('Could not open a browser tab.', opened.detail);
  };

  

  const recordingItems = (
    tab: { focus: number; panes: readonly { ptyId: string }[] },
  ): RowMenuItem[] => {
    const door = paneCaptureDoor();
    /* THE PANE HE IS IN, not the first one on the tab.
     *
     * Astra VERDICT-5 item 10: this read `panes[0]`, so on a split tab the
     * trigger armed the left pane however he had split it and whichever one he
     * was working in. The instrument exists to diagnose the composer he is
     * typing in, so recording a different pane is not a smaller version of the
     * feature, it is the wrong reading taken confidently. `focus` is the tab's
     * own index of the pane with the caret; the first pane is the fall back for
     * an index that names nothing, which keeps a one pane tab exactly as it
     * was. */
    const ptyId = tab.panes[tab.focus]?.ptyId ?? tab.panes[0]?.ptyId ?? '';
    if (!door || !ptyId) return [];
    const armed = door.armed();
    const here = armed !== null && armed.ptyId === ptyId;
    if (!here) {
      return [{
        id: 'record-pane',
        label: armed === null ? 'Record this pane' : 'Record this pane instead',
        run: () => { try { door.arm(ptyId, 'Operator'); } catch { /* a pane the door cannot see */ } },
      }];
    }
    return [
      {
        id: 'save-recording',
        label: 'Save the recording',
        /* FREEZE FIRST, THEN WRITE. The freeze copies the history into a slot
         * that later events cannot rewrite, so what lands on disk is the state
         * at the moment he pressed rather than the state after the write's own
         * work. The reveal is best effort: a file that landed is worth having
         * even where Finder refuses to come forward. */
        run: () => {
          void (async () => {
            try {
              

              await door.bracket(ptyId, 'Operator pressed save');
              const path = await door.write(ptyId);
              await revealItemInDir(path).catch(() => undefined);
            } catch { /* the door's own refusal sentence is on its return */ }
          })();
        },
      },
      {
        id: 'stop-recording',
        label: 'Stop recording',
        run: () => door.disarm(),
      },
    ];
  };

  const menuIndex = tabInteraction?.kind === 'menu'
    ? tabs.findIndex((tab) => tabId(tab) === tabInteraction.tabId)
    : -1;
  const menuTab = menuIndex === -1 ? null : tabs[menuIndex];
  const tabMenu: RowMenuAt | null = tabInteraction?.kind === 'menu' && menuTab
    ? {
      x: tabInteraction.x,
      y: tabInteraction.y,
      subject: `${menuTab.label} tab`,
      items: [
        {
          id: 'rename-tab',
          label: 'Rename',
          run: () => setTabInteraction({ kind: 'rename', tabId: tabInteraction.tabId }),
        },
        

        ...(menuTab.docTab
          ? [{
            id: menuTab.docTab.pinned ? 'unpin-tab' : 'pin-tab',
            label: menuTab.docTab.pinned ? 'Unpin' : 'Pin',
            run: () => setTabPinned(menuIndex, !menuTab.docTab?.pinned),
          }]
          : []),
        ...recordingItems(menuTab),
      ],
    }
    : null;

  const tabNodes = tabs.map((t, i) => {
    const id = tabId(t);
    const selected = i === session.active;
    const asking = tabAsking(t);
    /* The reorder hold and grip ride the tab's own wrapper, the way a
     * seat row is its own grip: a press that stays under the lift
     * threshold is still the click, the rename and the close it
     * always was, and the trailing click of a real drag is eaten so
     * a drop never selects. The hold's dress JOINS the tab's own
     * class rather than replacing it, because here the wrapper IS
     * the tab. */
    const held = reorder.hold(id, i);
    const { className: heldClass, ...heldRest } = held;
    return (
      <div
        key={`${agentId}:${id}`}
        data-tab-hold={id}
        className={`${css.tab} ${selected ? css.tabActive : ''} `
          + `${asking ? css.tabAsking : ''} ${t.docTab ? css.tabDoc : ''} ${heldClass ?? ''}`}
        {...(asking ? { 'data-tab-asking': 'true' } : {})}
        {...(t.docTab ? { 'data-tab-doc': t.docTab.pinned ? 'pinned' : '' } : {})}
        {...(t.panes.some((p) => p.kind === 'web') ? { 'data-tab-web': '' } : {})}
        role="presentation"
        onContextMenu={(e) => openTabMenu(e, i)}
        {...heldRest}
        {...reorder.grip(id)}
      >
        {tabInteraction?.kind === 'rename' && tabInteraction.tabId === id ? (
          <RowRename
            id={`${agentId}:${id}`}
            value={t.label}
            className={css.tabRename}
            what={`${t.label} tab`}
            onCommit={(name) => renameTab(i, name)}
            onCancel={() => setTabInteraction(null)}
          />
        ) : (
          <button
            type="button"
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            className={css.tabLabel}
            role="tab"
            aria-selected={selected}
            /* Roving: the strip is ONE tab stop, and it is the selected
             * tab. Everything else is reached with the arrows. */
            tabIndex={selected ? 0 : -1}
            {...(t.docTab?.pinned ? { 'aria-label': `${t.label}, pinned` } : {})}
            onClick={() => selectTab(i)}
            

            onDoubleClick={(e) => { e.preventDefault(); setTabInteraction({ kind: 'rename', tabId: id }); }}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            {t.docTab ? <span className={css.docLabel}>{t.label}</span> : t.label}
          </button>
        )}
        {t.docTab && (
          

          <button
            type="button"
            className={`${css.pin} ${t.docTab.pinned ? css.pinOn : ''} hit-target`}
            data-tab-pin={t.docTab.pinned ? 'pinned' : ''}
            aria-label={`${t.docTab.pinned ? 'Unpin' : 'Pin'} ${t.label}`}
            aria-pressed={t.docTab.pinned}
            tabIndex={selected ? 0 : -1}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setTabPinned(i, !t.docTab?.pinned);
            }}
          >
            <span className={css.pinMark} aria-hidden="true" />
          </button>
        )}
        {closable && !t.docTab?.pinned && (
          <button
            type="button"
            className={`${css.close} hit-target`}
            aria-label={`Close ${t.label}`}
            /* Follows the roving index for the same reason the tabs do:
             * one Tab into the strip, one Tab out of it. The close of a
             * tab the operator is not on is reached by arrowing to that
             * tab, or with Delete, which never needs the button. */
            tabIndex={selected ? 0 : -1}
            onClick={(e) => onClose(e, i)}
          >
            ✕
          </button>
        )}
      </div>
    );
  });
  /* The run the strip draws: the live tabs in the store's own order, each
   * ghost put back at the slot it held. The ghost is inert, aria-hidden and
   * role presentation, so the tablist's one-tab-stop promise is untouched. */
  const tabRow = [...tabNodes];
  for (const ghost of [...tabGhosts].sort((a, b) => a.at - b.at)) {
    tabRow.splice(Math.min(ghost.at, tabRow.length), 0, (
      <div
        key={`ghost:${ghost.id}`}
        className={`${css.tab} ${css.tabGhost}`}
        data-tab-ghost=""
        role="presentation"
        style={{ '--ghost-w': `${ghost.width}px` } as CSSProperties}
        {...departingProps(() => dropTabGhost(ghost.id))}
      >
        <span className={css.tabLabel}>{ghost.label}</span>
      </div>
    ));
  }

  return (
    <div ref={stripRef} className={css.strip} data-inert={inert || undefined}>
      <div className={css.tabs}>
        <div
          className={css.tabRun}
          role="tablist"
          aria-label="Terminal tabs"
          {...reorder.list}
          /* A press anywhere in the run drops the ghosts cold: the reorder
             measures the run on a lift, and a gesture must never measure a
             decoration. An instant close is never a lie. */
          onPointerDownCapture={() => { if (tabGhosts.length > 0) setTabGhosts([]); }}
        >
          {tabRow}
        </div>
        <button
          type="button"
          ref={addRef}
          className={css.add}
          aria-label="New tab"
          aria-haspopup="menu"
          aria-expanded={picker !== null}
          onClick={() => setPicker({ kind: 'tab' })}
        >
          +
        </button>
      </div>

      {picker && (
        <div
          ref={pickerRef}
          className={css.kindMenu}
          aria-label="Terminal kind"
          data-side={menuPlacement?.side}
          style={(menuPlacement ? {
            left: menuPlacement.left,
            top: menuPlacement.top,
            maxHeight: menuPlacement.maxHeight,
          } : {
            left: 0,
            top: 0,
            visibility: 'hidden',
          }) as CSSProperties}
        >
          <TerminalTargetChoices
            menu
            onPick={pickTerminal}
            onBrowser={pickBrowser}
          />
        </div>
      )}
      {tabMenu && (
        <RowMenu
          at={tabMenu}
          onClose={() => setTabInteraction((current) => (
            current?.kind === 'menu' ? null : current
          ))}
        />
      )}
    </div>
  );
}
