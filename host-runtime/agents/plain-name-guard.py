#!/usr/bin/env python3
"""plain-name-guard.py: refuse a sub-agent whose name is not a plain sentence.

WHY. Every sub-agent an agent starts shows as a pill with its name on it, and
the person watching reads that pill to know what is running. A name such as
"bb-s0", "rt-s6" or "hub-key-measure" tells nobody anything. The owner's order
(2026-09-28): every sub-agent that any agent starts is named in plain sentence
case, and the product enforces it, so anyone who uses DMUX gets plain, simple,
clean names on every pill. A rule an agent must remember is not a control, so
the harness enforces this one.

CONTRACT (Claude Code PreToolUse hook, matcher "Agent|Task|Workflow"):
  stdin   the hook payload as JSON (tool_name, tool_input)
  Agent, Task   reads tool_input.description
  Workflow      reads tool_input.script (or the file a scriptPath names when no
                script is given) and checks the label: option of every agent()
                call. A string label is checked as written. A template label is
                checked with each placeholder read as one ordinary word. A label
                read from a property of a list's element (s.name inside
                SLICES.map(s => ...), a for...of loop, or a filtered alias of
                the list) is checked against that list's strings for the name.
                Any other label read from a property or a variable is checked
                against every string the script gives that name outside the
                workflow's meta; when some of those are plain and some are not,
                the guard cannot tell which the call uses, so it allows the call
                and logs it. An agent() call with no label is refused, because
                its pill would show nothing plain.
  allow   exit 0, silent
  deny    exit 0 with one JSON object on stdout:
          {"hookSpecificOutput": {"hookEventName": "PreToolUse",
           "permissionDecision": "deny", "permissionDecisionReason": "..."}}
          The reason names the bad name, says which rule it broke in one plain
          sentence, and shows a worked example of a rename.

THE RULE a name must pass:
  - it starts with a capital letter;
  - it has 3 to 16 words;
  - no word is a code: letters and digits joined (bb-s0, S6a, r3, wf_344), a
    camel case name (runTurn), words joined by a colon (track:key), or a
    command fragment (key=value, $HOME); a short list of common terms that
    join letters and digits (Q2, B2B, 2FA, MP4, M1, GPT-6, COVID-19, 4K, 24/7)
    is plain;
  - no kebab case or snake case word (hub-key-measure, run_turn); an ordinary
    two part word such as sub-agent or follow-up is fine, but a two part word
    with a one letter part (mon-a, wf-b, a-b) or a small letter part with no
    vowel (rt-sx) is a step code, save a few words such as e-mail, x-ray,
    t-shirt and u-turn;
  - no file name or path (a dot extension such as notes.md, or a slash);
  - no hex hash of 7 or more characters;
  - no word in capitals beyond a known short acronym (DMUX, AI, UI, API, ...);
  - not Title Case On Every Word when it has 4 or more words;
  - no word from a configured list of words to avoid, or any whole word form
    of one (press, pressed, presses). The list is empty unless a words file is
    configured: ~/.dmux/plain-name-guard.words, the file named by the
    environment variable PLAIN_NAME_GUARD_WORDS_FILE, and any --words-file
    given to --hook. One word per line; a line starting with # is a comment.

FAIL OPEN: a guard that crashes must never hold an agent; the crash is logged
and the call is allowed. A payload it cannot parse, however it fails, is
allowed with a log line too. A label the guard cannot read (built by a function
call, say) is allowed and logged.

LOG: every refusal and every unread label is one JSON line in
plain-name-guard.log in DMUX's state folder, or at PLAIN_NAME_GUARD_LOG.

CLI:
  --hook [--words-file F]     the real mode, reading the payload on stdin
  --check NAME [--words-file F]
                              print why NAME is refused, or "plain"; exit 1 or 0
  --install [--settings P]... [--words-file F] [--guard-path G] [--dry-run]
                              write the PreToolUse entry into every Claude
                              settings.json this home uses (or the --settings
                              paths, globs allowed), idempotent, with a backup
                              of any file it changes that never overwrites an
                              earlier backup
  --print-hook-command [--words-file F] [--guard-path G]
  --selftest
"""

import bisect
import glob
import json
import os
import re
import shlex
import shutil
import sys
import time

MATCHER = "Agent|Task|Workflow"
GUARD_NAME = "plain-name-guard.py"
MIN_WORDS = 3
MAX_WORDS = 16
HOME_WORDS = os.path.join("~", ".dmux", "plain-name-guard.words")
WORDS_ENV = "PLAIN_NAME_GUARD_WORDS_FILE"
LOG_ENV = "PLAIN_NAME_GUARD_LOG"
# A folder of account homes for --install to look in, one home per subfolder.
# Unset means SIMUX's own seat folder, ai-accounts/homes.
ACCOUNT_HOMES_ENV = "SIMUX_ACCOUNT_HOMES"

ACRONYMS = {
    "AI", "API", "AWS", "CI", "CLI", "CPU", "CRM", "CSS", "CSV", "DB", "DMUX", "DNS",
    "FAQ", "GIF", "GPU", "HTML", "HTTP", "HTTPS", "ID", "IDE", "IP", "JPEG", "JPG", "JS",
    "JSON", "LLM", "MCP", "OK", "OS", "PDF", "PNG", "PR", "QA", "RAM", "SDK", "SEO", "SMS",
    "SQL", "SSH", "SSL", "SVG", "TLS", "TS", "UI", "URL", "USB", "UX", "VM", "VPN", "XML", "YAML",
    # Common business words a person reads plainly.
    "CEO", "CFO", "CMS", "COO", "CTO", "ETA", "EU", "GPT", "HR", "KPI", "OKR", "PC", "ROI", "SMB",
    "TV", "UK", "US", "USA",
}
# Mixed case brand names that start with a small letter, so the camel case
# test does not read them as code.
LOWER_BRANDS = {"ios", "macos", "ipados", "watchos", "tvos", "visionos", "iphone", "ipad",
                "icloud", "imessage", "ebay"}
# A dotted word that is a web address or a product, not a file name.
TLDS = {"com", "org", "net", "io", "ai", "dev", "co", "za", "uk", "us", "de", "fr", "nl",
        "au", "ca", "info", "biz", "me", "tv", "xyz", "site", "online", "store", "tech", "cloud"}
DOTTED_WORDS = {"node.js", "next.js", "vue.js", "nuxt.js", "three.js", "d3.js", "e.g", "i.e",
                "a.m", "p.m", "etc"}
# Small joining words a long hyphenated English word keeps inside it
# (end-to-end, state-of-the-art), so it is not read as kebab case.
JOINERS = {"a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to"}
UNIT = re.compile(r"^\d+(?:\.\d+)?(?:ms|s|m|h|d|w|k|kb|mb|gb|tb|px|pt|x|st|nd|rd|th|%)$", re.I)
HASH = re.compile(r"^[0-9a-f]{7,}$", re.I)
FILE_NAME = re.compile(r"^\.?[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.([A-Za-z][A-Za-z0-9]{0,7})$")
DOTFILE = re.compile(r"^\.[A-Za-z]")
FRAGMENT = re.compile(r"[=<>{}$~|`^*]")
EDGE = "\"'`‘’“”()[]<>{},;:!?."
LEAD = "\"'`‘’“”([<{"

