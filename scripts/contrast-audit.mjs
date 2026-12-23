#!/usr/bin/env node
/* The contrast build gate.
 *
 *   node scripts/contrast-audit.mjs [--url <url>] [--no-build] [--allow-missing]
 *                                   [--json <path>] [--limit <n>]
 *
 * Builds the app, serves `dist` on an ephemeral port, drives it through every
 * state in both registers, and measures every piece of text against the
 * background it ACTUALLY sits on. Exits non-zero when text under 14px measures
 * below 4.5:1. The same floor applies to text at every size.
 *
 * IT ALSO GATES THE STAGE GEOMETRY (ship seventy seven's broken terminal).
 * The surface host and the detached chat root are two row grids for the
 * attention banner, and the banner renders NOTHING while no lane is asking, so
 * an unpinned surface auto places into the empty `auto` row and collapses to
 * its content height with the `1fr` row empty under it. No other gate can see
 * that: jsdom has no layout and the contrast walk measures ink. So before the
 * contrast walk, `auditStageGeometry` opens four scenes (main and detached,
 * quiet and asking) and proves the boxes: the track has a height at all, a
 * quiet surface fills that whole track, the dock's bottom edge sits on the
 * host's bottom edge, and an asking banner PUSHES the surface down so the two
 * heights sum to the track.
 *
 * Why it is done this way, in the order the decisions matter:
 *
 * 1. It composites. Almost nothing in DMUX sits on the colour it declares: a
 *    pane is `rgba(21,18,16,.72)` over a ruled grid over the stage, a palette
 *    row is a tint over a panel over a `rgba(10,8,7,.6)` scrim. The walker
 *    climbs every ancestor collecting background-color, gradient background
 *    images and `opacity` groups, then flattens the stack to one opaque colour.
 *    Reading the nearest background-color instead gives a number that is wrong
 *    in the flattering direction, which is the failure mode a gate exists to
 *    prevent.
 * 2. It drives the app. A pass that never opened the palette proves nothing
 *    about the palette, so each state is opened and VERIFIED by a marker before
 *    anything is measured. A state that will not open is reported as
 *    unaudited and fails the run; silence there would read as a pass.
 * 3. It shares one implementation of the maths with the unit tests: the audit
 *    bundles `src/lib/contrast.ts` into the page rather than reimplementing
 *    parsing or compositing here. `tests/contrast.test.ts` pins that maths
 *    against the two traps the handoff documents.
 *
 * Known limits, stated rather than hidden:
 *  - A gradient background image is treated as its strongest stop at full
 *    coverage. For the 32px ruled grids that means "assume the text pixel lands
 *    on a line": conservative, and the only static answer.
 *  - `url()` background images are invisible to it. Text over a photograph is
 *    not measurable this way and DMUX has none; avatar plates carry no text.
 *  - It measures the composited colours, not sub-pixel antialiasing.
 *  - It cannot see inside the terminal. xterm.js paints to a canvas, and the
 *    colours there come from the ITheme mapping and from the shell itself,
 *    neither of which is DOM text. The chrome around the terminal is what this
 *    gate covers.
 *  - The geometry scenes run in Chromium only, like the rest of the audit. The
 *    defect they gate is pure CSS grid placement and engine independent; the
 *    server's WebKit runs only through fragile symlinks and must not become a
 *    standing dependency of the build gate.
 *  - The detached scene stands the detached chat root by faking the Tauri
 *    window label in the browser harness. It proves the grid; it cannot prove
 *    anything about a real native child window.
 */

import { spawn } from 'node:child_process';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { build as esbuild } from 'esbuild';
import { chromium } from 'playwright';



import { seedChatDoorShown } from './lib/chat-door-seed.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

/* ---------- arguments ---------- */

function parseArgs(argv) {
  const args = { url: null, build: true, allowMissing: false, json: null, limit: 20, dist: DIST };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--url') args.url = argv[++i];
    else if (a === '--dist') { args.dist = path.resolve(argv[++i]); args.build = false; }
    else if (a === '--no-build') args.build = false;
    else if (a === '--allow-missing') args.allowMissing = true;
    else if (a === '--json') args.json = argv[++i];
    else if (a === '--limit') args.limit = Number(argv[++i]) || 20;
    else if (a === '--help' || a === '-h') { printUsage(); process.exit(0); }
    else { console.error(`unknown argument: ${a}`); printUsage(); process.exit(2); }
  }
  // `--allow-missing` is also settable from the environment so a CI job can
  // relax it in one place while the app is still being assembled.
  if (process.env.DMUX_AUDIT_ALLOW_MISSING === '1') args.allowMissing = true;
  return args;
}

function printUsage() {
  console.log(`
  contrast-audit: DMUX's text contrast build gate

    --url <url>       audit an already-running server (skips build and serve)
    --dist <path>     serve a build from somewhere else (implies --no-build)
    --no-build        serve the existing dist/ without rebuilding
    --allow-missing   report unopenable states as warnings instead of failing
    --json <path>     write the full per-node result set
    --limit <n>       rows in the offenders table (default 20)
`);
}

/* ---------- build + serve ---------- */

