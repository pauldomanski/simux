/**
 * THE ESTATE'S PER LANE CONFIG DIRECTORY, as far as DMUX has to know about it.
 *
 * THE CONTRACT, in the system steward's own words (2026-08-25 09:05Z): "A lane
 * has moved if and only if the directory ~/.dmux/state/lane-config-dirs/<lane>
 * exists (lane-boot exports HEADROOM_LANE_CONFIG_DIR and headroom sets
 * CLAUDE_CONFIG_DIR only when it does). Its transcripts live at that
 * directory/projects/<slug>/<session>.jsonl, same slug rule as a seat home.
 * Every moved lane's agent also carries both variables in its environment, and
 * CLAUDE_SECURESTORAGE_CONFIG_DIR names the seat home it spends. So: check the
 * lane dir first, fall back to the seat home."
 *
 * A MISSING LANE DIRECTORY IS A READING RATHER THAN A FAULT. The first lane
 * directories appeared on 2026-08-25 (twite's by that afternoon, sales's by
 * 18:10Z that evening), and for a lane that has not moved every reader here
 * has to answer "then the seat home is the whole truth" without a refusal, a
 * plaque or a dark meter. That is why the ladder below is a ladder and not a
 * switch: the lane rung is TRIED, and its absence costs one read and nothing
 * else.
 *
 * NOTHING HERE CREATES ANYTHING. A directory this app made would be DMUX
 * declaring a migration the estate has not made, and the estate's own
 * `lane-boot` is the only thing that may seed one.
 *
 * AND NOTHING HERE WRITES A LANE'S settings.json EITHER, which a round of this
 * work built before the measurement was understood. The CLI's own press, typed
 * or on the picker's ladder, writes `modelSettings.<model>.effortLevel` under
 * whatever CLAUDE_CONFIG_DIR it is running with, so on a moved lane the CLI
 * already writes the lane directory's settings file itself. A DMUX writer over
 * that same file, setting the older top level `effortLevel` the seat files and
 * headroom carry, would be a second writer over one settings file writing a
 * different key, which is how a settings file gets torn. This module reads
 * where a lane keeps its things; it does not write there.
 */

/** Where a moved lane keeps its own config directory, as the far side's own
 *  shell spells it. The leading `~/` is expanded by the HOST, which is the only
 *  machine that knows what its home is (`dmux_pty::remote_path` sends that one
 *  prefix outside the quotes for exactly this reason). */
export const LANE_CONFIG_DIR_ROOT = '~/.dmux/state/lane-config-dirs';



export const EFFORT_SAVED_TIP = 'This level is saved. The lane comes back on it next '
  + 'time, and so does any lane that shares its settings.';

/** One moved lane's config directory. The lane is the ESTATE lane, which is the
 *  tmux session name and column one of the steward's map, and is NOT always the
 *  DMUX agent id or the workspace: `web` and `twite` are one lane said two
 *  ways. Blank in, blank out, because a path built on a missing name would be
 *  read as a real directory by everything downstream. */
export function laneConfigDir(lane: string): string {
  const name = lane.trim();
  if (!name || !/^[A-Za-z0-9_-]+$/.test(name)) return '';
  return `${LANE_CONFIG_DIR_ROOT}/${name}`;
}
