


import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent } from 'react';
import type { Project } from '../../types/estate';
import { useStore } from '../../store/useStore';
import { useLaneAddField } from '../../store/laneAddField';
import { submitLaneAdd } from '../../lib/laneAdd';
import css from './LaneAddField.module.css';

/** The field, drawn only while it is open for this project. */
function LaneAddField({ project }: { project: Pick<Project, 'id' | 'name'> }) {
  const open = useLaneAddField((s) => s.projectId === project.id);
  if (!open) return null;
  return <Field projectId={project.id} projectName={project.name} />;
}

function Field({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [value, setValue] = useState(() => useLaneAddField.getState().draft);
  const [sentence, setSentence] = useState<string | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const flag = `lane-add:${projectId}`;

  useEffect(() => {
    useStore.getState().setRenaming(flag);
    return () => {
      if (useStore.getState().renaming === flag) useStore.getState().setRenaming(null);
    };
  }, [flag]);

   
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const close = (): void => {
    if (useLaneAddField.getState().projectId === projectId) useLaneAddField.getState().close();
  };

  const submit = (): void => {
    const said = submitLaneAdd(projectId, value);
    if (said === null) {
      close();
      return;
    }
    if (said) setSentence(said);
    input.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  /* A PRESS ELSEWHERE PUTS IT AWAY. Focus moving to the Add beside it is not elsewhere. */
  const onBlur = (e: FocusEvent<HTMLDivElement>): void => {
    const next = e.relatedTarget as Node | null;
    if (next && box.current?.contains(next)) return;
    close();
  };

  return (
    <div ref={box} className={css.field} data-lane-add-field={projectId} onBlur={onBlur}>
      <div className={css.line}>
        <input
          ref={input}
          className={css.input}
          data-lane-add-input={projectId}
          placeholder="Name the new agent"
          aria-label={`Name the new agent in ${projectName}`}
          value={value}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            setValue(e.target.value);
            if (sentence) setSentence(null);
          }}
          onKeyDown={onKeyDown}
          onPointerDown={(e) => e.stopPropagation()}
        />
        <button
          type="button"
          className={css.add}
          data-lane-add-submit={projectId}
          /* Pressing it must not first blur the field, which would put the field away before the press lands. */
          onMouseDown={(e) => e.preventDefault()}
          onClick={submit}
        >
          Add
        </button>
      </div>
      {sentence && (
        <p className={css.sentence} role="alert" data-lane-add-sentence={projectId}>{sentence}</p>
      )}
    </div>
  );
}

/* THE PROJECT MODULE'S RENDERS ARE NOT THIS FIELD'S NEWS, as StartRows says of itself: memoised on the project's id
 * and name, it renders when its own store moves (tests/perfRenders.test.tsx). */
export default memo(LaneAddField, (a, b) => a.project.id === b.project.id && a.project.name === b.project.name);
