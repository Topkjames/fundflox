"use client";

import { useEffect, useRef, useState } from "react";
import { VOICE_NOTES_EVENT } from "./VoiceRecordButton";

export interface VoiceNoteClip {
  id: string;
  recordedAt: string; // ISO string
  date: string; // YYYY-MM-DD
  audioDataUrl?: string;
  memoText?: string;
}

export interface VoiceNoteFolder {
  id: string;
  title: string;
  clips: VoiceNoteClip[];
}

interface VoiceNotesPanelProps {
  userId: string;
  onWaitingCountChange: (count: number) => void;
  onEnterSaleFromNote: (date: string, noteHint: string, folderId: string) => void;
}

export function readWaitingVoiceNotesCount(userId: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const saved = window.localStorage.getItem(`fundflox.voiceNotes.v1.${userId}`);
    if (!saved) return 0;
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

export default function VoiceNotesPanel({
  userId,
  onWaitingCountChange,
  onEnterSaleFromNote,
}: VoiceNotesPanelProps) {
  const storageKey = `fundflox.voiceNotes.v1.${userId}`;
  const [folders, setFolders] = useState<VoiceNoteFolder[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed as VoiceNoteFolder[];
      }
    } catch {
      // ignore
    }
    return [];
  });

  // Show notes saved by the floating record button.
  useEffect(() => {
    const reload = () => setFolders(JSON.parse(window.localStorage.getItem(storageKey) ?? "[]"));
    window.addEventListener(VOICE_NOTES_EVENT, reload);
    return () => window.removeEventListener(VOICE_NOTES_EVENT, reload);
  }, [storageKey]);

  const [recordingForFolderId, setRecordingForFolderId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [micError, setMicError] = useState("");
  const [quickMemo, setQuickMemo] = useState("");
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(folders));
    } catch {
      // ignore quota error
    }
    onWaitingCountChange(folders.length);
  }, [storageKey, folders, onWaitingCountChange]);

  function addClipToFolders(clip: VoiceNoteClip, targetFolderId: string | null) {
    if (targetFolderId) {
      setFolders((prev) =>
        prev.map((f) =>
          f.id === targetFolderId ? { ...f, clips: [...f.clips, clip] } : f,
        ),
      );
      return;
    }

    const folder: VoiceNoteFolder = {
      id: `vf_${Date.now()}`,
      title: clip.memoText || `Voice note · ${clip.recordedAt.slice(11, 16)}`,
      clips: [clip],
    };
    setFolders((prev) => [folder, ...prev]);
  }

  async function toggleRecording(folderId: string | null = null) {
    setMicError("");
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicError("Microphone recording is unavailable in this browser. Use the quick note box below.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      setRecordingForFolderId(folderId);

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const reader = new FileReader();
        reader.onloadend = () => {
          const now = new Date();
          const clip: VoiceNoteClip = {
            id: `vc_${Date.now()}`,
            recordedAt: now.toISOString(),
            date: now.toISOString().slice(0, 10),
            audioDataUrl: typeof reader.result === "string" ? reader.result : undefined,
          };
          addClipToFolders(clip, folderId);
          setRecordingForFolderId(null);
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setMicError("Could not access microphone. You can still save a quick busy-moment note below.");
    }
  }

  function handleSaveQuickMemo(folderId: string | null = null) {
    if (!quickMemo.trim()) return;
    const now = new Date();
    addClipToFolders(
      {
        id: `vc_${Date.now()}`,
        recordedAt: now.toISOString(),
        date: now.toISOString().slice(0, 10),
        memoText: quickMemo.trim(),
      },
      folderId,
    );
    setQuickMemo("");
  }

  return (
    <div style={{ display: "grid", gap: "16px" }}>
      <div className="notice notice-warning" role="status">
        Notes are saved on the phone and work without internet. Clearing browser data could delete notes not yet entered.
      </div>

      <section className="panel" style={{ display: "grid", gap: "14px", justifyItems: "start" }}>
        <div>
          <span className="eyebrow">BUSY MOMENTS · {folders.length} VOICE NOTES WAITING</span>
          <h2>Tap once to record, tap again to stop</h2>
        </div>

        <button
          type="button"
          className={`button ${isRecording ? "button-danger" : "button-primary"}`}
          style={{ minHeight: "64px", padding: "0 28px", fontSize: "1rem", borderRadius: "999px" }}
          onClick={() => void toggleRecording(null)}
        >
          {isRecording
            ? `■ Stop recording${recordingForFolderId ? " (follow-up)" : ""}`
            : "● Record voice note"}
        </button>

        {micError && <p className="form-error">{micError}</p>}

        <div style={{ display: "flex", gap: "8px", width: "100%", flexWrap: "wrap" }}>
          <input
            style={{ flex: 1, minWidth: "200px", padding: "0 12px", borderRadius: "8px", border: "1px solid var(--line)" }}
            placeholder='Quick memo fallback (e.g. "Scanning 50 pages, paid ₦3,000, balance ₦2,000")'
            value={quickMemo}
            onChange={(e) => setQuickMemo(e.target.value)}
          />
          <button
            type="button"
            className="button button-outline"
            onClick={() => handleSaveQuickMemo(null)}
          >
            Save note
          </button>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">JOB FOLDERS</span>
            <h2>Waiting notes ({folders.length})</h2>
          </div>
        </div>

        {folders.length === 0 ? (
          <p className="muted">No voice notes waiting. Record a note when the shop is busy.</p>
        ) : (
          <div className="transaction-list" style={{ marginTop: "12px" }}>
            {folders.map((folder) => {
              const firstClip = folder.clips[0];
              return (
                <div className="transaction-row" key={folder.id} style={{ alignItems: "flex-start" }}>
                  <div className="transaction-main">
                    <div>
                      <strong>{folder.title}</strong>
                      <span className="type-pill allocation">
                        {folder.clips.length} clip{folder.clips.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    <p>Recorded {firstClip?.date} · {firstClip?.recordedAt.slice(11, 16)}</p>
                    <div style={{ display: "grid", gap: "6px", marginTop: "8px" }}>
                      {folder.clips.map((clip) => (
                        <div key={clip.id}>
                          {clip.audioDataUrl && (
                            <audio controls src={clip.audioDataUrl} style={{ maxWidth: "100%" }} />
                          )}
                          {clip.memoText && <p className="muted">{clip.memoText}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="button button-primary"
                      onClick={() =>
                        onEnterSaleFromNote(
                          firstClip?.date ?? new Date().toISOString().slice(0, 10),
                          folder.title,
                          folder.id,
                        )
                      }
                    >
                      Enter sale
                    </button>
                    <button
                      type="button"
                      className="button button-outline"
                      onClick={() => void toggleRecording(folder.id)}
                    >
                      + Follow-up
                    </button>
                    <button
                      type="button"
                      className="text-button button-delete"
                      onClick={() => setDeleteTargetId(folder.id)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {deleteTargetId && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-note-title">
          <div className="entry-modal">
            <div className="modal-heading">
              <div>
                <span className="eyebrow">CONFIRM DELETE</span>
                <h2 id="delete-note-title">Delete this voice note folder?</h2>
              </div>
              <button
                type="button"
                className="close-button"
                aria-label="Close"
                onClick={() => setDeleteTargetId(null)}
              >
                ×
              </button>
            </div>
            <p className="muted">Make sure the sale has been saved before deleting this recording.</p>
            <div className="modal-actions">
              <button type="button" className="button button-light" onClick={() => setDeleteTargetId(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => {
                  setFolders((prev) => prev.filter((f) => f.id !== deleteTargetId));
                  setDeleteTargetId(null);
                }}
              >
                Delete recording
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
