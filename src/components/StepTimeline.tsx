"use client";

import { useState } from "react";
import type { Step } from "@/lib/types";
import { CheckIcon, ChevronIcon } from "./icons";

const KIND_LABEL: Record<Step["kind"], string> = {
  guard: "Scope",
  think: "Reasoning",
  tool: "Tool",
  retrieval: "Policy search",
  verify: "Verification",
  fallback: "Recovery",
  escalation: "Handover",
};

function StatusMark({ status }: { status: Step["status"] }) {
  if (status === "running") return <span className="spinner shrink-0" />;
  if (status === "done") return <CheckIcon width={14} height={14} className="shrink-0 text-[var(--ok)]" />;
  return <span className={`size-2 shrink-0 rounded-full ${status === "warning" ? "bg-[var(--warn)]" : "bg-[var(--danger)]"}`} />;
}

/** One quiet line ("Checked your account · 6 steps") that opens into a threaded list. */
export function StepTimeline({ steps, live }: { steps: Step[]; live: boolean }) {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  if (!steps.length) return null;
  const open = userOpen ?? live; // open while working, folds away when the answer arrives
  const running = steps.find((s) => s.status === "running");
  const issues = steps.filter((s) => s.status === "warning" || s.status === "error").length;
  const tools = steps.filter((s) => s.kind === "tool" || s.kind === "retrieval" || s.kind === "escalation").length;
  const summary = live && running ? `${running.label}…` : `Worked through ${steps.length} steps · ${tools} tool call${tools === 1 ? "" : "s"}`;

  return (
    <div className="mb-3">
      <button onClick={() => setUserOpen(!open)} aria-expanded={open} className="group -ml-1 inline-flex min-h-[36px] items-center gap-2 rounded-[var(--r-sm)] px-1 text-left text-[14px] text-[var(--muted)] hover:text-[var(--ink)]">
        {live && running ? <span className="spinner" /> : null}
        <span className={live && running ? "text-[var(--ink-2)]" : ""}>{summary}</span>
        {issues > 0 && !live && <span className="rounded-[6px] bg-[var(--warn-soft)] px-1.5 text-[13px] text-[var(--warn-ink)]">{issues} recovered or flagged</span>}
        <ChevronIcon className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`} width={14} height={14} />
      </button>
      {open && (
        <ol className="ml-[7px] mt-1 border-l border-[var(--line)] pl-4">
          {steps.map((s) => {
            const hasDetail = Boolean(s.detail || s.args || s.result);
            return (
              <li key={s.id}>
                <button
                  disabled={!hasDetail}
                  onClick={() => setExpanded((e) => (e === s.id ? null : s.id))}
                  aria-expanded={hasDetail ? expanded === s.id : undefined}
                  className="flex min-h-[32px] w-full items-center gap-2.5 rounded-[var(--r-sm)] px-1.5 text-left text-[14px] enabled:hover:bg-[var(--chip)]"
                >
                  <StatusMark status={s.status} />
                  <span className="w-[92px] shrink-0 text-[13px] text-[var(--muted)]">{KIND_LABEL[s.kind]}</span>
                  <span className={`min-w-0 flex-1 truncate ${s.status === "running" ? "text-[var(--ink)]" : "text-[var(--ink-2)]"}`}>{s.label}</span>
                  {s.durationMs !== undefined && (
                    <span className="shrink-0 font-[family-name:var(--font-code)] text-[13px] tabular-nums text-[var(--muted)]">
                      {s.durationMs < 1000 ? `${s.durationMs} ms` : `${(s.durationMs / 1000).toFixed(1)} s`}
                    </span>
                  )}
                </button>
                {expanded === s.id && (
                  <div className="mb-1.5 ml-[30px] space-y-1.5 rounded-[var(--r-sm)] bg-[var(--surface)] p-2.5 font-[family-name:var(--font-code)] text-[13px] text-[var(--ink-2)]">
                    {s.detail && <div className="whitespace-pre-wrap font-[family-name:var(--font-body)]">{s.detail}</div>}
                    {s.args !== undefined && <pre className="max-h-40 overflow-auto whitespace-pre-wrap">args: {JSON.stringify(s.args, null, 2)}</pre>}
                    {s.result !== undefined && <pre className="max-h-56 overflow-auto whitespace-pre-wrap">result: {JSON.stringify(s.result, null, 2)}</pre>}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
