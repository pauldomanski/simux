


export type SearchMediaKind = 'picture' | 'video' | 'file';

const PICTURE = /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|avif|svg)$/i;
const VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi)$/i;

/** The path without its query or fragment, which is where a URL keeps its
 *  extension hidden. */
function bare(path: string): string {
  return path.split(/[?#]/)[0] ?? path;
}

export function mediaKind(path: string): SearchMediaKind {
  const name = bare(path);
  if (PICTURE.test(name)) return 'picture';
  if (VIDEO.test(name)) return 'video';
  return 'file';
}

/** The extension in capitals for a file tile ("PDF", "MD"), or FILE. */
export function mediaExtension(path: string): string {
  const match = /\.([a-z0-9]{1,5})$/i.exec(bare(path));
  return match ? match[1]!.toUpperCase() : 'FILE';
}

/** A size or ratio token says nothing about which picture it is: 4×5, 16x9,
 *  1080x1350. */
const SIZE_TOKEN = /^\d+\s*[x×]\s*\d+$/i;

function tokens(name: string): string[] {
  const stem = bare(name).replace(/\.[a-z0-9]{1,5}$/i, '');
  return stem.split(/[\s_.-]+/).filter(token => token !== '' && !SIZE_TOKEN.test(token));
}

function sentence(parts: string[], fallback: string): string {
  const text = parts.join(' ').trim();
  if (text === '') return fallback;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** How many leading (or, reversed, trailing) tokens every list shares, never
 *  so many that a list is left empty. */
function shared(lists: string[][]): number {
  const shortest = Math.min(...lists.map(list => list.length));
  let count = 0;
  while (count < shortest - 1) {
    const word = lists[0]![count]!.toLowerCase();
    if (!lists.every(list => list[count]!.toLowerCase() === word)) break;
    count += 1;
  }
  return count;
}

/**
 * ONE SHORT CAPTION PER FILE, read against the files beside it.
 *
 * A set of one keeps every word but the size token. Two files whose captions
 * would come out the same keep their full words instead, because a caption
 * that cannot tell two tiles apart is worse than a long one.
 */
export function mediaCaptions(names: readonly string[]): string[] {
  const lists = names.map(tokens);
  const fallbacks = names.map(name => bare(name).replace(/\.[a-z0-9]{1,5}$/i, '') || name);
  const full = lists.map((list, index) => sentence(list, fallbacks[index]!));
  if (lists.length < 2 || lists.some(list => list.length === 0)) return full;
  const front = shared(lists);
  const back = shared(lists.map(list => [...list].reverse()));
  const short = lists.map((list, index) => {
    const end = Math.max(front + 1, list.length - back);
    return sentence(list.slice(front, end), fallbacks[index]!);
  });
  const distinct = new Set(short.map(caption => caption.toLowerCase())).size;
  const wanted = new Set(names.map(name => name.toLowerCase())).size;
  return distinct === wanted ? short : full;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** "5 pictures", "1 picture and 1 video", "2 pictures, 1 video and 3 files". */
export function mediaCountWords(paths: readonly string[]): string {
  const counts = { picture: 0, video: 0, file: 0 };
  for (const path of paths) counts[mediaKind(path)] += 1;
  const parts = (['picture', 'video', 'file'] as const)
    .filter(kind => counts[kind] > 0)
    .map(kind => plural(counts[kind], kind));
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function twoDigits(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function startOfDay(at: number): number {
  const day = new Date(at);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
}

/* Spelled here rather than asked of Intl: en-GB now says "Sept", and a
 * surface that changes its words with the runtime's locale data cannot be
 * pinned by a test. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dateWords(when: Date, now: Date): string {
  const day = `${when.getDate()} ${MONTHS[when.getMonth()]}`;
  return when.getFullYear() === now.getFullYear() ? day : `${day} ${when.getFullYear()}`;
}

/**
 * WHEN A MESSAGE WAS FILED, in his local time and never as ISO.
 *
 * `asked` is the note's own front matter, which is sometimes a date alone
 * ("2026-09-18"); the core turns that into midnight UTC for its sort, and
 * drawing that as a clock time would show him an hour nobody filed at. So a
 * date alone is said as a date. `timestamp` is seconds since the epoch.
 */
export function searchWhen(asked: string, timestamp: number, now: number): string {
  const dateOnly = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(asked);
  const today = new Date(now);
  if (dateOnly) {
    const when = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    const days = Math.round((startOfDay(now) - when.getTime()) / DAY_MS);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return dateWords(when, today);
  }
  const at = timestamp * 1000;
  if (!Number.isFinite(at)) return '';
  const ms = now - at;
  if (ms >= 0 && ms < 60_000) return 'just now';
  if (ms >= 0 && ms < 60 * 60_000) return `${Math.floor(ms / 60_000)} min ago`;
  const when = new Date(at);
  const time = `${twoDigits(when.getHours())}:${twoDigits(when.getMinutes())}`;
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS);
  if (days === 0) return time;
  if (days === 1) return `Yesterday ${time}`;
  if (days > 1 && days < 7) return `${WEEKDAYS[when.getDay()]} ${time}`;
  return `${dateWords(when, today)} ${time}`;
}

/** The kinds the core's thumbnail service draws (FileThumbnail's list). */
const PREVIEWABLE = /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|avif|pdf|mp4|mov|m4v|webm|mkv|avi)$/i;

export function mediaHasPreview(path: string): boolean {
  return PREVIEWABLE.test(bare(path));
}
