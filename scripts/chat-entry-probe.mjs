

import { seedChatDoorShown } from './lib/chat-door-seed.mjs';

import { createReadStream, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { chromium, webkit } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const value = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
if (flag('help')) {
  console.log(`
  node scripts/chat-entry-probe.mjs [options]

    --engine <chromium|webkit>   which engine to walk (default chromium)
    --no-build                   serve the existing dist/ as it stands
    --keep-frames                keep the screenshots on a green run too
    --out <dir>                  where frames and readings go
                                 (default .scratch/chat-entry)
`);
  process.exit(0);
}
const ENGINE = value('engine', 'chromium');
const OUT = path.resolve(value('out', path.join(ROOT, '.scratch', 'chat-entry')));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

async function serve(root) {
  if (!existsSync(path.join(root, 'index.html'))) {
    throw new Error(`no built app at ${root}. Drop --no-build.`);
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    const info = await stat(file).catch(() => null);
    if (!info || info.isDirectory()) file = path.join(root, 'index.html');
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((r) => server.close(r)) };
}

/* ---------- what one frame of the box says about itself ---------- */

/** Read entirely off the live element, in the box's own coordinates.
 *
 *  The caret's line is derived from the draft and the selection rather than
 *  from a measured caret: a mirror laid out beside the box is a second
 *  opinion about layout and not the box's own, and the walk below keeps every
 *  line short enough that the engine's wrap and the draft's newlines agree,
 *  which `wrapAgrees` states rather than assumes. */
const READ = () => {
  const el = document.querySelector('[data-chat-entry]');
  if (!el) return { missing: true };
  const cs = getComputedStyle(el);
  const px = (v) => Number.parseFloat(v) || 0;
  const line = px(cs.lineHeight);
  const padTop = px(cs.paddingTop);
  const padBottom = px(cs.paddingBottom);
  const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
  const cap = px(cs.maxHeight);
  const lines = el.value.split('\n');
  const caretLine = el.value.slice(0, el.selectionEnd ?? 0).split('\n').length - 1;
  const lineTop = (n) => padTop + n * line;
  const inView = (n) => lineTop(n) >= el.scrollTop - 0.51
    && lineTop(n) + line <= el.scrollTop + el.clientHeight + 0.51;
  const room = Math.max(0, el.scrollHeight - el.clientHeight);
  const part = el.scrollTop % line;
  /* THE DRAFT'S OWN HEIGHT, which `scrollHeight` cannot answer: it never
   * reports less than the box, so a box standing taller than its draft looks
   * exactly like a box that fits. This lays the same string out in the same
   * face at the same wrap width in a throwaway block, which is a second
   * opinion about the CONTENT only. Where the box is honestly sized the two
   * agree, and the walk prints both. */
  const mirror = document.createElement('div');
  mirror.style.cssText = 'position:absolute;visibility:hidden;left:-9999px;top:0;'
    + 'padding:0;border:0;margin:0;';
  for (const prop of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing',
    'wordSpacing', 'lineHeight', 'whiteSpace', 'overflowWrap', 'wordBreak', 'tabSize', 'textIndent']) {
    mirror.style[prop] = cs[prop];
  }
  mirror.style.width = `${el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight)}px`;
  /* A zero width space closes the string so a draft ending in a newline still
   * counts the empty line it ends on: a block drops a trailing forced break,
   * and a character after it cannot be dropped. */
  mirror.textContent = `${el.value}\u200b`;
  document.body.appendChild(mirror);
  const neededLines = Math.max(1, Math.round(mirror.getBoundingClientRect().height / line));
  mirror.remove();
  return {
    value: el.value,
    width: Math.round(el.clientWidth),
    styleHeight: el.style.height,
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
    scrollTop: el.scrollTop,
    selectionStart: el.selectionStart,
    selectionEnd: el.selectionEnd,
    lineHeight: line,
    fontFamily: cs.fontFamily,
    whiteSpace: cs.whiteSpace,
    /* Line boxes the content needs at this width, line boxes the box can
     * show, and the cap in the same unit, all off the element. */
    contentLines: Math.round((el.scrollHeight - padTop - padBottom) / line),
    neededLines,
    shownLines: Math.round((el.clientHeight - padTop - padBottom) / line),
    capLines: Math.round((cap - padTop - padBottom - border) / line),
    caretLine,
    caretLineInView: inView(caretLine),
    linesInView: lines.map((_, i) => i).filter(inView),
    room,
    offsetLegal: el.scrollTop >= -0.02 && el.scrollTop <= room + 0.02,
    offsetWhole: part < 0.52 || part > line - 0.52 || el.scrollTop >= room - 0.52,
    wrapAgrees: Math.abs(el.scrollHeight - (lines.length * line + padTop + padBottom)) < 1.51,
    /* Anything the engine hit tests above the box at the caret's own line. */
    over: document.elementsFromPoint(
      el.getBoundingClientRect().left + px(cs.borderLeftWidth) + px(cs.paddingLeft) + 4,
      el.getBoundingClientRect().top + px(cs.borderTopWidth) + lineTop(caretLine) - el.scrollTop + line / 2,
    ).slice(0, 1).map((n) => `${n.tagName.toLowerCase()}[${Object.keys(n.dataset).join(',')}]`)[0] ?? '',
  };
};