function run(cmd, cmdArgs) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} ${cmdArgs.join(' ')} exited ${code}`))));
  });
}

async function buildApp() {
  const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(vite)) throw new Error('vite is not installed. Run `npm install` first.');
  // `vite build` only, not `npm run build`: the audit measures pixels, and a
  // type error is the typechecker's failure to report, not this gate's.
  await run(process.execPath, [vite, 'build']);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

async function serve(root) {
  if (!existsSync(path.join(root, 'index.html'))) {
    throw new Error(`no built app at ${root}. Drop --no-build, or point --url at a running server.`);
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      const info = await stat(file).catch(() => null);
      if (!info || info.isDirectory()) file = path.join(root, 'index.html');
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      createReadStream(file).pipe(res);
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((r) => server.close(r)) };
}

/* ---------- the colour maths, bundled into the page ---------- */

async function bundleContrast(format, globalName) {
  const out = await esbuild({
    entryPoints: [path.join(ROOT, 'src', 'lib', 'contrast.ts')],
    bundle: true,
    format,
    globalName,
    write: false,
    target: 'es2022',
    logLevel: 'silent',
  });
  return out.outputFiles[0].text;
}

/** The maths as a script tag for the page. */
function contrastBundle() {
  return bundleContrast('iife', '__dmuxContrast');
}

/** The same module in this process, so the thresholds the report prints are the
 *  ones the gate enforces rather than a second copy that can drift. */
async function contrastModule() {
  const code = await bundleContrast('esm');
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

/* ---------- the states the audit must see ---------- */

const REGISTERS = [
  { id: 'ink', button: 'INK', attr: 'ink' },
  { id: 'paper', button: 'PAPER', attr: 'paper' },
];

/* ---- PR F: the task surfaces ----
 *
 * One seeded task per dress family, written through the same localStorage
 * home the file layer honestly uses in a browser, so the surface renders
 * them through its own services exactly as a restart would. Between them
 * they cover every state word, every mark tone, the waiting sentence, the
 * review sentence, a result line, the press and the disabled press.
 */
const seedTasks = () => {
  const now = new Date().toISOString();
  const older = new Date(Date.now() - 6 * 60 * 1000).toISOString();
  const task = (id, status, over) => ({
    id, projectId: 'dovetail', status,
    title: over.title, instructions: over.instructions,
    createdAt: older, updatedAt: now,
    ...(over.assignedAgentId ? { assignedAgentId: over.assignedAgentId } : {}),
    ...(over.resultSummary ? { resultSummary: over.resultSummary } : {}),
    createdFromThreadId: 'thr_AUDITTASKS000000000000000',
  });
  const tasks = [
    task('tsk_AUDITQUEUED0000000000000', 'queued', {
      title: 'Implement task persistence',
      instructions: 'index.json plus events jsonl, atomic writes, recovery test',
      assignedAgentId: 'sample-bbc5e66',
    }),
    task('tsk_AUDITSENT00000000000000', 'dispatched', {
      title: 'Read the lane back',
      instructions: 'Report progress with the marker the packet names.',
      assignedAgentId: 'sample-e04eb29',
    }),
    task('tsk_AUDITRUNNING000000000000', 'running', {
      title: 'Wire the acknowledgment reader',
      instructions: 'Anchor the marker at the start of a line.',
      assignedAgentId: 'sample-4b5e57f',
    }),
    task('tsk_AUDITREVIEW0000000000000', 'review', {
      title: 'Sweep the round logs',
      instructions: 'Read what the predecessor left before landing anything.',
      assignedAgentId: 'sample-c5a62ce',
    }),
    task('tsk_AUDITDONE00000000000000', 'completed', {
      title: 'Land the contrast state',
      instructions: 'Measure the new dress in both registers.',
      assignedAgentId: 'sample-bbc5e66',
      resultSummary: 'scripts/contrast-audit.mjs, commit 4f2b91c',
    }),
    task('tsk_AUDITFAILED0000000000000', 'failed', {
      title: 'Hand a packet to a shell',
      instructions: 'This one could not be handed anywhere.',
    }),
  ];
  localStorage.setItem('dmux.tasks.dovetail.index', `${JSON.stringify({ version: 1, tasks })}\n`);
  const evt = (taskId, n, type, payload, source) => JSON.stringify({
    id: `evt_AUDIT${taskId.slice(4, 12)}${n}`, taskId, projectId: 'dovetail', at: older, type, source, payload,
  });
  for (const t of tasks) {
    const lines = [evt(t.id, 1, 'created', { origin: 'human', objective: t.title, instructions: t.instructions, acceptanceCriteria: ['the gate is green', 'no state is skipped'] }, 'human')];
    if (t.status !== 'queued') {
      lines.push(evt(t.id, 2, 'dispatch_started', { phase: 'sending', pressedFrom: 'task-card' }, 'human'));
      if (t.status !== 'failed') {
        lines.push(evt(t.id, 3, 'dispatch_started', { phase: 'delivered', transport: 'Claude Code lane', receipt: 'every write landed on lane pty-1' }, 'runtime'));
      } else {
        lines.push(evt(t.id, 3, 'failed', { phase: 'dispatch', detail: 'A Shell seat runs no agent that can read a task packet.' }, 'runtime'));
      }
    }
    if (t.status === 'running' || t.status === 'review' || t.status === 'completed') {
      lines.push(evt(t.id, 4, 'dispatch_acknowledged', { raw: 'ack' }, 'agent'));
    }
    if (t.status === 'review') lines.push(evt(t.id, 5, 'completed', { accepted: false, detail: 'all finished' }, 'agent'));
    if (t.status === 'completed') lines.push(evt(t.id, 5, 'completed', { detail: t.resultSummary }, 'agent'));
    localStorage.setItem(`dmux.tasks.dovetail.events.${t.id}`, `${lines.join('\n')}\n`);
  }
  const acts = tasks.map((t, i) => JSON.stringify({
    id: `act_AUDIT${i}`, projectId: 'dovetail', at: older,
    source: { kind: 'task', taskId: t.id }, type: `task.${t.status}`,
    summary: `${t.title}: the project recorded this move.`,
  }));
  localStorage.setItem('dmux.activity.dovetail.events', `${acts.join('\n')}\n`);
};

const openTasks = async (page) => {
  await page.locator('[data-project-head]').first().click({ button: 'right', timeout: 4000 });
  await clickButton(page, /^Open tasks$/);
};

/* THE PAGE THE HTML READER STATES OPEN: a real artifact, with its own fonts,
 * its own table rules and its own two colours, so the pane chrome is measured
 * around a document that looks like the ones the estate's seats deliver. It is
 * seeded as a delivered BODY rather than read off a disk, because the audit
 * runs in a browser with no filesystem and a reader over a refusal would prove
 * nothing about the reader. */
const AUDIT_PAGE = "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<title>Day list, day 31</title>\n<style>\n  :root { --ink:#1c1714; --paper:#f7f1e6; --clay:#9b513a; --rule:#d8cbb6; }\n  * { box-sizing: border-box; }\n  body { margin:0; padding:40px 44px 64px; background:var(--paper); color:var(--ink);\n         font:16px/1.6 \"Iowan Old Style\", Georgia, serif; }\n  h1 { margin:0 0 4px; font-size:30px; letter-spacing:-0.01em; }\n  .eyebrow { font:600 11px/1 ui-monospace, monospace; letter-spacing:.18em;\n             text-transform:uppercase; color:var(--clay); margin-bottom:14px; }\n  table { width:100%; border-collapse:collapse; margin-top:26px; font-size:15px; }\n  th { text-align:left; font:600 10px/1 ui-monospace, monospace; letter-spacing:.16em;\n       text-transform:uppercase; color:#6f6357; padding:0 12px 8px 0;\n       border-bottom:2px solid var(--clay); }\n  td { padding:11px 12px 11px 0; border-bottom:1px solid var(--rule); vertical-align:top; }\n  td.t { font:600 13px/1.4 ui-monospace, monospace; color:var(--clay); white-space:nowrap; }\n  .note { margin-top:30px; padding:16px 18px; background:#efe6d6;\n          border-left:3px solid var(--clay); font-size:14px; }\n</style>\n</head>\n<body>\n  <div class=\"eyebrow\">Acme &middot; v03</div>\n  <h1>Day list, day 31</h1>\n  <p>Cut 09:5x this morning. The monday Day Board carries the same six rows.</p>\n  <table>\n    <thead><tr><th>Time</th><th>Move</th><th>Who</th></tr></thead>\n    <tbody>\n      <tr><td class=\"t\">10:15</td><td>Sam, with the Harbor question leading</td><td>Operator</td></tr>\n      <tr><td class=\"t\">11:00</td><td>The log scrub</td><td>System</td></tr>\n      <tr><td class=\"t\">12:30</td><td>The finance shred</td><td>System</td></tr>\n      <tr><td class=\"t\">14:00</td><td>Jordan send</td><td>Sales</td></tr>\n      <tr><td class=\"t\">14:30</td><td>Morgan send</td><td>Sales</td></tr>\n      <tr><td class=\"t\">open</td><td>Alex opens his seat at his own pace</td><td>Alex</td></tr>\n    </tbody>\n  </table>\n  <div class=\"note\">The Harbor lay of the land is the one word still waiting on you.</div>\n</body>\n</html>\n";

/* THE SAME PAGE WITH ONE SCRIPT IN IT, for the sealed reading. The script is
 * never run: the frame's sandbox withholds it and the app's content policy
 * withholds it again. What it produces is the one extra phrase the bar draws. */
const AUDIT_PAGE_CODE = AUDIT_PAGE.replace(
  '</body>',
  '  <script>document.title = "ran";</script>\n</body>',
);

/* `marker` is the copy that proves the state is on screen. Every string here is
 * verbatim from the handoff, so it is as stable as the design is. */


const seedAsks = (asks) => async (page) => {
  await page.evaluate((rows) => {
    localStorage.setItem('dmux.attention.harness', JSON.stringify(rows));
  }, asks);
  await page.waitForSelector('[data-attention-banner]', { timeout: 8000 });
};

/* ---- THE BAND ON A LANE, WHICH IS THE ONE STATE THIS HARNESS COULD NOT REACH ----
 *
 * THE HOLE (independent read of `effort/rungs-are-real`, 2026-08-26): "the
 * 27-state audit has no state that renders an ultracode lane, and the passing
 * audit measured zero ULTRACODE samples." The band's ULTRACODE word is the
 * whole object of that round and it shipped past this gate unmeasured, because
 * a browser has no PTY: `spawnPty` rejects, no pane ever takes a pty id, the
 * veil store is never published to, and the dock band draws its honest
 * absences instead of a lane.
 *
 * SO THE HARNESS DECLARES A FRAME, exactly as it already declares presence
 * (`HARNESS_LANES`) and waiting lanes (`ATTENTION_HARNESS_KEY`), and on the
 * same terms: the fixture is on the harness side of `isTauri()`, it can never
 * run in the shipped app, and it is a FIXTURE rather than a receipt. What it
 * seeds is one chrome scan, the same shape TerminalPane publishes: the lane's
 * own statusline row, verbatim from the live captures the unit tests use, plus
 * the label the TUI writes on its opening rule. Everything downstream of that
 * is the app's own: `statuslineRead` parses the row, `composedEffort` composes
 * the reading, and StatusStrip decides the word and its dress. Nothing here
 * reaches into React and nothing here writes the caption.
 *
 * THE ROW SAYS `x-hi` AND THE RULE SAYS `ultracode`, which is the real pair
 * and not a shortcut: a lane on ultracode relays the RESOLVED level, so the
 * row can only ever say x-hi, and the word exists on the rule alone. A fixture
 * that put `ultracode` on the row would draw the caption off a frame no lane
 * has ever printed.
 */
const seedChrome = (frame) => async (page) => {
  await page.evaluate((f) => {
    localStorage.setItem('dmux.chrome.harness', JSON.stringify(f));
  }, frame);
  /* The COMPOSED reading is what this waits on, not the text: the attribute is
   * written from the same value the caption is drawn from, so a state that
   * opened on some other ULTRACODE on the page could not pass. */
  await page.waitForSelector('[data-dock-effort="ultracode"]', { timeout: 8000 });
};



const seedPillsWait = () => async (page) => {
  await page.evaluate(() => {
    localStorage.setItem('dmux.intel.harness', 'hold');
  });
  await page.waitForSelector('[data-pills="loading"]', { timeout: 8000 });
};

/** The system lane's row as the estate prints it, taken from the live capture
 *  tests/dockEffort.test.tsx measures against, with the model segment on the
 *  level ultracode resolves to. */
const ULTRACODE_ROW = '👤 claude-gamma · user@example.com │ 🤖 Fable 5 x-hi │ '
  + '🧠 CTX ▓▓▓▓▓▓░░ 84% │ 🔋 5H ▓▓▓▓░░░░ 50% ⏳ 4h6m │ '
  + '🔋 7D ▓▓░░░░░░ 34% ƒ ━─── 25% ⏳ Fri 1:00pm';

/* THE ASK NOTE THE INBOX STATE DRAWS: every kind the grammar has, in the
 * estate writer's own front matter (askform.render_note over
 * ~/dmux-round-logs/ask-notes/every-kind.ask.json, byte for byte), so the
 * gate measures the recommended words, the section caption, the skip, the
 * scale's end words, the two doors and the note under them, every one of
 * them text. The first round's three shape note is a subset of this one. */
const ASK_NOTE = [
  "---",
  "lane: dmux",
  "asked: 2026-08-26T05:00Z",
  "type: ask",
  "question: Before I change the inbox",
  "ask:",
  "  title: Before I change the inbox",
  "  intro: Seven calls; skip whatever you don't care about and I'll decide.",
  "  on_send: I build what you picked and decide the rest.",
  "  on_decide: I decide every call my way and show you the result.",
  "  questions:",
  "    - id: surface",
  "      section: Where",
  "      text: Which surface are we changing?",
  "      kind: multi",
  "      other: true",
  "      options:",
  "        - label: The terminal flow",
  "          gloss: console, seats, dock",
  "        - label: The detached chat window",
  "          gloss: tabs, splits, rail",
  "          recommended: true",
  "        - label: The estate rail",
  "          gloss: inspector",
  "    - id: bothering",
  "      section: Where",
  "      text: What's actually bothering you about it?",
  "      help: The complaint underneath the change.",
  "      kind: single",
  "      other: true",
  "      options:",
  "        - label: I can't find the thing I need fast enough",
  "          gloss: the finding is the work",
  "        - label: It's noisy",
  "          gloss: too many marks competing",
  "          recommended: true",
  "        - label: It works but it's slow to operate",
  "          gloss: every step costs a press",
  "    - id: how far",
  "      section: How",
  "      text: How far should I go?",
  "      kind: segment",
  "      other: true",
  "      preselect: true",
  "      options:",
  "        - label: Targeted fix",
  "          recommended: true",
  "        - label: Rework one region",
  "        - label: New direction",
  "    - id: ship",
  "      section: How",
  "      text: Ship it tonight?",
  "      kind: yesno",
  "      other: true",
  "      options:",
  "        - label: Yes",
  "          recommended: true",
  "        - label: No",
  "    - id: polish",
  "      section: How",
  "      text: How much polish before you see it?",
  "      kind: scale",
  "      other: true",
  "      low: Rough is fine",
  "      high: Finished",
  "      options:",
  "        - label: 1",
  "        - label: 2",
  "        - label: 3",
  "        - label: 4",
  "          recommended: true",
  "        - label: 5",
  "    - id: name",
  "      section: Words",
  "      text: What do we call the pane?",
  "      kind: text",
  "      lines: one",
  "      placeholder: One or two words",
  "    - id: brief",
  "      section: Words",
  "      text: Anything else I should know first?",
  "      kind: text",
  "      lines: many",
  /* A ROUND OF MEDIA, so the tile's caption, its quiet reading, its verdict
     pill and the words a tile says when the picture cannot be reached are all
     measured on the grounds this card paints, in both registers. Two tiles is
     enough: the grid's third column is the same drawing again. */
  "    - id: round",
  "      section: Words",
  "      text: Which of these two frames goes out?",
  "      kind: gallery",
  "      items:",
  "        - id: pan",
  "          media: /home/operator/studio-work/creatives/brand-x-south-africa/frames/f07-take1.png",
  "          sha256: 106c093bb399c40ae6e1e9d7df98b8b311a0781b2fd2d545d2af2d31da84f7b9",
  "          w: 1080",
  "          h: 1350",
  "          kind: image",
  "          thumb_sha256: d46a30a545ab1e4b41fb1e66439d1237852e3c61f3bbf11ebea30f40e450d7b9",
  "          alt: A man crouched on a mirror flat salt pan at dusk, the shoe huge in front",
  "        - id: cloud",
  "          media: /home/operator/studio-work/creatives/brand-x-south-africa/frames/f09-take1.png",
  "          sha256: 1cc7aa79a2f0d1a00b1419e8fdd179ee42d4455fc0805c31c6fb3c321a5bee7a",
  "          w: 1080",
  "          h: 1350",
  "          kind: image",
  "          thumb_sha256: be0b0d397bfc09031472b63b747e81ed6498956670161ee1f8591b81209ac5a7",
  "          alt: A man crouched on the promenade in a river of cloud, Table Mountain behind",
  "---",
  "Answer what you care about and skip the rest.",
  "",
].join('\n');

const ASK_ROW = {
  lane: 'dmux',
  file: '20260826T0500Z-every-kind.md',
  asked: '2026-08-26T05:00Z',
  question: 'Before I change the inbox',
  body: ASK_NOTE,
};



const TYPE_NOTES = ['statement', 'bullets', 'qa', 'decision', 'decision-doors', 'reading', 'list'];

/** One inbox row for a fixture, built the way the core's listing builds one:
 *  the question slot carries `question:`, or the first delivers `label:` for a
 *  delivery, or the note's lead sentence. */
function typeRow(type) {
  const body = readFileSync(path.join(ROOT, 'tests', 'fixtures', 'answers', `${type}.md`), 'utf8');
  const field = (key) => {
    const m = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(body);
    return m ? m[1].trim() : '';
  };
  const label = /^\s*-?\s*label:\s*(.+)$/m.exec(body);
  const lead = body.split(/^---$/m).slice(2).join('---')
    .split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
  return {
    lane: field('lane') || 'dmux',
    file: `20260826T0900Z-${type}.md`,
    asked: field('asked') || field('delivered'),
    question: field('question') || (label ? label[1].trim() : '') || lead,
    body,
  };
}

/** Seed one typed note and unfold it. A note whose question line reads as an
 *  order to a lane is a REPORT, which the pane keeps behind its own drawer, so
 *  the drawer is opened when the list came up empty. */
function openType(type) {
  return async (page) => {
    await page.evaluate((rows) => {
      localStorage.setItem('dmux.answers.harness', rows);
    }, JSON.stringify([typeRow(type)]));
    await page.locator('[data-inbox-mail]').click({ timeout: 4000 });
    await page.locator('[data-inbox-all]').click({ timeout: 4000 });
    /* WAIT FOR THE LIST BEFORE ASKING WHAT IS IN IT. The fixture arrives on the
       harness's own one second tick, so a count read the instant the pane
       mounts answers about an inbox that has not been filled yet, and a report
       note would be judged missing when it is only late. */
    await page.waitForSelector('[data-answer-arrow], [data-answer-reports]', { timeout: 6000 });
    if (await page.locator('[data-answer-arrow]').count() === 0) {
      const drawer = page.locator('[data-answer-reports]');
      if (await drawer.count()) await drawer.click({ timeout: 4000 });
    }
    await page.locator('[data-answer-arrow]').first().click({ timeout: 6000 });
    await page.waitForSelector('[data-answer-note]', { timeout: 6000 });
    

    const fold = page.locator('[data-answer-attachments-toggle]').first();
    if (await fold.count()) {
      await fold.click({ timeout: 4000 });
      await page.waitForSelector('[data-answer-attachments-toggle][aria-expanded="true"]',
        { timeout: 4000 });
    }
  };
}

/** The words each type's state exists to draw, so the run proves it measured
 *  them rather than measuring their neighbours. */
const TYPE_SAMPLES = {
  statement: /^Yes: the deltaco seat is signed in/,
  bullets: /^The answer templates, the browser reusing/,
  qa: /^Your Mac is nearly out of disk/,
  /* Since 2026-08-31 a filed decision carries an explicit options: list and
   * only that list draws as doors; the read only shape keeps its prose. The
   * doors state measures an option's own words, the read only state the
   * recommendation line, because those are the words each drawing exists
   * for now that "I'd pick this" is retired with the inferred pick rows. */
  decision: /^I recommend the third/,
  'decision-doors': /^Lift it only for money falling due that day$/,
  reading: /^Operator ruled no:/,
  list: /^Installed today: eighty one/,
};



const seedFaults = () => async (page) => {
  await page.evaluate((seed) => {
    localStorage.setItem('dmux.answers.harness', seed);
  }, JSON.stringify({
    rows: [typeRow('bullets')],
    refused: [
      {
        lane: 'sample-e04eb29',
        file: '20260826T1600Z-evening-report.md',
        reason: 'its front matter is neither an answer nor a delivery',
        sentence: "One answer from sales can't be shown: 20260826T1600Z-evening-report.md: "
          + 'its front matter is neither an answer nor a delivery.',
        openable: true,
        stamp: '1787846400',
      },
      {
        lane: 'vandelay',
        file: '20260824T1407Z-robin-tansy-session-closed.md',
        reason: 'it opens with no front matter',
        sentence: "One answer from vandelay can't be shown: "
          + '20260824T1407Z-robin-tansy-session-closed.md: it opens with no front matter.',
        openable: true,
        stamp: '1787673000',
      },
    ],
  }));
  await page.locator('[data-inbox-mail]').click({ timeout: 4000 });
  await page.locator('[data-inbox-all]').click({ timeout: 4000 });
  await page.waitForSelector('[data-fault-mark="inbox"]', { timeout: 8000 });
  /* OPENED FROM THE KEYBOARD, and that is a fact about this window rather than
     a shortcut. The mark sits on the pane's bottom edge, and at the audit's own
     viewport the composer dock's status layer lies over that edge, so a pointer
     press lands on the dock. Focus and Enter is the same door by the same
     control, and the sheet under it is what this state exists to measure. */
  await page.locator('[data-fault-mark="inbox"]').focus({ timeout: 4000 });
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-fault-list]', { timeout: 6000 });
};

const STATES = [
  { id: 'default', marker: null, open: async () => {} },
  ...TYPE_NOTES.map((type) => ({
    id: `inbox-${type}`,
    marker: null,
    open: openType(type),
  })),
  {
    id: 'inbox-faults',
    /* The band's door, which is the DOM's own text and not a transform. */
    marker: 'CLEAR ALL',
    open: seedFaults(),
  },
  

  {
    id: 'dock-pills-loading',
     
    marker: 'loading workers',
    open: seedPillsWait(),
  },
  {
    id: 'attention-banner',
    marker: 'wants permission for a command',
    open: seedAsks([
      { lane: 'sample-e04eb29', kind: 'permission', minutes: 4 },
      { lane: 'twite', kind: 'question', minutes: 21 },
    ]),
  },
  {
    id: 'attention-banner-many',
    marker: 'lanes are waiting on your answer',
    open: seedAsks([
      { lane: 'sample-e04eb29', kind: 'permission', minutes: 4 },
      { lane: 'twite', kind: 'question', minutes: 21 },
      { lane: 'sample-c5a62ce', kind: 'permission', minutes: 63 },
    ]),
  },
  {
    id: 'inspector',
    marker: 'Presentation only.',
    open: async (page) => { await page.keyboard.press('Meta+i'); },
  },
  {
    id: 'palette',
    marker: '↵ OPEN',
    open: async (page) => { await page.keyboard.press('Meta+k'); },
  },
  {
    id: 'add-agent',
    marker: 'ADD AGENT',
    /* Opened through the MODULE's own greyed row, because that is where creation
     * is offered now: the rail footer's `+ AGENT` button went with the adoption
     * UI (SEAT-LIFECYCLE-decision.md §5.1), so a door that is not scoped to a
     * project no longer exists in the rail. Clicking the row is therefore also a
     * hard gate on that row being present and clickable at 1440x900. It is the
     * rail's only pointer door to this dialog; the palette's `add-agent` row is
     * a second one once the palette is open, and it is not what this audit is
     * standing on. */
    open: async (page) => { await clickButton(page, /^\+\s*ADD AGENT$/); },
  },
  {
    id: 'add-project',
    marker: 'ADD PROJECT',
    open: async (page) => { await clickButton(page, /^\+\s*PROJECT$/); },
  },
  {
    id: 'edit-agent',
    marker: 'Saving re-attaches this seat now.',
    /* Opened through the HEADER button, so this state is also a hard gate on the
     * primary door existing and being clickable at 1440x900. Not `clickButton`,
     * which filters on `hasText`: the target is matched by the stable data
     * attribute, because the text on that button is the seat name and renaming
     * it is the whole feature. `blockedByState` exits 2 when a state never
     * opens, so a selector that misses fails the gate rather than skipping. */
    open: async (page) => {
      await page.locator('[data-dmux-edit-seat]').first().click({ timeout: 4000 });
    },
  },
  {
    id: 'edit-project',
    marker: 'EDIT PROJECT',
    open: async (page) => {
      await page.locator('[data-project-head]').first().click({ button: 'right', timeout: 4000 });
      await clickButton(page, /^Edit project$/);
    },
  },
  {
    id: 'glyph-picker',
    marker: 'PICK A GLYPH',
    open: async (page) => {
      await clickButton(page, /^\+\s*ADD AGENT$/);
      await clickButton(page, /^ADVANCED$/);
      await page.locator('button[aria-label="Pick a glyph"]').click({ timeout: 4000 });
    },
  },
  {
    id: 'settings',
    marker: 'TERMINAL TYPE SIZE',
    /* Opened the way an operator opens it: ⌘, in the browser preview, which is
     * the same `openSettings` action the native menu item runs. That makes this
     * state a hard gate on the chord as well as on the panel, and the panel is
     * exactly the pair this audit exists for: 9px `.warn` in clay, and a 9px
     * `.aside` in `--t-mute-2`, on the panel ground. */
    open: async (page) => { await page.keyboard.press('Meta+,'); },
  },
  {
    id: 'chat',
    boot: seedChatDoorShown,
    marker: 'DETACH',
    

    open: async (page) => {
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
    },
  },
  {
    id: 'chat-detached',
    boot: seedChatDoorShown,
    marker: 'BRING IT BACK',
    /* Detached is its own rail selection span, not merely a route through to
     * the threads sheet. Keep it in the two-register walk so an open child
     * window can never retain the door while silently dropping the head ring,
     * or inherit a text pair that only cleared the main window's register. */
    open: async (page) => {
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.locator('[data-chat-detach]').click({ timeout: 4000 });
    },
  },
  {
    id: 'chat-threads',
    boot: seedChatDoorShown,
    /* Since the second workspace (v3) the thread rail stands open in the
     * detached window, so `chat-detached` already measures its head and rows.
     * What only this state reaches is the rail's archive: one archived thread
     * is seeded so the Archive toggle draws, the toggle is pressed, and the
     * archived row's own title is the proof, because nothing else on the page
     * says it until the archive is open. */
    marker: 'Audit archived thread',
    open: async (page) => {
      await page.evaluate(() => {
        const now = new Date().toISOString();
        const binding = { provider: 'anthropic', model: 'claude-fable-5' };
        localStorage.setItem('dmux.chat.dovetail.index', `${JSON.stringify({ version: 1, threads: [
          { id: 'thr_AUDITRAILLIVE000000000000', projectId: 'dovetail', title: 'Audit rail thread', providerBinding: binding, createdAt: now, updatedAt: now, pinned: true },
          { id: 'thr_AUDITRAILARCHIVED00000000', projectId: 'dovetail', title: 'Audit archived thread', providerBinding: binding, createdAt: now, updatedAt: now, archivedAt: now },
        ] })}\n`);
      });
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.locator('[data-chat-detach]').click({ timeout: 4000 });
      await page.locator('[data-thread-archive-toggle]').click({ timeout: 4000 });
    },
  },
  {
    id: 'chat-viewer',
    boot: seedChatDoorShown,
    /* The phase one viewer split, opened through the delivered file's own
     * Open door so its tab, reader and shared border are all measured. */
    marker: 'audit-viewer.txt',
    open: async (page) => {
      await page.evaluate(() => {
        const now = new Date().toISOString(); const threadId = 'thr_AUDITVIEWER00000000000000';
        localStorage.setItem('dmux.chat.dovetail.index', `${JSON.stringify({ version: 1, threads: [{ id: threadId, projectId: 'dovetail', providerBinding: { provider: 'anthropic', model: 'claude-fable-5' }, createdAt: now, updatedAt: now }] })}\n`);
        localStorage.setItem(`dmux.chat.dovetail.thread.${threadId}`, `${JSON.stringify({ id: 'msg_AUDITVIEWER00000000000000', threadId, projectId: 'dovetail', role: 'assistant', content: [{ kind: 'delivered', label: 'Audit viewer', path: 'audit-viewer.txt', body: 'AUDIT VIEWER PROOF' }], createdAt: now })}\n`);
      });
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.locator('[data-block-split]').click({ timeout: 4000 });
      await page.locator('[data-viewer-tab="file"]').filter({ hasText: 'audit-viewer.txt' }).click({ timeout: 4000 });
    },
  },
  {
    id: 'chat-diff',
    boot: seedChatDoorShown,
    /* The prepared diff is its own viewer state. It is opened through the
     * delivered artifact so the tab, signs, line numbers, added lines, and
     * removed lines are all measured in both registers. */
    marker: 'const fresh = true;',
    open: async (page) => {
      await page.evaluate(() => {
        const now = new Date().toISOString(); const threadId = 'thr_AUDITDIFF0000000000000000';
        localStorage.setItem('dmux.chat.dovetail.index', `${JSON.stringify({ version: 1, threads: [{ id: threadId, projectId: 'dovetail', providerBinding: { provider: 'anthropic', model: 'claude-fable-5' }, createdAt: now, updatedAt: now }] })}\n`);
        localStorage.setItem(`dmux.chat.dovetail.thread.${threadId}`, `${JSON.stringify({ id: 'msg_AUDITDIFF0000000000000000', threadId, projectId: 'dovetail', role: 'assistant', content: [{ kind: 'delivered', label: 'audit-review.diff', path: 'audit-review.diff', body: '--- a/work.ts\n+++ b/work.ts\n@@ -1 +1 @@\n-const stale = true;\n+const fresh = true;', language: 'diff' }], createdAt: now })}\n`);
      });
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.locator('[data-block-split]').click({ timeout: 4000 });
      await page.locator('[data-viewer-tab="diff"]').filter({ hasText: 'audit-review.diff' }).click({ timeout: 4000 });
    },
  },
  {
    id: 'chat-html',
    boot: seedChatDoorShown,
    

    marker: 'Day list, day 31',
    open: async (page) => {
      await page.evaluate((markup) => {
        const now = new Date().toISOString();
        const threadId = 'thr_AUDITHTML0000000000000000';
        localStorage.setItem('dmux.chat.dovetail.index', `${JSON.stringify({ version: 1, threads: [{ id: threadId, projectId: 'dovetail', providerBinding: { provider: 'anthropic', model: 'claude-fable-5' }, createdAt: now, updatedAt: now }] })}\n`);
        localStorage.setItem(`dmux.chat.dovetail.thread.${threadId}`, `${JSON.stringify({ id: 'msg_AUDITHTML0000000000000000', threadId, projectId: 'dovetail', role: 'assistant', content: [{ kind: 'delivered', label: 'Day list', path: 'audit-day-list.html', body: markup }], createdAt: now })}\n`);
      }, AUDIT_PAGE);
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.locator('[data-block-split]').click({ timeout: 4000 });
      

    },
  },
  {
    id: 'chat-html-sealed',
    boot: seedChatDoorShown,
    /* THE SAME READER OVER A PAGE THAT BROUGHT CODE. Round two took the RUN
     * SCRIPTS door off after measuring that this app's content policy sealed
     * the scripts it claimed to release, so what the bar carries now is a
     * plain sentence rather than a control. It is the one extra reading this
     * row ever draws, so it is measured in both registers. */
    marker: 'Scripts do not run here',
    open: async (page) => {
      await page.evaluate((markup) => {
        const now = new Date().toISOString();
        const threadId = 'thr_AUDITHTMLRUN00000000000000';
        localStorage.setItem('dmux.chat.dovetail.index', `${JSON.stringify({ version: 1, threads: [{ id: threadId, projectId: 'dovetail', providerBinding: { provider: 'anthropic', model: 'claude-fable-5' }, createdAt: now, updatedAt: now }] })}\n`);
        localStorage.setItem(`dmux.chat.dovetail.thread.${threadId}`, `${JSON.stringify({ id: 'msg_AUDITHTMLRUN00000000000000', threadId, projectId: 'dovetail', role: 'assistant', content: [{ kind: 'delivered', label: 'Day list', path: 'audit-day-list.html', body: markup }], createdAt: now })}\n`);
      }, AUDIT_PAGE_CODE);
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.locator('[data-block-split]').click({ timeout: 4000 });
    },
  },
  

  {
    id: 'chat-model',
    boot: seedChatDoorShown,
    /* The chat's model selector IS the console's menu since CHATBAND2
     * (FAULT 4): the console rows with the console notes. The marker is a
     * row note only this menu draws. */
    marker: 'Most efficient for everyday tasks',
    open: async (page) => {
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.locator('[data-chat-door="model"]').click({ timeout: 4000 });
    },
  },
  {
    id: 'chat-account',
    boot: seedChatDoorShown,
    /* The donor account sheet, in the harness's honest state: the columns
     * head, the named absence where the roster would be, and the foot. */
    marker: 'esc closes',
    open: async (page) => {
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.locator('[data-chat-door="account"]').click({ timeout: 4000 });
    },
  },
  {
    id: 'chat-drop',
    boot: seedChatDoorShown,
    /* THE DROP VEIL: files dragged over the chat surface. Raised through the
     * browser intake the composer arms on the drop scope, with a synthetic
     * dragenter carrying one real file; the veil stands until dragleave or
     * drop, so it holds still for the walker. What this measures is the veil
     * word chip on its panel ground, in both registers, and the thread text
     * underneath keeps its own ancestor stack, which the wash is not on. */
    marker: 'Drop to attach',
    open: async (page) => {
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.waitForSelector('[data-chat-entry]', { timeout: 4000 });
      await page.evaluate(() => {
        const scope = document.querySelector('[data-chat-drop-scope]');
        const data = new DataTransfer();
        data.items.add(new File(['audit'], 'audit-drop.txt', { type: 'text/plain' }));
        scope.dispatchEvent(new DragEvent('dragenter', { bubbles: true, dataTransfer: data }));
      });
      await page.waitForSelector('[data-chat-drop-veil]', { timeout: 4000 });
    },
  },
  {
    id: 'tasks',
    /* The list, one card per state word, with the press on the queued one
     * and the waiting sentence on the sent one. */
    marker: 'PROJECT TASKS',
    open: async (page) => {
      await page.evaluate(seedTasks);
      await openTasks(page);
    },
  },
  {
    id: 'task-detail',
    /* One task, its acceptance, its packet body and its whole history. */
    marker: 'THE PACKET',
    open: async (page) => {
      await page.evaluate(seedTasks);
      await openTasks(page);
      await page.locator('[data-task-open]').first().click({ timeout: 4000 });
      await page.locator('[data-packet-show]').click({ timeout: 4000 });
      await page.locator('[data-packet-file]').click({ timeout: 4000 });
    },
  },
  {
    id: 'task-activity',
    /* The activity filter inside the tasks surface, decision D4 drawn. */
    marker: 'ACTIVITY',
    open: async (page) => {
      await page.evaluate(seedTasks);
      await openTasks(page);
      await page.locator('[data-tasks-activity]').click({ timeout: 4000 });
    },
  },
  {
    id: 'inbox-ask',
    

    marker: 'Send my answers',
    open: async (page) => {
      await page.evaluate((rows) => {
        localStorage.setItem('dmux.answers.harness', rows);
      }, JSON.stringify([ASK_ROW]));
      await page.locator('[data-inbox-mail]').click({ timeout: 4000 });
      await page.locator('[data-inbox-all]').click({ timeout: 4000 });
      await page.locator('[data-answer-arrow]').first().click({ timeout: 6000 });
      /* One press of each kind, so the picked dress is measured too: a row, the
       * "Something else" row with its box and a word in it, a single row, a
       * pill cell, a yes, a rung, and both text boxes with words in them. */
      await page.locator('[data-ask-option="The terminal flow"]').click({ timeout: 4000 });
      await page.locator('[data-ask-option="Something else"][data-ask-for="surface"]').click({ timeout: 4000 });
      await page.locator('[data-ask-question="surface"] [data-ask-input="other"]').fill('The dock, honestly');
      await page.locator('[data-ask-option="It\'s noisy"]').click({ timeout: 4000 });
      await page.locator('[data-ask-option="Rework one region"]').click({ timeout: 4000 });
      await page.locator('[data-ask-option="Yes"]').click({ timeout: 4000 });
      await page.locator('[data-ask-option="4"]').click({ timeout: 4000 });
      

      await page.locator('[data-ask-option="Something else"][data-ask-for="polish"]').click({ timeout: 4000 });
      await page.locator('[data-ask-question="polish"] [data-ask-input="other"]').fill('Finished, but not fussy');
      await page.locator('[data-ask-question="name"] [data-ask-input="text"]').fill('Dispatch');
      await page.locator('[data-ask-question="brief"] [data-ask-input="text"]').fill('Keep it calm.');
      await page.locator('[data-ask-skip="ship"]').click({ timeout: 4000 });
    },
  },
  {
    id: 'inbox-drop',
    

    marker: 'OPEN ALL MESSAGES',
    open: async (page) => {
      await page.locator('[data-inbox-mail]').click({ timeout: 4000 });
    },
  },
  {
    id: 'task-composer',
    boot: seedChatDoorShown,
    

    marker: 'This sends a packet, not this conversation.',
    open: async (page) => {
      await page.locator('[data-workspace-door]').first().click({ timeout: 4000 });
      await page.locator('[data-chat-entry]').press('Shift+Meta+Enter', { timeout: 4000 });
      await page.locator('[data-task-assignee]').first().click({ timeout: 4000 });
      await page.locator('[data-task-objective]').fill('Implement task persistence');
      await page.locator('[data-task-instructions]').fill('index.json plus events jsonl, atomic writes, recovery test');
    },
  },
];

/* ---- TEXT A STATE EXISTS TO DRAW ----
 *
 * A CONTRAST AUDIT CANNOT FAIL A WORD IT NEVER MET, and that is how the band's
 * ULTRACODE shipped through a green gate: every state opened, every measured
 * style passed, and the one word the round was about was not on any page the
 * walker read. Counting states is not the same as covering them.
 *
 * So a state may name the text it exists for. The run then proves that text
 * was MEASURED, in both registers, and prints the reading it took, which is
 * what makes the audit's own output evidence about that word rather than about
 * its neighbours. A state that opens and does not draw it fails the run.
 */
const REQUIRED_SAMPLES = [
  /* The `dock-ultracode` sample retired with its state above: the band has
     drawn no effort caption since 7c33139c on 2026-09-02. */
  {
    state: 'inbox-ask',
    sample: /^Send my answers$/,
    what: 'the ask card\'s door',
  },
  ...TYPE_NOTES.map((type) => ({
    state: `inbox-${type}`,
    sample: TYPE_SAMPLES[type],
    what: `the ${type} note's own drawing`,
  })),
  /* The chat-web-refused samples stood here; removed 2026-08-27 with their
     surface when the browser was parked. */
  {
    

    state: 'inbox-faults',
    sample: /^CLEAR ALL$/,
    what: 'the fault sheet\'s band door',
  },
  {
    state: 'inbox-faults',
    sample: /^✕$/,
    /* WHERE, because this glyph is the app's close everywhere and the pane
       behind this sheet draws one too. A sample that matched either would be a
       reading about whichever node came first. */
    where: /_clear_/,
    what: 'the clear on a fault row',
  },
  {
    /* THE ROUND'S OWN CAPTION, which is drawn whether the picture arrives or
       not: the tile holds its box from the note's numbers, so the words under
       it are there from the first frame. */
    state: 'inbox-ask',
    sample: /^A man crouched on a mirror flat salt pan/,
    what: 'the gallery tile\'s caption in words',
  },
  {
    /* THE MUTED LABEL ITSELF (read Z, refusal 1). It used to be the card's own
       13.5px 600 headline and is now the quiet face, which is a different ink
       on the same ground, so the gate measures it by name rather than trusting
       that a neighbour covered it. */
    state: 'inbox-qa',
    sample: /^Why is the Scout tracking page stale/,
    what: 'the qa note\'s muted question label',
  },
];

