#!/usr/bin/env python3
"""The ask grammar, shared by every estate helper that writes or reads an ask.

Operator, 2026-08-26, on Claude Design's question form: "Anything that requires a
decision should be optimized to extract that decision in the clearest way
possible with the least friction possible for me as a user." So a decision
that is his is asked ONE way on every lane, an ask note, and this module is
the one place its grammar is spelled. answers-ask.py writes through it,
answers-reply.py reads through it, and answers-shape-check.py judges through
it, so the three cannot drift on a rule.

THE RULES, word for word from ANSWERS-CONVENTION.md, "THE ASK NOTE, AND THE
ONE WAY A DECISION IS ASKED":

  1. Ask in one card, batched. Every decision one matter needs goes in one
     note. Never two notes for one matter. Never a second card for the same
     matter while the first stands unanswered.
  2. Every question offers options. Each option has a label and a short gloss.
     One option is marked as the recommended default, in words.
  3. Open text only when options cannot exist. A name, a number, a sentence
     that only Operator can write. Every choice question may add "Something else"
     for the answer no option carries. An eval's maker note is the named
     exception and follows its Pass or Fail verdict.
  4. Nothing is mandatory. A question he skips is a skip. The asker decides
     everything he skips, and says so in the intro.
  5. The card names what happens on send, and what happens on "decide the
     rest".
  6. The reply is one message. The lane reads it by question id and acts. It
     never asks the same question again in the terminal.
  7. A preselected answer is lawful only when the asker says so in the note.
     The default state of a card is nothing picked.
  8. Every word on the card is Operator's reading: short, plain, a capital to
     open, properly punctuated, no machine words, canon 17a.

THE EIGHT KINDS, and the reply line each one produces:

  multi    rows with a square mark, many may be on   id: A; B
  single   rows with a round mark, one may be on     id: A
  segment  two to four short choices in one pill     id: A
  yesno    a two cell pill, Yes and No               id: Yes
  scale    a pill of two to seven rungs, ends worded id: 4 of 5
  text     a box, one line or many                   id: his words
  eval     an image, Pass or Fail, and notes         id: Pass, notes indented
  gallery  a grid of media tiles, a verdict each     item id: Pass, or a box

RULE 2 IS ENFORCED WHERE EACH HALF IS DRAWN. A gloss is required on every
option of a `multi` or a `single`, which is where the card draws one, and
REFUSED on a pill cell, because a segment cell, a Yes and a rung are short
words side by side with nowhere to put a second line: a gloss written there
would be words Operator never sees. A scale says its help at its ends instead, in
`low` and `high`. The recommendation is required on every choice question,
all five kinds, because that is the half rule 2 exists for.

A value that matches no option label is his own words, the "Something else"
row. The trailer line `Decide the rest for me.` is his explicit word for
everything he skipped. A skipped question has no line at all.

THE GALLERY, added 2026-09-03 for the media room. Its contract is
~/.dmux/estate/MEDIA-DOOR-SPEC.md, sections 7 and 8, and the tiles are
served by the media door, which is the only place these bytes come from. A
gallery carries `items` where the other kinds carry options, one per media
file, and the card lays the grid out from each item's w and h with no round
trips:

  - id: pan                  stable, and never the sha
    media: /abs/path.png     absolute, under a media door root
    sha256: <64 hex>         the media sha at filing time
    w: 1080
    h: 1350
    kind: image              or video
    thumb_sha256: <64 hex>
    poster_sha256: <64 hex>  video only, and required there
    duration: 6.0            video only
    alt: <plain text>        capped like a gloss
    compare: /abs/path.png   optional, and travels with compare_sha256
    checks: [mark-blank]     optional short tokens

Items are capped by max_ask_questions, the number the card already carries, so
nothing new is asked of the canon. A gallery offers no options and needs no
recommendation, for the reason an eval needs none: its verdicts are fixed and
drawn by the card. HIS REPLY NAMES THE ITEM, not the question, so an item id
shares one name space with the question ids and a clash is refused:

    pan: Pass
    pan: box 0.42,0.06,0.65,0.22
      this panel
    reel: at 00:00:04.12 box 0.10,0.60,0.40,0.95
      the shoe leaves frame here

A box is four fractions of the frame, x0,y0,x1,y1, four decimals at most, with
x0 below x1 and y0 below y1. A timecode is HH:MM:SS.ff. Several lines may name
one item and their order is kept. A line the grammar does not carry is kept as
one of that item's notes rather than dropped, because his words are his.

THE NUMBERS are read from the canon AT THE MOMENT OF JUDGING, never
remembered:

  max_ask_questions: 24    max_segment_options: 4
  max_ask_options: 6       max_scale_steps: 7

and, since 2026-08-31 (Operator: "They're too long. They're not following the
rules."), the word caps on every string he reads on the card:

  max_ask_title_words: 12     max_ask_help_words: 40
  max_ask_intro_words: 20     max_ask_gloss_words: 16   (labels, glosses, section, placeholder, low, high)
  max_ask_question_words: 20  max_ask_line_words: 24    (on_send, on_decide)

The defaults below are today's canon values and exist only for a box that
cannot read the convention, such as a client machine. ANSWERS_CANON points
the read somewhere else, which is how a test proves the read happened at all.
"""
import copy
import re

import os

# The convention itself, read at the moment of judging and never remembered.
# ANSWERS_CANON points it somewhere else for a test that has to prove the read
# happened: the built in defaults below are today's canon numbers, so a run that
# agrees with both proves nothing about which one it read.
CANON = os.environ.get("ANSWERS_CANON") or "/home/operator/.dmux/estate/ANSWERS-CONVENTION.md"

