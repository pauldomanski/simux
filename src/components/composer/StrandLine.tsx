/* THE ONE LINE A STRANDED SEND LEAVES IN HIS BOX (polish audit F5 fix 3, lead ask d03b08). lib/strandNotes decides when it
 * stands and what it says; this draws it. Nothing when the lane has no stranded words and none of its sends needs him. */
import { showAgent, useStore } from '../../store/useStore';
import { projectHost } from '../../lib/lanes';
import { useLaneNames } from '../../lib/laneNames';
import dock from './ComposerDock.module.css';
import { closeLitLines, closeStrandLine, strandKey, strandLineWords, useStrandLit, useStrandLine } from '../../lib/strandNotes';
import css from './StrandLine.module.css';

export function StrandLine({ host, lane, name }: { host: string; lane: string; name: string | null }): JSX.Element | null {
  const line = useStrandLine(host, lane, name);
  const lit = useStrandLit();
  const projects = useStore((s) => s.projects);
  const namer = useLaneNames();
  const agents = !line && lit.size ? projects.flatMap((p) => p.agents.map((agent) => {
    const targetHost = projectHost(p);
    return {
      key: strandKey(targetHost, agent.workspace), id: agent.id, project: p.name,
      name: namer.name(agent.workspace, agent.name, targetHost), label: namer.words(agent.workspace, agent.name, targetHost),
    };
  })) : [];
  const others = agents.filter((agent) => lit.has(agent.key));
  const first = others[0];
  if (!line && !first) return null;
  const targetName = first && first.label === first.name && agents.some((a) => a.id !== first.id && a.name === first.name)
    ? `${first.name}, ${first.project}` : first?.label;
  return (
    <div className={css.line} data-strand-line={line?.kind ?? 'elsewhere'} role="status">
      <span className={css.dot} aria-hidden="true" />
      {line ? <span className={css.words}>{line.words}</span> : (
        <button type="button" className={`${css.words} ${css.open}`} onClick={() => showAgent(first!.id)}>
          {strandLineWords('elsewhere', targetName ?? null, others.length)}
        </button>
      )}
      <button type="button" className={`${dock.taskClose} hit-target`} aria-label="Close this line"
        onClick={() => line ? closeStrandLine(host, lane) : closeLitLines(others.map((row) => row.key))}>✕</button>
    </div>
  );
}