async function clickButton(page, pattern) {
  const button = page.locator('button').filter({ hasText: pattern }).first();
  await button.click({ timeout: 4000 });
}

function registerButton(page, register) {
  return page.locator('button', { hasText: new RegExp(`^${register.button}$`) }).first();
}

async function setRegister(page, register) {
  const button = registerButton(page, register);
  if (await button.count()) await button.click({ timeout: 4000 }).catch(() => {});
  const applied = await page
    .waitForFunction((want) => document.documentElement.dataset.register === want, register.attr, { timeout: 2000 })
    .then(() => true)
    .catch(() => false);
  // Fall back to the attribute so both registers still get measured. The toggle
  // itself is proven separately, by `proveRegisterToggle`.
  if (!applied) await page.evaluate((want) => { document.documentElement.dataset.register = want; }, register.attr);
  return applied;
}

/** Prove the toggle actually moves the register, once, before any measuring.
 *
 *  Without this the INK pass is a free pass: the document ships with
 *  `data-register="ink"`, so "click INK, observe ink" would hold even if the
 *  button were dead. Paper is clicked first so both directions are real moves. */
async function proveRegisterToggle(context, url) {
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  const verdicts = [];
  for (const register of [...REGISTERS].reverse()) {
    const button = registerButton(page, register);
    if (!(await button.count())) { verdicts.push(`${register.id}: no ${register.button} button found`); continue; }
    await button.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(200);
    const attr = await page.evaluate(() => document.documentElement.dataset.register || '(unset)');
    if (attr !== register.attr) verdicts.push(`${register.id}: clicking ${register.button} left data-register="${attr}"`);
  }
  await page.close();
  return verdicts;
}

