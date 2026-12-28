"use client";

import { useEffect, useRef, useState } from "react";

export const VOICE_NOTES_EVENT = "fundflox:voice-notes";

function saveNote(userId: string, audioDataUrl: string) {
  const key = `fundflox.voiceNotes.v1.${userId}`;
  const folders = JSON.parse(window.localStorage.getItem(key) ?? "[]");
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const clip = {
    id: `vc_${now.getTime()}`,
    recordedAt: now.toISOString(),
    date: `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`,
    audioDataUrl,
  };
  const folder = { id: `vf_${now.getTime()}`, title: `Voice note · ${two(now.getHours())}:${two(now.getMinutes())}`, clips: [clip] };
  window.localStorage.setItem(key, JSON.stringify([folder, ...folders]));
  window.dispatchEvent(new Event(VOICE_NOTES_EVENT));
}

const MicIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);

export default function VoiceRecordButton({ userId }: { userId: string }) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [message, setMessage] = useState("");
  const [unsaved, setUnsaved] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const starting = useRef(false);
  const keep = useRef(false);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  // Release the microphone if the page is left while recording.
  useEffect(() => () => recorder.current?.stream.getTracks().forEach((t) => t.stop()), []);

  async function start() {
    if (starting.current || recording) return;
    starting.current = true;
    setMessage("");
    setUnsaved("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const next = new MediaRecorder(stream);
      next.ondataavailable = (e) => chunks.push(e.data);
      next.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (!keep.current) return;
        const reader = new FileReader();
        reader.onload = () => {
          const audio = String(reader.result);
          try {
            saveNote(userId, audio);
            setMessage("Voice note saved");
          } catch {
            setUnsaved(audio);
            setMessage("Storage is full, so this note was not saved.");
          }
        };
        reader.readAsDataURL(new Blob(chunks, { type: next.mimeType }));
      };
      recorder.current = next;
      next.start();
      setSeconds(0);
      setRecording(true);
    } catch {
      setMessage("Allow microphone access to record.");
    } finally {
      starting.current = false;
    }
  }

  function stop(save: boolean) {
    keep.current = save;
    recorder.current?.stop();
    setRecording(false);
    if (!save) setMessage("Recording discarded");
  }

  return (
    <div className="voice-fab">
      {message && !recording && (
        <p className="voice-fab-note" role="status">
          {message} {unsaved && <a href={unsaved} download="fundflox-voice-note">Download it</a>}
        </p>
      )}
      {recording ? (
        <div className="voice-fab-bar">
          <button type="button" className="button button-danger" onClick={() => stop(false)}>Discard</button>
          <span role="timer">● {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
          <button type="button" className="button button-primary" onClick={() => stop(true)}>Save</button>
        </div>
      ) : (
        <button type="button" className="voice-fab-button" onClick={start} aria-label="Record voice note" title="Record voice note">
          <MicIcon />
        </button>
      )}
    </div>
  );
}
