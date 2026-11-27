import { runChatTurn } from "@/lib/agent/loop";
import { loadSession } from "@/lib/memory";
import type { AgentEvent, Chaos } from "@/lib/types";

export const maxDuration = 60;

const validId = (s: unknown): s is string => typeof s === "string" && /^[\w-]{8,64}$/.test(s);

// Fault injection comes from the client: accept only known values, so a malformed body can't crash the turn.
function parseChaos(raw: unknown): Chaos {
  if (!raw || typeof raw !== "object") return {};
  const c = raw as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, allowed: readonly T[]) => (allowed.includes(v as T) ? (v as T) : undefined);
  return {
    llm: pick(c.llm, ["none", "timeout", "rate_limit", "outage"] as const),
    tool: pick(c.tool, ["none", "transient", "hard"] as const),
    toolName: typeof c.toolName === "string" ? c.toolName.slice(0, 64) : undefined,
  };
}

export async function POST(req: Request) {
  let body: { sessionId?: string; message?: string; chaos?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const message = (body.message ?? "").trim();
  if (!validId(body.sessionId) || !message) return Response.json({ error: "sessionId and message required" }, { status: 400 });
  if (message.length > 4000) return Response.json({ error: "message too long" }, { status: 413 });

  const session = await loadSession(body.sessionId);
  const enc = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const emit = (e: AgentEvent) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          closed = true;
        }
      };
      // keep proxies from closing an idle stream during slow tool calls
      const ping = setInterval(() => !closed && controller.enqueue(enc.encode(": ping\n\n")), 10_000);
      try {
        await runChatTurn({ session, userText: message, chaos: parseChaos(body.chaos), emit, signal: req.signal });
      } catch (e) {
        emit({ type: "error", message: (e as Error).message, kind: "internal", retryable: true });
        emit({ type: "done" });
      } finally {
        clearInterval(ping);
        closed = true;
        try {
          controller.close();
        } catch {}
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
