import { useState, type ReactNode } from 'react';
import {
  cardLevels, machineLevels, machineVerdict, type Machine, type MachineLevel,
} from '../../lib/estateMachines';
import { useTip } from '../../lib/tips';
import type { Agent, Machine as OwnMachine } from '../../types/estate';
import {
  MACHINES_TRAY, checkMachine, openKeepRunning, readingSentence, readingTone, removeFromDmux, updateTools,
  type MachineReading,
} from '../onboarding/machines/machineStatus';
import { VisibleTerminal } from '../onboarding/VisibleTerminal';
import overlay from '../dialogs/overlay.module.css';
import css from './MachineCard.module.css';

/* ---------- one level inside a machine card ---------- */

function LevelInstrument({ level }: { level: MachineLevel }) {
  if (level.kind === 'cells') {
    const total = level.cellCount ?? 0;
    return (
      <span className={css.cells} data-estate-cells={String(total)}>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={css.cell} data-lit={i < (level.lit ?? 0) ? '' : undefined} />
        ))}
      </span>
    );
  }
  if (level.kind === 'scale') {
    return (
      <span className={css.scale}>
        {[0, 1, 2].map((i) => (
          <span key={i} className={css.segment} data-lit={i < (level.segments ?? 0) ? '' : undefined} />
        ))}
      </span>
    );
  }
  if (level.kind === 'bar') {
    return (
      <span className={css.bar}>
        <span className={css.barFill} style={{ width: `${Math.round((level.fill ?? 0) * 100)}%` }} />
        {level.tick !== null && level.tick !== undefined && (
          <span className={css.barTick} style={{ left: `${Math.round(level.tick * 100)}%` }} />
        )}
      </span>
    );
  }
  if (level.kind === 'spark') return <Spark level={level} />;
  return null;
}

/**
 * The load sparkline.
 *
 * A SERIES OF ONE POINT DRAWS NOTHING, deliberately: a single reading has no
 * shape, and a line drawn from it would invent one. `cardLevels` does not draw
 * such a row at all, so this is only the guard.
 */
function Spark({ level }: { level: MachineLevel }) {
  const series = level.series ?? [];
  if (series.length < 2) return null;
  const floor = level.seriesFloor ?? 0;
  const ceiling = Math.max(level.seriesCeiling ?? 0, floor + 1);
  const span = ceiling - floor;
  const points = series.map((value, i) => {
    const x = (i / (series.length - 1)) * 120;
    const y = 24 - ((Math.max(floor, Math.min(ceiling, value)) - floor) / span) * 22 - 1;
    return { x, y };
  });
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  return (
    <svg className={css.spark} viewBox="0 0 120 24" aria-hidden="true" focusable="false" preserveAspectRatio="none">
      <path className={css.sparkArea} d={`${line} L120 24 L0 24 Z`} />
      <path className={css.sparkLine} d={line} />
      <circle className={css.sparkNow} cx={last.x} cy={last.y} r="2.3" />
    </svg>
  );
}

/* ---------- one machine card ---------- */



