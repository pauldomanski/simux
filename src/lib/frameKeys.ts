


/** Does this frame run no code: a sandbox attribute that does not grant scripts, or a page whose own policy runs none
 *  ({@link pageRunsNoScript}, marked `data-frame-scriptless` where SIMUX read the page)? An unsandboxed frame and a frame
 *  that allows scripts both answer no. */
export function frameIsSealed(frame: HTMLIFrameElement): boolean {
  if (frame.getAttribute('data-html-sandbox') === 'sealed') return true;
  if (frame.hasAttribute('data-frame-scriptless')) return true;
  const sandbox = frame.getAttribute('sandbox');
  if (sandbox === null) return false;
  return !sandbox.split(/\s+/).includes('allow-scripts');
}

/**
 * THE SURFACE THAT HOLDS A FRAME (silk build S11, 19 Oct 2026; the key table's rule, src/lib/keyMap.ts: "only the place
 * that owns the keyboard takes its keys"): the lane's sheet, a dialog or a note on the stage around it, when it can take
 * the keyboard. Measured before this (tests/keys, Chromium): a press inside a sealed page on the lane's sheet left the
 * keyboard on the page itself (nothing) once the frame gave it back. On its surface the keyboard stays with the place he
 * is looking at: Escape is the sheet's own (it goes back to the chat), and a character he types there is his typing to
 * the lane, as lib/oneBox designs it for the sheet.
 */
function surfaceOf(frame: HTMLIFrameElement): HTMLElement | null {
  const surface = frame.parentElement?.closest<HTMLElement>('[data-lane-sheet], [role="dialog"], [data-stage-note]') ?? null;
  return surface !== null && surface.hasAttribute('tabindex') && surface.isConnected ? surface : null;
}



let lastSealedFrame: HTMLIFrameElement | null = null;

/** The sealed frame the keyboard was taken from, while it is still in the document; none once it has left. */
export function rememberedSealedFrame(): HTMLIFrameElement | null {
  if (lastSealedFrame !== null && !lastSealedFrame.isConnected) lastSealedFrame = null;
  return lastSealedFrame;
}

let keysHeld = 0;

/** Hold the blur back (a copy in flight needs the frame to keep the keyboard). Returns the release, which is safe to
 *  call twice and does not itself move focus: the caller takes the keyboard back with {@link takeKeysBack}. */
export function holdFrameKeys(): () => void {
  keysHeld += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    keysHeld -= 1;
  };
}

/** Bring the keyboard back from a sealed frame that holds it, to the surface that holds the frame when there is one. True
 *  when it moved. */
export function takeKeysBack(doc: Document = document): boolean {
  const active = doc.activeElement;
  const view = doc.defaultView;
  if (!view || !(active instanceof view.HTMLIFrameElement) || !frameIsSealed(active)) return false;
  lastSealedFrame = active;
  const surface = surfaceOf(active);
  active.blur();
  if (surface !== null) surface.focus({ preventScroll: true });
  else if (doc.activeElement === active) {
    const host = active.closest<HTMLElement>('[tabindex]');
    if (host) host.focus({ preventScroll: true });
    else view.focus();
  }
  return doc.activeElement !== active;
}

/** The one message a page's forwarder posts to its parent. Fixed: nothing read from the page is ever in it. */
export const ESCAPE_TAG = 'simux:escape';



export const ESCAPE_FORWARDER = '<script data-simux-escape>(function(){addEventListener("keydown",function(e){'
  + 'if(e.key!=="Escape"||e.isComposing||e.repeat||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;'
  + 'setTimeout(function(){if(!e.defaultPrevented){try{parent.postMessage("simux:escape","*")}catch(_){}}},0)'
  + '});'
  + 'var t=null,sx=-1,sy=-1,g=0;'
  + 'function say(){t=null;var x=Math.round(scrollX),y=Math.round(scrollY);if(x===sx&&y===sy)return;sx=x;sy=y;g=Date.now();try{parent.postMessage("simux:place:"+x+","+y,"*")}catch(_){}}'
  + 'addEventListener("scroll",function(){if(t!==null)return;var w=g+250-Date.now();t=setTimeout(say,w>0?w:0)},{passive:true});'
  + 'addEventListener("message",function(e){if(e.source!==parent||typeof e.data!=="string")return;var m=/^simux:placeto:(\\d{1,8}),(\\d{1,8})$/.exec(e.data);if(!m)return;'
  + 'scrollTo({left:+m[1],top:+m[2],behavior:"instant"});sx=Math.round(scrollX);sy=Math.round(scrollY);try{parent.postMessage("simux:placed","*")}catch(_){}});'
  + '})();</script>';