# Common terms that join letters and digits and read plainly to a person. Each
# is plain as written or all in small letters; step codes of the same shape
# (P0, S0, KF2, T1.5) are not on the list and stay refused.
DIGIT_TERMS = {term.upper(): term for term in (
    "Q1", "Q2", "Q3", "Q4", "H1", "H2", "B2B", "B2C", "D2C", "P2P", "2FA", "MP3", "MP4",
    "M1", "M2", "M3", "M4", "M5", "2D", "3D", "4K", "8K", "3G", "4G", "5G", "Y2K", "K-12",
    "COVID-19", "GPT-4", "GPT-5", "GPT-6", "IPv4", "IPv6", "UTF-8", "A4", "720p", "1080p",
    "24/7", "9-to-5")}
# A small letter part with no vowel, such as rt or wf, marks a step code in a two
# part word (rt-sx), as a one letter part does (mon-a, wf-b).
NO_VOWEL = re.compile(r"^[b-df-hj-np-tv-xz]{2,4}$")

GOOD_EXAMPLE = "Check the new inbox button works on the hub"
EXAMPLES = {
    "words": ("Test the eval fix in the real app before it ships", "Press the eval fix, slot first"),
    "title": ("Draft the launch post for the website", "Draft The Launch Post For The Website"),
    "short": ("Check the inbox button on the hub", "Inbox check"),
    "case": ("Check the inbox button on the hub", "check the inbox button on the hub"),
    "long": ("Check the new inbox button works on the hub", "a name that carries the whole brief"),
    "code": (GOOD_EXAMPLE, "rt-s6"),
}


# ---------------------------------------------------------------- the rule

def load_words(extra_files=()):
    """The configured words to avoid: the home file, the environment's file and
    any file given on the command line. Missing or unreadable files add nothing."""
    files = [os.path.expanduser(HOME_WORDS)]
    if os.environ.get(WORDS_ENV):
        files.append(os.path.expanduser(os.environ[WORDS_ENV]))
    files.extend(os.path.expanduser(f) for f in extra_files if f)
    words = set()
    for path in files:
        try:
            with open(path, encoding="utf-8") as handle:
                for line in handle:
                    line = line.strip()
                    if line and not line.startswith("#"):
                        words.add(line.split()[0].lower())
        except (OSError, UnicodeDecodeError):
            continue
    return words


def word_forms(word):
    """A word and its whole word forms: press, presses, pressed, pressing."""
    forms = {word, word + "s", word + "es", word + "ed", word + "ing", word + "er", word + "ers"}
    if word.endswith("e"):
        forms |= {word + "d", word[:-1] + "ing", word + "r", word + "rs"}
    if len(word) >= 3 and word[-1] not in "aeiouwxy" and word[-2] in "aeiou" and word[-3] not in "aeiou":
        forms |= {word + word[-1] + "ed", word + word[-1] + "ing", word + word[-1] + "er"}
    if len(word) >= 2 and word.endswith("y") and word[-2] not in "aeiou":
        forms |= {word[:-1] + "ies", word[:-1] + "ied"}
    return forms


# Ordinary two part words with a one letter part, in every whole word form.
LETTER_WORDS = set()
for _word in ("e-mail", "e-book", "e-bike", "e-commerce", "e-learning", "e-sign", "e-signature",
              "e-invoice", "x-ray", "x-axis", "y-axis", "z-axis", "t-shirt", "t-test", "u-turn",
              "a-list", "b-roll", "b-side", "g-force", "v-neck", "k-pop", "t-mobile", "a-z"):
    LETTER_WORDS |= word_forms(_word)


def _clean(token):
    """A word without the punctuation around it; a leading dot is kept, since
    it marks a hidden file."""
    token = token.lstrip(LEAD)
    while token and token[-1] in EDGE:
        token = token[:-1]
    return token


def _bare(word):
    """A word without its possessive: DMUX's is DMUX."""
    return re.sub(r"['’]s?$", "", word)


def word_problem(token, avoid_forms):
    """(kind, clause) for the first rule this word breaks, or None."""
    word = _clean(token)
    if not word or not re.search(r"[A-Za-z0-9]", word):
        return None
    bare = _bare(word)
    low = bare.lower()
    if avoid_forms:
        parts = [low] + [p for p in re.split(r"[-_]", low) if p]
        hit = [p for p in parts if re.sub(r"[^a-z]", "", p) in avoid_forms]
        if hit:
            return "words", word
    known = DIGIT_TERMS.get(bare.upper())
    if known and bare in (known, known.lower()):
        return None
    if "/" in word or "\\" in word:
        return "code", '"%s" is a path' % word
    if low in DOTTED_WORDS:
        return None
    if DOTFILE.match(word):
        return "code", '"%s" is a file name' % word
    found = FILE_NAME.match(bare)
    if found and found.group(1).lower() not in TLDS:
        return "code", '"%s" is a file name' % word
    if HASH.match(bare) and re.search(r"\d", bare) and re.search(r"[A-Za-z]", bare):
        return "code", '"%s" is a hash' % word
    if FRAGMENT.search(word):
        return "code", '"%s" is a code or command fragment' % word
    if word.startswith("-"):
        return "code", '"%s" is a command flag' % word
    if "_" in bare:
        return "code", '"%s" joins words with underscores' % word
    if re.search(r"[A-Za-z]", bare) and re.search(r"\d", bare) and not UNIT.match(bare):
        return "code", '"%s" is a code' % word
    if re.search(r"[A-Za-z]:[A-Za-z]", bare):
        return "code", '"%s" is a code' % word
    if "-" in bare:
        parts = bare.split("-")
        if any(not p for p in parts):
            return "code", '"%s" is a code' % word
        if len(parts) >= 3 and not all(p.lower() in JOINERS for p in parts[1:-1]):
            return "code", '"%s" joins words with dashes' % word
        if len(parts) == 2 and low not in LETTER_WORDS and any(
                (len(p) == 1 and p.isalpha()) or NO_VOWEL.match(p) for p in parts):
            return "code", '"%s" is a code' % word
    letters = re.sub(r"[^A-Za-z]", "", bare)
    if letters and bare[0].islower() and re.search(r"[a-z][A-Z]", bare) and low not in LOWER_BRANDS:
        return "code", '"%s" is a code name' % word
    for piece in bare.split("-"):
        caps = re.sub(r"[^A-Za-z]", "", piece)
        if len(caps) >= 2 and caps.isupper() and piece not in ACRONYMS:
            return "caps", '"%s" is in capitals' % word
    return None