/* ---------- the stage geometry gate ---------- */

/* Sub pixel grid maths lands on values like 308.188px, and a rect read back
 * through getBoundingClientRect can differ from the track by a rounding hair.
 * Anything past this is a real layout fault, not rounding. */
const GEOMETRY_EPS = 1.5;

/* The four scenes the seventy seven defect lives in. The main window's stage
 * is the surface host; the detached chat window's stage is App.tsx's
 * `data-detached-root`. Each is measured quiet (no lane asking, the state
 * every working morning is in) and asking (the harness fixture seeded, the
 * state the banner exists for). */
const STAGE_SCENES = [
  { id: 'main-quiet', detached: false, asking: false },
  { id: 'main-asking', detached: false, asking: true },
  { id: 'detached-quiet', detached: true, asking: false },
  { id: 'detached-asking', detached: true, asking: true },
];

/* Serialized into the page. Structural data attributes only, never hashed
 * module classes: the host is the parent of the console wrapper it grids. */
function measureStageGeometry() {
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, height: r.height };
  };
  const consoleWrap = document.querySelector('[data-surface-console]');
  const detachedRoot = document.querySelector('[data-detached-root]');
  const root = detachedRoot ?? (consoleWrap ? consoleWrap.parentElement : null);
  /* In the detached window the surface is the root's one non banner child; in
   * the main window it is the console wrapper, which stays mounted whatever
   * surface is up, so its box IS the surface row's box. */
  const surface = detachedRoot
    ? [...detachedRoot.children].find((child) => !child.hasAttribute('data-attention-banner')) ?? null
    : consoleWrap;
  return {
    rows: root ? getComputedStyle(root).gridTemplateRows : null,
    root: box(root),
    surface: box(surface),
    banner: box(document.querySelector('[data-attention-banner]')),
    dock: box(consoleWrap ? consoleWrap.querySelector('footer[data-dmux-band]') : null),
  };
}

