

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
  node scripts/chat-paste-probe.mjs [options]

    --engine <chromium|webkit>   which engine to walk (default chromium)
    --no-build                   serve the existing dist/ as it stands
    --out <dir>                  where the readings go (default .scratch/chat-paste)
`);
  process.exit(0);
}
const ENGINE = value('engine', 'chromium');
const OUT = path.resolve(value('out', path.join(ROOT, '.scratch', 'chat-paste')));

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

/* ---------- the shapes, and what each one owes the operator ----------
 *
 * `want` is the outcome, not the implementation:
 *   attach  the box is empty and the paste became an attachment chip
 *   mixed   the words stay in the box AND the path it named became a chip
 *   eaten   the paste was consumed and raised no chip here, which is what a
 *           pasted picture does in a harness with no Mac temp directory
 *   insert  the paste is ordinary text and belongs in the box
 */
const HOME = '/Users/operator';
const TEMP = '/var/folders/qj/w_4t1q217vsf4lyc8k7j459c0000gn/T';
const NBSP = '\u00a0';
const ZWSP = '\u200b';

const SHAPES = [
  {
    id: 'a',
    name: 'a screenshot path with a trailing space and a newline',
    plain: `${TEMP}/clipboard-2026-08-25-144855-23D026BA.png \n`,
    want: 'attach',
  },
  {
    id: 'b',
    name: 'two screenshot paths, each with a trailing space',
    plain: `${TEMP}/clipboard-2026-08-25-144855-23D026BA.png \n`
      + `${TEMP}/clipboard-2026-08-25-144909-0E7ABCE2.png \n`,
    want: 'attach',
  },
  {
    id: 'c',
    name: "a single quoted path, the shape Claude Code's own chip copies",
    plain: `'${HOME}/Downloads/DMUX dashboard design work (1).zip'`,
    want: 'attach',
  },
  {
    id: 'd',
    name: 'an unquoted path with spaces in the file name',
    plain: `${HOME}/Downloads/Screen Recording 2026-08-25 at 15.57.16.mov`,
    want: 'attach',
  },
  {
    id: 'e',
    name: 'a percent encoded file URL on text/uri-list, no text/plain',
    uriList: 'file:///Users/operator/Downloads/Screen%20Recording%202026-08-25.mov',
    want: 'attach',
  },
  {
    id: 'f',
    name: 'text/plain and text/uri-list naming the same file',
    plain: `${HOME}/Downloads/shot.png`,
    uriList: 'file:///Users/operator/Downloads/shot.png',
    want: 'attach',
  },
  {
    id: 'g',
    name: 'the screenshot itself as an image/png file item, no text',
    files: [{ name: 'image.png', type: 'image/png' }],
    want: 'eaten',
  },
  {
    id: 'h',
    name: 'a file URL in text/plain',
    plain: 'file:///Users/operator/Downloads/shot.png',
    want: 'attach',
  },
  {
    id: 'i',
    name: 'a file URL with a trailing non breaking space and zero width space',
    plain: `file:///Users/operator/Downloads/shot.png${NBSP}${ZWSP}`,
    want: 'attach',
  },
  {
    /* A SERVER path on purpose. The mixed branch is quiet by design: a path
     * found inside prose is a guess, so one that cannot be read is dropped
     * rather than raising a card. This harness has no Mac to read a Mac path
     * on, and a server path needs none, so it is the shape that can prove the
     * law here. Shape (l) is the same sentence with a Mac path in it and
     * records what the missing Mac costs. */
    id: 'j',
    name: 'one absolute server path inside a sentence',
    plain: 'Please inspect /home/operator/reports/brief.md before answering.',
    want: 'mixed',
  },
  {
    id: 'l',
    name: 'a Mac path inside a sentence, with no Mac here to read it',
    plain: `Please inspect ${HOME}/Documents/brief.txt before answering.`,
    want: 'insert',
  },
  {
    id: 'k',
    name: 'ordinary words with no path in them',
    plain: 'Robin, thanks for the call this morning.',
    want: 'insert',
  },
];

/** A shape whose whole clipboard is text can be put on the REAL pasteboard and
 *  pasted with the real chord. Anything naming a file cannot. */