def name_problems(name, avoid=None):
    """[(kind, clause)] for every rule NAME breaks; empty when it is plain."""
    if not isinstance(name, str) or not name.strip():
        return [("short", "it has no name at all")]
    avoid_forms = set()
    for word in (avoid or ()):
        avoid_forms |= word_forms(word)
    text = name.strip()
    tokens = text.split()
    words = [t for t in tokens if re.search(r"[A-Za-z0-9]", t)]
    problems = []
    if not (text[0].isalpha() and text[0].isupper()):
        problems.append(("case", "it does not start with a capital letter"))
    if len(words) < MIN_WORDS:
        problems.append(("short", "it has %d word%s and a name needs at least %d"
                         % (len(words), "" if len(words) == 1 else "s", MIN_WORDS)))
    elif len(words) > MAX_WORDS:
        problems.append(("long", "it has %d words and a name keeps to about %d" % (len(words), MAX_WORDS)))
    seen, avoided = set(), []
    for token in tokens:
        found = word_problem(token, avoid_forms)
        if found and found[0] == "words":
            if found[1] not in avoided:
                avoided.append(found[1])
        elif found and found[1] not in seen:
            seen.add(found[1])
            problems.append(found)
    if avoided:
        problems.append(("words", "%s %s on the list of words to avoid" % (
            _join(['"%s"' % w for w in avoided]), "is" if len(avoided) == 1 else "are")))
    lettered = [_clean(t) for t in words]
    lettered = [w for w in lettered if w and w[0].isalpha()]
    if len(words) >= 4 and lettered and len(lettered) == len(words) and all(w[0].isupper() for w in lettered):
        problems.append(("title", "every word starts with a capital letter, which is title case"))
    return problems


def _join(clauses):
    if len(clauses) == 1:
        return clauses[0]
    return ", ".join(clauses[:-1]) + " and " + clauses[-1]


RULE_SENTENCE = ("A sub-agent's name is a short sentence in sentence case, 3 to %d words, saying what it "
                 "builds, checks or fixes and for what, with no codes, file names, hashes, capitals or "
                 "title case." % MAX_WORDS)


def example_for(problems):
    kinds = [kind for kind, _ in problems]
    for kind in ("words", "title", "long", "code", "caps", "short", "case"):
        if kind in kinds:
            good, bad = EXAMPLES.get(kind, EXAMPLES["code"])
            return good, bad
    return EXAMPLES["code"]


# ---------------------------------------------------------------- reading a workflow script

KEYWORDS_BEFORE_REGEX = {"return", "typeof", "case", "do", "else", "in", "of", "new", "delete",
                         "void", "throw", "instanceof", "yield", "await"}


class Lexer:
    """Just enough JavaScript to find agent() calls: strings, template literals
    (with their placeholders lexed as code), comments, regular expressions,
    names, numbers and punctuation. Nothing is evaluated."""

    def __init__(self, src):
        self.src = src
        self.i = 0
        self.n = len(src)

    def tokens(self, stop_at_brace=False):
        out = []
        depth = 0
        while True:
            tok = self._next(out[-1] if out else None)
            if tok is None:
                return out
            if stop_at_brace and tok[0] == "p":
                if tok[1] == "{":
                    depth += 1
                elif tok[1] == "}":
                    if depth == 0:
                        return out
                    depth -= 1
            out.append(tok)

    def _next(self, prev):
        src, n = self.src, self.n
        while self.i < n:
            c = src[self.i]
            if c.isspace():
                self.i += 1
            elif src.startswith("//", self.i):
                end = src.find("\n", self.i)
                self.i = n if end < 0 else end + 1
            elif src.startswith("/*", self.i):
                end = src.find("*/", self.i + 2)
                self.i = n if end < 0 else end + 2
            else:
                break
        if self.i >= n:
            return None
        c = src[self.i]
        if c in "'\"":
            return ("s", self._string(c))
        if c == "`":
            return self._template()
        if c == "/" and self._regex_allowed(prev):
            self._regex()
            return ("r", "")
        if c.isalpha() or c in "_$":
            start = self.i
            while self.i < n and (src[self.i].isalnum() or src[self.i] in "_$"):
                self.i += 1
            return ("i", src[start:self.i])
        if c.isdigit():
            start = self.i
            while self.i < n and (src[self.i].isalnum() or src[self.i] in "._"):
                self.i += 1
            return ("n", src[start:self.i])
        for punct in ("...", "?.", "=>", "??", "||", "&&"):
            if src.startswith(punct, self.i):
                self.i += len(punct)
                return ("p", punct)
        self.i += 1
        return ("p", c)

    @staticmethod
    def _regex_allowed(prev):
        if prev is None:
            return True
        if prev[0] == "p":
            return prev[1] not in (")", "]", "}")
        if prev[0] == "i":
            return prev[1] in KEYWORDS_BEFORE_REGEX
        return False

    def _regex(self):
        src, n = self.src, self.n
        self.i += 1
        in_class = False
        while self.i < n:
            c = src[self.i]
            if c == "\\":
                self.i += 2
                continue
            if c == "\n":
                break
            if c == "[":
                in_class = True
            elif c == "]":
                in_class = False
            elif c == "/" and not in_class:
                self.i += 1
                break
            self.i += 1
        while self.i < n and src[self.i].isalpha():
            self.i += 1

    def _escape(self):
        src = self.src
        nxt = src[self.i + 1] if self.i + 1 < self.n else ""
        self.i += 2
        if nxt == "u" and src.startswith("{", self.i):
            end = src.find("}", self.i)
            digits = src[self.i + 1:end] if end > 0 else ""
            if digits and all(c in "0123456789abcdefABCDEF" for c in digits):
                self.i = end + 1
                return chr(int(digits, 16)) if int(digits, 16) < 0x110000 else ""
        for letter, width in (("u", 4), ("x", 2)):
            digits = src[self.i:self.i + width]
            if nxt == letter and len(digits) == width and all(c in "0123456789abcdefABCDEF" for c in digits):
                self.i += width
                return chr(int(digits, 16))
        return {"n": "\n", "t": "\t", "r": "", "0": ""}.get(nxt, nxt)

    def _string(self, quote):
        src, n = self.src, self.n
        self.i += 1
        out = []
        while self.i < n:
            c = src[self.i]
            if c == "\\":
                out.append(self._escape())
                continue
            if c == quote or c == "\n":
                self.i += 1
                break
            out.append(c)
            self.i += 1
        return "".join(out)

    def _template(self):
        src, n = self.src, self.n
        self.i += 1
        parts, exprs, cur = [], [], []
        while self.i < n:
            c = src[self.i]
            if c == "\\":
                cur.append(self._escape())
                continue
            if c == "`":
                self.i += 1
                break
            if src.startswith("${", self.i):
                self.i += 2
                parts.append("".join(cur))
                cur = []
                # tokens() stops after the closing brace of the placeholder
                exprs.append(self.tokens(stop_at_brace=True))
                continue
            cur.append(c)
            self.i += 1
        parts.append("".join(cur))
        return ("t", parts, exprs)


def _split_top(tokens, sep):
    """Split a token list at SEP where no bracket is open."""
    out, cur, depth = [], [], 0
    for tok in tokens:
        if tok[0] == "p" and tok[1] in "([{":
            depth += 1
        elif tok[0] == "p" and tok[1] in ")]}":
            depth -= 1
        if depth == 0 and tok[0] == "p" and tok[1] == sep:
            out.append(cur)
            cur = []
            continue
        cur.append(tok)
    out.append(cur)
    return out


