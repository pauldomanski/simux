

import { readFileSync } from 'node:fs';
import { answerAsk } from '../src/lib/ask.ts';

/* eslint-disable no-undef */
const HEAD = typeof __ASK_READER_HEAD__ === 'string' ? __ASK_READER_HEAD__ : '';

function side(item) {
  if (!item) return null;
  return { id: item.id, media: item.media, sha256: item.sha256, kind: item.kind, refusal: item.refusal };
}

function flat(form) {
  if (form === null) return null;
  return {
    title: form.title,
    intro: form.intro,
    on_send: form.onSend,
    on_decide: form.onDecide,
    dropped: form.dropped,
    unread: Array.isArray(form.unread) ? form.unread : null,
    questions: form.questions.map((q) => ({
      id: q.id, text: q.text, help: q.help, image: q.image, alt: q.alt, copy: q.copy, kind: q.kind,
      section: q.section, other: q.other, preselect: q.preselect, lines: q.lines, placeholder: q.placeholder,
      low: q.low, high: q.high,
      options: q.options.map((o) => ({ label: o.label, gloss: o.gloss, recommended: o.recommended === true })),
      items: q.items.map((i) => ({
        id: i.id, media: i.media, sha256: i.sha256, thumb_sha256: i.thumbSha256, poster_sha256: i.posterSha256,
        alt: i.alt, compare: i.compare, compare_sha256: i.compareSha256, kind: i.kind, w: i.w, h: i.h,
        duration: i.duration, refusal: i.refusal,
      })),
      pair: q.pair ? { a: side(q.pair.a), b: side(q.pair.b), fault: q.pair.fault } : null,
    })),
  };
}

for (const path of process.argv.slice(2)) {
  let line;
  try {
    line = { path, head: HEAD, form: flat(answerAsk(readFileSync(path, 'utf8'))) };
  } catch (error) {
    line = { path, head: HEAD, error: String(error && error.message ? error.message : error) };
  }
  process.stdout.write(`${JSON.stringify(line)}\n`);
}
