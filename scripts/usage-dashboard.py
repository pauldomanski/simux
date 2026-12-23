#!/usr/bin/env python3
"""The usage dashboard's feed: the server half of "Open usage" in the seats tray (dmux, ship I, 1 Oct 2026).

Two commands, one contract (usage-dashboard@1, scratch/dmux/shipi-20261001/CONTRACT-usage-feed.md):

  build [--until ISO] [--state-dir DIR]
      Reads the estate's own records for the last 168 full UTC hours and writes DIR/views.json atomically (a temp file,
      then os.replace). That file is the ONLY thing it writes. It is meant for cron at minute 12 of every hour.
  view <5h|today|7d> [--state-dir DIR]
      Prints ONE JSON object for that window from views.json. It never reads a transcript. A missing or unreadable
      views.json prints {"schema": "usage-dashboard@1", "state": "building"} and still exits 0.

WHAT BUILD READS, ALL READ ONLY, AND WHY EACH RULE IS WHAT IT IS. The counting rules are the ones Operator's figures came
from (the design readers in scratch/dmux/usage-dashboard-design-20261001/), lifted here and not imported, so the
dashboard and the pictures he passed agree:
  - Claude: ~/.dmux/state/lane-config-dirs/<lane>/projects/*/*.jsonl and the sub-agent transcripts beside them. The
    rule of model-tally's tally_claude: assistant lines only, the model named on the line (never <synthetic>),
    usage.output_tokens, one count per message id per lane per UTC hour with a later larger count adding only the
    increment. /subagents/ in the path is a sub-agent, a wf_ folder is a workflow step. Series: opus_main (Opus 5.5 in a
    lane's own session), opus_sub (Opus 5.5 in a sub-agent or workflow step), sonnet (Sonnet 5.5 anywhere), other.
  - Advisor: a server_tool_use named advisor, once per id; "calls" are COMPLETED calls (a result in the same file).
  - Codex: one session per rollout (start from session_meta, model from the first turn_context, tokens the last
    token_count's total_token_usage.total_tokens), from ~/.codex/sessions and the codex-gamma home, and the hub desk's
    rollouts over ssh with a timeout. A failed hub read never fails the build: the last good hub rows are kept and a note
    says so. Desk rounds come from the desk receipts in ~/.dmux/state/astra-computer.
  - Jobs (By task): each sub-agent or workflow transcript is one job, named by the description in the agent-<id>.meta.json
    beside it. The kind is decided by the first word of the name (a leading "Independently" is skipped) through VERBS.
    Codex kinds come from the route: a desk round on Sol is computer use on the hub, on Astra it makes pictures, and a
    server rollout is the auditor's checking.
  - Names and projects: ~/.dmux/estate/lane-faces.json; a lane not in it shows its lane name under "Not on the rail".

DECISIONS WHERE THE CONTRACT IS SILENT. "today" is the SAST day that contains the last full hour (so a build at 00:12
(SAST) shows the day that just ended and not an empty one). own_pane_share counts every main-session token (the picture's
own pane, which adds up to the lanes' output exactly). The test hook USAGE_DASHBOARD_NO_HUB=1 skips the hub read with no
note, so a test never reaches the network. Stdlib only, python3, at most 3 worker processes.
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from multiprocessing import Pool

SCHEMA = 'usage-dashboard@1'
HOME = os.path.expanduser('~')
LANES_DIR = os.path.join(HOME, '.dmux/state/lane-config-dirs')
DESK_DIR = os.path.join(HOME, '.dmux/state/astra-computer')
FACES = os.path.join(HOME, '.dmux/estate/lane-faces.json')
DEFAULT_STATE = os.path.join(HOME, '.dmux/state/usage-dashboard')
# A second Mac's Codex sessions, read over ssh only when USAGE_DASHBOARD_HUB=1 names one (off by default).
HUB_ROOT = os.environ.get('USAGE_DASHBOARD_HUB_ROOT', '~/.codex/sessions')
HUB_SSH = os.environ.get('USAGE_DASHBOARD_HUB_SSH', '')
HOURS_BACK = 168
SERIES = ('opus_sub', 'opus_main', 'sonnet', 'other')
# The machine's own offset from UTC, so every hour and day is the person's own. The name is kept for the code below.
SAST = datetime.now().astimezone().utcoffset() or timedelta(0)
ZONE_WORD = datetime.now().astimezone().tzname() or 'local time'
FMT = '%Y-%m-%dT%H:%M:%S'

KINDS = ['Building and fixing', 'Checking and testing', 'Design and pictures', 'Research and reading', 'Writing',
         'Shipping and installing', 'Other']
VERBS = {
    'Building and fixing': ['Fix', 'Make', 'Build', 'Stage', 'Close', 'Stop', 'Keep', 'Have', 'Show', 'Land', 'Add', 'Stack',
                            'Warn', 'Serve', 'Bind', 'Hide', 'Decide', 'Put', 'Let', 'Open', 'Bring', 'Compile'],
    'Checking and testing': ['Check', 'Hunt', 'Try', 'Race', 'Sign'],
    'Design and pictures': ['Draw'],
    'Research and reading': ['Research', 'Find', 'Reconstruct', 'Combine'],
    'Writing': ['Write'],
    'Shipping and installing': ['Ship', 'Set', 'Carry'],
}
VERB_KIND = {v: k for k, vs in VERBS.items() for v in vs}
ADVERBS = {'Independently'}
CODEX_KINDS = ('Computer use on the hub', 'Checking and testing', 'Design and pictures')
CODEX_LABELS = {'sol': 'GPT 6.1 Sol', 'astra': 'GPT 6 Astra'}
# Operator renamed the lane Concierge on 31 Oct 2026 (ask 7e93db), front and back;
# the former address hands is read until every row has moved.
OFF_RAIL_NAMES = {'concierge': 'Concierge', 'hands': 'Concierge'}
CODEX_IDS = {'gpt-6.1-sol': 'sol', 'gpt-6-astra': 'astra'}

# Run on the server and, over ssh, on the hub: the Codex rollout reader (codex_reader.py's rule).
CODEX_CODE = r'''
import json, os
from datetime import datetime, timezone
def sessions(root, since, until):
    out = []
    if not os.path.isdir(root):
        return out
    smt = datetime.strptime(since, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc).timestamp()
    for dp, dn, fn in os.walk(root):
        for f in fn:
            if not (f.startswith("rollout-") and f.endswith(".jsonl")):
                continue
            p = os.path.join(dp, f)
            try:
                if os.path.getmtime(p) < smt:
                    continue
                start = None; model = None; last_tc = None
                with open(p, "r", errors="replace") as fh:
                    for line in fh:
                        if '"session_meta"' in line and start is None:
                            try:
                                d = json.loads(line)
                                if d.get("type") == "session_meta":
                                    start = (d["payload"].get("timestamp") or d.get("timestamp") or "")[:19]
                            except Exception:
                                pass
                        elif '"turn_context"' in line and model is None:
                            try:
                                d = json.loads(line)
                                if d.get("type") == "turn_context":
                                    model = d["payload"].get("model")
                            except Exception:
                                pass
                        elif '"token_count"' in line:
                            last_tc = line
                if not start:
                    start = datetime.fromtimestamp(os.path.getmtime(p), timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
                if start < since or start > until:
                    continue
                tot = 0
                if last_tc:
                    try:
                        tot = int(json.loads(last_tc)["payload"]["info"]["total_token_usage"].get("total_tokens") or 0)
                    except Exception:
                        pass
                out.append({"start": start, "model": model or "unknown", "tokens": tot})
            except Exception:
                pass
    return out
'''
exec(CODEX_CODE)


def iso(dt):
    return dt.strftime('%Y-%m-%dT%H:%M:%SZ')


def hour_key(dt):
    return dt.strftime('%Y-%m-%dT%H')


def parse_utc(text):
    dt = datetime.fromisoformat(text.strip().replace('Z', '+00:00'))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


# ------------------------------------------------------------------------------------------------- Claude reading
def scan_file(args):
    """One transcript: its assistant rows and advisor calls inside the window, plus the advisor results it holds."""
    lane, p, s, u, smt = args
    is_sub = '/subagents/' in p
    try:
        if os.path.getmtime(p) < smt:
            return lane, p, [], [], set()
    except OSError:
        return lane, p, [], [], set()
    rows = []      # (ts19, message id, model, output tokens)
    adv = []       # (ts19, tool id)
    res_ids = set()
    try:
        with open(p, 'r', errors='replace') as fh:
            for line in fh:
                if '"advisor_tool_result"' in line or '"advisor_redacted_result"' in line:
                    try:
                        cc = (json.loads(line).get('message') or {}).get('content')
                        for b in (cc if isinstance(cc, list) else []):
                            if isinstance(b, dict) and b.get('type') in ('advisor_tool_result', 'advisor_redacted_result') \
                                    and b.get('tool_use_id'):
                                res_ids.add(b['tool_use_id'])
                    except Exception:
                        pass
                if '"assistant"' not in line:
                    continue
                try:
                    d = json.loads(line)
                except Exception:
                    continue
                if d.get('type') != 'assistant':
                    continue
                ts = (d.get('timestamp') or '')[:19]
                if ts < s or ts >= u:
                    continue
                m = d.get('message') or {}
                model = m.get('model')
                if not model or model == '<synthetic>':
                    continue
                for b in (m.get('content') or []):
                    if isinstance(b, dict) and b.get('type') == 'server_tool_use' and b.get('name') == 'advisor':
                        adv.append((ts, b.get('id')))
                rows.append((ts, m.get('id'), model, int((m.get('usage') or {}).get('output_tokens') or 0)))
    except Exception:
        return lane, p, [], [], set()
    return lane, p, rows, adv, res_ids


def series_of(model, is_sub):
    if model == 'claude-opus-5-5':
        return 'opus_sub' if is_sub else 'opus_main'
    if model == 'claude-sonnet-5-5':
        return 'sonnet'
    return 'other'


def read_claude(since, until):
    s, u = since.strftime(FMT), until.strftime(FMT)
    smt = since.timestamp()
    jobs = []
    if os.path.isdir(LANES_DIR):
        for lane in sorted(os.listdir(LANES_DIR)):
            pdir = os.path.join(LANES_DIR, lane, 'projects')
            if not os.path.isdir(pdir):
                continue
            files = glob.glob(os.path.join(pdir, '*', '*.jsonl')) + \
                glob.glob(os.path.join(pdir, '*', '*', 'subagents', '**', 'agent-*.jsonl'), recursive=True)
            for p in files:
                jobs.append((lane, p, s, u, smt))
    # A place with no shared memory semaphores (the estate's test sandbox) cannot build a Pool: count serially there.
    try:
        with Pool(3) as pool:
            results = pool.map(scan_file, jobs, chunksize=8)
    except OSError:
        results = [scan_file(j) for j in jobs]
    lane_tok = defaultdict(int)       # (lane, hour, series) -> output tokens
    main_tok = defaultdict(int)       # (lane, hour) -> every main session token
    job_rec = {}                      # transcript path -> {lane, name, hours: {hour: {model: tokens}}}
    adv_att = set()
    adv_done = defaultdict(int)       # (lane, hour) -> completed calls
    seen = {}
    for lane, p, rows, adv, res_ids in results:
        is_sub = '/subagents/' in p
        for ts, aid, in adv:
            key = (ts[:13], 'adv', aid)
            if key in seen:
                continue
            seen[key] = 1
            if aid in res_ids:
                adv_done[(lane, ts[:13])] += 1
        for ts, mid, model, out in rows:
            h = ts[:13]
            key = (h, 'msg', lane, mid) if mid else None
            if key and key in seen:
                target, prev = seen[key]
                if out > prev:
                    for box, k in target:
                        box[k] += out - prev
                    seen[key] = (target, out)
                continue
            ser = series_of(model, is_sub)
            if is_sub:
                j = job_rec.get(p)
                if j is None:
                    meta = {}
                    try:
                        with open(p[:-len('.jsonl')] + '.meta.json') as mf:
                            meta = json.load(mf)
                    except Exception:
                        pass
                    j = job_rec[p] = {'lane': lane, 'name': (meta.get('description') or '').strip(), 'hours': {}}
                hm = j['hours'].setdefault(h, defaultdict(int))
                hm[model] += out
                lane_tok[(lane, h, ser)] += out
                # the lane figure and the job figure move together on a later larger count
                target = [(hm, model), (lane_tok, (lane, h, ser))]
            else:
                lane_tok[(lane, h, ser)] += out
                main_tok[(lane, h)] += out
                target = [(main_tok, (lane, h)), (lane_tok, (lane, h, ser))]
            if key:
                seen[key] = (target, out)
    return {'lane_tok': lane_tok, 'main_tok': main_tok, 'jobs': job_rec, 'adv_done': adv_done, 'files': len(jobs)}


# ------------------------------------------------------------------------------------------------- Codex reading
def read_codex_local(since, until):
    s, u = since.strftime(FMT), until.strftime(FMT)
    rows = []
    for root in (os.path.join(HOME, '.codex', 'sessions'),
                 os.path.join(HOME, 'ai-accounts', 'homes', 'codex-gamma', 'sessions')):
        for r in sessions(root, s, u):
            rows.append({'home': 'server', **r})
    return rows


def read_hub(since, until):
    """(rows, error text or None). A ssh over the tunnel with a timeout, exactly as codex_reader.py does it."""
    s, u = since.strftime(FMT), until.strftime(FMT)
    snip = CODEX_CODE + '\nimport json as _j\nprint(_j.dumps(sessions(%r, %r, %r)))\n' % (HUB_ROOT, s, u)
    try:
        if not HUB_SSH:
            return [], 'no second Mac is named'
        cp = subprocess.run(['ssh', '-o', 'ConnectTimeout=8', '-o', 'BatchMode=yes', HUB_SSH,
                             'python3', '-'], input=snip, capture_output=True, text=True, timeout=45)
        if cp.returncode != 0:
            return [], 'ssh returned %d' % cp.returncode
        rows = json.loads(cp.stdout.strip().splitlines()[-1])
        return [{'home': 'hub-desk', **r} for r in rows], None
    except Exception as e:
        return [], type(e).__name__


def read_receipts(since, until):
    s, u = since.strftime(FMT), until.strftime(FMT)
    out = []
    for p in sorted(glob.glob(os.path.join(DESK_DIR, 'receipt-*.md'))):
        try:
            with open(p, errors='replace') as fh:
                txt = fh.read(6000)
        except OSError:
            continue
        m = re.search(r'taken by ([^,]+), (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)Z', txt)
        if not m or not (s <= m.group(2) < u):
            continue
        mm = re.search(r'model:\s*([A-Za-z0-9._\-]+)', txt)
        ev = re.search(r'evidence:\s*(\S+rollout-[^\s]+\.jsonl)', txt)
        out.append({'receipt': os.path.basename(p), 'lane': m.group(1).strip(), 'at': m.group(2),
                    'model': mm.group(1) if mm else 'unknown', 'evidence': ev.group(1) if ev else ''})
    return out


def rollout_start(path):
    """rollout-YYYY-MM-DDTHH-MM-SS is the hub's local clock (SAST); returns UTC."""
    m = re.search(r'rollout-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)', path)
    if not m:
        return None
    t = datetime.strptime('%sT%s:%s:%s' % m.groups(), FMT)
    return (t - SAST).strftime(FMT)


