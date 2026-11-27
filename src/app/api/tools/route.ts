import { config } from "@/lib/config";
import { loadSession, publicState, saveSession } from "@/lib/memory";
import { runTool, TOOLS } from "@/lib/tools";
import type { Chaos } from "@/lib/types";

// Tool execution endpoint for the voice channel (Realtime function calls are
// relayed here by the browser). Same executor + session state as chat.
export async function POST(req: Request) {
  const { sessionId, name, arguments: args, chaos } = (await req.json().catch(() => ({}))) as {
    sessionId?: string;
    name?: string;
    arguments?: string;
    chaos?: Chaos;
  };
  if (!sessionId || !/^[\w-]{8,64}$/.test(sessionId)) return Response.json({ error: "sessionId required" }, { status: 400 });
  if (!name || !TOOLS.some((t) => t.name === name)) return Response.json({ error: "unknown tool" }, { status: 400 });

  const session = await loadSession(sessionId);
  const retries: string[] = [];
  const out = await runTool(name, args ?? "{}", {
    state: session.state,
    chaos,
    chaosUsed: { tool: false },
    onRetry: (a, e) => retries.push(`attempt ${a}: ${e}`),
  });
  await saveSession(session);

  const { _meta, ...result } = out.result as Record<string, unknown> & { _meta?: { embedding_tokens?: number } };
  return Response.json({
    ok: out.ok,
    result,
    attempts: out.attempts,
    durationMs: out.durationMs,
    retries,
    embeddingTokens: _meta?.embedding_tokens ?? 0,
    embeddingModel: config.embeddingModel,
    state: publicState(session.state),
  });
}