KINDS = ("multi", "single", "segment", "yesno", "scale", "text", "eval", "gallery")
CHOICE_KINDS = ("multi", "single", "segment", "yesno", "scale", "eval")
DECIDE_LINE = "Decide the rest for me."
BODY = "Answer what you care about and skip the rest."
# The verdicts a gallery tile draws, fixed by the card like an eval's two.
GALLERY_VERDICTS = ("Pass", "Fail", "Redo")

_DEFAULTS = {
    "max_ask_questions": 24,
    "max_ask_options": 6,
    "max_segment_options": 4,
    "max_scale_steps": 7,
    # WORDS, NOT COUNTS (Operator, 2026-08-31 09:45Z: "They're too long. They're
    # not following the rules."). The grammar capped how many questions and
    # options a card carries and never how many words each one spends, so a
    # 220 word help paragraph passed the door on the TWITE card and the
    # sales daily eval ran 2,205 words. Every string he reads now has a cap,
    # read from the canon like the four above. A title is a headline, an
    # intro is a lead, a gloss is a bullet, a help is two short sentences.
    "max_ask_title_words": 12,
    "max_ask_intro_words": 20,
    "max_ask_question_words": 20,
    "max_ask_help_words": 40,
    "max_ask_gloss_words": 16,
    "max_ask_line_words": 24,
    # The copy block (dmux, 2026-08-31 10:0xZ) carries a payload Operator must read
    # whole, so it is roomy, not open: an uncapped field is the exact hole the
    # caps above closed. Two hundred words holds a homepage sentence, an email
    # or a post, and refuses a daily eval.
    "max_ask_copy_words": 200,
}

_DASHES = "\u2013\u2014"
_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight",
          "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen",
          "Sixteen", "Seventeen", "Eighteen", "Nineteen", "Twenty"]

_QUESTION_KEYS = ("id", "section", "text", "help", "image", "alt", "copy", "kind", "other", "preselect",
                  "lines", "placeholder", "low", "high")
_OPTION_KEYS = ("label", "gloss", "recommended")
# A gallery item, in the order the note writes it. The media door spec's
# section 7 is the shape; id leads, like an option's label.
_ITEM_KEYS = ("id", "media", "sha256", "w", "h", "kind", "thumb_sha256",
              "poster_sha256", "duration", "alt", "compare", "compare_sha256", "checks")


def numbers():
    """The caps, out of the canon when it names them."""
    found = dict(_DEFAULTS)
    try:
        with open(CANON, encoding="utf-8", errors="replace") as fh:
            text = fh.read()
    except OSError:
        return found
    for key in _DEFAULTS:
        m = re.search(r"^\s*%s:\s*(\d+)\s*$" % re.escape(key), text, re.M)
        if m:
            found[key] = int(m.group(1))
    return found


def count_words(n):
    """The count in words, One to Twenty, then digits."""
    return _WORDS[n] if 0 <= n < len(_WORDS) else str(n)


def default_intro(n):
    """The intro the card carries when the note gives none: the count in words
    and the skip promise, which is Operator's own line from the screenshots."""
    if n == 1:
        return "One call; skip it and I'll decide."
    return "%s calls; skip whatever you don't care about and I'll decide." % count_words(n)


def default_eval_intro(n):
    """The hold promise for a card made only of image verdicts."""
    if n == 1:
        return "One verdict. Skip it and it holds until you say."
    return "%s verdicts, one each. Skip any and it holds until you say." % count_words(n)


def _is_bad_word(value, where, reasons, capital=True):
    """One string value, judged for Operator's reading. Returns True when bad."""
    if not isinstance(value, str):
        reasons.append("%s is not text" % where)
        return True
    if value.strip() == "":
        reasons.append("%s is empty" % where)
        return True
    if "\n" in value or "\r" in value:
        reasons.append("%s must be one line" % where)
        return True
    if any(c in value for c in _DASHES):
        reasons.append("an em or en dash in %s; canon 17a, use a comma or a colon" % where)
        return True
    if value[0] in "\"'" and value[-1] in "\"'" and len(value) > 1:
        reasons.append("%s opens and closes with a quote mark, which the reader strips" % where)
        return True
    if value.lstrip().startswith("-"):
        reasons.append("%s opens with a dash, which the note reader takes as a list mark" % where)
        return True
    if capital and value[0].islower():
        reasons.append("%s opens with a lowercase letter; Operator reads it, so open with a capital: %r"
                       % (where, value[:40]))
        return True
    return False


def _too_long(value, where, cap, reasons):
    """Refuse a string past its word cap, in a sentence a lane can act on."""
    if not isinstance(value, str):
        return False
    n = len(value.split())
    if n > cap:
        reasons.append("%s is %d words, the cap is %d; cut it or move the detail "
                       "into a linked file" % (where, n, cap))
        return True
    return False


