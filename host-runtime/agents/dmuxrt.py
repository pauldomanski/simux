"""Shared helpers for the DMUX agent runtime.

Every program in this folder imports this module from the folder's real place.
It holds the folder layout, the name rules, atomic writes, the provider
environment, how a provider's command line tool is found and how a program
prints its answer. It needs Python 3.8 or later and nothing outside the
standard library.

Two paths, kept apart on purpose:

- HERE is where this folder's files really are, with every link resolved. The
  programs import from it and read templates/ and models.json from it.
- STABLE is the folder the running program was started from, with no link
  resolved. On an installed machine that is runtime/current/bin, which still
  names the right programs after an update moves current to a new version, so
  STABLE is what goes into an agent's instructions, its PATH and its seat's
  status line. program() turns a program's name into that stable path.

The output rule, which every program's help repeats where it applies:

- A verb the app runs prints exactly one JSON value on stdout, whatever its exit
  code. A refusal is {"ok": false, "code": ..., "message": ...}, with the
  message one plain sentence.
- A verb an agent runs from its own shell prints plain text, and one JSON value
  with --json.
- A verb shown in a visible terminal prints for the person and ends with one
  marker line that carries JSON or the exit code.
- Nothing a program prints depends on whether stdout is a terminal.
"""

import argparse
import datetime
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.realpath(__file__))
STABLE = HERE

PROVIDERS = ("claude", "codex")
SEAT_NAME = re.compile(r"^(claude|codex)-[a-z0-9][a-z0-9_-]{0,31}$")
LANE_NAME = re.compile(r"^[A-Za-z0-9_-]{1,40}$")

# The environment a provider's tool must never inherit. Credentials in the
# environment outrank the seat folder's own sign in, and a session's own
# markers make a new session think it is nested inside another one.
CREDENTIAL_ENV = (
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
    "CLAUDE_SECURESTORAGE_CONFIG_DIR",
    "CLAUDE_CONFIG_DIR",
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "CODEX_ACCESS_TOKEN",
    "CHATGPT_ACCESS_TOKEN",
    "CHATGPT_SESSION_TOKEN",
    "CODEX_HOME",
    # An endpoint would send the seat's own sign in somewhere else.
    "ANTHROPIC_BASE_URL",
    "OPENAI_BASE_URL",
    "OPENAI_API_BASE",
)
SESSION_ENV = (
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_PID",
)
PROMPT_SUGGESTION_ENV = "CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION"


def entry(program_file):
    """Record the folder the running program was started from, links kept.

    Every program calls this with its own __file__ before anything else, so
    STABLE names runtime/current/bin on an installed machine rather than the
    versioned folder the link resolves to.
    """
    global STABLE
    STABLE = os.path.dirname(os.path.abspath(program_file))
    return STABLE


def program(name):
    """The stable path of a program in this runtime, for anything written down.

    The program beside the one running when it is there, then the agents
    folder beside a bin folder, both without resolving links; the real path
    only when neither holds it.
    """
    for folder in (STABLE, os.path.join(STABLE, os.pardir, "agents")):
        path = os.path.normpath(os.path.join(folder, name))
        if os.path.isfile(path):
            return path
    return os.path.join(HERE, name)


def home():
    return os.path.expanduser("~")


def dmux_root():
    """DMUX's own folder in the home folder, where agents, notes and state live."""
    return os.path.join(home(), ".dmux")


def seats_root():
    return os.path.join(home(), "ai-accounts", "homes")


def agents_root():
    return os.path.join(dmux_root(), "agents")


def answers_root():
    return os.path.join(dmux_root(), "answers")


def state_root():
    return os.path.join(dmux_root(), "state")


def seat_home(name):
    return os.path.join(seats_root(), name)


def now():
    return int(time.time())


