import localIndex from "../../../../data/index.json";
import { config, hasSupabase } from "@/lib/config";

import { connection } from "next/server";

export async function GET() {
  await connection(); // report runtime env, not build-time env
  return Response.json({
    ok: true,
    openai: Boolean(config.openaiApiKey),
    supabase: hasSupabase(),
    localIndexChunks: (localIndex as { chunks: unknown[] }).chunks.length,
    models: { chat: config.chatModel, fallback: config.fallbackModel, guard: config.guardModel, realtime: config.realtimeModel, embedding: config.embeddingModel },
    rag: { topK: config.ragTopK, minScore: config.ragMinScore, highConfidence: config.ragHighConfidence },
  });
}