def _is_sha(value):
    """True for a 64 character lowercase hex digest, the door's own token."""
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def _gallery(q, where, caps, seen, reasons):
    """Judge one gallery's items, the media door spec's section 7.

    WHAT THIS REFUSES IS A TILE THE CARD CANNOT DRAW OR THE DOOR CANNOT SERVE.
    A missing sha is a blank tile, a relative media path is a tile no root can
    resolve, a repeated id is two tiles his reply cannot tell apart, and a
    video with no poster is a black rectangle until it decodes. Every one of
    them reaches him as a grid he cannot answer, which is worse than no grid.

    THE ROOT IS NOT CHECKED HERE, on purpose. This module is handed a form and
    never a filesystem, and the allowlist lives on the machine the door runs
    on, not on the one that writes the ask. A path that escapes a root is
    answered 404 by the door itself, which is the only place that can know.
    """
    items = q.get("items")
    if not isinstance(items, list) or not items:
        reasons.append("%s is a gallery and carries no items; a grid draws something" % where)
        q["items"] = items if isinstance(items, list) else []
        return
    if len(items) > caps["max_ask_questions"]:
        reasons.append("%d gallery items on %s; the cap is %d, the same as the questions"
                       % (len(items), where, caps["max_ask_questions"]))
    for n, item in enumerate(items, 1):
        if not isinstance(item, dict):
            reasons.append("item %d on %s is not an object" % (n, where))
            continue
        _drop_blank(item, ("alt", "compare", "compare_sha256", "poster_sha256"))
        iid = item.get("id")
        spot = "item %d on %s" % (n, where)
        if not isinstance(iid, str) or iid.strip() == "":
            reasons.append("%s has no id" % spot)
        elif ":" in iid or "\n" in iid:
            reasons.append("item id %r carries a colon or a line break, and the reply "
                           "line is `id: verdict`" % iid)
        else:
            if iid in seen:
                reasons.append("id %r is used twice on this card; his reply names the id, "
                               "so two the same cannot be told apart" % iid)
            seen.add(iid)
            spot = "item %r on %s" % (iid, where)
        media = item.get("media")
        if not isinstance(media, str) or media.strip() == "":
            reasons.append("%s names no media" % spot)
        elif not media.startswith("/"):
            reasons.append("the media of %s is %r; it wants the absolute path of the file "
                           "under a media door root" % (spot, media))
        for key in ("sha256", "thumb_sha256"):
            if not _is_sha(item.get(key)):
                reasons.append("the %s of %s is a 64 character sha256 in lowercase hex" % (key, spot))
        for key in ("w", "h"):
            value = item.get(key)
            if not isinstance(value, int) or isinstance(value, bool) or value <= 0:
                reasons.append("%s on %s is a whole number of pixels above zero" % (key, spot))
        kind = item.get("kind")
        if kind not in ("image", "video"):
            reasons.append("%s has kind %r; a tile is an image or a video" % (spot, kind))
        if kind == "video" and not _is_sha(item.get("poster_sha256")):
            reasons.append("%s is a video and carries no poster_sha256; the tile draws the "
                           "poster before a frame decodes" % spot)
        if kind != "video" and item.get("poster_sha256") is not None:
            reasons.append("poster_sha256 belongs to a video; %s is not one" % spot)
        seconds = item.get("duration")
        if seconds is not None:
            if not isinstance(seconds, (int, float)) or isinstance(seconds, bool) or seconds <= 0:
                reasons.append("the duration of %s is a number of seconds above zero" % spot)
            elif kind != "video":
                reasons.append("duration belongs to a video; %s is not one" % spot)
        alt = item.get("alt")
        if alt is not None and not _is_bad_word(alt, "the alt of %s" % spot, reasons):
            _too_long(alt, "the alt of %s" % spot, caps["max_ask_gloss_words"], reasons)
        compare = item.get("compare")
        if compare is not None:
            if not isinstance(compare, str) or not compare.startswith("/"):
                reasons.append("the compare of %s wants the absolute path of the file it "
                               "sits beside" % spot)
            if not _is_sha(item.get("compare_sha256")):
                reasons.append("%s carries a compare and no compare_sha256; the two travel "
                               "together" % spot)
        elif item.get("compare_sha256") is not None:
            reasons.append("%s carries a compare_sha256 and no compare; the two travel "
                           "together" % spot)
        checks = item.get("checks")
        if checks is not None:
            if not isinstance(checks, list) or not checks:
                reasons.append("the checks of %s are a list of short tokens" % spot)
            else:
                for token in checks:
                    if not isinstance(token, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,31}",
                                                                      token or ""):
                        reasons.append("check %r on %s is a short token, lowercase a-z, 0-9 "
                                       "and the hyphen" % (token, spot))


def _drop_blank(obj, keys):
    for key in keys:
        if key in obj and isinstance(obj[key], str) and obj[key].strip() == "":
            del obj[key]


def _slug(text):
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:40].strip("-") or "ask"


