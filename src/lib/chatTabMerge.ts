export interface ChatTabSnapshot {
  projectId: string;
  threadId: string | null;
  drafts: Record<string, string>;
}

export interface ChatTabGroup {
  ownerProjectId: string;
  projectIds: string[];
  activeId: string;
}

export interface PhysicalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ChatTabSplitPlan =
  | { kind: 'move-adopted'; moving: string; staying: string[] }
  | { kind: 'move-owner'; moving: string; staying: string[]; replacementOwner: string };

export function openChatTabGroup(ownerProjectId: string, projectIds: string[]): ChatTabGroup {
  const unique = [...new Set(projectIds.filter(Boolean))];
  const tabs = unique.includes(ownerProjectId) ? unique : [ownerProjectId, ...unique];
  return { ownerProjectId, projectIds: tabs, activeId: tabs[0] };
}

export function adoptChatTab(group: ChatTabGroup, projectId: string): ChatTabGroup {
  if (group.projectIds.includes(projectId)) return { ...group, activeId: projectId };
  return {
    ...group,
    projectIds: [...group.projectIds, projectId],
    activeId: projectId,
  };
}

export function removeChatTab(group: ChatTabGroup, projectId: string): ChatTabGroup | null {
  const remaining = group.projectIds.filter((id) => id !== projectId);
  if (remaining.length === 0) return null;
  return {
    ...group,
    projectIds: remaining,
    activeId: group.activeId === projectId ? remaining[0] : group.activeId,
  };
}

export function canAcceptChatTab(
  sourceWindow: string,
  sourceTabCount: number,
  projectId: string,
  targetWindow: string,
  targetProjectIds: string[],
): boolean {
  return sourceWindow !== targetWindow
    && sourceTabCount === 1
    && !targetProjectIds.includes(projectId);
}

export function pointInPhysicalRect(
  point: { x: number; y: number },
  rect: PhysicalRect,
): boolean {
  return point.x >= rect.x
    && point.y >= rect.y
    && point.x < rect.x + rect.width
    && point.y < rect.y + rect.height;
}

export function movedFarEnough(
  from: { x: number; y: number },
  to: { x: number; y: number },
  threshold = 8,
): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= threshold;
}

export function planChatTabSplit(group: ChatTabGroup, projectId: string): ChatTabSplitPlan | null {
  if (group.projectIds.length < 2 || !group.projectIds.includes(projectId)) return null;
  const staying = group.projectIds.filter((id) => id !== projectId);
  if (projectId !== group.ownerProjectId) {
    return { kind: 'move-adopted', moving: projectId, staying };
  }
  return {
    kind: 'move-owner',
    moving: projectId,
    staying,
    replacementOwner: staying[0],
  };
}
