import { invoke } from '@tauri-apps/api/core';
import type { ReadableLocation } from '../types/estate';
import { displayImageSrc } from './images';

export type ThumbnailResult =
  | { kind: 'preparing' }
  | { kind: 'ready'; path: string; mime: 'image/png'; width: number; height: number; revision: string; hash: string }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'failed'; reason: string; retryable: boolean };

export function thumbnailKey(location: ReadableLocation, revision?: string, size = 480): string {
  return JSON.stringify([location.kind, location.kind === 'remote' ? location.host.trim() : '', location.path, revision, size]);
}

// Only in-flight results are shared. Reopening always stats the source again.
const pending = new Map<string, Promise<ThumbnailResult>>();
export function requestThumbnail(location: ReadableLocation, revision?: string, size = 480, force = false): Promise<ThumbnailResult> {
  const key = thumbnailKey(location, revision, size) + String(force);
  const held = pending.get(key);
  if (held) return held;
  const request = Promise.resolve().then(() => invoke<ThumbnailResult>('file_thumbnail', { location, size, knownRevision: revision ?? null, force }))
    .then(result => {
      if (result.kind === 'ready') thumbnailSrc(result);
      return result;
    })
    .catch((): ThumbnailResult => ({ kind: 'failed', reason: 'Preview service unavailable', retryable: true }))
    .finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
export function thumbnailSrc(result: Extract<ThumbnailResult, { kind: 'ready' }>): string {
  if (!/^\/[^\0]*\/thumbnails\/v1\/[a-f0-9]{64}\.png$/.test(result.path)
    || result.path.split('/').includes('..') || result.mime !== 'image/png'
    || result.width < 1 || result.height < 1 || result.width > 480 || result.height > 480) {
    throw new Error('Invalid preview cache entry');
  }
  return displayImageSrc(result.path);
}

// The viewport owns a bounded, cancellable queue; native code enforces the
// same per-host limit for callers outside this component.
type Job = { host: string; run: () => Promise<void> };
const queue: Job[] = [];
const active = new Map<string, number>();
function pump(): void {
  for (let index = 0; index < queue.length;) {
    const job = queue[index];
    if ((active.get(job.host) ?? 0) >= (job.host === 'local' ? 1 : 2)) { index++; continue; }
    queue.splice(index, 1);
    active.set(job.host, (active.get(job.host) ?? 0) + 1);
    void job.run().finally(() => {
      const count = (active.get(job.host) ?? 1) - 1;
      if (count) active.set(job.host, count); else active.delete(job.host);
      pump();
    });
  }
}
export function queueThumbnail(location: ReadableLocation, run: () => Promise<void>): (() => void) | null {
  if (queue.length >= 32) return null;
  const job = { host: location.kind === 'local' ? 'local' : `remote:${location.host.trim()}`, run };
  queue.push(job); pump();
  return () => { const at = queue.indexOf(job); if (at >= 0) queue.splice(at, 1); };
}
