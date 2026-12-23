


/** The scheme the images map stores a chosen glyph under. */
export const PRESET_PREFIX = 'preset:';

/** The value the images map holds for a token. */
export function presetValue(token: string): string {
  return `${PRESET_PREFIX}${token}`;
}

/** Is this stored image value a preset token rather than a path or a data URL?
 *  Asked by everything that would otherwise try to READ it as a file. */
export function isPreset(src: string): boolean {
  return src.startsWith(PRESET_PREFIX);
}




/** The token of The Estate's house. Not a roster token: it names a picture, and avatar/glyphSet holds the file. */
export const ESTATE_HOUSE_TOKEN = 'estate-house';

/** The value the images map holds for The Estate's house. */
export const ESTATE_HOUSE_VALUE = `${PRESET_PREFIX}${ESTATE_HOUSE_TOKEN}`;

/** The value his file holds for The Estate today: the castle, the `estate` mark of the ESTATE section. */
export const ESTATE_CASTLE_VALUE = `${PRESET_PREFIX}estate`;

/** The images key of The Estate's tile: the project's own key, `proj:` and its id. */
export const ESTATE_IMAGE_KEY = 'proj:workspacegroup';

/**
 * Is the one time switch to the house due for this images map? True only when The Estate's own key holds exactly
 * the castle. Once the house is stored the answer is false, so asking again changes nothing. PURE. It judges the
 * value alone: whether the file has already been through the switch is the mark `estateHouseDefaulted`, which the
 * start reads first (lib/persist.startPersistence).
 */
export function estateHouseDue(images: Readonly<Record<string, string>>): boolean {
  return Object.prototype.hasOwnProperty.call(images, ESTATE_IMAGE_KEY) && images[ESTATE_IMAGE_KEY] === ESTATE_CASTLE_VALUE;
}




/** The key of estate.json that keeps the chosen glyphs the sweep took out, each under its own images key. */
export const LANE_PRESETS_CLEARED_KEY = 'lanePresetsCleared';

/** The scheme a seat's own entry of the images map is keyed under. */
const SEAT_IMAGE_PREFIX = 'agent:';

/** One read's sweep: the images map to load, and what was taken out of it, or null when nothing was. */
export interface LanePresetSweep {
  images: Record<string, string>;
  cleared: Record<string, string> | null;
}

/**
 * Take every seat's chosen glyph out of an images map. `swept` says the sweep does not run for this read: the file
 * already carries {@link LANE_PRESETS_CLEARED_KEY}, or this is the public edition. Then, and for a map that holds no
 * such value, the map is handed back as it came and `cleared` is null.
 */
export function sweepLanePresets(images: Readonly<Record<string, string>>, swept: boolean): LanePresetSweep {
  const kept: Record<string, string> = {};
  const cleared: Record<string, string> = {};
  let took = false;
  for (const [key, value] of Object.entries(images)) {
    if (!swept && key.startsWith(SEAT_IMAGE_PREFIX) && isPreset(value)) {
      cleared[key] = value;
      took = true;
    } else {
      kept[key] = value;
    }
  }
  return { images: kept, cleared: took ? cleared : null };
}
