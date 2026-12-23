

import {
  useCallback, useEffect, useId, useRef, useState, useSyncExternalStore,
  type ClipboardEvent as ReactClipboardEvent, type DragEvent as ReactDragEvent,
} from 'react';
import { clipboardFiles, refusalReason, uploadClipboardFile } from '../components/composer/AttachmentTray';
import { FOLDER_DROP_SENTENCE, fileDrag, planDataDrop } from './chatDrop';
import { chatPathName, isServerChatPath, pasteFlavours, planChatPaste } from './chatPaths';
import { displayImageSrc } from './images';
import { registerDropSurface } from './nativeDrop';
import { clipboardImage, pastedImageFailure, savePastedImageForLane } from './pastedImage';
import { isImagePath, messageWithPastedImages } from './pastedPill';
import { uploadFile, type Upload } from './upload';

/** One picture or file in a box, from the moment it is pasted or dropped until it is sent or taken off. */
export interface BoxAttachment {
  id: number;
  /** What its chip says: "Screenshot 2" for a picture off the clipboard, a file's own name otherwise. Never a path. */
  label: string;
  /** Its picture on the chip, where it is one; null for a file, and where the engine draws none. */
  thumb: string | null;
  /** True when `thumb` is an address this box made from the bytes, and gives back when the chip goes. */
  made: boolean;
  /** Whether it is a picture, which the chat draws in his bubble once it is sent. */
  picture: boolean;
  /** The bytes it came with, where it came with no path of its own, so a send's echo can draw it. */
  blob: Blob | null;
  state: 'landing' | 'ready' | 'failed';
  /** Where the lane reads it, once it has landed. */
  path: string | null;
  /** Why it did not land: the host's own sentence. */
  why: string | null;
}

/** The words the box says, each a plain sentence. */
export const BOX_ATTACH_WORDS = {
  /** A send held behind a chip still landing (the chat box's own words, components/chat/ChatComposer). */
  holding: 'Sending as soon as the upload finishes',
  /** A send held behind a chip that did not land. */
  failed: 'One attachment did not land. Take it off, or paste it again.',
  /** A chip that did not land, the moment it is known. */
  refused: (label: string, why: string | null): string => `${label} was not attached: ${refusalReason(why)}.`,
  /** A paste that carried nothing on any flavour (the shape of a stripped clipboard on WebKit). */
  empty: 'Nothing was attached. The paste carried no picture, no file and no words.',
  /** A picture the clipboard named and would not hand over. */
  withheld: 'Nothing was attached. The clipboard would not hand over the picture.',
  /** A folder dropped on the box. */
  folder: (name: string): string => `${name} was not attached. ${FOLDER_DROP_SENTENCE}`,
  /** The drop's own word, while files are held over the box. */
  drop: 'Drop to attach',
} as const;

/** What the line under a box says: sent (quiet) or a fault, and its words; null clears it. */
export type BoxLine = { sent: boolean; words: string } | null;



export function withAttachedPaths(text: string, paths: readonly string[]): string {
  if (paths.length === 0) return text;
  return `${text}\n${messageWithPastedImages('', paths)}`;
}

/* ---- the chips, by box ---------------------------------------------------------------------------------------- */

const NONE: readonly BoxAttachment[] = [];
const boxes = new Map<string, readonly BoxAttachment[]>();
const subs = new Set<() => void>();
let serial = 0;

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

function change(key: string, next: (list: readonly BoxAttachment[]) => readonly BoxAttachment[]): void {
  const list = next(boxes.get(key) ?? NONE);
  if (list.length === 0) boxes.delete(key);
  else boxes.set(key, list);
  subs.forEach((cb) => cb());
}

/** The chips in the box `key` now. */
export function boxAttachments(key: string): readonly BoxAttachment[] {
  return boxes.get(key) ?? NONE;
}

/** A picture's address made from its bytes, or null where the engine makes none (jsdom). */
function thumbUrl(blob: Blob): string | null {
  try {
    return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
  } catch { return null; }
}

/** Give a made address back. One never made is not an error. */
function dropThumb(url: string | null): void {
  if (!url) return;
  try { URL.revokeObjectURL(url); } catch { /* the engine had none to give */ }
}

/** For tests: every box empty. */
export function resetBoxAttachForTest(): void {
  for (const list of boxes.values()) list.forEach((item) => { if (item.made) dropThumb(item.thumb); });
  boxes.clear();
  subs.forEach((cb) => cb());
}

const PICTURE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
};

/** The landed path an upload answered, or its refusal as an error in the core's own sentence (AskCard's words). */
function landedPath(result: Upload): string {
  if (result.kind === 'uploaded') return result.remotePath;
  throw new Error(result.kind === 'transportMissing'
    ? 'SSH is not installed on this Mac, so the file could not be uploaded.'
    : result.detail.trim() || 'SIMUX could not upload this file. Try again.');
}

 
export interface BoxSend {
  /** Every landed path, in the order he added them. */
  paths: string[];
  /** For the send's echo, only when there are pictures (lib/chatEcho): their own addresses, and the hand that gives them
   *  back when the echo ends. Empty otherwise, so a send of words alone is exactly what it was. */
  echo: { images?: { src: string | null }[]; release?: () => void };
  /** The send's ending: sent, and the chips are let go; not sent, and they come back to the box. */
  settle: (sent: boolean) => void;
}