def normalize(raw):
    """Judge one form and fill its defaults. Returns (form, reasons).

    The form is the JSON a lane hands answers-ask.py, or the same shape read
    back off a note by parse_note. reasons is empty when the form is fit to
    file; every reason is a sentence a lane can act on.
    """
    caps = numbers()
    reasons = []
    form = copy.deepcopy(raw) if isinstance(raw, dict) else {}
    if not isinstance(raw, dict):
        return form, ["the form is not a JSON object"]
    lane = form.get("lane")
    if not isinstance(lane, str) or lane == "":
        reasons.append("the form names no lane")
    elif not re.fullmatch(r"[a-z0-9-]+", lane):
        reasons.append("lane %r is not a lane name (lowercase a-z 0-9 - only)" % lane)
    ask = form.get("ask")
    if not isinstance(ask, dict):
        return form, reasons + ["the form has no ask block"]
    title = ask.get("title")
    if _is_bad_word(title, "the title", reasons):
        title = None
    else:
        _too_long(title, "the title", caps["max_ask_title_words"], reasons)
    slug = form.get("slug", form.get("matter"))
    if slug is None and isinstance(title, str):
        form["slug"] = _slug(title)
    elif not isinstance(slug, str) or not re.fullmatch(r"[a-z0-9-]+", slug or ""):
        reasons.append("slug %r is not a file name (lowercase a-z 0-9 - only)" % slug)
    else:
        form["slug"] = slug
    # A SUPERSEDES THAT NAMES NOTHING STRIKES NOTHING, SILENTLY. Nothing on
    # this estate checked the value, so a typo in the header read exactly like
    # a correct chaining: the note files, the old card stands, and Operator sees
    # two cards for one matter. That is the "field that looks like a gate but
    # is inert" shape, and it is cheap to close while the file is open.
    #
    # SHAPE ONLY, DELIBERATELY. This refuses a value that could not name a note
    # in a lane's own directory: it must be a bare `.md` file name, so a path,
    # a traversal or a bare slug is caught here. It does NOT test that the file
    # exists, because normalize is given a form and never a filesystem, and a
    # check that quietly cannot see the disk is worse than no check at all.
    # Existence belongs in the filer, which knows the lane's directory.
    sup = form.get("supersedes")
    if sup is not None:
        if not isinstance(sup, str) or not re.fullmatch(r"[A-Za-z0-9._-]+\.md", sup):
            reasons.append(
                "supersedes %r is not a note file name; it wants the bare file "
                "name of the note this replaces, ending .md, with no path" % sup)
    questions = ask.get("questions")
    if not isinstance(questions, list) or not questions:
        reasons.append("the ask carries no question; a form asks something")
        questions = []
    elif len(questions) > caps["max_ask_questions"]:
        reasons.append("%d questions; the cap is %d, split the matter or cut"
                       % (len(questions), caps["max_ask_questions"]))
    # AN EMPTY OPTIONAL FIELD IS AN ABSENT ONE, the first writer's own rule: a
    # lane that writes "gloss": "" means no gloss, not a blank line on the card.
    _drop_blank(ask, ("intro", "on_send", "on_decide"))
    for q in questions:
        if isinstance(q, dict):
            _drop_blank(q, ("help", "image", "alt", "section", "placeholder", "low", "high"))
            for o in q.get("options") or []:
                if isinstance(o, dict):
                    _drop_blank(o, ("gloss",))
    if "intro" not in ask or ask.get("intro") is None:
        only_evals = bool(questions) and all(
            isinstance(q, dict) and q.get("kind", "multi") == "eval" for q in questions)
        ask["intro"] = (default_eval_intro(len(questions)) if only_evals
                        else default_intro(len(questions)))
    else:
        if not _is_bad_word(ask["intro"], "the intro", reasons):
            _too_long(ask["intro"], "the intro", caps["max_ask_intro_words"], reasons)
    for key in ("on_send", "on_decide"):
        if ask.get(key) is not None:
            if not _is_bad_word(ask[key], "the %s line" % key, reasons):
                _too_long(ask[key], "the %s line" % key, caps["max_ask_line_words"], reasons)
    seen = set()
    for n, q in enumerate(questions, 1):
        if not isinstance(q, dict):
            reasons.append("question %d is not an object" % n)
            continue
        qid = q.get("id")
        if not isinstance(qid, str) or qid.strip() == "":
            reasons.append("question %d has no id" % n)
            qid = "question %d" % n
        elif ":" in qid or "\n" in qid:
            reasons.append("id %r carries a colon or a line break, and the reply line is `id: answer`" % qid)
        elif qid in seen:
            reasons.append("id %r is used twice" % qid)
        seen.add(qid)
        where = "question %r" % qid
        if "text" not in q:
            reasons.append("%s has no text" % where)
        else:
            if not _is_bad_word(q.get("text"), "the text of %s" % where, reasons):
                _too_long(q.get("text"), "the text of %s" % where,
                          caps["max_ask_question_words"], reasons)
        for key in ("help", "section", "placeholder", "low", "high"):
            if q.get(key) is not None:
                if _is_bad_word(q[key], "the %s of %s" % (key, where), reasons):
                    continue
                if key == "help":
                    _too_long(q[key], "the help of %s" % where, caps["max_ask_help_words"], reasons)
                else:
                    _too_long(q[key], "the %s of %s" % (key, where), caps["max_ask_gloss_words"], reasons)
        # THE PAYLOAD BEING JUDGED rides its own field, multiline and uncapped
        # in words, so Operator's two 2026-08-31 rulings coexist: the card chrome
        # stays short ("They're too long") and the copy reaches him whole ("I
        # should be able to read the whole message"). Canon 17a still binds
        # inside it, and empty means the field should not exist.
        if "copy" in q:
            payload = q.get("copy")
            if not isinstance(payload, str) or payload.strip() == "":
                reasons.append("the copy of %s is empty; leave the field out" % where)
                q.pop("copy", None)
            elif any(c in payload for c in _DASHES):
                reasons.append("an em or en dash in the copy of %s; canon 17a, use a comma or a colon" % where)
            else:
                _too_long(payload, "the copy of %s" % where, caps["max_ask_copy_words"], reasons)
        kind = q.get("kind", "multi")
        if kind not in KINDS:
            reasons.append("%s has kind %r; the shapes are %s" % (where, kind, ", ".join(KINDS)))
            continue
        q["kind"] = kind
        image = q.get("image")
        alt = q.get("alt")
        if (image is None) != (alt is None):
            reasons.append("image and alt travel together on %s" % where)
        if image is not None:
            if not isinstance(image, str) or image.strip() == "" or "\n" in image:
                reasons.append("the image of %s is an https URL or a server path" % where)
            elif "://" in image and not re.match(r"^https://", image, re.I):
                reasons.append("the image of %s uses https or a server path" % where)
            elif "://" not in image and not os.path.isfile(image):
                reasons.append("the image of %s is missing or is not a file on this server: %r"
                               % (where, image))
        if alt is not None:
            if not _is_bad_word(alt, "the alt of %s" % where, reasons):
                _too_long(alt, "the alt of %s" % where,
                          caps["max_ask_gloss_words"], reasons)
        if kind == "eval":
            if image is None or alt is None:
                reasons.append("an eval needs image and alt on %s" % where)
            help_words = len(str(q.get("help") or "").split())
            if not 12 <= help_words <= 16:
                reasons.append("the help of an eval is 12 to 16 words; %s has %d"
                               % (where, help_words))
        for key in ("other", "preselect"):
            if key in q and not isinstance(q[key], bool):
                reasons.append("%s on %s is true or false" % (key, where))
        if kind == "text":
            if q.get("options"):
                reasons.append("%s is a text question and takes no options" % where)
            if q.get("other") or q.get("preselect"):
                reasons.append("%s is a text question and has no other or preselect" % where)
            lines = q.get("lines", "one")
            if lines not in ("one", "many"):
                reasons.append("lines on %s is one or many" % where)
            q["lines"] = lines
            continue
        if kind == "gallery":
            # A GALLERY CARRIES ITEMS WHERE THE OTHERS CARRY OPTIONS, so it
            # leaves before the options arm, exactly as a text question does.
            # `seen` is the card's one name space: his reply line names an
            # item id or a question id and the reader cannot tell which, so a
            # clash between the two is caught here and nowhere later.
            if q.get("options"):
                reasons.append("%s is a gallery and takes no options; its verdicts are "
                               "fixed and its tiles are items" % where)
            if q.get("other") or q.get("preselect"):
                reasons.append("%s is a gallery and has no other or preselect" % where)
            _gallery(q, where, caps, seen, reasons)
            continue
        options = q.get("options")
        if kind == "eval":
            if options:
                labels = [o.get("label") for o in options if isinstance(o, dict)]
                if labels != ["Pass", "Fail"]:
                    reasons.append("an eval has two options in order, Pass and Fail; %s does not" % where)
            if q.get("other") or q.get("preselect"):
                reasons.append("an eval has fixed verdicts and no other or preselect on %s" % where)
            options = [{"label": "Pass"}, {"label": "Fail"}]
        if kind == "yesno" and not options:
            options = [{"label": "Yes"}, {"label": "No"}]
        if kind == "scale" and not options:
            steps = q.get("steps")
            if not isinstance(steps, int) or not 2 <= steps <= caps["max_scale_steps"]:
                reasons.append("a scale has two to %s rungs; %s has steps %r"
                               % (count_words(caps["max_scale_steps"]).lower(), where, steps))
                steps = 2
            options = [{"label": str(i)} for i in range(1, steps + 1)]
        q.pop("steps", None)
        # A LADDER BUILT FROM `steps` HAS NO OPTIONS TO MARK, so a question may
        # name its recommended one by label instead. It is writer side only:
        # what reaches the note is `recommended: true` on that option, which is
        # the one spelling the card reads.
        want = q.pop("recommend", None)
        if want is not None and isinstance(options, list):
            hit = 0
            for o in options:
                if isinstance(o, dict) and str(o.get("label")) == str(want):
                    o["recommended"] = True
                    hit += 1
            if hit == 0:
                reasons.append("%s recommends %r and offers no such option" % (where, want))
        if not isinstance(options, list):
            reasons.append("%s has no options" % where)
            options = []
        q["options"] = options
        labels = set()
        recommended = 0
        draws_gloss = kind in ("multi", "single")
        for m, o in enumerate(options, 1):
            if not isinstance(o, dict):
                reasons.append("option %d on %s is not an object" % (m, where))
                continue
            label = o.get("label")
            if _is_bad_word(label, "the label of option %d on %s" % (m, where), reasons,
                            capital=(kind != "scale")):
                continue
            if label in labels:
                reasons.append("label %r appears twice on %s; his reply names the label, so two the same cannot be told apart" % (label, where))
            labels.add(label)
            gloss = o.get("gloss")
            has_gloss = isinstance(gloss, str) and gloss.strip() != ""
            if gloss is not None:
                if not _is_bad_word(gloss, "the gloss of %r on %s" % (label, where), reasons, capital=False):
                    _too_long(gloss, "the gloss of %r on %s" % (label, where),
                              caps["max_ask_gloss_words"], reasons)
            _too_long(label, "the label of %r on %s" % (label, where),
                      caps["max_ask_gloss_words"], reasons)
            # THE CANON: "Each option has a label and a short gloss." It is
            # required where the card DRAWS one, which is the full width rows,
            # and refused on a pill, whose cells are short words side by side
            # with nowhere to put a second line. A scale says its help at the
            # ends instead, in low and high.
            if draws_gloss and not has_gloss:
                reasons.append("%r on %s has no gloss; every option he reads carries one" % (label, where))
            if not draws_gloss and has_gloss:
                reasons.append("%r on %s carries a gloss and a %s draws no gloss" % (label, where, kind))
            if "recommended" in o:
                if not isinstance(o["recommended"], bool):
                    reasons.append("recommended on %r is true or false" % label)
                elif o["recommended"]:
                    recommended += 1
        count = len(options)
        if kind == "yesno" and count != 2:
            reasons.append("a yesno has two options, Yes and No; %s has %d" % (where, count))
        elif kind == "segment" and not 2 <= count <= caps["max_segment_options"]:
            reasons.append("a segment holds two to %s cells; %s has %d"
                           % (count_words(caps["max_segment_options"]).lower(), where, count))
        elif kind == "scale" and not 2 <= count <= caps["max_scale_steps"]:
            reasons.append("a scale has two to %s rungs; %s has %d"
                           % (count_words(caps["max_scale_steps"]).lower(), where, count))
        elif count < 2:
            reasons.append("a %s question offers at least 2 options, two ways out; %s has %d" % (kind, where, count))
        elif count > caps["max_ask_options"]:
            reasons.append("%d options on %s; the cap is %d" % (count, where, caps["max_ask_options"]))
        # THE CANON: "One option is marked as the recommended default, in
        # words." One, on every choice question. Two is no recommendation, and
        # none leaves a skipped question with nothing to fall back to, which is
        # the whole of asking with the least friction.
        if kind != "eval" and recommended != 1:
            reasons.append("%s needs one recommended option, in words; it has %d" % (where, recommended))
        if q.get("preselect") and recommended == 0:
            reasons.append("preselect on %s needs a recommended option to start on" % where)
        for key in ("low", "high"):
            if q.get(key) is not None and kind != "scale":
                reasons.append("%s belongs to a scale; %s is a %s" % (key, where, kind))
    return form, reasons