/** The frame of this document whose window posted a message, or none: a message from anywhere else is never acted on. */
export function ownFrameOf(source: MessageEventSource | null, doc: Document = document): HTMLIFrameElement | null {
  if (source === null) return null;
  for (const frame of Array.from(doc.querySelectorAll('iframe'))) {
    if (frame.contentWindow !== null && frame.contentWindow === source) return frame;
  }
  return null;
}

/** ESCAPE'S WAY BACK, FOR A PRESS A FRAME FORWARDED: the keyboard out of the frame, then one Escape on this document's
 *  body, as if pressed here with the keyboard on nothing. */
export function escapeFromFrame(frame: HTMLIFrameElement, doc: Document = document): void {
  const view = doc.defaultView;
  if (!view || !doc.body) return;
  if (doc.activeElement === frame) {
    frame.blur();
    if (doc.activeElement === frame) view.focus();
  }
  doc.body.dispatchEvent(new view.KeyboardEvent('keydown', {
    key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true,
  }));
}

let stopArmed: (() => void) | null = null;

/** Two forwarded presses from one frame this close together are one press posted by two forwarders. A hand cannot press
 *  Escape twice this fast. */
export const FORWARD_TWIN_MS = 40;

/** Arm the listener for the life of the window. Idempotent. Returns the stop. */
export function armFrameKeys(win: Window = window): () => void {
  if (stopArmed) return stopArmed;
  if (typeof win === 'undefined') return () => undefined;
  let timer: number | null = null;
  const onBlur = (): void => {
    if (timer !== null) win.clearTimeout(timer);
    timer = win.setTimeout(() => {
      timer = null;
      if (keysHeld > 0) return;
      takeKeysBack(win.document);
    }, 0);
  };
  /* ONE PRESS, ONE ESCAPE: a page the media door serves carries its forwarder, and since 17 Nov 2026 every frame also
   * carries the native one (src-tauri/frame-escape.js), so one press inside a door page posts the tag twice in the same
   * moment. The second from the same frame within FORWARD_TWIN_MS is that same press. */
  const lastFrom = new WeakMap<HTMLIFrameElement, number>();
  const onMessage = (event: MessageEvent): void => {
    if (event.data !== ESCAPE_TAG) return;
    const frame = ownFrameOf(event.source, win.document);
    if (frame === null) return;
    const now = win.performance.now();
    const last = lastFrom.get(frame);
    lastFrom.set(frame, now);
    if (last !== undefined && now - last < FORWARD_TWIN_MS) return;
    escapeFromFrame(frame, win.document);
  };
  win.addEventListener('blur', onBlur);
  win.addEventListener('message', onMessage);
  stopArmed = () => {
    win.removeEventListener('blur', onBlur);
    win.removeEventListener('message', onMessage);
    if (timer !== null) win.clearTimeout(timer);
    timer = null;
    stopArmed = null;
  };
  return stopArmed;
}



export function pageRunsNoScript(html: string): boolean {
  if (typeof DOMParser !== 'function' || html.trim() === '') return false;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(html, 'text/html');
  } catch {
    return false;
  }
  for (const meta of Array.from(doc.querySelectorAll('meta[http-equiv]'))) {
    if ((meta.getAttribute('http-equiv') ?? '').trim().toLowerCase() !== 'content-security-policy') continue;
    const rules = new Map<string, string[]>();
    for (const part of (meta.getAttribute('content') ?? '').split(';')) {
      const words = part.trim().split(/\s+/).filter((word) => word !== '');
      const name = words[0]?.toLowerCase();
      if (name !== undefined && !rules.has(name)) rules.set(name, words.slice(1).map((word) => word.toLowerCase()));
    }
    const scripts = rules.get('script-src') ?? rules.get('default-src');
    if (scripts !== undefined && (scripts.length === 0 || (scripts.length === 1 && scripts[0] === "'none'"))) return true;
  }
  return false;
}
