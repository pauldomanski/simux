"""The agent record and how an agent is launched.

An agent's record is agent.json in its own folder under DMUX's agents folder.
It names the seat, the runtime, the model, how much the agent does on its own,
the project folder, the session to resume and the person's consent to trust
the folder. Nothing here writes into the project folder.
"""

import json
import os
import re
import uuid

import dmuxrt
from dmuxrt import Refusal

SCHEMA = "dmux_agent@1"
AUTONOMY = ("ask", "edits", "full")
RUNTIMES = ("claude", "codex")
MODEL_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,63}$")

# How much it does on its own, in each tool's own words.
CLAUDE_PERMISSION = {"ask": "default", "edits": "acceptEdits", "full": "bypassPermissions"}
CODEX_POLICY = {
    "ask": ("on-request", "read-only"),
    "edits": ("untrusted", "workspace-write"),
    "full": ("never", "danger-full-access"),
}


def agent_dir(lane):
    return os.path.join(dmuxrt.agents_root(), dmuxrt.check_lane(lane))


def agent_path(lane):
    return os.path.join(agent_dir(lane), "agent.json")


def load(lane):
    value = dmuxrt.read_json(agent_path(lane))
    if not isinstance(value, dict) or value.get("schema") != SCHEMA:
        raise Refusal("no_agent", "SIMUX has no agent called %s on this machine." % lane, lane=lane)
    return value


def save(agent):
    dmuxrt.write_json_atomic(agent_path(agent["lane"]), agent, 0o600)


def models():
    """The model chips per runtime, and the tool versions they were read from."""
    value = dmuxrt.read_json(os.path.join(dmuxrt.HERE, "models.json"))
    if not isinstance(value, dict) or value.get("schema") != "dmux_models@1":
        raise Refusal("models_missing", "SIMUX's list of models is missing from this machine.")
    return value


def check_model(model):
    if model in (None, "", "default"):
        return "default"
    if not isinstance(model, str) or not MODEL_ID.match(model):
        raise Refusal("bad_model", "That model name has characters SIMUX won't pass to a terminal.")
    return model


def check_folder(folder, subfolder=None):
    if not isinstance(folder, str) or not os.path.isabs(folder):
        raise Refusal("bad_folder", "The project folder must be a full path.")
    folder = os.path.normpath(folder)
    work = folder
    if subfolder:
        if os.path.isabs(subfolder) or ".." in subfolder.split(os.sep):
            raise Refusal("bad_folder", "The subfolder must be inside the project folder.")
        work = os.path.normpath(os.path.join(folder, subfolder))
    return folder, work


def work_folder(agent):
    return check_folder(agent.get("folder"), agent.get("subfolder"))[1]


def create(lane, seat, folder, runtime=None, model=None, autonomy="ask", name=None, role=None, subfolder=None):
    dmuxrt.check_lane(lane)
    dmuxrt.check_seat_name(seat)
    provider = dmuxrt.seat_provider(seat)
    runtime = runtime or provider
    if runtime not in RUNTIMES:
        raise Refusal("bad_runtime", "An agent runs with Claude or Codex.")
    if runtime != provider:
        raise Refusal("seat_mismatch", "A %s agent needs a %s seat." % (
            "Claude" if runtime == "claude" else "Codex", "Claude" if runtime == "claude" else "Codex"))
    if not os.path.isdir(dmuxrt.seat_home(seat)):
        raise Refusal("no_seat", "There's no seat called %s on this machine." % seat, seat=seat)
    if autonomy not in AUTONOMY:
        raise Refusal("bad_autonomy", "Choose how much the agent does on its own.")
    folder, work = check_folder(folder, subfolder)
    if os.path.exists(agent_path(lane)):
        raise Refusal("exists", "An agent called %s already exists on this machine." % lane, lane=lane)
    agent = {
        "schema": SCHEMA,
        "lane": lane,
        "name": (name or lane).strip()[:60] or lane,
        "role": (role or "").strip()[:200] or None,
        "runtime": runtime,
        "seat": seat,
        "model": check_model(model),
        "autonomy": autonomy,
        "folder": folder,
        "subfolder": subfolder or None,
        # Claude Code takes the session's id at its first launch, so every later
        # launch resumes the same conversation. Codex names its own sessions,
        # which the first launch after one exists records here.
        "session": {"id": str(uuid.uuid4()) if runtime == "claude" else None},
        "consent": {"trust": None},
        "createdAt": dmuxrt.utc_stamp(),
        "createdEpoch": dmuxrt.now(),
        "lastBootAt": None,
    }
    dmuxrt.ensure_dir(agent_dir(lane))
    save(agent)
    return agent


