

import { useCallback, useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { useStore } from '../../store/useStore';
import { projectHost } from '../../lib/lanes';
import { isTauri } from '../../lib/pty';
import { uploadFile } from '../../lib/upload';
import { throttleProgress } from '../../lib/uploadProgress';
import { pastedImageFailure, savePastedImageForLane } from '../../lib/pastedImage';
import { messageWithAttachments } from '../../lib/composer';
import { isImagePath, messageWithPastedImages } from '../../lib/pastedPill';
import { displayImageSrc } from '../../lib/images';
import type { CrewSendCarry } from '../../lib/crewSend';
import { paneTerminalTarget } from '../../types/estate';
import { passPane } from '../rail/PassBox';
import { clipboardFiles, uploadClipboardFile, type TrayItem } from '../composer/AttachmentTray';

/** The file dialog's title, the dock's own words. */
export const HER_PICK_TITLE = 'Upload to this lane';
/** THE DOCK'S OWN SENTENCES for a failed attach (ComposerDock `DOCK_FAILURE_COPY`: filePicker, uploadRefused and
 *  uploadTransport), stated here because the dock's module reaches this box through the lane chat, so this box may not
 *  reach back into it. */
export const HER_PICK_FAILED = 'SIMUX could not open the file picker. Try again.';
export const HER_UPLOAD_REFUSED = 'SIMUX could not upload this file. Try again.';
export const HER_UPLOAD_NO_SSH = 'SSH is not installed on this Mac, so the file could not be uploaded.';

/** The tile's sentence for an upload that did not land: the core's own words where it gave some, else the dock's. */
function uploadFailure(result: { kind: 'transportMissing' } | { kind: 'refused'; detail: string }): string {
  if (result.kind === 'transportMissing') return HER_UPLOAD_NO_SSH;
  return result.detail.trim() !== '' ? result.detail.trim() : HER_UPLOAD_REFUSED;
}

type State = 'uploading' | 'uploaded' | 'refused';

interface HerFile {
  id: number;
  name: string;
  localPath?: string;
  size?: number;
  image: boolean;
  state: State;
  remotePath: string | null;
  failure: string | null;
  sent?: number;
  total?: number;
}

interface HerPicture {
  id: number;
  name: string;
  /** The saved picture's path on her lane's host, empty while it is saved. */
  path: string;
  url: string | null;
  localPath?: string;
  size?: number;
  state: State;
  failure?: string;
}

/** Her lane, its host, and whether a picture pasted for it must be saved on its own machine (the dock's `pasteRemote`). */
function herRoute(agentId: string): { host: string; lane: string; remote: boolean } | null {
  const s = useStore.getState();
  for (const project of s.projects) {
    const agent = project.agents.find((a) => a.id === agentId);
    if (agent === undefined) continue;
    const pane = passPane(s.sessions, agentId);
    return { host: projectHost(project), lane: agent.workspace, remote: pane !== null && paneTerminalTarget(pane) !== 'mac' };
  }
  return null;
}

const MIME: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const mimeOf = (file: File): string => file.type || MIME[(file.name.split('.').pop() ?? '').toLowerCase()] || 'image/png';

function thumbUrl(blob: Blob): string | null {
  try {
    return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  }
}

function dropThumb(url: string | null): void {
  if (url !== null && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

export interface HerAttachments {
  /** The tray's tiles, oldest first. */
  items: TrayItem[];
  /** The count the hint line says: pictures, and other files. */
  images: number;
  files: number;
  /** The dialog is coming up: the door is busy and takes no second press. */
  picking: boolean;
  /** Something is still crossing to her host: the send waits, and its tile says so. */
  uploading: boolean;
  /** The press on Attach. */
  attach: () => void;
  /** A paste into her field: files on the clipboard become tiles; text pastes as text. */
  paste: (event: ClipboardEvent<HTMLElement>) => void;
  /** What a send carries for these words, or null when nothing is ready to go. */
  carry: (words: string) => CrewSendCarry | null;
  /** The send went: what it carried leaves the box. */
  sent: () => void;
}

export function useHerAttachments(agentId: string, focus: () => void, refuse: (line: string) => void): HerAttachments {
  const [files, setFiles] = useState<HerFile[]>([]);
  const [pictures, setPictures] = useState<HerPicture[]>([]);
  const [picking, setPicking] = useState(false);
  const serial = useRef(0);
  const blobs = useRef(new Map<number, File>());
  /* Thumbnails still owned by the box (a sent one is the queued list's, which lets it go). */
  const thumbs = useRef(new Set<string>());
  /* The tiles still in the box, so an answer for one he took away changes nothing. */
  const held = useRef(new Set<string>());
  useEffect(() => () => { thumbs.current.forEach((url) => dropThumb(url)); thumbs.current.clear(); }, []);

  const upload = useCallback((id: number, path: string) => {
    const route = herRoute(agentId);
    if (route === null) return;
    const progress = throttleProgress((sent, total) => {
      if (!held.current.has(`f${id}`)) return;
      setFiles((list) => list.map((f) => (f.id === id && f.state === 'uploading' ? { ...f, sent, total } : f)));
    });
    void uploadFile(route.host, route.lane, path, progress).then((result) => {
      if (!held.current.has(`f${id}`)) return;
      setFiles((list) => list.map((f) => (f.id !== id ? f : result.kind === 'uploaded'
        ? { ...f, state: 'uploaded', remotePath: result.remotePath, failure: null }
        : { ...f, state: 'refused', failure: uploadFailure(result) })));
    });
  }, [agentId]);

  const uploadPasted = useCallback((id: number, file: File) => {
    const route = herRoute(agentId);
    if (route === null) return;
    void uploadClipboardFile(route.host, route.lane, file).then((result) => {
      if (!held.current.has(`f${id}`)) return;
      setFiles((list) => list.map((f) => (f.id !== id ? f : result.kind === 'uploaded'
        ? { ...f, state: 'uploaded', remotePath: result.remotePath, failure: null }
        : { ...f, state: 'refused', failure: uploadFailure(result) })));
    });
  }, [agentId]);

  const savePicture = useCallback((id: number, file: File) => {
    const route = herRoute(agentId);
    if (route === null) return;
    void savePastedImageForLane(route.lane, file, mimeOf(file), new Date(), { host: route.remote ? route.host : '', remote: route.remote })
      .then((path) => {
        if (!held.current.has(`p${id}`)) return;
        setPictures((list) => list.map((p) => (p.id === id ? { ...p, path, state: 'uploaded', failure: undefined } : p)));
      })
      .catch((error: unknown) => {
        if (!held.current.has(`p${id}`)) return;
        const failure = pastedImageFailure(error);
        setPictures((list) => list.map((p) => (p.id === id ? { ...p, state: 'refused', failure } : p)));
      });
  }, [agentId]);

  const addPaths = useCallback((paths: readonly string[]) => {
    const route = herRoute(agentId);
    if (route === null) return;
    for (const path of paths) {
      if (path === '') continue;
      serial.current += 1;
      const id = serial.current;
      const name = path.split('/').pop() || path;
      /* A PICTURE HER LANE CAN OPEN WHERE IT STANDS is a picture already (the dock's rule): only on this Mac. */
      if (isImagePath(path) && !route.remote) {
        held.current.add(`p${id}`);
        setPictures((list) => [...list, { id, name, path, url: null, localPath: path, state: 'uploaded' }]);
        continue;
      }
      held.current.add(`f${id}`);
      setFiles((list) => [...list, { id, name, localPath: path, image: isImagePath(path), state: 'uploading', remotePath: null, failure: null }]);
      upload(id, path);
    }
  }, [agentId, upload]);

  const attach = useCallback(() => {
    if (picking || !isTauri()) return;
    setPicking(true);
    void (async () => {
      try {
        const picked = await openFileDialog({ multiple: true, title: HER_PICK_TITLE });
        const paths = (Array.isArray(picked) ? picked : picked ? [picked] : []).filter((p): p is string => typeof p === 'string');
        if (paths.length > 0) addPaths(paths);
      } catch {
        refuse(HER_PICK_FAILED);
      } finally {
        setPicking(false);
        focus();
      }
    })();
  }, [addPaths, focus, picking, refuse]);

  const paste = (event: ClipboardEvent<HTMLElement>): void => {
    const pasted = clipboardFiles(event.clipboardData);
    if (pasted.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    let count = pictures.length + files.filter((f) => f.image).length;
    for (const file of pasted) {
      serial.current += 1;
      const id = serial.current;
      blobs.current.set(id, file);
      if (file.type.startsWith('image/') || isImagePath(file.name ?? '')) {
        count += 1;
        const name = !file.name || /^image\.[^.]+$/i.test(file.name) ? `Screenshot ${count}` : file.name;
        const url = thumbUrl(file);
        if (url !== null) thumbs.current.add(url);
        held.current.add(`p${id}`);
        setPictures((list) => [...list, { id, name, path: '', url, size: file.size, state: 'uploading' }]);
        savePicture(id, file);
      } else {
        held.current.add(`f${id}`);
        setFiles((list) => [...list, { id, name: file.name, size: file.size, image: false, state: 'uploading', remotePath: null, failure: null }]);
        uploadPasted(id, file);
      }
    }
    focus();
  };

  const removePicture = (id: number): void => {
    held.current.delete(`p${id}`);
    setPictures((list) => {
      const url = list.find((p) => p.id === id)?.url ?? null;
      if (url !== null) { thumbs.current.delete(url); dropThumb(url); }
      return list.filter((p) => p.id !== id);
    });
  };
  const removeFile = (id: number): void => {
    held.current.delete(`f${id}`);
    setFiles((list) => list.filter((f) => f.id !== id));
  };
  const retryPicture = (id: number): (() => void) | undefined => {
    const file = blobs.current.get(id);
    if (file === undefined) return undefined;
    return () => {
      setPictures((list) => list.map((p) => (p.id === id ? { ...p, state: 'uploading', failure: undefined } : p)));
      savePicture(id, file);
    };
  };
  const retryFile = (item: HerFile): (() => void) | undefined => {
    const file = blobs.current.get(item.id);
    const path = item.localPath;
    if (file === undefined && path === undefined) return undefined;
    return () => {
      setFiles((list) => list.map((f) => (f.id === item.id ? { ...f, state: 'uploading', failure: null, sent: undefined, total: undefined } : f)));
      if (file !== undefined) uploadPasted(item.id, file);
      else upload(item.id, path!);
    };
  };

  const items: TrayItem[] = [
    ...pictures.map((p): TrayItem & { id: number } => ({
      id: p.id, key: `image-${p.id}`, name: p.name, image: true, pasted: true, size: p.size, state: p.state,
      failure: p.failure ?? null, src: p.url || (p.localPath ? displayImageSrc(p.localPath) : null),
      remove: () => removePicture(p.id), retry: retryPicture(p.id),
    })),
    ...files.map((f): TrayItem & { id: number } => ({
      id: f.id, key: `file-${f.id}`, name: f.name, image: f.image, size: f.size, state: f.state, failure: f.failure,
      sent: f.sent, total: f.total, localPath: f.localPath,
      src: f.image && f.localPath ? displayImageSrc(f.localPath) : null,
      remove: () => removeFile(f.id), retry: retryFile(f),
    })),
  ].sort((a, b) => a.id - b.id);

  const readyFiles = files.filter((f) => f.state === 'uploaded' && f.remotePath !== null);
  const readyPictures = pictures.filter((p) => p.state === 'uploaded' && p.path !== '');

  const carry = (words: string): CrewSendCarry | null => {
    if (readyFiles.length === 0 && readyPictures.length === 0) return null;
    const message = messageWithPastedImages(
      messageWithAttachments(words, readyFiles.map((f) => f.remotePath as string)),
      readyPictures.map((p) => p.path),
    );
    const sentThumbs = readyPictures.map((p) => p.url).filter((url): url is string => url !== null);
    return {
      message,
      images: [
        ...readyPictures.map((p) => ({ src: p.url || (p.localPath ? displayImageSrc(p.localPath) : null) })),
        ...readyFiles.filter((f) => f.image).map((f) => ({ src: f.localPath ? displayImageSrc(f.localPath) : null })),
      ],
      files: readyFiles.filter((f) => !f.image).length,
      release: () => sentThumbs.forEach((url) => dropThumb(url)),
    };
  };

  const sent = (): void => {
    const goneFiles = new Set(readyFiles.map((f) => f.id));
    const gonePictures = new Set(readyPictures.map((p) => p.id));
    /* A sent picture's thumbnail is the queued list's now: the message's release lets it go. */
    readyPictures.forEach((p) => { if (p.url !== null) thumbs.current.delete(p.url); });
    goneFiles.forEach((id) => held.current.delete(`f${id}`));
    gonePictures.forEach((id) => held.current.delete(`p${id}`));
    setFiles((list) => list.filter((f) => !goneFiles.has(f.id)));
    setPictures((list) => list.filter((p) => !gonePictures.has(p.id)));
  };

  return {
    items,
    images: items.filter((item) => item.image).length,
    files: items.filter((item) => !item.image).length,
    picking,
    uploading: files.some((f) => f.state === 'uploading') || pictures.some((p) => p.state === 'uploading'),
    attach,
    paste,
    carry,
    sent,
  };
}
