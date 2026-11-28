"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { newId, upsertStep } from "@/lib/client/ui-types";
import { Tracer } from "@/lib/trace";
import type { Step, StoredMessage } from "@/lib/types";
import type { SupportAgent } from "./useSupportAgent";

export type VoiceStatus = "idle" | "connecting" | "listening" | "user_speaking" | "thinking" | "speaking" | "tool" | "error";

const TOOL_LABELS: Record<string, string> = {
  verify_identity: "Verifying identity",
  get_subscription: "Checking subscription tier",
  get_contract_status: "Checking contract status",
  search_policies: "Searching support policies",
  execute_action: "Executing account action",
  escalate_to_human: "Escalating to a human specialist",
};

interface RealtimeUsage {
  input_tokens?: number;
  output_tokens?: number;
  input_token_details?: { text_tokens?: number; audio_tokens?: number; cached_tokens?: number };
  output_token_details?: { text_tokens?: number; audio_tokens?: number };
}
interface OutputItem {
  type: string;
  name?: string;
  call_id?: string;
  arguments?: string;
}

/**
 * OpenAI Realtime over WebRTC.
 * - Barge-in: semantic VAD with interrupt_response=true; on speech_started while
 *   Eddie is talking we mark the reply "interrupted" and the server truncates audio.
 *   A manual Interrupt button sends response.cancel + output_audio_buffer.clear.
 * - Tool calls are executed server-side (/api/tools) against the same session state as chat.
 * - Transcripts are persisted to session memory so chat continues the conversation.
 */