const overClipboard = (shape) => shape.plain !== undefined
  && shape.uriList === undefined && shape.files === undefined;

const seed = () => {
  const now = new Date().toISOString();
  localStorage.setItem('dmux.chat.dovetail.index', `${JSON.stringify({
    version: 1,
    threads: [{
      id: 'thr_PASTEPROBE000000000000000',
      projectId: 'dovetail',
      title: 'Paste probe thread',
      providerBinding: { provider: 'anthropic', model: 'claude-fable-5' },
      createdAt: now,
      updatedAt: now,
    }],
  })}\n`);
};

/** Arm the observer that records what the composer's own listener could see.
 *  Capture phase on the document, so it runs before React's root listener and
 *  never consumes anything. */
const observe = () => {
  window.__pasteSeen = [];
  document.addEventListener('paste', (e) => {
    const d = e.clipboardData;
    const named = {};
    for (const flavour of ['text/plain', 'text/uri-list']) {
      try { named[flavour] = d ? d.getData(flavour) : null; } catch (err) { named[flavour] = `THREW ${err}`; }
    }
    let types = [];
    let items = [];
    let files = [];
    try { types = d ? Array.from(d.types) : []; } catch { types = ['THREW']; }
    try { items = d ? Array.from(d.items).map((i) => `${i.kind}:${i.type}`) : []; } catch { items = ['THREW']; }
    try { files = d ? Array.from(d.files).map((f) => f.type) : []; } catch { files = ['THREW']; }
    window.__pasteSeen.push({ types, items, files, named });
  }, true);
};

/** Empty the box and take every chip off, so one shape cannot read another's. */
const clear = () => {
  for (const button of document.querySelectorAll('[data-attachment-remove]')) button.click();
  const el = document.querySelector('[data-chat-entry]');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, '');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  window.__pasteSeen = [];
};

const readBox = () => ({
  value: document.querySelector('[data-chat-entry]').value,
  chips: Array.from(document.querySelectorAll('[data-chat-attachment]')).map((n) => n.textContent),
  seen: window.__pasteSeen,
});

/** The shapes a page cannot put on its own clipboard: dispatched as a paste
 *  event the app cannot tell from the engine's, then the insert the engine
 *  would have performed is performed here so the frame reads the same way. */
const dispatchPaste = (shape) => {
  const el = document.querySelector('[data-chat-entry]');
  el.focus();
  const event = new Event('paste', { bubbles: true, cancelable: true });
  const text = shape.plain ?? '';
  const files = (shape.files ?? []).map((f) => new File(
    [new Uint8Array([0x89, 0x50, 0x4e, 0x47])], f.name, { type: f.type },
  ));
  Object.defineProperty(event, 'clipboardData', {
    value: {
      /* Empty on purpose: this is what WebKit hands the page. */
      types: [],
      items: [],
      files,
      getData: (kind) => {
        if (kind === 'text/plain') return text;
        if (kind === 'text/uri-list') return shape.uriList ?? '';
        return '';
      },
    },
  });
  el.dispatchEvent(event);
  if (!event.defaultPrevented && text) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, `${el.value}${text}`);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return event.defaultPrevented;
};

/** What one frame turned out to be.
 *
 *  `prevented` is only knowable on the synthesised road, and it is what tells
 *  a paste this app CONSUMED apart from one it ignored that had nothing to
 *  insert. Without it a picture paste reads the same either way, which is
 *  exactly the silence the round was opened on. */
function outcomeOf(reading, shape, prevented) {
  const kept = reading.value.length > 0;
  const chipped = reading.chips.length > 0;
  if (!kept && chipped) return 'attach';
  if (kept && chipped) return 'mixed';
  if (!kept && !chipped) return prevented ? 'eaten' : 'nothing';
  return 'insert';
}

