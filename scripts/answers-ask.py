#!/usr/bin/env python3
"""File one question card for Operator, from the questions a lane hands it.

    answers-ask.py <form.json> [--lane LANE] [--slug SLUG] [--body TEXT]
    answers-ask.py <form.json> --check          judge it, write nothing
    answers-ask.py <form.json> --print          write the note to stdout, file nothing
    answers-ask.py <form.json> --out NOTE.md    write the note there, file nothing

    One line from a shell, for a lane in a hurry:
      printf '%s' '{"lane":"dmux","ask":{"title":"Ship it?","questions":[{"id":"ship","text":"Ship eighty tonight?","kind":"yesno","recommend":"Yes"}]}}' | answers-ask.py -

Operator, 2026-08-26, on Claude Design's question form: "Multiple choice is just
amazing. I love it. I want literally this exact format built in for whenever I'm
queried about something. It's so much better than me having to go through
everything. If anything needs my input, this is how it should be structured."
And, asking for depth the same morning: "Anything that requires a decision
should be optimized to extract that decision in the clearest way possible with
the least friction possible for me as a user."

THE RULES, which bind every agent that asks him anything (canon, the ask
section of ~/.dmux/estate/ANSWERS-CONVENTION.md):

  1. Ask in one card, batched. Every decision one matter needs goes in one
     note. Never two notes for one matter; never a second card while the first
     stands unanswered.
  2. Every question offers options. Each option has a label and a short
     gloss. One option is marked as the recommended default, in words. The
     gloss is required on a `multi` and a `single`, which is where the card
     draws one, and refused on a pill cell, which has nowhere to draw it. The
     recommendation is required on every choice question.
     `"recommend": "4"` marks it by label, for a scale built from `steps`.
  3. Open text only when options cannot exist. Any choice question may add
     "Something else" (`"other": true`) for the answer no option carries. An
     eval's maker note is the named exception and follows its Pass or Fail
     verdict.
  4. Nothing is mandatory. A question he skips is a skip, and the asker
     decides everything he skips.
  5. The card names what happens on send (`on_send`) and on "decide the rest"
     (`on_decide`).
  6. The reply is one message, read by question id with answers-reply.py.
  7. A preselected answer is lawful only when the note says `"preselect": true`.
  8. Every word on the card is his reading: short, plain, a capital to open,
     properly punctuated, no machine words, canon 17a.

THE JSON, the shape a lane already thinks in:

    {
      "lane": "dmux",
      "slug": "ship-eighty",
      "ask": {
        "title": "Ship eighty tonight?",
        "intro": "Four calls; skip whatever you don't care about and I'll decide.",
        "on_send": "I ship on your word and report the install in your inbox.",
        "on_decide": "I ship after your morning mail with nothing held back.",
        "questions": [
          {"id": "ship", "text": "Ship eighty to your Mac tonight?", "kind": "yesno",
           "help": "The gate passed at 03:12Z.",
           "options": [{"label": "Yes", "recommended": true}, {"label": "No"}]},
          {"id": "when", "text": "When?", "kind": "segment", "preselect": true,
           "options": [{"label": "Now"}, {"label": "After your mail", "recommended": true}]},
          {"id": "hold", "text": "Anything to hold back?", "kind": "multi", "other": true,
           "options": [{"label": "The reply box", "gloss": "new this round",
                        "recommended": true},
                       {"label": "The status bar words", "gloss": "reworded this round"}]},
          {"id": "line", "text": "How hard do I hold the line?", "kind": "scale",
           "steps": 5, "recommend": "4", "low": "Let it run", "high": "Every rand"},
          {"id": "note", "text": "A word for the ship note?", "kind": "text",
           "lines": "many", "placeholder": "Optional"}]}}

The seven kinds and the reply line each produces:

    multi    rows, square marks, many on      id: A; B
    single   rows, round marks, one on        id: A
    segment  two to four cells in one pill    id: A
    yesno    a two cell pill, Yes and No      id: Yes
    scale    two to seven rungs, ends worded  id: 4 of 5
    text     a box, one line or many          id: his words, more lines indented
    eval     an image, Pass or Fail, notes     id: Pass, notes indented

`kind` defaults to `multi`. A `yesno` may write only the cell it recommends
and the other is spelled for it. A `scale` takes `steps` or its own options,
and names its recommended rung with `"recommend"`. `section` on a question
draws a small heading when the word changes. `intro` defaults to the count in
words and the skip promise. An empty optional field is dropped, never written
blank. An `eval` takes `image`, `alt`, and 12 to 16 words of `help`; its Pass
and Fail options and notes box are fixed by the template.

THE FOUR NUMBERS come out of ANSWERS-CONVENTION.md at the moment of judging:
max_ask_questions 24, max_ask_options 6, max_segment_options 4 and
max_scale_steps 7. A five cell segment and an eight rung scale are refused in
the canon's own words.

IT FILES THROUGH answers-file.sh AND NEVER BY ITSELF, which is the convention's
own rule since 2026-08-24: the wrapper judges the note against the shape canon
and canon 17a BEFORE writing it, and fails closed. Everything here happens in a
temporary file until that wrapper says yes. The grammar itself is askform.py,
the same module the shape check judges with and answers-reply.py reads with,
so a form that passes here draws in the inbox and reads back by id.

EVERY REFUSAL NAMES ITSELF AND NOTHING IS WRITTEN AFTER ONE. A form Operator cannot
answer is worse than no form: he reads it, it has no way back, and the note
cannot be corrected in place.

EVERY EXAMPLE ABOVE IS ONE THIS HELPER ACCEPTS, and tests/askHelperDocs.test.ts
in the DMUX kit proves it by pulling each of them out of this text and running
it through --check. A read refused an earlier version of this file for showing a
one line command and a longer form that the grammar below then rejected, which
is the first thing a lane copies and the worst place to be wrong.
"""
import argparse
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import askform  # noqa: E402


