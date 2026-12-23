import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { appLocalDataDir, join } from '@tauri-apps/api/path';
import { BaseDirectory, mkdir, remove, stat, writeFile } from '@tauri-apps/plugin-fs';
import { blobBytes, MAX_PASTED_IMAGE_BYTES } from '../../lib/pastedImage';
import { uploadFile, type Upload } from '../../lib/upload';
import { uploadPercent, uploadProgressWords } from '../../lib/uploadProgress';
import { useTip } from '../../lib/tips';
import { SERVER_BUSY_LINE, wireFaultLine } from '../../lib/wireFault';
import css from './ComposerDock.module.css';

export interface TrayItem {
  key: string;
  name: string;
  image: boolean;
  src?: string | null;
  localPath?: string;
  size?: number;
  state: 'uploading' | 'uploaded' | 'refused';
  failure?: string | null;
  /** Bytes taken so far and the file's size, once the upload reports them. */
  sent?: number;
  total?: number;
  pasted?: boolean;
  remove: () => void;
  /** Runs the same save or upload again for a refused item; absent when nothing can be retried. */
  retry?: () => void;
}

export function attachmentSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes.toFixed(1)} B`;
}

/** A clipboard File has bytes but no native path. Stage it for the existing
 * upload_file transport, then remove the private staging directory. */
export async function uploadClipboardFile(host: string, lane: string, file: File): Promise<Upload> {
  if (file.size > MAX_PASTED_IMAGE_BYTES) {
    return { kind: 'refused', detail: 'Clipboard file exceeds the 12 MB paste limit. Use Upload for larger files.' };
  }
  const directory = `composer-uploads/${crypto.randomUUID()}`;
  const name = file.name.split(/[\\/]/).pop()?.replace(/[\x00-\x1f]/g, '_') || 'attachment';
  const relative = `${directory}/${name === '.' || name === '..' ? 'attachment' : name}`;
  let created = false;
  try {
    await mkdir(directory, { baseDir: BaseDirectory.AppLocalData, recursive: true });
    created = true;
    await writeFile(relative, await blobBytes(file), { baseDir: BaseDirectory.AppLocalData });
    return await uploadFile(host, lane, await join(await appLocalDataDir(), relative));
  } catch (error) {
    return { kind: 'refused', detail: error instanceof Error ? error.message : String(error) };
  } finally {
    if (created) await remove(directory, { baseDir: BaseDirectory.AppLocalData, recursive: true }).catch(() => undefined);
  }
}

export function clipboardFiles(data: DataTransfer | null): File[] {
  const files = Array.from(data?.files ?? []);
  return files.length ? files : Array.from(data?.items ?? []).filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile()).filter((file): file is File => file !== null);
}



export function refusalReason(failure: string | null | undefined): string {
  const text = failure ?? '';
  /* THE SERVER WAS BUSY (ask f881ef, 12 Nov): the core's gate words, raw or already made plain, read as the one busy
   * line, never the gate's own text and never "the upload failed". Nothing was sent, so a try again is safe. */
  if (text === SERVER_BUSY_LINE || wireFaultLine(text)) return SERVER_BUSY_LINE;
  if (/could not resolve|connection refused|no route to host|network is unreachable|host is down|connect to host|connection closed|connection reset|broken pipe|kex_exchange/i.test(text)) {
    return 'the machine did not answer';
  }
  if (/nothing moved for/i.test(text)) return 'the upload stalled';
  if (/timed out after/i.test(text)) return 'the connection was too slow';
  if (/permission denied|host key verification/i.test(text)) return 'the machine refused the sign in';
  if (/paste limit|MiB max|too large/i.test(text)) return 'the file is too large';
  if (/no space left|disk is full|not enough for this file/i.test(text)) return 'there is no space to save it';
  if (/did not arrive whole/i.test(text)) return 'the file arrived incomplete';
  if (/ssh is not installed/i.test(text)) return 'SSH is missing on this Mac';
  return 'the upload failed';
}

function Tile({ item, open }: { item: TrayItem; open: (item: TrayItem, ratio: number, meta: string) => void }) {
  const tip = useTip();
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [size, setSize] = useState(item.size);
  useEffect(() => {
    let live = true;
    if (item.size === undefined && item.localPath) {
      void stat(item.localPath).then((info) => { if (live) setSize(info.size); }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [item.localPath, item.size]);
  const meta = [dimensions ? `${dimensions.width}×${dimensions.height}` : '',
    size === undefined ? '' : attachmentSize(size)].filter(Boolean).join(' · ');
  

  const uploading = item.state === 'uploading';
  const refused = item.state === 'refused';
  

  const percent = uploading ? uploadPercent(item.sent, item.total) : null;
  const progress = percent === null ? '' : uploadProgressWords(item.sent!, item.total!);
  

  const detail = refused ? [item.name, meta, (item.failure && (wireFaultLine(item.failure) ?? item.failure)) || 'NOT SENT']
    .filter(Boolean).join(' · ')
    : [item.name, progress, meta, item.state === 'uploaded' ? 'ON HOST' : ''].filter(Boolean).join(' · ');
  return <div className={css.attachmentItem} data-attachment-item="" data-state={item.state}
    data-pasted-pill={item.pasted ? '' : undefined} data-tip={tip(detail)}>
    {item.image ? <button type="button" className={css.attachmentImage}
      aria-label={`Preview ${item.name}`} disabled={!item.src}
      onClick={() => open(item, dimensions ? dimensions.width / dimensions.height : 1, meta)}>
      {item.src ? <img src={item.src} alt={item.name} onLoad={(event) => {
        const image = event.currentTarget;
        if (image.naturalWidth && image.naturalHeight) setDimensions({ width: image.naturalWidth, height: image.naturalHeight });
      }} /> : null}
    </button> : <div className={css.attachmentFile}>
      <span className={css.attachmentExtension}>{item.name.includes('.') ? item.name.split('.').pop()!.slice(0, 4).toUpperCase() : 'FILE'}</span>
    </div>}
    {uploading && percent === null && <span className={css.attachmentPending} role="status" data-attachment-pending=""
      aria-label={item.image ? 'Uploading image' : 'Uploading file'}>
      <span className={css.doorSpinner} aria-hidden="true" />
    </span>}
    {percent !== null && <span className={css.attachmentProgress} role="progressbar" data-attachment-progress=""
      aria-label={item.image ? 'Uploading image' : 'Uploading file'}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span className={css.attachmentProgressFill} style={{ width: `${percent}%` }} />
    </span>}
    {refused && <span className={css.attachmentFailDot} data-attachment-fail-dot="" aria-hidden="true" />}
    <button type="button" className={css.attachmentRemove} data-tip={tip('Remove')}
      aria-label={`Remove ${item.name}`} onClick={item.remove}>×</button>
  </div>;
}

const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
/** The one plain line for every tile that did not upload, e.g. "Two pictures did not upload." */
export function failedLine(refused: TrayItem[]): string {
  const n = refused.length;
  const noun = refused.every((item) => item.image) ? 'picture' : refused.every((item) => !item.image) ? 'file' : 'item';
  return `${n < COUNT_WORDS.length ? COUNT_WORDS[n] : String(n)} ${noun}${n === 1 ? '' : 's'} did not upload.`;
}

export function AttachmentTray({ items, restoreFocus }: { items: TrayItem[]; restoreFocus: () => void }) {
  const [preview, setPreview] = useState<{ item: TrayItem; ratio: number; meta: string } | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const focus = useRef(restoreFocus);
  focus.current = restoreFocus;
  const failed = items.filter((item) => item.state === 'refused');
  const visible = preview && items.some((item) => item.key === preview.item.key) ? preview : null;
  useEffect(() => {
    if (!visible) return;
    dialog.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopImmediatePropagation(); setPreview(null);
    };
    window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('keydown', escape, true); focus.current(); };
  }, [visible]);
  return <>
    {items.length > 0 && <div className={css.attachmentTray} data-attachment-tray="">
      <div className={css.attachmentRow}>
        {items.map((item) => <Tile key={item.key} item={item} open={(item, ratio, meta) => setPreview({ item, ratio, meta })} />)}
      </div>
      {failed.length > 0 && <div className={css.attachmentFailed} data-attachment-failed-line="" role="status">
        <span>{failedLine(failed)}</span>
        {failed.some((item) => item.retry) && <button type="button" className={css.attachmentFailedKey} data-attachment-retry=""
          onClick={() => failed.forEach((item) => item.retry?.())}>Try again</button>}
        <button type="button" className={css.attachmentFailedKey} data-attachment-remove-failed=""
          onClick={() => failed.forEach((item) => item.remove())}>Remove them</button>
      </div>}
    </div>}
    {visible && createPortal(<div ref={dialog} className={css.attachmentLightbox} role="dialog" aria-modal="true"
      aria-label={`Preview ${visible.item.name}`} tabIndex={-1} onClick={() => setPreview(null)}
      onKeyDown={(event) => {
        if (event.key === 'Tab') event.preventDefault();
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setPreview(null); }
      }}>
      <img src={visible.item.src!} alt={visible.item.name}
        style={{ width: `min(100%, calc((100vh - 120px) * ${visible.ratio}))`, aspectRatio: visible.ratio }} />
      <span>{[visible.item.name, visible.meta, 'esc'].filter(Boolean).join(' · ')}</span>
    </div>, document.body)}
  </>;
}
