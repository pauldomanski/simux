#!/usr/bin/env python3
"""Install the lane hooks DMUX owns into one or more settings.json files.

THE NAME STAYS `install-attention-hooks.py` although it now installs two
families, and that is deliberate: the round logs, the batons and the test that
proves it appends all name this path, and a rename would break every one of
them to buy a better word. What it installs is the versioned manifest beside
this file: the complete attention marker and subagent sidecar bindings.

    python3 scripts/install-attention-hooks.py ~/.claude/settings.json \
        ~/ai-accounts/homes/claude-5/settings.json

IT APPENDS AND IT NEVER REPLACES, which is the whole reason this file exists
rather than a block of JSON in a round log. Every key it touches already carries
other people's hooks on this estate: claude-5's `UserPromptSubmit` carries
`guard.py --hook` and `context-guard.sh`, its `SessionEnd` carries the subagent
sidecar's clear, and both files carry `PostToolUse` entries. A printed array
pasted over any of those keys deletes those hooks on every seat that reads that
file, and the first build's round log printed exactly that: prose above it said
merge, the JSON below it said replace, and the JSON is what gets pasted.

IT IS IDEMPOTENT. An entry whose matcher and command are already present is not
added again, so a second run over the same file changes nothing and says so.
That matters because two homes share one estate and a lane may reasonably run
this twice.

IT TAKES A BACKUP AND WRITES ATOMICALLY, because these are live files that
running seats read: a temp file beside the target and then `os.replace`, the
same discipline the marker writers keep, so no seat can ever read half a
settings file.

IT WRITES A VERSIONED RECEIPT BESIDE EACH SETTINGS FILE. The receipt names the
manifest version, installer version, complete bindings, and install time. A
second run leaves a current receipt byte for byte unchanged.

AND IT SWEEPS THE LANE CONFIG DIRECTORIES TOO (2026-08-25, the estate's per lane
config directory program). The system steward's contract, verbatim: "today the
lane dir settings.json is a COPY of the seat's minus the model key, taken at
seed time. A later seat write does not reach it. ... every writer that targets a
seat's settings.json (your effort pick, the attention hook installer) also
writes ~/.dmux/state/lane-config-dirs/<lane>/settings.json when that directory
exists." A lane that has moved reads its OWN settings.json and never the seat's,
so a hook installed into eleven seat homes and nowhere else leaves every moved
lane unable to flash a seat that is holding a question, and leaves it that way
silently. So each named target is installed first, and then every existing
`<root>/<lane>/settings.json` is installed into the same way, by the same
appending, idempotent, backed up, atomic writer.

NO LANE HAVING MOVED IS A READING AND NOT A FAULT. On the day this lands the
root may not exist at all. The sweep then covers nothing, says so in one line,
and exits successfully: an installer that refused there would be refusing the
estate's ordinary state.

NOTHING HERE CREATES A LANE DIRECTORY, and nothing here creates a settings file
inside one. A directory this script made would be DMUX declaring a migration the
estate has not made, and a settings file conjured beside a lane directory that
has none would be a seed nobody merged. Only a lane directory that already holds
a settings.json is written.

THE MODEL KEY IS NEVER TOUCHED, in a seat file or a lane file, and that is
enforced rather than promised. This script edits `hooks` and nothing else, and
before it replaces any file it checks that the `model` key it is about to write
is byte for byte the one it read. Rule one of the steward's program is that a
lane directory's settings are the seat's MINUS the model key (model pins are per
lane, at ~/.dmux/state/lane-model-pins/<lane>), so a writer that carried one
across would repoint a lane at its next launch and nothing would say so.

THE TWO HOOK SCRIPTS MUST BE INSTALLED FIRST, at the paths named in
`attention-hooks-manifest.json`, mode 755. The installer changes settings and
receipts only; it does not deploy either hook binary.

FLAGS, all optional, and all there so a test can run against a fixture tree
rather than the live estate:

    --lane-config-root PATH   sweep this directory instead of the estate's
    --no-lane-dirs            install only the named targets

`DMUX_LANE_CONFIG_ROOT` in the environment does the same job as the flag, for a
harness that would rather not build an argv.
"""
import json, os, shutil, sys, time

INSTALLER_VERSION = 1
MANIFEST_PATH = os.path.join(os.path.dirname(__file__), "attention-hooks-manifest.json")
RECEIPT_SUFFIX = ".dmux-hooks-receipt.json"


def load_manifest():
    with open(MANIFEST_PATH, encoding="utf-8") as f:
        manifest = json.load(f)
    if manifest.get("schema") != "dmux_hook_manifest@1":
        raise SystemExit("The hook manifest schema is not supported.")
    if not isinstance(manifest.get("manifestVersion"), int):
        raise SystemExit("The hook manifest has no numeric version.")
    bindings = manifest.get("bindings")
    if not isinstance(bindings, list) or not bindings:
        raise SystemExit("The hook manifest has no bindings.")
    return manifest