def render_instructions(agent):
    path = os.path.join(dmuxrt.HERE, "templates", "instructions.md")
    with open(path, encoding="utf-8") as handle:
        text = handle.read()
    values = {
        "agent": agent.get("name") or agent["lane"],
        "lane": agent["lane"],
        "folder": work_folder(agent),
        # The stable path, through runtime/current on an installed machine, so
        # the instructions stay right after an update.
        "inbox": dmuxrt.program("dmux-inbox"),
        "notes": os.path.join(agent_dir(agent["lane"]), "notes"),
    }
    for key, value in values.items():
        text = text.replace("{" + key + "}", value)
    return text.strip() + "\n"


def claude_transcript(seat_folder, session_id):
    """Does Claude Code hold a conversation with this id in this seat?"""
    projects = os.path.join(seat_folder, "projects")
    try:
        slugs = os.listdir(projects)
    except OSError:
        return False
    return any(os.path.isfile(os.path.join(projects, slug, session_id + ".jsonl")) for slug in slugs)


def codex_sessions(seat_folder):
    """Codex's saved sessions in a seat, newest first, as (id, cwd, mtime)."""
    found = []
    for base, _dirs, files in os.walk(os.path.join(seat_folder, "sessions")):
        for name in files:
            if not (name.startswith("rollout-") and name.endswith(".jsonl")):
                continue
            path = os.path.join(base, name)
            try:
                with open(path, encoding="utf-8") as handle:
                    first = json.loads(handle.readline() or "{}")
                mtime = os.path.getmtime(path)
            except (OSError, ValueError):
                continue
            payload = first.get("payload") if isinstance(first, dict) else None
            if isinstance(payload, dict) and isinstance(payload.get("id"), str):
                found.append((payload["id"], payload.get("cwd"), mtime))
    return sorted(found, key=lambda row: row[2], reverse=True)


def codex_resume_id(agent, seat_folder):
    """The Codex session this agent should resume, or None for a new one."""
    sessions = codex_sessions(seat_folder)
    known = (agent.get("session") or {}).get("id")
    if known and any(row[0] == known for row in sessions):
        return known
    work = work_folder(agent)
    since = agent.get("createdEpoch") or 0
    for session_id, cwd, mtime in sessions:
        if cwd and os.path.normpath(cwd) == work and mtime >= since:
            return session_id
    return None


