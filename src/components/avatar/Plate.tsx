


import { useEffect, useMemo, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import { useStore } from '../../store/useStore';
import { adoptImageFile, displayImageSrc } from '../../lib/images';
import { DROP_KEY_ATTR, registerDropSurface } from '../../lib/nativeDrop';
import { isPreset } from './glyphs';
import { LANE_FACE_GLYPHS, laneFace, linePickName, liveChoice, presetPicture, projectMark, projectPicture } from './glyphSet';
import AssistantMark, { ASSISTANT_MARK_UNDER_PX } from './AssistantMark';
import AssistantEmblem from './assistant-emblem/AssistantEmblem';
import { useAssistantLaneOpen } from './assistant-emblem/assistantLaneOpen';
import { FacePictureTile, GlyphMarkup, ProjectMarkGlyph } from './SetGlyph';
import { laneForSeat } from '../../lib/laneMap';
import { useLaneNamesChange } from '../../lib/laneNames';
import styles from './Plate.module.css';
import { useTip } from '../../lib/tips';
import { neutralToken, useSafeProjectName, useSafeView } from '../../lib/safeView';

/** An image at least this wide relative to its height is a wordmark: fit it
 *  `contain` so the ends are not cropped off. Anything squarer gets `cover`. */
const WORDMARK_RATIO = 2;

/** Below this the plate is too small to carry a hit target on top of itself.
 *  It is also the floor for a legible rejection notice, and every droppable
 *  plate is at or above it, because only the inspector passes `onPick`. */
const REMOVE_MIN_SIZE = 44;

/** Long enough to read a rejection, short enough that it does not become part
 *  of the furniture. */
const REJECT_MS = 6000;

function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** True for artwork that legitimately has no intrinsic pixel size. Used only
 *  to keep the zero-size check below from demoting a good vector. */
function isVector(src: string): boolean {
  return /\.svg$/i.test(src) || src.startsWith('data:image/svg+xml');
}

/** A line drawn on the face's ground: half the tile plus four pixels, the passed pictures' own ratio (15 on 22, 17 on
 *  26, 21 on 34, 13 on 18). */
function lineSize(size: number): number {
  return Math.round(size / 2 + 4);
}

export default function Plate(props: {
  

  kind: 'agent' | 'project' | 'lane';
  id: string;
  size: number;
  active?: boolean;
  className?: string;
  /**
   * Draw THIS stored value instead of looking one up by id.
   *
   * For a semantic role or for the create dialog. A semantic role supplies
   * artwork the interface owns, such as one subagent or a subagent collection.
   * The dialog supplies artwork for a seat that does not exist yet. Both cases
   * have no stored image key to read, so this keeps one glyph drawing path.
   * It is never passed for a real seat: a seat's face is what the estate holds.
   */
  preset?: string;
  

  inHerChat?: boolean;
  onPick?: () => void;
  onRemove?: () => void;
}): JSX.Element {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const { kind, id, size, active, className, preset: presetSrc, onPick, onRemove } = props;

  /* The image map's own key. A lane gets its own namespace rather than sharing
   * the project one, for the reason the `kind` doc states. Nothing writes a
   * `lane:` key today, so the lookup is always a miss. */
  const key = `${kind === 'agent' ? 'agent' : kind === 'lane' ? 'lane' : 'proj'}:${id}`;
  const stored = useStore((s) => s.images[key]);
  // `find` hands back the stored object, so this selector is reference-stable.
  const project = useStore((s) => (kind === 'project' ? s.projects.find((p) => p.id === id) : undefined));
  const setImage = useStore((s) => s.setImage);

  // Which src produced a wordmark aspect ratio. Keyed by src so a replacement
  // image cannot inherit the previous one's fit.
  const [wordmark, setWordmark] = useState<string | null>(null);
  /**
   * The user image that failed to load, if any. Keyed by src for the same
   * reason as `wordmark`: a replacement must get its own chance, and a path
   * that comes back (an unmounted volume, a file restored) is retried on the
   * next render that names it.
   */
  const [brokenImage, setBrokenImage] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  /** Why the last drop was refused. Null while the tile is behaving. */
  const [reject, setReject] = useState<string | null>(null);

  /* THE NAMES THIS TILE'S LANE IS KNOWN BY, most specific first, one per line: a seat's lane address by the estate's
   * map, then its workspace and its id; a lane's own name, which is its address. One string, so the selector hands
   * back the same value until one of the names really changes and the plate does not draw again for nothing. */
  const laneNames = useStore((s) => {
    if (kind === 'lane') return id;
    if (kind !== 'agent') return '';
    for (const project of s.projects) {
      const agent = project.agents.find((a) => a.id === id);
      if (agent) return [laneForSeat(s.laneMap, project, agent), agent.workspace, agent.id].join('\n');
    }
    return id;
  });
  /* THE JOB FLAG ON EVERY PLATE (14 Oct 2026): the face the rail draws, its job's one glyph first. */
  /* The names table is read inside laneFace (a renamed agent's other addresses), so a new table draws the face again. */
  const namesTable = useLaneNamesChange();
  const face = useMemo(() => (laneNames === '' ? null : laneFace(laneNames.split('\n'), { rail: true })), [laneNames, namesTable]);

  /* The face level 3 draws from the set, when it draws one: always for a seat, and for a lane only where the set holds
   * its job, its own file or its role, so a lane with none keeps the initial of its name, Plate's rule for a lane since
   * 25 Aug 2026. */
  const setFace = face !== null && (kind === 'agent' || face.source !== 'any') ? face : null;
  

  const asksSwirl = Boolean(setFace?.picture) && size < ASSISTANT_MARK_UNDER_PX;
  const inHerChat = props.inHerChat === true;
  const assistantSwirl = useAssistantLaneOpen(asksSwirl && !inHerChat) || (asksSwirl && inHerChat);

  /* WHAT HE CHOSE, with an old chosen glyph read as no choice at all (avatar/glyphSet.liveChoice). */
  const src = liveChoice(presetSrc ?? stored);

  /* SAFE VIEW (lib/safeView, ask 6d6f2d): while it is on, a project's plate draws its neutral name's last word in the
   * letter ("A" for Client A), never its picture or its mark, and a seat's or a lane's own picture gives way to its
   * face, since a picture can be the client's. A pick of the set and a face are drawings of a job, and stay. */
  const safe = useSafeView();
  const safeName = useSafeProjectName(kind === 'project' ? id : '');

  /* A PICK OF THE SET: one lane drawing he chose in the picker. It outranks every level beneath, on a seat, a lane and
   * a project alike, and it is drawn as the face is, a line on the face's ground. */
  const pickName = linePickName(src);
  const pickSvg = pickName !== null ? LANE_FACE_GLYPHS[pickName] ?? null : null;

  /**
   * A BUILT IN PICTURE: a stored preset that names a picture the app ships, not a mark (The Estate's house). Null
   * for every other value. It takes the picture's place at level one: the same `<img>`, the same fit, the same
   * demotion if it ever fails to paint.
   */
  const builtIn = presetPicture(src);

  /** Level one, as it can actually be painted: a stored path whose image has
   *  been seen to fail is no longer level one, and everything below it decides
   *  as though the operator had never set it. */
  const picture = builtIn ?? (src && !isPreset(src) && !(safe && kind !== 'project') ? src : undefined);
  const chosenSrc = pickSvg === null && picture && brokenImage !== picture ? picture : undefined;

  /* A CLIENT'S OWN PICTURE BY DEFAULT (16 Oct 2026; avatar/glyphSet.projectPicture): a project with no choice of its
   * own, no preset and no pick wears the built in picture named by its id, drawn exactly as the house is, and it
   * gives way to the mark and the letter only if it ever fails to paint. */
  const defaultPicture = kind === 'project' && pickSvg === null && !chosenSrc ? projectPicture(id, project?.name) : null;
  const userSrc = chosenSrc ?? (defaultPicture && brokenImage !== defaultPicture ? defaultPicture : undefined);

  /* Level 2, projects only: the project's own mark, the one the rail's head draws (avatar/glyphSet.projectMark). */
  const mark = kind === 'project' && pickSvg === null && !userSrc ? projectMark(id, project?.name) : null;

  const style: CSSProperties = {
    width: size,
    height: size,
    borderRadius: Math.round(size * 0.26),
  };

  const interactive = !!onPick;

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!onPick) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick();
    }
  };

  // A rejection is a message, not a mode: it clears itself so the tile does not
  // keep arguing about a file the operator has already moved on from.
  useEffect(() => {
    if (!reject) return undefined;
    const t = setTimeout(() => setReject(null), REJECT_MS);
    return () => clearTimeout(t);
  }, [reject]);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(true);
  };

  /* The harness's drop. In the packaged app the window's own native handler
   * takes the drag and the DOM never sees one of these, which is what the
   * registration below is for. */
  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files[0];
    if (!file) return;
    // One rule for all three upload surfaces, and one place that decides
    // whether a drop becomes a file (app) or a data URL (harness).
    void adoptImageFile(key, file).then(({ src: adopted, reason }) => {
      setReject(reason);
      if (adopted) setImage(key, adopted);
    });
  };

  /* The app's drop. A native Finder drag is delivered by the window, not by
   * the DOM, so a droppable plate says where it is and what to do with what
   * lands on it. Only plates that can be picked can be dropped on, the two
   * gestures put an image on the same tile and must not disagree. */
  useEffect(() => {
    if (!interactive) return undefined;
    return registerDropSurface({
      key,
      kind: 'image',
      onOver: setOver,
      onResult: ({ src: adopted, reason }) => {
        setReject(reason);
        if (adopted) setImage(key, adopted);
      },
    });
  }, [interactive, key, setImage]);

  /* Which face the plate draws, for its ground and its data: a pick, a project's mark, the lane's face, or none. */
  let drawn: 'pick' | 'mark' | 'face' | null = null;
  let content: JSX.Element | null = null;
  if (kind === 'project' && safeName !== null) {
    drawn = 'face';
    content = (
      <span className={styles.monogram} style={{ fontSize: Math.round(size * 0.44) }} data-safe-mark="">
        {neutralToken(safeName)}
      </span>
    );
  } else if (pickSvg !== null && pickName !== null) {
    drawn = 'pick';
    content = <GlyphMarkup svg={pickSvg} name={pickName} size={lineSize(size)} />;
  } else if (userSrc) {
    content = (
      <img
        className={styles.img}
        // The store holds a filesystem path in the app; a WebView cannot load
        // one. `displayImageSrc` puts it through the asset protocol and leaves
        // the harness's data URLs alone.
        src={displayImageSrc(userSrc)}
        alt=""
        draggable={false}
        style={{ objectFit: wordmark === userSrc ? 'contain' : 'cover' }}
        // A file that has gone is not a picture. Demote it so the levels
        // beneath get their turn instead of a broken-image symbol.
        onError={() => setBrokenImage(userSrc)}
        onLoad={(e) => {
          const img = e.currentTarget;
          // A load event with no pixels behind it is a failure wearing the
          // other event's name, some decode errors arrive this way. Same
          // demotion, except for vectors: an SVG with only a viewBox has no
          // intrinsic size to report and still paints perfectly.
          if (!isVector(userSrc) && (img.naturalWidth === 0 || img.naturalHeight === 0)) {
            setBrokenImage(userSrc);
            return;
          }
          if (img.naturalWidth / img.naturalHeight >= WORDMARK_RATIO) {
            setWordmark(userSrc);
          }
        }}
      />
    );
  } else if (mark) {
    /* The project's own mark, as the rail's head draws it: a line at the face's size, a picture a touch smaller (the
     * passed sheet's own rule: a picture carries more ink than a line). */
    drawn = 'mark';
    content = <ProjectMarkGlyph mark={mark} size={mark.kind === 'mask' ? lineSize(size) - 2 : lineSize(size)} />;
  } else if (setFace?.picture && assistantSwirl) {
    

    content = <AssistantEmblem size={size} name={setFace.name} className={styles.img} />;
  } else if (setFace) {
    /* Level 3, the lane's face from the set: a whole tile fills the plate, line faces sit at half the tile plus four
     * pixels. */
    drawn = 'face';
    content = setFace.picture && size >= ASSISTANT_MARK_UNDER_PX ? (
      /* FROM 56 POINTS UP HER SWIRL STAYS AS IT IS: Assistant's picture on pure black fills the plate as her tile did (the
       * Inspector's plate is the one this large). */
      <FacePictureTile picture={setFace.picture} name={setFace.name} size={size} className={styles.faceTile} />
    ) : setFace.picture ? (
      

      <AssistantMark size={size} name={setFace.name} className={styles.faceTile} />
    ) : (
      <GlyphMarkup
        svg={setFace.svg}
        name={setFace.name}
        size={setFace.filled ? size : lineSize(size)}
        className={setFace.filled ? styles.faceTile : undefined}
      />
    );
  } else {
    /* A project with no picture and no mark of its own, or a lane this app cannot place and the set has no face
     * for: the first letter, on the face's ground, as the rail's head draws a project with no mark. */
    drawn = 'face';
    content = (
      <span className={styles.monogram} style={{ fontSize: Math.round(size * 0.44) }}>
        {(project?.name || id).slice(0, 1).toUpperCase()}
      </span>
    );
  }

  /* Every plate that draws a line or a letter wears the face's ground; a picture keeps its own. */
  const drawsFace = drawn !== null;
  const filledFace = drawn === 'face' && setFace !== null && setFace.filled;
  const faceSource = drawn === 'pick' ? 'pick' : drawn === 'mark' ? 'mark' : drawn === 'face' ? (setFace?.source ?? 'letter') : undefined;

  return (
    <div
      className={cn(
        styles.plate,
        drawsFace && styles.face,
        filledFace && styles.filled,
        active && styles.active,
        interactive && styles.pickable,
        over && styles.over,
        className,
      )}
      style={style}
      data-face={faceSource}
      data-face-filled={filledFace ? '' : undefined}
      // How a native drop finds this tile. Only set when the plate is
      // droppable, so `elementFromPoint` cannot land on a decorative one.
      {...(interactive ? { [DROP_KEY_ATTR]: key } : null)}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? (src ? 'Replace image' : 'Add an image') : undefined}
      data-tip={tip(reject ?? undefined)}
      onClick={interactive ? onPick : undefined}
      onKeyDown={interactive ? handleKeyDown : undefined}
      onDragOver={interactive ? handleDragOver : undefined}
      onDragLeave={interactive ? () => setOver(false) : undefined}
      onDrop={interactive ? handleDrop : undefined}
    >
      {content}
      {reject && size >= REMOVE_MIN_SIZE ? (
        // Over the tile rather than under it: .plate clips its children, and a
        // refused drop has to be legible on the thing that refused it.
        <span className={styles.reject} role="status">
          {reject}
        </span>
      ) : null}
      {onRemove && src && size >= REMOVE_MIN_SIZE ? (
        <button
          type="button"
          className={styles.remove}
          aria-label="Remove image"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          ✕
        </button>
      ) : null}
    </div>
  );
}
