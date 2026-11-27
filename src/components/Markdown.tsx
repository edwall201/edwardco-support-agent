import { Fragment, type ReactNode } from "react";

// Minimal, dependency-free Markdown renderer for agent replies: paragraphs,
// bullet/numbered lists, **bold**, `code`, horizontal rules, and policy
// citations like [refund-policy#eligibility-window] rendered as pills.

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[a-z0-9-]+#[a-z0-9-]+\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${key}-${i++}`;
    if (tok.startsWith("**")) out.push(<strong key={k}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("`")) out.push(<code key={k} className="rounded bg-[var(--chip)] px-1 py-0.5 font-[family-name:var(--font-code)] text-[0.88em]">{tok.slice(1, -1)}</code>);
    else
      out.push(
        <span key={k} title={tok.slice(1, -1)} className="mx-0.5 inline-flex items-center rounded-[6px] border border-[var(--line)] bg-[var(--chip)] px-1.5 align-baseline text-[13px] font-medium text-[var(--ink-2)]">
          {tok.slice(1, -1).split("#")[0].replace(/-/g, " ")}
        </span>,
      );
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const blocks = text.replace(/\r\n/g, "\n").split(/\n{2,}/);
  return (
    <div className="space-y-2.5 leading-relaxed">
      {blocks.map((b, bi) => {
        const lines = b.split("\n").filter((l) => l.trim() !== "");
        if (!lines.length) return null;
        if (lines.length === 1 && /^-{3,}$/.test(lines[0].trim())) return <hr key={bi} className="border-[var(--line)]" />;
        if (lines.every((l) => /^\s*[-*•]\s+/.test(l)))
          return (
            <ul key={bi} className="list-disc space-y-1 pl-5">
              {lines.map((l, li) => (
                <li key={li}>{inline(l.replace(/^\s*[-*•]\s+/, ""), `${bi}-${li}`)}</li>
              ))}
            </ul>
          );
        if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l)))
          return (
            <ol key={bi} className="list-decimal space-y-1 pl-5">
              {lines.map((l, li) => (
                <li key={li}>{inline(l.replace(/^\s*\d+[.)]\s+/, ""), `${bi}-${li}`)}</li>
              ))}
            </ol>
          );
        return (
          <p key={bi}>
            {lines.map((l, li) => (
              <Fragment key={li}>
                {li > 0 && <br />}
                {inline(l.replace(/^#{1,6}\s+/, ""), `${bi}-${li}`)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
