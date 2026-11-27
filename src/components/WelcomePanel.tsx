"use client";

import type { ReactNode } from "react";

const PROMPTS = [
  { title: "Refund unused hours", text: "I'd like a refund for my unused advisory hours. alice@example.com, PIN 1234." },
  { title: "Claim an SLA credit", text: "Our alerts went down last week. Can we get a service credit? bob@contoso.com, PIN 5678." },
  { title: "Check a cancellation fee", text: "What happens if we cancel Managed Services before the term ends?" },
  { title: "Give notice on a retainer", text: "We want to end our retainer. frank@example.net, PIN 2580." },
  { title: "Speak to a person", text: "I'd like to talk to a person, please." },
];

/** Empty state: greeting centred in the free space, suggestions sitting on the composer, composer 10vh above the bottom. */
export function WelcomePanel({ onPick, composer }: { onPick: (t: string) => void; composer: ReactNode }) {
  return (
    <section className="mx-auto flex min-h-full w-full max-w-[720px] flex-col pb-[10vh]" aria-labelledby="welcome-h">
      <div className="flex flex-1 flex-col justify-center py-10">
        <h1 id="welcome-h" className="text-center font-[family-name:var(--font-display)] text-[40px] leading-[1.05] tracking-[-0.01em] text-[var(--ink)] sm:text-[52px]">
          <span className="enter-line">
            <span style={{ ["--i" as string]: 0 }}>Support for Edward.co clients</span>
          </span>
        </h1>
        <p className="enter-after mx-auto mt-3 max-w-[52ch] text-center text-[16px] leading-relaxed text-[var(--muted)]" style={{ ["--i" as string]: 0 }}>
          Ask about your consulting hours, invoices, contracts or SLA. Retainer clients hear from a person within 4 business hours.
        </p>
      </div>

      <div className="enter-after mb-3" style={{ ["--i" as string]: 2 }}>
        <div className="flex flex-wrap justify-center gap-2">
          {PROMPTS.map((p) => (
            <button key={p.title} onClick={() => onPick(p.text)} title={p.text} className="btn btn--secondary !h-10 !rounded-full !px-4 !text-[14px] !text-[var(--ink-2)]">
              {p.title}
            </button>
          ))}
        </div>
      </div>

      <div className="enter-dock">{composer}</div>
    </section>
  );
}
