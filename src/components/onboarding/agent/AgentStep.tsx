/* S14. Create your first agent: a name and how it runs, with defaults that
 * make the primary button work untouched (DESIGN.md S14).
 *
 * The same screen in setup and as the public edition's Add agent (DESIGN.md
 * principle 6 and section 7: a project's "Add agent" row opens S14 as a
 * dialog, through AddAgentDialog). Untouched it creates "Builder", running
 * with the runtime that has a seat, the model the tool chooses, on the seat
 * listed first, asking before changing anything.
 *
 * CREATE AGENT only asks the machine (lib/agentCreate `checkAgent`): the
 * name, a session already running under the terminal name, the seat's sign
 * in. A Claude agent then shows the confirm pane (./TrustFolder), and ALLOW
 * AND START is the press that writes: the agent's record, the folder trust,
 * then the lane. BACK writes nothing. A Codex agent starts at CREATE AGENT,
 * with no trust written.
 *
 * In setup the project comes from the project step's proof, and joins the
 * app with its logo when the agent exists (DESIGN.md section 9); then the
 * sheet closes into the app and S15 watches the agent come up (./starting). */

import { Suspense, lazy, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  DEFAULT_AUTONOMY, checkAgent, commitAgent, defaultSeat, instructionsPreview, launchLine, modelChoices,
  readMachineSeats, startAgent, subfolderOk, terminalNameFor, terminalNameOk, workFolder, agentFor,
  type AgentDraft, type Consent, type MachineSeat, type RuntimeId,
} from '../../../lib/agentCreate';
import { batteryState } from '../../../lib/headroom';
import { adoptImageFile } from '../../../lib/images';
import { canonicalHost } from '../../../lib/lanes';
import { firstRunHeld, nextStageKey, releaseStagedImages } from '../../../lib/persist';
import { laneSlug } from '../../../lib/projectPrefix';
import { addSeatEntry, useOnboardingStore } from '../../../store/onboardingStore';
import { useStore } from '../../../store/useStore';
import type { Agent, Autonomy, Project } from '../../../types/estate';
import Battery from '../../composer/Battery';
import { GlyphTile } from '../../dialogs/GlyphTile';
import overlay from '../../dialogs/overlay.module.css';
import { useGlyphOwner } from '../../dialogs/useGlyphOwner';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import sheet from '../SetupSheet.module.css';
import { machineWords, useSeatFlow } from '../seats/flow';
import { SeatProblem, type Problem } from '../seats/SeatProblem';
import seatsCss from '../seats/Seats.module.css';
import projectCss from '../project/Project.module.css';
import * as copy from './copy';
import { watchAgentStart } from './starting';
import TrustFolder from './TrustFolder';
import css from './Agent.module.css';

const GlyphPicker = lazy(() => import('../../dialogs/GlyphPicker').then((m) => ({ default: m.GlyphPicker })));

const NO_PROJECTS: readonly Project[] = [];

/** The person's own projects. A public first run holds only the example
 *  projects, which are nobody's, so nothing clashes with them. */
function ownedProjects(): readonly Project[] {
  return firstRunHeld() ? NO_PROJECTS : useStore.getState().projects;
}

/** The project this screen adds an agent to: the project step's proof in
 *  setup, the project whose "Add agent" row was pressed as a dialog. */
function useTargetProject(mode: StepProps['mode']): { project: Project | null; logo: string } {
  const proof = useOnboardingStore((s) => s.record?.proofs.project);
  const projectId = useStore((s) => s.addAgentProject);
  const projects = useStore((s) => s.projects);
  if (mode === 'setup') {
    const project = proof?.project as Project | undefined;
    const logo = typeof proof?.logo === 'string' ? proof.logo : '';
    return { project: project && typeof project === 'object' && project.id ? project : null, logo };
  }
  return { project: projects.find((p) => p.id === projectId) ?? null, logo: '' };
}

type Busy = 'seats' | 'checking' | 'creating';

const BUSY_WORDS: Record<Busy, string> = {
  seats: copy.READING_SEATS,
  checking: copy.CHECKING,
  creating: copy.CREATING,
};

