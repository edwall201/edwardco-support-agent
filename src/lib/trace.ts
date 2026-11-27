import { estimateCost } from "./pricing";
import type { Channel, Span, Trace } from "./types";

export const uid = (p = "") => `${p}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;

/** Truncate arbitrary payloads so traces stay small enough to stream to the UI. */
export function preview(v: unknown, max = 4000): unknown {
  if (v === undefined || v === null) return v;
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (s.length <= max) return typeof v === "string" ? v : JSON.parse(s);
  return s.slice(0, max) + `… [truncated ${s.length - max} chars]`;
}

export class Tracer {
  readonly trace: Trace;
  private t0 = Date.now();

  constructor(turnId: string, channel: Channel, userText: string) {
    this.trace = {
      id: uid("tr_"),
      turnId,
      channel,
      userText,
      startedAt: this.t0,
      totalMs: 0,
      spans: [],
      totals: { inputTokens: 0, outputTokens: 0, costUsd: 0, llmCalls: 0, toolCalls: 0 },
    };
  }

  now() {
    return Date.now() - this.t0;
  }

  markFirstToken() {
    if (this.trace.ttftMs === undefined) this.trace.ttftMs = this.now();
  }

  start(kind: Span["kind"], name: string, extra: Partial<Span> = {}) {
    const span: Span = { id: uid("sp_"), kind, name, startMs: this.now(), durationMs: 0, status: "ok", ...extra };
    const end = (patch: Partial<Span> = {}) => {
      Object.assign(span, patch);
      span.durationMs = this.now() - span.startMs;
      if (span.tokens && span.model) {
        span.costUsd = estimateCost(span.model, span.tokens);
        this.trace.totals.inputTokens += span.tokens.input + (span.tokens.audioInput ?? 0);
        this.trace.totals.outputTokens += span.tokens.output + (span.tokens.audioOutput ?? 0);
        this.trace.totals.costUsd += span.costUsd;
      }
      if (span.kind === "llm" || span.kind === "guard" || span.kind === "verify") this.trace.totals.llmCalls++;
      if (span.kind === "tool") this.trace.totals.toolCalls++;
      this.trace.spans.push(span);
      return span;
    };
    return { span, end };
  }

  finish(): Trace {
    this.trace.totalMs = this.now();
    this.trace.spans.sort((a, b) => a.startMs - b.startMs);
    return this.trace;
  }
}