/** Everything wrong with one frame, as sentences. */
function faultsIn(r) {
  if (r.missing) return ['the composer was not on the page'];
  const out = [];
  const owed = Math.min(r.neededLines, r.capLines);
  if (r.shownLines < owed) {
    out.push(`the box shows ${r.shownLines} line boxes and its draft needs ${r.neededLines}: `
      + `${owed - r.shownLines} of the lines he typed are off its bottom edge`);
  }
  

  const ENTRY_ROWS_REST = 1;
  const owedTall = Math.min(Math.max(r.neededLines, ENTRY_ROWS_REST), r.capLines);
  if (r.shownLines > owedTall) {
    out.push(`the box stands ${r.shownLines} line boxes tall over ${r.neededLines} of draft: `
      + `${r.shownLines - owedTall} empty line boxes past the resting floor of ${ENTRY_ROWS_REST}`);
  }
  if (r.wrapAgrees && !r.caretLineInView) {
    out.push(`the caret is on line ${r.caretLine + 1} and the box shows lines `
      + `${r.linesInView.map((i) => i + 1).join(', ') || 'none'}`);
  }
  if (!r.offsetLegal) {
    out.push(`the offset is ${r.scrollTop} and the range ends at ${r.room}`);
  }
  if (!r.offsetWhole) {
    out.push(`the offset ${r.scrollTop} is not a whole line box, so a part line stands at each edge`);
  }
  if (r.over && !r.over.startsWith('textarea')) {
    out.push(`${r.over} is hit tested above the box at the caret`);
  }
  return out;
}

/* ---------- the walk ---------- */

const seed = () => {
  const now = new Date().toISOString();
  const threadId = 'thr_ENTRYPROBE00000000000000';
  localStorage.setItem('dmux.chat.dovetail.index', `${JSON.stringify({
    version: 1,
    threads: [{
      id: threadId,
      projectId: 'dovetail',
      title: 'Entry probe thread',
      providerBinding: { provider: 'anthropic', model: 'claude-fable-5' },
      createdAt: now,
      updatedAt: now,
    }],
  })}\n`);
};

const PASTE = 'pasted line one\n\npasted line three';

