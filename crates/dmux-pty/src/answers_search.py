"""Read-only archive search, run once on the answers host with Python 3 stdlib."""
import base64
import datetime
import json
import os
from pathlib import Path
import re
import sys
import unicodedata


def scalar(value):
    value = value.strip()
    if value.startswith('"') and value.endswith('"'):
        try:
            return json.loads(value)
        except ValueError:
            return value[1:-1]
    if value.startswith("'") and value.endswith("'"):
        return value[1:-1].replace("''", "'")
    return value


def header(text):
    parts = re.split(r'^---\s*$', text, maxsplit=2, flags=re.M)
    return parts[1] if len(parts) == 3 and not parts[0].strip() else ''


def fields(text):
    return {m[1]: scalar(m[2]) for m in re.finditer(r'^(\w+):\s*(.*)$', header(text), re.M)}


def lead(text):
    # Match the inbox title rule. Skip headings, stop at a bullet and use the
    # first sentence of the first body line, keeping link text.
    parts = re.split(r'^---\s*$', text, maxsplit=2, flags=re.M)
    body = parts[2] if len(parts) == 3 and not parts[0].strip() else text
    for raw in body.split('\n'):
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        if re.match(r'[-*+]\s+', line):
            return ''
        line = re.sub(r'!?\[([^\]]*)\]\([^)]*\)', r'\1', line).strip()
        stop = re.match(r'([\s\S]*?[.!?])(?:\s|$)', line)
        said = (stop[1] if stop else line).strip()
        if said and len(line) > len(said):
            said += ' \u2026' if re.search(r'[.!?]["\')\]]?$', said) else '\u2026'
        return said
    return ''


def fold(text):
    return ''.join(c for c in unicodedata.normalize('NFKD', text).casefold()
                   if not unicodedata.combining(c))


EXT = r'(?:png|jpe?g|webp|gif|svg|bmp|tiff?|heic|avif|mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|ogg|pdf|zip|tgz|csv|xlsx?|docx?|pptx?|html?|json|md|txt)'
FILE = re.compile(r'\.' + EXT + r'(?:[?#].*)?$', re.I)
BARE = re.compile(r'(?:https?://|~/|/|\./|[\w.-]+/)[^\s<>`"\[\]()]+\.' + EXT + r'(?:[?#][^\s<>`"\[\]()]*)?', re.I)
KEY = re.compile(r'^\s*(?:-\s*)?(path|href|media|image|video|audio|screenshot|poster|compare|attachment|detail):\s*(.+)$')


def media_refs(text):
    out = []
    seen = set()

    def add(value, host=None, explicit=False):
        value = scalar(value).strip('`<>').rstrip('.,;')
        if not value or (not explicit and not FILE.search(value)):
            return
        if value.startswith(('data:', 'javascript:')):
            return
        key = (value, host)
        if key not in seen:
            seen.add(key)
            out.append({'path': value, 'host': host})

    # A list item owns its host and all its paths, including gallery items.
    blocks = re.split(r'(?m)(?=^\s*-\s+\w+:)', header(text))
    for block in blocks:
        declared = re.search(r'^\s*host:\s*(.+)$', block, re.M)
        host = scalar(declared[1]) if declared else None
        for line in block.splitlines():
            match = KEY.match(line)
            if match and (match[1] != 'detail' or scalar(match[2]).startswith(('/', '~/'))):
                add(match[2], host, True)

    # Do not split quoted paths with spaces. Avoid finding a second fragment
    # inside a structured reference already read above.
    for line in text.splitlines():
        if KEY.match(line):
            match = KEY.match(line)
            if not any(line in block for block in blocks) and (match[1] != 'detail' or scalar(match[2]).startswith(('/', '~/'))):
                add(match[2], explicit=True)
            continue
        for match in re.finditer(r'!?\[[^\]]*\]\(([^\n]+?)\)|`([^`\n]+)`|https?://[^\s<>`"\[\]()]+', line):
            value = match[1] or match[2] or match[0]
            add(value.strip('<>'))
            line = line.replace(match[0], ' ')
        for match in BARE.finditer(line):
            add(match[0])
    return out


