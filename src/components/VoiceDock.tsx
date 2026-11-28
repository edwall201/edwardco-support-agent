"use client";

import type { useRealtimeVoice, VoiceStatus } from "@/hooks/useRealtimeVoice";
import { HandIcon, MicIcon, MicOffIcon, PhoneOffIcon } from "./icons";
import { Waveform } from "./Waveform";

const STATUS: Record<VoiceStatus, { text: string; tone: string }> = {
  idle: { text: "Voice call is off", tone: "text-[var(--muted)]" },
  connecting: { text: "Connecting", tone: "text-[var(--muted)]" },
  listening: { text: "Listening", tone: "text-[var(--ok-ink)]" },
  user_speaking: { text: "You're speaking", tone: "text-[var(--ink)]" },
  thinking: { text: "Thinking", tone: "text-[var(--accent-ink)]" },
  tool: { text: "Checking your account", tone: "text-[var(--accent-ink)]" },
  speaking: { text: "Eddie is speaking. Talk to interrupt.", tone: "text-[var(--accent-ink)]" },
  error: { text: "Voice is unavailable", tone: "text-[var(--danger-ink)]" },
};

export function VoiceDock({ voice }: { voice: ReturnType<typeof useRealtimeVoice> }) {
  const live = !["idle", "error", "connecting"].includes(voice.status);
  const s = STATUS[voice.status];
  return (
    <div className="px-4 pb-1 pt-4">
      <div className="flex items-center justify-between gap-3 text-[14px]">
        <span className={`flex items-center gap-2.5 font-medium ${s.tone}`} role="status">
          {live && <span className={`live-dot ${voice.status === "speaking" ? "text-[var(--accent)]" : "text-[var(--ok)]"}`} />}
          {voice.status === "connecting" && <span className="spinner" />}
          {s.text}
        </span>
        {voice.lastLatencyMs !== null && live && (
          <span className="font-[family-name:var(--font-code)] text-[13px] tabular-nums text-[var(--muted)]" title="From the end of your speech to Eddie's first audio">
            {voice.lastLatencyMs} ms to reply
          </span>
        )}
      </div>

      <div className="my-4">
        <Waveform mic={voice.micAnalyser} out={voice.outAnalyser} active={live} />
      </div>

      {voice.error && <div className="mb-4 rounded-[var(--r-sm)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-[14px] text-[var(--danger-ink)]">{voice.error}</div>}

      <div className="flex flex-wrap items-center justify-center gap-3">
        {!live ? (
          <button onClick={voice.connect} disabled={voice.status === "connecting"} className="btn btn--primary">
            <MicIcon /> {voice.status === "connecting" ? "Connecting" : "Start a voice call"}
          </button>
        ) : (
          <>
            <button onClick={voice.toggleMute} aria-label={voice.muted ? "Unmute microphone" : "Mute microphone"} aria-pressed={voice.muted} className={`btn btn--secondary btn--icon ${voice.muted ? "is-on" : ""}`}>
              {voice.muted ? <MicOffIcon /> : <MicIcon />}
            </button>
            <button onClick={voice.interrupt} disabled={voice.status !== "speaking" && voice.status !== "thinking"} className="btn btn--secondary">
              <HandIcon /> Interrupt Eddie
            </button>
            <button onClick={voice.disconnect} className="btn btn--danger">
              <PhoneOffIcon /> End the call
            </button>
          </>
        )}
      </div>
    </div>
  );
}
