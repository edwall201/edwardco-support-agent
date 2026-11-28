import { voiceSystemPrompt } from "@/lib/agent/prompts";
import { config } from "@/lib/config";
import { loadSession } from "@/lib/memory";
import { realtimeTools } from "@/lib/tools";

// Mints a short-lived Realtime client secret. The browser then connects to
// OpenAI directly over WebRTC (lowest latency, native barge-in), while every
// tool call is proxied back through /api/tools so identity gating, retries and
// session memory are enforced server-side exactly like chat.
export async function POST(req: Request) {
  const { sessionId } = (await req.json().catch(() => ({}))) as { sessionId?: string };
  if (!sessionId || !/^[\w-]{8,64}$/.test(sessionId)) return Response.json({ error: "sessionId required" }, { status: 400 });
  if (!config.openaiApiKey) return Response.json({ error: "OPENAI_API_KEY not configured" }, { status: 500 });

  const session = await loadSession(sessionId);
  const instructions = voiceSystemPrompt(session.state, session.messages);

  const body = {
    expires_after: { anchor: "created_at", seconds: 600 },
    session: {
      type: "realtime",
      model: config.realtimeModel,
      instructions,
      tools: realtimeTools(),
      tool_choice: "auto",
      audio: {
        input: {
          noise_reduction: { type: "near_field" },
          transcription: { model: config.transcriptionModel, language: "en" },
          // semantic VAD: waits for the user to finish their thought; interrupt_response
          // lets the user barge in while Eddie is speaking (server truncates the audio).
          turn_detection: { type: "semantic_vad", eagerness: "auto", create_response: true, interrupt_response: true },
        },
        output: { voice: config.realtimeVoice },
      },
    },
  };

  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const r = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.openaiApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const j = await r.json();
    if (!r.ok) {
      const status = r.status === 429 ? 429 : 502;
      return Response.json({ error: j?.error?.message ?? `Realtime session failed (${r.status})`, kind: r.status === 429 ? "rate_limit" : "upstream" }, { status });
    }
    return Response.json({
      clientSecret: j.value,
      expiresAt: j.expires_at,
      model: config.realtimeModel,
      voice: config.realtimeVoice,
      mintMs: Date.now() - t0,
      instructionsPreview: instructions.slice(-1500),
    });
  } catch (e) {
    const timedOut = (e as Error).name === "AbortError";
    return Response.json({ error: timedOut ? "Realtime session request timed out" : (e as Error).message, kind: timedOut ? "timeout" : "upstream" }, { status: 504 });
  } finally {
    clearTimeout(timer);
  }
}
