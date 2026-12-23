#!/bin/sh
# answers-file.sh: file one inbox note, REFUSING a bad one BEFORE Operator reads it.
#
#   answers-file.sh <lane> <slug> <file>     judge it, then file it
#   answers-file.sh --check <file>           judge it, write nothing
#   answers-file.sh --install <lane> [dir]   make the lane's tree, write the
#                                            one paragraph a seat here needs
#
# WHY THIS FILE IS IN THE DMUX KIT.
#
# Operator, 2026-08-25: "ClientA must be able to inbox me too." The Forge seat on the
# Acme box had just written ~/.dmux-chat/20260825-forge-sample-cards-done.md,
# proved by the access time that nothing had ever read it, and asked him which
# of three mechanisms was the real one. It asked the right question: the answer
# is the estate's answers convention, and until now that convention lived only
# on the estate server, so a seat on a client box had no way to obey it.
#
# A CLIENT BOX IS A STRIPPED ESTATE. It has ~/dmux/scripts, which is how the
# Forge seat found lane-lifecycle.py and recent-files.py. It has no ~/.dmux
# tree of its own, no messaging helper in ~/bin, and no copy of the estate's
# canon. So this script carries the shape judge with it rather than calling
# ~/.dmux/bin/answers-shape-check.py, which is not there.
#
# THE ORDERING IS THE WHOLE POINT, and it is the estate wrapper's own reason:
# the note is judged BEFORE it is written, because the convention forbids
# editing a filed note, so a note that reaches the inbox malformed is malformed
# for ever. FAILS CLOSED: a note this cannot judge is refused, never filed.
#
# WHAT IT IS NOT, said plainly because a real directory is what made the guess
# look right. ~/.dmux-chat IS a DMUX directory: the core writes ONE chat turn's
# pid file into it (dmux_pty::SEAT_TURN_PID_DIR) and reads its own pid files back
# to know whether a turn is still running. Nothing anywhere reads a NOTE out of
# it, no cron watches it, and this kit does not adopt it. There is one inbox and
# it is the tree below.
set -u

ROOT="${ANSWERS_ROOT:-$HOME/.dmux/answers}"
# The estate's canon, when this box happens to be the estate. A client box has
# no copy, which is why the numbers below are carried rather than read.
CANON="${ANSWERS_CANON:-$HOME/.dmux/estate/ANSWERS-CONVENTION.md}"

# THE NUMBERS, AND WHY THEY ARE WRITTEN HERE AT ALL.
#
# The estate's rule is that an enforcer reads its rule at enforcement time,
# because a checker carrying its own copy goes on being confidently right about
# a world that has moved. That rule assumes the canon is reachable. On a client
# box it is not, so these are carried, they are PRINTED by --check so a drift is
# visible rather than silent, and the canon file still wins wherever it exists.
#
# Read off ~/.dmux/estate/ANSWERS-CONVENTION.md on 2026-08-25.
MAX_BULLETS=6
MAX_PARAGRAPH_WORDS=60
MAX_BODY_CHARS=900
MAX_LEAD_WORDS=20
# One modest sentence. The answers pane's own sample cards run 8 to 16 words.
MAX_SENTENCE_BULLET_WORDS=18

# THE CANON WINS WHERE IT EXISTS. Same fields, same spelling, same fail
# direction: a canon that is present but unparseable leaves the carried number
# in place rather than guessing at zero.
if [ -r "$CANON" ]; then
  for key in max_bullets max_paragraph_words max_body_chars max_lead_words; do
    found=$(sed -n "s/^[[:space:]]*$key:[[:space:]]*\([0-9][0-9]*\)[[:space:]]*$/\1/p" "$CANON" | head -n 1)
    [ -n "$found" ] || continue
    case "$key" in
      max_bullets) MAX_BULLETS="$found" ;;
      max_paragraph_words) MAX_PARAGRAPH_WORDS="$found" ;;
      max_body_chars) MAX_BODY_CHARS="$found" ;;
      max_lead_words) MAX_LEAD_WORDS="$found" ;;
    esac
  done
fi

usage() {
  echo "usage: answers-file.sh <lane> <slug> <file>" >&2
  echo "       answers-file.sh --check <file>" >&2
  echo "       answers-file.sh --install <lane> [dir]" >&2
  exit 2
}

