#!/usr/bin/env python3
"""Read Operator's answer to a question card, so the lane that asked can act.

    answers-reply.py <note.md>              his newest answer
    answers-reply.py --all <note.md>        every answer, oldest first
    answers-reply.py --wait 600 <note.md>   wait up to 600 seconds for one

The inbox writes his answer beside the card and types the same words into the
lane that asked. A lane that was restarted, or one that would rather look here
than watch its own screen, reads it here instead.

It prints one block for each answer, with these parts:
    note         where the card is
    reply        where his answer is
    lane         the lane the answer names
    replied      the moment he answered
    answers      what he picked or typed, by question
    skipped      the questions he left for the asker to decide
    decide_rest  true when he asked for the rest to be decided
    unread       lines no question claimed, kept rather than dropped
    gallery      what he marked on each media tile, in the card's tile order
    text         his answer, word for word

An eval answer carries its Pass or Fail pick and the indented notes under it.

A GALLERY IS READ BY TILE. The media door spec's section 8 is the grammar and
`gallery` is the reading, one entry per tile he marked:

    {"id": "pan", "verdict": "Redo", "boxes": [[0.42, 0.06, 0.65, 0.22]],
     "marks": [{"at": "00:00:04.12", "box": null, "note": "he leaves frame"}],
     "notes": ["face clearly out of focus"]}

The verdict is his Pass, Fail or Redo, and the last one he wrote stands. The
boxes are the frame fractions he drew, x0,y0,x1,y1. The marks are the moments
he named in a video, each with its own box and note. The notes are the
indented lines he wrote under a verdict or a box. A line the grammar does not
carry is kept there too, in the order he wrote it. A tile he left alone has no
entry at all, and a gallery he left alone is skipped like any other question.

It ends 0 with an answer, 3 when there is none yet, and 2 when the card cannot
be read. It ends 2 as well when the card breaks a rule a form has to follow.
The grammar is the one the writer and the shape check share. The four numbers
come out of the convention as it is read, so nothing here holds a rule of its
own.
"""
import json
import os
import pathlib
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import askform  # noqa: E402


def usage():
    print(__doc__)
    return 2


def replies_for(note):
    base = note.name[:-3] if note.name.endswith(".md") else note.name
    folder = note.parent / "replies"
    if not folder.is_dir():
        return []
    found = sorted(folder.glob("%s-reply-*.md" % base), key=lambda p: (p.name, p.stat().st_mtime))
    return found


def read_reply(note, form, path):
    text = path.read_text(encoding="utf-8", errors="replace")
    front, body = askform.split_front(text)
    lane = replied = ""
    for line in (front or "").split("\n"):
        for key in ("lane", "replied"):
            if line.startswith(key + ":"):
                if key == "lane":
                    lane = line[len(key) + 1:].strip()
                else:
                    replied = line[len(key) + 1:].strip()
    body = body.strip("\n") if front is not None else text.strip("\n")
    read = askform.parse_reply(form, body)
    read.update({"note": str(note), "reply": str(path), "lane": lane, "replied": replied, "text": body})
    return {k: read[k] for k in ("note", "reply", "lane", "replied", "answers", "skipped",
                                 "decide_rest", "unread", "gallery", "text")}


def main(argv):
    every = False
    wait = 0
    args = []
    i = 1
    while i < len(argv):
        a = argv[i]
        if a == "--all":
            every = True
        elif a == "--wait":
            i += 1
            try:
                wait = int(argv[i])
            except (IndexError, ValueError):
                return usage()
        elif a in ("-h", "--help"):
            return usage()
        else:
            args.append(a)
        i += 1
    if len(args) != 1:
        return usage()
    note = pathlib.Path(args[0]).expanduser()
    try:
        text = note.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        print("Cannot read %s: %s" % (note, exc), file=sys.stderr)
        return 2
    form = askform.parse_note(text)
    if form is None:
        print("%s is not an ask note." % note, file=sys.stderr)
        return 2
    # THE SAME GRAMMAR THAT WROTE IT JUDGES IT AGAIN HERE, with the canon's four
    # numbers read at this moment. A note that breaks the form's own rules
    # cannot be read back by question id with any confidence: the card dropped
    # the questions that broke them, so a lane that took this reply as complete
    # would act on answers Operator was never shown.
    _, why = askform.normalize(form)
    if why:
        print("%s is not a lawful ask note:" % note, file=sys.stderr)
        for one in why:
            print("   - %s" % one, file=sys.stderr)
        return 2
    deadline = time.monotonic() + wait
    while True:
        found = replies_for(note)
        if found or time.monotonic() >= deadline:
            break
        time.sleep(min(5, max(0.2, deadline - time.monotonic())))
    if not found:
        print("No reply yet.", file=sys.stderr)
        return 3
    if every:
        print(json.dumps([read_reply(note, form, p) for p in found], indent=1))
    else:
        print(json.dumps(read_reply(note, form, found[-1]), indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
