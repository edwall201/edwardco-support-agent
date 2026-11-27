/**
 * Ingest policy docs: chunk → embed → upsert into Supabase pgvector and
 * write data/index.json (local fallback index, used when Supabase is not
 * configured or unreachable).
 *
 *   npm run ingest            # chunk + embed + write both
 *   npm run ingest -- --dry   # print chunks only, no API calls
 */
import "dotenv/config";
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import OpenAI from "openai";
import { createClient } from "@supabase/supabase-js";
import { chunkMarkdown, type Chunk } from "../src/lib/rag/chunk";

const DIR = join(process.cwd(), "data", "policies");
const dry = process.argv.includes("--dry");
const MODEL = process.env.EMBEDDING_MODEL ?? "text-embedding-3-small";

async function main() {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".md"));
  const chunks: Chunk[] = files.flatMap((f) => chunkMarkdown(f.replace(/\.md$/, ""), readFileSync(join(DIR, f), "utf8")));

  console.log(`Chunked ${files.length} docs → ${chunks.length} chunks`);
  for (const c of chunks) console.log(`  ${c.id.padEnd(58)} ${String(c.wordCount).padStart(4)}w  tiers=${c.tiers.join(",")}`);
  if (dry) return;

  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY missing (put it in .env.local)");
  const openai = new OpenAI();
  const res = await openai.embeddings.create({ model: MODEL, input: chunks.map((c) => c.embedText) });
  const vectors = res.data.map((d) => d.embedding);
  console.log(`Embedded with ${MODEL}: ${res.usage.prompt_tokens} tokens`);

  writeFileSync(
    join(process.cwd(), "data", "index.json"),
    JSON.stringify({
      model: MODEL,
      builtAt: new Date().toISOString(),
      chunks: chunks.map((c, i) => ({
        id: c.id,
        title: c.title,
        section: c.section,
        content: c.content,
        tiers: c.tiers,
        // 6 decimals is plenty for cosine and keeps the file ~3x smaller
        embedding: vectors[i].map((x) => Number(x.toFixed(6))),
      })),
    }),
  );
  console.log("Wrote data/index.json");

  const url = (process.env.SUPABASE_URL ?? "").trim().replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.log("Supabase not configured — skipped pgvector upsert (local index will be used).");
    return;
  }
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const rows = chunks.map((c, i) => ({
    id: c.id,
    doc_id: c.docId,
    title: c.title,
    section: c.section,
    content: c.content,
    tiers: c.tiers,
    word_count: c.wordCount,
    embedding: vectors[i],
    updated_at: new Date().toISOString(),
  }));
  const { error } = await sb.from("policy_chunks").upsert(rows, { onConflict: "id" });
  if (error) throw error;
  // remove chunks for sections that no longer exist
  const ids = chunks.map((c) => `"${c.id}"`).join(",");
  await sb.from("policy_chunks").delete().not("id", "in", `(${ids})`);
  console.log(`Upserted ${rows.length} chunks into Supabase policy_chunks`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
