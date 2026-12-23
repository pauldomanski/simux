# The far side of the Requests tray's read (speed build, 17 Oct 2026). Run as: python3 -c <this file> <asks file> <stamp held>.
#
# The asks file passed the doc pane's 4 MiB ceiling, so the tray read nothing. This keeps the file's meaning and drops
# only rows the tray's reducer can never see: in an ask that has several ordinary rows, the reducer reads the FIRST
# ordinary row (words, channel, title, topic, ref) and the LAST row (status and the rest), plus every amendment, so a
# row in between is dropped. A row is dropped only when its ask is proven to be in file order: every ordinary row of
# the ask carries all six required fields, ISO stamps ending in Z of one length, and updated_at never goes backwards.
# Everything else is kept whole: amendments, lines that are not ask objects, asks that break any of those conditions.
#
# Output, one of:
#   DMUX-ERR <words>                          the file is absent or unreadable
#   DMUX-FRESH                                the stamp the Mac holds is still the file's
#   DMUX-ASKS <stamp> <bytes> <pieces> <clean> then ONE line of base64: the kept lines, each "<line number>\t<line>"
import base64, json, os, re, sys

path, have = sys.argv[1], sys.argv[2]
REQUIRED = ('id', 'asked_at', 'words', 'owner', 'status', 'updated_at')
AMEND = 'operator_ask_amend@1'
ISO = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$')


def bad_constant(_):
    raise ValueError('constant')


if not os.path.isfile(path):
    print('DMUX-ERR no such file on this host')
    sys.exit(0)
if not os.access(path, os.R_OK):
    print('DMUX-ERR that file is not readable')
    sys.exit(0)
st = os.stat(path)
stamp = '%d:%d' % (st.st_mtime_ns, st.st_size)
if stamp == have:
    print('DMUX-FRESH')
    sys.exit(0)
with open(path, 'rb') as handle:
    data = handle.read()
text = data.decode('utf-8', 'replace')
pieces = text.split('\n')
clean = text == '' or text.endswith('\n')

entries = []  # [line, body, obj or None]
for index, piece in enumerate(pieces):
    body = piece.strip()
    if body == '':
        continue
    try:
        obj = json.loads(body, parse_constant=bad_constant)
    except ValueError:
        obj = None
    entries.append([index + 1, body, obj if isinstance(obj, dict) else None])


def is_text(value):
    return isinstance(value, str) and value.strip() != ''


groups = {}
for entry in entries:
    obj = entry[2]
    if obj is None or obj.get('schema') == AMEND:
        continue
    key = None
    if all(is_text(obj.get(f)) for f in REQUIRED):
        key = (obj['id'].strip(), obj['asked_at'].strip())
    groups.setdefault(key if key else ('\0bad', entry[0]), []).append(entry)

drop = set()
for key, rows in groups.items():
    if key[0] == '\0bad' or len(rows) < 3:
        continue
    stamps = [r[2]['updated_at'].strip() for r in rows]
    asked = [r[2]['asked_at'].strip() for r in rows]
    if not all(ISO.match(s) for s in stamps + asked):
        continue
    if len(set(len(s) for s in stamps)) != 1:
        continue
    if any(b < a for a, b in zip(stamps, stamps[1:])):
        continue
    for row in rows[1:-1]:
        drop.add(row[0])

body = ''.join('%d\t%s\n' % (e[0], e[1]) for e in entries if e[0] not in drop)
print('DMUX-ASKS %s %d %d %d' % (stamp, len(data), len(pieces), 1 if clean else 0))
print(base64.b64encode(body.encode('utf-8')).decode('ascii'))
