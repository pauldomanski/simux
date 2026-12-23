


import { isPublicEdition } from '../../lib/edition';
import { ESTATE_HOUSE_TOKEN, PRESET_PREFIX, isPreset } from './glyphs';
import { JOB_GLYPHS, jobGlyphFor } from './laneJobs';
import { isAssistantLane } from '../../lib/assistantLane';
import { agentAddressesFromSource } from '../../lib/agentAddressSource';

const SET_RAW = import.meta.glob('../../assets/glyphs/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const BUILT_IN_PICTURE_RAW = import.meta.glob('../../assets/pictures/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const LIBRARY_RAW = import.meta.glob('../../assets/pictures/library/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const LANE_RAW = import.meta.glob('../../assets/glyphs/lanes/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const MARK_RAW = import.meta.glob('../../assets/glyphs/clients/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const MARK_PICTURE = import.meta.glob('../../assets/glyphs/clients/*.png', { query: '?inline', import: 'default', eager: true }) as Record<string, string>;
const FACE_PICTURE = import.meta.glob('../../assets/faces/*.png', { query: '?inline', import: 'default', eager: true }) as Record<string, string>;

/** A file's own name, without its folder or extension. */
function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.(svg|png)$/i, '');
}

/**
 * A source file as the app draws it: no title, no fixed size, hidden from the accessibility tree. Only the root tag's
 * own width and height are removed; a `width` on an inner rect is geometry and stays.
 */
export function cleanSvg(source: string): string {
  /* Trimmed first: a file's trailing newline would be a text node beside the drawing, and a door whose glyph says
   * nothing must read as no words at all. */
  const noTitle = source.trim().replace(/<title>[\s\S]*?<\/title>/g, '');
  return noTitle.replace(/<svg\b([^>]*)>/, (_whole, attrs: string) => {
    const kept = attrs.replace(/\s(width|height)="[^"]*"/g, '');
    return `<svg${kept} aria-hidden="true" focusable="false">`;
  });
}

function keyed(raw: Record<string, string>): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [path, text] of Object.entries(raw)) out[baseName(path)] = cleanSvg(text);
  return out;
}

/** The set, by file name: 59 glyphs (ctl-folder joined on 14 Oct 2026, the folder line on the left side, ctl-browser the
 *  same day, and ctl-prototype on 17 Oct 2026, the prototype's icon on a lane's row and its key in the header). */
export const SET_GLYPHS: Readonly<Record<string, string>> = keyed(SET_RAW);

/** Every lane's own face, by lane address: 63 faces. */
export const LANE_FACE_GLYPHS: Readonly<Record<string, string>> = keyed(LANE_RAW);

/** A project mark: a line mark drawn inline, or a picture drawn as a mask in the theme's tone. */
export type ProjectMark = { kind: 'svg'; name: string; svg: string } | { kind: 'mask'; name: string; src: string };

/** Every project mark, by the file's own short name: 12 marks. */
export const PROJECT_MARKS: Readonly<Record<string, ProjectMark>> = (() => {
  const out: Record<string, ProjectMark> = {};
  for (const [path, text] of Object.entries(MARK_RAW)) {
    const name = baseName(path);
    out[name] = { kind: 'svg', name, svg: cleanSvg(text) };
  }
  for (const [path, src] of Object.entries(MARK_PICTURE)) {
    const name = baseName(path);
    /* The app's build hands back the picture inline, as data. The test runner hands back the file's own path with the
     * query still on it; the path alone is what a page can be pointed at. */
    out[name] = { kind: 'mask', name, src: src.startsWith('data:') ? src : src.replace(/\?inline$/, '') };
  }
  return out;
})();




/** A drawing's own text as an address a picture can be drawn from. */
function svgAddress(text: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
}

/** Every built in picture, by the file's own name: its address. Empty where the folder is not in the bundle (a test
 *  page that stands in an empty set), and then a value that names one reads as a token this build cannot draw. */
export const BUILT_IN_PICTURES: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = {};
  for (const [path, text] of Object.entries(BUILT_IN_PICTURE_RAW)) out[baseName(path)] = svgAddress(text);
  return out;
})();

/**
 * The built in picture a stored value names, as an address for an `<img>`, or null. Null covers a value that is not a
 * preset and a token no picture file answers to. (Until 14 Oct 2026 it also stood aside for a token of the old roster
 * of marks; that roster left the build, and no picture file was ever named for one of its tokens.)
 */