def secs(a, b):
    return abs((datetime.strptime(a, FMT) - datetime.strptime(b, FMT)).total_seconds())


def model_key(model):
    return CODEX_IDS.get(model, model)


# ------------------------------------------------------------------------------------------------- the views
def lane_meta():
    meta = {}
    try:
        with open(FACES) as fh:
            for s in json.load(fh).get('seats', []):
                meta[s['lane']] = (s.get('name') or s['lane'], (s.get('project') or {}).get('name') or 'Not on the rail')
    except Exception:
        pass
    return meta


def windows(until):
    last_hour = until - timedelta(seconds=1)
    day = (last_hour + SAST).replace(hour=0, minute=0, second=0, microsecond=0)
    return {'5h': until - timedelta(hours=5), 'today': day - SAST, '7d': until - timedelta(hours=HOURS_BACK)}


def sast_label(since, until):
    a, b = since + SAST, until + SAST

    def day(d):
        return '%s %d %s' % (d.strftime('%a'), d.day, d.strftime('%b'))
    if (b - timedelta(seconds=1)).date() == a.date():
        end = '24:00' if b.hour == 0 and b.date() != a.date() else b.strftime('%H:00')
        return '%s, %s to %s (%s)' % (day(a), a.strftime('%H:00'), end, ZONE_WORD)
    return '%s, %s to %s, %s (%s)' % (day(a), a.strftime('%H:00'), day(b), b.strftime('%H:00'), ZONE_WORD)