/** Every fault this scene's boxes prove, each one naming the numbers. */
function judgeStageScene(scene, read) {
  const near = (a, b) => Math.abs(a - b) <= GEOMETRY_EPS;
  const rows = read.rows ?? '(no grid)';
  const faults = [];
  const say = (s) => faults.push(`${scene.id}: ${s} (grid rows resolve to ${rows})`);
  if (!read.root) return [`${scene.id}: the stage root never rendered, so nothing here is proven`];
  if (!read.surface) return [`${scene.id}: no surface stands in the stage grid, so nothing here is proven (grid rows resolve to ${rows})`];
  const { root, surface, banner, dock } = read;
  /* A STAGE WITH NO HEIGHT SATISFIES EVERY TEST BELOW, and that is the one way
   * this gate could print its pass over a dead window. Each check under here
   * compares an edge of a child against an edge of the track, and a track of
   * zero height puts all of those edges on the same pixel: the surface fills
   * it, the dock sits on its bottom, and the banner's height plus the
   * surface's is the track's, all trivially. So the track's own height is
   * proven FIRST, and it is a fault rather than a skip, because the sentence
   * this gate ends on says the geometry holds and a collapsed window is not a
   * world that sentence is true in. */
  if (!(root.height > 0)) {
    return [`${scene.id}: the stage track itself has no height (${root.height}px), so nothing that fills it is proven (grid rows resolve to ${rows})`];
  }
  if (scene.asking) {
    if (!banner) {
      say('the seeded ask never drew a banner, so the asking shape is unproven');
    } else {
      if (!(banner.height > 0)) say('the banner is up but has no height');
      if (!near(banner.top, root.top)) say(`the banner starts at ${banner.top}px, not at the stage's ${root.top}px`);
      if (!near(surface.top, banner.bottom)) say(`the banner covers instead of pushes: the surface starts at ${surface.top}px, not at the banner's bottom edge ${banner.bottom}px`);
      if (!near(banner.height + surface.height, root.height)) say(`banner ${banner.height}px plus surface ${surface.height}px is not the stage's ${root.height}px`);
    }
  } else {
    if (banner) say('a banner is up in the quiet scene, so nothing quiet was measured');
    if (!near(surface.top, root.top)) say(`the surface starts at ${surface.top}px, not at the stage's ${root.top}px`);
  }
  if (!near(surface.bottom, root.bottom)) say(`the surface collapses to ${surface.height}px: its bottom edge is ${surface.bottom}px while the stage track ends at ${root.bottom}px`);
  if (!scene.detached) {
    /* The dock mounts in the harness (the seed estate's seat presents), and a
     * scene where it silently did not would blind this edge, so its absence is
     * a fault rather than a skip. */
    if (!dock) say('the dock band never mounted, so its bottom edge cannot be proven');
    else if (!near(dock.bottom, root.bottom)) say(`the dock floats mid air: its bottom edge is ${dock.bottom}px while the host ends at ${root.bottom}px`);
  }
  return faults;
}