export function presetPicture(src: string | undefined): string | null {
  if (!src || !isPreset(src)) return null;
  const token = src.slice(PRESET_PREFIX.length).trim().toLowerCase();
  /* THE PUBLIC EDITION DRAWS NO CLIENT PICTURE (the SIMUX lead's ruling 3 on ask 55fca5, 22 Oct 2026): only a library
   * pick and the house, and the house is the library's own copy. Held in code, so a client file that ever slipped into
   * a public bundle still draws nothing. */
  if (isPublicEdition()) {
    if (token === ESTATE_HOUSE_TOKEN) return LIBRARY_PICTURES[LIBRARY_HOUSE_FILE] ?? null;
    return token.startsWith(LIBRARY_PICK_PREFIX) ? libraryPick(token.slice(LIBRARY_PICK_PREFIX.length)) : null;
  }
  if (Object.prototype.hasOwnProperty.call(BUILT_IN_PICTURES, token)) return BUILT_IN_PICTURES[token];
  if (!token.startsWith(LIBRARY_PICK_PREFIX)) return null;
  return libraryPick(token.slice(LIBRARY_PICK_PREFIX.length));
}

/** A library idea's picture as a pick names it, or null. The house's file answers no pick: the house has one value,
 *  `preset:estate-house`, in both editions, so `preset:lib-house` draws nothing and the grid never holds two houses. */
function libraryPick(idea: string): string | null {
  if (idea === LIBRARY_HOUSE_FILE) return null;
  return Object.prototype.hasOwnProperty.call(LIBRARY_PICTURES, idea) ? LIBRARY_PICTURES[idea] : null;
}




/** The token a library pick carries after `preset:`, before the idea's file name. No old mark's token starts with it. */
export const LIBRARY_PICK_PREFIX = 'lib-';



export const LIBRARY_HOUSE_FILE = 'house';

/** Every library picture, by its idea's file name: its address. Empty where the folder is not in the bundle. */
export const LIBRARY_PICTURES: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = {};
  for (const [path, text] of Object.entries(LIBRARY_RAW)) out[baseName(path)] = svgAddress(text);
  return out;
})();

/** The library's cells in the picker, in order: the idea's name a person reads, and the value a pick stores. */
export const LIBRARY_CELLS: ReadonlyArray<{ readonly name: string; readonly value: string }> = [
  ['Microphone', 'microphone'], ['Sprout', 'sprout'], ['House', 'estate-house'], ['Kettlebell', 'kettlebell'],
  ['Flame', 'flame'], ['Bank', 'bank'], ['Palm tree', 'palm-tree'], ['Crown', 'crown'], ['Target', 'target'],
  ['Drop', 'drop'], ['Lantern', 'lantern'], ['Sunrise', 'sunrise'], ['Picture frame', 'picture-frame'],
  ['Block', 'block'], ['Ring', 'ring'], ['Headphones', 'headphones'], ['Bolt', 'bolt'], ['Linked rings', 'linked-rings'],
].map(([name, token]) => ({ name, value: token === ESTATE_HOUSE_TOKEN ? `${PRESET_PREFIX}${token}` : `${PRESET_PREFIX}${LIBRARY_PICK_PREFIX}${token}` }));




/** The token a pick carries after `preset:`, before the drawing's file name. No old mark's token starts with it. */
export const LINE_PICK_PREFIX = 'line-';

/** The token a pick of this drawing travels as, on the wire to the server's face file. */
export function linePickToken(name: string): string {
  return `${LINE_PICK_PREFIX}${name}`;
}

/** The value the images map holds for a pick of this drawing. */
export function linePickValue(name: string): string {
  return `${PRESET_PREFIX}${linePickToken(name)}`;
}

/** The drawing a pick's token names (`line-<file>`), or null for any other token or a file the set does not hold. */
export function linePickTokenName(token: string | null | undefined): string | null {
  if (!token) return null;
  const key = token.trim().toLowerCase();
  if (!key.startsWith(LINE_PICK_PREFIX)) return null;
  const name = key.slice(LINE_PICK_PREFIX.length);
  return Object.prototype.hasOwnProperty.call(LANE_FACE_GLYPHS, name) ? name : null;
}

/** The drawing a stored value picks (`preset:line-<file>`), or null for anything else. */
export function linePickName(src: string | null | undefined): string | null {
  if (!src || !isPreset(src)) return null;
  return linePickTokenName(src.slice(PRESET_PREFIX.length));
}

/** True for a stored value that is an OLD chosen glyph: a preset that is neither a pick of the set nor a picture the
 *  app ships. Every surface reads it as no choice at all. */