def _call_args(tokens, open_index):
    """(argument token lists, index of the closing paren) of the call whose (
    is at OPEN_INDEX."""
    depth, body, close = 0, [], len(tokens)
    for index in range(open_index, len(tokens)):
        tok = tokens[index]
        if tok[0] == "p" and tok[1] in "([{":
            depth += 1
            if depth == 1:
                continue
        elif tok[0] == "p" and tok[1] in ")]}":
            depth -= 1
            if depth == 0:
                close = index
                break
        body.append(tok)
    args = _split_top(body, ",")
    return ([a for a in args if a] if any(args) else []), close


def _all_tokens(tokens):
    """Every token, the ones inside template placeholders included."""
    for tok in tokens:
        yield tok
        if tok[0] == "t":
            for expr in tok[2]:
                for inner in _all_tokens(expr):
                    yield inner


def _token_lists(tokens):
    """The top level list and every placeholder's list, so a call nested in a
    template placeholder is found too."""
    yield tokens
    for tok in tokens:
        if tok[0] == "t":
            for expr in tok[2]:
                for inner in _token_lists(expr):
                    yield inner


def agent_calls(tokens):
    """[args] for every agent( call that is not a method or a definition."""
    calls = []
    for toks in _token_lists(tokens):
        for k, tok in enumerate(toks):
            if tok != ("i", "agent") or k + 1 >= len(toks) or toks[k + 1] != ("p", "("):
                continue
            prev = toks[k - 1] if k else None
            if prev in (("p", "."), ("p", "?."), ("i", "function")):
                continue
            args, close = _call_args(toks, k + 1)
            if close + 1 < len(toks) and toks[close + 1] == ("p", "{"):
                continue  # a method named agent, defined here, not called
            calls.append(args)
    return calls


def _object_props(tokens):
    """{key: value tokens} of an object literal, and whether it spreads another."""
    props, spread = {}, False
    if not tokens or tokens[0] != ("p", "{") or tokens[-1] != ("p", "}"):
        return None, False
    for prop in _split_top(tokens[1:-1], ","):
        if not prop:
            continue
        if prop[0] == ("p", "..."):
            spread = True
            continue
        key = prop[0]
        if key[0] not in ("i", "s"):
            continue
        name = key[1]
        if len(prop) == 1 and key[0] == "i":
            props[name] = [key]
        elif len(prop) >= 2 and prop[1] == ("p", ":"):
            props[name] = prop[2:]
    return props, spread


def _render_template(tok):
    parts = tok[1]
    text = parts[0]
    for index, part in enumerate(parts[1:]):
        word = "Thing" if index == 0 and not text.strip() else "thing"
        text += word + part
    return text


def _literals_named(all_tokens, name, skip=()):
    """Every string or template the script gives NAME, as `NAME: value` or
    `NAME = value`, except the tokens in SKIP (another call's own label)."""
    found = []
    for k in range(len(all_tokens) - 2):
        if all_tokens[k] == ("i", name) or all_tokens[k] == ("s", name):
            value = all_tokens[k + 2]
            if all_tokens[k + 1] in (("p", ":"), ("p", "=")) and value[0] in ("s", "t") and id(value) not in skip:
                found.append(value[1] if value[0] == "s" else _render_template(value))
    return found


def _last_name(tokens):
    names = [tok[1] for tok in tokens if tok[0] == "i"]
    return names[-1] if names else None


# ---------------------------------------------------------------- tracing a name to its list

OPENERS, CLOSERS = "([{", ")]}"
DOTS = (("p", "."), ("p", "?."))
DECLARE = (("i", "const"), ("i", "let"), ("i", "var"))
# Methods whose callback's first parameter is one element of the list.
ELEMENT_METHODS = {"map", "forEach", "flatMap", "filter", "some", "every", "find", "findLast",
                   "findIndex", "findLastIndex"}
# Methods that return some of the same list's elements.
LIST_KEEPING = {"filter", "slice", "sort", "reverse", "toSorted", "toReversed"}
# Methods that return one element of a list.
ELEMENT_READS = {"find", "findLast", "at"}


def _match_forward(flat, start):
    """Index of the bracket that closes the one opened at START, or -1."""
    depth = 0
    for k in range(start, len(flat)):
        tok = flat[k]
        if tok[0] == "p" and tok[1] in OPENERS:
            depth += 1
        elif tok[0] == "p" and tok[1] in CLOSERS:
            depth -= 1
            if depth == 0:
                return k
    return -1


def _match_back(flat, end):
    """Index of the bracket that opens the one closed at END, or -1."""
    depth = 0
    for k in range(end, -1, -1):
        tok = flat[k]
        if tok[0] == "p" and tok[1] in CLOSERS:
            depth += 1
        elif tok[0] == "p" and tok[1] in OPENERS:
            depth -= 1
            if depth == 0:
                return k
    return -1


def _list_name_ending(flat, end):
    """The name of the list an expression ending at END walks: SLICES,
    CFG.slices (slices) or SLICES.filter(f).slice(0, 3) (SLICES). None for
    anything else."""
    k = end
    while k >= 0:
        tok = flat[k]
        if tok == ("p", ")"):
            start = _match_back(flat, k)
            if start < 2 or flat[start - 1][0] != "i" or flat[start - 1][1] not in LIST_KEEPING \
                    or flat[start - 2] not in DOTS:
                return None
            k = start - 3
            continue
        return tok[1] if tok[0] == "i" else None
    return None


def _list_name_starting(flat, k, element=False):
    """The name of the list an expression starting at K walks (NAME, A.b or
    NAME.filter(f)), or with ELEMENT the list it reads one element of
    (NAME[i], NAME.find(f), NAME.at(i)). None for anything else."""
    n = len(flat)
    if k >= n or flat[k][0] != "i":
        return None
    last, called = flat[k][1], False
    k += 1
    while k < n:
        if element and flat[k] == ("p", "[") and not called:
            return last
        if flat[k] not in DOTS or k + 1 >= n or flat[k + 1][0] != "i":
            break
        method = flat[k + 1][1]
        if k + 2 < n and flat[k + 2] == ("p", "("):
            if element and method in ELEMENT_READS:
                return last
            if method not in LIST_KEEPING:
                return None
            close = _match_forward(flat, k + 2)
            if close < 0:
                return None
            called, k = True, close + 1
            continue
        if called:
            return None
        last, k = method, k + 2
    return None if element else last


