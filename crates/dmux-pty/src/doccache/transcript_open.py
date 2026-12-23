# Read the transcript tail and recent turns in one bounded response. The
# supplied padding and turn readers are also used by the separate range reads.
# argv: pad_program walk_program home tail_bytes show cap walk_bytes path... The first path is the lane's live
# transcript; any after it are earlier sessions newest first (the walk lists the lane's folder itself past them).
#
# What it prints, at most `cap` bytes in all:
#   DMUX-OPEN <tail start> <file size> <his turns among the tail's whole lines>
#   <the tail's padded bytes, base64, one line>
#   the walk's own lines, unchanged, from DMUX-TURNS to DMUX-TURNS-END: only when the tail holds fewer of his turns than
#     the chat draws (`show`), walking below the tail's first whole line with at most `walk_bytes` walked
#   R <path index> <from> <to> <padded bytes, base64>: at most two, only when the tail holds none of his turns: his
#     newest turn whole, or his row and the end of the turn (where the lane's answer is), or, for a turn that runs on
#     into the tail (whose answer the tail carries), his row alone
#   DMUX-OPEN-END
import base64, io, os, sys
from contextlib import redirect_stdout

# A turn that runs on into the tail is sent whole only when it is this short: past it his row alone (the tail holds the
# lane's answer), so the common reply stays small on his link.
WHOLE_SMALL = 8192
# The end of a turn whose answer lies before the tail is sent only when at least this much of it fits; else none of
# the turn is sent and the chat reads it as it always did.
END_LEAST = 8192
# What two range lines cost beside their bytes.
RANGE_LINES = 2 * 64


def capture(run):
    out = io.StringIO()
    with redirect_stdout(out):
        try:
            run()
        except SystemExit:
            pass
    return out.getvalue()


def with_argv(argv, run):
    saved = sys.argv
    sys.argv = argv
    try:
        return capture(run)
    finally:
        sys.argv = saved


def raw(path, start, take):
    with open(path, 'rb') as f:
        f.seek(start)
        return f.read(take)


def padded(pad, path, start, take):
    """The chat's own range read: the pad step run unchanged, or the raw bytes when it cannot answer (the range read's
    shell falls back the same way)."""
    if take <= 0:
        return b''
    try:
        scope = {'__name__': '__dmux_pad__'}
        text = with_argv(['pad', path, str(start), str(take)], lambda: exec(compile(pad, '<dmux-pad>', 'exec'), scope))
        data = base64.b64decode(text.strip()) if text.strip() else b''
        if len(data) == take:
            return data
    except Exception:
        pass
    return raw(path, start, take)


def kept_range(scope, path, start, take):
    """A range of an earlier session kept compressed (`<session>.jsonl.gz`), opened by the walk's own `open_session`, as
    raw bytes (the range read's own fallback); none when the kept copy cannot be opened, so the chat reads it as it
    always did and the range read names why."""
    f = scope['open_session'](path)
    if f is None:
        return b''
    with f:
        f.seek(start)
        return f.read(take)


def walk_scope(walk):
    """The walk program's own functions, its last line (`main()`) left out so it is called when wanted."""
    body = walk.rstrip()
    if not body.endswith('\nmain()'):
        return None
    scope = {'__name__': '__dmux_walk__'}
    exec(compile(body[:-len('main()')], '<dmux-walk>', 'exec'), scope)
    return scope


def main():
    pad, walk, home = sys.argv[1], sys.argv[2], sys.argv[3]
    tail_bytes, show, cap, walk_bytes = (int(v) for v in sys.argv[4:8])
    paths = sys.argv[8:]
    root = os.path.realpath(os.path.join(home, 'projects'))
    if not os.path.isdir(root):
        print('DMUX-ERR that seat home has no projects directory')
        return
    live = paths[0] if paths else ''
    real = os.path.realpath(live) if live else ''
    if not live or not (real.startswith(root + os.sep) and os.path.isfile(real) and os.access(real, os.R_OK)):
        print('DMUX-ERR no such transcript on this host')
        return
    scope = walk_scope(walk)
    if scope is None:
        print('DMUX-ERR the walk for his turns cannot be called')
        return
    size = os.stat(real).st_size
    start = max(0, size - tail_bytes)
    tail = padded(pad, live, start, size - start)
    if len(tail) != size - start:
        print('DMUX-ERR the transcript changed while it was read')
        return
    # The tail's whole lines, as the chat cuts them (lib/laneChatFollow `linesFrom`): a range that starts inside a line
    # drops that line, and the piece after the last break is a line still being written.
    if start > 0:
        nl = tail.find(b'\n')
        cut = nl + 1 if nl != -1 else len(tail)
    else:
        cut = 0
    before = start + cut
    pieces = tail[cut:].split(b'\n')
    pieces.pop()
    held = 0
    for line in pieces:
        if not scope['candidate'](line):
            continue
        row = scope['parse'](line)
        if row is not None and scope['opener'](row) == 'typed':
            held += 1
    out = ['DMUX-OPEN %d %d %d' % (start, size, held), base64.b64encode(tail).decode('ascii')]
    files = {i: p for i, p in enumerate(paths)}
    newest = None
    if held < show:
        want = min(50, max(1, show - held) + 5)
        argv = ['walk', home, '--bytes', str(walk_bytes), str(before), '0', str(want)] + paths
        text = with_argv(argv, scope['main']).strip()
        lines = text.split('\n') if text else []
        if len(lines) >= 2 and lines[0].startswith('DMUX-TURNS') and lines[-1].startswith('DMUX-TURNS-END '):
            out += lines
            folder = os.path.dirname(live)
            for line in lines[1:-1]:
                w = line.split()
                if len(w) == 3 and w[0] == 'F':
                    files[int(w[1])] = os.path.join(home, 'projects', w[2]) if '/' in w[2] else os.path.join(folder, w[2])
                elif len(w) == 7 and w[0] == 'T' and newest is None:
                    newest = (int(w[1]), int(w[2]), int(w[3]), int(w[4]))
    ranges = []
    if held == 0 and newest is not None and newest[0] in files:
        index, t_start, row_end, t_end = newest
        path = files[index]
        joined = index == 0 and t_end >= before
        to = before if joined else t_end
        used = sum(len(line) + 1 for line in out) + len('DMUX-OPEN-END\n') + RANGE_LINES
        room = max(0, (cap - used) * 3 // 4)
        span, row = to - t_start, row_end - t_start
        if span <= min(room, WHOLE_SMALL) or (not joined and span <= room):
            asked = [(t_start, to)]
        elif row <= room and joined:
            asked = [(t_start, row_end)]
        elif row <= room and room - row >= END_LEAST:
            asked = [(t_start, row_end), (to - (room - row), to)]
        else:
            asked = []
        for a, b in asked:
            data = kept_range(scope, path, a, b - a) if path.endswith(scope['KEPT']) else padded(pad, path, a, b - a)
            if len(data) != b - a:
                ranges = []
                break
            ranges.append('R %d %d %d %s' % (index, a, b, base64.b64encode(data).decode('ascii')))
    out += ranges
    out.append('DMUX-OPEN-END')
    text = '\n'.join(out) + '\n'
    if len(text) > cap and ranges:
        out = out[:len(out) - len(ranges) - 1] + ['DMUX-OPEN-END']
        text = '\n'.join(out) + '\n'
    sys.stdout.write(text)


main()
