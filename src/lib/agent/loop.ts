import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { config } from "../config";
import { complete, LlmError, type ChaosBudget } from "../llm";
import { publicState, saveSession } from "../memory";
import { chatTools, runTool, toolLabel } from "../tools";
import { preview, Tracer, uid } from "../trace";
import type { AgentEvent, Chaos, Session, Step } from "../types";
import { classifyInput, verifyGrounding } from "./guardrails";
import { chatSystemPrompt, REFUSALS } from "./prompts";

/**
 * Custom state machine for one chat turn:
 *
 *   GUARD ──(out of scope / injection)──► RESPOND (canned)
 *     │
 *     ▼
 *   REASON ◄──────────┐   LLM decides: answer, or call tools
 *     │ tool calls     │
 *     ▼                │
 *   ACT  ──────────────┘   run tools (gated, retried, fault-injectable)
 *     │ final text
 *     ▼
 *   VERIFY ──(ungrounded)──► ESCALATE
 *     │
 *     ▼
 *   RESPOND  → persist memory, emit trace
 *
 * Any unrecoverable LLM failure jumps to FALLBACK: a deterministic, honest
 * message plus an automatic escalation ticket, so the user is never left hanging.
 */

type Emit = (e: AgentEvent) => void;

interface TurnInput {
  session: Session;
  userText: string;
  chaos?: Chaos;
  emit: Emit;
  signal?: AbortSignal;
}