def _line(indent, key, value):
    return "%s%s: %s\n" % (" " * indent, key, value)


def _close_copy(state):
    """Land a finished copy block on its question; an empty one lands nothing."""
    text = "\n".join(state["buf"]).strip("\n")
    if text.strip():
        state["q"]["copy"] = text


def render_note(form, asked, body=None):
    """The note's bytes, front matter and body, for a form normalize passed.
    The body is one or two sentences under the form; the default says it is
    a form and he may skip."""
    ask = form["ask"]
    out = "---\n"
    out += _line(0, "lane", form["lane"])
    # SUPERSEDES, when the form carries one. Chaining a card was a three step
    # hand workaround until 2026-08-28: render with --out, insert this header by
    # hand, then file. Found by house-ops chaining a decision card, handed
    # over by dmux, and hit by the steward the same morning on Operator's own email
    # card, which is what settled that it was worth the twenty lines.
    #
    # MEASURED BEFORE CHANGING ANYTHING, because the handover described a
    # bigger repair than the one that was needed: normalize does NOT reject an
    # unknown `supersedes` key, it passes it through untouched. The header was
    # lost HERE and only here. So this is additive to the renderer and touches
    # nothing in the shared validation grammar that every lane's asks flow
    # through, which is the half that carried the blast radius.
    #
    # It sits directly under `lane` to match the notes already on disk.
    if form.get("supersedes"):
        out += _line(0, "supersedes", form["supersedes"])
    out += _line(0, "asked", asked)
    out += _line(0, "type", "ask")
    out += _line(0, "question", ask["title"])
    out += "ask:\n"
    out += _line(2, "title", ask["title"])
    for key in ("intro", "on_send", "on_decide"):
        if ask.get(key):
            out += _line(2, key, ask[key])
    out += "  questions:\n"
    for q in ask["questions"]:
        out += _line(4, "- id", q["id"])
        for key in _QUESTION_KEYS[1:]:
            if key == "copy":
                continue
            v = q.get(key)
            if v is None or v is False:
                continue
            if v is True:
                v = "true"
            out += _line(6, key, v)
        # The copy is a literal block, never a one line scalar: its newlines
        # are its paragraphs and the reader keeps them.
        if isinstance(q.get("copy"), str) and q["copy"].strip():
            out += "      copy: |\n"
            for copy_line in q["copy"].split("\n"):
                out += ("        %s\n" % copy_line) if copy_line.strip() else "\n"
        # The gallery's tiles, one block per item, in the spec's own order.
        # A list value is written between brackets, which is the one place
        # this grammar carries a list and the one shape parse_note reads back.
        if q.get("items"):
            out += "      items:\n"
            for item in q["items"]:
                out += _line(8, "- id", item.get("id", ""))
                for key in _ITEM_KEYS[1:]:
                    v = item.get(key)
                    if v is None:
                        continue
                    if key == "checks":
                        v = "[%s]" % ", ".join(str(one) for one in v)
                    out += _line(10, key, v)
        if q.get("options"):
            out += "      options:\n"
            for o in q["options"]:
                out += _line(8, "- label", o["label"])
                if o.get("gloss"):
                    out += _line(10, "gloss", o["gloss"])
                if o.get("recommended"):
                    out += _line(10, "recommended", "true")
    out += "---\n%s\n" % (" ".join(body.split()) if isinstance(body, str) and body.strip() else BODY)
    return out