def share(x, total):
    return round(x / total, 4) if total else 0.0


def kind_of(name):
    w = name.split()
    first = w[1].capitalize() if w and w[0] in ADVERBS and len(w) > 1 else (w[0] if w else '')
    return VERB_KIND.get(first, 'Other')


def make_view(name, since, until, c, codex_rows, receipts, meta, read_at, notes):
    hours = [hour_key(since + timedelta(hours=i)) for i in range(int((until - since).total_seconds() // 3600))]
    hset = set(hours)
    series = {h: dict.fromkeys(SERIES, 0) for h in hours}
    lane_mix = defaultdict(lambda: dict.fromkeys(SERIES, 0))
    for (lane, h, ser), v in c['lane_tok'].items():
        if h in hset:
            series[h][ser] += v
            lane_mix[lane][ser] += v
    mix = {k: sum(series[h][k] for h in hours) for k in SERIES}
    total = sum(mix.values())
    lanes = []
    for lane, m in lane_mix.items():
        t = sum(m.values())
        if t > 0:
            nm, proj = meta.get(lane, (OFF_RAIL_NAMES.get(lane, lane), 'Not on the rail'))
            lanes.append({'lane': lane, 'name': nm, 'project': proj, 'tokens': t, 'share': share(t, total), 'mix': dict(m)})
    lanes.sort(key=lambda r: (-r['tokens'], r['lane']))
    # Jobs: every sub-agent or workflow transcript with a counted row in the window.
    kinds = {k: {'jobs': 0, 'tokens': 0, 'mix': {'opus_sub': 0, 'sonnet': 0, 'other': 0}} for k in KINDS}
    job_count = job_tok = 0
    for j in c['jobs'].values():
        per_model = defaultdict(int)
        present = False
        for h, hm in j['hours'].items():
            if h in hset:
                present = True
                for model, n in hm.items():
                    per_model[model] += n
        if not present:
            continue
        job_count += 1
        K = kinds[kind_of(j['name'])]
        K['jobs'] += 1
        for model, n in per_model.items():
            ser = series_of(model, True)
            K['mix'][ser] += n
            K['tokens'] += n
            job_tok += n
    own = sum(v for (lane, h), v in c['main_tok'].items() if h in hset)
    claude_kinds = [{'kind': k, 'jobs': v['jobs'], 'tokens': v['tokens'], 'share': share(v['tokens'], job_tok), 'mix': v['mix']}
                    for k, v in kinds.items() if v['jobs'] > 0]
    # Largest first, as the picture Operator passed draws them; Other stays last whatever its size.
    claude_kinds.sort(key=lambda r: (r['kind'] == 'Other', -r['tokens']))
    adv_calls = sum(n for (lane, h), n in c['adv_done'].items() if h in hset)
    adv_lanes = len({lane for (lane, h), n in c['adv_done'].items() if h in hset and n})
    # Codex: sessions started in the window, desk rounds from receipts in the window.
    sess = [r for r in codex_rows if r['start'][:13] in hset]
    rc = [r for r in receipts if r['at'][:13] in hset]
    by_model = {}
    for r in sess:
        k = model_key(r['model'])
        e = by_model.setdefault(k, {'model': k, 'label': CODEX_LABELS.get(k, k), 'tokens': 0, 'sessions': 0, 'desk_rounds': 0})
        e['tokens'] += r['tokens']
        e['sessions'] += 1
    for r in rc:
        k = model_key(r['model'])
        e = by_model.setdefault(k, {'model': k, 'label': CODEX_LABELS.get(k, k), 'tokens': 0, 'sessions': 0, 'desk_rounds': 0})
        e['desk_rounds'] += 1
    order = {'sol': 0, 'astra': 1}
    codex_models = sorted(by_model.values(), key=lambda e: (order.get(e['model'], 2), -e['tokens'], e['model']))
    cx = {k: {'jobs': set(), 'tokens': 0} for k in CODEX_KINDS}
    for r in sess:
        if r['home'] == 'hub-desk':
            k = 'Design and pictures' if r['model'] == 'gpt-6-astra' else 'Computer use on the hub'
            match = None
            for rcp in rc:
                if rcp['evidence'] and rollout_start(rcp['evidence']) == r['start']:
                    match = rcp
                    break
            if not match and rc:
                near = min(rc, key=lambda x: secs(x['at'], r['start']))
                if secs(near['at'], r['start']) <= 120:
                    match = near
            key = ('hub', match['lane'], match['receipt']) if match else ('hub', '', r['start'])
        else:
            k = 'Checking and testing'
            key = ('auditor', r['start'])
        cx[k]['jobs'].add(key)
        cx[k]['tokens'] += r['tokens']
    cx_total = sum(v['tokens'] for v in cx.values())
    codex_kinds = [{'kind': k, 'jobs': len(v['jobs']), 'tokens': v['tokens'], 'share': share(v['tokens'], cx_total)}
                   for k, v in cx.items() if v['jobs']]
    codex_kinds.sort(key=lambda r: -r['tokens'])
    top = lanes[0] if lanes else None
    return {
        'schema': SCHEMA, 'state': 'ready', 'window': name,
        'since': iso(since), 'until': iso(until), 'label': sast_label(since, until), 'read_at': read_at, 'hours': len(hours),
        'headline': {
            'claude_output': total,
            'busiest_lane': {'lane': top['lane'], 'name': top['name'], 'tokens': top['tokens'], 'share': top['share']} if top else None,
            'subagents': {'share': share(mix['opus_sub'] + mix['sonnet'], total), 'count': job_count},
            'advisor': {'calls': adv_calls, 'lanes': adv_lanes},
            'codex': {'tokens': sum(r['tokens'] for r in sess), 'sessions': len(sess)},
        },
        'series': [dict(hour=h, **series[h]) for h in hours],
        'by_model': {'claude': mix, 'advisor_calls': adv_calls, 'codex': codex_models},
        'by_lane': lanes,
        'by_task': {'own_pane_share': share(own, total), 'claude': claude_kinds, 'codex': codex_kinds, 'jobs': job_count},
        'notes': list(notes),
    }


def build(state_dir, until):
    t0 = time.time()
    wins = windows(until)
    since = until - timedelta(hours=HOURS_BACK)
    c = read_claude(since, until)
    codex_rows = read_codex_local(since, until)
    notes = []
    hub_rows, hub_at = [], None
    previous = load_views(state_dir) or {}
    if os.environ.get('USAGE_DASHBOARD_HUB') == '1' and os.environ.get('USAGE_DASHBOARD_NO_HUB') != '1':
        hub_rows, err = read_hub(since, until)
        if err is None:
            hub_at = iso(datetime.now(timezone.utc))
        else:
            cache = previous.get('hub_cache') or {}
            hub_rows, hub_at = cache.get('rows') or [], cache.get('read_at')
            if hub_at:
                notes.append("The hub's Codex files could not be read this time, so the Codex figures use the hub reading from %s." % hub_at)
            else:
                notes.append("The hub's Codex files could not be read, so the Codex figures leave out the hub desk's sessions.")
    codex_rows += hub_rows
    receipts = read_receipts(since, until)
    meta = lane_meta()
    read_at = iso(datetime.now(timezone.utc).replace(microsecond=0))
    views = {name: make_view(name, s, until, c, codex_rows, receipts, meta, read_at, notes) for name, s in wins.items()}
    out = {'schema': 'usage-dashboard-views@1', 'built_at': read_at, 'until': iso(until), 'views': views,
           'hub_cache': {'read_at': hub_at, 'rows': hub_rows}}
    os.makedirs(state_dir, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix='views.', suffix='.tmp', dir=state_dir)
    try:
        with os.fdopen(fd, 'w') as fh:
            json.dump(out, fh)
        os.replace(tmp, os.path.join(state_dir, 'views.json'))
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return round(time.time() - t0, 1), c['files']


def load_views(state_dir):
    try:
        with open(os.path.join(state_dir, 'views.json')) as fh:
            d = json.load(fh)
        return d if isinstance(d, dict) else None
    except Exception:
        return None


def view(state_dir, window):
    d = load_views(state_dir)
    v = ((d or {}).get('views') or {}).get(window)
    print(json.dumps(v if isinstance(v, dict) else {'schema': SCHEMA, 'state': 'building'}))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description='The usage dashboard feed (usage-dashboard@1).')
    sub = ap.add_subparsers(dest='cmd', required=True)
    b = sub.add_parser('build', help='read the estate and write views.json')
    b.add_argument('--until', help='end of the last full hour to count, ISO UTC (default: the last full UTC hour)')
    b.add_argument('--state-dir', default=DEFAULT_STATE)
    v = sub.add_parser('view', help='print one window from views.json')
    v.add_argument('window', choices=['5h', 'today', '7d'])
    v.add_argument('--state-dir', default=DEFAULT_STATE)
    a = ap.parse_args(argv)
    if a.cmd == 'view':
        return view(a.state_dir, a.window)
    until = parse_utc(a.until) if a.until else datetime.now(timezone.utc)
    until = until.replace(minute=0, second=0, microsecond=0)
    secs_taken, files = build(a.state_dir, until)
    print(json.dumps({'built': os.path.join(a.state_dir, 'views.json'), 'until': iso(until), 'files': files, 'seconds': secs_taken}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