def utc_stamp(epoch=None):
    moment = datetime.datetime.fromtimestamp(now() if epoch is None else epoch, datetime.timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


class Refusal(Exception):
    """A refusal with a machine code and one plain sentence."""

    def __init__(self, code, message, **extra):
        super().__init__(message)
        self.code = code
        self.message = message
        self.extra = extra


def emit(value, stream=None):
    out = stream or sys.stdout
    out.write(json.dumps(value, sort_keys=True) + "\n")
    out.flush()


def refusal_body(refusal):
    body = {"ok": False, "code": refusal.code, "message": refusal.message}
    body.update(refusal.extra)
    return body


class Parser(argparse.ArgumentParser):
    """An argument parser that refuses in DMUX's own way.

    A command line it can't read becomes a Refusal with the code usage, so it
    reaches the person as the same one JSON value or plain sentence as every
    other refusal, never as a usage block on stderr alone. Sub commands made
    from it inherit the rule. --help still prints the help text for a person.
    """

    def error(self, message):
        raise Refusal("usage", "SIMUX couldn't read that command line for %s: %s." % (self.prog, message.rstrip(".")))


def usage_refusal(parser):
    return Refusal("usage", "Name a command for %s. Run %s --help to see them." % (parser.prog, parser.prog))


def run_main(main, plain=None):
    """Run a program's main and hold it to the output rule.

    A refusal, a command line that can't be read, an interruption and an error
    nobody expected all end the same way: one JSON value on stdout and exit 1
    (2 for a command line, 130 for an interruption). When plain(argv) is true
    the verb speaks plain text instead, so the refusal is its sentence on
    stderr, one problem per line after it.
    """
    argv = sys.argv[1:]
    try:
        code = main(argv)
    except (Exception, KeyboardInterrupt) as error:  # noqa: BLE001 - every ending is a value
        if isinstance(error, Refusal):
            refusal = error
        elif isinstance(error, KeyboardInterrupt):
            refusal = Refusal("interrupted", "SIMUX was stopped before %s finished." % os.path.basename(sys.argv[0]))
        else:
            refusal = Refusal("internal", "SIMUX stopped on an error it didn't expect in %s: %s." % (
                os.path.basename(sys.argv[0]), (str(error) or type(error).__name__).rstrip(".")))
        code = {"usage": 2, "interrupted": 130}.get(refusal.code, 1)
        if plain is not None and plain(argv):
            lines = [refusal.message] + ["- " + str(item) for item in refusal.extra.get("problems") or []]
            sys.stderr.write("\n".join(lines) + "\n")
            sys.stderr.flush()
        else:
            emit(refusal_body(refusal))
    sys.exit(code or 0)


def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return default


def ensure_dir(path, mode=0o700):
    os.makedirs(path, mode=mode, exist_ok=True)
    return path


def write_atomic(path, text, mode=0o600):
    """Write a whole file through a temporary file and one rename."""
    directory = os.path.dirname(path) or "."
    ensure_dir(directory)
    descriptor, temporary = tempfile.mkstemp(prefix=".dmux-", suffix=".tmp", dir=directory)
    try:
        os.fchmod(descriptor, mode)
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def write_json_atomic(path, value, mode=0o600):
    write_atomic(path, json.dumps(value, indent=2, sort_keys=True) + "\n", mode)


def file_mode(path, default=0o600):
    try:
        return os.stat(path).st_mode & 0o777
    except OSError:
        return default


def check_seat_name(name):
    if not isinstance(name, str) or not SEAT_NAME.match(name):
        raise Refusal("bad_seat", "A seat name is claude- or codex- followed by letters, digits, dashes or underscores.")
    return name


def check_lane(name):
    if not isinstance(name, str) or not LANE_NAME.match(name):
        raise Refusal("bad_name", "A terminal name uses letters, digits, dashes and underscores, up to 40.")
    return name


def seat_provider(name):
    return name.split("-", 1)[0]


def seat_record_path(name):
    return os.path.join(seat_home(name), ".dmux-seat.json")


def seat_record(name):
    record = read_json(seat_record_path(name))
    return record if isinstance(record, dict) else None


def list_seats(provider=None):
    """Every seat folder DMUX made, oldest first by its number."""
    out = []
    try:
        names = os.listdir(seats_root())
    except OSError:
        return out
    for name in names:
        if not SEAT_NAME.match(name) or not os.path.isdir(seat_home(name)):
            continue
        if provider and seat_provider(name) != provider:
            continue
        out.append(name)

    def order(name):
        tail = name.split("-", 1)[1]
        return (seat_provider(name), 0 if tail.isdigit() else 1, int(tail) if tail.isdigit() else 0, tail)

    return sorted(out, key=order)


def find_tool(provider):
    """The provider's command line tool, or None.

    DMUX_CLAUDE_BIN and DMUX_CODEX_BIN name an exact program when the person
    chose one that agents can't find on the PATH. Otherwise the PATH, then
    the home folder's own program folders.
    """
    chosen = os.environ.get("DMUX_%s_BIN" % provider.upper())
    if chosen:
        return chosen if os.access(chosen, os.X_OK) else None
    extra = [os.path.join(home(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"]
    search = os.pathsep.join([os.environ.get("PATH", "")] + extra)
    return shutil.which(provider, path=search)


def tool_version(binary, timeout=15):
    """The version a tool prints for --version, as its first number, or None."""
    try:
        process = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=timeout,
                                 env=scrubbed_env(), stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        return None
    match = re.search(r"\d+(?:\.\d+)+", process.stdout or "")
    return match.group(0) if match else None


def scrubbed_env(base=None):
    """A copy of the environment with every credential and session marker removed."""
    env = dict(os.environ if base is None else base)
    for key in CREDENTIAL_ENV + SESSION_ENV:
        env.pop(key, None)
    return env


def provider_env(provider, folder, base=None):
    """The environment a provider's tool runs with for one seat folder."""
    env = scrubbed_env(base)
    if provider == "claude":
        env["CLAUDE_CONFIG_DIR"] = folder
        env[PROMPT_SUGGESTION_ENV] = "false"
    else:
        env["CODEX_HOME"] = folder
    return env


NAME_GUARD = "plain-name-guard.py"
NAME_GUARD_MATCHER = "Agent|Task|Workflow"


def name_guard_command():
    """The hook command that runs this runtime's plain name guard, by its stable
    path. It exits 0 when the guard is gone, so a missing file never holds an agent."""
    guard = shlex.quote(program(NAME_GUARD))
    return "[ -r %s ] || exit 0; exec python3 %s --hook" % (guard, guard)


def seed_name_guard(data):
    """Register the plain name guard as a PreToolUse hook in a seat's settings.

    Every sub-agent an agent starts shows as a pill with its name on it, so the
    guard refuses a name that is not a plain sentence (a code such as rt-s6, a
    file name, a hash) before the sub-agent starts. An entry that already runs
    a plain-name-guard.py is kept exactly as it is, the person's own edits
    included, and every other hook is kept. Hooks DMUX can't read are left
    alone. Returns True when DATA changed.
    """
    hooks = data.get("hooks", {})
    if not isinstance(hooks, dict):
        return False
    entries = hooks.get("PreToolUse", [])
    if not isinstance(entries, list):
        return False
    for entry in entries:
        for hook in (entry.get("hooks") or []) if isinstance(entry, dict) else []:
            if isinstance(hook, dict) and NAME_GUARD in str(hook.get("command") or ""):
                return False
    entries.append({"matcher": NAME_GUARD_MATCHER,
                    "hooks": [{"type": "command", "command": name_guard_command()}]})
    hooks["PreToolUse"] = entries
    data["hooks"] = hooks
    return True


def seed_claude_settings(folder):
    """Prompt suggestions off and the plain name guard on in the seat folder's
    settings, keeping every other key.

    The dock reads a suggestion as the person's own draft, so it must never
    appear. The guard keeps every sub-agent's pill readable. A settings file
    DMUX can't parse is left alone; the launch's environment still turns
    suggestions off.
    """
    path = os.path.join(folder, "settings.json")
    data = {}
    if os.path.exists(path):
        data = read_json(path, None)
        if not isinstance(data, dict):
            return False
    changed = False
    if data.get("promptSuggestionEnabled") is not False:
        data["promptSuggestionEnabled"] = False
        changed = True
    changed = seed_name_guard(data) or changed
    if changed:
        write_json_atomic(path, data, file_mode(path))
    return True