MANIFEST = load_manifest()
WANT = MANIFEST["bindings"]

# Where the estate parks a moved lane's own config directory. A lane has moved
# if and only if its directory here exists, which is the steward's own test.
LANE_CONFIG_ROOT = os.path.expanduser("~/.dmux/state/lane-config-dirs")


def installed_command(binding):
    return f"{binding['command']} {binding['mode']}"


def has(entries, binding):
    matcher = binding.get("matcher")
    command = installed_command(binding)
    for entry in entries:
        if entry.get("matcher") != matcher:
            continue
        for hook in entry.get("hooks", []):
            if hook.get("type") == "command" and hook.get("command") == command:
                return True
    return False


def atomic_json(path, doc):
    tmp = f"{path}.tmp.{os.getpid()}"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=2)
        f.write("\n")
    os.replace(tmp, path)


def receipt_path(path):
    return f"{path}{RECEIPT_SUFFIX}"


def receipt_is_current(path, expected):
    try:
        with open(path, encoding="utf-8") as f:
            held = json.load(f)
    except (OSError, ValueError):
        return False
    if not isinstance(held.get("installedAt"), str) or not held["installedAt"]:
        return False
    for key in ("schema", "manifestVersion", "installerVersion", "bindings"):
        if held.get(key) != expected.get(key):
            return False
    return True


def main(path):
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    # The model key as it stands BEFORE the edit, held so the write can be
    # refused if it ever moves. Both halves matter: a key that vanished and a
    # key that changed value are the same defect from a lane's point of view.
    model_before = ("model" in doc, doc.get("model"))
    hooks = doc.setdefault("hooks", {})
    added = []
    for binding in WANT:
        key = binding["event"]
        matcher = binding.get("matcher")
        command = installed_command(binding)
        entries = hooks.setdefault(key, [])
        if has(entries, binding):
            continue
        entry = {"hooks": [{"type": "command", "timeout": 5, "command": command}]}
        if matcher is not None:
            entry = {"matcher": matcher, **entry}
        entries.append(entry)
        added.append(key)
    if ("model" in doc, doc.get("model")) != model_before:
        # Unreachable while this script only appends to `hooks`, and written
        # anyway: it is the guard that makes a later edit fail loudly on one
        # file instead of quietly repointing every lane that reads it.
        print(f"{path}: REFUSED, the model key moved", file=sys.stderr)
        raise SystemExit(3)
    if added:
        backup = f"{path}.bak-{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}-attention"
        shutil.copy2(path, backup)
        atomic_json(path, doc)
    present = [dict(binding) for binding in WANT if has(hooks.get(binding["event"], []), binding)]
    if len(present) != len(WANT):
        print(f"{path}: Refused because the complete hook manifest is not present.", file=sys.stderr)
        raise SystemExit(4)
    receipt = {
        "schema": "dmux_hook_install_receipt@1",
        "manifestVersion": MANIFEST["manifestVersion"],
        "installerVersion": INSTALLER_VERSION,
        "bindings": present,
    }
    rpath = receipt_path(path)
    wrote_receipt = not receipt_is_current(rpath, receipt)
    if wrote_receipt:
        receipt["installedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        atomic_json(rpath, receipt)
    if added:
        print(f"{path}: Appended {', '.join(added)} and wrote the installation receipt.")
    elif wrote_receipt:
        print(f"{path}: Already installed; wrote the missing installation receipt.")
    else:
        print(f"{path}: Already installed, receipt current, nothing changed.")


def lane_settings(root):
    """Every moved lane's settings file, in a stable order.

    A lane directory with no settings.json is skipped rather than seeded: the
    estate's `lane-boot` merges that file from the seat at launch, and a file
    this script invented would be a copy nobody merged.
    """
    if not os.path.isdir(root):
        return None
    out = []
    for name in sorted(os.listdir(root)):
        target = os.path.join(root, name, "settings.json")
        if os.path.isdir(os.path.join(root, name)) and os.path.isfile(target):
            out.append(target)
    return out


targets = []
sweep = True
root = os.environ.get("DMUX_LANE_CONFIG_ROOT") or LANE_CONFIG_ROOT
args = sys.argv[1:]
while args:
    arg = args.pop(0)
    if arg == "--no-lane-dirs":
        sweep = False
    elif arg == "--lane-config-root":
        if not args:
            print("--lane-config-root needs a directory", file=sys.stderr)
            raise SystemExit(2)
        root = args.pop(0)
    else:
        targets.append(arg)

for target in targets:
    main(target)

if sweep:
    lanes = lane_settings(root)
    if lanes is None:
        print(f"{root}: no lane has moved onto a config directory, nothing swept")
    elif not lanes:
        print(f"{root}: no lane directory holds a settings.json, nothing swept")
    else:
        for target in lanes:
            main(target)