export function isOldPick(src: string | null | undefined): boolean {
  return Boolean(src) && isPreset(src as string) && linePickName(src) === null && presetPicture(src as string) === null;
}

/** A stored value with an old chosen glyph read as nothing: what a surface draws from. */
export function liveChoice(src: string | undefined): string | undefined {
  return isOldPick(src) ? undefined : src;
}

/** The job each standard drawing is the glyph of, for a picker cell's name. */
const JOB_OF_DRAWING: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(JOB_GLYPHS).map(([job, file]) => [file, job]),
);

/**
 * WHAT THE PICKER OFFERS: every lane drawing, 63, and nothing else. The folder is the source of truth
 * (src/assets/glyphs/lanes, read whole into {@link LANE_FACE_GLYPHS}; tests/fullLookGlyphSet and tests/laneIconsSet
 * pin its 63 files). The order: the job table's own drawings first, in the table's order, because those are the
 * glyphs the left side draws, then every other drawing by its name.
 */
export const PICKER_GLYPHS: readonly string[] = (() => {
  const jobs = [...new Set(Object.values(JOB_GLYPHS))].filter((name) => LANE_FACE_GLYPHS[name] !== undefined);
  const taken = new Set(jobs);
  const rest = Object.keys(LANE_FACE_GLYPHS).filter((name) => !taken.has(name)).sort();
  return [...jobs, ...rest];
})();

/** A picker cell's name for a screen reader: the job a standard drawing stands for, else the drawing's own name, in
 *  words. */
export function pickerGlyphLabel(name: string): string {
  const words = (JOB_OF_DRAWING[name] ?? name).replace(/-/g, ' ');
  return `${words} glyph`;
}




/** A face drawn as a picture: the same art at twice and three times the size it is drawn at, so a Retina screen gets
 *  pixels of its own and nothing is scaled up. */
export interface FacePicture {
  x2: string;
  x3: string;
}

/** A picture's address as a page can use it: the app's build hands back the file inline, as data; the test runner
 *  hands back the file's path with the query still on it. */
function pictureSrc(src: string): string {
  return src.startsWith('data:') ? src : src.replace(/\?inline$/, '');
}



export const ASSISTANT_PICTURE: FacePicture | null = (() => {
  let x2: string | null = null;
  let x3: string | null = null;
  for (const [path, src] of Object.entries(FACE_PICTURE)) {
    const name = baseName(path);
    if (name === 'assistant-hearth-2x') x2 = pictureSrc(src);
    if (name === 'assistant-hearth-3x') x3 = pictureSrc(src);
  }
  return x2 !== null && x3 !== null ? { x2, x3 } : null;
})();

/** The picture a lane's face is drawn as, by its address: Assistant's, under any of her addresses; none for any other. */
function facePicture(address: string): FacePicture | undefined {
  return ASSISTANT_PICTURE !== null && isAssistantLane(address) ? ASSISTANT_PICTURE : undefined;
}

/** The FILES that are a whole tile rather than a line on the plate's ground. None since 11 Oct 2026: the one that was,
 *  Assistant's star tile, is her line icon now, and a line file drawn edge to edge would fill the tile wherever her picture
 *  is missing. A face that is a PICTURE is still a whole tile ({@link laneFace}). */
export const FILLED_FACES: ReadonlySet<string> = new Set<string>();

/** The set's eleven faces. `face-lane` is the set's own face for any other lane. */
export type RoleFace =
  | 'face-auditor' | 'face-system' | 'face-dmux' | 'face-hands' | 'face-sales' | 'face-web'
  | 'face-ops' | 'face-lead' | 'face-finance' | 'face-scout' | 'face-lane';

/** The face for any lane with no file and no role the set draws. */
export const ANY_LANE_FACE: RoleFace = 'face-lane';

/**
 * The words a lane's name or seat carries, and the role face each one means. A word is one hyphen separated part of the
 * lane address, the seat id or the workspace, so `initech-sales` reads as sales and `puffin` as finance. The words
 * are the estate's own: the lanes that hold no file of their own today are named this way.
 */
const ROLE_WORDS: Readonly<Record<string, RoleFace>> = {
  auditor: 'face-auditor',
  audit: 'face-auditor',
  system: 'face-system',
  steward: 'face-system',
  dmux: 'face-dmux',
  terminal: 'face-dmux',
  anvil: 'face-dmux',
  hands: 'face-hands',
  sales: 'face-sales',
  pipeline: 'face-sales',
  web: 'face-web',
  seo: 'face-web',
  geo: 'face-web',
  website: 'face-web',
  ops: 'face-ops',
  operations: 'face-ops',
  lead: 'face-lead',
  finance: 'face-finance',
  scout: 'face-scout',
  research: 'face-scout',
};