async function walk(context, url, surface, frames) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  /* THE CLEAR IS ONE SHOT NOW, AND IT HAD TO BECOME ONE.
   *
   * It used to run on EVERY document, so the `evaluate(seed)` below was wiped by
   * the very `reload` that was meant to apply it: this probe has been seeding a
   * chat index into a store the next line emptied. sessionStorage survives a
   * reload and localStorage.clear() does not touch it, so it is the sentinel
   * that lets the first load start clean and every load after it keep what the
   * probe put there. Found 2026-09-10, chasing a door click that timed out. */
  await page.addInitScript(() => {
    try {
      if (sessionStorage.getItem('dmux.probe.cleared')) return;
      localStorage.clear();
      sessionStorage.setItem('dmux.probe.cleared', '1');
    } catch { /* denied costs nothing */ }
  });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  await page.evaluate(seed);
  /* THE DOOR IS HIDDEN BY DEFAULT SINCE F2, and it is turned on HERE rather than
   * in an init script, because the estate reader refuses a blob whose projects
   * carry no agent: a preference only estate is discarded whole and never
   * reaches its chatDoor line. This merges into the estate the app has just
   * written for itself. See scripts/lib/chat-door-seed.mjs. */
  await page.evaluate(seedChatDoorShown);
  await page.reload({ waitUntil: 'load' });

  await page.waitForTimeout(250);
  await page.locator('[data-workspace-door]').first().click({ timeout: 6000 });
  if (surface === 'detached') await page.locator('[data-chat-detach]').click({ timeout: 6000 });
  await page.waitForSelector('[data-chat-entry]', { timeout: 8000 });
  await page.waitForTimeout(250);

  const snap = async (label) => {
    const reading = await page.evaluate(READ);
    const faults = faultsIn(reading);
    const file = `${surface}-${String(frames.length).padStart(2, '0')}-${label.replace(/[^a-z0-9]+/gi, '-')}.png`;
    const rect = await page.locator('[data-chat-entry]').boundingBox().catch(() => null);
    if (rect) {
      await page.screenshot({
        path: path.join(OUT, file),
        clip: {
          x: Math.max(0, rect.x - 24), y: Math.max(0, rect.y - 24),
          width: rect.width + 48, height: rect.height + 48,
        },
      }).catch(() => {});
    }
    frames.push({ surface, label, file, faults, ...reading });
    console.log(`  ${faults.length ? 'FAULT' : '  ok '} ${label.padEnd(32)}`
      + ` shows ${String(reading.shownLines).padStart(2)}L of ${String(reading.neededLines).padStart(2)}L`
      + ` at ${String(reading.width).padStart(4)}px, offset ${String(reading.scrollTop).padStart(3)}/${reading.room},`
      + ` caret line ${reading.caretLine + 1}`);
    for (const f of faults) console.log(`        ${f}`);
    return reading;
  };

  await page.locator('[data-chat-entry]').click();
  await snap('the empty box');
  await page.keyboard.type('The first sentence he typed.', { delay: 0 });
  await snap('one typed line');
  await page.keyboard.press('Shift+Enter');
  await snap('one Shift Enter');
  await page.keyboard.type('and a second line here', { delay: 0 });
  await snap('a second typed line');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');
  await snap('two Shift Enters running');
  await page.keyboard.type('after two breaks', { delay: 0 });
  await snap('typed under the blank line');

  /* The paste, by the clipboard road where the engine offers one, and by the
   * bulk insertion the engine performs for a paste where it does not. */
  const before = await page.evaluate(() => document.querySelector('[data-chat-entry]').value);
  const copied = await page.evaluate((text) => {
    const box = document.createElement('textarea');
    box.value = text;
    document.body.appendChild(box);
    box.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    box.remove();
    return ok;
  }, PASTE);
  await page.locator('[data-chat-entry]').click();
  await page.evaluate(() => {
    const el = document.querySelector('[data-chat-entry]');
    el.setSelectionRange(el.value.length, el.value.length);
  });
  if (copied) {
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(150);
  }
  if (await page.evaluate(() => document.querySelector('[data-chat-entry]').value) === before) {
    await page.keyboard.insertText(PASTE);
    await page.waitForTimeout(150);
  }
  await snap('a three line paste');
  await page.keyboard.type(' tail', { delay: 0 });
  await snap('typed after the paste');

  /* Past the cap, which is the only place an offset exists at all. */
  await page.evaluate(() => {
    const el = document.querySelector('[data-chat-entry]');
    el.focus();
    el.setSelectionRange(0, el.value.length);
  });
  await page.keyboard.press('Backspace');
  for (let n = 1; n <= 9; n += 1) {
    await page.keyboard.type(`line ${n} of the long draft`, { delay: 0 });
    if (n < 9) await page.keyboard.press('Shift+Enter');
  }
  await snap('nine lines, caret at the end');
  await page.keyboard.type(' more', { delay: 0 });
  await snap('typed at the end past the cap');
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowUp');
  await page.keyboard.type('EDIT', { delay: 0 });
  await snap('typed in the middle of the draft');
  await page.keyboard.press('Shift+Enter');
  await snap('a Shift Enter in the middle');
  await page.evaluate(() => {
    const el = document.querySelector('[data-chat-entry]');
    el.focus();
    el.setSelectionRange(0, 0);
  });
  await page.keyboard.type('TOP', { delay: 0 });
  await snap('typed at the top of the draft');

  /* THE WIDTH HE DID NOT TYPE. A standing draft, and the window moves under
   * it: this is the frame the 2026-08-25 round was opened on, and it needs no
   * keystroke at all. */
  await page.evaluate(() => {
    const el = document.querySelector('[data-chat-entry]');
    el.focus();
    el.setSelectionRange(0, el.value.length);
  });
  await page.keyboard.press('Backspace');
  await page.keyboard.type('Robin, thanks for the call this morning. I have put the three things you '
    + 'asked for into one note and it is attached below, with the pricing on the second page.',
  { delay: 0 });
  await snap('a wrapped draft in a wide window');
  await page.setViewportSize({ width: 820, height: 900 });
  await page.waitForTimeout(350);
  await snap('the same draft, window narrowed');
  /* One keystroke here is what leaves the box tall for the wide window it is
   * about to go back to, which is the empty line boxes under his text. */
  await page.locator('[data-chat-entry]').click();
  await page.keyboard.type(' Operator', { delay: 0 });
  await snap('typed once while narrow');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(350);
  await snap('the same draft, window widened again');

  await page.close();
  return errors;
}