/** One scene: boot, stand the right window, seed the ask when asked to. */
async function openStageScene(context, baseUrl, scene) {
  const page = await context.newPage();
  await page.addInitScript((detached) => {
    try { localStorage.clear(); } catch { /* storage denied costs nothing */ }
    if (detached) {
      /* ONLY the window label is faked. `isTauri()` reads `globalThis.isTauri`,
       * which stays unset, so every browser harness seam holds; the label is
       * what `readWindowRole` reads to stand the detached chat root, and the
       * project comes from the query below exactly as a real child window's
       * URL carries it. */
      window.__TAURI_INTERNALS__ = {
        metadata: {
          currentWindow: { label: 'chat-dovetail' },
          currentWebview: { label: 'chat-dovetail' },
        },
      };
    }
  }, scene.detached);
  await page.goto(scene.detached ? `${baseUrl}?dmux-chat-project=dovetail` : baseUrl, { waitUntil: 'load' });
  await page
    .waitForSelector(scene.detached ? '[data-detached-root]' : '[data-surface-console]', { timeout: 8000 })
    .catch(() => { /* judged as a fault from the measurement, not thrown */ });
  await page.waitForTimeout(350);
  if (scene.asking) {
    await page.evaluate(() => {
      localStorage.setItem('dmux.attention.harness', JSON.stringify([
        { lane: 'sample-e04eb29', kind: 'permission', minutes: 4 },
      ]));
    });
    await page.waitForSelector('[data-attention-banner]', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(350);
  }
  const read = await page.evaluate(measureStageGeometry);
  await page.close();
  return read;
}

async function auditStageGeometry(context, baseUrl) {
  const faults = [];
  for (const scene of STAGE_SCENES) {
    const read = await openStageScene(context, baseUrl, scene);
    faults.push(...judgeStageScene(scene, read));
  }
  return faults;
}

/* ---------- the in-page walker ---------- */

/* Serialized into the browser. Everything it needs beyond the DOM comes from
 * `window.__dmuxContrast`, the bundle of src/lib/contrast.ts. */
function collectNodes() {
  const C = window.__dmuxContrast;
  const results = [];
  const problems = [];
  let invisible = 0;

  const selectorFor = (el) => {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 4; n = n.parentElement) {
      let s = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(`${s}#${n.id}`); break; }
      const cls = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean)[0];
      if (cls) s += `.${cls}`;
      parts.unshift(s);
    }
    return parts.join(' > ');
  };

  /* The background stack under an element, bottom-first, with `opacity` groups
   * folded in. Walking down from the root is what makes the opacity maths
   * right: an ancestor's opacity multiplies its own paint AND everything
   * inside it, so the product has to accumulate root-to-leaf. */
  const stackFor = (el) => {
    const chain = [];
    for (let n = el; n; n = n.parentElement) chain.unshift(n);

    const layers = [];
    let group = 1;
    let unparseable = null;
    for (const n of chain) {
      const cs = getComputedStyle(n);
      const o = Number.parseFloat(cs.opacity);
      if (Number.isFinite(o) && o < 1) group *= o;
      const bg = C.parseColor(cs.backgroundColor);
      if (bg === null) unparseable = cs.backgroundColor;
      else if (bg.a > 0) layers.push({ ...bg, a: bg.a * group });
      // background-image paints over background-color on the same element.
      const img = C.worstCaseGradientColor(cs.backgroundImage);
      if (img) layers.push({ ...img, a: img.a * group });
    }
    return { layers, group, unparseable };
  };

  const record = (el, kind, text, style, extraLayer) => {
    const sample = text.replace(/\s+/g, ' ').trim();
    if (!sample) return;

    /* SVG text is painted by `fill`, not `color`. Chromium resolves
     * `fill: currentColor` in the computed style, but when it does not the
     * element's `color` is the right second guess. */
    const svg = el.namespaceURI === 'http://www.w3.org/2000/svg';
    const candidates = svg && style.fill && style.fill !== 'none' ? [style.fill, style.color] : [style.color];
    const color = candidates.map((v) => C.parseColor(v)).find((v) => v !== null) ?? null;
    if (color === null) {
      problems.push({ selector: selectorFor(el), kind, reason: `unparseable text colour: ${candidates.join(' / ')}` });
      return;
    }
    if (color.a === 0) { invisible += 1; return; }

    const { layers, group, unparseable } = stackFor(el);
    // An `opacity: 0` ancestor leaves rects behind, so this is the only place
    // the node is caught. Text painted at zero alpha is not a contrast defect.
    if (color.a * group === 0) { invisible += 1; return; }
    if (unparseable) {
      problems.push({ selector: selectorFor(el), kind, reason: `unparseable background: ${unparseable}` });
      return;
    }
    if (extraLayer) layers.push(extraLayer);

    // A page with no opaque ground still renders on the browser's white canvas.
    // Assume it, but flag every node that needed the assumption.
    let assumedCanvas = false;
    let measured = C.textContrast({ ...color, a: color.a * group }, layers);
    if (!measured) {
      assumedCanvas = true;
      measured = C.textContrast({ ...color, a: color.a * group }, [{ r: 255, g: 255, b: 255, a: 1 }, ...layers]);
    }
    if (!measured) {
      problems.push({ selector: selectorFor(el), kind, reason: 'no opaque background could be resolved' });
      return;
    }

    const fontSize = Number.parseFloat(style.fontSize) || 0;
    results.push({
      selector: selectorFor(el),
      kind,
      sample: sample.slice(0, 48),
      fontSize,
      fontWeight: style.fontWeight,
      color: C.formatColor(color),
      background: C.formatColor(measured.background),
      ratio: measured.ratio,
      required: C.requiredRatio(fontSize),
      ok: measured.ratio >= C.requiredRatio(fontSize),
      assumedCanvas,
    });
  };

  const rendered = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const hidden = (el) => {
    const cs = getComputedStyle(el);
    return cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) === 0;
  };

  // 1. Real text nodes.
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    const el = node.parentElement;
    if (!el || hidden(el) || !rendered(node)) continue;
    record(el, 'text', node.nodeValue, getComputedStyle(el));
  }

  // 2. Elements: pseudo-element content, form values, placeholders. The tree
  //    walker cannot see any of these and they are all visible text.
  for (const el of document.body.querySelectorAll('*')) {
    if (hidden(el) || el.getClientRects().length === 0) continue;

    for (const pseudo of ['::before', '::after']) {
      const cs = getComputedStyle(el, pseudo);
      const content = cs.content;
      if (!content || content === 'none' || content === 'normal') continue;
      const literal = /^"(.*)"$/s.exec(content);
      if (!literal || !literal[1].trim()) continue;
      const own = C.parseColor(cs.backgroundColor);
      record(el, pseudo, literal[1], cs, own && own.a > 0 ? own : null);
    }

    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      const cs = getComputedStyle(el);
      if (el.value) record(el, 'value', el.value, cs);
      // A placeholder only exists on screen while the field is empty.
      if (el.placeholder && !el.value) {
        const ph = getComputedStyle(el, '::placeholder');
        record(el, 'placeholder', el.placeholder, ph.color ? ph : cs);
      }
    }
  }

  return { results, problems, invisible };
}