/** The role face a name carries, or null when none of its words is a role the set draws. */
export function roleFaceOf(name: string): RoleFace | null {
  const key = name.trim().toLowerCase();
  if (key === '') return null;
  const whole = ROLE_WORDS[key];
  if (whole) return whole;
  for (const word of key.split(/[-_\s.]+/)) {
    const face = ROLE_WORDS[word];
    if (face) return face;
  }
  return null;
}

/** One lane's face, as the plate draws it. */
export interface LaneFace {
  /** `job` when the job's one glyph answered (the left side only), `lane` when the lane's own file answered, `role`
   *  when a role face did, `any` for the set's face for any lane. */
  source: 'job' | 'lane' | 'role' | 'any';
  /** The file's name: the lane address, or the set's face name. */
  name: string;
  svg: string;
  /** True for a face that is a whole tile: Assistant's (her mark, or her picture), or a file of {@link FILLED_FACES}. */
  filled: boolean;
  /** Set on Assistant's face alone, where it outranks `svg`: under 56 points the surface draws her mark (avatar/AssistantMark),
   *  and from 56 points up this picture. */
  picture?: FacePicture;
}

/** What a caller may ask of {@link laneFace}. */
export interface LaneFaceOptions {
  

  rail?: boolean;
}

/**
 * THE FACE A LANE WEARS. `names` are what the lane is known by, most specific first: its lane address, then its seat's
 * workspace and id. On the left side's rail (`opts.rail`) the job's one glyph comes first, for a lane the job table
 * holds or whose name holds a network's word (laneJobs.ts `jobGlyphFor`); else the first name with a file of its own
 * wins; else the first role a name carries; else the set's face for any other lane. It cannot fail.
 */
export function laneFace(names: readonly (string | null | undefined)[], opts?: LaneFaceOptions): LaneFace {
  const given = names.filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => n.trim());
  /* EVERY ADDRESS OF THE AGENT (10 Nov 2026): after the names asked, the agent's other addresses from the names table
   * (lib/laneNames `agentAddresses`, reached through lib/agentAddressSource so this file names no native module), so a renamed lane keeps the drawing its file still carries under its old address,
   * never the set's plain face or a letter. */
  const known = [...given];
  for (const name of given) for (const other of agentAddressesFromSource(name)) if (!known.includes(other)) known.push(other);
  /* THE JOB'S GLYPH, the left side only. Assistant's picture outranks it, and the public edition (where every glyph is the
   * user's own) stands aside, as the lane icons' rule does. */
  if (opts?.rail === true && !isPublicEdition() && !known.some((n) => isAssistantLane(n))) {
    const job = jobGlyphFor(given);
    if (job !== null && LANE_FACE_GLYPHS[job]) return { source: 'job', name: job, svg: LANE_FACE_GLYPHS[job], filled: false };
  }
  for (const name of known) {
    const own = LANE_FACE_GLYPHS[name] ?? LANE_FACE_GLYPHS[name.toLowerCase()];
    if (own) {
      const address = LANE_FACE_GLYPHS[name] ? name : name.toLowerCase();
      const picture = facePicture(address);
      /* A face with a picture is Assistant's, a whole tile drawn edge to edge. Without one the file is a line, at the line
       * faces' size. */
      const filled = picture !== undefined || FILLED_FACES.has(address);
      return { source: 'lane', name: address, svg: own, filled, ...(picture ? { picture } : {}) };
    }
  }
  for (const name of known) {
    const role = roleFaceOf(name);
    if (role && SET_GLYPHS[role]) return { source: 'role', name: role, svg: SET_GLYPHS[role], filled: false };
  }
  return { source: 'any', name: ANY_LANE_FACE, svg: SET_GLYPHS[ANY_LANE_FACE] ?? '', filled: false };
}

/** Project names whose short name is not the file's: Dovetail's mark is `dovetail`. */
const MARK_ALIASES: Readonly<Record<string, string>> = {
  dovetailai: 'dovetail',
  estate: 'workspacegroup',
  exampleinterior: 'gardenstudio',
  tyrell: 'tyrellfilmfestival',
  brightvale: 'brightvalewine',
  acme: 'acme',
};

