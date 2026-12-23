#!/usr/bin/env python3
"""Print the last logged host receipt for a lane and event without running DMUX."""

import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import sys
import stat


def fail(reason, detail):
    print(json.dumps({"ok": False, "reason": reason, "detail": detail}), file=sys.stderr)
    return 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lane")
    parser.add_argument("--event", default="create")
    parser.add_argument("--log-dir", type=Path, help="Override the lifecycle directory")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", args.lane):
        return fail("invalid_lane", "Use 1 to 40 ASCII letters, digits, underscores or hyphens")
    if args.event not in ("create", "destroy"):
        return fail("invalid_event", "Use create or destroy")
    directory = args.log_dir
    if directory is None:
        home = os.environ.get("HOME")
        if not home:
            return fail("home_unavailable", "HOME is not set")
        directory = Path(home) / "Library/Application Support/DMUX/lifecycle"
    last = None
    try:
        flags = os.O_NOFOLLOW | os.O_NONBLOCK
        descriptor = os.open(directory / f"{args.lane}.lock",
                             os.O_CREAT | os.O_WRONLY | os.O_APPEND | flags, 0o600)
        with os.fdopen(descriptor, "ab") as guard:
            fcntl.flock(guard, fcntl.LOCK_SH)
            for suffix in (".ndjson.1", ".ndjson"):
                path = directory / f"{args.lane}{suffix}"
                try:
                    descriptor = os.open(path, os.O_RDONLY | flags)
                except FileNotFoundError:
                    continue
                with os.fdopen(descriptor, "rb") as source:
                    if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
                        return fail("read_failed", str(path))
                    for line in source:
                        row = json.loads(line.decode("utf-8"))
                        if (not line.endswith(b"\n") or not isinstance(row, dict)
                                or row.get("lane") != args.lane
                                or row.get("event") not in ("create", "destroy")
                                or not isinstance(row.get("receipt"), dict)):
                            return fail("invalid_log", str(path))
                        if row["event"] == args.event:
                            last = line
    except FileNotFoundError:
        return fail("no_receipt", f"No {args.event} receipt for {args.lane}")
    except (ValueError, UnicodeError):
        return fail("invalid_log", str(path))
    except OSError as error:
        return fail("read_failed", str(error))
    if last is None:
        return fail("no_receipt", f"No {args.event} receipt for {args.lane}")
    sys.stdout.buffer.write(last)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