def _filer():
    """The wrapper that judges and files. The estate's own copy first, then the
    one that travels in the DMUX kit, which is what a client box has."""
    named = os.environ.get("ANSWERS_FILER")
    if named:
        return named
    estate = pathlib.Path.home() / ".dmux/bin/answers-file.sh"
    if estate.is_file():
        return str(estate)
    return str(pathlib.Path(__file__).resolve().parent / "answers-file.sh")


def main(argv):
    ap = argparse.ArgumentParser(add_help=True, description=__doc__.splitlines()[0])
    ap.add_argument("json", metavar="questions",
                    help="the file of questions, or a dash to read from the pipe")
    ap.add_argument("--lane", default=None, help="the lane filing this ask")
    ap.add_argument("--slug", default=None, help="the file name's own words")
    ap.add_argument("--body", default=None, help="one sentence under the form")
    ap.add_argument("--out", default=None, help="write the note here and file nothing")
    ap.add_argument("--print", action="store_true", help="show the note and file nothing")
    ap.add_argument("--check", action="store_true", help="judge it, write nothing")
    args = ap.parse_args(argv[1:])

    try:
        raw = sys.stdin.read() if args.json == "-" else pathlib.Path(args.json).read_text()
    except OSError as exc:
        print("answers-ask: cannot read the form: %s" % exc, file=sys.stderr)
        return 2
    try:
        doc = json.loads(raw)
    except ValueError as exc:
        print("answers-ask: that is not JSON: %s" % exc, file=sys.stderr)
        return 2

    # `ask` may be the whole document, for a caller with nothing else to say.
    if isinstance(doc, dict) and "ask" not in doc and "questions" in doc:
        doc = {"ask": doc}
    if isinstance(doc, dict):
        # THE FORM LANE IS THE ENVELOPE. A named caller may fill an old form
        # that has no lane, but it may not redirect a form that names one.
        envelope_lane = doc.get("lane")
        if args.lane and isinstance(envelope_lane, str) and envelope_lane != args.lane:
            print("Answers-ask is refusing because the form names lane '%s' but the caller named lane '%s'; change the caller lane to '%s' or the form lane to '%s'."
                  % (envelope_lane, args.lane, envelope_lane, args.lane), file=sys.stderr)
            return 3
        if args.lane and "lane" not in doc:
            doc["lane"] = args.lane
        if args.slug:
            doc["slug"] = args.slug
    form, reasons = askform.normalize(doc)
    body = args.body or (doc.get("body") if isinstance(doc, dict) else None) or askform.BODY
    if isinstance(body, str) and any(c in body for c in "\u2013\u2014"):
        reasons.append("the body carries an em or en dash; canon 17a, use a comma or a colon")
    if reasons:
        print("answers-ask: REFUSING, this form is not one Operator could answer:",
              file=sys.stderr)
        for reason in reasons:
            print("    - %s" % reason, file=sys.stderr)
        return 3

    asked = time.strftime("%Y-%m-%dT%H:%MZ", time.gmtime())
    text = askform.render_note(form, asked, body=body)

    if args.print:
        sys.stdout.write(text)
        return 0
    if args.out:
        pathlib.Path(args.out).write_text(text)
        print("answers-ask: wrote %s" % args.out)
        return 0

    # NOTHING REACHES THE TREE UNJUDGED. The note lives in a temporary file
    # until the wrapper has said yes, which is the ordering the convention
    # spells out: a note that reaches his inbox malformed is malformed for ever.
    filer = _filer()
    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False) as fh:
        fh.write(text)
        tmp = fh.name
    try:
        argv2 = [filer, "--check", tmp] if args.check else [filer, form["lane"], form["slug"], tmp]
        done = subprocess.run(["sh"] + argv2, capture_output=True, text=True)
        sys.stdout.write(done.stdout)
        sys.stderr.write(done.stderr)
        return done.returncode
    finally:
        os.unlink(tmp)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
