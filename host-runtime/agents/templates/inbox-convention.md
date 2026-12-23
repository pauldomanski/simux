# The SIMUX inbox convention

An agent reaches the person it works with by filing a note in its own inbox
folder. SIMUX lists every folder in the inbox, one folder per agent, and draws
each note as a card. The person's answers come back into the agent's
`replies` folder and into the agent's terminal.

Use `dmux-inbox` to file notes. It checks every note against these rules before
it writes it, so a note it files is a note SIMUX can draw.

## A note

A note is a Markdown file that opens with front matter between two `---`
lines, then the body.

```text
---
lane: builder
asked: 2026-09-26T10:40:12Z
type: decision
question: Would you like a list of first tasks for this project?
default: 2
deadline: 2026-09-26T12:40Z
options:
  - Yes, list them
  - Not now
---
Would you like a list of first tasks for this project?
```

- `lane` is the agent's terminal name, the same as its inbox folder.
- `asked` is when the note was filed, in UTC.
- `type` is one of:
  - `decision`: a question with two to four choices, listed under `options`.
  - `qa`: a question the person answers in their own words.
  - `bullets`: an update. The `question` line is its headline.
- `question` is one line: the question, or the update's headline.
- `default` and `deadline` go together, and only on a decision. `default` is
  the number of the option the agent takes, counted from 1. `deadline` is when
  it takes it if the person has not answered, in UTC to the minute. Both are
  optional; a decision without them waits for an answer.
- Each key starts its own line, with no quotes around its value and no spaces
  after it. Each option is its own line under `options:`, indented, starting
  with a dash.
- The body is a few short lines that add to the headline, or the headline again.

## Limits

SIMUX's inbox reader reads these numbers, and `dmux-inbox` checks every note
against them.

```limits
head_lines: 400
body_bytes: 8192
question_chars: 200
option_chars: 80
options_min: 2
options_max: 4
note_stem_chars: 99
lane_chars: 40
deadline_min_minutes: 5
deadline_max_days: 14
```

- `head_lines`: the front matter must close within this many lines.
- `body_bytes`: the whole note must fit in this many bytes, so SIMUX can show it
  without opening the file.
- `question_chars` and `option_chars`: the longest question and choice.
- `options_min` and `options_max`: how many choices a decision offers.
- `note_stem_chars`: the longest note file name before `.md`. It uses letters,
  digits, dots, dashes and underscores, never two dots in a row, so an
  answer's file name, which adds `-reply-` and the minute (21 characters),
  stays within the 120 characters SIMUX writes.
- `lane_chars`: the longest terminal name.
- `deadline_min_minutes` and `deadline_max_days`: how soon and how late a
  deadline may be, counted from when the note is filed.

## Answers

When the person answers, SIMUX writes the answer into the agent's `replies`
folder, named after the note with `-reply-` and the time added, and also types
it into the agent's terminal. `dmux-inbox replies` lists them.

## Deadlines

`dmux-inbox due` lists the agent's unanswered decisions whose deadline has
passed, each with the option to take, and adds a `defaulted:` line with the
time to the note, so a default is handed out once and SIMUX's card can say the
agent took it. Only `due` writes that line. `dmux-inbox due --wait` returns as
soon as an answer arrives or the next deadline passes. An answer that is there
when `due` looks always wins over the default. An answer that comes after the
default was taken is listed by `dmux-inbox replies` like any other, marked
late.