def _binding(flat, j, base):
    """For the name BASE at flat index J: None when it is only a use of BASE,
    else (the list name its elements come from, or None when the binding is
    something other than a list's element)."""
    prev = flat[j - 1]
    nxt = flat[j + 1] if j + 1 < len(flat) else None
    if prev in DECLARE and nxt == ("i", "of") and j >= 3 and flat[j - 2] == ("p", "(") \
            and (flat[j - 3] == ("i", "for") or (j >= 4 and flat[j - 3] == ("i", "await")
                                                and flat[j - 4] == ("i", "for"))):
        close = _match_forward(flat, j - 2)
        return (_list_name_ending(flat, close - 1) if close > 0 else None,)
    if prev in DECLARE and nxt == ("p", "="):
        return (_list_name_starting(flat, j + 2, element=True),)
    call = None
    if nxt == ("p", "=>"):
        k = j - 1
        if flat[k] == ("i", "async"):
            k -= 1
        call = k if k >= 0 and flat[k] == ("p", "(") else -1
    elif prev == ("p", "("):
        close = _match_forward(flat, j - 1)
        after = flat[close + 1] if 0 < close < len(flat) - 1 else None
        k = j - 2
        function = k >= 0 and flat[k] == ("i", "function")
        if k >= 0 and flat[k] in (("i", "async"), ("i", "function")):
            k -= 1
        if after == ("p", "=>") or function:
            call = k if k >= 0 and flat[k] == ("p", "(") else -1
    if call is None:
        # A name inside a destructuring pattern ([k, BASE] or { BASE } after
        # const, let or var, or as an arrow function's parameter) is a binding
        # whose list the guard does not follow.
        if prev in (("p", ","), ("p", "["), ("p", "{")) \
                and nxt in (("p", ","), ("p", "]"), ("p", "}"), ("p", "=")) and _in_pattern(flat, j):
            return (None,)
        return None
    if call < 3 or flat[call - 1][0] != "i" or flat[call - 1][1] not in ELEMENT_METHODS \
            or flat[call - 2] not in DOTS:
        return (None,)  # a parameter of something other than a list method
    return (_list_name_ending(flat, call - 3),)


def _in_pattern(flat, j, reach=200):
    """True when index J sits in a destructuring pattern: its innermost open [
    or { (looked for within REACH tokens) follows const, let or var, or opens
    an arrow function's parameter list."""
    depth = 0
    for k in range(j - 1, max(-1, j - 1 - reach), -1):
        tok = flat[k]
        if tok[0] != "p":
            continue
        if tok[1] in CLOSERS:
            depth += 1
        elif tok[1] in OPENERS:
            if depth:
                depth -= 1
                continue
            if tok[1] == "(" or k == 0:
                return False
            before = flat[k - 1]
            if before in DECLARE:
                return True
            if before in (("p", "("), ("p", ",")):
                start, inner = k - 1, 0
                while start >= 0:
                    here = flat[start]
                    if here[0] == "p" and here[1] in CLOSERS:
                        inner += 1
                    elif here[0] == "p" and here[1] in OPENERS:
                        if not inner:
                            break
                        inner -= 1
                    start -= 1
                if start < 0 or flat[start] != ("p", "("):
                    return False
                close = _match_forward(flat, start)
                return 0 <= close < len(flat) - 1 and flat[close + 1] == ("p", "=>")
            return False
    return False


def _list_of(flat, at, base):
    """The name of the list whose elements BASE stands for at flat index AT,
    read from the nearest binding of BASE before AT: a list method's callback
    parameter (LIST.map((BASE) => ...), LIST.map(BASE => ...), async and
    function forms included), a for...of loop variable, or one element read
    (const BASE = LIST[i]). None when that binding is anything else."""
    sites = _MEMO.get(("bindings", base))
    if sites is None:
        sites = [(j, found[0]) for j in _occurrences(flat, base) if j >= 1
                 for found in [_binding(flat, j, base)] if found is not None]
        _MEMO[("bindings", base)] = sites
        _MEMO[("binding-at", base)] = [j for j, _ in sites]
    index = bisect.bisect_left(_MEMO[("binding-at", base)], at)
    return sites[index - 1][1] if index else None


def _list_elements(flat, name, depth=0):
    """The element token lists of the array literal the script gives NAME
    (NAME = [...] or NAME: [...]), following a plain alias such as
    RUN = SLICES.filter(f). None when there is no such literal."""
    if depth > 4:
        return None
    for k in range(len(flat) - 2):
        if flat[k] != ("i", name) or flat[k + 1] not in (("p", "="), ("p", ":")):
            continue
        if flat[k + 2] == ("p", "["):
            close = _match_forward(flat, k + 2)
            if close < 0:
                return None
            return [element for element in _split_top(flat[k + 3:close], ",") if element]
        if flat[k + 1] == ("p", "="):
            alias = _list_name_starting(flat, k + 2)
            if alias and alias != name:
                return _list_elements(flat, alias, depth + 1)
    return None


def _traced_texts(value, all_tokens, skip, depth):
    """(texts, unread reason) for a label BASE.KEY whose BASE is an element of
    a list literal the script defines, read from that list's KEY strings only.
    None when the label can't be traced to such a list."""
    if len(value) != 3 or value[1] not in DOTS:
        return None
    base, key = value[0][1], value[2][1]
    at = _position(all_tokens, value[0])
    if at < 0:
        return None
    list_name = _list_of(all_tokens, at, base)
    if not list_name:
        return None
    memo_key = ("traced", list_name, key, depth)
    if memo_key not in _MEMO:
        _MEMO[memo_key] = _list_texts(all_tokens, list_name, key, skip, depth)
    return _MEMO[memo_key]


def _list_texts(all_tokens, list_name, key, skip, depth):
    elements = _list_elements(all_tokens, list_name)
    if not elements:
        return None
    texts = []
    for element in elements:
        props, _, _ = _resolve_options(element, all_tokens)
        if not props or key not in props:
            continue
        found, why = label_texts(props[key], all_tokens, skip, depth + 1)
        if why:
            return [], why
        texts.extend(found)
    return (texts, None) if texts else None


# One workflow's memo: the flat index of each token, each list's element texts
# and each text's verdict, so a script with many calls reads every list once.
# workflow_findings clears it for every script.
_MEMO = {}


def _position(all_tokens, tok):
    positions = _MEMO.get("positions")
    if positions is None or _MEMO.get("tokens") is not all_tokens:
        positions = {id(item): k for k, item in enumerate(all_tokens)}
        _MEMO["positions"], _MEMO["tokens"] = positions, all_tokens
        _MEMO.pop("occurrences", None)
    return positions.get(id(tok), -1)


def _occurrences(all_tokens, name):
    """The flat indexes of every use of the name NAME, in order."""
    if _MEMO.get("tokens") is not all_tokens:
        _position(all_tokens, None)
    table = _MEMO.get("occurrences")
    if table is None:
        table = {}
        for k, tok in enumerate(all_tokens):
            if tok[0] == "i":
                table.setdefault(tok[1], []).append(k)
        _MEMO["occurrences"] = table
    return table.get(name, [])


def _is_plain(text):
    verdicts = _MEMO.setdefault("verdicts", {})
    if text not in verdicts:
        verdicts[text] = not name_problems(text, AVOID)
    return verdicts[text]


def _meta_tokens(flat):
    """The ids of every token inside the workflow's meta object literal
    (export const meta = {...}): its name and its phase titles are no label."""
    ids = set()
    for k in range(len(flat) - 2):
        if flat[k] == ("i", "meta") and flat[k + 1] in (("p", "="), ("p", ":")) and flat[k + 2] == ("p", "{"):
            close = _match_forward(flat, k + 2)
            if close > 0:
                ids.update(id(tok) for tok in flat[k + 2:close + 1])
    return ids


