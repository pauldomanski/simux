"""Read the selected lane's send receipts. SIMUX_CHAT_EVIDENCE_FILE can name an
absolute JSON-lines file on the same host with additional evidence. Without it
the response contains sends, an empty heard array and a null coverage time.
The output is bounded and contains only records for the requested lane.
"""
import calendar, json, os, re, sys, time

CAP = 512 * 1024
lane, days, most = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
home = os.path.expanduser("~")
now_ms = int(time.time() * 1000)
window_ms = now_ms - days * 86400 * 1000
STAMP = re.compile(r"^(\d{8}T\d{6}Z)-")


def iso_ms(text):
    try:
        return calendar.timegm(time.strptime(text, "%Y-%m-%dT%H:%M:%SZ")) * 1000
    except (TypeError, ValueError):
        return None


sends = []
folder = os.path.join(home, ".dmux", "state", "dmux-sends", lane)
try:
    names = sorted(n for n in os.listdir(folder) if n.endswith(".json"))
except OSError:
    names = []
for name in names[-most:]:
    m = STAMP.match(name)
    try:
        at = calendar.timegm(time.strptime(m.group(1), "%Y%m%dT%H%M%SZ")) * 1000 if m else None
        with open(os.path.join(folder, name), encoding="utf-8") as f:
            rec = json.load(f)
    except (OSError, ValueError):
        continue
    if not isinstance(rec, dict) or not isinstance(rec.get("text"), str) or rec.get("lane", lane) != lane:
        continue
    origin = rec.get("origin")
    sends.append({"at": at, "text": rec["text"][:16384], "origin": origin if isinstance(origin, str) else None})

ledger = os.environ.get("SIMUX_CHAT_EVIDENCE_FILE", "")
heard = []
first = None
since = None
seen_lane = False
if os.path.isabs(ledger) and os.path.isfile(ledger):
    with open(ledger, encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if not isinstance(row, dict):
                continue
            if first is None:
                first = iso_ms(row.get("at"))
            if row.get("lane") != lane:
                continue
            seen_lane = True
            if row.get("source") != "operator" or not isinstance(row.get("words"), str):
                continue
            at = iso_ms(row.get("at"))
            if at is None or at < window_ms:
                continue
            heard.append({"at": at, "words": row["words"][:400], "channel": str(row.get("channel") or "pane")})
    since = max(first if first is not None else window_ms, window_ms) if seen_lane else None
    if len(heard) > most:
        heard = heard[-most:]
        since = max(since, heard[0]["at"])


def line_of():
    return json.dumps({"kind": "proofs", "since": since, "sends": sends, "heard": heard}, ensure_ascii=False)


out = line_of()
while len(out.encode("utf-8")) > CAP and (heard or sends):
    if heard:
        heard.pop(0)
        if heard and since is not None:
            since = max(since, heard[0]["at"])
    else:
        sends.pop(0)
    out = line_of()
sys.stdout.write(out + "\n")
