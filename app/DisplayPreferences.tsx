"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import {
  ACCENT_THEMES,
  DISPLAY_PREFERENCES_EVENT,
  DisplayPreferences as DisplayPreferencesState,
  isAccentTheme,
  isDisplayPreferences,
  isTextSize,
  isTheme,
  THEME_STORAGE_KEY,
} from "../lib/pilot/themePreference";

const DEFAULT_PREFERENCES: DisplayPreferencesState = {
  theme: "light",
  textSize: "normal",
  accent: "fundflox",
};

const ACCENT_LABELS = {
  fundflox: "Fundflox",
  ocean: "Ocean",
  violet: "Violet",
} as const;

function applyPreferences(preferences: DisplayPreferencesState): void {
  document.documentElement.dataset.theme = preferences.theme;
  document.documentElement.dataset.textSize = preferences.textSize;
  document.documentElement.dataset.accent = preferences.accent;
}

function readPreferences(raw: string | null): DisplayPreferencesState {
  if (!raw) return DEFAULT_PREFERENCES;
  if (raw === "light" || raw === "dark") {
    return { ...DEFAULT_PREFERENCES, theme: raw };
  }

  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return DEFAULT_PREFERENCES;
  }
  const stored = parsed as Record<string, unknown>;

  return {
    theme: isTheme(stored.theme) ? stored.theme : DEFAULT_PREFERENCES.theme,
    textSize: isTextSize(stored.textSize) ? stored.textSize : DEFAULT_PREFERENCES.textSize,
    accent: isAccentTheme(stored.accent) ? stored.accent : DEFAULT_PREFERENCES.accent,
  };
}

export default function DisplayPreferences() {
  const [initialState] = useState(() => {
    try {
      return {
        preferences: typeof window === "undefined"
          ? DEFAULT_PREFERENCES
          : readPreferences(window.localStorage.getItem(THEME_STORAGE_KEY)),
        error: "",
      };
    } catch (readError) {
      return {
        preferences: DEFAULT_PREFERENCES,
        error: readError instanceof Error ? readError.message : "Display preferences could not be loaded.",
      };
    }
  });
  const [preferences, setPreferences] = useState(initialState.preferences);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(initialState.error);

  useEffect(() => {
    applyPreferences(preferences);
  }, [preferences]);

  useEffect(() => {
    const syncFromApp = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!isDisplayPreferences(detail)) return;
      setPreferences(detail);
      applyPreferences(detail);
    };
    window.addEventListener(DISPLAY_PREFERENCES_EVENT, syncFromApp);
    return () => window.removeEventListener(DISPLAY_PREFERENCES_EVENT, syncFromApp);
  }, []);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  const updatePreferences = (next: DisplayPreferencesState) => {
    setPreferences(next);
    applyPreferences(next);
    window.dispatchEvent(new CustomEvent(DISPLAY_PREFERENCES_EVENT, { detail: next }));

    try {
      const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
      let existing: Record<string, unknown> = {};
      if (raw && raw !== "light" && raw !== "dark") {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          existing = parsed as Record<string, unknown>;
        }
      }
      window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ ...existing, ...next }));
      setError("");
    } catch (writeError) {
      setError(writeError instanceof Error ? writeError.message : "Display preferences could not be saved.");
    }
  };

  return (
    <div className="display-preferences">
      <button
        className="display-preferences-trigger"
        type="button"
        aria-label={open ? "Close display preferences" : "Open display preferences"}
        aria-expanded={open}
        aria-controls="display-preferences-panel"
        title="Display preferences"
        onClick={() => setOpen((current) => !current)}
      >
        <Image src="/fundflox-symbol.png" alt="" width={32} height={32} />
      </button>
      {open && (
        <section
          className="display-preferences-panel"
          id="display-preferences-panel"
          role="dialog"
          aria-labelledby="display-preferences-title"
        >
          <div className="display-preferences-heading">
            <div>
              <span className="eyebrow">MAKE IT YOURS</span>
              <h2 id="display-preferences-title">Display preferences</h2>
            </div>
            <button
              className="display-preferences-close"
              type="button"
              aria-label="Close display preferences"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </div>
          <fieldset className="display-preferences-group">
            <legend>Theme</legend>
            <div className="display-preferences-choices">
              {(["light", "dark"] as const).map((theme) => (
                <button
                  className="display-preferences-choice"
                  type="button"
                  key={theme}
                  aria-pressed={preferences.theme === theme}
                  onClick={() => updatePreferences({ ...preferences, theme })}
                >
                  {theme === "light" ? "☀ Light" : "☾ Dark"}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="display-preferences-group">
            <legend>Text size</legend>
            <div className="display-preferences-choices">
              {(["normal", "large", "extra-large"] as const).map((textSize) => (
                <button
                  className="display-preferences-choice"
                  type="button"
                  key={textSize}
                  aria-pressed={preferences.textSize === textSize}
                  aria-label={`Set text size to ${textSize === "extra-large" ? "extra large" : textSize}`}
                  onClick={() => updatePreferences({ ...preferences, textSize })}
                >
                  <span className="text-size-sample" aria-hidden="true">
                    {textSize === "normal" ? "A" : textSize === "large" ? "A+" : "A++"}
                  </span>
                  {textSize === "extra-large" ? "Extra-large" : textSize}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="display-preferences-group">
            <legend>Accent colour</legend>
            <div className="display-preferences-choices">
              {ACCENT_THEMES.map((accent) => (
                <button
                  className={`display-preferences-choice accent-choice ${accent}`}
                  type="button"
                  key={accent}
                  aria-pressed={preferences.accent === accent}
                  onClick={() => updatePreferences({ ...preferences, accent })}
                >
                  <span className="accent-swatch" aria-hidden="true" />
                  {ACCENT_LABELS[accent]}
                </button>
              ))}
            </div>
          </fieldset>
          {error && <p className="display-preferences-error" role="status">{error}</p>}
          <button
            className="display-preferences-reset"
            type="button"
            onClick={() => updatePreferences(DEFAULT_PREFERENCES)}
          >
            Reset appearance
          </button>
        </section>
      )}
    </div>
  );
}