def split_front(text):
    """(front, body) of a note, or (None, text) when it has no front matter."""
    if not text.startswith("---"):
        return None, text
    parts = text.split("---", 2)
    if len(parts) < 3:
        return None, text
    return parts[1], parts[2]


def _value(line, key):
    t = line.strip()
    t = re.sub(r"^-\s+", "", t)
    if not t.startswith(key + ":"):
        return None
    raw = t[len(key) + 1:].strip()
    if raw == "":
        return None
    if len(raw) > 1 and raw[0] == raw[-1] and raw[0] in "\"'":
        raw = raw[1:-1]
    return raw or None


def _indent(line):
    return len(line) - len(line.lstrip(" \t"))


def _item_value(key, raw):
    """One gallery item field, read back in the type the grammar judges it in.

    A note carries text and the form carries numbers, so w, h and duration are
    read back as numbers here or normalize would refuse a note this very
    module wrote. A value that will not convert is left as it was found, so
    the refusal names it rather than hiding it behind a zero.
    """
    if key in ("w", "h"):
        return int(raw) if re.fullmatch(r"\d+", raw) else raw
    if key == "duration":
        try:
            return float(raw)
        except ValueError:
            return raw
    if key == "checks":
        inner = raw.strip()
        if inner.startswith("[") and inner.endswith("]"):
            inner = inner[1:-1]
        return [one.strip() for one in inner.split(",") if one.strip()]
    return raw


