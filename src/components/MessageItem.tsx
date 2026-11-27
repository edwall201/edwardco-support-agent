"use client";

import { useState } from "react";
import type { UIMessage } from "@/lib/client/ui-types";
import { ActivityIcon, CheckIcon, CopyIcon, MicIcon, RefreshIcon, ShieldIcon } from "./icons";
import { Markdown } from "./Markdown";
import { StepTimeline } from "./StepTimeline";

const Badge = ({ tone, children, title }: { tone: "ok" | "warn" | "plain"; children: React.ReactNode; title?: string }) => (
  <span
    title={title}
    className={`inline-flex items-center gap-1.5 rounded-[6px] px-2 py-0.5 text-[13px] ${
      tone === "ok" ? "bg-[var(--ok-soft)] text-[var(--ok-ink)]" : tone === "warn" ? "bg-[var(--warn-soft)] text-[var(--warn-ink)]" : "bg-[var(--chip)] text-[var(--ink-2)]"
    }`}
  >
    {children}
  </span>
);

export function MessageItem({ m, onRetry, onShowTrace }: { m: UIMessage; onRetry: (text: string) => void; onShowTrace: (id: string) => void }) {
  const [copied, setCopied] = useState(false);

  if (m.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] whitespace-pre-wrap rounded-[18px] bg-[color-mix(in_srgb,var(--ink)_7%,var(--bg))] px-4 py-2.5 text-[16px] leading-relaxed text-[var(--ink)]">
          {m.channel === "voice" && (
            <div className="mb-0.5 flex items-center gap-1.5 text-[13px] text-[var(--muted)]">
              <MicIcon width={12} height={12} /> {m.status === "streaming" ? "Listening" : "Spoken"}
            </div>
          )}
          {m.content || <span className="text-[var(--muted)]">…</span>}
        </div>
      </div>
    );
  }

  const live = m.status === "streaming";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  return (
    <div className="msg">
      {m.channel === "voice" && (
        <div className="mb-1.5 flex items-center gap-1.5 text-[13px] text-[var(--muted)]">
          <MicIcon width={12} height={12} /> Spoken reply
        </div>
      )}
      <StepTimeline steps={m.steps} live={live} />
      {m.content ? (
        <div className={`prose-answer ${m.status === "interrupted" ? "opacity-55" : ""}`}>
          <Markdown text={m.content} />
          {live && <span className="caret" aria-hidden />}
        </div>
      ) : (
        live &&
        !m.steps.length && (
          <div className="flex items-center gap-2 py-1 text-[15px] text-[var(--muted)]">
            <span className="spinner" /> Reading your message
          </div>
        )
      )}

      {(m.status === "interrupted" || m.verification?.status === "passed" || m.verification?.status === "failed" || m.escalation) && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {m.status === "interrupted" && <Badge tone="plain">Interrupted</Badge>}
          {m.verification?.status === "passed" && (
            <Badge tone="ok" title={m.verification.detail}>
              <ShieldIcon width={13} height={13} /> Grounded in policy
            </Badge>
          )}
          {m.verification?.status === "failed" && (
            <Badge tone="warn" title={m.verification.detail}>
              <ShieldIcon width={13} height={13} /> Unverified claims
            </Badge>
          )}
          {m.escalation && <Badge tone="plain">Ticket {m.escalation.ticketId}</Badge>}
        </div>
      )}

      {m.error && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-[var(--r-md)] border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-[14px] text-[var(--danger-ink)]">
          <span>
            {m.content ? "Partial answer. " : ""}
            {m.error.message}
          </span>
          {m.error.retryable && m.retryText && (
            <button onClick={() => onRetry(m.retryText!)} className="btn btn--secondary shrink-0">
              <RefreshIcon width={14} height={14} /> Try again
            </button>
          )}
        </div>
      )}

      {!live && (m.content || m.traceId) && (
        <div className="msg-actions -ml-2 mt-1.5 flex items-center gap-0.5">
          {m.content && (
            <button onClick={copy} className="icon-btn" aria-label={copied ? "Copied" : "Copy the answer"} title="Copy">
              {copied ? <CheckIcon width={15} height={15} /> : <CopyIcon width={15} height={15} />}
            </button>
          )}
          {m.traceId && (
            <button onClick={() => onShowTrace(m.traceId!)} className="icon-btn" title="See the trace">
              <ActivityIcon width={15} height={15} /> Trace
            </button>
          )}
        </div>
      )}
    </div>
  );
}
