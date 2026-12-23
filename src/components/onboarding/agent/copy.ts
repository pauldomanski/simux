/* Every string the agent step shows (DESIGN.md S14 and S15, and the recovery
 * catalogue), word for word. A string the design lacked was written for this
 * screen and added to S14 or S15 under "Added in T2.4" in the same commit.
 *
 * A machine is named as the seats screens name it (../seats/copy.ts): "This
 * Mac" or the server's name. */

/* S14. */
export const TITLE = 'Create your first agent';
export const DIALOG_TITLE = 'Create an agent';
export const body = (project: string): string =>
  `An agent is Claude Code or Codex running in its own terminal, in ${project}.`;

export const NAME_LABEL = 'NAME';
export const DEFAULT_NAME = 'Builder';
export const terminalNameLine = (lane: string): string => `Terminal name ${lane}`;
export const ROLE_LABEL = 'WHAT IT DOES';
export const ROLE_PLACEHOLDER = 'Makes changes and runs the checks that matter.';
export const TILE_LABEL = 'Agent glyph';

export const RUNS_WITH = 'RUNS WITH';
export const RUNTIME_CHIP = { claude: 'Claude', codex: 'Codex' } as const;
export const ADD_SEAT_LINK = { claude: 'Add a Claude account', codex: 'Add a Codex account' } as const;

export const MODEL_LABEL = 'MODEL';

export const SEAT_LABEL = 'ACCOUNT';
export const roomLeft = (percent: number): string => `${percent}% left`;
export const NOT_READ = 'not read yet';

export const AUTONOMY_LABEL = 'HOW MUCH IT DOES ON ITS OWN';
export const AUTONOMY_CHOICES = [
  { id: 'ask', label: 'Asks before changing anything', hint: 'You approve each edit and command in its terminal.' },
  { id: 'edits', label: 'Edits files, asks before commands', hint: '' },
  { id: 'auto', label: 'Works without asking', hint: 'Use only in a folder you can restore. It can run any command.' },
] as const;

export const MORE_OPTIONS = 'More options';
export const SUBFOLDER_LABEL = 'SUBFOLDER';
export const SUBFOLDER_PLACEHOLDER = 'Leave empty to work in the whole project';
export const TERMINAL_NAME_LABEL = 'TERMINAL NAME';
export const ADOPT = 'Use an existing terminal session';
export const LAUNCH_LINE_LABEL = 'LAUNCH LINE';
export const INSTRUCTIONS = 'Instructions SIMUX gives this agent';

export const CREATE_AGENT = 'CREATE AGENT';

/* The confirm pane (TrustFolder). */
export const trustTitle = (agent: string, folder: string): string => `Let ${agent} work in ${folder}?`;
export const TRUST_BODY = 'Claude Code will read and change files in this folder. Only continue if you trust what\'s in it.';
export const ALLOW_AND_START = 'ALLOW AND START';

/* Waiting. */
export const READING_SEATS = 'Reading the accounts';
export const CHECKING = 'Checking the name';
export const CREATING = 'Creating the agent';

/* S14 recovery. */
export const nameTaken = (name: string, machine: string): string =>
  `An agent called ${name} already exists on ${machine}.`;
export const OPEN_IT = 'OPEN IT';
export const CHOOSE_ANOTHER_NAME = 'CHOOSE ANOTHER NAME';
export const sessionRunning = (lane: string, machine: string): string =>
  `A terminal session called ${lane} is already running on ${machine}.`;
export const USE_IT = 'USE IT';
export const signInAgain = (seat: string): string => `The account ${seat} needs you to sign in again.`;
export const SIGN_IN = 'SIGN IN';
export const notAnswering = (machine: string): string => `${machine} isn't answering.`;
export const TRY_AGAIN = 'TRY AGAIN';
export const noSession = (lane: string, machine: string): string =>
  `There's no terminal session called ${lane} on ${machine}.`;
export const notStarted = (agent: string, machine: string): string => `SIMUX couldn't start ${agent} on ${machine}.`;
export const NAME_NEEDS_LETTER = 'Use at least one letter or number in the name.';
export const BAD_TERMINAL_NAME = 'A terminal name uses letters, digits, dashes and underscores.';
export const BAD_SUBFOLDER = 'The subfolder must be inside the project folder.';
export const NO_SEAT = 'Add an account first. An agent runs on an account.';
export const ADD_SEAT = 'ADD ACCOUNT';
export const NO_PROJECT = 'Choose a project folder first.';
export const CHOOSE_FOLDER = 'CHOOSE FOLDER';

/* S15. */
export const STARTING = 'Starting';
export const READY = 'Ready';
export const COACH_STARTING = 'Your agent is starting. This takes a few seconds.';
export const didNotStart = (tool: string): string => `${tool} didn't start.`;
export const SHOW_TERMINAL = 'SHOW TERMINAL';
export const needsSignIn = (tool: string): string => `${tool} needs you to sign in again.`;
export const ASKING = 'Your agent is asking something in its terminal.';
export const SHOW_ME = 'SHOW ME';
