/* Every string the project step shows (DESIGN.md S13 and the recovery
 * catalogue), word for word. A string the design lacked was written for this
 * screen and added to S13 under "Added in T2.3" in the same commit.
 *
 * A machine is named as the seats screens name it (../seats/copy.ts): `name` is
 * "This Mac" or the server's name. */

export const TITLE = 'Choose a project folder';
export const BODY = 'Your agent works inside this folder. Choose a project you already have, or start a new one.';

/* This Mac. */
export const CHOOSE_FOLDER = 'CHOOSE FOLDER';
export const NEW_FOLDER = 'NEW FOLDER';
export const NEW_FOLDER_LABEL = 'FOLDER NAME';
export const NEW_FOLDER_PLACEHOLDER = 'my-app';
/** Where NEW FOLDER makes the folder. */
export const NEW_FOLDER_ROOT = '~/Projects';
export const RECENT_LABEL = 'Recent folders';
export const newFolderTaken = (path: string): string => `${path} already exists. Choose another name.`;

/* A server. */
export const serverFolderLabel = (machine: string): string => `FOLDER ON ${machine}`;
export const SERVER_PLACEHOLDER = '~/projects/my-app';
export const CHECK = 'CHECK';
export const FOUND = 'Found.';
export const foundRepository = (branch: string): string => `Found. A Git repository on ${branch}.`;
export const MISSING = 'There\'s no folder here yet.';
export const CREATE_IT = 'CREATE IT';
export const CREATED = 'Created.';
export const MORE_OPTIONS = 'More options';
export const CLONE = 'Clone a Git repository';
export const CLONE_LABEL = 'URL';
export const CLONE_PLACEHOLDER = 'https://github.com/you/my-app.git';
export const CLONE_NOTE = 'For a private repository, set up Git access on the server first.';

/* After a folder is chosen. */
export const NAME_LABEL = 'NAME';
export const TILE_LABEL = 'Project glyph';
export const repositoryOn = (branch: string): string => `A Git repository on ${branch}.`;
export const START_GIT = 'Start a Git repository here, so you can undo an agent\'s changes.';
export const CREATE_PROJECT = 'CREATE PROJECT';

/* The machine. */
export const MACHINE_LABEL = 'MACHINE';
export const NO_MACHINE = 'Add a machine first. A project is a folder on a machine.';
export const ADD_MACHINE = 'ADD MACHINE';

/* Waiting. */
export const CHECKING = 'Checking the folder';
export const MAKING = 'Making the folder';
export const CLONING = 'Cloning the repository';
export const CREATING = 'Creating the project';

/* Recovery. */
export const PRIVACY_LINE = 'macOS will ask whether SIMUX and your agent can use this folder. Choose Allow.';
export const blocked = (folder: string): string => `macOS blocked access to ${folder}.`;
export const OPEN_PRIVACY = 'OPEN PRIVACY SETTINGS';
export const nameTaken = (name: string): string => `You already have a project called ${name}.`;
export const OPEN_IT = 'OPEN IT';
export const NAME_NEEDS_LETTER = 'Use at least one letter or number in the name.';
export const folderTaken = (owner: string): string => `This folder already belongs to ${owner}.`;
export const notChecked = (folder: string, machine: string): string => `SIMUX couldn't check ${folder} on ${machine}.`;
export const notMade = (folder: string, machine: string): string => `SIMUX couldn't make ${folder} on ${machine}.`;
export const notCloned = (folder: string): string => `SIMUX couldn't clone the repository into ${folder}.`;
export const noGit = (folder: string): string => `SIMUX couldn't start a Git repository in ${folder}.`;
export const TRY_AGAIN = 'TRY AGAIN';