/* ---------- run ---------- */

const started = Date.now();
if (!flag('no-build')) {
  const build = spawnSync('npx', ['vite', 'build'], { cwd: ROOT, encoding: 'utf-8' });
  if (build.status !== 0) {
    console.error(build.stderr || build.stdout);
    process.exit(2);
  }
}
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const server = await serve(DIST);
let browser;
try {
  const kind = ENGINE === 'webkit' ? webkit : chromium;
  const exe = ENGINE === 'webkit' ? process.env.DMUX_WEBKIT_EXE : null;
  browser = await kind.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });
} catch (err) {
  await server.close();
  console.error(`\ncould not launch ${ENGINE}: ${err.message}`);
  console.error(`run \`npx playwright install ${ENGINE}\` and try again\n`);
  process.exit(2);
}
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

const frames = [];
const errors = [];
for (const surface of ['attached', 'detached']) {
  console.log(`\n${surface} composer, ${ENGINE}`);
  errors.push(...await walk(context, server.url, surface, frames));
}

await context.close();
await browser.close();
await server.close();

const bad = frames.filter((f) => f.faults.length > 0);
writeFileSync(path.join(OUT, 'readings.json'), `${JSON.stringify({
  engine: ENGINE, at: new Date().toISOString(), pageErrors: errors, frames,
}, null, 2)}\n`);

console.log(`\n${frames.length} frames across two surfaces in ${ENGINE}, `
  + `${((Date.now() - started) / 1000).toFixed(1)}s`);
if (errors.length) console.log(`page errors: ${errors.length}\n  ${errors.slice(0, 3).join('\n  ')}`);
if (bad.length === 0) {
  console.log('every frame shows the whole draft, the caret line and a whole line offset');
  if (!flag('keep-frames')) rmSync(OUT, { recursive: true, force: true });
  else console.log(`frames: ${OUT}`);
  process.exit(errors.length ? 1 : 0);
}
console.log(`\n${bad.length} frames hid the draft or the caret:`);
for (const f of bad) console.log(`  ${f.surface} / ${f.label}\n    ${f.faults.join('\n    ')}\n    ${path.join(OUT, f.file)}`);
process.exit(1);
