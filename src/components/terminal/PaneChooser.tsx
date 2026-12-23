


import { useEffect, useRef, useState, type Ref } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { useStore } from '../../store/useStore';
import { canBringToMac, docKind } from '../../lib/openTarget';
import { agoText, fetchRecents, shelfEligible, type Recents } from '../../lib/recents';
import { failureText, reportFailure } from '../../lib/alert';
import { isTauri } from '../../lib/pty';
import type { Project, TerminalTarget } from '../../types/estate';
import css from './PaneChooser.module.css';
import { useTip } from '../../lib/tips';
import { hostCwdFor, projectHost } from '../../lib/lanes';

interface Props {
  /** Whose host to ask for recents, and whose path to walk. */
  project: Project;
  paneIndex: number;
  multi: boolean;
  focused: boolean;
  span: boolean;
}

interface TerminalChoicesProps {
  onPick: (target: TerminalTarget) => void;
  firstRef?: Ref<HTMLButtonElement>;
  menu?: boolean;
  

  onBrowser?: () => void;
}

export const TERMINAL_CHOICES: ReadonlyArray<{
  target: TerminalTarget;
  name: string;
  note: string;
}> = [
  { target: 'mac', name: 'Bare terminal', note: 'A plain shell on this Mac.' },
  { target: 'estate', name: 'Project terminal', note: "A plain shell on this project's server." },
  { target: 'lane', name: 'Seat lane', note: 'Attach this seat\'s coding lane.' },
];

/** The one option list used inside a chooser and by both top bar menus. */
export function TerminalTargetChoices({
  onPick, firstRef, menu = false, onBrowser,
}: TerminalChoicesProps) {
  return (
    <div className={`${css.tiles} ${menu ? css.menuTiles : ''}`} role={menu ? 'menu' : undefined}>
      {TERMINAL_CHOICES.map((choice, index) => (
        <button
          key={choice.target}
          type="button"
          ref={index === 0 ? firstRef : undefined}
          className={css.tile}
          role={menu ? 'menuitem' : undefined}
          onClick={() => onPick(choice.target)}
        >
          <span className={css.tileName}>{choice.name}</span>
          
        </button>
      ))}
      {onBrowser && (
        <button
          type="button"
          className={css.tile}
          role={menu ? 'menuitem' : undefined}
          data-new-browser-tab=""
          onClick={onBrowser}
        >
          <span className={css.tileName}>Browser</span>
        </button>
      )}
    </div>
  );
}

/* The shelf reads NEUTRAL metadata now: `scripts/recent-files.py` hands back
 * every recent file, source and text included, so the chat `#` picker can
 * reference them. The shelf, unlike the picker, offers only tiles it can act on,
 * so it selects with `shelfEligible` and takes its own slice afterwards. It asks
 * for a wider band than it shows so a run of files DMUX has no reader for cannot
 * empty the shelf, and the walk cost is the same whatever the number: the ceiling
 * is on the JSON that comes back, not on how far the host walks. */
const SHELF_FETCH = 120;
const SHELF_SHOWN = 24;

