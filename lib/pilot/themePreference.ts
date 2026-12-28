export const THEME_STORAGE_KEY = "fundflox.pilot.theme.v1";
export const DISPLAY_PREFERENCES_EVENT = "fundflox:display-preferences";

export const ACCENT_THEMES = ["fundflox", "ocean", "violet"] as const;

export type Theme = "light" | "dark";
export type TextSize = "small" | "normal" | "large" | "extra-large";
export type AccentTheme = (typeof ACCENT_THEMES)[number];

export interface DisplayPreferences {
  theme: Theme;
  textSize: TextSize;
  accent: AccentTheme;
}

export function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark";
}

export function isTextSize(value: unknown): value is TextSize {
  return value === "small" || value === "normal" || value === "large" || value === "extra-large";
}

export function isAccentTheme(value: unknown): value is AccentTheme {
  return ACCENT_THEMES.some((theme) => theme === value);
}

export function isDisplayPreferences(value: unknown): value is DisplayPreferences {
  return (
    typeof value === "object" &&
    value !== null &&
    isTheme((value as Record<string, unknown>).theme) &&
    isTextSize((value as Record<string, unknown>).textSize) &&
    isAccentTheme((value as Record<string, unknown>).accent)
  );
}