/* ---------- reporting ---------- */

/* One row per distinct problem, not per occurrence: the same caption measured
 * in five states is one thing to fix. Register stays in the key because the two
 * registers are different colours; the states it appeared in are collected so a
 * failure that only exists in the palette is still visible as such. */
function dedupe(rows) {
  const byKey = new Map();
  for (const row of rows) {
    const k = [row.register, row.selector, row.kind, row.fontSize, row.color, row.background].join('|');
    const seen = byKey.get(k);
    if (seen) {
      seen.count += 1;
      if (!seen.states.includes(row.state)) seen.states.push(row.state);
    } else {
      byKey.set(k, { ...row, count: 1, states: [row.state] });
    }
  }
  return [...byKey.values()];
}

function statesOf(row) {
  return row.states.length === STATES.length ? 'all states' : row.states.join('/');
}

function pad(s, n) {
  const str = String(s);
  return str.length > n ? `${str.slice(0, n - 1)}…` : str.padEnd(n);
}

function table(rows, limit) {
  const head = ['', pad('RATIO', 6), pad('NEED', 5), pad('PX', 5), pad('REGISTER', 8), pad('STATES', 18), pad('SELECTOR', 32), pad('TEXT', 20), pad('COLOUR ON BACKGROUND', 40)].join(' ');
  const lines = [head, '-'.repeat(head.length)];
  for (const r of rows.slice(0, limit)) {
    lines.push([
      r.ok ? ' ' : '✕',
      pad(r.ratio.toFixed(2), 6),
      pad(r.required.toFixed(2), 5),
      pad(r.fontSize.toFixed(1), 5),
      pad(r.register, 8),
      pad(statesOf(r), 18),
      pad(r.selector, 32),
      pad(r.sample, 20),
      pad(`${r.color} on ${r.background}`, 40),
    ].join(' '));
  }
  return lines.join('\n');
}

