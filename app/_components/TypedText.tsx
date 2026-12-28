"use client";

import { useEffect, useState } from "react";

// Replies already typed, so reopening the chat does not type them again.
const finished = new Set<string>();

export default function TypedText({ id, text, onType }: { id: string; text: string; onType: () => void }) {
  const [length, setLength] = useState(() =>
    finished.has(id) || (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      ? text.length
      : 0,
  );

  useEffect(() => {
    if (length >= text.length) {
      finished.add(id);
      return;
    }
    const timer = window.setTimeout(() => {
      setLength((n) => n + 2);
      onType();
    }, 24);
    return () => window.clearTimeout(timer);
  }, [id, text, length, onType]);

  // Screen readers get the whole reply at once; the letters are only visual.
  return (
    <>
      <span aria-hidden="true">{text.slice(0, length)}{length < text.length && <span className="typing-caret" />}</span>
      <span className="visually-hidden">{text}</span>
    </>
  );
}
