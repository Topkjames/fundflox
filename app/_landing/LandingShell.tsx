"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { THEME_STORAGE_KEY } from "../../lib/pilot/themePreference";
import styles from "../landing.module.css";

type Theme = "light" | "dark";
type TextSize = "normal" | "large" | "extra-large";
type SavedPreference = {
  theme?: Theme;
  textSize: TextSize;
  error?: string;
};

const PREFERENCE_EVENT = "fundflox-preference-change";
const DEFAULT_SNAPSHOT = JSON.stringify({ textSize: "normal" });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark";
}

function isTextSize(value: unknown): value is TextSize {
  return value === "normal" || value === "large" || value === "extra-large";
}

function getPreferenceSnapshot(): string {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (!saved) return DEFAULT_SNAPSHOT;
    if (isTheme(saved)) return JSON.stringify({ theme: saved, textSize: "normal" });

    const parsed: unknown = JSON.parse(saved);
    if (!isRecord(parsed)) {
      return JSON.stringify({ textSize: "normal", error: "Your saved display preference could not be read." });
    }

    return JSON.stringify({
      ...(isTheme(parsed.theme) ? { theme: parsed.theme } : {}),
      textSize: isTextSize(parsed.textSize) ? parsed.textSize : "normal",
    });
  } catch {
    return JSON.stringify({ textSize: "normal", error: "Your saved display preference could not be read." });
  }
}

function subscribeToPreference(callback: () => void): () => void {
  window.addEventListener("storage", callback);
  window.addEventListener(PREFERENCE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(PREFERENCE_EVENT, callback);
  };
}

function decodePreferenceSnapshot(snapshot: string): SavedPreference {
  const parsed: unknown = JSON.parse(snapshot);
  if (!isRecord(parsed)) return { textSize: "normal" };
  return {
    ...(isTheme(parsed.theme) ? { theme: parsed.theme } : {}),
    textSize: isTextSize(parsed.textSize) ? parsed.textSize : "normal",
    ...(typeof parsed.error === "string" ? { error: parsed.error } : {}),
  };
}

function savePreference(preference: SavedPreference): boolean {
  try {
    window.localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({
        ...(preference.theme ? { theme: preference.theme } : {}),
        textSize: preference.textSize,
      }),
    );
    window.dispatchEvent(new Event(PREFERENCE_EVENT));
    return true;
  } catch {
    return false;
  }
}

export default function LandingShell({
  children,
  fontClassName,
}: {
  children: ReactNode;
  fontClassName: string;
}) {
  const snapshot = useSyncExternalStore(
    subscribeToPreference,
    getPreferenceSnapshot,
    () => DEFAULT_SNAPSHOT,
  );
  const preference = decodePreferenceSnapshot(snapshot);
  const [writeError, setWriteError] = useState("");

  function toggleLargerText() {
    const textSize = preference.textSize === "normal"
      ? "large"
      : preference.textSize === "large"
        ? "extra-large"
        : "normal";
    const saved = savePreference({ ...preference, textSize });
    setWriteError(saved ? "" : "Your display preference could not be saved.");
  }

  return (
    <div
      className={`${styles.page} ${fontClassName}`}
      data-theme={preference.theme}
      data-text-size={preference.textSize}
    >
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link className={styles.logoLink} href="/" aria-label="FundFlox home">
            <Image
              className={styles.logo}
              src="/fundflox-logo.png"
              alt="FundFlox"
              width={3774}
              height={1043}
              priority
            />
          </Link>
          <div className={styles.headerActions}>
            <button
              className={styles.textToggle}
              type="button"
              onClick={toggleLargerText}
              aria-pressed={preference.textSize !== "normal"}
              aria-label={`Larger text. Current size: ${preference.textSize}.`}
            >
              Larger text
            </button>
            <Link className={styles.headerButton} href="/app">Open FundFlox</Link>
          </div>
        </div>
        {(preference.error || writeError) && (
          <p className={styles.preferenceError} role="status">
            {writeError || preference.error}
          </p>
        )}
      </header>
      {children}
    </div>
  );
}
