


export const THEMES = [
  { id: 'ink', name: 'Ink', idea: 'Near black, bone words, clay and gold.', dark: true },
  { id: 'office', name: 'Office white', idea: 'A clean white page with dark words and hairline edges.', dark: false },
  { id: 'paper', name: 'Warm paper', idea: 'Warm cream with deep clay and amber marks.', dark: false },
  { id: 'grey', name: 'Warm grey', idea: 'Calm stone grey with less glare.', dark: false },
  { id: 'night', name: 'Night blue', idea: 'Deep night blue with a sky blue ring.', dark: true },
  { id: 'day', name: 'Day blue', idea: 'Pale blue grey with a deep sea blue ring.', dark: false },
  { id: 'forest', name: 'Forest', idea: 'Deep forest green with a fresh leaf ring.', dark: true },
  { id: 'sand', name: 'Sand', idea: 'Warm sand with terracotta and gold.', dark: false },
] as const;

export type ThemeId = typeof THEMES[number]['id'];

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}

export function themeOf(id: ThemeId): typeof THEMES[number] {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}

export interface ThemePreferences {
  themeId: ThemeId;
  matchMac: boolean;
  dayTheme: ThemeId;
  nightTheme: ThemeId;
  macDark: boolean;
}

/** The manual choice survives while the Mac chooses between Day and Night. */
export function selectedTheme(s: ThemePreferences): ThemeId {
  return s.matchMac ? (s.macDark ? s.nightTheme : s.dayTheme) : s.themeId;
}