def _ternary(value):
    """(then, else) token lists when VALUE is `cond ? a : b` at its top level."""
    depth, question = 0, None
    for index, tok in enumerate(value):
        if tok[0] == "p" and tok[1] in "([{":
            depth += 1
        elif tok[0] == "p" and tok[1] in ")]}":
            depth -= 1
        elif depth == 0 and tok == ("p", "?"):
            question = index
            break
    if question is None:
        return None
    depth, nested = 0, 0
    for index in range(question + 1, len(value)):
        tok = value[index]
        if tok[0] == "p" and tok[1] in "([{":
            depth += 1
        elif tok[0] == "p" and tok[1] in ")]}":
            depth -= 1
        elif depth == 0 and tok == ("p", "?"):
            nested += 1
        elif depth == 0 and tok == ("p", ":"):
            if nested == 0:
                return value[question + 1:index], value[index + 1:]
            nested -= 1
    return None


def _is_name_chain(value):
    """An identifier or a member chain such as t.label or a?.b.c."""
    if not value or value[0][0] != "i":
        return False
    expect_name = True
    for tok in value:
        if expect_name and tok[0] != "i":
            return False
        if not expect_name and tok not in (("p", "."), ("p", "?.")):
            return False
        expect_name = not expect_name
    return not expect_name


def label_texts(value, all_tokens, skip=(), depth=0):
    """(texts to check, unread reason or None) for a label's value tokens.

    A string is itself. A template is its static text with each placeholder
    read as one ordinary word; a template that is only a placeholder is read
    as that placeholder. Both branches of a ternary and every side of a || or
    ?? fallback are labels. A sum of strings and names is one text with each
    name read as a word. A member of a list's element (s.name where s walks
    SLICES) is every KEY string of that list. Any other name or member chain
    (t.label) is every string the script gives that last name, outside SKIP;
    when those are part plain and part not, the label is unread, since the
    guard can't tell which one the call uses. Anything else is unread."""
    if not value:
        return [], "an empty label"
    if depth > 6:
        return [], "a label read through too many names"
    while len(value) >= 2 and value[0] == ("p", "(") and value[-1] == ("p", ")"):
        value = value[1:-1]
    branches = _ternary(value)
    if branches:
        texts = []
        for branch in branches:
            found, why = label_texts(branch, all_tokens, skip, depth)
            if why:
                return [], why
            texts.extend(found)
        return texts, None
    for operator in ("||", "??"):
        sides = _split_top(value, operator)
        if len(sides) > 1:
            texts, unread = [], None
            for side in sides:
                found, why = label_texts(side, all_tokens, skip, depth)
                texts.extend(found)
                unread = unread or why
            return (texts, None) if texts else ([], unread)
    if len(value) == 1 and value[0][0] == "s":
        return [value[0][1]], None
    if len(value) == 1 and value[0][0] == "t":
        tok = value[0]
        if "".join(tok[1]).strip():
            return [_render_template(tok)], None
        if len(tok[2]) == 1:
            return label_texts(tok[2][0], all_tokens, skip, depth)
        return [], "a label made only of placeholders"
    operands = _split_top(value, "+")
    if len(operands) > 1 and any(len(op) == 1 and op[0][0] in ("s", "t") for op in operands):
        text = ""
        for op in operands:
            if len(op) == 1 and op[0][0] == "s":
                text += op[0][1]
            elif len(op) == 1 and op[0][0] == "t":
                text += _render_template(op[0])
            else:
                text += "Thing" if not text.strip() else "thing"
        return [text], None
    if _is_name_chain(value):
        traced = _traced_texts(value, all_tokens, skip, depth)
        if traced is not None:
            return traced
        name = value[-1][1]
        memo_key = ("named", name)
        if memo_key not in _MEMO:
            _MEMO[memo_key] = _named_texts(all_tokens, name, skip)
        return _MEMO[memo_key]
    return [], "a label built by code"


def _named_texts(all_tokens, name, skip):
    """(texts, unread reason) for a label read from NAME with no list to trace:
    every string the script gives NAME, unread when some are plain and some are not."""
    resolved = list(dict.fromkeys(_literals_named(all_tokens, name, skip)))
    if not resolved:
        return [], "a label read from %s, which the script gives no string" % name
    plain = [_is_plain(text) for text in resolved]
    if any(plain) and not all(plain):
        return [], ("a label read from %s, which the script gives plain and unplain strings, so the "
                    "guard can't tell which one the call uses" % name)
    return resolved, None


def _resolve_options(arg, all_tokens):
    """An options argument as an object literal, following one name to its object."""
    props, spread = _object_props(arg)
    if props is not None:
        return props, spread, None
    if len(arg) == 1 and arg[0][0] == "i":
        name = arg[0][1]
        for k in range(len(all_tokens) - 2):
            if all_tokens[k] == ("i", name) and all_tokens[k + 1] == ("p", "=") and all_tokens[k + 2] == ("p", "{"):
                depth, body = 0, []
                for tok in all_tokens[k + 2:]:
                    body.append(tok)
                    if tok[0] == "p" and tok[1] in "([{":
                        depth += 1
                    elif tok[0] == "p" and tok[1] in ")]}":
                        depth -= 1
                        if depth == 0:
                            break
                props, spread = _object_props(body)
                if props is not None:
                    return props, spread, None
        return None, False, "options passed as %s" % name
    return None, False, "options built by code"


def workflow_findings(script):
    """(bad, unread, total): bad is [(call number, label or None, problems)],
    unread is [(call number, why)], total is the number of agent() calls."""
    _MEMO.clear()
    tokens = Lexer(script).tokens()
    flat = list(_all_tokens(tokens))
    calls = agent_calls(tokens)
    # The literal labels calls give themselves, so a label read from a name is
    # never matched to another call's own label.
    own = set()
    for args in calls:
        if len(args) >= 2:
            props, _ = _object_props(args[1])
            value = (props or {}).get("label") or []
            if len(value) == 1 and value[0][0] in ("s", "t"):
                own.add(id(value[0]))
    # The workflow's meta names the run and its phases, never a pill.
    skip = own | _meta_tokens(flat)
    bad, unread = [], []
    for number, args in enumerate(calls, 1):
        if len(args) < 2:
            bad.append((number, None, []))
            continue
        props, spread, why = _resolve_options(args[1], flat)
        if props is None:
            unread.append((number, why))
            continue
        if "label" not in props:
            if spread:
                unread.append((number, "a label that may come from a spread"))
            else:
                bad.append((number, None, []))
            continue
        texts, why = label_texts(props["label"], flat, skip)
        if why:
            unread.append((number, why))
            continue
        # At most 3 unplain texts per call are kept; the refusal shows 6 lines in all.
        memo_key = ("failing", tuple(texts))
        if memo_key not in _MEMO:
            failing = [text for text in dict.fromkeys(texts) if not _is_plain(text)][:3]
            _MEMO[memo_key] = [(text, name_problems(text, AVOID)) for text in failing]
        for text, problems in _MEMO[memo_key]:
            bad.append((number, text, problems))
    _MEMO.clear()
    return bad, unread, len(calls)


# ---------------------------------------------------------------- the decision

AVOID = set()


def _deny(reason):
    return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                   "permissionDecisionReason": reason}}


def _read_script(ti):
    script = ti.get("script")
    if isinstance(script, str) and script.strip():
        return script, None
    for key in ("scriptPath", "script_path", "path", "file"):
        path = ti.get(key)
        if isinstance(path, str) and path:
            try:
                with open(os.path.expanduser(path), encoding="utf-8") as handle:
                    return handle.read(), None
            except (OSError, UnicodeDecodeError) as exc:
                return None, "the script file %s could not be read (%s)" % (path, exc.__class__.__name__)
    return None, "no script was given"