def parse_note(text):
    """The form a note carries, in the same shape normalize takes, or None.

    A hand parser and not a YAML one, for the reason the inbox's own reader
    gives: the convention fixes this block exactly, and a YAML dependency would
    read constructs the convention does not allow. Mirrors src/lib/ask.ts in
    DMUX; a change to one is a change to both.
    """
    front, _ = split_front(text)
    if front is None:
        return None
    lines = front.split("\n")
    form = {"lane": "", "asked": "", "ask": {"title": "", "questions": []}}
    for line in lines:
        for key in ("lane", "asked"):
            v = _value(line, key)
            if v is not None and not line.startswith(" ") and line.startswith(key + ":"):
                form[key] = v
    try:
        start = next(i for i, l in enumerate(lines) if l.strip() == "ask:" and not l.startswith(" "))
    except StopIteration:
        return None
    ask = form["ask"]
    mode = "form"
    q_indent = -1
    current = None
    option = None
    item = None
    # A copy block in flight: its blank lines are its paragraphs, so it is
    # read BEFORE the blank skip below, raw off the line with the block's
    # common indent stripped. A shallower line closes it and is then read
    # normally.
    copying = None
    for line in lines[start + 1:]:
        if copying is not None:
            if line.strip() == "":
                copying["buf"].append("")
                continue
            c_ind = _indent(line)
            if copying["indent"] < 0 and c_ind > copying["key_indent"]:
                copying["indent"] = c_ind
            if copying["indent"] >= 0 and c_ind >= copying["indent"]:
                copying["buf"].append(line[copying["indent"]:])
                continue
            _close_copy(copying)
            copying = None
        if line.strip() == "":
            continue
        if not re.match(r"^\s", line):
            break
        t = line.strip()
        ind = _indent(line)
        if t == "questions:":
            mode = "questions"
            continue
        if t == "options:":
            if current is not None:
                mode = "options"
            continue
        if t == "items:":
            if current is not None:
                mode = "items"
                current.setdefault("items", [])
            continue
        if t.startswith("- "):
            if mode == "options" and ind > q_indent:
                label = _value(t, "label")
                if label is None:
                    option = None
                    continue
                option = {"label": label}
                current["options"].append(option)
                continue
            if mode == "items" and ind > q_indent:
                item = {"id": _value(t, "id") or ""}
                current["items"].append(item)
                continue
            mode = "questions"
            q_indent = ind
            option = None
            item = None
            current = {"id": _value(t, "id") or "", "text": "", "kind": "multi", "options": []}
            ask["questions"].append(current)
            continue
        if mode == "items" and item is not None:
            for key in _ITEM_KEYS[1:]:
                v = _value(t, key)
                if v is not None:
                    item[key] = _item_value(key, v)
                    break
            continue
        if mode == "options" and option is not None:
            for key in _OPTION_KEYS[1:]:
                v = _value(t, key)
                if v is not None:
                    option[key] = (v.lower() == "true") if key == "recommended" else v
                    break
            continue
        if current is not None:
            if t in ("copy: |", "copy: |-"):
                copying = {"q": current, "key_indent": ind, "indent": -1, "buf": []}
                continue
            for key in _QUESTION_KEYS:
                v = _value(t, key)
                if v is None:
                    continue
                if key in ("other", "preselect"):
                    current[key] = v.lower() == "true"
                elif key == "kind":
                    current[key] = v.lower()
                else:
                    current[key] = v
                break
            continue
        for key in ("title", "intro", "on_send", "on_decide"):
            v = _value(t, key)
            if v is not None:
                ask[key] = v
                break
    if copying is not None:
        _close_copy(copying)
    if ask["title"] == "":
        return None
    for q in ask["questions"]:
        if q["id"] == "":
            q["id"] = q["text"]
        if q["kind"] in ("text", "gallery"):
            q.pop("options", None)
        if q["kind"] == "eval":
            q["options"] = [{"label": "Pass"}, {"label": "Fail"}]
    drawable = [q for q in ask["questions"]
                if q["text"] != "" and (q["kind"] == "text" or q.get("options") or q.get("items"))]
    if not drawable:
        return None
    return form


_MARK_LINE = re.compile(r"^at\s+(\d{2}):(\d{2}):(\d{2})\.(\d{2})(?:\s+box\s+(.+))?$")
_BOX_LINE = re.compile(r"^box\s+(.+)$")


def _fractions(text):
    """The four fractions of a box, or None when they are not a lawful box.

    The spec: x0,y0,x1,y1 as fractions of the frame, four decimals at most,
    x0 below x1 and y0 below y1, every one of them inside zero to one.
    """
    parts = [p.strip() for p in text.split(",")]
    if len(parts) != 4:
        return None
    out = []
    for one in parts:
        if not re.fullmatch(r"[01](\.\d{1,4})?", one):
            return None
        value = float(one)
        if not 0.0 <= value <= 1.0:
            return None
        out.append(value)
    if not (out[0] < out[2] and out[1] < out[3]):
        return None
    return out


