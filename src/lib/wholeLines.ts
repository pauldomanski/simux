


/** THE CAPS, read off every real note (tests/inboxLinesMeasureChromium over 8834 notes and 13869 distinct texts, 19 Oct
 *  2026): the largest character count at which every real text that long or shorter lays out in two lines without a
 *  clamp, at the panel's narrowest width (340 points) in its narrowest real row (an important note of 30 Sept, whose
 *  mark and stamp leave the words 190 points). The bold title: 42 ("How should Assistant's WhatsApp be made to hold?", 43,
 *  is the shortest real text that takes three lines). The quiet line: 48 ("Add your account to 1Password over Screen
 *  Sharing", 49). Pinned in real Chromium by tests/inboxLineCapsChromium. */
export const INBOX_LINE_CAPS = { bold: 42, quiet: 48 } as const;
