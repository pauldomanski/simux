# A CODEX LANE'S CHAT, READ WHERE THE BYTES ARE. The far side of `codex_rollout` (crates/dmux-pty/src/doccache/codex_rollout.rs).
#
# A Codex session is one rollout-*.jsonl under $CODEX_HOME/sessions/YYYY/MM/DD. Almost all of its bytes are pictures and
# tool output the chat never draws (measured: tool output and pictures are over 97 percent of a session, single lines reach
# 18 MB), so this program never sends a raw line. It finds the lane's session, walks it here, drops the lines the chat has
# no use for, cuts what is left to its words, and prints one small JSON line per row. The app maps those lines to chat rows
# in Rust; this program knows no chat row, only what is too big to send.
#
# argv: lane path find from before cap
#   path        the session read last, or -
#   find        1 to look for the lane's session again before reading
#   from        read forward from this line start, or -
#   before      read the newest rows below this line start, or -
#   cap         the most bytes of rows one reply carries
#
# What it prints:
#   DMUX-CODEX {"path":..,"by":..,"start":N,"next":N,"size":N,"more":bool,"earlier":[..]}
#   L <byte offset of the line> <the line, cut, ASCII JSON>   one per row, oldest first
#   DMUX-CODEX-END
# or DMUX-CODEX-NONE when the lane has no session here, or DMUX-ERR <words>. `start` is the first byte this read covers
# and `next` the byte after its last whole line: a line still being written is left for the next read. A session lookup returns an empty earlier-session list.
import collections, json, os, re, subprocess, sys

# The most bytes one read walks to find the newest rows.
WALK_MOST = 64 << 20
# A line longer than this has its pictures cut out as bytes before it is parsed.
LINE_MOST = 1 << 20
# A line still longer than this after that is not parsed at all: its kind and tool id are read from its head.
PARSE_MOST = 8 << 20
# Most characters of one text kept, and of a tool's output, which only ever says how the tool ended.
TEXT_MOST = 64 * 1024
OUTPUT_MOST = 400
# Fields no row ever reads.
DROP = {'image_url', 'encrypted_content', 'aggregated_output', 'formatted_output', 'stdout', 'stderr', 'result',
        'internal_chat_message_metadata_passthrough', 'base_instructions', 'metadata'}
# Lines no row is made from, by their own type, and the events a row is made from. A type this list does not know is
# still sent: this list only saves bytes, and the reader skips what it cannot map.
SKIP_LINES = {'turn_context', 'world_state', 'token_usage_record', 'inter_agent_communication_metadata'}
KEEP_EVENTS = {'task_complete', 'turn_aborted'}
KIND = re.compile(rb'"type":"([a-z_]+)"(?:,"payload":\{"type":"([a-zA-Z_]+)")?')
PICTURE = re.compile(rb'"data:[^"]*"')
SEALED = re.compile(rb'"encrypted_content":"[^"]*"')
CALL_ID = re.compile(rb'"call_id":"([^"]{1,200})"')
STAMP = re.compile(rb'"timestamp":"([^"]{1,64})"')
ROLLOUT = re.compile(r'^rollout-.*\.jsonl$')
# A rollout's first bytes name who started it. Rounds and helpers share a lane's folder and are never the lane.
CWD = re.compile(rb'"cwd":"((?:[^"\\]|\\.)*)"')
ROUND = re.compile(rb'"source":"exec"|"source":\{"subagent|"thread_source":"subagent"|"originator":"codex_exec"')
HEAD_BYTES = 16384
# The most session heads one look reads.
LOOK_MOST = 600


# Each helper tool (tmux, ps, lsof) gets 2 seconds on a host; a test on a loaded machine may ask for more.
try:
    TOOL_SECONDS = float(os.environ.get('DMUX_CODEX_TOOL_SECONDS') or 2)
except ValueError:
    TOOL_SECONDS = 2.0


def run(argv):
    try:
        done = subprocess.run(argv, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=TOOL_SECONDS)
    except (OSError, subprocess.SubprocessError):
        return ''
    return done.stdout.decode('utf-8', 'replace')


def is_rollout(path):
    return bool(ROLLOUT.match(os.path.basename(path))) and os.sep + 'sessions' + os.sep in path and os.path.isfile(path)


def head_of(path):
    try:
        with open(path, 'rb') as f:
            return f.read(HEAD_BYTES)
    except OSError:
        return b''


def is_round(path):
    return ROUND.search(head_of(path)) is not None


