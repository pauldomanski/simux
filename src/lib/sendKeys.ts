

export interface SendKeyEvent {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  /** A React keyboard event carries the browser's own event here. */
  nativeEvent?: { isComposing?: boolean };
}

export function isSendKey(event: SendKeyEvent): boolean {
  if (event.key !== 'Enter') return false;
  if (event.shiftKey === true || event.altKey === true) return false;
  if (event.isComposing === true || event.nativeEvent?.isComposing === true || event.keyCode === 229) return false;
  return true;
}



export function isSendAndCloseKey(event: SendKeyEvent): boolean {
  return isSendKey(event) && (event.metaKey === true || event.ctrlKey === true);
}
