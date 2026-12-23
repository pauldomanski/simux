#!/usr/bin/env python3
"""Recently touched files under a project, as neutral JSON metadata.

This is the Photoshop-thumbnails surface behind a split: the operator asked that
a split pane offer "a set of relevant files... like square thumbnails, a menu of
what to use the split pane for", and the case that matters most is the Cowork
one, where an agent has just delivered an artifact and they want to look at it.

IT RUNS ON THE LANE HOST, and that is the whole reason it exists as a script
rather than a filesystem walk inside the app. The agents run in tmux lanes on
the server, so the Markdown, the PDFs and the HTML they write are THERE. DMUX
runs on the Mac. A recents list built from the Mac's disk would be a list of
files nobody just delivered. A project carries its own host, so this also lands
on a client's own box unchanged.

IT RETURNS NEUTRAL METADATA AND DECIDES NO ELIGIBILITY. It used to keep a small
PREVIEWABLE allow list and drop everything not on it, which was the set a DOC
pane can draw. But two consumers read this listing and they want different things
from it: the chooser's shelf offers tiles DMUX can render or bring to the Mac,
and the chat composer's `#` picker references ANY file the operator points at,
source files above all. A narrow allow list here threw the source files and the
chat references away before either consumer could ask for them, and the client
then RE-classified the little that survived against its own broader reader list.
So the walk now hands back every recent file it is safe to offer, and each
consumer selects what it can use and takes its own display slice afterwards. The
one judgement left here is safety, not usefulness, and the `kind` this used to
stamp is gone: the client owns the reader list, so a classification from this
side could only drift from it.

Four protections it keeps, because widening the list must not widen these:

  - **Newest first, and the time is the file's, not the walk's.** The operator
    is looking for what just changed.
  - **Never leave the project.** Symlinks out are not followed and `..` cannot
    appear in a result. A file picker that can be walked out of its own root is
    a file picker that will eventually read something it should not.
  - **Skip the noise, and skip the hidden.** node_modules, .git, target, dist
    and friends bury the one file an agent just wrote under ten thousand it did
    not, and a dotfile is configuration the operator did not deliver. The old
    allow list hid both of these by accident, because a `.env` or a `.o` simply
    was not on it; now that the list is gone they are refused on purpose.
  - **Offer no binary the app can do nothing with.** A file reads as text unless
    its first bytes say otherwise, which keeps every source language and the
    estate's extensionless scripts while it refuses compiled output, archives
    and media. Images and PDFs are the one exception: they are binary by content
    but the chooser draws the one and brings the other, so they are named and
    let through rather than sniffed.

Usage:  recent-files.py <dir> [--limit N]
"""

import json
import os
import stat
import sys
import time

# Binary by content, but wanted anyway: the chooser renders an image in a doc
# pane and brings a PDF to the Mac, so these are offered by name and skip the
# text sniff below that would otherwise refuse them. The list mirrors the
# client's own image and fetch handling; a raster type added there but not here
# is only missed from the shelf, never mishandled, because the client still
# decides for itself what it can draw.
WANTED_MEDIA = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif", ".pdf",
}

# Directories that are never the artifact. Checked by exact name at any depth.
NOISE = {
    "node_modules", ".git", "target", "dist", "build", ".next", ".venv",
    "__pycache__", ".cache", "vendor", ".turbo", "coverage", ".pytest_cache",
}

# A walk has to end. A project with a runaway tree must cost a shorter list,
# never a hung dropdown.
MAX_ENTRIES_SCANNED = 20000
DEFAULT_LIMIT = 24

# How much of a file to read when telling text from binary. A NUL byte in the
# first few KB is what a practical binary carries in its header and a text file
# does not, which is git's own heuristic. Small on purpose: the walk already
# stats thousands of files, and this adds one short read to each candidate that
# is not already known-wanted media.
SNIFF_BYTES = 4096


def is_binary(path):
    """True when the file's opening bytes read as binary, or cannot be read.

    A file the walk cannot open is one no consumer could open either, so it is
    refused here rather than offered as a tile that fails on the press.
    """
    try:
        with open(path, "rb") as handle:
            return b"\x00" in handle.read(SNIFF_BYTES)
    except OSError:
        return True


def main(argv):
    if len(argv) < 2:
        return out({"ok": False, "detail": "usage: recent-files.py <dir> [--limit N]"})
    root = os.path.realpath(os.path.expanduser(argv[1]))
    limit = DEFAULT_LIMIT
    if "--limit" in argv:
        try:
            limit = max(1, min(200, int(argv[argv.index("--limit") + 1])))
        except (ValueError, IndexError):
            pass

    if not os.path.isdir(root):
        # Not an error the operator caused: a seeded project can name a path
        # that exists on another machine. An empty list with a reason beats a
        # crash, and beats a list of the wrong directory's files.
        return out({"ok": True, "root": root, "files": [],
                    "detail": "no such directory on this host"})

    found = []
    scanned = 0
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        dirnames[:] = [d for d in dirnames if d not in NOISE and not d.startswith(".")]
        for name in filenames:
            scanned += 1
            if scanned > MAX_ENTRIES_SCANNED:
                break
            # A hidden file is configuration the operator did not deliver. The
            # old allow list dropped it by accident because it carried no
            # matching extension; now the list is gone this refuses it outright,
            # which is the dotfile half of "skip the hidden".
            if name.startswith("."):
                continue
            full = os.path.join(dirpath, name)
            # Never leave the project. realpath resolves the symlink; the
            # prefix test is what refuses one pointing outside.
            real = os.path.realpath(full)
            if not real.startswith(root + os.sep) and real != root:
                continue
            try:
                st = os.stat(real)
            except OSError:
                continue
            # Only regular files, and not merely for tidiness: the binary sniff
            # opens the file, and a read of a fifo, a socket or a device would
            # block the whole walk on it.
            if not stat.S_ISREG(st.st_mode):
                continue
            # The one judgement left here is safety. Text and source pass, the
            # wanted media pass by name, and everything else that reads as binary
            # is refused so no consumer is handed a file it can do nothing with.
            if os.path.splitext(name)[1].lower() not in WANTED_MEDIA and is_binary(real):
                continue
            found.append({
                "path": real,
                "name": name,
                "rel": os.path.relpath(real, root),
                "bytes": st.st_size,
                "modified": int(st.st_mtime),
                "minutesAgo": max(0, int((time.time() - st.st_mtime) // 60)),
            })
        if scanned > MAX_ENTRIES_SCANNED:
            break

    found.sort(key=lambda f: f["modified"], reverse=True)
    return out({
        "ok": True,
        "root": root,
        "truncated": scanned > MAX_ENTRIES_SCANNED,
        "files": found[:limit],
    })


def out(payload):
    print(json.dumps(payload))
    return 0 if payload.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