def pane_of(lane):
    """The pid and working folder of the lane's first pane; (None, '') where tmux does not know it."""
    text = run(['tmux', 'list-panes', '-t', '=%s:' % lane, '-F', '#{pane_pid}\t#{pane_current_path}'])
    first = text.split('\n')[0].split('\t')
    if len(first) == 2 and first[0].isdigit():
        return int(first[0]), first[1]
    return None, ''


def codex_under(pid):
    """Every process named codex at or under this pid. POSIX ps, so the same on Linux and on every Mac."""
    if pid is None:
        return []
    kids, names = {}, {}
    for line in run(['ps', '-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'comm=']).split('\n'):
        parts = line.split(None, 2)
        if len(parts) == 3 and parts[0].isdigit() and parts[1].isdigit():
            kids.setdefault(int(parts[1]), []).append(int(parts[0]))
            names[int(parts[0])] = os.path.basename(parts[2].strip())
    found, todo, seen = [], [pid], set()
    while todo and len(seen) < 512:
        at = todo.pop()
        if at in seen:
            continue
        seen.add(at)
        if names.get(at, '').startswith('codex'):
            found.append(at)
        todo.extend(kids.get(at, []))
    return found


def open_rollouts(pids):
    """The rollouts these processes hold open: /proc where there is one, else lsof, which every Mac carries."""
    held = set()
    for pid in pids:
        folder = '/proc/%d/fd' % pid
        try:
            names = os.listdir(folder)
        except OSError:
            names = None
        if names is None:
            for line in run(['lsof', '-a', '-p', str(pid), '-Fn']).split('\n'):
                if line.startswith('n') and is_rollout(line[1:]):
                    held.add(line[1:])
            continue
        for name in names:
            try:
                target = os.readlink(os.path.join(folder, name))
            except OSError:
                continue
            if is_rollout(target):
                held.add(target)
    return held


def home_of(pid):
    """CODEX_HOME as this process started with it, or none. Nothing else of its environment is read out."""
    try:
        with open('/proc/%d/environ' % pid, 'rb') as f:
            for item in f.read().split(b'\0'):
                if item.startswith(b'CODEX_HOME='):
                    return item[len(b'CODEX_HOME='):].decode('utf-8', 'replace')
            return None
    except OSError:
        pass
    found = re.search(r'(?:^|\s)CODEX_HOME=(\S+)', run(['ps', 'eww', '-o', 'command=', '-p', str(pid)]))
    return found.group(1) if found else None


def same_folder(raw, cwd):
    try:
        said = json.loads('"' + raw.decode('utf-8', 'replace') + '"')
    except ValueError:
        return False
    return os.path.realpath(said) == cwd


def by_folder(homes, cwd):
    """The newest session started in this folder that is not a round or a helper, walking the dated folders newest first."""
    looked = 0
    real = os.path.realpath(cwd)
    for home in homes:
        root = os.path.join(home, 'sessions')
        for year in names_down(root):
            for month in names_down(os.path.join(root, year)):
                for day in names_down(os.path.join(root, year, month)):
                    folder = os.path.join(root, year, month, day)
                    for name in names_down(folder):
                        if not ROLLOUT.match(name):
                            continue
                        looked += 1
                        if looked > LOOK_MOST:
                            return None
                        path = os.path.join(folder, name)
                        head = head_of(path)
                        said = CWD.search(head)
                        if said is not None and ROUND.search(head) is None and same_folder(said.group(1), real):
                            return path
    return None


def names_down(folder):
    try:
        return sorted(os.listdir(folder), reverse=True)
    except OSError:
        return []


def find(lane):
    """Find a session opened by the process or started in the lane's working folder."""
    pid, cwd = pane_of(lane)
    pids = codex_under(pid)
    live = [path for path in open_rollouts(pids) if not is_round(path)]
    if live:
        return max(live, key=os.path.getmtime), 'live'
    if not cwd:
        return None, ''
    homes = [home_of(p) for p in pids] + [os.environ.get('CODEX_HOME'), os.path.join(os.path.expanduser('~'), '.codex')]
    seen = []
    for home in homes:
        if home and home not in seen:
            seen.append(home)
    return by_folder(seen, cwd), 'folder'


def cut(value, most):
    if isinstance(value, str):
        return value[:most]
    if isinstance(value, list):
        return [cut(item, most) for item in value]
    if isinstance(value, dict):
        kept = {}
        for key, item in value.items():
            if key not in DROP:
                kept[key] = cut(item, OUTPUT_MOST if key == 'output' else most)
        return kept
    return value


def stub(line):
    """A line too long to parse: its tool id and stamp, so the step it ended still ends."""
    kind = KIND.search(line, 0, 512)
    call = CALL_ID.search(line, 0, 2048)
    if kind is None or call is None or kind.group(2) is None:
        return None
    stamp = STAMP.search(line, 0, 512)
    return json.dumps({
        'timestamp': stamp.group(1).decode('ascii', 'replace') if stamp else None, 'type': kind.group(1).decode('ascii'),
        'payload': {'type': kind.group(2).decode('ascii'), 'call_id': call.group(1).decode('ascii', 'replace')},
    }, separators=(',', ':'))


def session_began(line):
    """A session's head as its two stamps: the words a session starts with are told by how soon they came."""
    if len(line) > PARSE_MOST:
        return None
    try:
        row = json.loads(line.decode('utf-8', 'replace'))
        began = row['payload']['timestamp']
    except (ValueError, KeyError, TypeError):
        return None
    return json.dumps({'timestamp': row.get('timestamp'), 'type': 'session_meta', 'payload': {'timestamp': began}}, separators=(',', ':'))


def slim(line):
    """One rollout line as the reply carries it, or None when no row is made from it."""
    kind = KIND.search(line, 0, 512)
    if kind is not None:
        top = kind.group(1).decode('ascii')
        if top == 'session_meta':
            return session_began(line)
        if top in SKIP_LINES:
            return None
        if top == 'event_msg' and (kind.group(2) or b'').decode('ascii') not in KEEP_EVENTS:
            return None
    if b'"role":"developer"' in line[:512]:
        return None
    if len(line) > LINE_MOST:
        line = SEALED.sub(b'"encrypted_content":""', PICTURE.sub(b'""', line))
    if len(line) > PARSE_MOST:
        return stub(line)
    try:
        row = json.loads(line.decode('utf-8', 'replace'))
    except ValueError:
        return None
    if not isinstance(row, dict):
        return None
    return json.dumps(cut(row, TEXT_MOST), separators=(',', ':'))


def whole_lines(f, begin, stop):
    """(offset, line) for each whole line from the line start `begin` up to `stop`."""
    f.seek(begin)
    at = begin
    while at < stop:
        line = f.readline()
        if not line.endswith(b'\n'):
            return
        yield at, line
        at += len(line)


def line_start_at_or_after(f, at):
    if at <= 0:
        return 0
    f.seek(at - 1)
    f.readline()
    return f.tell()


def read_forward(f, begin, size, cap):
    rows, used, end, more = [], 0, begin, False
    for at, line in whole_lines(f, begin, size):
        text = slim(line)
        if text is not None:
            if rows and used + len(text) > cap:
                more = True
                break
            rows.append((at, text))
            used += len(text) + 32
        end = at + len(line)
    return rows, begin, end, more


def read_newest(f, stop, cap):
    begin = line_start_at_or_after(f, max(0, stop - WALK_MOST))
    rows, used, end, start = collections.deque(), 0, begin, begin
    for at, line in whole_lines(f, begin, stop):
        end = at + len(line)
        text = slim(line)
        if text is None:
            continue
        rows.append((at, text))
        used += len(text) + 32
        while used > cap and len(rows) > 1:
            gone = rows.popleft()
            used -= len(gone[1]) + 32
            start = rows[0][0]
    return list(rows), start, end, False


def main():
    lane, path, again, start_at, before, cap = sys.argv[1:7]
    by = 'asked'
    looked = path == '-' or again == '1'
    if looked:
        found, how = find(lane)
        if found is not None:
            if found != path:
                start_at = '-'
            path, by = found, how
        elif path == '-':
            print('DMUX-CODEX-NONE')
            return
    real = os.path.realpath(path)
    if not is_rollout(path) or not ROLLOUT.match(os.path.basename(real)):
        print('DMUX-ERR that is not a Codex session on this host')
        return
    size = os.path.getsize(real)
    with open(real, 'rb') as f:
        if before != '-':
            rows, start, end, more = read_newest(f, min(int(before), size), int(cap))
        elif start_at == '-' or int(start_at) > size:
            rows, start, end, more = read_newest(f, size, int(cap))
        else:
            rows, start, end, more = read_forward(f, int(start_at), size, int(cap))
    # A line finished while it was read may end past the size taken before the read.
    size = max(size, end)
    head = {'path': path, 'by': by, 'start': start, 'next': end, 'size': size, 'more': more}
    if looked:
        head['earlier'] = []
    out = ['DMUX-CODEX ' + json.dumps(head)]
    out += ['L %d %s' % row for row in rows]
    out.append('DMUX-CODEX-END')
    sys.stdout.write('\n'.join(out) + '\n')


main()
