#!/usr/bin/env python3
"""seat-usage.py FAMILY: the seats list DMUX's seat reader parses, for one family.

DMUX asks every machine for this file by a fixed path. On a machine that runs
DMUX's own host tools, that path is a link to this file or a copy of it, and
this file hands the question to dmux-usage in the runtime's real folder.
ROUTE_LANE names the agent whose seat the answer should mark. It prints one
JSON value, as dmux-usage seats does.
"""
import os
import sys

sys.dont_write_bytecode = True


def agents_folder():
    """The runtime's real folder: beside this file, or the agents folder beside it."""
    here = os.path.dirname(os.path.realpath(__file__))
    for folder in (here, os.path.join(here, os.pardir, "agents")):
        if os.path.isfile(os.path.join(folder, "dmux-usage")):
            return os.path.normpath(folder)
    return here


program = os.path.join(agents_folder(), "dmux-usage")
family = sys.argv[1] if len(sys.argv) > 1 else "claude"
try:
    os.execv(sys.executable, [sys.executable, program, "seats", family])
except OSError:
    import json
    sys.stdout.write(json.dumps({"family": family, "seats": [],
                                 "error": "SIMUX's usage reader is missing from this machine."}) + "\n")
    sys.exit(1)
