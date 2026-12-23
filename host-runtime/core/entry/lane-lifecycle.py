#!/usr/bin/env python3
"""lane-lifecycle.py: DMUX's lane lifecycle on a machine that runs DMUX's host tools.

The app runs the lane lifecycle on every machine by one fixed path. On a
machine where DMUX installed its host tools, that path is this file (or a link
to it). It loads the real lifecycle, which dmux-host installed beside the
runtime from the app's own copy, as a module, points the module's paths at the
runtime's own folders, and runs the lifecycle's main with this program's argv:

- the lane registry, its edit lock and the tmux manifest live in DMUX's own
  lanes folder, and the answers tree is DMUX's own;
- the healer is dmux-lane heal (core/lane-heal), so a created lane boots, and
  the scheduled heal brings it back;
- the rules file, the per lane config folders and the seeder point at paths
  DMUX never makes, so nothing a private setup does to a new lane happens here;
- a lane's face file (the name, glyph and project a create was given) lives in
  DMUX's lanes folder too, never in the estate's state folder;
- the model pins live in DMUX's lanes folder, through LANE_MODEL_PIN_DIR, the
  one path the lifecycle reads from the environment when it writes a pin;
- PATH starts with the runtime's programs, DMUX's own bin folder and
  ~/.local/bin, so tmux, the agent's boot verb and the agent's tool are found.

THE OVERRIDES LIVE HERE AND NOWHERE ELSE. The lifecycle file is the estate's
own, byte for byte, and the client box kit ships the same bytes, so it carries
no public override; every path it holds is a module global that it reads when
a verb runs, which is what lets this file set them after the import. A name
the installed lifecycle does not have refuses rather than runs with the
estate's path. tests/hostRuntime/lifecycleDefaults reads every override back
through the running module.

It prints what the lifecycle prints: one JSON object.
"""

import importlib.util
import json
import os
import sys

sys.dont_write_bytecode = True

HOME = os.environ.get("HOME") or os.path.expanduser("~")
# DMUX's root folder in the home folder; the public tree renames it.
ROOT = os.path.join(HOME, ".dmux")
LANES = os.path.join(ROOT, "lanes")
CURRENT = os.path.join(ROOT, "runtime", "current")


def version_folder():
    """The installed runtime version this file belongs to: <version>/core/entry."""
    here = os.path.dirname(os.path.realpath(__file__))
    return os.path.dirname(os.path.dirname(here))


def module_paths():
    """The lifecycle's module globals, each set to the runtime's own path."""
    return {
        "LANES_CONF": os.path.join(LANES, "lanes.conf"),
        "EDITLOCK": os.path.join(LANES, "lanes.editlock"),
        "MANIFEST": os.path.join(LANES, "tmux-manifest.txt"),
        "ANSWERS": os.path.join(ROOT, "answers"),
        "LANE_HEAL": os.path.join(CURRENT, "core", "lane-heal"),
        "RULES_FILE": os.path.join(LANES, "no-rules-file"),
        "LANE_CONFIG_DIRS": os.path.join(LANES, "no-config-folders"),
        "LANE_SEED_SCRIPT": os.path.join(LANES, "no-seed-script"),
        "LANE_FACES_DIR": os.path.join(LANES, "faces"),
    }


def runtime_env():
    """What the lifecycle and every program it starts read from the environment.

    LANE_MODEL_PIN_DIR is read by the lifecycle when it pins a model.
    DMUX_LANES_CONF is read by dmux-lane, which the lifecycle starts as its
    healer, so the healer reads the registry the lifecycle just wrote.
    """
    agent_path = [os.path.join(CURRENT, "bin"), os.path.join(ROOT, "bin"), os.path.join(HOME, ".local", "bin")]
    inherited = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p and p not in agent_path]
    return {
        "LANE_MODEL_PIN_DIR": os.path.join(LANES, "model-pins"),
        "DMUX_LANES_CONF": module_paths()["LANES_CONF"],
        "PATH": os.pathsep.join(agent_path + inherited),
    }


def refuse(detail):
    sys.stdout.write(json.dumps({"ok": False, "detail": detail}) + "\n")
    return 1


def load(real):
    """The installed lifecycle as a module, its paths set to the runtime's own.

    Loaded from its path under a name that is not __main__, so its own entry
    block does not run, and without writing bytecode beside it.
    """
    spec = importlib.util.spec_from_file_location("dmux_lane_lifecycle", real)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for name, path in module_paths().items():
        if not hasattr(module, name):
            raise LookupError(f"the installed lane lifecycle has no {name}")
        setattr(module, name, path)
    return module


def main():
    real = os.path.join(version_folder(), "lib", "lane-lifecycle.py")
    if not os.path.isfile(real):
        return refuse("SIMUX's lane lifecycle is missing from this machine.")
    os.environ.update(runtime_env())
    os.environ.pop("TMUX", None)
    os.environ.pop("TMUX_PANE", None)
    try:
        lifecycle = load(real)
    except Exception as error:  # noqa: BLE001 - one JSON object, never a traceback
        return refuse(f"SIMUX's lane lifecycle did not load: {error.__class__.__name__}: {error}")
    # The same promise the lifecycle's own entry block keeps: one JSON object,
    # even for a failure no branch of it imagined.
    try:
        return lifecycle.main(sys.argv)
    except SystemExit:
        raise
    except BaseException as error:  # noqa: BLE001 - a receipt beats a traceback
        return lifecycle.out({"ok": False, "detail": f"lane-lifecycle.py did not finish: {lifecycle.why(error)}"})


if __name__ == "__main__":
    sys.exit(main())
