#!/usr/bin/env node
/* THE PHONE'S REPLY WRITER: ONE CALLABLE, THE APP'S OWN CODE (2026-09-26).
 *
 * The steward's ruling of 19:33Z: the phone's reply FILE is written by the same
 * code that writes DMUX's replies (composeAskReply over the reply maps, via
 * ReplyScope.send), byte identical, and no hand written writer. So this script
 * writes nothing of its own:
 *
 *   - the bytes come from src/lib/replyWrite.ts, which calls the app's grammar
 *     (answerOptions, answerAsk, composeAskReply, replyBoxText and
 *     replyFileRequest) in the order ReplyScope.send and lib/reply.fileReply do;
 *   - the file is written by the dmux-answers-reply-write binary, which runs
 *     dmux_pty's own checks and write command (the one the app sends over ssh)
 *     on this host.
 *
 * CALL: a JSON request on stdin, one JSON line out, exit 0 when written and 2
 * when refused. See /home/operator/scratch/dmux/phone-reply-20260926/RECEIPT.md.
 *
 *   {"lane":"dmux","note":"20260926T1300Z-x.md","channel":"phone",
 *    "option":0 | "ask":{"picks":{},"words":{},"marks":{}},
 *    "text":"his note","attachments":["/home/.../shot.png"],
 *    "at":<ms, optional>,"pressRoot":"scratch/<...>/answers" (tests only)}
 *
 * The writer binary is DMUX_REPLY_WRITER_BIN, else target/{release,debug} under
 * CARGO_TARGET_DIR or this checkout. Built with:
 *   cargo build --release -p dmux-pty --bin dmux-answers-reply-write
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DAY = 24 * 60 * 60 * 1000;
const PRESS_ROOT = /^scratch\/[A-Za-z0-9._/-]+\/answers$/;

function answer(out, code) {
  process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exit(code);
}
const refuse = (detail) => answer({ kind: 'refused', detail }, 2);

/* THE APP'S OWN MODULE, BUNDLED IN MEMORY FROM THE CHECKOUT'S SOURCE, so the
 * code that runs is the code on this commit and no built copy can drift. */
async function grammar() {
  const out = await build({
    entryPoints: [join(REPO, 'src/lib/replyWrite.ts')],
    bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  });
  const code = Buffer.from(out.outputFiles[0].text).toString('base64');
  return import(`data:text/javascript;base64,${code}`);
}

function writerBin() {
  if (process.env.DMUX_REPLY_WRITER_BIN) return process.env.DMUX_REPLY_WRITER_BIN;
  const target = process.env.CARGO_TARGET_DIR || join(REPO, 'target');
  return ['release', 'debug'].map((p) => join(target, p, 'dmux-answers-reply-write')).find(existsSync) ?? null;
}

function pressRootOf(raw) {
  if (raw === undefined) return null;
  const rel = typeof raw === 'string' ? raw.trim().replace(/^\/+|\/+$/g, '') : '';
  const lawful = PRESS_ROOT.test(rel) && rel.split('/').every((p) => p !== '' && p !== '.' && p !== '..');
  if (!lawful) refuse('the press root must be a plain path under scratch/ ending in /answers');
  return rel;
}

let raw;
try { raw = JSON.parse(readFileSync(0, 'utf8')); } catch { refuse('the request on stdin is not JSON'); }
const { readReplyWriteRequest, composeReplyFile } = await grammar();
const req = readReplyWriteRequest(raw);
if (typeof req === 'string') refuse(req);
const press = pressRootOf(raw.pressRoot);
const home = process.env.HOME;
if (!home || !home.startsWith('/')) refuse('HOME is not set to an absolute path');
const root = press === null ? join(home, '.dmux/answers') : join(home, press);

let at = Date.now();
if (raw.at !== undefined) {
  if (!Number.isSafeInteger(raw.at) || raw.at < 0) refuse('at must be a whole number of milliseconds');
  if (press === null && Math.abs(raw.at - at) > DAY) refuse('at may not be more than a day from now');
  at = raw.at;
}

const notePath = join(root, req.lane, req.note);
let noteText;
try { noteText = readFileSync(notePath, 'utf8'); } catch { refuse('that note is not in the answers tree'); }
const composed = composeReplyFile(req, noteText, at);
if (composed.kind !== 'composed') refuse(composed.detail);

const bin = writerBin();
if (bin === null || !existsSync(bin)) refuse('the dmux-answers-reply-write binary is not built');
const args = ['--lane', composed.lane, '--name', composed.name, ...(press === null ? [] : ['--press-root', press])];
const run = spawnSync(bin, args, { input: composed.bytes, encoding: 'utf8', timeout: 20000 });
let wrote;
try { wrote = JSON.parse((run.stdout || '').trim().split('\n')[0]); } catch { refuse(run.stderr?.trim() || 'the writer said nothing'); }
if (wrote.kind !== 'done') refuse(wrote.detail ?? 'the writer refused');

/* THE PATH MUST BE THE ONE THE APP'S CODE COMPUTES: <root>/<lane>/replies/ and
 * the reply's own name, or its collision suffix. Anything else is refused, and
 * the bytes on disk must be the bytes composed. */
const stem = composed.name.replace(/\.md$/, '');
const dir = join(root, composed.lane, 'replies');
const ok = wrote.path === join(dir, composed.name)
  || (dirname(wrote.path) === dir && new RegExp(`^${stem.replace(/[.]/g, '\\.')}-([2-9]|[1-5][0-9]|60)\\.md$`).test(wrote.path.slice(dir.length + 1)));
if (!ok) refuse(`the writer answered a path the app would not write: ${wrote.path}`);
const onDisk = readFileSync(wrote.path);
if (!onDisk.equals(Buffer.from(composed.bytes, 'utf8'))) refuse('the bytes on disk are not the bytes composed');

answer({
  kind: 'done',
  path: wrote.path,
  sha256: createHash('sha256').update(onDisk).digest('hex'),
  bytes: onDisk.length,
  name: composed.name,
  lane: composed.lane,
  note: composed.note,
  channel: composed.channel,
  at,
  body: composed.body,
}, 0);