def decide(payload):
    """(hook output dict or None, log record or None)."""
    tool = payload.get("tool_name")
    ti = payload.get("tool_input") or {}
    if not isinstance(ti, dict):
        return None, None
    if tool in ("Agent", "Task"):
        name = ti.get("description")
        problems = name_problems(name, AVOID)
        if not problems:
            return None, None
        good, bad = example_for(problems)
        shown = name if isinstance(name, str) and name.strip() else "(no name)"
        reason = ('Plain name guard: "%s" is not a plain name for a sub-agent, because %s. %s '
                  'Rename it and try again, for example "%s" rather than "%s".'
                  % (shown, _join([c for _, c in problems]), RULE_SENTENCE, good, bad))
        return _deny(reason), {"decision": "deny", "tool": tool, "name": shown[:200],
                               "problems": [c for _, c in problems]}
    if tool == "Workflow":
        script, why = _read_script(ti)
        if script is None:
            return None, {"decision": "allow", "tool": tool, "reason": "unread: " + why}
        bad, unread, total = workflow_findings(script)
        record = None
        if unread:
            record = {"decision": "allow", "tool": tool,
                      "unread": ["agent call %d: %s" % (n, w) for n, w in unread]}
        if not bad:
            return None, record
        lines, all_problems = [], []
        for number, label, problems in bad[:6]:
            if label is None:
                lines.append("Agent call %d has no label, so its pill would show nothing plain." % number)
                all_problems.append(("code", "no label"))
            else:
                lines.append('Agent call %d, label "%s": %s.' % (number, label, _join([c for _, c in problems])))
                all_problems.extend(problems)
        if len(bad) > 6:
            lines.append("And %d more." % (len(bad) - 6))
        good, bad_example = example_for(all_problems)
        count = len({n for n, _, _ in bad})
        reason = ("Plain name guard: %d of this workflow's %d agent %s %s no plain label. %s %s "
                  "Give every agent() call a plain label and try again, for example label: \"%s\" "
                  "rather than label: \"%s\"."
                  % (count, total, "call" if total == 1 else "calls", "has" if count == 1 else "have",
                     " ".join(lines), RULE_SENTENCE, good, bad_example))
        return _deny(reason), {"decision": "deny", "tool": tool,
                               "labels": [label or "(no label)" for _, label, _ in bad][:20],
                               "unread": [w for _, w in unread]}
    return None, None


def log_path():
    if os.environ.get(LOG_ENV):
        return os.path.expanduser(os.environ[LOG_ENV])
    return os.path.join(os.path.expanduser("~"), ".dmux", "state", "plain-name-guard.log")


def log_decision(record):
    if not record:
        return
    record = dict(record)
    record["ts"] = int(time.time())
    path = log_path()
    try:
        folder = os.path.dirname(path)
        if folder:
            os.makedirs(folder, exist_ok=True)
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(record) + "\n")
    except OSError:
        pass


# ---------------------------------------------------------------- install

def this_guard():
    return os.path.abspath(__file__)


def hook_command(guard_path=None, words_file=None):
    guard = shlex.quote(guard_path or this_guard())
    command = "[ -r %s ] || exit 0; exec python3 %s --hook" % (guard, guard)
    if words_file:
        command += " --words-file %s" % shlex.quote(words_file)
    return command


def default_settings_paths():
    """Every Claude settings.json this home uses: ~/.claude, DMUX_CLAUDE_CONFIG_DIR,
    each Claude home registered in ~/.dmux/config.json, and each account home
    that carries evidence of use in the folder SIMUX_ACCOUNT_HOMES names (a
    path from this home when it is not absolute), by default SIMUX's own seat
    folder ai-accounts/homes, where Add seat makes every sign in."""
    home = os.environ.get("DMUX_CLIENT_HOME") or os.path.expanduser("~")
    candidates = [os.path.join(home, ".claude")]
    if os.environ.get("DMUX_CLAUDE_CONFIG_DIR"):
        candidates.append(os.environ["DMUX_CLAUDE_CONFIG_DIR"])
    try:
        with open(os.path.join(home, ".dmux", "config.json"), encoding="utf-8") as handle:
            for row in (json.load(handle).get("accounts") or []):
                if isinstance(row, dict) and row.get("provider") == "claude" and isinstance(row.get("home"), str):
                    candidates.append(row["home"])
    except (OSError, ValueError, AttributeError):
        pass
    account_homes = os.environ.get(ACCOUNT_HOMES_ENV) or os.path.join("ai-accounts", "homes")
    if account_homes:
        folder = os.path.join(home, os.path.expanduser(account_homes))
        for entry in sorted(glob.glob(os.path.join(glob.escape(folder), "*"))):
            if os.path.isdir(entry) and any(os.path.exists(os.path.join(entry, marker))
                                            for marker in ("settings.json", ".credentials.json", ".claude.json")):
                candidates.append(entry)
    return _unique([os.path.join(os.path.expanduser(d), "settings.json") for d in candidates])


def _unique(paths):
    out, seen = [], set()
    for path in paths:
        real = os.path.realpath(path)
        if real not in seen:
            seen.add(real)
            out.append(real)
    return out


def _is_guard_hook(hook):
    return isinstance(hook, dict) and GUARD_NAME in str(hook.get("command") or "") and "--hook" in str(
        hook.get("command") or "")


def _backup(path, stamp):
    """Copy PATH to a new backup beside it and return the backup's path. The
    name carries the UTC stamp and, when a backup of that second already
    exists, a count, and the file is created exclusively, so an earlier backup
    is never overwritten, not even by a second install in the same second."""
    base = "%s.bak-%s-plainnameguard" % (path, stamp)
    count = 1
    while True:
        backup = base if count == 1 else "%s-%d" % (base, count)
        try:
            descriptor = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            count += 1
            continue
        with os.fdopen(descriptor, "wb") as out, open(path, "rb") as source:
            shutil.copyfileobj(source, out)
        shutil.copystat(path, backup)
        return backup


