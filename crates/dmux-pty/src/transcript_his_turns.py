# Read user turns from transcripts in the selected account's projects directory.
# A cursor records the session and byte offset for the next bounded read. A
# compressed transcript is expanded to a temporary file before offsets are read.
# The stream starts with DMUX-TURNS, followed by session paths (F), turn ranges
# (T), optional user words (W), and a DMUX-TURNS-END record with the next cursor.
import json, os, re, sys, time

T0 = time.time()
DEADLINE = 6.0
BYTES_MOST = 256 << 20
SESSION_FILE = re.compile(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.jsonl(?:\.gz)?\Z')
KEPT = '.jsonl.gz'
# doccache.rs KEPT_OPEN_MOST: the most bytes a kept compressed transcript may hold once opened (512 MiB).
KEPT_MOST = 536870912
BLOCK = 1 << 20
HEAD_BYTES = 8192

# The white space JavaScript's trim() and \s know, so a trim here is the app's trim.
WS = '\t\n\x0b\x0c\r \xa0                　﻿'
S = r'[\t\n\x0b\x0c\r \xa0  -     　﻿]'
NS = r'[^\t\n\x0b\x0c\r \xa0  -     　﻿]'
W = '[A-Za-z0-9_]'

PASTE_OPEN = re.compile(r'<pasted_content[^>]*>')
PASTE_CLOSE = re.compile(r'</pasted_content[^>]*>')
IMAGE_MARK = re.compile(r'\[Image #[0-9]+\][ \t]*')
BLANKS = re.compile(r'\n{3,}')
CRLF = re.compile(r'\r\n?')
MID_PREFACE = re.compile(r'<system-reminder>' + S + r'*The user sent a new message while you were working:[ \t]*\n')
REMINDER_END = re.compile(r'</system-reminder>' + S + r'*\Z')
MID_ADVICE = re.compile(r'\n' + S + r'*(?:This is how Claude Code surfaces messages|IMPORTANT: After completing your current task)[\s\S]*\Z')
CROSS_HEADER = re.compile(r'\[cross-lane message from [A-Za-z0-9][A-Za-z0-9_.-]* at [0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}(?::[0-9]{2})?Z\]\Z')
SESSION_TAG = re.compile(r'<cross-session-message(?!' + W + r')[^>]*>')
TEAMMATE_TAG = re.compile(r'<teammate-message(?!' + W + r')[^>]*>')
LEAD_PROMPT = re.compile(r'THE LEAD \([^)\n]*(?<!' + W + r')the handoff watch(?!' + W + r')[^)\n]*\):')
ESTATE_RESUMED = re.compile(r'Session resumed for lane ' + NS + r'+ on ' + NS + r'+ at ')
ESTATE_STEWARD = re.compile(r'You are the successor ' + NS + r'+ lane steward after ')
ESTATE_MOVED = re.compile(r'Moved from the old seat to ' + NS + r'+ after the seat neared its cap; this conversation continues here\.')
NOT_HIS_TAG = re.compile(r'<(?:task-notification|command-|local-command|cross-session-|teammate-message|agent-message)')
STAMP = re.compile(r'[0-9A-Za-z:.+-]{1,40}\Z')
WORDS_MOST = 2000


def trim(s):
    return s.strip(WS)


def obj(v):
    return v if isinstance(v, dict) else None


def user_words(content):
    """lib/laneChat userWords: a string as it is, else the text blocks joined, an empty piece for any other block."""
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ''
    out = []
    for item in content:
        b = obj(item)
        out.append(b['text'] if b is not None and b.get('type') == 'text' and isinstance(b.get('text'), str) else '')
    return '\n'.join(out)


def has_tool_result(content):
    return isinstance(content, list) and any(obj(i) is not None and i.get('type') == 'tool_result' for i in content)


def clean_you_words(t):
    t = PASTE_CLOSE.sub('', PASTE_OPEN.sub('', t))
    return trim(BLANKS.sub('\n\n', IMAGE_MARK.sub('', t)))


def other_words(t):
    c = CRLF.sub('\n', t).lstrip(WS)
    m = MID_PREFACE.match(c)
    if m is not None:
        c = MID_ADVICE.sub('', REMINDER_END.sub('', c[m.end():], count=1), count=1)
    return clean_you_words(c)


def estate_line(t):
    c = t.lstrip(WS)
    return (c.startswith('You are the successor session after ') or ESTATE_RESUMED.match(c) is not None
            or ESTATE_STEWARD.match(c) is not None or ESTATE_MOVED.match(c) is not None)


def not_his_message(t):
    """lib/laneChat notHisMessage(...) !== null: another lane's mail, another session's or a teammate's message, the
    box's handoff watch prompt, a saved automated seed or resume line."""
    ow = other_words(t)
    if CROSS_HEADER.match(trim(ow.split('\n')[0])) is not None:
        return True
    if SESSION_TAG.match(ow) is not None or TEAMMATE_TAG.match(ow) is not None or LEAD_PROMPT.match(ow) is not None:
        return True
    return estate_line(ow)


def not_his(t):
    c = other_words(t)
    return (NOT_HIS_TAG.match(c) is not None or c.startswith('[cross-lane message') or LEAD_PROMPT.match(c) is not None
            or estate_line(c))


def is_human_row(row):
    if row.get('type') != 'user' or row.get('isMeta') is True or row.get('isSidechain') is True:
        return False
    if row.get('isCompactSummary') is True:
        return False
    message = obj(row.get('message'))
    if message is None:
        return False
    content = message.get('content')
    if has_tool_result(content):
        return False
    words = trim(user_words(content))
    if words == '' and isinstance(content, list) and any(obj(i) is not None and i.get('type') == 'image' for i in content):
        origin = obj(row.get('origin'))
        return (origin is not None and origin.get('kind') == 'human') or row.get('promptSource') in ('typed', 'queued')
    if words == '' or words.startswith('[Request interrupted'):
        return False
    if not_his_message(words):
        return False
    origin = obj(row.get('origin'))
    if origin is not None and isinstance(origin.get('kind'), str):
        return origin.get('kind') == 'human'
    if isinstance(row.get('promptSource'), str):
        return row.get('promptSource') in ('typed', 'queued')
    if isinstance(row.get('turnOrigin'), str):
        return row.get('turnOrigin') == 'human'
    return not words.startswith('<') and not words.startswith('Caveat:')


def his_attachment(row):
    if row.get('type') != 'attachment' or row.get('isSidechain') is True:
        return None
    a = obj(row.get('attachment'))
    if a is None or a.get('type') != 'queued_command' or a.get('commandMode') != 'prompt':
        return None
    origin = obj(a.get('origin'))
    if origin is not None:
        if origin.get('kind') != 'human':
            return None
    elif a.get('humanTurn') is not True:
        return None
    prompt = a.get('prompt')
    if not isinstance(prompt, (str, list)):
        return None
    return None if not_his(user_words(prompt)) else a


def message_content(row):
    message = obj(row.get('message'))
    return None if message is None else message.get('content')


def opener(row):
    """What this row opens in the chat's scan: 'cross' (a message that is not his), 'typed' (his own, drawn: typed in the
    box or sent from the inbox), or None."""
    if row.get('type') == 'user' and row.get('isMeta') is not True and row.get('isSidechain') is not True:
        content = message_content(row)
        if not has_tool_result(content) and not_his_message(user_words(content)):
            return 'cross'
    a = his_attachment(row)
    if a is None and not is_human_row(row):
        return None
    return 'typed'


def his_words(row):
    """The words of a row `opener` read as his ('typed'), as the chat reads them (lib/laneChat `otherWords`)."""
    a = his_attachment(row)
    return other_words(user_words(a.get('prompt') if a is not None else message_content(row)))


def parse(line):
    try:
        row = json.loads(line.decode('utf-8', 'replace'))
    except ValueError:
        return None
    return obj(row)


def candidate(line):
    """A row that could open a turn: the app's own cheap test (lib/laneChatFollow `mayOpen`)."""
    return (b'"type":"user"' in line and b'"tool_use_id"' not in line) or b'"queued_command"' in line


def backward_lines(f, limit):
    """Every whole line below `limit`, newest first, as (offset, bytes); bytes after the last newline are left out."""
    pos = limit
    buf = b''
    started = False
    while pos > 0:
        step = min(BLOCK, pos)
        pos -= step
        f.seek(pos)
        buf = f.read(step) + buf
        if not started:
            k = buf.rfind(b'\n')
            if k == -1:
                continue
            buf = buf[:k + 1]
            started = True
        parts = buf.split(b'\n')
        whole = parts[:-1] if pos == 0 else parts[1:-1]
        at = pos if pos == 0 else pos + len(parts[0]) + 1
        starts = []
        for piece in whole:
            starts.append(at)
            at += len(piece) + 1
        for i in range(len(whole) - 1, -1, -1):
            yield starts[i], whole[i]
        buf = b'' if pos == 0 else parts[0] + b'\n'


def turn_end(f, start, bound):
    """Where the chat's scan opens its next turn after his row at `start`, at or before `bound` (his or another lane's
    next row, found by the walk), and whether the lane's run had ended there. lib/laneChat `feedChatLines`: a run the lane
    starts itself (a prompt or a timer's fire once its last run ended) opens a turn of its own."""
    f.seek(start)
    f.readline()
    at = f.tell()
    ended = False
    while at < bound:
        line = f.readline()
        if not line:
            break
        here = at
        at += len(line)
        if at > bound:
            break
        if not (b'"type":"assistant"' in line or b'"type":"user"' in line or b'"type":"system"' in line):
            continue
        row = parse(line)
        if row is None:
            continue
        kind = row.get('type')
        if kind == 'assistant':
            message = obj(row.get('message'))
            if message is not None and message.get('model') == '<synthetic>':
                continue
            ended = message is not None and message.get('stop_reason') in ('end_turn', 'stop_sequence')
        elif kind == 'user':
            content = message_content(row)
            if has_tool_result(content):
                ended = False
            elif row.get('isMeta') is True:
                pass
            else:
                interrupt = trim(user_words(content)).startswith('[Request interrupted')
                if not interrupt and ended:
                    return here, True
                ended = interrupt
        elif kind == 'system':
            if row.get('subtype') == 'turn_duration':
                ended = True
            elif row.get('subtype') == 'scheduled_task_fire':
                if ended:
                    return here, True
                ended = False
    return bound, ended


def agent_name(line):
    if b'"agent-name"' not in line:
        return None
    row = parse(line)
    if row is not None and row.get('type') == 'agent-name' and isinstance(row.get('agentName'), str) and row['agentName'] != '':
        return row['agentName']
    return None


def newest_agent(f, size):
    for _, line in backward_lines(f, size):
        name = agent_name(line)
        if name is not None:
            return name
        if time.time() - T0 > DEADLINE:
            return None
    return None


def head_agent(f):
    f.seek(0)
    for line in f.read(HEAD_BYTES).split(b'\n'):
        name = agent_name(line)
        if name is not None:
            return name
    return None


def plain_twin(path):
    """The plain transcript a kept compressed one stands for; a plain path as it is."""
    return path[:-3] if path.endswith(KEPT) else path


def open_session(path):
    """A session transcript as a file to seek in: a plain one as it is, a kept compressed one opened by `gzip -dc` into a
    temporary file. None when a kept one is damaged or cut short (gzip's exit is not 0; GNU's 2, a warning, counts, since
    only a clean copy keeps every offset true), larger than KEPT_MOST once opened, or this host has no gzip."""
    global T0
    if not path.endswith(KEPT):
        return open(path, 'rb')
    import subprocess, tempfile
    began = time.time()
    out = tempfile.TemporaryFile()
    try:
        proc = subprocess.Popen(['gzip', '-dc', path], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    except OSError:
        out.close()
        return None
    total = 0
    whole = True
    while True:
        block = proc.stdout.read(BLOCK)
        if not block:
            break
        total += len(block)
        if total > KEPT_MOST:
            whole = False
            proc.kill()
            break
        out.write(block)
    proc.stdout.close()
    if proc.wait() != 0 or not whole:
        out.close()
        return None
    out.flush()
    out.seek(0)
    T0 += time.time() - began
    return out


def listed_after(paths, roots):
    """Other sessions under the selected account, ordered by the same key as the cursor anchor."""
    handed = set(plain_twin(os.path.realpath(p)) for p in paths)
    rows = []
    for root in roots:
        with os.scandir(root) as folders:
            names = sorted(e.name for e in folders if e.is_dir(follow_symlinks=False))
        for slug in names:
            folder = os.path.join(root, slug)
            with os.scandir(folder) as entries:
                for entry in entries:
                    path = os.path.join(folder, entry.name)
                    if SESSION_FILE.match(entry.name) is None or plain_twin(path) in handed:
                        continue
                    if path.endswith(KEPT) and os.path.exists(plain_twin(path)):
                        continue
                    if entry.is_file(follow_symlinks=False):
                        rows.append((-entry.stat(follow_symlinks=False).st_mtime_ns, path))
    rows.sort()
    if len(paths) > 1 and paths[-1] != paths[0]:
        anchor = (-os.stat(paths[-1]).st_mtime_ns, os.path.realpath(paths[-1]))
        rows = [r for r in rows if r > anchor]
    return [r[1] for r in rows]


def listed_name(path, root, folder):
    if os.path.dirname(path) == os.path.realpath(folder):
        return os.path.basename(path)
    return os.path.relpath(path, root)


def main():
    home = sys.argv[1]
    args = sys.argv[2:]
    budget = BYTES_MOST
    bound = None
    words = False
    while args and args[0].startswith('--'):
        if args[0] == '--words':
            words = True
            args = args[1:]
            continue
        if args[0] == '--bytes':
            budget = max(1, int(args[1]))
        elif args[0] == '--bound':
            bound = int(args[1])
        else:
            print('DMUX-ERR the walk was asked something it does not know')
            return
        args = args[2:]
    before, start_at, want = args[0], int(args[1]), int(args[2])
    paths = args[3:]
    root = os.path.realpath(os.path.join(home, 'projects'))
    if root != os.path.join(os.path.realpath(home), 'projects'):
        print('DMUX-ERR that projects directory redirects outside the account')
        return
    if not os.path.isdir(root):
        print('DMUX-ERR that seat home has no projects directory')
        return

    roots = [root]

    def readable(p):
        real = os.path.realpath(p)
        return any(real.startswith(r + os.sep) for r in roots) and os.path.isfile(real) and os.access(real, os.R_OK)

    if not paths or not readable(paths[0]):
        print('DMUX-ERR no such transcript on this host')
        return
    live = open_session(paths[0])
    if live is None:
        print('DMUX-ERR that transcript was kept compressed and cannot be opened')
        return
    with live:
        agent = newest_agent(live, os.fstat(live.fileno()).st_size)
    print('DMUX-TURNS ' + (agent if agent is not None and re.match(r'[A-Za-z0-9_.-]{1,80}\Z', agent) else '-'))
    found = 0
    walked = 0
    seen = 0
    more = 0
    cursor = None
    folder = os.path.dirname(paths[0])
    order = list(range(start_at, len(paths)))
    listed = None
    named = len(paths)
    k = 0
    while True:
        if k == len(order):
            if listed is not None or agent is None:
                break
            listed = listed_after(paths, roots)
            order.extend(range(len(paths), len(paths) + len(listed)))
            if k == len(order):
                break
        index = order[k]
        k += 1
        path = paths[index] if index < len(paths) else listed[index - len(paths)]
        if index > 0:
            if path == paths[0]:
                continue
            if not readable(path):
                if any(os.path.realpath(path).startswith(r + os.sep) for r in roots):
                    print('DMUX-ERR a historical transcript could not be read')
                    return
                continue
        f = open_session(path)
        if f is None:
            continue
        with f:
            size = os.fstat(f.fileno()).st_size
            if index > 0 and (agent is None or head_agent(f) != agent):
                continue
            limit = size if index != start_at or before == '-' else min(int(before), size)
            nearest = bound if index == start_at and bound is not None and before != '-' else None
            turns = []
            stop = None
            cut = None
            for at, line in backward_lines(f, limit):
                if stop is None:
                    stop = at + len(line) + 1
                if walked >= budget or ((seen & 255) == 0 and time.time() - T0 > DEADLINE):
                    more = 1
                    cut = (at + len(line) + 1, nearest if nearest is not None else stop)
                    break
                walked += len(line) + 1
                seen += 1
                if not candidate(line):
                    continue
                row = parse(line)
                kind = None if row is None else opener(row)
                if kind is None:
                    continue
                if kind == 'typed':
                    stamp = row.get('timestamp')
                    said = his_words(row)[:WORDS_MOST] if words else None
                    turns.append((at, at + len(line) + 1, nearest, stamp if isinstance(stamp, str) and STAMP.match(stamp) else '-', said))
                    if found + len(turns) >= want:
                        more = 1
                        break
                nearest = at
            out = index
            if index >= len(paths):
                if not turns and cut is None:
                    continue
                out = named
                named += 1
                print('F %d %s' % (out, listed_name(path, root, folder)))
            for at, row_end, turn_bound, stamp, said in turns:
                end, ended = turn_end(f, at, turn_bound if turn_bound is not None else (stop if stop is not None else limit))
                print('T %d %d %d %d %d %s' % (out, at, row_end, end, 1 if ended else 0, stamp))
                if said is not None:
                    print('W ' + json.dumps(said, ensure_ascii=True))
            found += len(turns)
            if cut is not None:
                cursor = (out, cut[0], cut[1])
        if more:
            break
    tail = '' if cursor is None else ' %d %d %d' % cursor
    print('DMUX-TURNS-END %d %d %d%s' % (more, int((time.time() - T0) * 1000), walked, tail))


main()