# CANON 17a, checked in the shell rather than in awk. The two dashes are built
# with printf's octal escapes, which is POSIX, so this needs neither grep -P nor
# a locale that agrees with us about what a character is.
dash_fault() {  # $1 = path. Prints the offending lines, returns 0 when bad.
  em=$(printf '\342\200\224')
  en=$(printf '\342\200\223')
  if LC_ALL=C grep -n -e "$em" -e "$en" "$1" >/dev/null 2>&1; then
    LC_ALL=C grep -n -e "$em" -e "$en" "$1" | head -n 5 | sed 's/^/    /'
    return 0
  fi
  return 1
}

# THE SHAPE JUDGE. A portable subset of the estate's answers-shape-check.py,
# holding the rules that decide whether a note can be DRAWN and whether Operator
# will read it as the layout he designed:
#
#   the frontmatter block and its keys, because the inbox refuses a note with
#   none and a note with no frontmatter never reaches him at all;
#   the lead sentence cap;
#   the bullet caps, one complete sentence each, a capital to open, a terminal
#   mark to close, no bold anchor (the bold anchor is what renders as the two
#   column split Operator ruled against on 2026-08-24);
#   the paragraph cap and the body ceiling.
#
# WHAT IT DELIBERATELY DOES NOT CARRY: the estate checker's dated legacy gate.
# That gate exists to leave already-filed records alone. Nothing has ever been
# filed on a client box, so there is no legacy here and every note follows the
# shape as written.
judge_shape() {  # $1 = path. Prints one reason per line. Nonzero when bad.
  awk -v max_bullets="$MAX_BULLETS" \
      -v max_par="$MAX_PARAGRAPH_WORDS" \
      -v max_chars="$MAX_BODY_CHARS" \
      -v max_lead="$MAX_LEAD_WORDS" \
      -v max_bullet="$MAX_SENTENCE_BULLET_WORDS" '
    function words(s,   parts) { return split(s, parts, /[ \t]+/) }
    function say(r) { reasons[++nr] = r }
    NR == 1 {
      if ($0 != "---") {
        say("the note does not open with a --- frontmatter line, so the inbox would refuse it outright")
        state = 2
        blines[++bn] = $0
        next
      }
      state = 1
      next
    }
    state == 1 { if ($0 == "---") { state = 2; closed = 1; next } fm[++fn] = $0; next }
    state == 2 { blines[++bn] = $0 }
    END {
      if (state == 1 && !closed) say("its front matter is never closed")

      for (i = 1; i <= fn; i++) {
        line = fm[i]
        if (line ~ /^lane:[ \t]*[^ \t]/) has_lane = 1
        if (line ~ /^question:[ \t]*[^ \t]/) has_question = 1
        if (line ~ /^asked:[ \t]*[^ \t]/) has_asked = 1
        if (line ~ /^delivered:[ \t]*[^ \t]/) has_delivered = 1
        if (line ~ /^delivers:[ \t]*$/) has_delivers = 1
        # THE FIELDS OPERATOR SEES ON THE CARD open with a capital. He sent one back
        # on 2026-08-25: "please use proper punctuation, capital E for effort."
        # A first character that is not a letter, a hash or a path, is fine.
        if (match(line, /^[ \t]*-?[ \t]*(label|detail|question):[ \t]*/)) {
          rest = substr(line, RSTART + RLENGTH)
          first = substr(rest, 1, 1)
          if (first != "" && first ~ /[a-z]/)
            say("a label, detail or question opens with a lowercase letter; Operator reads it on the card, so open it with a capital")
        }
      }
      if (!has_lane) say("frontmatter is missing lane")
      if (has_question) {
        if (!has_asked) say("an answer note needs asked: with a UTC stamp")
      } else if (has_delivers) {
        if (!has_delivered) say("a delivery note needs delivered: with a UTC stamp")
      } else {
        say("frontmatter needs either question (an answer Operator asked for) or delivers (something this lane shipped)")
      }

      # THE BODY, with a trailing files section exempt. The canon allows one:
      # "A files section may follow, listing any delivered file as a markdown
      # link with a one line summary." It must come AFTER the bullets, so a note
      # cannot smuggle prose in by opening with the word Files.
      cut = bn + 1
      for (i = 1; i <= bn; i++) {
        if (i > 1 && tolower(blines[i]) ~ /^[ \t]*(#+[ \t]*)?files?[ \t]*:?[ \t]*$/) { cut = i; break }
      }
      chars = 0
      for (i = 1; i < cut; i++) {
        line = blines[i]
        if (line ~ /^[ \t]*$/) { if (nb > 0) chars += 1; continue }
        nbl[++nb] = line
        chars += length(line) + 1
      }
      if (nb == 0) { say("body is empty"); }
      if (chars > max_chars)
        say("body is " chars " characters, the cap is " max_chars ", link the long material instead")

      nbul = 0
      for (i = 1; i <= nb; i++) {
        if (nbl[i] ~ /^[ \t]*[0-9]+[.)][ \t]/)
          numbered++
        if (nbl[i] ~ /^[ \t]*[-*][ \t]/) bullets[++nbul] = nbl[i]
        t = nbl[i]
        gsub(/^[ \t]+|[ \t]+$/, "", t)
        if (length(t) > 12 && t == toupper(t) && t ~ /[A-Z][A-Z][A-Z][A-Z]/ && !shouted) {
          shouted = 1
          say("shouted heading found: " substr(t, 1, 40))
        }
      }
      if (numbered)
        say("numbered list found (" numbered " lines), the shape is bullets or one paragraph")

      if (nbul > 0) {
        first = 1
        if (nbl[1] !~ /^[ \t]*[-*][ \t]/ && nbl[1] !~ /^[ \t][ \t]/) {
          lead = nbl[1]
          gsub(/^[ \t]+|[ \t]+$/, "", lead)
          first = 2
          n = words(lead)
          if (n > max_lead)
            say("the lead sentence is " n " words, the cap is " max_lead)
          if (lead ~ /[.!?]["\x27)]?[ \t]+[^ \t]/)
            say("the lead is more than one sentence: " substr(lead, 1, 50))
          if (nb >= 2 && nbl[2] ~ /^[ \t][ \t]/) {
            leadwrap = 2
            say("the lead sentence runs onto a second line, keep it to one line")
          }
        }
        for (i = first; i <= nb; i++) {
          if (i == leadwrap) continue
          if (nbl[i] ~ /^[ \t][ \t]/) { continued++; continue }
          if (nbl[i] !~ /^[ \t]*[-*][ \t]/ && !prose) {
            prose = 1
            say("prose line among the bullets: " substr(nbl[i], 1, 50))
          }
        }
        if (continued)
          say("a bullet runs onto a second line (" continued " of them), keep each to one line")
        if (nbul > max_bullets)
          say(nbul " bullets, the cap is " max_bullets)
        for (i = 1; i <= nbul; i++) {
          t = bullets[i]
          sub(/^[ \t]*[-*][ \t]+/, "", t)
          gsub(/^[ \t]+|[ \t]+$/, "", t)
          if (t == "") { say("bullet is empty"); continue }
          if (t ~ /^\*\*/) {
            say("bullet uses the LEGACY bold-anchor shape, which renders as a two column split in Operator\x27s inbox: " substr(t, 1, 40) ". Write one complete sentence instead, a capital to open, a terminal mark to close, 8 to 16 words, no bold.")
            continue
          }
          head = substr(t, 1, 1)
          if (head !~ /[A-Z0-9]/) { say("bullet sentence opens lowercase: " substr(t, 1, 50)); continue }
          tail = substr(t, length(t), 1)
          if (tail != "." && tail != "!" && tail != "?") {
            say("bullet sentence has no terminal mark: " substr(t, 1, 50))
            continue
          }
          n = words(t)
          if (n > max_bullet)
            say("bullet sentence is " n " words, the cap is " max_bullet ": " substr(t, 1, 30))
          else if (substr(t, 1, length(t) - 1) ~ /[.!?][ \t]+[A-Z]/)
            say("bullet carries more than one sentence, and the shape is ONE: " substr(t, 1, 60) ". Split it or cut it.")
        }
      } else if (nb > 0) {
        pars = 1
        blank = 0
        allwords = 0
        for (i = 1; i < cut; i++) {
          if (blines[i] ~ /^[ \t]*$/) { if (seen) blank = 1; continue }
          if (blank) { pars++; blank = 0 }
          seen = 1
          allwords += words(blines[i])
        }
        if (pars > 1)
          say(pars " paragraphs, the shape is one paragraph or a few bullets")
        if (allwords > max_par)
          say("paragraph is " allwords " words, the cap is " max_par)
      }

      for (i = 1; i <= nr; i++) print reasons[i]
      exit (nr > 0 ? 1 : 0)
    }
  ' "$1"
}

judge() {  # $1 = path. Prints reasons. Nonzero when the note may not be filed.
  path="$1"
  if [ ! -r "$path" ]; then
    echo "answers-file: REFUSING, cannot read $path." >&2
    return 3
  fi
  out=$(judge_shape "$path" 2>&1)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "answers-file: REFUSING, the note fails the shape canon:" >&2
    printf '%s\n' "$out" | sed 's/^/    /' >&2
    return 3
  fi
  if lines=$(dash_fault "$path"); then
    echo "answers-file: REFUSING, canon 17a violation, an em or en dash is present:" >&2
    printf '%s\n' "$lines" >&2
    echo "  Replace it with a comma or a colon." >&2
    return 3
  fi
  return 0
}

# THE NOTE NAMES ITS OWN INBOX. Read the top-level lane once, with the same
# quote handling as the TypeScript reader, and use that value for every path.
envelope_lane() {  # $1 = path. Prints the lane or nothing.
  awk '
    NR == 1 { if ($0 != "---") exit; front = 1; next }
    front && $0 == "---" { exit }
    front && $0 ~ /^lane:[ \t]*/ {
      lane = $0
      sub(/^lane:[ \t]*/, "", lane)
      gsub(/^[ \t]+|[ \t]+$/, "", lane)
      first = substr(lane, 1, 1)
      last = substr(lane, length(lane), 1)
      if (length(lane) > 1 && ((first == "\"" && last == "\"") || (first == "\047" && last == "\047")))
        lane = substr(lane, 2, length(lane) - 2)
      print lane
      exit
    }
  ' "$1"
}

# THE ONE PARAGRAPH A SEAT ON THIS BOX NEEDS. Written into the lane's own
# CLAUDE.md, which is the smallest file the Claude Code CLI reads on its own:
# there is no ~/.dmux here and no estate canon to point at, so the path and
# the command have to be in front of the seat where it already looks.
guidance() {  # $1 = lane
  cat <<EOF
<!-- DMUX-INBOX-BEGIN -->
## Filing an inbox note for Operator

Operator reads one inbox, and it is a file tree on this box. DMUX lists
\`~/.dmux/answers/<lane>/\` on every host in the estate, so a note filed here
reaches him exactly as a note filed on the estate server does. Write the draft
somewhere scratch, then file it with the kit's own wrapper, which judges the
note before it writes it and refuses a bad one rather than putting it in front
of him:

    ~/dmux/scripts/answers-file.sh $1 <slug> <draft.md>
    ~/dmux/scripts/answers-file.sh --check <draft.md>

The note is small because he reads it. Front matter first, between two \`---\`
lines: \`lane: $1\`, then either \`asked:\` with \`question:\` for something he
asked, or \`delivered:\` with a \`delivers:\` list for something you shipped.
Then one lead sentence, and a few bullets only when the answer has parts. Each
bullet is one complete sentence, a capital to open, a terminal mark to close,
8 to 16 words, and no bold anchor. No em dash and no en dash anywhere.

A file drop anywhere else is not a message. \`~/.dmux-chat/\` in particular is
not the inbox: DMUX keeps one chat turn's pid file there and reads nothing else
out of it.
<!-- DMUX-INBOX-END -->
EOF
}

case "${1:-}" in
  --check)
    [ $# -eq 2 ] || usage
    echo "answers-file: judging against bullets<=$MAX_BULLETS, lead<=$MAX_LEAD_WORDS words, bullet<=$MAX_SENTENCE_BULLET_WORDS words, paragraph<=$MAX_PARAGRAPH_WORDS words, body<=$MAX_BODY_CHARS chars."
    judge "$2" || exit $?
    echo "answers-file: PASS, this note is fit to file."
    exit 0
    ;;
  --install)
    [ $# -ge 2 ] && [ $# -le 3 ] || usage
    LANE="$2"
    DIR="${3:-$PWD}"
    case "$LANE" in
      *[!a-z0-9-]*|"") echo "answers-file: bad lane name '$LANE' (lowercase a-z 0-9 - only)" >&2; exit 2 ;;
    esac
    mkdir -p "$ROOT/$LANE" || { echo "answers-file: cannot create $ROOT/$LANE" >&2; exit 2; }
    echo "answers-file: $ROOT/$LANE is ready"
    [ -d "$DIR" ] || { echo "answers-file: $DIR is not a directory, so no guidance was written" >&2; exit 2; }
    MEM="$DIR/CLAUDE.md"
    # IDEMPOTENT, because this runs again every time a lane is rebuilt. The
    # block is fenced by its own markers and replaced whole; anything a person
    # wrote around it is left exactly as it was.
    if [ -f "$MEM" ] && grep -q '<!-- DMUX-INBOX-BEGIN -->' "$MEM" 2>/dev/null; then
      tmp="$MEM.dmux-inbox.$$"
      awk -v new="$(guidance "$LANE")" '
        /<!-- DMUX-INBOX-BEGIN -->/ { print new; skip = 1; next }
        /<!-- DMUX-INBOX-END -->/ { skip = 0; next }
        !skip { print }
      ' "$MEM" > "$tmp" && mv "$tmp" "$MEM" || {
        rm -f "$tmp"
        echo "answers-file: could not rewrite $MEM" >&2
        exit 2
      }
      echo "answers-file: refreshed the inbox paragraph in $MEM"
    else
      { [ -s "$MEM" ] && echo ""; guidance "$LANE"; } >> "$MEM" || {
        echo "answers-file: could not write $MEM" >&2
        exit 2
      }
      echo "answers-file: wrote the inbox paragraph into $MEM"
    fi
    exit 0
    ;;
  "" | -*) usage ;;
esac

[ $# -eq 3 ] || usage
LANE="$1"; SLUG="$2"; SRC="$3"

case "$LANE" in
  *[!a-z0-9-]*|"") echo "answers-file: bad lane name '$LANE' (lowercase a-z 0-9 - only)" >&2; exit 2 ;;
esac
case "$SLUG" in
  *[!a-z0-9-]*|"") echo "answers-file: bad slug '$SLUG' (lowercase a-z 0-9 - only)" >&2; exit 2 ;;
esac
[ -r "$SRC" ] || { echo "answers-file: cannot read $SRC" >&2; exit 2; }

# JUDGE BEFORE WRITING. Once the note exists in the tree it has reached his
# inbox, and a refusal afterwards costs him a duplicate he cannot be spared,
# because the convention forbids editing a filed note.
judge "$SRC" || exit $?

ENVELOPE_LANE=$(envelope_lane "$SRC")
case "$ENVELOPE_LANE" in
  *[!a-z0-9-]*|"") echo "Answers-file is refusing because the note lane '$ENVELOPE_LANE' is not a lowercase lane name." >&2; exit 3 ;;
esac
if [ "$LANE" != "$ENVELOPE_LANE" ]; then
  echo "Answers-file is refusing because the note names lane '$ENVELOPE_LANE' but the caller named lane '$LANE'; change the caller lane to '$ENVELOPE_LANE' or the note lane to '$LANE'." >&2
  exit 3
fi

DEST_DIR="$ROOT/$ENVELOPE_LANE"
mkdir -p "$DEST_DIR" || { echo "answers-file: cannot create $DEST_DIR" >&2; exit 2; }
# THE BYTES ARE COMPLETE BEFORE THE NAME EXISTS. The temporary file is in the
# destination directory, then a hard link claims one final name only if it is
# absent. Two filers may race on every candidate and both still survive.
TMP=$(mktemp "$DEST_DIR/.answers-file.XXXXXX") || { echo "Answers-file could not make a temporary file in '$DEST_DIR'." >&2; exit 2; }
cleanup_temp() { [ -z "$TMP" ] || rm -f "$TMP"; }
trap 'cleanup_temp' 0
trap 'exit 2' 1 2 15
cp "$SRC" "$TMP" || { echo "Answers-file could not write a temporary note in '$DEST_DIR'." >&2; exit 2; }

STAMP=$(date -u +%Y%m%dT%H%MZ)
DEST="$DEST_DIR/$STAMP-$SLUG.md"
if ! ln "$TMP" "$DEST" 2>/dev/null; then
  [ -e "$DEST" ] || { echo "Answers-file could not claim '$DEST'." >&2; exit 2; }
  n=2
  DEST="$DEST_DIR/$STAMP-$SLUG-$n.md"
  while ! ln "$TMP" "$DEST" 2>/dev/null; do
    [ -e "$DEST" ] || { echo "Answers-file could not claim '$DEST'." >&2; exit 2; }
    n=$((n + 1))
    if [ "$n" -gt 60 ]; then
      echo "answers-file: 60 notes for $STAMP-$SLUG; refusing." >&2
      exit 2
    fi
    DEST="$DEST_DIR/$STAMP-$SLUG-$n.md"
  done
fi
rm -f "$TMP"
TMP=''
trap - 0 1 2 15
echo "answers-file: filed $DEST"
