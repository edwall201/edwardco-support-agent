import { appendMessages, loadSession, publicState, resetSession } from "@/lib/memory";
import type { StoredMessage } from "@/lib/types";

const valid = (id: string) => /^[\w-]{8,64}$/.test(id);

export async function GET(_req: Request, ctx: RouteContext<"/api/session/[id]">) {
  const { id } = await ctx.params;
  if (!valid(id)) return Response.json({ error: "bad id" }, { status: 400 });
  const s = await loadSession(id);
  return Response.json({ messages: s.messages, state: publicState(s.state) });
}

// Voice transcripts are appended here so chat sees them on the next turn.
export async function POST(req: Request, ctx: RouteContext<"/api/session/[id]">) {
  const { id } = await ctx.params;
  if (!valid(id)) return Response.json({ error: "bad id" }, { status: 400 });
  const { messages } = (await req.json().catch(() => ({}))) as { messages?: StoredMessage[] };
  const clean = (messages ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(0, 20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000), channel: m.channel === "chat" ? "chat" : "voice", ts: Number(m.ts) || Date.now() }) as StoredMessage);
  const s = await appendMessages(id, clean);
  return Response.json({ ok: true, count: s.messages.length });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/session/[id]">) {
  const { id } = await ctx.params;
  if (!valid(id)) return Response.json({ error: "bad id" }, { status: 400 });
  await resetSession(id);
  return Response.json({ ok: true });
}
