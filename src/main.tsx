/* Entry point.
 *
 * Three jobs, in this order and for a reason:
 *   1. Load the token layer, then the base layer. base.css reads tokens.
 *   2. Read estate.json BEFORE the first paint, so the app never shows the
 *      seed estate and then swaps it for the operator's.
 *   3. Keep <html data-register> in step with the store. Every PAPER rule in
 *      the app hangs off that attribute; without this the register toggle
 *      changes state and nothing repaints.
 */

import './styles/tokens.css';
import './styles/base.css';
/* THE SIDE PANE PRIMITIVE LOADS WITH THE BASE SHEETS, before any component
 * sheet. Its readers compose its global classes, and a reader that lays an
 * override over a composed class at the same weight (DetachedWorkspace's
 * `.paneBar` over the bar) wins only because the primitive is earlier in
 * the bundle. It is a plain sheet and not a CSS module for exactly that
 * reason: the bundler places a `composes` dependency where its resolver
 * first meets it, and no import moves it. tests/sidePane.test.ts holds
 * this order. */
import './components/pane/SidePane.css';
/* THE CHAT'S TWO PRIMITIVES LOAD HERE TOO, for the same reason (design round
 * 7). ChatObject.css draws the framed object in the thread, the one card
 * Message.tsx and TaskCard.tsx both use; ChatNotice.css draws what the chat
 * says when something did not happen, which Message, MessageList, TaskCard,
 * ChatComposer and ProviderPicker all use. Their readers compose the global
 * classes and keep their own names, so a reader's later rule still wins.
 * tests/chatSheet.test.ts holds this order. */
import './components/chat/ChatObject.css';
import './components/chat/ChatNotice.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppForWindow, readWindowRole } from './App';
import { useStore } from './store/useStore';
import { startPersistence } from './lib/persist';
import { loadCacheFiles } from './lib/cacheBoot';
import { startReplyRetries } from './lib/replyRetry';
import { loadHisSends } from './lib/hisSends';
import { loadAskMemory } from './lib/askMemory';
import { failureText, reportFailure } from './lib/alert';
import { armFrameLinks, armMainDownloads } from './lib/webLink';
import { startOnboarding } from './lib/onboarding/boot';
import { noteBootState, startPageErrorJournal } from './lib/errorJournal';
import { askPressCopy, isAgentInstance } from './lib/hubHold';
import { noteAgentInstance } from './lib/inboxMarks';
import { notePressCopy } from './lib/pressCopy';
import { armWebTabs } from './lib/webTab';
import { armWindowPage, readWindowQuery, seedWindowPage } from './lib/browserWindow';
import { armSavedPlacesMain, armSavedPlacesWindow } from './lib/browserSavedRelay';
import { armBrowserTabsMain, armBrowserTabsWindow } from './lib/browserTabsRelay';
import { armWindowLook, armWindowLookMain, followWindowGround } from './lib/browserWindowLook';
import { armChromeMirror } from './lib/chromeMirror';
import { armBackgroundCadence } from './lib/backgroundCadence';
import { armWindowAway } from './lib/windowAway';
import { armIdleInstallHold } from './lib/idleInstallHold';
import { armWindowChrome, windowChromeSettled } from './lib/windowChrome';
import { armFrameKeys } from './lib/frameKeys';
import { armEscapeBurst } from './lib/escapeHome';
import { escapeHomeState } from './lib/shortcuts';
import { startDefaultContextMenuGuard } from './lib/defaultContextMenu';
import { bindTheme } from './lib/registerBinding';
import { armLaunchOrigin, launchMark } from './lib/mainThreadMeter';
import { restoreHeldChats } from './lib/heldChats';
import { isTauri } from './lib/pty';
import { armAppUpdater } from './lib/appUpdate';
import { armSecondScreenNative } from './components/secondscreen/pageWindowNative';

/* EVERY WINDOW ERROR AND UNHANDLED REJECTION GOES TO THE BOOT JOURNAL as a
 * page-error line (lib/errorJournal), armed before anything else runs so a
 * failure during boot itself is written down too. It only listens. */
startPageErrorJournal();

/* NO WEBKIT PAGE MENU WHERE DMUX DRAWS NO MENU OF ITS OWN (round 1063 step
 * 11): its Reload item reloads the whole app. Every window role, before the
 * first paint; text fields, terminals and selected text keep the menu
 * (lib/defaultContextMenu). */
startDefaultContextMenuGuard();