/** A name as a mark file is named: lower case letters and digits only. */
function markKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** The mark a project wears, by its id and then its display name, or null for a project with no mark on file. */
export function projectMark(id: string, name?: string): ProjectMark | null {
  /* The public edition wears no client mark by a name default (ruling 3 on ask 55fca5): a stranger's "Umbrella" draws its
   * letter, even if a client file slipped into the bundle. */
  if (isPublicEdition()) return null;
  for (const candidate of [id, name ?? '']) {
    const key = markKey(candidate);
    if (key === '') continue;
    const mark = PROJECT_MARKS[key] ?? PROJECT_MARKS[MARK_ALIASES[key] ?? ''];
    if (mark) return mark;
  }
  return null;
}



export function projectPicture(id: string, name?: string): string | null {
  

  if (isPublicEdition()) return null;
  for (const candidate of [id, name ?? '']) {
    const key = markKey(candidate);
    if (key === '') continue;
    for (const token of [key, MARK_ALIASES[key] ?? '']) {
      if (token === '' || token === 'estate-house') continue;
      if (Object.prototype.hasOwnProperty.call(BUILT_IN_PICTURES, token)) return BUILT_IN_PICTURES[token];
    }
  }
  return null;
}




/** The key of estate.json that keeps the client pictures the sweep took out, each under its own images key. */
export const CLIENT_LOGOS_CLEARED_KEY = 'clientLogosCleared';

/** The scheme a project's own entry of the images map is keyed under. */
const PROJECT_IMAGE_PREFIX = 'proj:';

/** One read's sweep: the images map to load, and what was taken out of it, or null when nothing was. */
export interface ClientLogoSweep {
  images: Record<string, string>;
  cleared: Record<string, string> | null;
}

/**
 * Take the old picture of every client that has a built in one out of an images map. `swept` says the sweep does not
 * run for this read: the file already carries {@link CLIENT_LOGOS_CLEARED_KEY}, or this is the public edition. Then,
 * and for a map that holds no such value, the map is handed back as it came and `cleared` is null.
 */
export function sweepClientLogos(images: Readonly<Record<string, string>>, swept: boolean): ClientLogoSweep {
  const kept: Record<string, string> = {};
  const cleared: Record<string, string> = {};
  let took = false;
  for (const [key, value] of Object.entries(images)) {
    if (
      !swept && key.startsWith(PROJECT_IMAGE_PREFIX) && !isPreset(value)
      && projectPicture(key.slice(PROJECT_IMAGE_PREFIX.length)) !== null
    ) {
      cleared[key] = value;
      took = true;
    } else {
      kept[key] = value;
    }
  }
  return { images: kept, cleared: took ? cleared : null };
}

/** One glyph of the set by name, or null for a name the set does not hold. */
export function setGlyph(name: string): string | null {
  return SET_GLYPHS[name] ?? null;
}

/**
 * THE METER AS A READING. The set's top-meter is five thin ticks rising to a node over the third tick, and its receipt
 * names the node as the one value to move when the meter shows a live level (RECEIPT-ELEVATE.md, the glyphs carry no
 * tokens of their own). So the node sits on the tick of the level, a fifth of the scale per tick, and a meter with no
 * reading draws its ticks and no node: a node standing on the third tick of a meter nobody read would be a reading the
 * app does not have.
 */
export function meterGlyph(left: number | null): string {
  const svg = SET_GLYPHS['top-meter'] ?? '';
  const node = /<circle cx="12" cy="8\.25" r="1\.4" fill="currentColor" stroke="none"\/>/;
  if (left === null || !Number.isFinite(left)) return svg.replace(node, '');
  const tick = Math.min(5, Math.max(1, Math.round(left / 20)));
  /* Tick k stands at x = 4k with its top at 17.5 minus 2.25k; the node sits 2.5 above the top, as on the third tick. */
  const cx = 4 * tick;
  const cy = 17.5 - 2.25 * tick - 2.5;
  return svg.replace(node, `<circle cx="${cx}" cy="${cy}" r="1.4" fill="currentColor" stroke="none"/>`);
}

/**
 * The same markup with every id it declares made unique to one drawing, so two copies on one page never share a mask
 * or a gradient (Globex's mark carries a mask, the SIMUX mark a gradient). `suffix` is the caller's own id.
 */
export function scopeIds(svg: string, suffix: string): string {
  const ids = [...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  if (ids.length === 0 || suffix === '') return svg;
  let out = svg;
  for (const id of ids) {
    const next = `${id}-${suffix}`;
    out = out
      .split(`id="${id}"`).join(`id="${next}"`)
      .split(`url(#${id})`).join(`url(#${next})`)
      .split(`href="#${id}"`).join(`href="#${next}"`);
  }
  return out;
}
