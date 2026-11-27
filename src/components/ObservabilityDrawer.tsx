"use client";

import { useMemo, useState } from "react";
import type { PublicSessionState, Span, Trace } from "@/lib/types";
import { CloseIcon } from "./icons";

const KIND_COLOR: Record<Span["kind"], string> = {
  guard: "var(--k-guard)",
  llm: "var(--k-llm)",
  realtime: "var(--k-llm)",
  tool: "var(--k-tool)",
  retrieval: "var(--k-rag)",
  verify: "var(--k-verify)",
  fallback: "var(--warn)",
};
const KIND_NAME: Record<string, string> = { guard: "Scope check", llm: "Model", retrieval: "Retrieval", tool: "Tool", verify: "Verifier" };

const fmtMs = (ms?: number) => (ms === undefined ? "—" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`);
const fmtUsd = (u: number) => (u === 0 ? "$0" : u < 0.0001 ? "<$0.0001" : `$${u.toFixed(4)}`);
const fmtNum = (n: number) => n.toLocaleString("en-US");
const mono = "font-[family-name:var(--font-code)] tabular-nums";

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[var(--r-sm)] border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5">
      <div className="text-[13px] text-[var(--muted)]">{label}</div>
      <div className={`mt-0.5 text-[20px] font-medium leading-tight text-[var(--ink)] ${mono}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[13px] leading-snug text-[var(--muted)]">{sub}</div>}
    </div>
  );
}

