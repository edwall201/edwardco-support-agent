"use client";

import type { ReactNode } from "react";

const ACCOUNTS = [
  { email: "alice@example.com", pin: "1234", plan: "Advisory, 20-hour block", note: "Bought 12 days ago, 14 hours unused" },
  { email: "bob@contoso.com", pin: "5678", plan: "Managed Services", note: "Active 12-month term, hit by INC-2291" },
  { email: "frank@example.net", pin: "2580", plan: "Retainer 20", note: "Month to month, 30 days' notice" },
  { email: "carol@globex.com", pin: "2468", plan: "Enterprise", note: "MSA in renewal, SSO enforced" },
  { email: "erin@initech.com", pin: "9999", plan: "Retainer 20", note: "Suspended for a late invoice" },
  { email: "dan@example.org", pin: "1357", plan: "No engagement", note: "Prospect" },
];

const PROMPTS = [
  { title: "Refund unused hours", text: "I'd like a refund for my unused advisory hours. alice@example.com, PIN 1234." },
  { title: "Claim an SLA credit", text: "Our alerts went down last week. Can we get a service credit? bob@contoso.com, PIN 5678." },
  { title: "Check a cancellation fee", text: "What happens if we cancel Managed Services before the term ends?" },
  { title: "Give notice on a retainer", text: "We want to end our retainer. frank@example.net, PIN 2580." },
  { title: "Speak to a person", text: "I'd like to talk to a person, please." },
];

/** Empty state: greeting centred, the composer in the middle, suggestions under it. */
export function WelcomePanel({ onPick, composer }: { onPick: (t: string) => void; composer: ReactNode }) {
  return (
    <section className="mx-auto flex min-h-full w-full max-w-[720px] flex-col justify-center py-10" aria-labelledby="welcome-h">
      <h1 id="welcome-h" className="text-center font-[family-name:var(--font-display)] text-[40px] leading-[1.05] tracking-[-0.01em] text-[var(--ink)] sm:text-[52px]">
        <span className="enter-line">
          <span style={{ ["--i" as string]: 0 }}>Support for Edward.co clients</span>
        </span>
      </h1>
      <p className="enter-after mx-auto mt-3 max-w-[52ch] text-center text-[16px] leading-relaxed text-[var(--muted)]" style={{ ["--i" as string]: 0 }}>
        Ask about your consulting hours, invoices, contracts or SLA. Retainer clients hear from a person within 4 business hours.
      </p>

      <div className="enter-dock mt-8">{composer}</div>

      <div className="enter-after mt-4" style={{ ["--i" as string]: 2 }}>
        <div className="flex flex-wrap justify-center gap-2">
        {PROMPTS.map((p) => (
          <button key={p.title} onClick={() => onPick(p.text)} title={p.text} className="btn btn--secondary !h-10 !rounded-full !px-4 !text-[14px] !text-[var(--ink-2)]">
            {p.title}
          </button>
        ))}
        </div>
      </div>

      <details className="enter-after mt-10 rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--surface)]" style={{ ["--i" as string]: 3 }}>
        <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-[14px] text-[var(--ink-2)] hover:text-[var(--ink)]">Demo client accounts (test data, not real Edward.co clients)</summary>
        <div className="overflow-x-auto border-t border-[var(--line)]">
          <table className="w-full min-w-[560px] text-left text-[14px]">
            <thead className="text-[13px] text-[var(--muted)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Email</th>
                <th className="px-4 py-2.5 font-medium">PIN</th>
                <th className="px-4 py-2.5 font-medium">Engagement</th>
                <th className="px-4 py-2.5 font-medium">Situation</th>
              </tr>
            </thead>
            <tbody>
              {ACCOUNTS.map((a) => (
                <tr key={a.email} className="border-t border-[var(--line)]">
                  <td className="px-4 py-2.5 font-[family-name:var(--font-code)] text-[13px] text-[var(--ink)]">{a.email}</td>
                  <td className="px-4 py-2.5 font-[family-name:var(--font-code)] text-[13px]">{a.pin}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-[var(--ink)]">{a.plan}</td>
                  <td className="px-4 py-2.5 text-[var(--muted)]">{a.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
