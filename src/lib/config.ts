// Central runtime configuration. Everything model- or threshold-related is
// overridable via env so the deployed demo can be tuned without a code change.

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",

  // Chat agent: primary + fallback model (fallback is used after retries on
  // timeouts / 429 / 5xx so the user still gets an answer).
  chatModel: process.env.CHAT_MODEL ?? "gpt-4.1-mini",
  fallbackModel: process.env.FALLBACK_MODEL ?? "gpt-4o-mini",
  // Small, fast model for the input guardrail and the grounding verifier.
  guardModel: process.env.GUARD_MODEL ?? "gpt-4o-mini",
  embeddingModel: process.env.EMBEDDING_MODEL ?? "text-embedding-3-small",
  embeddingDims: 1536,

  realtimeModel: process.env.REALTIME_MODEL ?? "gpt-realtime-mini",
  realtimeVoice: process.env.REALTIME_VOICE ?? "marin",
  transcriptionModel: process.env.TRANSCRIPTION_MODEL ?? "gpt-4o-mini-transcribe",

  // Resilience
  llmTimeoutMs: num(process.env.LLM_TIMEOUT_MS, 20_000),
  llmRetries: num(process.env.LLM_RETRIES, 2),
  toolTimeoutMs: num(process.env.TOOL_TIMEOUT_MS, 4_000),
  maxAgentSteps: num(process.env.MAX_AGENT_STEPS, 8),

  // RAG grounding thresholds (cosine similarity, text-embedding-3-small).
  ragTopK: num(process.env.RAG_TOP_K, 4),
  ragMinScore: num(process.env.RAG_MIN_SCORE, 0.38), // below => chunk dropped
  ragHighConfidence: num(process.env.RAG_HIGH_CONFIDENCE, 0.5), // top score needed to answer confidently

  historyWindow: num(process.env.HISTORY_WINDOW, 16),

  // accept the REST endpoint too (…supabase.co/rest/v1/): the SDK wants the project root
  supabaseUrl: (process.env.SUPABASE_URL ?? "").trim().replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, ""),
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
};

export const hasSupabase = () => Boolean(config.supabaseUrl && config.supabaseServiceKey);
