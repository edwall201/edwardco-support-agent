import localIndex from "../../../data/index.json";
import { config } from "../config";
import { supabase } from "../db";
import { embed } from "../llm";

export interface RetrievedChunk {
  id: string;
  title: string;
  section: string;
  content: string;
  tiers: string[];
  score: number;
}

export interface RetrievalResult {
  query: string;
  tier: string;
  backend: "pgvector" | "local";
  chunks: RetrievedChunk[];
  topScore: number;
  confidence: "high" | "medium" | "low";
  embeddingTokens: number;
  droppedBelowThreshold: number;
}

type LocalChunk = { id: string; title: string; section: string; content: string; tiers: string[]; embedding: number[] };
const LOCAL = (localIndex as { chunks: LocalChunk[] }).chunks;

function cosine(a: number[], b: number[]) {
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

const entitled = (tiers: string[], tier: string) => tiers.includes("all") || tiers.includes(tier);

/**
 * Vector search over policy chunks, filtered to docs the customer's tier is
 * entitled to (unverified users only see tier="all" docs). Chunks below
 * RAG_MIN_SCORE are dropped; the top score determines a confidence band the
 * agent loop and the verifier use to decide whether to answer or escalate.
 */
export async function retrievePolicies(query: string, tier = "public"): Promise<RetrievalResult> {
  const { vectors, tokens } = await embed([query]);
  const qv = vectors[0];
  const k = config.ragTopK;
  let raw: RetrievedChunk[] = [];
  let backend: RetrievalResult["backend"] = "local";

  const db = supabase();
  if (db) {
    const { data, error } = await db.rpc("match_policy_chunks", {
      query_embedding: qv,
      match_count: k * 2,
      filter_tier: tier,
    });
    if (!error && Array.isArray(data)) {
      backend = "pgvector";
      raw = data.map((r: RetrievedChunk & { similarity: number }) => ({ ...r, score: r.similarity }));
    } else if (error) {
      console.warn("[rag] pgvector query failed, falling back to local index:", error.message);
    }
  }
  if (backend === "local") {
    raw = LOCAL.filter((c) => entitled(c.tiers, tier))
      .map((c) => ({ id: c.id, title: c.title, section: c.section, content: c.content, tiers: c.tiers, score: cosine(qv, c.embedding) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k * 2);
  }

  const kept = raw.filter((c) => c.score >= config.ragMinScore).slice(0, k);
  const topScore = raw[0]?.score ?? 0;
  const confidence = topScore >= config.ragHighConfidence ? "high" : kept.length ? "medium" : "low";
  return {
    query,
    tier,
    backend,
    chunks: kept.map((c) => ({ ...c, score: Number(c.score.toFixed(3)) })),
    topScore: Number(topScore.toFixed(3)),
    confidence,
    embeddingTokens: tokens,
    droppedBelowThreshold: raw.length - kept.length,
  };
}
