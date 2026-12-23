


import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useStore } from '../store/useStore';
import SetGlyph from './avatar/SetGlyph';
import { scopeIds } from './avatar/glyphSet';
import SIMUX_TRACKED from '../assets/simux/simux-topleft-tracked.svg?raw';
import { selectedTheme, themeOf } from '../lib/themes';
import { useTip } from '../lib/tips';
import EstateCluster, { type QuietDoorDress } from './estate/EstateCluster';
import { AppUpdateLine } from './update/AppUpdateLine';
import styles from './TopBar.module.css';
import { DOCK_CLOCK_MS } from '../lib/dock';

export interface TopBarClockReadout {
  local: string;
  utc: string;
  /** The word for the zone the local reading is in: SAST in South Africa, else the zone's own short name. */
  zone: string;
}

const CLOCK_FORMAT: Intl.DateTimeFormatOptions = {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
};

/** The zone word beside the clock. South Africa reads SAST, the word he writes; every other zone reads its own short
 *  name as the system spells it (UTC, BST, GMT+2), never a guess. */
export function clockZoneWord(at: Date): string {
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { zone = ''; }
  if (zone === 'Africa/Johannesburg') return 'SAST';
  const part = new Intl.DateTimeFormat('en-GB', { timeZoneName: 'short' }).formatToParts(at)
    .find((p) => p.type === 'timeZoneName')?.value;
  return (part ?? '').toUpperCase();
}

/** Local means the Mac process zone. UTC is always named explicitly. */
export function formatTopBarClock(at: Date): TopBarClockReadout {
  return {
    local: new Intl.DateTimeFormat('en-GB', CLOCK_FORMAT).format(at),
    utc: new Intl.DateTimeFormat('en-GB', { ...CLOCK_FORMAT, timeZone: 'UTC' }).format(at),
    zone: clockZoneWord(at),
  };
}



export const TopBarClock = memo(function TopBarClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), DOCK_CLOCK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const readout = formatTopBarClock(now);
  /* The hour and minute stand in their own spans so the colon between them can be the page's: clay, blinking on the
   * app's own second, the same 1s step-end cadence as the caret and the terminal cursor. h23 formatting means the
   * split on `:` is total. */
  const [localH, localM] = readout.local.split(':');
  return (
    <span className={styles.slot} aria-label={`Your time ${readout.local}${readout.zone ? ` ${readout.zone}` : ''}`}>
      <span className={styles.group}>
        <span className={styles.digit}>{localH}</span>
        <span className={styles.colon} aria-hidden="true">:</span>
        <span className={styles.digit}>{localM}</span>
        {readout.zone !== '' && <span className={styles.zone}>{readout.zone}</span>}
      </span>
    </span>
  );
});





export const SIG_PACE: readonly { atLeast: number; seconds: number }[] = [
  { atLeast: 6, seconds: 5 },
  { atLeast: 3, seconds: 7 },
  { atLeast: 1, seconds: 9 },
  { atLeast: 0, seconds: 12 },
];
export function sigPace(working: number): { seconds: number } {
  return SIG_PACE.find((p) => working >= p.atLeast) ?? SIG_PACE[SIG_PACE.length - 1];
}
/** Where the left column's own content ends, from the window's left edge (its 296px width less its 16px gutter). */
const SIG_REACH_RIGHT = 280;
function SignatureLine(): JSX.Element {
  const working = useStore((s) => s.projects.reduce(
    (n, p) => n + p.agents.filter((a) => a.status === 'working').length, 0));
  const wanted = sigPace(working);
  const [pace, setPace] = useState(wanted);
  const register = themeOf(useStore(selectedTheme)).dark ? 'ink' : 'paper';
  const ref = useRef<HTMLSpanElement | null>(null);
  const [reach, setReach] = useState<{ width: number; rest: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const brand = el?.parentElement;
    if (!el || !brand) return undefined;
    const measure = (): void => {
      const left = el.getBoundingClientRect().left;
      const rest = brand.getBoundingClientRect().width + 28;
      const width = Math.max(rest, SIG_REACH_RIGHT - left);
      setReach((r) => (r && r.width === width && r.rest === rest ? r : { width, rest }));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  const style: Record<string, string> = { ['--sig-period']: `${pace.seconds}s` };
  if (reach) {
    style['--sig-reach'] = `${reach.width}px`;
    style['--sig-rest'] = String(Math.min(1, reach.rest / reach.width));
  }
  return (
    <span
      ref={ref}
      className={styles.sig}
      aria-hidden="true"
      data-working={working}
      data-register={register}
      style={style as CSSProperties}
      onAnimationIteration={() => { if (wanted.seconds !== pace.seconds) setPace(wanted); }}
    />
  );
}

export function SimuxMark(): JSX.Element {
  const theme = useStore(selectedTheme);
  const register = themeOf(theme).dark ? 'ink' : 'paper';
  const html = useMemo(() => scopeIds(SIMUX_TRACKED.trim(), `topbar-${register}`), [register]);
  return <span className={styles.wordmark} data-simux={register} dangerouslySetInnerHTML={{ __html: html }} />;
}



export function TopBarCog({ dress }: { dress?: QuietDoorDress } = {}) {
  const tip = useTip();
  /* THE COG SAYS WHETHER ITS SHEET IS UP, and until 2026-08-24 it did not.
     The bar's selected dress is written as `[aria-expanded="true"]`, the mail
     slot and the battery both set it from their own open state, and this
     button set neither, so the one rule meant to draw an open cog had never
     matched anything. It reads the same `settingsOpen` its click writes, so
     the dress cannot drift from the sheet however the sheet was opened: the
     palette row, the ⌘, chord and the native menu item all land on that same
     flag. */
  const settingsOpen = useStore((s) => s.settingsOpen);
  return (
    <button
      type="button"
      className={dress?.door ?? styles.cog}
      data-dmux-cog=""
      data-top-door={dress === undefined ? undefined : 'settings'}
      aria-label="Settings"
      aria-haspopup="dialog"
      aria-expanded={settingsOpen}
      data-tip={tip('Settings (⌘,)')}
      onClick={() => useStore.getState().setSettingsOpen(true)}
    >
      <SetGlyph name="ctl-settings" size={15} className={dress?.mark ?? styles.cogMark} />
    </button>
  );
}

/** The Settings door as the quiet capsule draws it, in the capsule's own dress. One function for the life of the page,
 *  so the bar hands the cluster the same door on every draw. */
const settingsDoor = (dress: QuietDoorDress): JSX.Element => <TopBarCog dress={dress} />;

export function TopBar() {

  return (
    /* `data-dmux-band`: App makes exactly the three bands inert while a modal
       surface is open, see the layout effect there. */
    <header className={styles.bar} data-dmux-band>
      {
}
      <div className={styles.brand} data-tauri-drag-region>
        <SimuxMark />
        <SignatureLine />
      </div>

      <div className={styles.spacer} data-tauri-drag-region />

      {
}
      {
}
      <AppUpdateLine />

      <EstateCluster doors={false} quietDoors quietLast={settingsDoor} />

      <TopBarClock />

    </header>
  );
}
