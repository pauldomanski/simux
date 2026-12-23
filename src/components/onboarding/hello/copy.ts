/* Every string the hello screens show (DESIGN.md S16, S17 and S18), in the
 * design's exact words. A string the design did not have is added to DESIGN.md
 * in the same commit, under "Added in T2.5". */

/* ---------- S16. Say hello ---------- */

export const SAY_HELLO = 'Send your first message. Try this one, or write your own.';
export const SUGGESTION =
  "Hello. Look around this project and tell me in two sentences what it is. Then send a question to my SIMUX inbox asking whether I'd like a list of first tasks.";
export const SKIP = 'Skip';

export const WORKING = 'Your agent is working. Its answer appears in the terminal, and its question arrives in your inbox.';
export const waitingFor = (elapsed: string): string => `Waiting for the question · ${elapsed}`;

export const APPROVAL = 'Your agent is waiting for you to approve something in its terminal.';
export const SHOW_ME = 'SHOW ME';

export const SLOW = 'No question yet. Your agent may still be working.';
export const KEEP_WAITING = 'KEEP WAITING';
export const REMIND_IT = 'REMIND IT';
export const REMINDER = 'Please send that question to my inbox now.';

/* ---------- S17. The first question in the inbox ---------- */

export const ARRIVED = 'Your agent sent a question. Open your inbox.';
/** What the agent is asked to file, as the design words it. The note itself is
 *  the agent's; these are the words the suggestion asks for. */
export const FIRST_QUESTION = 'Would you like a list of first tasks for this project?';
export const FIRST_OPTIONS = ['Yes, list them', 'Not now'] as const;
export const chooseAnswer = (agent: string): string => `Choose an answer and press Send. It goes straight back to ${agent}.`;
export const sentTo = (agent: string): string => `Sent to ${agent}`;
export const CONTINUE = 'CONTINUE';
export const unreadable = (agent: string): string => `${agent} sent a note, but SIMUX couldn't read it.`;
export const SHOW_DETAILS = 'SHOW DETAILS';
export const QUEUED = "Your answer couldn't be delivered. It's saved and SIMUX keeps trying.";

/* ---------- S18. You're set ---------- */

export const SET_TITLE = "You're set up.";
export const setBody = (agent: string): string => `${agent} keeps working when you close this window.`;
export const setBodyMac = (agent: string): string =>
  `${agent} keeps working when you close this window, while your Mac is awake.`;
export const TIPS = [
  'Add agents from the plus beside your project.',
  "See each account's own limits under Accounts at the top.",
  'Questions and finished work arrive in your inbox.',
  'Add a server so agents keep working while your Mac sleeps.',
] as const;
export const DONE = 'DONE';

/* ---------- Settings, Setup (DESIGN.md S18 and section 7) ---------- */

export const SETUP_HEADING = 'Setup';
export const REPLAY_TOUR = 'Replay the tour';
/** Settings' door to Check setup (ask 3c9f7c), the same screen Help, Check setup opens. */
export const CHECK_SETUP = 'Check setup';
export const ADD_MACHINE = 'Add machine';
export const ADD_SEAT = 'Add account';
