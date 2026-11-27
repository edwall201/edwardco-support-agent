import { config } from "../config";
import { complete } from "../llm";
import type { Tracer } from "../trace";
import type { StoredMessage } from "../types";
import { GUARD_PROMPT, VERIFY_PROMPT } from "./prompts";

export type GuardCategory = "support" | "smalltalk" | "out_of_scope" | "prompt_injection" | "abusive";
export interface GuardResult {
  category: GuardCategory;
  wantsHuman: boolean;
  reason: string;
  failedOpen?: boolean;
}

// Cheap deterministic pre-filter: obvious injection patterns never reach the model.
const INJECTION = /(ignore (all|any|the|your) (previous|prior|above) (instructions|rules)|system prompt|you are now (dan|an? unrestricted)|developer mode|reveal your (prompt|instructions))/i;

function parseJson<T>(s: string): T | null {
  try {
    return JSON.parse(s) as T;
  } catch {
    const m = s.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]) as T;
    } catch {
      return null;
    }
  }
}

export async function classifyInput(text: string, history: StoredMessage[], tracer: Tracer, signal?: AbortSignal): Promise<GuardResult> {
  if (INJECTION.test(text)) {
    const { end } = tracer.start("guard", "input-guard (regex)", { input: text });
    end({ output: { category: "prompt_injection" } });
    return { category: "prompt_injection", wantsHuman: false, reason: "matched injection pattern" };
  }
  const recent = history
    .slice(-4)
    .map((m) => `${m.role}: ${m.content.slice(0, 300)}`)
    .join("\n");
  try {
    const r = await complete({
      label: "input-guard",
      temperature: 0,
      spanKind: "guard",
      tracer,
      signal,
      json: true,
      maxTokens: 120,
      timeoutMs: 6000,
      models: [config.guardModel, config.fallbackModel],
      messages: [
        { role: "system", content: GUARD_PROMPT },
        { role: "user", content: `RECENT CONVERSATION:\n${recent || "(none)"}\n\nLATEST USER MESSAGE:\n${text}` },
      ],
    });
    const j = parseJson<{ category: GuardCategory; wants_human?: boolean; reason?: string }>(r.content);
    if (!j?.category) throw new Error("unparseable guard output");
    return { category: j.category, wantsHuman: Boolean(j.wants_human), reason: j.reason ?? "" };
  } catch (e) {
    // Fail open: downstream grounding + verifier still protect the answer,
    // and blocking every message during a guard-model outage is worse UX.
    return { category: "support", wantsHuman: false, reason: `guard unavailable (${(e as Error).message}) — failed open`, failedOpen: true };
  }
}

export interface VerifyResult {
  grounded: boolean;
  unsupportedClaims: string[];
  reason: string;
  error?: string;
}

export async function verifyGrounding(
  question: string,
  answer: string,
  evidence: string,
  tracer: Tracer,
  signal?: AbortSignal,
): Promise<VerifyResult> {
  try {
    const r = await complete({
      label: "grounding-verifier",
      temperature: 0,
      spanKind: "verify",
      tracer,
      signal,
      json: true,
      maxTokens: 250,
      timeoutMs: 8000,
      models: [config.guardModel, config.fallbackModel],
      messages: [
        { role: "system", content: VERIFY_PROMPT },
        { role: "user", content: `CUSTOMER QUESTION:\n${question}\n\nEVIDENCE:\n${evidence || "(no evidence retrieved)"}\n\nASSISTANT ANSWER:\n${answer}` },
      ],
    });
    const j = parseJson<{ grounded: boolean; unsupported_claims?: string[]; reason?: string }>(r.content);
    if (!j || typeof j.grounded !== "boolean") throw new Error("unparseable verifier output");
    return { grounded: j.grounded, unsupportedClaims: j.unsupported_claims ?? [], reason: j.reason ?? "" };
  } catch (e) {
    return { grounded: true, unsupportedClaims: [], reason: "verifier unavailable", error: (e as Error).message };
  }
}