export function useRealtimeVoice(agent: SupportAgent, onFallbackToChat: (reason: string) => void) {
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const micAnalyser = useRef<AnalyserNode | null>(null);
  const outAnalyser = useRef<AnalyserNode | null>(null);
  const modelRef = useRef("gpt-realtime-mini");

  // per-call bookkeeping
  const speaking = useRef(false);
  const userItemToMsg = useRef(new Map<string, string>());
  const responseToMsg = useRef(new Map<string, string>());
  const currentResponse = useRef<string | null>(null);
  const responseSpan = useRef(new Map<string, { end: ReturnType<Tracer["start"]>["end"] }>());
  const turnTracer = useRef<Tracer | null>(null);
  const speechStoppedAt = useRef<number | null>(null);
  const firstAudioMeasured = useRef(false);
  const handledResponses = useRef(new Set<string>());
  const responseText = useRef(new Map<string, string>());
  const interruptedResponses = useRef(new Set<string>());
  const agentRef = useRef(agent);
  useEffect(() => {
    agentRef.current = agent;
  });

  const send = (ev: Record<string, unknown>) => {
    const dc = dcRef.current;
    if (dc?.readyState === "open") dc.send(JSON.stringify(ev));
  };

  const persist = (m: StoredMessage) => {
    const a = agentRef.current;
    fetch(`/api/session/${a.sessionId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [m] }) }).catch(() => {});
  };

  const ensureAssistantMsg = (responseId: string) => {
    let id = responseToMsg.current.get(responseId);
    if (!id) {
      id = newId("va");
      responseToMsg.current.set(responseId, id);
      const mid = id;
      agentRef.current.setMessages((ms) => [...ms, { id: mid, role: "assistant", channel: "voice", content: "", steps: [], status: "streaming", ts: Date.now() }]);
    }
    return id;
  };

  const finishTurnTrace = () => {
    const t = turnTracer.current;
    if (!t) return;
    turnTracer.current = null;
    const trace = t.finish();
    agentRef.current.setTraces((ts) => [...ts, trace]);
  };

  const runTools = async (responseId: string, calls: OutputItem[]) => {
    const a = agentRef.current;
    const msgId = ensureAssistantMsg(responseId);
    setStatus("tool");
    const tracer = (turnTracer.current ??= new Tracer(newId("vturn"), "voice", "(voice)"));
    for (const call of calls) {
      const stepId = newId("st");
      const isSearch = call.name === "search_policies";
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.arguments || "{}");
      } catch {}
      if (call.name === "verify_identity") args = { ...args, pin: "••••" };
      const kind: Step["kind"] = isSearch ? "retrieval" : call.name === "escalate_to_human" ? "escalation" : "tool";
      const label = TOOL_LABELS[call.name ?? ""] ?? call.name ?? "tool";
      a.patch(msgId, (m) => ({ ...m, steps: upsertStep(m.steps, { id: stepId, kind, label, status: "running", tool: call.name, args }) }));
      const { end } = tracer.start(isSearch ? "retrieval" : "tool", call.name ?? "tool", { input: args });
      let output: Record<string, unknown>;
      try {
        const r = await fetch("/api/tools", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: a.sessionId, name: call.name, arguments: call.arguments, chaos: a.chaosRef.current }),
        });
        const j = await r.json();
        output = j.result ?? { error: "TOOL_ENDPOINT_ERROR", message: j.error };
        a.setState(j.state ?? a.state);
        end({
          status: j.ok ? "ok" : "error",
          output: j.result,
          attempt: j.attempts,
          error: j.ok ? undefined : String(j.result?.message ?? j.error),
          ...(isSearch ? { model: j.embeddingModel, tokens: { input: j.embeddingTokens ?? 0, output: 0 } } : {}),
        });
        const res = j.result ?? {};
        const summary = !j.ok
          ? `${label} — ${res.error}`
          : call.name === "verify_identity"
            ? `Identity verified · ${res.name}`
            : call.name === "get_subscription"
              ? `Plan: ${res.plan} · ${res.payment_status}`
              : call.name === "get_contract_status"
                ? `Contract: ${res.contract_type} · ${res.status}`
                : isSearch
                  ? `Found ${res.results?.length ?? 0} passages · confidence ${res.confidence} (${res.top_score})`
                  : call.name === "execute_action"
                    ? res.status === "needs_confirmation"
                      ? `Previewed ${res.action} — awaiting confirmation`
                      : `Executed ${res.action} · ${res.confirmation_id}`
                    : `Escalated · ${res.ticket_id}`;
        a.patch(msgId, (m) => ({
          ...m,
          steps: upsertStep(m.steps, {
            id: stepId,
            kind,
            label: summary,
            status: j.ok ? "done" : "warning",
            durationMs: j.durationMs,
            result: j.result,
            detail: j.retries?.length ? `retried: ${j.retries.join("; ")}` : undefined,
          }),
          escalation: call.name === "escalate_to_human" && j.ok ? { ticketId: res.ticket_id, reason: String(args.reason ?? "") } : m.escalation,
        }));
      } catch (e) {
        output = { error: "TOOL_UNAVAILABLE", message: (e as Error).message, guidance: "Tell the client the system is unavailable and offer escalation." };
        end({ status: "error", error: (e as Error).message });
        a.patch(msgId, (m) => ({ ...m, steps: upsertStep(m.steps, { id: stepId, kind, label: `${label} — unavailable`, status: "error" }) }));
      }
      send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: call.call_id, output: JSON.stringify(output) } });
    }
    send({ type: "response.create" });
  };

  const onEvent = (ev: Record<string, unknown> & { type: string }) => {
    const a = agentRef.current;
    switch (ev.type) {
      case "session.created":
        setStatus("listening");
        break;

      case "input_audio_buffer.speech_started": {
        const itemId = String(ev.item_id);
        // barge-in: user started talking while Eddie was speaking / generating
        if (speaking.current || currentResponse.current) {
          const rid = currentResponse.current;
          if (rid) interruptedResponses.current.add(rid);
          const mid = rid ? responseToMsg.current.get(rid) : undefined;
          if (mid) a.patch(mid, (m) => ({ ...m, status: "interrupted" }));
          speaking.current = false;
        }
        setStatus("user_speaking");
        if (!userItemToMsg.current.has(itemId)) {
          const mid = newId("vu");
          userItemToMsg.current.set(itemId, mid);
          a.setMessages((ms) => [...ms, { id: mid, role: "user", channel: "voice", content: "", steps: [], status: "streaming", ts: Date.now() }]);
        }
        break;
      }
      case "input_audio_buffer.speech_stopped":
        speechStoppedAt.current = performance.now();
        firstAudioMeasured.current = false;
        finishTurnTrace();
        turnTracer.current = new Tracer(newId("vturn"), "voice", "(transcribing…)");
        setStatus("thinking");
        break;

      case "conversation.item.input_audio_transcription.delta": {
        const mid = userItemToMsg.current.get(String(ev.item_id));
        if (mid) a.patch(mid, (m) => ({ ...m, content: m.content + String(ev.delta ?? "") }));
        break;
      }
      case "conversation.item.input_audio_transcription.completed": {
        const text = String(ev.transcript ?? "").trim();
        const mid = userItemToMsg.current.get(String(ev.item_id));
        if (mid) a.patch(mid, (m) => ({ ...m, content: text || m.content || "…", status: "done" }));
        if (turnTracer.current) turnTracer.current.trace.userText = text;
        if (text) persist({ role: "user", content: text, channel: "voice", ts: Date.now() });
        break;
      }

      case "response.created": {
        const r = ev.response as { id: string };
        currentResponse.current = r.id;
        const tracer = (turnTracer.current ??= new Tracer(newId("vturn"), "voice", "(voice)"));
        responseSpan.current.set(r.id, tracer.start("realtime", "realtime-response", { model: modelRef.current }));
        break;
      }
      case "output_audio_buffer.started":
        speaking.current = true;
        setStatus("speaking");
        if (speechStoppedAt.current && !firstAudioMeasured.current) {
          firstAudioMeasured.current = true;
          const ms = Math.round(performance.now() - speechStoppedAt.current);
          setLastLatencyMs(ms);
          if (turnTracer.current && turnTracer.current.trace.ttftMs === undefined) turnTracer.current.markFirstToken();
        }
        break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        speaking.current = false;
        setStatus((s) => (s === "speaking" ? "listening" : s));
        break;

      case "response.output_audio_transcript.delta":
      case "response.output_text.delta": {
        const rid = String(ev.response_id);
        const mid = ensureAssistantMsg(rid);
        responseText.current.set(rid, (responseText.current.get(rid) ?? "") + String(ev.delta ?? ""));
        a.patch(mid, (m) => ({ ...m, content: m.content + String(ev.delta ?? "") }));
        break;
      }

      case "response.done": {
        const r = ev.response as { id: string; status: string; output?: OutputItem[]; usage?: RealtimeUsage };
        if (handledResponses.current.has(r.id)) break;
        handledResponses.current.add(r.id);
        if (currentResponse.current === r.id) currentResponse.current = null;
        const u = r.usage;
        const span = responseSpan.current.get(r.id);
        span?.end({
          status: r.status === "completed" ? "ok" : r.status === "cancelled" ? "skipped" : "error",
          tokens: {
            input: u?.input_token_details?.text_tokens ?? 0,
            cachedInput: u?.input_token_details?.cached_tokens ?? 0,
            audioInput: u?.input_token_details?.audio_tokens ?? 0,
            output: u?.output_token_details?.text_tokens ?? 0,
            audioOutput: u?.output_token_details?.audio_tokens ?? 0,
          },
          output: { status: r.status, output: r.output?.map((o) => (o.type === "function_call" ? { call: o.name, args: o.arguments } : o.type)) },
        });
        const calls = (r.output ?? []).filter((o) => o.type === "function_call");
        const mid = responseToMsg.current.get(r.id);
        const interrupted = r.status === "cancelled" || interruptedResponses.current.has(r.id);
        const spoken = (responseText.current.get(r.id) ?? "").trim();
        if (spoken) persist({ role: "assistant", content: spoken + (interrupted ? " …[interrupted]" : ""), channel: "voice", ts: Date.now() });
        if (mid) a.patch(mid, (m) => ({ ...m, status: interrupted ? "interrupted" : "done" }));
        if (calls.length) {
          void runTools(r.id, calls);
        } else {
          finishTurnTrace();
          if (!speaking.current) setStatus("listening");
        }
        break;
      }

      case "error": {
        const err = ev.error as { message?: string; code?: string };
        // cancelling an already-finished response is harmless — ignore it
        if (err?.code === "response_cancel_not_active") break;
        setError(err?.message ?? "Realtime error");
        break;
      }
    }
  };

  const disconnect = useCallback(() => {
    dcRef.current?.close();
    pcRef.current?.getSenders().forEach((s) => s.track?.stop());
    pcRef.current?.close();
    micRef.current?.getTracks().forEach((t) => t.stop());
    ctxRef.current?.close().catch(() => {});
    if (audioElRef.current) audioElRef.current.srcObject = null;
    pcRef.current = null;
    dcRef.current = null;
    micRef.current = null;
    ctxRef.current = null;
    micAnalyser.current = null;
    outAnalyser.current = null;
    speaking.current = false;
    currentResponse.current = null;
    finishTurnTrace();
    setStatus("idle");
  }, []);

  const connect = useCallback(async () => {
    const a = agentRef.current;
    if (!a.sessionId || pcRef.current) return;
    setError(null);
    setStatus("connecting");
    try {
      // 1) mint ephemeral key (server injects shared memory + tools)
      const r = await fetch("/api/realtime/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: a.sessionId }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Could not start voice session");
      modelRef.current = j.model;

      // 2) mic + audio graph for waveforms
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      micRef.current = mic;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const ma = ctx.createAnalyser();
      ma.fftSize = 1024;
      ctx.createMediaStreamSource(mic).connect(ma);
      micAnalyser.current = ma;

      // 3) WebRTC peer
      const pc = new RTCPeerConnection();
      pcRef.current = pc;
      const audioEl = (audioElRef.current ??= new Audio());
      audioEl.autoplay = true;
      pc.ontrack = (e) => {
        const stream = e.streams[0];
        audioEl.srcObject = stream;
        const oa = ctx.createAnalyser();
        oa.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(oa);
        outAnalyser.current = oa;
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          setError("Voice connection lost.");
          disconnect();
          onFallbackToChat("Voice connection dropped — switched you back to chat. Your conversation is preserved.");
        }
      };
      pc.addTrack(mic.getAudioTracks()[0], mic);
      const dc = pc.createDataChannel("oai-events");
      dcRef.current = dc;
      dc.onmessage = (m) => {
        try {
          onEvent(JSON.parse(m.data));
        } catch {}
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const sdpRes = await fetch(`https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(j.model)}`, {
        method: "POST",
        body: offer.sdp,
        headers: { Authorization: `Bearer ${j.clientSecret}`, "Content-Type": "application/sdp" },
      });
      if (!sdpRes.ok) throw new Error(`Realtime handshake failed (${sdpRes.status})`);
      await pc.setRemoteDescription({ type: "answer", sdp: await sdpRes.text() });
    } catch (e) {
      const msg =
        (e as Error).name === "NotAllowedError" ? "Microphone permission denied." : (e as Error).message || "Could not start voice";
      setError(msg);
      disconnect();
      setStatus("error");
      onFallbackToChat(`${msg} You can keep going in chat — nothing is lost.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disconnect, onFallbackToChat]);

  const interrupt = useCallback(() => {
    send({ type: "response.cancel" });
    send({ type: "output_audio_buffer.clear" });
    const rid = currentResponse.current;
    if (rid) interruptedResponses.current.add(rid);
    const mid = rid ? responseToMsg.current.get(rid) : undefined;
    if (mid) agentRef.current.patch(mid, (m) => ({ ...m, status: "interrupted" }));
    speaking.current = false;
    setStatus("listening");
  }, []);

  const toggleMute = useCallback(() => {
    const t = micRef.current?.getAudioTracks()[0];
    if (!t) return;
    t.enabled = !t.enabled;
    setMuted(!t.enabled);
  }, []);

  useEffect(() => () => disconnect(), [disconnect]);

  return { status, error, muted, lastLatencyMs, connect, disconnect, interrupt, toggleMute, micAnalyser, outAnalyser };
}