export function MachineCard({ machine, glyph, now = Date.now() }: {
  machine: Machine; glyph?: ReactNode; now?: number;
}) {
  const tip = useTip();
  const levels = machineLevels(machine);
  const verdict = machineVerdict(machine, levels, now);
  const rows = cardLevels(levels);
  return (
    <article
      className={css.card}
      data-machine={machine.id}
      data-tone={verdict.tone}
      aria-label={`${machine.name}: ${verdict.word}. ${verdict.sentence}`}
    >
      <div className={css.cardHead}>
        {glyph && <span className={css.cardGlyph}>{glyph}</span>}
        <span className={css.cardNames}>
          <span className={css.cardName}>{machine.name}</span>
          <span className={css.cardRole}>{machine.role}</span>
        </span>
        <span className={css.cardState} data-tone={verdict.tone} data-machine-verdict={verdict.word}>
          <span className={css.stateDot} aria-hidden="true" />
          {verdict.word}
        </span>
      </div>
      <p className={css.cardSentence} data-machine-sentence="">{verdict.sentence}</p>
      {rows.length > 0 && (
        <div className={css.levels}>
          {rows.map((level) => (
            <div
              key={level.key}
              className={css.level}
              data-tone={level.tone}
              data-estate-level={level.key}
              data-wide={level.kind === 'text' ? '' : undefined}
              aria-label={level.sentence}
              data-tip={tip(level.sentence)}
            >
              <span className={css.levelKey}>{level.label}</span>
              {level.kind !== 'text' && (
                <span className={css.levelMark}><LevelInstrument level={level} /></span>
              )}
              <span className={`mono ${css.levelValue}`}>
                {level.kind === 'text'
                  ? <span className={css.procName}>{level.text}{level.sub !== null ? ',' : ''}</span>
                  : level.value}
                {level.sub !== null && <small>{level.sub}</small>}
              </span>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

/* ---------- the public edition's machine card ---------- */



export function PublicMachineCard({ machine, reading, agents, glyph }: {
  machine: OwnMachine;
  reading: MachineReading | undefined;
  agents: readonly Agent[];
  glyph?: ReactNode;
}) {
  const t = MACHINES_TRAY;
  const name = machine.label;
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [tools, setTools] = useState(false);
  const [stop, setStop] = useState(false);
  const [busy, setBusy] = useState<'updating' | 'removing' | null>(null);
  const [fault, setFault] = useState<string | null>(null);
  const [terminal, setTerminal] = useState<string | null>(null);
  const shown: MachineReading = reading ?? { word: 'checking' };
  const tone = readingTone(shown);
  const word = t.words[shown.word];
  const sentence = busy === 'updating' ? t.updating(name) : fault ?? readingSentence(shown, name);
  const backgroundOff = shown.word === 'ready' && shown.background === 'off';

  const check = () => {
    setFault(null);
    void checkMachine(machine);
  };
  const update = async () => {
    setFault(null);
    setBusy('updating');
    const done = await updateTools(machine);
    setBusy(null);
    if (done.kind === 'failed') setFault(t.updateFailed(name));
    void checkMachine(machine);
  };
  const remove = async () => {
    setFault(null);
    setBusy('removing');
    const done = await removeFromDmux(machine, { tools, stopAgents: stop }, agents);
    if (done.kind === 'failed') {
      setBusy(null);
      setFault(done.sentence);
    }
  };
  const keepRunning = async () => {
    setFault(null);
    const pty = await openKeepRunning(machine);
    if (pty.kind === 'ok') setTerminal(pty.value.ptyId);
    else setFault(t.noTerminal);
  };

  return (
    <article
      className={css.card}
      data-machine={machine.id}
      data-tone={tone}
      data-machine-status={shown.word}
      aria-label={`${name}: ${word}.${sentence ? ` ${sentence}` : ''}`}
    >
      <button
        type="button"
        className={`${css.cardHead} ${css.cardPress}`}
        aria-expanded={open}
        onClick={() => { setOpen((was) => !was); setAsking(false); }}
        data-machine-press=""
      >
        {glyph && <span className={css.cardGlyph}>{glyph}</span>}
        <span className={css.cardNames}>
          <span className={css.cardName}>{name}</span>
          <span className={css.cardRole} data-machine-agents={String(agents.length)}>{t.agents(agents.length)}</span>
        </span>
        <span className={css.cardState} data-tone={tone} data-machine-verdict={word}>
          <span className={css.stateDot} aria-hidden="true" />
          {word}
        </span>
      </button>
      {sentence && (
        <p className={css.cardSentence} data-machine-sentence="" role={fault ? 'alert' : undefined}>{sentence}</p>
      )}
      {backgroundOff && terminal === null && (
        <div className={css.cardActions}>
          <button type="button" className={overlay.cancel} onClick={() => { void keepRunning(); }} data-machine-keep-running="">
            {t.keepRunning}
          </button>
        </div>
      )}
      {terminal !== null && (
        <VisibleTerminal
          ptyId={terminal}
          sentence={t.sudoLine(name)}
          onExit={() => { setTerminal(null); check(); }}
        />
      )}
      {open && !asking && (
        <div className={css.cardActions} data-machine-actions="">
          <button type="button" className={overlay.cancel} disabled={busy !== null} onClick={check}>{t.checkAgain}</button>
          <button type="button" className={overlay.cancel} disabled={busy !== null} onClick={() => { void update(); }}>
            {t.update}
          </button>
          <button
            type="button"
            className={overlay.cancel}
            disabled={busy !== null}
            onClick={() => { setAsking(true); setTools(false); setStop(false); setFault(null); }}
          >
            {t.remove}
          </button>
        </div>
      )}
      {asking && (
        <div className={css.cardConfirm} role="group" aria-label={t.removeAsk(name)} data-machine-remove="">
          <p className={css.cardName}>{t.removeAsk(name)}</p>
          <p className={css.cardSentence}>{t.removeBody}</p>
          <label className={css.cardTick}>
            <input type="checkbox" checked={tools} onChange={(e) => setTools(e.target.checked)} data-remove-tools="" />
            {t.removeTools(name)}
          </label>
          {tools && <p className={css.cardSentence} data-remove-tools-body="">{t.removeToolsBody(name)}</p>}
          {agents.length > 0 && (
            <label className={css.cardTick}>
              <input type="checkbox" checked={stop} onChange={(e) => setStop(e.target.checked)} data-remove-stop="" />
              {t.stopAgents}
            </label>
          )}
          <div className={css.cardActions}>
            <button type="button" className={overlay.cancel} onClick={() => setAsking(false)}>{t.removeNo}</button>
            <button
              type="button"
              className={overlay.primary}
              disabled={busy === 'removing'}
              onClick={() => { void remove(); }}
              data-remove-confirm=""
            >
              {t.removeYes}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
