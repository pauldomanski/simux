

import { THEMES, selectedTheme, themeOf, type ThemeId } from '../../lib/themes';
import { useStore } from '../../store/useStore';
import { useTip } from '../../lib/tips';
import css from './ThemePicker.module.css';

function Choices({ label, value, set }: { label: string; value: ThemeId; set: (id: ThemeId) => void }) {
  /* The theme's idea is the app's own tip (lib/tips), never the engine's title box (tests/tips.test.tsx). */
  const tip = useTip();
  return (
    <fieldset className={css.choices}>
      <legend>{label}</legend>
      <div className={css.grid}>
        {THEMES.map((theme) => (
          <button
            key={theme.id}
            type="button"
            className={css.tile}
            aria-label={theme.name}
            aria-pressed={value === theme.id}
            data-tip={tip(theme.idea)}
            onClick={() => set(theme.id)}
          >
            <span className={`registerScope ${css.preview}`} data-look="studio" data-theme={theme.id}
              data-register={theme.dark ? 'ink' : 'paper'} aria-hidden="true">
              <span className={css.rail}>
                <i className={css.selected}><b /><i className={css.ring} /></i>
                <i><b /><i className={css.gold} /></i>
                <i><b /><i className={css.fault} /></i>
                <i><b /><i className={css.dot} /></i>
              </span>
              <span className={css.chat}><b /><b /><i className={css.card}><b /><i /></i></span>
            </span>
            <span className={css.name}>{theme.name}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function ThemePicker() {
  const active = useStore(selectedTheme);
  const themeId = useStore((s) => s.themeId);
  const matchMac = useStore((s) => s.matchMac);
  const day = useStore((s) => s.dayTheme);
  const night = useStore((s) => s.nightTheme);
  const current = themeOf(active);
  const store = () => useStore.getState();
  return (
    <section className={css.picker} data-settings-row="Theme" aria-label="Theme">
      <div className={css.heading}>
        <div><span className={css.label}>Theme</span><p>{current.name}. {current.idea}</p></div>
        <button type="button" role="switch" aria-checked={matchMac} className={css.match}
          autoFocus onClick={() => store().setMatchMac(!matchMac)}>
          Match the Mac <span aria-hidden="true">{matchMac ? 'On' : 'Off'}</span>
        </button>
      </div>
      {matchMac ? <>
        <p className={css.help}>Day: {themeOf(day).name}. Night: {themeOf(night).name}.</p>
        <Choices label="Day" value={day} set={(id) => store().setDayTheme(id)} />
        <Choices label="Night" value={night} set={(id) => store().setNightTheme(id)} />
      </> : <Choices label="Choose a theme" value={themeId} set={(id) => store().setTheme(id)} />}
    </section>
  );
}
