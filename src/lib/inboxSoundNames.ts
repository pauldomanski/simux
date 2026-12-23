


export type InboxSoundName = 'clay' | 'wood' | 'glass' | 'felt';

/** In the order Settings draws them. */
export const INBOX_SOUND_NAMES: readonly InboxSoundName[] = ['clay', 'wood', 'glass', 'felt'];

export const DEFAULT_INBOX_SOUND: InboxSoundName = 'clay';

/** A stored or typed value to a known name; anything else is clay, as the core does. */
export function inboxSoundName(value: unknown): InboxSoundName {
  return INBOX_SOUND_NAMES.find((name) => name === value) ?? DEFAULT_INBOX_SOUND;
}
