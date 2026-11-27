"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { readSSE } from "@/lib/client/sse";
import { newId, upsertStep, type UIMessage } from "@/lib/client/ui-types";
import type { Chaos, PublicSessionState, StoredMessage, Trace } from "@/lib/types";

const SESSION_KEY = "edwardco.sessionId";

function getSessionId(): string {
  try {
    const existing = localStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const id = `sess_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    localStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return `sess_${Math.random().toString(36).slice(2, 22)}`;
  }
}

export function useSupportAgent() {
  // sessionId is never rendered, so reading localStorage in the initializer can't cause a hydration mismatch
  const [sessionId, setSessionId] = useState<string>(() => (typeof window === "undefined" ? "" : getSessionId()));
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [traces, setTraces] = useState<Trace[]>([]);
  const [state, setState] = useState<PublicSessionState>({ actions: [], escalations: [] });
  const [busy, setBusy] = useState(false);
  const [chaos, setChaosState] = useState<Chaos>({ llm: "none", tool: "none", toolName: "any" });
  const chaosRef = useRef(chaos);
  const setChaos = useCallback((c: Chaos) => {
    chaosRef.current = c;
    setChaosState(c);
  }, []);
  const abortRef = useRef<AbortController | null>(null);

  // hydrate from server-side session memory (shared with voice)
  useEffect(() => {
    const id = sessionId;
    if (!id) return;
    fetch(`/api/session/${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { messages: StoredMessage[]; state: PublicSessionState } | null) => {
        if (!j) return;
        setState(j.state);
        setMessages(
          j.messages.map((m) => ({ id: newId(), role: m.role, channel: m.channel, content: m.content, steps: [], status: "done", ts: m.ts })),
        );
      })
      .catch(() => {});
    // only on first mount: reset() replaces the session explicitly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patch = useCallback((id: string, fn: (m: UIMessage) => UIMessage) => {
    setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));
  }, []);

  const send = useCallback(
    async (text: string, opts: { isRetry?: boolean } = {}) => {
      const message = text.trim();
      if (!message || !sessionId || busy) return;
      setBusy(true);
      const assistantId = newId("a");
      setMessages((ms) => [
        ...(opts.isRetry ? ms.filter((m) => !(m.role === "assistant" && m.status === "error" && m.retryText === message)) : ms),
        ...(opts.isRetry ? [] : [{ id: newId("u"), role: "user" as const, channel: "chat" as const, content: message, steps: [], status: "done" as const, ts: Date.now() }]),
        { id: assistantId, role: "assistant", channel: "chat", content: "", steps: [], status: "streaming", ts: Date.now(), retryText: message },
      ]);

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let gotDone = false;
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, message, chaos: chaosRef.current }),
          signal: ctrl.signal,
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j.error ?? `Request failed (${res.status})`);
        }
        for await (const ev of readSSE(res, 45_000, () => ctrl.abort("idle"))) {
          switch (ev.type) {
            case "step":
              patch(assistantId, (m) => ({ ...m, steps: upsertStep(m.steps, ev.step) }));
              break;
            case "token":
              patch(assistantId, (m) => ({ ...m, content: m.content + ev.delta }));
              break;
            case "verification":
              patch(assistantId, (m) => ({ ...m, verification: ev.verification }));
              break;
            case "escalation":
              patch(assistantId, (m) => ({ ...m, escalation: { ticketId: ev.ticketId, reason: ev.reason } }));
              break;
            case "state":
              setState(ev.state);
              break;
            case "trace":
              setTraces((t) => [...t, ev.trace]);
              patch(assistantId, (m) => ({ ...m, traceId: ev.trace.id }));
              break;
            case "error":
              patch(assistantId, (m) => ({ ...m, error: { message: ev.message, kind: ev.kind, retryable: ev.retryable } }));
              break;
            case "done":
              gotDone = true;
              patch(assistantId, (m) => ({ ...m, status: m.error && !m.content ? "error" : "done" }));
              break;
          }
        }
        if (!gotDone) throw new Error("Connection closed before the answer completed.");
      } catch (e) {
        const aborted = ctrl.signal.aborted && ctrl.signal.reason !== "idle";
        const msg = ctrl.signal.reason === "idle" ? "The server stopped responding." : (e as Error).message;
        patch(assistantId, (m) => ({
          ...m,
          status: aborted ? "interrupted" : "error",
          error: aborted ? undefined : { message: msg, kind: "network", retryable: true },
        }));
      } finally {
        abortRef.current = null;
        setBusy(false);
      }
    },
    [sessionId, busy, patch],
  );

  const stop = useCallback(() => abortRef.current?.abort("user"), []);

  const reset = useCallback(async () => {
    abortRef.current?.abort("user");
    if (sessionId) await fetch(`/api/session/${sessionId}`, { method: "DELETE" }).catch(() => {});
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {}
    const id = getSessionId();
    setSessionId(id);
    setMessages([]);
    setTraces([]);
    setState({ actions: [], escalations: [] });
  }, [sessionId]);

  return { sessionId, messages, setMessages, patch, traces, setTraces, state, setState, busy, send, stop, reset, chaos, setChaos, chaosRef };
}

export type SupportAgent = ReturnType<typeof useSupportAgent>;