/* IS ANYBODY AT THIS WINDOW (lib/backgroundCadence): five minutes with no focus
 * and no input slows every periodic read to one in ten seconds, and the first
 * focus or input reads everything on screen at once. Every window role, every
 * edition and every instance, the hub's agent instance included, before the
 * first read can start. It writes nothing. */
armBackgroundCadence();

/* THE BLINKS REST WHILE NOBODY IS LOOKING (lib/windowAway, speed pass 14 Oct 2026): the estate pip, the clock's colon
 * and the block caret pause while this window is hidden or not focused, and blink exactly as before while it is
 * focused. Every window role. It writes one attribute on the document's root and nothing else. */
armWindowAway();
/* INSTALL WHILE AWAY, the page's half (lib/idleInstallHold): answers the app's once a minute ask whether anything is unsent
 * or open, only while a ready update waits and he has been away 20 minutes. Every window role. Writes nothing. */
armIdleInstallHold();


armWindowChrome();
armFrameKeys();


armEscapeBurst(() => escapeHomeState());

const root = document.getElementById('root');
if (!root) throw new Error('SIMUX: #root is missing from index.html');

/* LAUNCH MARKS (speed build, rank 12): the module ran. The Rust start time is asked for in parallel and only changes
 * what the marks are read against. */
launchMark('js');
void armLaunchOrigin();

