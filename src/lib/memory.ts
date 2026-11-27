import { supabase } from "./db";
import type { PublicSessionState, Session, SessionState, StoredMessage } from "./types";

// Session memory shared by the chat and voice channels.
// Supabase (support_sessions) when configured, so it survives across
// serverless instances; otherwise an in-process Map (fine for local dev).

const mem = (globalThis as unknown as { __sessions?: Map<string, Session> }).__sessions ?? new Map<string, Session>();
(globalThis as unknown as { __sessions?: Map<string, Session> }).__sessions = mem;

const freshState = (): SessionState => ({ failedVerifications: 0, actions: [], escalations: [] });
const MAX_STORED = 200;

export async function loadSession(id: string): Promise<Session> {
  const db = supabase();
  if (db) {
    const { data, error } = await db.from("support_sessions").select("*").eq("id", id).maybeSingle();
    if (error) console.warn("[memory] load failed, using in-memory:", error.message);
    else if (data)
      return { id, messages: data.messages ?? [], state: { ...freshState(), ...(data.state ?? {}) }, updatedAt: Date.parse(data.updated_at) };
    else return { id, messages: [], state: freshState(), updatedAt: Date.now() };
  }
  return mem.get(id) ?? { id, messages: [], state: freshState(), updatedAt: Date.now() };
}

export async function saveSession(s: Session): Promise<void> {
  s.updatedAt = Date.now();
  s.messages = s.messages.slice(-MAX_STORED);
  mem.set(s.id, s);
  const db = supabase();
  if (!db) return;
  const { error } = await db
    .from("support_sessions")
    .upsert({ id: s.id, messages: s.messages, state: s.state, updated_at: new Date(s.updatedAt).toISOString() });
  if (error) console.warn("[memory] save failed (kept in-memory copy):", error.message);
}

export async function appendMessages(id: string, msgs: StoredMessage[]): Promise<Session> {
  const s = await loadSession(id);
  s.messages.push(...msgs);
  await saveSession(s);
  return s;
}

export async function resetSession(id: string) {
  mem.delete(id);
  const db = supabase();
  if (db) await db.from("support_sessions").delete().eq("id", id);
}

export const publicState = (s: SessionState): PublicSessionState => ({
  verifiedCustomerId: s.verifiedCustomerId,
  customerName: s.customerName,
  tier: s.tier,
  contractStatus: s.contractStatus,
  actions: s.actions,
  escalations: s.escalations,
});

/** Compact, model-facing summary of what we already know — injected into both chat and voice system prompts. */
export function describeState(s: SessionState): string {
  if (!s.verifiedCustomerId) return "Identity: NOT verified. Verify (email + 4-digit support PIN) before any account-specific help.";
  const parts = [`Identity: verified — ${s.customerName} (customer_id=${s.verifiedCustomerId}).`];
  parts.push(s.tier ? `Plan tier: ${s.tier}.` : "Plan tier: unknown (call get_subscription).");
  parts.push(s.contractStatus ? `Contract status: ${s.contractStatus}.` : "Contract: unknown (call get_contract_status).");
  if (s.actions.length) parts.push(`Actions already executed this session: ${s.actions.map((a) => `${a.action} (${a.id})`).join(", ")}.`);
  // Tool calls aren't kept in chat history, so without this the model can't tell a preview was already shown
  // and answers the client's "yes" with a second preview instead of executing.
  const p = s.pendingPreview;
  if (p && Date.now() - p.ts < 30 * 60_000)
    parts.push(`Preview ALREADY shown and awaiting the client's answer: ${p.action}. If the client now agrees, call execute_action with action=${p.action} and confirmed_by_user=true; do not preview it again.`);
  if (s.escalations.length) parts.push(`Open escalations: ${s.escalations.map((e) => e.ticketId).join(", ")}.`);
  return parts.join(" ");
}
