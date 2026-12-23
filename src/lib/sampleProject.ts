/* THE SAMPLE PROJECT A NEWCOMER CAN TRY FIRST (ask 3c9f7c, 26 Oct 2026, the second of the three new customer builds).
 *
 * The public edition's first screen offers "Try a sample project first" beside the real start. It opens one made up
 * project, The Bakery, with its six lanes and what each has said, so a stranger can look around and type to a lane
 * before connecting any account. Nothing in it runs: a typed message gets one of the canned replies below, never a real
 * agent, and nothing here reads or writes a folder, the estate's store or the network.
 *
 * WHERE THE WORDS COME FROM. The Bakery's lanes and chats are the public website demo's (the showcase's film set, its
 * Bakery project and history, showcase-demo-20261026), every name invented and plain; the replies are the demo's own
 * five, word for word, so the sample and the demo say the same thing. Each answer's link to a page of the demo is left
 * out, since the sample has no pages, and the lane still at work in the demo is left out, since nothing here works.
 *
 * Data only: this file imports nothing, so the sample can never reach the app's core. */

/** The band across the sample's top, and its one button. */
export const SAMPLE_BAND = 'Sample project. Nothing here runs.';
export const SAMPLE_LEAVE = 'Set up SIMUX for real';

/** The choice on the first screen, beside the real start. */
export const SAMPLE_TRY = 'Try a sample project first';

/** The one step a lane shows while it reads a typed message, before its reply. */
export const SAMPLE_READING = 'Reading your message';

/** How long the reading step stands before the reply, in milliseconds. */
export const SAMPLE_READ_MS = 900;

/** A lane's reply to anything typed to it, in turn, so two messages in a row never get the same words. */
export const SAMPLE_REPLIES: readonly string[] = [
  'In the real app, this lane would start on that now. This demo only shows how it would look.',
  'This is a demo, so nothing runs here. In the real app, I would work on that and send a note to your inbox when it is done.',
  'Got it. In SIMUX I would take it from here and come back to you only if I need you. Here it is a demo, so nothing happens.',
  'This demo does no real work. In the real app, your words reach me just like this, and I start at once.',
  'Noted. This is a demo, but in SIMUX this lane would pick that up now, and anything it needs from you would wait in your inbox.',
];

/** The reply to the `n`th message typed in the sample (0 based). */
export function sampleReply(n: number): string {
  const count = SAMPLE_REPLIES.length;
  const i = ((Math.trunc(n) % count) + count) % count;
  return SAMPLE_REPLIES[i]!;
}

/** One finished exchange: what was asked, the steps the lane showed, and its answer (a lead line, then any bullets). */
export interface SampleExchange {
  ask: string;
  steps: readonly string[];
  answer: string;
}

/** One lane of the sample: its name, its line, the set glyph its row wears, and its chat. */
export interface SampleLane {
  id: string;
  name: string;
  title: string;
  glyph: string;
  history: readonly SampleExchange[];
}

const x = (ask: string, steps: string[], answer: string): SampleExchange => ({ ask, steps, answer });
const list = (lead: string, ...bullets: string[]): string => `${lead}\n\n${bullets.map((b) => `- ${b}`).join('\n')}`;

export const SAMPLE_PROJECT_NAME = 'The Bakery';

/** The six lanes, the Lead first, which is where the sample opens. */
export const SAMPLE_LANES: readonly SampleLane[] = [
  {
    id: 'bakery-lead', name: 'Lead', title: 'Leads the bakery and its shop', glyph: 'face-lead',
    history: [
      x('Where does the bakery stand this week?', ['Reading the bakery lanes’ notes'],
        list('Sales are up and the counter is full.', 'One open question: opening on Sundays.')),
      x('What would you do?', ['Weighing both options'],
        'Open on Sundays from 8:00 to 13:00. The street is busy then, and Saturday’s queue says people want more.'),
    ],
  },
  {
    id: 'bakery-orders', name: 'Orders', title: 'Takes and tracks every order', glyph: 'face-hands',
    history: [
      x('How many orders came in this morning?', ['Reading the order book'],
        list('Thirty one orders came in by half past five.', 'Six are birthday cakes for the weekend.', 'Every one is confirmed.')),
      x('Bake ten more sourdough on Saturday.', ['Updating Saturday’s bake list'], 'Done. Saturday’s list has forty sourdough loaves now.'),
    ],
  },
  {
    id: 'bakery-web', name: 'Website', title: 'Builds and keeps the website', glyph: 'face-web',
    history: [
      x('Make the menu page for the spring menu.', ['Reading the spring menu', 'Laying out the page', 'Checking it on a phone'],
        list('The menu page is up on the test site.', 'Each bake has its price and the days it is on the counter.')),
      x('Put the opening hours near the top.', ['Moving the hours up'], 'The opening hours sit just under the welcome now.'),
    ],
  },
  {
    id: 'bakery-social', name: 'Social', title: 'Posts pictures and replies to people', glyph: 'face-scout',
    history: [
      x('Make three posters for the spring menu.', ['Reading the spring menu', 'Drawing the first poster'],
        'The first poster is done. Two more are on the way.'),
    ],
  },
  {
    id: 'bakery-suppliers', name: 'Suppliers', title: 'Orders flour, butter and boxes', glyph: 'face-sales',
    history: [
      x('Order flour and butter for next week.', ['Checking the store room', 'Placing the order'],
        list('The order is in: twenty bags of flour and twelve blocks of butter.', 'It arrives on Monday before seven.')),
      x('And boxes?', ['Counting the boxes'], 'There are enough boxes for two weeks. I order more next Monday.'),
    ],
  },
  {
    id: 'bakery-books', name: 'Bookkeeping', title: 'Keeps the books and the cash', glyph: 'face-finance',
    history: [
      x('What came in and went out this week?', ['Reading the till and the card slips', 'Adding them up'],
        list('More came in than went out this week.', 'The largest cost was flour, as usual.', 'No bill is overdue.')),
      x('Cost the spring menu for me.', ['Reading the eight recipes', 'Pricing every ingredient'],
        'The spring menu is costed. Butter is the largest share of every bake.'),
    ],
  },
];

/** An answer as the sample draws it: its paragraphs, and the bullets of a list where a paragraph is one. */
export type AnswerBlock = { kind: 'para'; text: string } | { kind: 'list'; items: string[] };

export function answerBlocks(answer: string): AnswerBlock[] {
  return answer.split(/\n{2,}/).map((chunk) => chunk.trim()).filter(Boolean).map((chunk): AnswerBlock => {
    const lines = chunk.split('\n');
    if (lines.every((line) => line.startsWith('- '))) return { kind: 'list', items: lines.map((line) => line.slice(2)) };
    return { kind: 'para', text: chunk };
  });
}