async function boot(): Promise<void> {
  const role = readWindowRole();
  

  armSecondScreenNative(role);
  

  const agent = await isAgentInstance();
  noteAgentInstance(agent);
  /* AND WHETHER IT IS A PRESS COPY (ship BT, 19 Oct 2026, lib/pressCopy), so the message box knows before the first
   * paint which lanes it may not write to. A failed ask is not a copy; the core's own wall still holds. */
  notePressCopy(await askPressCopy());
  /* A failed read must not cost the operator the app. persist.ts handles the
   * failures it can name (a missing file, a denied one, a mangled one) and
   * announces the last two itself, so this catches only the truly unexpected.
   * It still says so: the app must never come up as if persistence were fine.
   * `alert.ts` holds anything reported here, and lib/notices draws it once NoticeArea mounts below. */
  /* THE STEPS THAT NEED NOTHING FROM EACH OTHER RUN TOGETHER (speed pass, 17 Oct 2026): the persistence read, the links
   * in HTML documents and the browser tabs' listener waited in a row before the first paint, each a round trip to the
   * core. Persistence and the two arms are independent; what reads persisted state (his unsent marks, the reply
   * retries, the choice between setup and the app) follows it, and runs beside the other. */
  await Promise.all([
    /* The first read of the window's state lands before the first paint (at most 400 ms), so the top left opens where it
     * stands and the mark never slides at launch (lib/windowChrome). */
    windowChromeSettled(),
    /* THE FOUR FILE BACKED CACHES (lib/cacheFiles, lib/cacheBoot): the last good inbox listing, the lane names, the seen
     * keys and the lane effort record are read from the app's own files before the first paint, so a launch with the
     * server unreachable still draws the cached inbox and the lane names. Never throws; capped at 1.5 s. */
    loadCacheFiles(),
    startPersistence({ ownsInbox: role === 'main' }).catch((err: unknown) => {
      reportFailure('SIMUX could not start persistence, so this session will not be saved', failureText(err), true);
    }),
    role === 'main'
      ? armFrameLinks().catch((err: unknown) => {
        reportFailure('Links inside HTML documents will not open in this session.', failureText(err));
      })
      : undefined,
    role === 'main'
      ? armMainDownloads().catch((err: unknown) => {
        reportFailure('Open the original page in your browser to save files this session.', failureText(err));
      })
      : undefined,
    role === 'main'
      ? armWebTabs().catch((err: unknown) => {
        reportFailure('Browser tabs will not open in this session; links open in your browser.', failureText(err));
      })
      : undefined,
    /* A BROWSER PAGE'S OWN WINDOW (browser build C, step 2, 25 Oct 2026) hears its page's events as main does, each
     * routed once to the window that holds the page (lib/webTab), so its bar follows its page. Links inside HTML
     * documents are not armed here: main opens every link, and a second listener would open it twice. */
    role === 'browser-window'
      ? armWebTabs().catch((err: unknown) => {
        reportFailure('This window cannot follow its page, so its title and address may not change.', failureText(err));
      })
      : undefined,
    /* MAIN WRITES THE SAVED PLACES A BROWSER PAGE'S OWN WINDOW SAVES (lib/browserSavedRelay), and sends the list back. */
    role === 'main'
      ? armSavedPlacesMain().catch((err: unknown) => {
        reportFailure('Saved places in a page\'s own window will not be kept in this session.', failureText(err));
      })
      : undefined,
    /* MAIN APPLIES THE TAB PRESSES A BROWSER PAGE'S OWN WINDOW SENDS (lib/browserTabsRelay), and sends the list back. */
    role === 'main'
      ? armBrowserTabsMain().catch((err: unknown) => {
        reportFailure('Tabs in a page\'s own window will not work in this session.', failureText(err));
      })
      : undefined,
    /* MAIN TELLS A BROWSER PAGE'S OWN WINDOW EACH NEW THEME (lib/browserWindowLook), so it takes the look main takes. */
    role === 'main'
      ? armWindowLookMain().catch((err: unknown) => {
        reportFailure('A page\'s own window will not follow a change of theme in this session.', failureText(err));
      })
      : undefined,
  ]);

  /* THE WINDOW'S PAGE (lib/browserWindow): its store is given the browser's record from its query, since estate.json keeps
   * none, and it listens for main to say the page is its own, then says it is ready. Nothing else boots here: no
   * onboarding, no held chats, no boot line. */
  if (role === 'browser-window') {
    const query = readWindowQuery(window.location.search);
    if (query !== null) {
      seedWindowPage(query);
      /* Its saved places go to main and come back from it, armed before it says ready, so main's first list is heard. */
      await armSavedPlacesWindow(query.view).catch((err: unknown) => {
        reportFailure('This window cannot save places, so its star and Saved places only show what it opened with.', failureText(err));
      });
      /* Its tab row is main's list, and its presses go to main (lib/browserTabsRelay), armed before it says ready, so main's
       * first list is heard. */
      await armBrowserTabsWindow(query.view).catch((err: unknown) => {
        reportFailure('This window cannot show its tabs, so it shows only its one page.', failureText(err));
      });
      /* It takes each theme main tells it (lib/browserWindowLook), armed before it says ready, so main's first is heard. */
      await armWindowLook().catch((err: unknown) => {
        reportFailure('This window will not follow a change of theme, so it keeps the look it opened with.', failureText(err));
      });
      await armWindowPage(query.view).catch((err: unknown) => {
        reportFailure('This window could not take its page, so the page stays on its stage.', failureText(err));
      });
    }
  }

  launchMark('estate');

  /* HIS OWN SEND RECORD (lib/hisSends) is read before the first paint in every window, so a lane's chat judges each row
   * against what SIMUX sent for him from its first draw. It never throws; a record it cannot read starts afresh. */
  await loadHisSends();

  if (role === 'main') {
    await Promise.all([
      /* His unsent eval marks are read before the first paint, so an eval tab restored at launch opens on them. */
      loadAskMemory().then(() => startReplyRetries()),
      startOnboarding().catch((err: unknown) => {
        reportFailure('SIMUX could not decide whether to show setup, so it opened the app', failureText(err));
      }),
    ]);
  }

  /* HIS LAST LANE'S CHAT IN THE FIRST PAINT (silk build S3, changes b and f): the chats this Mac kept are read back now,
   * the lane on screen first (lib/heldChats), so the chat that mounts in the render below draws his last exchanges from
   * them, rather than from a read the app's own effects would start only after its first commit. It awaits nothing;
   * App's own start of the held chats finds the same read under way. */
  if (role === 'main' && isTauri()) void restoreHeldChats();

  /* ONE BOOT-STATE LINE PER LAUNCH: the lane the restored estate selects and
   * whether its inbox pane is open, so a window that blanks at launch can be
   * read against what it was asked to draw. The main window only; a chat child
   * draws no lane. */
  if (role === 'main') noteBootState(useStore.getState());

  


  

  if (role === 'main') void armAppUpdater();

  

  if (role === 'main') armChromeMirror();

  bindTheme(document.documentElement, window.matchMedia('(prefers-color-scheme: dark)'));
  /* A BROWSER PAGE'S OWN WINDOW GIVES ITS MAC WINDOW ITS PAGE'S GROUND, now and on each look its root takes after the
   * binding above (lib/browserWindowLook), so the Mac never draws another ground at a first frame or a resize. */
  if (role === 'browser-window') followWindowGround();

  createRoot(root!).render(
    <StrictMode>
      <AppForWindow role={role} />
    </StrictMode>,
  );
  launchMark('render');
}

void boot();
