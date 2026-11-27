"use client";

import { useEffect, useRef, useState } from "react";
import type { Chaos } from "@/lib/types";
import { ZapIcon } from "./icons";

const TOOL_NAMES = ["any", "verify_identity", "get_subscription", "get_contract_status", "search_policies", "execute_action"];

function Options<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.v}
          role="radio"
          aria-checked={value === o.v}
          onClick={() => onChange(o.v)}
          className={`btn btn--secondary !h-9 !px-3 !text-[14px] ${value === o.v ? "is-on" : ""}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function ChaosMenu({ chaos, setChaos }: { chaos: Chaos; setChaos: (c: Chaos) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, []);
  const active = (chaos.llm ?? "none") !== "none" || (chaos.tool ?? "none") !== "none";

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Fault injection"
        className={`btn btn--secondary max-sm:!w-11 max-sm:!px-0 ${active ? "!border-[var(--warn)] !bg-[var(--warn-soft)] !text-[var(--warn-ink)]" : ""}`}
      >
        <ZapIcon width={16} height={16} /> <span className="hidden sm:inline">{active ? "Faults on" : "Inject faults"}</span>
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-[320px] max-w-[calc(100vw-32px)] space-y-4 rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--surface)] p-4">
          <div>
            <div className="text-[14px] font-medium text-[var(--ink)]">Language model (chat)</div>
            <p className="mb-2 mt-0.5 text-[13px] text-[var(--muted)]">One-off faults recover through a retry or the fallback model. An outage ends in an honest reply and a ticket.</p>
            <Options
              label="Language model fault"
              value={chaos.llm ?? "none"}
              onChange={(v) => setChaos({ ...chaos, llm: v })}
              options={[
                { v: "none", label: "Healthy" },
                { v: "timeout", label: "One timeout" },
                { v: "rate_limit", label: "One 429" },
                { v: "outage", label: "Outage" },
              ]}
            />
          </div>
          <div className="border-t border-[var(--line)] pt-4">
            <div className="text-[14px] font-medium text-[var(--ink)]">Account systems (chat and voice)</div>
            <p className="mb-2 mt-0.5 text-[13px] text-[var(--muted)]">A transient 503 succeeds on retry; a hard failure reaches the model as an error it must explain.</p>
            <Options
              label="Tool fault"
              value={chaos.tool ?? "none"}
              onChange={(v) => setChaos({ ...chaos, tool: v })}
              options={[
                { v: "none", label: "Healthy" },
                { v: "transient", label: "Transient 503" },
                { v: "hard", label: "Down" },
              ]}
            />
            <label className="mt-3 block text-[13px] text-[var(--muted)]" htmlFor="chaos-tool">
              Which tool
            </label>
            <select
              id="chaos-tool"
              value={chaos.toolName ?? "any"}
              onChange={(e) => setChaos({ ...chaos, toolName: e.target.value })}
              className="field mt-1 h-10 w-full rounded-[var(--r-sm)] border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-[14px] text-[var(--ink)]"
            >
              {TOOL_NAMES.map((n) => (
                <option key={n} value={n}>
                  {n === "any" ? "The first tool called" : n}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