function SpanDetail({ s }: { s: Span }) {
  const pre = `mt-1.5 max-h-72 overflow-auto whitespace-pre-wrap rounded-[var(--r-sm)] bg-[var(--surface-2)] p-2.5 text-[13px] ${mono}`;
  return (
    <div className="mb-2 mt-1 space-y-2 rounded-[var(--r-sm)] border border-[var(--line)] p-2.5 text-[13px]">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[var(--ink-2)]">
        {s.model && <span>Model <b className="font-medium">{s.model}</b></span>}
        {s.attempt && <span>Attempt <b className="font-medium">{s.attempt}</b></span>}
        {s.tokens && (
          <span className={mono}>
            {fmtNum(s.tokens.input)} in{s.tokens.cachedInput ? ` (${fmtNum(s.tokens.cachedInput)} cached)` : ""} · {fmtNum(s.tokens.output)} out
            {s.tokens.audioInput || s.tokens.audioOutput ? ` · audio ${fmtNum(s.tokens.audioInput ?? 0)}/${fmtNum(s.tokens.audioOutput ?? 0)}` : ""}
          </span>
        )}
        {s.costUsd !== undefined && <span className={mono}>{fmtUsd(s.costUsd)}</span>}
      </div>
      {s.error && <div className="rounded-[var(--r-sm)] bg-[var(--danger-soft)] px-2.5 py-1.5 text-[var(--danger-ink)]">{s.error}</div>}
      {s.input !== undefined && (
        <details>
          <summary className="cursor-pointer text-[var(--muted)] hover:text-[var(--ink)]">{s.kind === "llm" || s.kind === "guard" || s.kind === "verify" ? "Prompt" : "Input"}</summary>
          <pre className={pre}>{typeof s.input === "string" ? s.input : JSON.stringify(s.input, null, 2)}</pre>
        </details>
      )}
      {s.output !== undefined && (
        <details>
          <summary className="cursor-pointer text-[var(--muted)] hover:text-[var(--ink)]">Output</summary>
          <pre className={pre}>{typeof s.output === "string" ? s.output : JSON.stringify(s.output, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}

function TraceCard({ t, open, onToggle }: { t: Trace; open: boolean; onToggle: () => void }) {
  const [spanOpen, setSpanOpen] = useState<string | null>(null);
  const total = Math.max(1, t.totalMs);
  const errors = t.spans.filter((s) => s.status === "error" || s.status === "retried").length;
  return (
    <div id={`trace-${t.id}`} className={`rounded-[var(--r-md)] border bg-[var(--surface)] ${open ? "border-[var(--line-strong)]" : "border-[var(--line)]"}`}>
      <button onClick={onToggle} aria-expanded={open} className="w-full px-3.5 py-3 text-left">
        <div className="flex items-center gap-2 text-[13px] text-[var(--muted)]">
          <span className="rounded-[6px] bg-[var(--chip)] px-1.5 py-px text-[var(--ink-2)]">{t.channel === "voice" ? "Voice" : "Chat"}</span>
          <span className={mono}>{new Date(t.startedAt).toLocaleTimeString()}</span>
          {errors > 0 && <span className="rounded-[6px] bg-[var(--warn-soft)] px-1.5 text-[var(--warn-ink)]">{errors} retried or failed</span>}
          <span className={`ml-auto font-medium text-[var(--ink)] ${mono}`}>{fmtMs(t.totalMs)}</span>
        </div>
        <div className="mt-1.5 truncate text-[15px] text-[var(--ink)]">{t.userText || "Voice turn"}</div>
        <div className={`mt-1 flex flex-wrap gap-x-3 text-[13px] text-[var(--muted)] ${mono}`}>
          <span>
            {t.channel === "voice" ? "first audio" : "first token"} {fmtMs(t.ttftMs)}
          </span>
          <span>
            {fmtNum(t.totals.inputTokens)} → {fmtNum(t.totals.outputTokens)} tokens
          </span>
          <span>{fmtUsd(t.totals.costUsd)}</span>
        </div>
      </button>
      {open && (
        <div className="border-t border-[var(--line)] px-3.5 py-2.5">
          <div className="space-y-0.5">
            {t.spans.map((s) => (
              <div key={s.id}>
                <button onClick={() => setSpanOpen((o) => (o === s.id ? null : s.id))} aria-expanded={spanOpen === s.id} className="group flex min-h-[32px] w-full items-center gap-2.5 text-left text-[13px]">
                  <span className="w-[128px] shrink-0 truncate text-[var(--ink-2)] group-hover:text-[var(--ink)]" title={s.name}>
                    {s.status === "error" ? "✕ " : s.status === "retried" ? "↻ " : ""}
                    {s.name}
                  </span>
                  <span className="relative h-3 flex-1 rounded-[3px] bg-[var(--chip)]">
                    <span
                      className="absolute top-0 h-full rounded-[3px]"
                      style={{
                        left: `${(s.startMs / total) * 100}%`,
                        width: `${Math.max(1.5, (s.durationMs / total) * 100)}%`,
                        background: s.status === "error" || s.status === "retried" ? "var(--danger)" : KIND_COLOR[s.kind],
                        opacity: s.status === "skipped" ? 0.4 : 1,
                      }}
                    />
                  </span>
                  <span className={`w-14 shrink-0 text-right text-[var(--muted)] ${mono}`}>{fmtMs(s.durationMs)}</span>
                </button>
                {spanOpen === s.id && <SpanDetail s={s} />}
              </div>
            ))}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-[var(--muted)]">
            {(["guard", "llm", "retrieval", "tool", "verify"] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-[2px]" style={{ background: KIND_COLOR[k] }} />
                {KIND_NAME[k]}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ObservabilityDrawer({
  open,
  onClose,
  traces,
  openId,
  setOpenId,
  state,
}: {
  open: boolean | null; // null = auto (visible on desktop, hidden on mobile)
  onClose: () => void;
  traces: Trace[];
  openId: string | null;
  setOpenId: (fn: (id: string | null) => string | null) => void;
  state: PublicSessionState;
}) {
  const totals = useMemo(() => {
    const n = traces.length || 1;
    const sum = traces.reduce(
      (a, t) => ({
        tin: a.tin + t.totals.inputTokens,
        tout: a.tout + t.totals.outputTokens,
        cost: a.cost + t.totals.costUsd,
        ms: a.ms + t.totalMs,
        ttft: a.ttft + (t.ttftMs ?? 0),
        ttftN: a.ttftN + (t.ttftMs !== undefined ? 1 : 0),
        llm: a.llm + t.totals.llmCalls,
        tools: a.tools + t.totals.toolCalls,
        errs: a.errs + t.spans.filter((s) => s.status === "error" || s.status === "retried").length,
      }),
      { tin: 0, tout: 0, cost: 0, ms: 0, ttft: 0, ttftN: 0, llm: 0, tools: 0, errs: 0 },
    );
    const sorted = traces.map((t) => t.totalMs).sort((a, b) => a - b);
    const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
    return { ...sum, avgMs: sum.ms / n, avgTtft: sum.ttftN ? sum.ttft / sum.ttftN : undefined, p95 };
  }, [traces]);

  const state3 = open === null ? "auto" : String(open);
  return (
    <>
    <div className="drawer-backdrop" data-open={state3} onClick={onClose} aria-hidden />
    <div className="drawer-shell" data-open={state3}>
    <aside className="drawer flex flex-col border-l border-[var(--line)] bg-[var(--surface-2)]" aria-label="Observability">
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--line)] bg-[var(--surface)] px-4">
        <div>
          <h2 className="text-[16px] font-medium text-[var(--ink)]">Observability</h2>
          <p className="text-[13px] text-[var(--muted)]">Prompt traces, latency, tokens and estimated cost</p>
        </div>
        <button onClick={onClose} className="btn btn--secondary btn--icon" aria-label="Close observability" data-drawer-close>
          <CloseIcon />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Turns" value={String(traces.length)} sub={`${totals.llm} model · ${totals.tools} tool calls`} />
          <Stat label="Estimated cost" value={fmtUsd(totals.cost)} sub={traces.length ? `${fmtUsd(totals.cost / traces.length)} a turn` : undefined} />
          <Stat label="Latency" value={fmtMs(traces.length ? totals.avgMs : undefined)} sub={`average · p95 ${fmtMs(totals.p95)}`} />
          <Stat label="First token" value={fmtMs(totals.avgTtft)} sub="chat token or voice audio" />
          <Stat label="Tokens" value={fmtNum(totals.tin + totals.tout)} sub={`${fmtNum(totals.tin)} in · ${fmtNum(totals.tout)} out`} />
          <Stat label="Recovered" value={String(totals.errs)} sub="retries and failed spans" />
        </div>

        <div className="rounded-[var(--r-sm)] border border-[var(--line)] bg-[var(--surface)] p-3.5 text-[14px] text-[var(--ink-2)]">
          <h3 className="mb-1.5 text-[13px] text-[var(--muted)]">Session memory, shared by chat and voice</h3>
          <dl className="grid grid-cols-[96px_1fr] gap-y-1">
            <dt className="text-[var(--muted)]">Client</dt>
            <dd>{state.verifiedCustomerId ? `${state.customerName} (${state.verifiedCustomerId})` : "Not verified"}</dd>
            <dt className="text-[var(--muted)]">Engagement</dt>
            <dd>{state.tier ?? "—"}</dd>
            <dt className="text-[var(--muted)]">Contract</dt>
            <dd>{state.contractStatus ?? "—"}</dd>
            <dt className="text-[var(--muted)]">Actions</dt>
            <dd>{state.actions.length ? state.actions.map((a) => `${a.action} (${a.id})`).join(", ") : "—"}</dd>
            <dt className="text-[var(--muted)]">Tickets</dt>
            <dd>{state.escalations.length ? state.escalations.map((e) => e.ticketId).join(", ") : "—"}</dd>
          </dl>
        </div>

        <div className="space-y-2">
          <h3 className="text-[13px] text-[var(--muted)]">Turns, newest first</h3>
          {traces.length === 0 && <p className="py-6 text-center text-[14px] text-[var(--muted)]">Send a message or start a voice call to see its trace here.</p>}
          {[...traces].reverse().map((t) => (
            <TraceCard key={t.id} t={t} open={openId === t.id} onToggle={() => setOpenId((o) => (o === t.id ? null : t.id))} />
          ))}
        </div>
      </div>
    </aside>
    </div>
    </>
  );
}