def notes(root):
    """Every note under the answers root, with its replies, in no order."""
    if not root.exists():
        return
    for lane in root.iterdir():
        if not lane.is_dir() or lane.is_symlink() or not re.fullmatch(r'[A-Za-z0-9_-]+', lane.name):
            continue
        replies = {}
        changed = {}
        reply_dir = lane / 'replies'
        if reply_dir.is_dir() and not reply_dir.is_symlink():
            for reply in reply_dir.glob('*.md'):
                if reply.is_symlink():
                    continue
                text = reply.read_text(encoding='utf-8', errors='replace')
                parent = fields(text).get('replies', '')
                replies.setdefault(parent, []).append(text)
                changed[parent] = max(changed.get(parent, 0), reply.stat().st_mtime)
        for note in lane.glob('*.md'):
            if note.is_symlink() or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*\.md', note.name):
                continue
            modified = note.stat().st_mtime
            yield lane, note, modified, max(modified, changed.get(note.name, 0)), replies.get(note.name, [])


def row_of(lane, note, text, modified):
    meta = fields(text)
    asked = meta.get('asked') or meta.get('delivered') or meta.get('created') or datetime.datetime.fromtimestamp(modified, datetime.timezone.utc).isoformat()
    try:
        when = datetime.datetime.fromisoformat(asked.replace('Z', '+00:00'))
        timestamp = (when if when.tzinfo else when.replace(tzinfo=datetime.timezone.utc)).timestamp()
    except ValueError:
        timestamp = modified
    title = meta.get('question') or meta.get('title') or lead(text)
    if not title:
        title = next((scalar(m[1]) for m in re.finditer(r'^\s*(?:-\s*)?label:\s*(.+)$', header(text), re.M)), note.stem)
    return {'lane': lane.name, 'file': note.name, 'asked': asked, 'question': title, 'timestamp': timestamp}


def media_of(texts):
    media = []
    for text in texts:
        for item in media_refs(text):
            if item not in media:
                media.append(item)
    return media


def search(root, query, limit, media_only):
    terms = fold(query).split()
    rows = []
    for lane, note, modified, _, replies in notes(root):
        text = note.read_text(encoding='utf-8', errors='replace')
        combined = text + '\n' + '\n'.join(replies)
        haystack = fold(lane.name + '\n' + note.name + '\n' + combined) if terms else ''
        if not all(term in haystack for term in terms):
            continue
        row = row_of(lane, note, text, modified)
        row['_texts'] = [text, *replies]
        rows.append(row)
    rows.sort(key=lambda row: (-row['timestamp'], row['lane'], row['file']))
    found = []
    for row in rows:
        media = media_of(row.pop('_texts'))
        if media_only and not media:
            continue
        row['media'] = media
        found.append(row)
        if len(found) == limit:
            break
    return found


# What a note IS beyond its files, read from its own grammar: an eval asks a
# gallery, an eval or a pair question; a page delivers a page or a web address.
EVAL = re.compile(r'^\s*(?:-\s*)?kind:\s*["\']?(?:gallery|eval|pair)["\']?\s*$', re.M)
PAGE = re.compile(r'^\s*(?:-\s*)?kind:\s*["\']?(?:html|url|page|artifact)["\']?\s*$', re.M)


def index(root, since):
    """THE SEARCH INDEX, one entry per note: what search shows of it, its
    words (each distinct word once, folded, so a query word found in them is
    found in the note), what kind of note it is, and when it or a reply last
    changed. Only notes changed after `since` are sent; the total says how
    many notes exist, so the reader can tell a note has gone."""
    total = 0
    out = []
    for lane, note, modified, changed, replies in notes(root):
        total += 1
        if changed <= since:
            continue
        text = note.read_text(encoding='utf-8', errors='replace')
        row = row_of(lane, note, text, modified)
        row['media'] = media_of([text, *replies])
        head = header(text)
        row['kinds'] = [kind for kind, rule in (('eval', EVAL), ('page', PAGE)) if rule.search(head)]
        row['words'] = ' '.join(dict.fromkeys(fold(lane.name + '\n' + note.name + '\n' + text + '\n' + '\n'.join(replies)).split()))
        row['changed'] = changed
        out.append(row)
    return out, total


if __name__ == '__main__':
    query = base64.b64decode(sys.argv[1]).decode('utf-8')
    root = Path(os.environ['HOME']) / (sys.argv[4] if len(sys.argv) > 4 else '.dmux/answers')
    if len(sys.argv) > 6 and sys.argv[5] == 'index':
        entries, total = index(root, float(sys.argv[6]))
        for row in entries:
            print('DMUX-SEARCH ' + base64.b64encode(json.dumps(row).encode()).decode())
        print('DMUX-SEARCH-TOTAL ' + str(total))
    else:
        rows = search(root, query, int(sys.argv[2]), sys.argv[3] == '1')
        for row in rows:
            print('DMUX-SEARCH ' + base64.b64encode(json.dumps(row).encode()).decode())
    print('DMUX-SEARCH-END')