async function walk(context, url, surface, frames) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  /* ONE SHOT CLEAR plus the chat door preference, the same pair the entry probe
   * needed on 2026-09-10: the clear used to run on every document and wipe the
   * seed the reload was meant to apply, and F2 hid the door by default so the
   * click below timed out. See scripts/lib/chat-door-seed.mjs. */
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
  await page.evaluate(seedChatDoorShown);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(250);
  await page.locator('[data-workspace-door]').first().click({ timeout: 6000 });
  if (surface === 'detached') await page.locator('[data-chat-detach]').click({ timeout: 6000 });
  await page.waitForSelector('[data-chat-entry]', { timeout: 8000 });
  await page.evaluate(observe);

  for (const shape of SHAPES) {
    await page.evaluate(clear);
    await page.waitForTimeout(80);
    const road = overClipboard(shape) ? 'clipboard' : 'synthesised';
    /* On the clipboard road the engine performs the insert itself, so whether
     * the event was cancelled is read off the box: nothing left in it over a
     * clipboard that carried text is a paste this app took. */
    let prevented = road === 'clipboard' ? undefined : false;
    if (road === 'clipboard') {
      const copied = await page.evaluate((text) => {
        const box = document.createElement('textarea');
        box.value = text;
        document.body.appendChild(box);
        box.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        box.remove();
        return ok;
      }, shape.plain);
      if (!copied) throw new Error(`shape ${shape.id}: this engine would not take the clipboard`);
      await page.locator('[data-chat-entry]').click();
      await page.keyboard.press('Control+V');
    } else {
      prevented = await page.evaluate(dispatchPaste, shape);
    }
    await page.waitForTimeout(350);
    const reading = await page.evaluate(readBox);
    if (road === 'clipboard') prevented = reading.value.length === 0 && (shape.plain ?? '') !== '';
    const got = outcomeOf(reading, shape, prevented);
    frames.push({
      surface, id: shape.id, name: shape.name, road, want: shape.want, got, prevented,
      value: reading.value, chips: reading.chips, seen: reading.seen,
    });
    const mark = got === shape.want ? '  ok ' : 'FAULT';
    console.log(`  ${mark} (${shape.id}) ${road.padEnd(11)} want ${shape.want.padEnd(7)} got ${got.padEnd(7)} ${shape.name}`);
    if (got !== shape.want) {
      console.log(`        box: ${JSON.stringify(reading.value)}`);
      console.log(`        chips: ${JSON.stringify(reading.chips)}`);
    }
  }

  /* The engine's own answer about a paste event, printed once per surface
   * because it is the reading the whole reader is built around. */
  const sample = frames.filter((f) => f.surface === surface && f.road === 'clipboard' && f.seen.length > 0);
  if (sample.length > 0) {
    const s = sample[0].seen[0];
    console.log(`  the paste event on ${ENGINE}: types [${s.types.join(', ')}], `
      + `items [${s.items.join(', ')}], getData('text/plain') ${JSON.stringify(s.named['text/plain'])}`);
  }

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
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: 'reduce',
  ...(ENGINE === 'chromium' ? { permissions: ['clipboard-read', 'clipboard-write'] } : {}),
});

const frames = [];
const errors = [];
for (const surface of ['attached', 'detached']) {
  console.log(`\n${surface} composer, ${ENGINE}`);
  errors.push(...await walk(context, server.url, surface, frames));
}

await context.close();
await browser.close();
await server.close();

const bad = frames.filter((f) => f.got !== f.want);
writeFileSync(path.join(OUT, 'readings.json'), `${JSON.stringify({
  engine: ENGINE, at: new Date().toISOString(), pageErrors: errors, frames,
}, null, 2)}\n`);

console.log(`\n${frames.length} frames across two surfaces in ${ENGINE}, `
  + `${((Date.now() - started) / 1000).toFixed(1)}s`);
console.log(`readings: ${path.join(OUT, 'readings.json')}`);
if (errors.length) console.log(`page errors: ${errors.length}\n  ${errors.slice(0, 3).join('\n  ')}`);
if (bad.length === 0) {
  console.log('every shape a Mac copier writes reached the attachment road, and only prose stayed prose');
  process.exit(errors.length ? 1 : 0);
}
console.log(`\n${bad.length} shapes did not do what they owe:`);
for (const f of bad) console.log(`  ${f.surface} (${f.id}) want ${f.want}, got ${f.got}: ${f.name}`);
process.exit(1);