export default function AgentStep({ step, mode, go, back, canGoBack, prove, close }: StepProps): JSX.Element {
  const { project, logo: projectLogo } = useTargetProject(mode);
  const machines = useOnboardingStore((s) => s.machines);
  const host = canonicalHost(project?.host);
  const machine = useMemo(() => {
    const known = machines.find((m) => m.host.trim() === host);
    return machineWords(host, known?.label ?? '');
  }, [machines, host]);

  const [seats, setSeats] = useState<MachineSeat[] | 'unreachable' | null>(null);
  const [reload, setReload] = useState(0);
  const [name, setName] = useState(copy.DEFAULT_NAME);
  const [role, setRole] = useState('');
  const [runtimePick, setRuntimePick] = useState<RuntimeId | null>(null);
  const [model, setModel] = useState('default');
  const [seatPick, setSeatPick] = useState<string | null>(null);
  const [autonomy, setAutonomy] = useState<Autonomy>(DEFAULT_AUTONOMY);
  const [more, setMore] = useState(false);
  const [subfolder, setSubfolder] = useState('');
  const [laneTyped, setLaneTyped] = useState('');
  const [adopt, setAdopt] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const [avatar, setAvatar] = useState('');
  const [busy, setBusy] = useState<Busy | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirm, setConfirm] = useState<AgentDraft | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const epoch = useRef(0);
  const stage = useRef('');
  if (!stage.current) stage.current = nextStageKey('staged:agent-avatar');
  const created = useRef(false);

  const { picking } = useGlyphOwner('add-agent', (value) => setAvatar(value));
  const pickerUp = useStore((s) => s.glyphPicker !== null);

  useEffect(() => () => {
    epoch.current += 1;
    if (!created.current) releaseStagedImages(stage.current);
  }, []);

  useEffect(() => {
    if (!host) return undefined;
    let live = true;
    setSeats(null);
    void readMachineSeats(host).then((read) => {
      if (live) setSeats(read.kind === 'ok' ? read.seats : 'unreachable');
    });
    return () => { live = false; };
  }, [host, reload]);

  const seatList = Array.isArray(seats) ? seats : [];
  const withSeat = (r: RuntimeId): boolean => seatList.some((s) => s.provider === r);
  /* RUNS WITH the runtime that has a seat: Claude when it has one. */
  const runtime: RuntimeId = runtimePick && withSeat(runtimePick) ? runtimePick : withSeat('claude') || !withSeat('codex') ? 'claude' : 'codex';
  const runtimeSeats = seatList.filter((s) => s.provider === runtime);
  const seat = runtimeSeats.find((s) => s.name === seatPick) ?? defaultSeat(runtimeSeats);
  const models = modelChoices(runtime);
  const chosenModel = models.find((m) => m.id === model) ?? models[0];

  const trimmed = name.trim();
  const derived = terminalNameFor(project, name);
  const lane = laneTyped.trim() || derived;
  const nameProblem = !trimmed ? null
    : !laneSlug(name) ? copy.NAME_NEEDS_LETTER
      : lane && !terminalNameOk(lane) ? copy.BAD_TERMINAL_NAME : null;
  const subProblem = subfolderOk(subfolder) ? null : copy.BAD_SUBFOLDER;
  const folder = project ? workFolder(project, subfolder) : '';
  const ready = !!project && !!seat && !!trimmed && !!lane && !nameProblem && !subProblem && !busy;

  const draft = (): AgentDraft | null => (project && seat ? {
    project, host, name: trimmed, lane, role, runtime,
    seat: { name: seat.name, home: seat.home }, model: chosenModel?.id ?? 'default', autonomy,
    subfolder: subfolder.trim(), adopt,
  } : null);

  /* ---------- the doors out ---------- */

  const addSeat = (provider: RuntimeId): void => {
    if (mode === 'dialog') {
      close();
      useOnboardingStore.getState().openAddSeat(true);
      return;
    }
    useSeatFlow.getState().set({ host, provider, pay: 'subscription', pending: null, signedIn: null });
    go('seat-add');
  };

  const signIn = (seatName: string, provider: RuntimeId): void => {
    if (mode === 'dialog') {
      close();
      useOnboardingStore.getState().openAddSeat(true, { host, seat: seatName });
      return;
    }
    useSeatFlow.getState().set({
      host, provider, pay: 'subscription', signedIn: null,
      pending: { name: seatName, host, provider },
    });
    go(addSeatEntry({ host, seat: seatName }));
  };

  const chooseAnotherName = (): void => {
    setProblem(null);
    setConfirm(null);
    requestAnimationFrame(() => { nameInput.current?.focus(); nameInput.current?.select(); });
  };

  const openAgent = (agent: Agent): void => {
    useStore.getState().selectAgent(agent.id);
    close();
  };

  /* ---------- the agent exists ---------- */

  const done = (agent: Agent, d: AgentDraft, birth?: Parameters<typeof commitAgent>[0]['birth']): void => {
    created.current = true;
    commitAgent({ project: d.project, agent, birth, logo: mode === 'setup' ? projectLogo : undefined });
    if (avatar) useStore.getState().setImage(`agent:${agent.id}`, avatar);
    if (mode === 'setup') {
      prove({
        agent: agent.workspace, name: agent.name, host: d.host, seat: d.seat.name, runtime: d.runtime,
        adopted: !birth, ...(birth ? { session: birth.session, created: birth.created ?? null } : {}),
      });
      watchAgentStart({ agentId: agent.id, lane: agent.workspace, host: d.host, seat: d.seat.name, runtime: d.runtime });
    }
    close();
    if (mode === 'setup') useOnboardingStore.getState().goTo('agent-starting');
  };

  const adoptSession = (d: AgentDraft): void => {
    done(agentFor({ ...d, adopt: true }, d.lane), d);
  };

  const problemFor = (kind: string, d: AgentDraft, retry: () => void, open: Agent | null = null): Problem => {
    switch (kind) {
      case 'nameTaken':
        return open
          ? {
            sentence: copy.nameTaken(d.name, machine.name),
            action: { label: copy.OPEN_IT, onPress: () => openAgent(open) },
            secondary: { label: copy.CHOOSE_ANOTHER_NAME, onPress: chooseAnotherName },
          }
          : {
            sentence: copy.nameTaken(d.name, machine.name),
            action: { label: copy.CHOOSE_ANOTHER_NAME, onPress: chooseAnotherName },
          };
      case 'running':
        return {
          sentence: copy.sessionRunning(d.lane, machine.name),
          action: { label: copy.USE_IT, onPress: () => adoptSession(d) },
          secondary: { label: copy.CHOOSE_ANOTHER_NAME, onPress: chooseAnotherName },
        };
      case 'noSession':
        return { sentence: copy.noSession(d.lane, machine.name) };
      case 'signedOut':
        return {
          sentence: copy.signInAgain(d.seat.name),
          action: { label: copy.SIGN_IN, onPress: () => signIn(d.seat.name, d.runtime) },
        };
      case 'unreachable':
        return { sentence: copy.notAnswering(machine.name), action: { label: copy.TRY_AGAIN, onPress: retry } };
      default:
        return { sentence: copy.notStarted(d.name, machine.name), action: { label: copy.TRY_AGAIN, onPress: retry } };
    }
  };

  const start = async (d: AgentDraft, consent: Consent): Promise<void> => {
    epoch.current += 1;
    const mine = epoch.current;
    setProblem(null);
    setBusy('creating');
    const started = await startAgent(d, consent);
    if (epoch.current !== mine) return;
    setBusy(null);
    if (started.kind === 'started') {
      done(started.agent, d, started.birth);
      return;
    }
    if (started.kind === 'nameTaken' || started.kind === 'running' || started.kind === 'signedOut') setConfirm(null);
    setProblem(problemFor(started.kind, d, () => { void start(d, consent); }));
  };

  const create = async (): Promise<void> => {
    const d = draft();
    if (!d || !ready) return;
    epoch.current += 1;
    const mine = epoch.current;
    setProblem(null);
    setBusy('checking');
    const check = await checkAgent(d, ownedProjects());
    if (epoch.current !== mine) return;
    setBusy(null);
    const retry = () => { void create(); };
    switch (check.kind) {
      case 'adoptable':
        adoptSession(d);
        return;
      case 'clear':
      case 'found':
        if (d.runtime === 'claude') setConfirm(d);
        else void start(d, 'none');
        return;
      case 'nameTaken':
        setProblem(problemFor('nameTaken', d, retry, check.open));
        return;
      default:
        setProblem(problemFor(check.kind, d, retry));
    }
  };

  const escape = mode === 'dialog' && !canGoBack ? close : undefined;

  /* ---------- the confirm pane ---------- */

  if (confirm) {
    return (
      <TrustFolder
        step={step}
        agent={confirm.name}
        folder={workFolder(confirm.project, confirm.subfolder)}
        busy={busy === 'creating'}
        announce={busy ? BUSY_WORDS[busy] : problem?.sentence}
        onAllow={() => { void start(confirm, 'allowed'); }}
        onBack={() => { epoch.current += 1; setBusy(null); setProblem(null); setConfirm(null); }}
      >
        <div className={seatsCss.stack}>
          {busy === 'creating' && <p className={seatsCss.status} data-agent-status="">{copy.CREATING}</p>}
          {problem && <SeatProblem problem={problem} />}
        </div>
      </TrustFolder>
    );
  }

  const heading = mode === 'setup' ? copy.TITLE : copy.DIALOG_TITLE;

  if (!project) {
    return (
      <StepFrame step={step} heading={heading} back={canGoBack ? back : undefined} onEscape={escape}>
        <div className={seatsCss.stack}>
          <SeatProblem problem={{
            sentence: copy.NO_PROJECT,
            action: mode === 'setup' ? { label: copy.CHOOSE_FOLDER, onPress: () => go('project') } : undefined,
          }}
          />
        </div>
      </StepFrame>
    );
  }

  const openPicker = (): void => {
    useStore.getState().openGlyphPicker({
      owner: 'add-agent',
      value: avatar,
      stage: stage.current,
      scope: `${trimmed || 'new agent'} · ${project.name}`,
    });
  };

  const drop = async (e: DragEvent<HTMLElement>): Promise<void> => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const { src } = await adoptImageFile(stage.current, file);
    if (src) setAvatar(src);
  };

  const noSeat = Array.isArray(seats) && seatList.length === 0;
  const other: RuntimeId = runtime === 'claude' ? 'codex' : 'claude';

  return (
    <>
      <StepFrame
        step={step}
        heading={heading}
        body={copy.body(project.name)}
        back={canGoBack ? back : undefined}
        onEscape={escape}
        primary={{ label: copy.CREATE_AGENT, onPress: () => { void create(); }, disabled: !ready }}
        announce={busy ? BUSY_WORDS[busy] : problem?.sentence}
      >
        <div className={seatsCss.stack}>
          <div className={projectCss.chosen}>
            <GlyphTile
              value={avatar}
              initials={(trimmed || '·').slice(0, 2).toUpperCase()}
              hint={[]}
              label={copy.TILE_LABEL}
              stage={stage.current}
              over={false}
              kind="agent"
              onOpen={openPicker}
              onDrop={(e) => { void drop(e); }}
            />
            <div className={projectCss.chosenFields}>
              <label className={overlay.field}>
                <span className={overlay.fieldLabel}>{copy.NAME_LABEL}</span>
                <input
                  ref={nameInput}
                  className={overlay.input}
                  value={name}
                  spellCheck={false}
                  onChange={(e) => { setName(e.target.value); setProblem(null); }}
                  data-agent-name=""
                />
                {lane && <p className={css.terminalName} data-agent-lane="">{copy.terminalNameLine(lane)}</p>}
                {nameProblem && <span className={projectCss.warn} role="status" data-agent-name-problem="">{nameProblem}</span>}
              </label>
              <label className={overlay.field}>
                <span className={overlay.fieldLabel}>{copy.ROLE_LABEL}</span>
                <input
                  className={overlay.input}
                  value={role}
                  placeholder={copy.ROLE_PLACEHOLDER}
                  spellCheck={false}
                  onChange={(e) => setRole(e.target.value)}
                  data-agent-role=""
                />
              </label>
            </div>
          </div>

          {seats === null && <p className={seatsCss.status} data-agent-status="">{copy.READING_SEATS}</p>}
          {seats === 'unreachable' && (
            <SeatProblem problem={{
              sentence: copy.notAnswering(machine.name),
              action: { label: copy.TRY_AGAIN, onPress: () => setReload((n) => n + 1) },
            }}
            />
          )}
          {noSeat && (
            <SeatProblem problem={{ sentence: copy.NO_SEAT, action: { label: copy.ADD_SEAT, onPress: () => addSeat('claude') } }} />
          )}

          {seatList.length > 0 && (
            <>
              <div className={seatsCss.question}>
                <span className={overlay.fieldLabel} id="agent-runtime-label">{copy.RUNS_WITH}</span>
                <div className={overlay.chips} role="radiogroup" aria-labelledby="agent-runtime-label">
                  {(['claude', 'codex'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      role="radio"
                      aria-checked={r === runtime}
                      disabled={!withSeat(r)}
                      className={`${overlay.chip} ${r === runtime ? overlay.chipOn : ''}`}
                      onClick={() => { setRuntimePick(r); setModel('default'); setSeatPick(null); }}
                      data-agent-runtime={r}
                    >
                      {copy.RUNTIME_CHIP[r]}
                    </button>
                  ))}
                </div>
                {!withSeat(other) && (
                  <button type="button" className={`${sheet.link} ${css.addSeat}`} onClick={() => addSeat(other)} data-agent-add-seat={other}>
                    {copy.ADD_SEAT_LINK[other]}
                  </button>
                )}
              </div>

              <div className={seatsCss.question}>
                <span className={overlay.fieldLabel} id="agent-model-label">{copy.MODEL_LABEL}</span>
                <div className={overlay.chips} role="radiogroup" aria-labelledby="agent-model-label">
                  {models.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={m.id === chosenModel?.id}
                      className={`${overlay.chip} ${m.id === chosenModel?.id ? overlay.chipOn : ''}`}
                      onClick={() => setModel(m.id)}
                      data-agent-model={m.id}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {chosenModel?.hint && <p className={seatsCss.muted} data-agent-model-hint="">{chosenModel.hint}</p>}
              </div>

              {runtimeSeats.length > 1 && seat && (
                <div className={seatsCss.question}>
                  <span className={overlay.fieldLabel} id="agent-seat-label">{copy.SEAT_LABEL}</span>
                  <div className={overlay.chips} role="radiogroup" aria-labelledby="agent-seat-label" data-agent-seats="">
                    {runtimeSeats.map((s) => (
                      <button
                        key={s.name}
                        type="button"
                        role="radio"
                        aria-checked={s.name === seat.name}
                        className={`${overlay.chip} ${s.name === seat.name ? overlay.chipOn : ''}`}
                        onClick={() => setSeatPick(s.name)}
                        data-agent-seat={s.name}
                      >
                        <span className={css.seatChip}>
                          <span>{s.name}</span>
                          {s.room !== null
                            ? <Battery state={batteryState(s.room)} left={s.room} width="20px" label={copy.roomLeft(Math.round(s.room))} />
                            : <span className={css.notRead} data-agent-seat-unread="">{copy.NOT_READ}</span>}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className={seatsCss.question}>
                <span className={overlay.fieldLabel} id="agent-autonomy-label">{copy.AUTONOMY_LABEL}</span>
                <div className={css.choices} role="radiogroup" aria-labelledby="agent-autonomy-label">
                  {copy.AUTONOMY_CHOICES.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      role="radio"
                      aria-checked={c.id === autonomy}
                      className={`${css.choice} ${c.id === autonomy ? css.choiceOn : ''}`}
                      onClick={() => setAutonomy(c.id)}
                      data-agent-autonomy={c.id}
                    >
                      <span>{c.label}</span>
                      {c.hint && <span className={css.choiceHint}>{c.hint}</span>}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                className={`mono ${overlay.advancedButton}`}
                aria-expanded={more}
                onClick={() => setMore(!more)}
              >
                {copy.MORE_OPTIONS}
              </button>
              {more && (
                <div className={seatsCss.question} data-agent-more="">
                  <label className={overlay.field}>
                    <span className={overlay.fieldLabel}>{copy.SUBFOLDER_LABEL}</span>
                    <input
                      className={overlay.input}
                      value={subfolder}
                      placeholder={copy.SUBFOLDER_PLACEHOLDER}
                      spellCheck={false}
                      onChange={(e) => setSubfolder(e.target.value)}
                      data-agent-subfolder=""
                    />
                    {subProblem && <span className={projectCss.warn} role="status">{subProblem}</span>}
                  </label>
                  <label className={overlay.field}>
                    <span className={overlay.fieldLabel}>{copy.TERMINAL_NAME_LABEL}</span>
                    <input
                      className={overlay.input}
                      value={laneTyped}
                      placeholder={derived}
                      spellCheck={false}
                      onChange={(e) => { setLaneTyped(e.target.value); setProblem(null); }}
                      data-agent-terminal=""
                    />
                  </label>
                  <label className={css.adopt}>
                    <input type="checkbox" checked={adopt} onChange={(e) => setAdopt(e.target.checked)} data-agent-adopt="" />
                    <span>{copy.ADOPT}</span>
                  </label>
                  <div className={overlay.field}>
                    <span className={overlay.fieldLabel}>{copy.LAUNCH_LINE_LABEL}</span>
                    <p className={css.mono} data-agent-launch="">{launchLine(runtime, chosenModel?.id ?? 'default', autonomy)}</p>
                  </div>
                  <button
                    type="button"
                    className={`mono ${overlay.advancedButton}`}
                    aria-expanded={showInstructions}
                    onClick={() => setShowInstructions(!showInstructions)}
                  >
                    {copy.INSTRUCTIONS}
                  </button>
                  {showInstructions && (
                    <pre className={css.mono} data-agent-instructions="">
                      {instructionsPreview({ name: trimmed, lane, folder })}
                    </pre>
                  )}
                </div>
              )}
            </>
          )}

          {busy === 'checking' && <p className={seatsCss.status} data-agent-status="">{copy.CHECKING}</p>}
          {busy === 'creating' && <p className={seatsCss.status} data-agent-status="">{copy.CREATING}</p>}
          {problem && <SeatProblem problem={problem} />}
        </div>
      </StepFrame>
      {mode === 'setup' && pickerUp && picking && (
        <Suspense fallback={null}><GlyphPicker /></Suspense>
      )}
    </>
  );
}