export async function runChatTurn({ session, userText, chaos = {}, emit, signal }: TurnInput) {
  const turnId = uid("turn_");
  const tracer = new Tracer(turnId, "chat", userText);
  const budget: ChaosBudget = { chaos, llmInjected: false };
  const chaosUsed = { tool: false };
  const state = session.state;
  const history = session.messages;
  let answer = "";
  let lastToolsCalledThisRound = false;

  const step = (s: Omit<Step, "id"> & { id?: string }) => {
    const full = { id: s.id ?? uid("st_"), ...s } as Step;
    emit({ type: "step", step: full });
    return full;
  };
  const say = (delta: string) => {
    tracer.markFirstToken();
    if (lastToolsCalledThisRound && answer && !answer.endsWith("\n\n")) delta = "\n\n" + delta;
    lastToolsCalledThisRound = false;
    answer += delta;
    emit({ type: "token", delta });
  };
  const sayAll = async (text: string) => {
    // Canned text is still streamed (word-chunks) so the UI behaves uniformly.
    for (const w of text.match(/\S+\s*/g) ?? []) {
      say(w);
      await new Promise((r) => setTimeout(r, 12));
    }
  };

  emit({ type: "turn_start", turnId });
  const evidence: string[] = [];
  let escalated = false;
  // retrieval confidence across this turn: low-only retrieval escalates in code, not by model choice
  let retrievalLowTop: number | null = null;
  let retrievalCovered = false;
  let openThink: Step | null = null; // a reasoning step still spinning, closed as failed if the LLM gives up

  try {
    // ── GUARD ────────────────────────────────────────────────────────────
    const g0 = Date.now();
    const gStep = step({ kind: "guard", label: "Checking request scope", status: "running" });
    const guard = await classifyInput(userText, history, tracer, signal);
    step({
      id: gStep.id,
      kind: "guard",
      label: guard.failedOpen ? "Scope check unavailable — continuing" : `Scope: ${guard.category}${guard.wantsHuman ? " · wants human" : ""}`,
      status: guard.failedOpen ? "warning" : guard.category === "support" || guard.category === "smalltalk" ? "done" : "warning",
      detail: guard.reason,
      durationMs: Date.now() - g0,
    });
    if (REFUSALS[guard.category]) {
      await sayAll(REFUSALS[guard.category]);
      return await finish();
    }

    // ── REASON / ACT loop ────────────────────────────────────────────────
    const messages: ChatCompletionMessageParam[] = [
      { role: "system", content: chatSystemPrompt(state) },
      ...history.slice(-config.historyWindow).map((m) => ({ role: m.role, content: m.content }) as ChatCompletionMessageParam),
      { role: "user", content: userText },
    ];
    if (guard.wantsHuman)
      messages.push({ role: "system", content: "The client asked to speak to a person. Call escalate_to_human now (summarise the conversation), then share the ticket ID." });

    let finished = false;
    let nudged = false;
    const seenCalls = new Set<string>();
    for (let i = 0; i < config.maxAgentSteps && !finished; i++) {
      const t0 = Date.now();
      const think = step({ kind: "think", label: i === 0 ? "Understanding your request" : "Reasoning over results", status: "running" });
      openThink = think;
      let servingModel = config.chatModel;
      const res = await complete({
        label: `agent-step-${i + 1}`,
        temperature: 0.2, // support answers should be repeatable; tool choice must not depend on sampling luck
        tracer,
        signal,
        chaos: budget,
        messages,
        tools: chatTools(),
        onToken: say,
        onRetry: ({ attempt, error, nextModel, delayMs }) => {
          const switching = nextModel !== servingModel;
          servingModel = nextModel;
          step({
            kind: "fallback",
            label: switching ? `LLM ${error.kind} — falling back to ${nextModel}` : `LLM ${error.kind} — retrying ${nextModel} (#${attempt + 1})`,
            status: "warning",
            detail: `${error.message}; backing off ${Math.round(delayMs)}ms`,
          });
        },
      });
      openThink = null;
      step({
        id: think.id,
        kind: "think",
        label: res.toolCalls.length ? `Planned: ${res.toolCalls.map((c) => c.name).join(", ")}` : "Composed answer",
        status: "done",
        detail: res.model !== config.chatModel ? `served by fallback model ${res.model}` : undefined,
        durationMs: Date.now() - t0,
      });

      if (!res.toolCalls.length) {
        // an empty completion (no text, no tool call) happens occasionally: nudge once rather than reply with nothing
        if (!res.content.trim() && !answer.trim() && !nudged) {
          nudged = true;
          messages.push({ role: "system", content: "You returned an empty reply. Reply to the client now, using the tool results above." });
          continue;
        }
        finished = true;
        break;
      }
      lastToolsCalledThisRound = true;
      messages.push({
        role: "assistant",
        content: res.content || null,
        tool_calls: res.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })),
      });

      for (const call of res.toolCalls) {
        const sig = `${call.name}:${call.arguments}`;
        let args: unknown = call.arguments;
        try {
          args = JSON.parse(call.arguments || "{}");
        } catch {}
        const redacted = redactArgs(call.name, args);
        const tStep = step({ kind: call.name === "search_policies" ? "retrieval" : call.name === "escalate_to_human" ? "escalation" : "tool", label: toolLabel(call.name), status: "running", tool: call.name, args: redacted });
        const { end } = tracer.start(call.name === "search_policies" ? "retrieval" : "tool", call.name, { input: redacted });

        if (seenCalls.has(sig) && call.name !== "verify_identity") {
          // loop guard: identical call twice in one turn → don't re-run, nudge the model
          const result = { error: "DUPLICATE_CALL", message: "You already called this tool with these arguments this turn. Use the earlier result." };
          end({ status: "skipped", output: result });
          step({ id: tStep.id, kind: tStep.kind, label: `${toolLabel(call.name)} (duplicate skipped)`, status: "warning", tool: call.name });
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
          continue;
        }
        seenCalls.add(sig);

        const out = await runTool(call.name, call.arguments, {
          state,
          chaos,
          chaosUsed,
          onRetry: (attempt, err) => step({ kind: "fallback", label: `${toolLabel(call.name)} failed — retrying`, status: "warning", detail: `attempt ${attempt}: ${err}` }),
        });
        end({
          status: out.ok ? "ok" : "error",
          output: preview(out.result),
          error: out.ok ? undefined : String(out.result.message ?? out.result.error),
          attempt: out.attempts,
          ...(call.name === "search_policies"
            ? { model: config.embeddingModel, tokens: { input: Number((out.result._meta as { embedding_tokens?: number })?.embedding_tokens ?? 0), output: 0 } }
            : {}),
        });
        step({
          id: tStep.id,
          kind: tStep.kind,
          label: summarizeTool(call.name, out.ok, out.result),
          status: out.ok ? "done" : out.result.error === "UPSTREAM_UNAVAILABLE" || out.result.error === "TIMEOUT" ? "error" : "warning",
          tool: call.name,
          args: redacted,
          result: out.result,
          durationMs: out.durationMs,
          detail: out.attempts > 1 ? `${out.ok ? "succeeded" : "failed"} after ${out.attempts} attempts` : undefined,
        });
        if (call.name === "search_policies" && out.ok) {
          if (out.result.confidence === "low") retrievalLowTop = Math.max(retrievalLowTop ?? 0, Number(out.result.top_score ?? 0));
          else retrievalCovered = true;
        }
        if (call.name === "escalate_to_human" && out.ok) {
          escalated = true;
          emit({ type: "escalation", ticketId: String(out.result.ticket_id), reason: String((args as { reason?: string }).reason ?? "") });
        }
        evidence.push(`[${call.name}] ${JSON.stringify(stripMeta(out.result)).slice(0, 3500)}`);
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(stripMeta(out.result)) });
      }
      emit({ type: "state", state: publicState(state) });
      // refresh system prompt so the model sees updated SESSION STATE
      messages[0] = { role: "system", content: chatSystemPrompt(state) };
    }

    if (!finished) {
      step({ kind: "fallback", label: "Step budget exhausted — escalating", status: "warning" });
      await autoEscalate("Agent exceeded step budget without resolving", "high");
    }

    if (finished && !answer.trim()) await sayAll("Sorry, I didn't manage to put an answer together. Could you say that again?");

    // ── LOW CONFIDENCE → ESCALATE ────────────────────────────────────────
    // Every policy search this turn came back below the threshold: the answer can't be
    // grounded, so a person takes it, whatever the model chose to say.
    if (retrievalLowTop !== null && !retrievalCovered && !escalated) {
      const ticket = await autoEscalate(`No policy above the confidence threshold (top score ${retrievalLowTop.toFixed(2)}) for: "${userText.slice(0, 200)}"`, "normal");
      if (ticket)
        await sayAll(`\n\nI couldn't find an Edward.co policy that covers this, so I've passed it to a specialist (ticket **${ticket}**). They'll reply with a definite answer, and you won't need to repeat yourself.`);
    }

    // ── VERIFY ───────────────────────────────────────────────────────────
    if (guard.category === "support" && answer.trim().length > 80 && !escalated) {
      const v0 = Date.now();
      const vStep = step({ kind: "verify", label: "Verifying answer is grounded", status: "running" });
      const ev = [`SESSION STATE: ${JSON.stringify(publicState(state))}`, ...evidence].join("\n\n");
      const v = await verifyGrounding(userText, answer, ev, tracer, signal);
      if (v.error) {
        step({ id: vStep.id, kind: "verify", label: "Verifier unavailable — skipped", status: "warning", detail: v.error, durationMs: Date.now() - v0 });
        emit({ type: "verification", verification: { status: "skipped", detail: v.error } });
      } else if (v.grounded) {
        step({ id: vStep.id, kind: "verify", label: "Answer grounded in sources", status: "done", detail: v.reason, durationMs: Date.now() - v0 });
        emit({ type: "verification", verification: { status: "passed", detail: v.reason } });
      } else {
        step({ id: vStep.id, kind: "verify", label: "Unsupported claims detected", status: "warning", detail: v.unsupportedClaims.join("; ") || v.reason, durationMs: Date.now() - v0 });
        emit({ type: "verification", verification: { status: "failed", detail: v.unsupportedClaims.join("; ") || v.reason } });
        const ticket = await autoEscalate(`Grounding check failed: ${v.unsupportedClaims.join("; ") || v.reason}`, "normal");
        await sayAll(
          `\n\n---\n⚠️ **Heads up:** I couldn't fully verify part of that answer against our official policies, so please treat it as provisional. I've asked a specialist to confirm${ticket ? ` (ticket **${ticket}**)` : ""}.`,
        );
      }
    } else {
      emit({ type: "verification", verification: { status: "skipped", detail: escalated ? "escalated to human" : "no factual claims to verify" } });
    }

    return await finish();
  } catch (e) {
    // ── FALLBACK ─────────────────────────────────────────────────────────
    const err = e instanceof LlmError ? e : new LlmError((e as Error).message, "internal", false);
    if (openThink) step({ id: openThink.id, kind: "think", label: err.kind === "aborted" ? "Stopped" : "Couldn't reach the AI model", status: err.kind === "aborted" ? "done" : "error" });
    if (err.kind === "aborted") return await finish(true);
    step({ kind: "fallback", label: `${err.kind === "upstream" ? "AI service outage" : `AI service ${err.kind.replace("_", " ")}`} — graceful fallback`, status: "error", detail: err.message });
    if (err.kind === "config") {
      emit({ type: "error", message: "The AI service isn't configured (missing or invalid API key).", kind: err.kind, retryable: false });
      return await finish();
    }
    const ticket = await autoEscalate(`AI service unavailable (${err.kind}) while handling: "${userText.slice(0, 200)}"`, "high");
    await sayAll(
      `${answer ? "\n\n" : ""}I'm sorry — ${err.kind === "internal" ? "something went wrong on our side" : `our AI service is having trouble right now (${err.kind === "rate_limit" ? "high demand" : "a temporary outage"})`}, so I can't complete this safely. ${
        ticket ? `I've passed your request to a human specialist (ticket **${ticket}**), so you won't need to repeat yourself. ` : ""
      }You can also try again in a moment.`,
    );
    emit({ type: "error", message: err.message, kind: err.kind, retryable: true });
    return await finish();
  }

  async function autoEscalate(reason: string, priority: string): Promise<string | null> {
    const s = step({ kind: "escalation", label: "Escalating to a human specialist", status: "running" });
    const out = await runTool("escalate_to_human", { reason, summary: `Customer said: "${userText.slice(0, 300)}"`, priority }, { state });
    step({ id: s.id, kind: "escalation", label: out.ok ? `Escalated · ${out.result.ticket_id}` : "Escalation failed", status: out.ok ? "done" : "error", result: out.result, durationMs: out.durationMs });
    if (!out.ok) return null;
    escalated = true;
    emit({ type: "escalation", ticketId: String(out.result.ticket_id), reason });
    return String(out.result.ticket_id);
  }

  async function finish(aborted = false) {
    if (answer.trim()) {
      history.push({ role: "user", content: userText, channel: "chat", ts: tracer.trace.startedAt });
      history.push({ role: "assistant", content: answer.trim() + (aborted ? " …[stopped]" : ""), channel: "chat", ts: Date.now() });
    }
    await saveSession(session);
    emit({ type: "state", state: publicState(state) });
    emit({ type: "trace", trace: tracer.finish() });
    emit({ type: "done" });
  }
}

function stripMeta(r: Record<string, unknown>) {
  const { _meta, ...rest } = r;
  void _meta;
  return rest;
}

function redactArgs(name: string, args: unknown) {
  if (name === "verify_identity" && args && typeof args === "object") return { ...(args as object), pin: "••••" };
  return args;
}

function summarizeTool(name: string, ok: boolean, r: Record<string, unknown>): string {
  if (!ok) return `${toolLabel(name)} — ${r.error}`;
  switch (name) {
    case "verify_identity":
      return `Identity verified · ${r.name}`;
    case "get_subscription":
      return `Plan: ${r.plan} · ${r.payment_status}`;
    case "get_contract_status":
      return `Contract: ${r.contract_type} · ${r.status}`;
    case "search_policies": {
      const n = (r.results as unknown[])?.length ?? 0;
      return `Found ${n} policy passage${n === 1 ? "" : "s"} · confidence ${r.confidence} (${r.top_score})`;
    }
    case "execute_action":
      return r.status === "needs_confirmation" ? `Previewed ${r.action} — awaiting confirmation` : `Executed ${r.action} · ${r.confirmation_id}`;
    case "escalate_to_human":
      return `Escalated · ${r.ticket_id}`;
    default:
      return toolLabel(name);
  }
}