def install(paths, want, dry=False):
    """Write the guard's PreToolUse entry into each settings file. A file that
    already carries exactly WANT is left untouched; an older command of this
    guard is replaced; every other hook is kept. Returns the changed paths."""
    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    changed = []
    for path in paths:
        try:
            with open(path, encoding="utf-8") as handle:
                data = json.load(handle)
            existed = True
        except FileNotFoundError:
            data, existed = {}, False
        except (OSError, ValueError) as exc:
            print("skip %s: %r" % (path, exc))
            continue
        if not isinstance(data, dict):
            print("skip %s: settings.json is not an object" % path)
            continue
        hooks = data.setdefault("hooks", {})
        if not isinstance(hooks, dict):
            print("skip %s: hooks is not an object" % path)
            continue
        entries = hooks.setdefault("PreToolUse", [])
        if not isinstance(entries, list):
            print("skip %s: hooks.PreToolUse is not a list" % path)
            continue
        carried = [h for e in entries if isinstance(e, dict) for h in (e.get("hooks") or []) if _is_guard_hook(h)]
        if len(carried) == 1 and carried[0].get("command") == want and any(
                isinstance(e, dict) and e.get("matcher") == MATCHER and carried[0] in (e.get("hooks") or [])
                for e in entries):
            print("ok   %s already carries the guard" % path)
            continue
        kept = []
        for entry in entries:
            if isinstance(entry, dict) and isinstance(entry.get("hooks"), list):
                rest = [h for h in entry["hooks"] if not _is_guard_hook(h)]
                if not rest and len(rest) != len(entry["hooks"]):
                    continue
                entry = dict(entry, hooks=rest)
            kept.append(entry)
        kept.append({"matcher": MATCHER, "hooks": [{"type": "command", "command": want}]})
        hooks["PreToolUse"] = kept
        if dry:
            print("would install into %s" % path)
            continue
        folder = os.path.dirname(path)
        os.makedirs(folder, exist_ok=True)
        mode = 0o600
        if existed:
            mode = os.stat(path).st_mode & 0o777
            backup = _backup(path, stamp)
            print("backup %s" % backup)
        tmp = path + ".tmp-plainnameguard"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2)
            handle.write("\n")
        os.chmod(tmp, mode)
        os.replace(tmp, path)
        with open(path, encoding="utf-8") as handle:
            json.load(handle)  # the file left behind must parse
        changed.append(path)
        print("installed into %s" % path)
    return changed


# ---------------------------------------------------------------- selftest

def selftest():
    global AVOID
    saved = AVOID
    estate = {"slot", "desk", "rung", "walk", "press", "seat", "relic", "baton"}
    cases = [
        ("bb-s0", set(), False), ("rt-s6", set(), False), ("hub-key-measure", set(), False),
        ("Press the eval fix, slot first", estate, False),
        ("Press the eval fix, slot first", set(), True),
        ("Check the new inbox button works on the hub", estate, True),
        ("Draw the agent glyphs in the fine line style for Sam's eval", estate, True),
        ("Map every DMUX glyph and which agent wears it, and build the sheet renderer", estate, True),
        ("Build a guard that refuses sub-agent names that are not plain sentences", estate, True),
        ("Fix the run_turn helper", set(), False), ("Read notes.md for the brief", set(), False),
        ("Check commit 64f7221c on trunk", set(), False), ("URGENT fix the inbox", set(), False),
        ("Draft The Launch Post Today", set(), False), ("Review the end-to-end tests", set(), True),
        ("Check the landing page on example.com", set(), True), ("Walkthrough for the tray", estate, True),
        ("Test the pressed button again", estate, False), ("Check the 5h window again", set(), True),
        ("Source Monday 5 Oct share mon-a", set(), False), ("Run the rt-sx round again", set(), False),
        ("Send the e-mail to the new partner", set(), True), ("Draft the Q2 revenue report", set(), True),
        ("Finish P0 and P1 today", set(), False),
    ]
    bad = 0
    for name, words, want in cases:
        got = not name_problems(name, words)
        mark = "ok  " if got == want else "FAIL"
        bad += got != want
        print("%s want=%s got=%s  %s" % (mark, "plain" if want else "refused", "plain" if got else "refused", name))
    AVOID = set()
    scripts = [
        ("agent('x', { label: 'Check the new inbox button works on the hub' })", True),
        ("agent('x', { label: 'synthesis' })", False),
        ("agent('x', { phase: 'Draw' })", False),
        ("agent('x')", False),
        ("agent(`x`, { label: `Draw the ${style} glyph sheet for the eval` })", True),
        ("agent(`x`, { label: `track:${t.key}` })", False),
        ("const T = [{ label: 'Research the market for design partners' }]\n"
         "T.map((t) => agent('x', { label: t.label }))", True),
        ("// agent('x')\nconst s = \"agent('y')\"", True),
        ("export const meta = { name: 'wave-a', phases: [{ title: 'Build' }] }\n"
         "const T = [{ title: 'Research the market for design partners' }]\n"
         "T.map(t => () => agent('x', { label: t.title }))", True),
        ("const S = [{ key: 'bb-s0', name: 'Build the first part of the new bottom bar' }]\n"
         "const RUN = S.filter(s => s.key)\nRUN.map(s => () => agent('x', { label: s.key }))", False),
    ]
    for script, want in scripts:
        out, _ = decide({"tool_name": "Workflow", "tool_input": {"script": script}})
        got = out is None
        mark = "ok  " if got == want else "FAIL"
        bad += got != want
        print("%s want=%s got=%s  %s" % (mark, "allow" if want else "deny", "allow" if got else "deny",
                                          script.replace("\n", " ")[:70]))
    AVOID = saved
    print("selftest:", "PASS" if bad == 0 else "%d FAILURES" % bad)
    return 0 if bad == 0 else 1


# ---------------------------------------------------------------- main

def _values(argv, flag):
    out = []
    for k, arg in enumerate(argv):
        if arg == flag and k + 1 < len(argv):
            out.append(argv[k + 1])
        elif arg.startswith(flag + "="):
            out.append(arg.split("=", 1)[1])
    return out


def main(argv):
    global AVOID
    if "--help" in argv or "-h" in argv:
        print(__doc__)
        return 0
    words_files = _values(argv, "--words-file")
    guard_paths = _values(argv, "--guard-path")
    if "--print-hook-command" in argv:
        print(hook_command(guard_paths[0] if guard_paths else None,
                           os.path.abspath(os.path.expanduser(words_files[0])) if words_files else None))
        return 0
    if "--selftest" in argv:
        return selftest()
    if "--install" in argv:
        patterns = _values(argv, "--settings")
        paths = []
        for pattern in patterns:
            expanded = os.path.expanduser(pattern)
            paths.extend(sorted(glob.glob(expanded)) if glob.has_magic(expanded) else [expanded])
        paths = _unique(paths) if patterns else default_settings_paths()
        want = hook_command(guard_paths[0] if guard_paths else None,
                            os.path.abspath(os.path.expanduser(words_files[0])) if words_files else None)
        install(paths, want, dry="--dry-run" in argv)
        return 0
    if "--check" in argv:
        names = _values(argv, "--check")
        problems = name_problems(names[0] if names else "", load_words(words_files))
        if not problems:
            print("plain")
            return 0
        print("refused: " + _join([c for _, c in problems]))
        return 1
    try:
        raw = sys.stdin.read()
    except (OSError, ValueError):
        raw = ""
    try:
        payload = json.loads(raw) if raw.strip() else {}
    except Exception as exc:  # fail open, logged: bad JSON, or JSON nested too deep to parse
        log_decision({"decision": "allow",
                      "reason": "allowed blind: the payload could not be parsed (%s)" % exc.__class__.__name__})
        return 0
    if not isinstance(payload, dict):
        payload = {}
    try:
        AVOID = load_words(words_files)
        output, record = decide(payload)
    except Exception as exc:  # fail open, logged
        log_decision({"decision": "allow", "reason": "allowed blind: guard raised %s" % (repr(exc)[:300],)})
        return 0
    log_decision(record)
    if output:
        sys.stdout.write(json.dumps(output) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
