import { isTauri } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import type { ChatTabSnapshot } from './chatTabMerge';

export const DETACHED_TAB_EVENT = 'dmux://detached-chat-tabs';
export const DETACHED_GROUP_QUERY = 'dmux-chat-group';
export const DETACHED_GROUP_BOOT_QUERY = 'dmux-chat-group-boot';

export type DetachedChatTabEvent =
  | {
    kind: 'group-state';
    windowLabel: string;
    projectIds: string[];
    activeId: string;
  }
  | {
    kind: 'drag-hover';
    dragId: string;
    sourceWindow: string;
    sourceTabCount: number;
    projectId: string;
    projectName: string;
    x: number;
    y: number;
  }
  | {
    kind: 'drag-accept';
    dragId: string;
    sourceWindow: string;
    targetWindow: string;
    accepted: boolean;
  }
  | {
    kind: 'merge-request';
    dragId: string;
    sourceWindow: string;
    targetWindow: string;
    snapshot: ChatTabSnapshot;
  }
  | {
    kind: 'merge-ack';
    dragId: string;
    sourceWindow: string;
    targetWindow: string;
    projectId: string;
  }
  | { kind: 'group-activate'; targetWindow: string; projectId: string }
  | { kind: 'group-close'; targetWindow: string; projectId: string }
  | { kind: 'group-ready'; targetWindow: string; bootId: string }
  | {
    kind: 'group-bootstrap';
    targetWindow: string;
    bootId: string;
    snapshots: ChatTabSnapshot[];
    activeId: string;
  }
  | { kind: 'group-bootstrapped'; targetWindow: string; bootId: string };

const readers = new Set<(event: DetachedChatTabEvent) => void>();
const groupWindowByProject = new Map<string, string>();
const readyWithoutBridge = Promise.resolve();
let bridgeReady: Promise<void> | null = null;
let bridgeUnlisten: (() => void) | null = null;
let bridgeGeneration = 0;

function recordGroup(event: Extract<DetachedChatTabEvent, { kind: 'group-state' }>): void {
  for (const [projectId, label] of groupWindowByProject) {
    if (label === event.windowLabel && !event.projectIds.includes(projectId)) {
      groupWindowByProject.delete(projectId);
    }
  }
  event.projectIds.forEach((projectId) => groupWindowByProject.set(projectId, event.windowLabel));
}

function deliver(event: DetachedChatTabEvent): void {
  if (event.kind === 'group-state') recordGroup(event);
  readers.forEach((read) => read(event));
}

export function ensureDetachedChatTabBridge(): Promise<void> {
  if (!isTauri()) return readyWithoutBridge;
  if (bridgeReady) return bridgeReady;
  const generation = ++bridgeGeneration;
  const stale = bridgeUnlisten;
  bridgeUnlisten = null;
  stale?.();
  const ready = listen<DetachedChatTabEvent>(DETACHED_TAB_EVENT, ({ payload }) => {
    deliver(payload);
  }).then((unlisten) => {
    if (generation !== bridgeGeneration) {
      unlisten();
      return;
    }
    bridgeUnlisten?.();
    bridgeUnlisten = unlisten;
  });
  bridgeReady = ready;
  void ready.catch(() => {
    if (bridgeReady === ready) bridgeReady = null;
  });
  return ready;
}

export function startDetachedChatTabBridge(): void {
  void ensureDetachedChatTabBridge().catch(() => undefined);
}

export function stopDetachedChatTabBridge(): void {
  bridgeGeneration += 1;
  bridgeReady = null;
  const unlisten = bridgeUnlisten;
  bridgeUnlisten = null;
  unlisten?.();
}

export async function onDetachedChatTabEvent(
  read: (event: DetachedChatTabEvent) => void,
): Promise<() => void> {
  readers.add(read);
  try {
    await ensureDetachedChatTabBridge();
  } catch (error) {
    readers.delete(read);
    throw error;
  }
  return () => { readers.delete(read); };
}

export async function publishDetachedChatTabEvent(event: DetachedChatTabEvent): Promise<void> {
  if (!isTauri()) {
    deliver(event);
    return;
  }
  await ensureDetachedChatTabBridge();
  await emit(DETACHED_TAB_EVENT, event);
}

export function detachedGroupWindowFor(projectId: string): string | null {
  return groupWindowByProject.get(projectId) ?? null;
}

export function detachedGroupProjectsFromSearch(search: string, ownerProjectId: string): string[] {
  const encoded = new URLSearchParams(search).get(DETACHED_GROUP_QUERY) ?? '';
  const ids = encoded.split(',').map((id) => id.trim()).filter(Boolean);
  return [...new Set(ids.includes(ownerProjectId) ? ids : [ownerProjectId, ...ids])];
}

export function detachedGroupBootFromSearch(search: string): string | null {
  return new URLSearchParams(search).get(DETACHED_GROUP_BOOT_QUERY)?.trim() || null;
}
