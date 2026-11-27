// Heading-aware chunker for policy markdown.
//
// Strategy (see README "Chunking choices"):
//  1. One chunk per H2 section — policy docs are written so that a section is
//     one self-contained rule ("Eligibility window", "Annual contracts"…), which
//     is exactly the unit we want to cite.
//  2. Sections longer than MAX_WORDS are split on block boundaries (paragraph,
//     list, table) with a one-block overlap so a rule is never cut mid-sentence.
//  3. Every chunk is embedded with a breadcrumb header ("Refund Policy >
//     Annual plans") — contextual headers noticeably improve recall for short
//     sections whose body never repeats the topic word.
//  4. Tier metadata from frontmatter is copied to every chunk so retrieval can
//     filter to docs the verified customer's plan is entitled to.

export interface Chunk {
  id: string; // docId#section-slug[-n]
  docId: string;
  title: string;
  section: string;
  content: string;
  tiers: string[];
  embedText: string;
  wordCount: number;
}

const MAX_WORDS = 220;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

export function parseFrontmatter(md: string): { meta: Record<string, string | string[]>; body: string } {
  const m = md.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) return { meta: {}, body: md };
  const meta: Record<string, string | string[]> = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (!kv) continue;
    const v = kv[2].trim();
    meta[kv[1]] = v.startsWith("[") ? v.slice(1, -1).split(",").map((x) => x.trim()) : v;
  }
  return { meta, body: m[2] };
}

function splitBlocks(text: string): string[] {
  // A "block" = paragraph, a contiguous list, or a contiguous table.
  return text
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
}

export function chunkMarkdown(docId: string, md: string): Chunk[] {
  const { meta, body } = parseFrontmatter(md);
  const title = (meta.title as string) ?? docId;
  const tiers = ((meta.tiers as string[]) ?? ["all"]).map((t) => t.toLowerCase());

  const sections: { heading: string; text: string }[] = [];
  let current: { heading: string; text: string } | null = null;
  for (const line of body.split("\n")) {
    if (/^#\s/.test(line)) continue; // H1 = doc title, already in breadcrumb
    const h2 = line.match(/^##\s+(.*)/);
    if (h2) {
      if (current) sections.push(current);
      current = { heading: h2[1].trim(), text: "" };
    } else {
      current ??= { heading: "Overview", text: "" };
      current.text += line + "\n";
    }
  }
  if (current) sections.push(current);

  const chunks: Chunk[] = [];
  for (const s of sections) {
    const text = s.text.trim();
    if (!text) continue;
    const blocks = splitBlocks(text);
    const groups: string[][] = [];
    let g: string[] = [];
    for (const b of blocks) {
      if (g.length && words([...g, b].join(" ")) > MAX_WORDS) {
        groups.push(g);
        g = [g[g.length - 1]]; // one-block overlap
      }
      g.push(b);
    }
    if (g.length) groups.push(g);

    groups.forEach((grp, i) => {
      const content = grp.join("\n\n");
      const id = `${docId}#${slug(s.heading)}${groups.length > 1 ? `-${i + 1}` : ""}`;
      chunks.push({
        id,
        docId,
        title,
        section: s.heading,
        content,
        tiers,
        embedText: `${title} > ${s.heading}\n\n${content}`,
        wordCount: words(content),
      });
    });
  }
  return chunks;
}