/* ---------- main ---------- */

async function main() {
  const args = parseArgs(process.argv.slice(2));

  let server = null;
  let baseUrl = args.url;
  if (!baseUrl) {
    if (args.build) await buildApp();
    server = await serve(args.dist);
    baseUrl = server.url;
  }

  const bundle = await contrastBundle();
  const C = await contrastModule();

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (err) {
    if (server) await server.close();
    console.error(`\ncould not launch chromium: ${err.message}`);
    console.error('run `npx playwright install chromium` and try again\n');
    process.exit(2);
  }

  /* Reduced motion so overlay fades are over before anything is measured; the
   * walker reads live `opacity`, and a node caught mid-animation measures a
   * colour the operator never sees. */
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });

  const rows = [];
  const problems = [];
  const unaudited = [];
  let invisible = 0;

  const toggleFaults = await proveRegisterToggle(context, baseUrl);
  const geometryFaults = await auditStageGeometry(context, baseUrl);

  for (const register of REGISTERS) {
    for (const state of STATES) {
      const page = await context.newPage();
      /* Every state boots from the seeded estate. The states share one
       * browser context, and the app honestly persists what a state does to
       * it - the chat chip, for one, persists that project's surface
       * preference - so without this a state run in INK decides which
       * surface a PAPER state's page reopens on, and a door that lives on
       * the console (edit-agent's) times out behind a chat surface it never
       * asked for. Cleared before load, so the app never reads a prior
       * state's writes. */
      await page.addInitScript(() => {
        try { localStorage.clear(); } catch { /* storage denied costs nothing */ }
      });
      /* A STATE MAY NAME WHAT MUST BE TRUE BEFORE THE APP'S FIRST LINE RUNS.
       * Registered after the clear above, so the clear cannot undo it, and
       * before the goto, so the store reads it at boot rather than being
       * argued with afterwards. */
      if (state.boot) await page.addInitScript(state.boot);
      const consoleErrors = [];
      page.on('pageerror', (e) => consoleErrors.push(String(e)));
      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForTimeout(250); // first paint + font load

      await setRegister(page, register);

      let reached = true;
      try {
        await state.open(page);
        if (state.marker) {
          /* Whitespace and case are stripped from both sides: the same copy can
           * arrive as one text node, as two spans with a gap, or uppercased by
           * `text-transform`, and none of those mean the state failed to open. */
          await page.waitForFunction(
            (m) => {
              const flat = (s) => (s || '').replace(/\s+/g, '').toLowerCase();
              return (flat(document.body.innerText) + flat(document.body.textContent)).includes(flat(m));
            },
            state.marker,
            { timeout: 4000 },
          );
        }
        await page.waitForTimeout(350); // let the overlay settle at opacity 1
      } catch {
        reached = false;
      }

      if (!reached) {
        unaudited.push({ register: register.id, state: state.id, marker: state.marker, pageErrors: consoleErrors.slice(0, 2) });
        await page.close();
        continue;
      }

      await page.addScriptTag({ content: bundle });
      const found = await page.evaluate(collectNodes);
      invisible += found.invisible;
      for (const p of found.problems) problems.push({ ...p, register: register.id, state: state.id });
      for (const r of found.results) rows.push({ ...r, register: register.id, state: state.id });
      await page.close();
    }
  }

  await context.close();
  await browser.close();
  if (server) await server.close();

  const all = dedupe(rows).sort((a, b) => a.ratio - b.ratio);
  const failures = all.filter((r) => !r.ok);
  const assumed = all.filter((r) => r.assumedCanvas);

  console.log(`\nDMUX contrast audit: ${all.length} distinct text styles across ${REGISTERS.length} registers × ${STATES.length} states`);
  console.log(`gate: under ${C.SMALL_TEXT_PX}px needs ${C.MIN_RATIO_SMALL}:1 · all text needs ${C.MIN_RATIO_ANY}:1\n`);
  console.log(table(all, args.limit));

  if (invisible) console.log(`\n${invisible} fully transparent text nodes skipped.`);
  if (assumed.length) {
    console.log(`\n${assumed.length} styles were measured against an assumed white canvas. The page gave no opaque ground beneath them.`);
  }

  if (problems.length) {
    console.log(`\nUNMEASURABLE (${problems.length}): the audit could not resolve these honestly:`);
    for (const p of problems.slice(0, 20)) console.log(`  ${p.register}/${p.state} ${p.selector} ${p.kind}: ${p.reason}`);
  }

  if (unaudited.length) {
    console.log(`\nUNAUDITED STATES (${unaudited.length}): these were never opened, so nothing about them is proven:`);
    for (const u of unaudited) {
      console.log(`  ${u.register}/${u.state}${u.marker ? ` (looked for "${u.marker}")` : ''}`);
      for (const e of u.pageErrors) console.log(`      page error: ${e}`);
    }
  }

  if (toggleFaults.length) {
    console.log('\nREGISTER TOGGLE UNPROVEN: the audit forced data-register itself, so the colours below are real but the toggle is not:');
    for (const fault of toggleFaults) console.log(`  ${fault}`);
  }

  if (geometryFaults.length) {
    console.log(`\nSTAGE GEOMETRY FAILED (${geometryFaults.length}): the banner grid does not lay the stage out as designed:`);
    for (const fault of geometryFaults) console.log(`  ${fault}`);
  }

  /* The RAW rows, not the deduped table: this asks whether a state actually
   * put its word on screen, so it must see every occurrence with its own state
   * and register still on it. */
  const sampleFaults = [];
  const sampleProofs = [];
  for (const want of REQUIRED_SAMPLES) {
    for (const register of REGISTERS) {
      const hits = rows.filter((r) => r.state === want.state
        && r.register === register.id && want.sample.test(r.sample)
        /* A sample may name WHERE it must be measured. One glyph can be the
           app's word in two places at once, and a reading off the wrong one
           would be a green gate about a control nobody changed. */
        && (!want.where || want.where.test(r.selector)));
      if (hits.length === 0) {
        sampleFaults.push(`${register.id}/${want.state}: ${want.what} was never measured`);
        continue;
      }
      const worst = hits.reduce((a, b) => (a.ratio <= b.ratio ? a : b));
      sampleProofs.push(`  ${register.id}/${want.state} "${worst.sample}" `
        + `${worst.ratio.toFixed(2)}:1 (needs ${worst.required}) ${worst.fontSize}px `
        + `${worst.color} on ${worst.background}`);
    }
  }

  if (sampleProofs.length) {
    console.log('\nMEASURED BY NAME: text a state exists to draw, in both registers:');
    for (const line of sampleProofs) console.log(line);
  }

  if (sampleFaults.length) {
    console.log(`\nREQUIRED SAMPLES MISSING (${sampleFaults.length}): a state that never drew`
      + ' the text it exists for proves nothing about it:');
    for (const fault of sampleFaults) console.log(`  ${fault}`);
  }

  if (failures.length) {
    console.log(`\nFAILED: ${failures.length} text styles under the gate:`);
    for (const f of failures) {
      console.log(`  ${f.ratio.toFixed(2)}:1 (needs ${f.required}) ${f.register} · ${statesOf(f)} · ${f.fontSize}px ${f.selector} "${f.sample}" · ${f.color} on ${f.background}`);
    }
  }

  if (args.json) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(args.json, JSON.stringify({ rows: all, problems, unaudited, toggleFaults }, null, 2));
    console.log(`\nfull results → ${args.json}`);
  }

  const blockedByState = unaudited.length > 0 && !args.allowMissing;
  if (failures.length || problems.length || geometryFaults.length || sampleFaults.length
    || blockedByState) {
    console.log('');
    if (blockedByState) console.log('A state that never opened is not a pass. Re-run with --allow-missing only while that surface is still being built.');
    process.exit(
      failures.length || problems.length || geometryFaults.length || sampleFaults.length ? 1 : 2,
    );
  }

  console.log(`\nPASS: worst ratio ${all.length ? all[0].ratio.toFixed(2) : '(none)'}:1, no text under its threshold, and the stage geometry holds in all ${STAGE_SCENES.length} scenes.\n`);
}

main().catch((err) => {
  console.error(`\ncontrast audit failed to run: ${err.stack || err.message}\n`);
  process.exit(2);
});