export interface BoxAttach {
  items: readonly BoxAttachment[];
  /** A paste in the box's field. */
  onPaste: (event: ReactClipboardEvent<HTMLTextAreaElement>) => void;
  /** The box's own drop door: its key on the native registry (lib/nativeDrop `DROP_KEY_ATTR`, the attribute the
   *  window's drop is told the surface by, spelled here as the main box spells it), and the browser's drag events. */
  drop: {
    'data-drop-key': string;
    onDragOver: (event: ReactDragEvent<HTMLElement>) => void;
    onDragLeave: (event: ReactDragEvent<HTMLElement>) => void;
    onDrop: (event: ReactDragEvent<HTMLElement>) => void;
  };
  /** Files are held over the box. */
  lit: boolean;
  /** His ✕ on a chip. */
  remove: (id: number) => void;
  

  take: (hasWords: boolean) => BoxSend | null;
}

/**
 * THE BOX'S ATTACHMENTS. `key` names the box (its chips are kept by it), `host` and `lane` are where the lane reads
 * them, `say` is the line under the box, `send` the box's own send (run again when a held send's chips have landed),
 * and `focus` puts the keyboard back in the box after a chip is taken off.
 */
export function useBoxAttach(o: {
  key: string;
  host: string;
  lane: string;
  say: (line: BoxLine) => void;
  send: () => void;
  focus?: () => void;
}): BoxAttach {
  const { key, host, lane } = o;
  const items = useSyncExternalStore(
    subscribe,
    () => boxes.get(key) ?? NONE,
    () => boxes.get(key) ?? NONE,
  );
  /* The caller's hands as they are now: a save that answers later, or a held send, uses the latest. */
  const hands = useRef(o);
  hands.current = o;
  

  const held = useRef(false);
  const [lit, setLit] = useState(false);

  /** One chip in at once, then its landing: a chip he took off meanwhile takes no answer and says nothing. */
  const land = useCallback((item: Omit<BoxAttachment, 'id' | 'state' | 'path' | 'why'>, go: () => Promise<string>) => {
    const id = ++serial;
    change(key, (list) => [...list, { ...item, id, state: 'landing', path: null, why: null }]);
    const finish = (patch: Partial<BoxAttachment>): boolean => {
      if (!(boxes.get(key) ?? NONE).some((each) => each.id === id)) return false;
      change(key, (list) => list.map((each) => (each.id === id ? { ...each, ...patch } : each)));
      return true;
    };
    void go().then(
      (path) => {
        /* A PATH IS A STRING OR IT IS NOT A PATH: an answer of any other shape is a refusal, never "[object Object]". */
        if (typeof path === 'string' && path.trim() !== '') { finish({ state: 'ready', path }); return; }
        const why = 'the host answered with no path';
        if (finish({ state: 'failed', why })) hands.current.say({ sent: false, words: BOX_ATTACH_WORDS.refused(item.label, why) });
      },
      (error: unknown) => {
        const why = pastedImageFailure(error);
        if (finish({ state: 'failed', why })) hands.current.say({ sent: false, words: BOX_ATTACH_WORDS.refused(item.label, why) });
      },
    );
  }, [key]);

  /** The next picture's number: one more than the pictures in the box now. */
  const nextShot = (): number => (boxes.get(key) ?? NONE).filter((each) => each.picture).length + 1;

  /** A picture's bytes (a paste, a dropped picture): saved on the lane's host, as the main box saves it. */
  const attachPicture = useCallback((blob: Blob, mime: string, name: string | null) => {
    const thumb = thumbUrl(blob);
    const label = name === null || name === '' || /^image\.[^.]+$/i.test(name) ? `Screenshot ${nextShot()}` : name;
    land({ label, thumb, made: thumb !== null, picture: true, blob }, () => savePastedImageForLane(
      lane, blob, mime, new Date(), { host, remote: true },
    ));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [land, host, lane, key]);

  /** Files with their bytes and no path (the browser's drop, a file on the clipboard): pictures as pictures, the rest
   *  through the main box's own upload of clipboard bytes. */
  const attachFiles = useCallback((files: readonly File[]) => {
    for (const file of files) {
      const ext = (file.name.split('.').pop() ?? '').toLowerCase();
      if (file.type.startsWith('image/') || isImagePath(file.name)) {
        attachPicture(file, file.type || PICTURE_TYPES[ext] || 'image/png', file.name);
        continue;
      }
      land({ label: file.name || 'File', thumb: null, made: false, picture: false, blob: file },
        async () => landedPath(await uploadClipboardFile(host, lane, file)));
    }
  }, [attachPicture, land, host, lane]);

  /** Paths on this Mac (a pasted path, the window's own drop): uploaded to the lane's host; a path already on the server
   *  is where the lane reads it, as the chat box takes one. */
  const attachPaths = useCallback((paths: readonly string[]) => {
    for (const path of paths) {
      if (path === '') continue;
      const picture = isImagePath(path);
      const item = { label: chatPathName(path), thumb: picture ? displayImageSrc(path) : null, made: false, picture, blob: null };
      if (isServerChatPath(path)) {
        land(item, async () => path);
        continue;
      }
      land(item, async () => landedPath(await uploadFile(host, lane, path)));
    }
  }, [land, host, lane]);

  const onPaste = useCallback((event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const data = event.clipboardData;
    const plan = planChatPaste(pasteFlavours(data));
     
    if (plan.kind === 'text' || plan.kind === 'mixed') return;
    if (plan.kind === 'empty') {
      hands.current.say({ sent: false, words: BOX_ATTACH_WORDS.empty });
      return;
    }
    event.preventDefault();
    if (plan.kind === 'paths') { attachPaths(plan.paths); return; }
    if (plan.kind === 'fileWithoutPath') { attachFiles(clipboardFiles(data)); return; }
    const image = clipboardImage(data);
    if (image === null) {
      hands.current.say({ sent: false, words: BOX_ATTACH_WORDS.withheld });
      return;
    }
    attachPicture(image.blob, image.mime, null);
  }, [attachPaths, attachFiles, attachPicture]);

  /* THE WINDOW'S OWN DROP (the packaged app): Mac paths, through the native registry under this box's own key. */
  const dropKey = `box-attach${useId()}`;
  const takePaths = useRef(attachPaths);
  takePaths.current = attachPaths;
  useEffect(() => registerDropSurface({
    key: dropKey,
    kind: 'paths',
    onOver: setLit,
    onPaths: (paths) => takePaths.current(paths),
  }), [dropKey]);

  /* THE BROWSER'S OWN DROP: files with their bytes; a folder is refused by its name. */
  const drop = {
    'data-drop-key': dropKey,
    onDragOver: (event: ReactDragEvent<HTMLElement>) => {
      if (!fileDrag(event.dataTransfer)) return;
      event.preventDefault();
      setLit(true);
    },
    onDragLeave: (event: ReactDragEvent<HTMLElement>) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setLit(false);
    },
    onDrop: (event: ReactDragEvent<HTMLElement>) => {
      if (!fileDrag(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      setLit(false);
      const { folders } = planDataDrop(event.dataTransfer);
      for (const name of folders) hands.current.say({ sent: false, words: BOX_ATTACH_WORDS.folder(name) });
      attachFiles(clipboardFiles(event.dataTransfer).filter((file) => !folders.includes(file.name)));
    },
  };

  const remove = useCallback((id: number) => {
    const gone = (boxes.get(key) ?? NONE).find((each) => each.id === id);
    change(key, (list) => list.filter((each) => each.id !== id));
    if (gone?.made) dropThumb(gone.thumb);
    hands.current.focus?.();
  }, [key]);

  const take = useCallback((hasWords: boolean): BoxSend | null => {
    const list = boxes.get(key) ?? NONE;
    if (list.some((each) => each.state === 'failed')) {
      hands.current.say({ sent: false, words: BOX_ATTACH_WORDS.failed });
      return null;
    }
    if (list.some((each) => each.state === 'landing')) {
      held.current = true;
      hands.current.say({ sent: true, words: BOX_ATTACH_WORDS.holding });
      return null;
    }
    if (!hasWords && list.length === 0) return null;
    /* THE BOX IS HIS AGAIN AT ONCE: the chips leave with the words, and come back with them if they did not go. */
    if (list.length > 0) change(key, () => NONE);
    const made: string[] = [];
    const images = list.filter((each) => each.picture).map((each) => {
      if (each.blob === null) return { src: each.thumb };
      const src = thumbUrl(each.blob);
      if (src !== null) made.push(src);
      return { src };
    });
    return {
      paths: list.flatMap((each) => (each.path === null ? [] : [each.path])),
      echo: images.length === 0 ? {} : { images, release: () => made.forEach(dropThumb) },
      settle: (sent) => {
        if (list.length === 0) return;
        if (sent) list.forEach((each) => { if (each.made) dropThumb(each.thumb); });
        else change(key, (now) => [...list, ...now]);
      },
    };
  }, [key]);

  /* A HELD SEND GOES THE MOMENT NOTHING IS LANDING: the box's own send, which takes what landed, or says why not. */
  useEffect(() => {
    if (!held.current || items.some((each) => each.state === 'landing')) return;
    held.current = false;
    hands.current.say(null);
    hands.current.send();
  }, [items]);

  return { items, onPaste, drop, lit, remove, take };
}