def _gallery_line(value):
    """One reply line for one gallery tile, as (what, read).

    A verdict, a box, a mark at a timecode, or his own words. Anything the
    grammar does not carry comes back as a note rather than as nothing: a box
    he typed a decimal too long in is still a sentence about the frame, and
    dropping it would lose the only reading he gave that tile.
    """
    if value in GALLERY_VERDICTS:
        return "verdict", value
    m = _MARK_LINE.match(value)
    if m and int(m.group(2)) < 60 and int(m.group(3)) < 60:
        box = None
        if m.group(5) is not None:
            box = _fractions(m.group(5))
            if box is None:
                return "note", value
        return "mark", {"at": "%s:%s:%s.%s" % m.group(1, 2, 3, 4), "box": box, "note": ""}
    m = _BOX_LINE.match(value)
    if m:
        box = _fractions(m.group(1))
        if box is not None:
            return "box", box
    return "note", value


def _scale_pick(value, options):
    m = re.fullmatch(r"(\S+) of (\d+)", value)
    if m:
        return m.group(1), int(m.group(2))
    return value, len(options)


def parse_reply(form, text):
    """His reply, read by question id, for the asking lane.

    Every question gets one of three readings: answered (picked labels, an
    other, or text), skipped (no line), or unread (a line whose id no question
    carries, kept rather than dropped). The trailer line sets decide_rest.

    A GALLERY IS READ BY ITEM, not by question, because that is how he answers
    a grid: one line per tile, named by the tile's own id. The reading comes
    back twice, and deliberately. It is in `gallery`, a list of
    {id, verdict, boxes, marks, notes} in the card's own tile order, which is
    what a lane acts on; and the question that carries the tiles is answered
    in `answers` the moment one tile is marked, so a gallery nobody touched is
    `skipped` like every other question and the asker decides it.
    """
    questions = {q["id"]: q for q in form["ask"]["questions"]}
    tiles = {}
    for q in form["ask"]["questions"]:
        if q.get("kind") != "gallery":
            continue
        for one in q.get("items") or []:
            iid = one.get("id") if isinstance(one, dict) else None
            if isinstance(iid, str) and iid != "" and iid not in questions and iid not in tiles:
                tiles[iid] = q["id"]
    gallery = {}
    answers = {}
    unread = []
    decide = False
    continuation = None
    for raw in text.split("\n"):
        if raw.strip() == "":
            continue
        if raw.strip() == DECIDE_LINE:
            decide = True
            continuation = None
            continue
        if raw.startswith("  ") and continuation is not None:
            answer, key = continuation
            answer[key] += ("\n" if answer[key] else "") + raw[2:]
            continue
        continuation = None
        head, sep, value = raw.partition(": ")
        if not sep:
            head, sep, value = raw.partition(":")
        head = head.strip()
        # A TEXT ANSWER COMES BACK AS HE TYPED IT, the spaces at both ends
        # included, because the convention says his words travel verbatim and a
        # reader that trims is a reader that edits him. Every other kind names
        # an option label, whose boundaries belong to the separator around it
        # rather than to the answer, so those are read stripped as before.
        verbatim = value
        value = value.strip()
        if head not in questions:
            if head in tiles and value != "":
                entry = gallery.get(head)
                if entry is None:
                    entry = {"id": head, "verdict": None, "boxes": [], "marks": [], "notes": []}
                    gallery[head] = entry
                what, read = _gallery_line(value)
                if what == "mark":
                    entry["marks"].append(read)
                    continuation = (read, "note")
                    continue
                if what == "verdict":
                    entry["verdict"] = read
                elif what == "box":
                    entry["boxes"].append(read)
                entry["notes"].append(read if what == "note" else "")
                # An indented line under any of them is his note about that
                # line, and a list holds it by index exactly as a dict holds
                # an eval's notes by key.
                continuation = (entry["notes"], len(entry["notes"]) - 1)
                continue
            unread.append(raw)
            continue
        q = questions[head]
        kind = q["kind"]
        if value == "":
            continue
        if kind == "text":
            answers[head] = {"kind": kind, "text": verbatim}
            continuation = (answers[head], "text")
            continue
        if kind == "eval":
            labels = [o["label"] for o in q.get("options", [])]
            if value in labels:
                answers[head] = {"kind": kind, "picked": [value], "notes": ""}
                continuation = (answers[head], "notes")
            else:
                answers[head] = {"kind": kind, "picked": [], "notes": value}
            continue
        labels = [o["label"] for o in q.get("options", [])]
        if kind == "multi":
            parts = [p for p in value.split("; ") if p != ""]
            picked = [l for l in labels if l in parts]
            rest = [p for p in parts if p not in labels]
            answers[head] = {"kind": kind, "picked": picked,
                             "other": "; ".join(rest) if rest else None}
            continue
        if kind == "scale":
            rung, of = _scale_pick(value, labels)
            if rung in labels:
                answers[head] = {"kind": kind, "picked": [rung], "of": of, "other": None}
            else:
                answers[head] = {"kind": kind, "picked": [], "of": of, "other": value}
            continue
        if value in labels:
            answers[head] = {"kind": kind, "picked": [value], "other": None}
        else:
            answers[head] = {"kind": kind, "picked": [], "other": value}
    for entry in gallery.values():
        entry["notes"] = [note for note in entry["notes"] if note != ""]
    marked = []
    for q in form["ask"]["questions"]:
        if q.get("kind") != "gallery":
            continue
        mine = [gallery[one["id"]] for one in (q.get("items") or [])
                if isinstance(one, dict) and one.get("id") in gallery]
        marked.extend(mine)
        if mine:
            answers[q["id"]] = {"kind": "gallery", "items": mine}
    skipped = [qid for qid in questions if qid not in answers]
    return {"answers": answers, "skipped": skipped, "decide_rest": decide, "unread": unread,
            "gallery": marked}