def launch_plan(agent):
    """The exact command, environment and folder an agent starts with."""
    seat = agent.get("seat")
    dmuxrt.check_seat_name(seat)
    runtime = agent.get("runtime")
    if runtime not in RUNTIMES or runtime != dmuxrt.seat_provider(seat):
        raise Refusal("seat_mismatch", "This agent's seat doesn't match how it runs.")
    folder = dmuxrt.seat_home(seat)
    if not os.path.isdir(folder):
        raise Refusal("no_seat", "The seat %s is missing from this machine." % seat, seat=seat)
    autonomy = agent.get("autonomy") if agent.get("autonomy") in AUTONOMY else "ask"
    model = check_model(agent.get("model"))
    work = work_folder(agent)
    binary = dmuxrt.find_tool(runtime) or runtime
    instructions = render_instructions(agent)
    env = dmuxrt.provider_env(runtime, folder)
    env["DMUX_AGENT"] = agent["lane"]
    env["DMUX_AGENT_HOME"] = agent_dir(agent["lane"])
    # The folder that holds dmux-inbox by its stable path goes first, so the
    # agent can run the tool by its bare name.
    env["PATH"] = os.pathsep.join([os.path.dirname(dmuxrt.program("dmux-inbox")), env.get("PATH", "/usr/bin:/bin")])
    resume = None
    if runtime == "claude":
        session_id = (agent.get("session") or {}).get("id")
        argv = [binary]
        if model != "default":
            argv += ["--model", model]
        argv += ["--permission-mode", CLAUDE_PERMISSION[autonomy], "--append-system-prompt", instructions]
        if session_id:
            if claude_transcript(folder, session_id):
                argv += ["--resume", session_id]
                resume = session_id
            else:
                argv += ["--session-id", session_id]
    else:
        approval, sandbox = CODEX_POLICY[autonomy]
        resume = codex_resume_id(agent, folder)
        argv = [binary] + (["resume", resume] if resume else [])
        argv += ["-C", work]
        if model != "default":
            argv += ["-m", model]
        argv += ["-a", approval, "-s", sandbox, "-c", "developer_instructions=" + json.dumps(instructions)]
    return {"argv": argv, "env": env, "cwd": work, "resume": resume, "instructions": instructions}


def trust(agent):
    """Record the person's answer to "Let this agent work in this folder?" for its seat.

    Called only after the person pressed ALLOW AND START in DMUX. Claude Code
    reads the answer from the seat's .claude.json for that folder; Codex reads
    it from the seat's config.toml. Every other setting is kept.
    """
    seat_folder = dmuxrt.seat_home(agent["seat"])
    work = work_folder(agent)
    if agent["runtime"] == "claude":
        path = os.path.join(seat_folder, ".claude.json")
        data = {}
        if os.path.exists(path):
            data = dmuxrt.read_json(path, None)
            if not isinstance(data, dict):
                raise Refusal("settings_unreadable", "SIMUX couldn't read Claude Code's settings for this seat.")
        # NO WIZARD. P10 press finding (run p8m9, 3 Oct 2026): a new seat holding
        # oauthAccount but no hasCompletedOnboarding left Claude Code 2.1.280 on its
        # first run screen ("Welcome to Claude Code ... Choose the text style"), so the
        # agent stayed Starting and never reached Ready. dmux ruled (14:38Z, 3 Oct
        # 2026) that the place that answers trust also writes this key. It reuses the
        # rule of scripts/client-box-kit/payload/seat-home-seed.py ("NO WIZARD:
        # hasCompletedOnboarding and the onboarding fields"). Merge, never replace: only
        # when the key is absent, so a value the person set (true or false) stays, and
        # theme is left out because estate seats read true with no theme and never show
        # the picker.
        if "hasCompletedOnboarding" not in data:
            data["hasCompletedOnboarding"] = True
        projects = data.get("projects")
        if not isinstance(projects, dict):
            projects = {}
        entry = projects.get(work)
        if not isinstance(entry, dict):
            entry = {}
        entry["hasTrustDialogAccepted"] = True
        projects[work] = entry
        data["projects"] = projects
        dmuxrt.write_json_atomic(path, data, dmuxrt.file_mode(path))
    else:
        path = os.path.join(seat_folder, "config.toml")
        text = ""
        if os.path.exists(path):
            with open(path, encoding="utf-8") as handle:
                text = handle.read()
        header = "[projects.%s]" % json.dumps(work)
        if header not in text:
            if text and not text.endswith("\n"):
                text += "\n"
            text += "\n%s\ntrust_level = \"trusted\"\n" % header
            dmuxrt.write_atomic(path, text, dmuxrt.file_mode(path))
    agent.setdefault("consent", {})["trust"] = {"folder": work, "at": dmuxrt.utc_stamp()}
    save(agent)
    return agent