export default function PaneChooser({ project, paneIndex, multi, focused, span }: Props) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const setPaneKind = useStore((s) => s.setPaneKind);
  const setPaneTerminal = useStore((s) => s.setPaneTerminal);
  const focusPane = useStore((s) => s.focusPane);
  const closePane = useStore((s) => s.closePane);
  const focusSeq = useStore((s) => s.focusSeq);
  const firstRef = useRef<HTMLButtonElement>(null);
  const [shelf, setShelf] = useState<{
    subject: string;
    result: Recents | undefined;
  } | null>(null);
  const host = projectHost(project);
  const remotePath = hostCwdFor(project);
  const subject = `${host}\u0000${remotePath}`;
  const requestSeq = useRef(0);
  const subjectRef = useRef(subject);
  subjectRef.current = subject;
  const recents = shelf?.subject === subject ? shelf.result : null;
  /* The shelf's own eligibility and display slice, taken here rather than in the
   * walk. `recents.files` is the neutral listing; these are the ones a tile can
   * do something with. */
  const shelfFiles = recents?.kind === 'files' ? shelfEligible(recents.files, SHELF_SHOWN) : [];

  const loadRecents = () => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setShelf({ subject, result: undefined });
    void fetchRecents(host, remotePath, SHELF_FETCH).then(
      (result) => {
        if (requestSeq.current === seq && subjectRef.current === subject) {
          setShelf({ subject, result });
        }
      },
      (err) => {
        if (requestSeq.current === seq && subjectRef.current === subject) {
          setShelf({ subject, result: { kind: 'unavailable', detail: failureText(err) } });
        }
      },
    );
  };

  /* The coding tile takes the keyboard whenever this pane is the focused one,
   * so the split he already likes costs one Enter. Keyed on `focusSeq` as well
   * as `focused` for the same reason TerminalPane is: closing a sibling can
   * take the keyboard off this pane without changing a single prop. */
  useEffect(() => {
    if (focused) firstRef.current?.focus();
  }, [focused, focusSeq]);

  const pickFile = () => {
    void openFileDialog({ multiple: false, title: 'Open a file in this pane' })
      .then((picked) => {
        const path = Array.isArray(picked) ? picked[0] : picked;
        if (!path) return;
        if (!docKind(path)) {
          reportFailure(
            'SIMUX has no reader for that file.',
            `${path} would open in the app macOS uses for it, not in this pane.`,
          );
          return;
        }
        setPaneKind(paneIndex, 'doc', { kind: 'local', path });
      })
      .catch((err) => reportFailure('The file picker did not open.', failureText(err)));
  };

  const cls = [
    css.pane,
    multi && focused ? css.focused : '',
    span ? css.span : '',
  ].join(' ');

  return (
    

    <section className={cls} data-closed-card onMouseDown={() => focusPane(paneIndex)}>
      {multi && (
        <div className={`${css.bar} ${focused ? css.barFocused : ''}`}>
          <span>NEW SPLIT</span>
          <button
            type="button"
            className={`${css.close} hit-target`}
            aria-label="Close this split"
            onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
            onClick={(e) => { e.stopPropagation(); closePane(paneIndex); }}
          >
            ✕
          </button>
        </div>
      )}

      <div className={css.body}>
        
        <TerminalTargetChoices
          firstRef={firstRef}
          onPick={(target) => setPaneTerminal(paneIndex, target)}
        />
        <div className={css.tiles}>
          <button
            type="button"
            className={css.tile}
            disabled={!isTauri()}
            data-tip={tip(isTauri() ? undefined : 'Needs the SIMUX app')}
            onClick={pickFile}
          >
            <span className={css.tileName}>Open a file</span>
            
          </button>

          <button
            type="button"
            className={css.tile}
            disabled={!isTauri()}
            data-tip={tip(isTauri()
              ? `What ${host || 'the workspace server'} has written under ${remotePath}`
              : 'Needs the SIMUX app')}
            onClick={loadRecents}
          >
            <span className={css.tileName}>Recent files</span>
            
          </button>

        </div>

        {recents !== null && (
          <div className={css.shelf}>
            <div className={`mono ${css.shelfHead}`}>
              <span>{`RECENT ON ${(host || 'ESTATE SERVER').toUpperCase()}`}</span>
              <button
                type="button"
                className={`mono ${css.shelfAction}`}
                onClick={loadRecents}
                disabled={recents === undefined}
              >
                {recents === undefined ? 'READING…' : 'REFRESH'}
              </button>
            </div>

            {recents === undefined && (
              <p className={css.shelfNote}>{`asking ${host || 'the workspace server'} for ${remotePath}`}</p>
            )}
            {recents?.kind === 'transportMissing' && (
              <p className={css.shelfNote}>
                ssh is not installed on this Mac, so the lane host cannot be reached.
              </p>
            )}
            {recents?.kind === 'unavailable' && (
              <p className={css.shelfNote}>{recents.detail}</p>
            )}
            {recents?.kind === 'files' && shelfFiles.length === 0 && (
              /* Empty is a real answer and it is not the same as broken, and it
                 covers two cases now: the host had nothing, or it had files but
                 none this shelf can draw or bring (the source and chat-only ones
                 the picker still gets). The far side's own note is shown when it
                 has one, which is how a project pointing at another machine
                 explains itself. */
              <p className={css.shelfNote}>
                {recents.detail ?? `nothing previewable under ${recents.root || remotePath}`}
              </p>
            )}
            {recents?.kind === 'files' && shelfFiles.length > 0 && (
              <div className={css.files}>
                {shelfFiles.map((f) => {
                  /* A tile is live when the doc pane can DRAW the file, or -
                   * for the fetchable types, a PDF above all - when the pane
                   * can bring it to this Mac and hand it to the app that owns
                   * it. The tooltip says which of the two a press will do, so
                   * no tile promises a render it cannot deliver. */
                  const fetchable = !f.doc && canBringToMac(f.path);
                  return (
                    <button
                      key={f.path}
                      type="button"
                      className={css.file}
                      disabled={!f.doc && !fetchable}
                      data-tip={tip(f.doc
                        ? `${f.path} on ${host || 'the workspace server'}`
                        : fetchable
                          ? `${f.path} on ${host || 'the workspace server'} - SIMUX will copy it to this Mac and open it there`
                          : `SIMUX has no reader for ${f.name} yet`)}
                      onClick={() => setPaneKind(paneIndex, 'doc', {
                        kind: 'remote', host, path: f.path,
                      })}
                    >
                      <span className={css.fileName}>{f.name}</span>
                      <span className={css.fileMeta}>
                        {`${agoText(f.minutesAgo)} · ${f.rel}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {recents?.kind === 'files' && recents.truncated && (
              <p className={css.shelfNote}>
                The walk stopped early on this tree, so this is the newest of what it
                reached rather than the newest there is.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
