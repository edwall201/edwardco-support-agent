import OpenAI from "openai";
import type { ChatCompletionMessageParam, ChatCompletionTool } from "openai/resources/chat/completions";
import { config } from "./config";
import type { Tracer } from "./trace";
import { preview } from "./trace";
import type { Chaos } from "./types";

let client: OpenAI | null = null;
export function openai() {
  if (!config.openaiApiKey) throw new LlmError("OPENAI_API_KEY is not configured", "config", false);
  // SDK-level retries are disabled: we own retry/fallback so it is visible in traces.
  client ??= new OpenAI({ apiKey: config.openaiApiKey, maxRetries: 0 });
  return client;
}

export type LlmErrorKind = "timeout" | "rate_limit" | "upstream" | "config" | "aborted" | "bad_request" | "internal";

export class LlmError extends Error {
  constructor(
    message: string,
    public kind: LlmErrorKind,
    public retryable: boolean,
    public retryAfterMs?: number,
  ) {
    super(message);
  }
}

function classify(err: unknown, signal?: AbortSignal, timedOut?: boolean): LlmError {
  if (err instanceof LlmError) return err;
  if (timedOut) return new LlmError("LLM request timed out", "timeout", true);
  if (signal?.aborted) return new LlmError("Request aborted by client", "aborted", false);
  if (err instanceof OpenAI.APIError) {
    const status = err.status ?? 0;
    if (status === 429) {
      const ra = Number(err.headers?.get?.("retry-after"));
      return new LlmError("Upstream rate limit (429)", "rate_limit", true, Number.isFinite(ra) ? ra * 1000 : undefined);
    }
    if (status >= 500) return new LlmError(`Upstream error ${status}`, "upstream", true);
    if (status === 401) return new LlmError("Invalid OpenAI API key", "config", false);
    return new LlmError(err.message, "bad_request", false);
  }
  if (err instanceof Error && /timeout|ETIMEDOUT|ECONNRESET|fetch failed/i.test(err.message))
    return new LlmError(err.message, "timeout", true);
  // A bug in our own code is not an upstream outage: retrying or switching models won't fix it.
  if (err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError || err instanceof SyntaxError)
    return new LlmError(err.message, "internal", false);
  return new LlmError(err instanceof Error ? err.message : String(err), "upstream", true);
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      rej(new LlmError("aborted", "aborted", false));
    });
  });

export interface ChaosBudget {
  chaos: Chaos;
  llmInjected: boolean; // inject only once per turn so the retry/fallback path succeeds
}

async function maybeInjectLlmFault(budget: ChaosBudget | undefined) {
  if (!budget || budget.llmInjected) return;
  const mode = budget.chaos.llm ?? "none";
  if (mode === "none") return;
  if (mode !== "outage") budget.llmInjected = true; // "outage" keeps failing → full fallback UX
  if (mode === "timeout") {
    await sleep(1200);
    throw new LlmError("[chaos] simulated LLM timeout", "timeout", true);
  }
  if (mode === "rate_limit") throw new LlmError("[chaos] simulated 429 rate limit", "rate_limit", true, 600);
  if (mode === "outage") throw new LlmError("[chaos] simulated upstream outage (503)", "upstream", true);
}

export interface CompletionResult {
  content: string;
  toolCalls: { id: string; name: string; arguments: string }[];
  model: string;
  usage: { input: number; output: number; cachedInput: number };
}

interface CompletionOpts {
  label: string;
  messages: ChatCompletionMessageParam[];
  tools?: ChatCompletionTool[];
  toolChoice?: OpenAI.Chat.Completions.ChatCompletionToolChoiceOption;
  models?: string[]; // ordered: primary, fallback…
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  onToken?: (delta: string) => void;
  onRetry?: (info: { attempt: number; model: string; error: LlmError; nextModel: string; delayMs: number }) => void;
  tracer: Tracer;
  spanKind?: "llm" | "guard" | "verify";
  signal?: AbortSignal;
  chaos?: ChaosBudget;
  timeoutMs?: number;
}

/**
 * Streaming chat completion with:
 *  - idle timeout (reset on every chunk) so a stalled stream fails fast,
 *  - exponential backoff retries on retryable errors (honours Retry-After),
 *  - model fallback chain once retries on a model are exhausted,
 *  - no retry once tokens have reached the user (we'd duplicate text).
 * Every attempt becomes a trace span.
 */
export async function complete(o: CompletionOpts): Promise<CompletionResult> {
  const models = o.models ?? [config.chatModel, config.fallbackModel];
  const timeoutMs = o.timeoutMs ?? config.llmTimeoutMs;
  let attempt = 0;
  let lastErr: LlmError | undefined;

  for (let m = 0; m < models.length; m++) {
    const model = models[m];
    const triesOnThisModel = m === models.length - 1 ? config.llmRetries + 1 : config.llmRetries;
    for (let t = 0; t < triesOnThisModel; t++) {
      attempt++;
      const { end } = o.tracer.start(o.spanKind ?? "llm", o.label, {
        model,
        attempt,
        input: preview({ messages: o.messages, tools: o.tools?.map((x) => (x as { function: { name: string } }).function.name) }, 12000),
      });
      let emitted = false;
      const ctrl = new AbortController();
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          timedOut = true;
          ctrl.abort();
        }, timeoutMs);
      };
      const onOuterAbort = () => ctrl.abort();
      o.signal?.addEventListener("abort", onOuterAbort);
      try {
        await maybeInjectLlmFault(o.chaos);
        arm();
        const stream = await openai().chat.completions.create(
          {
            model,
            messages: o.messages,
            tools: o.tools?.length ? o.tools : undefined,
            tool_choice: o.tools?.length ? (o.toolChoice ?? "auto") : undefined,
            parallel_tool_calls: o.tools?.length ? false : undefined, // sequential => deterministic gating
            response_format: o.json ? { type: "json_object" } : undefined,
            max_completion_tokens: o.maxTokens ?? 900,
            temperature: o.temperature,
            stream: true,
            stream_options: { include_usage: true },
          },
          { signal: ctrl.signal },
        );
        let content = "";
        const calls: Record<number, { id: string; name: string; arguments: string }> = {};
        const usage = { input: 0, output: 0, cachedInput: 0 };
        for await (const chunk of stream) {
          arm();
          if (chunk.usage) {
            usage.input = chunk.usage.prompt_tokens;
            usage.output = chunk.usage.completion_tokens;
            usage.cachedInput = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
          }
          const d = chunk.choices[0]?.delta;
          if (!d) continue;
          if (d.content) {
            content += d.content;
            if (o.onToken) {
              emitted = true;
              o.onToken(d.content);
            }
          }
          for (const tc of d.tool_calls ?? []) {
            const c = (calls[tc.index] ??= { id: "", name: "", arguments: "" });
            if (tc.id) c.id = tc.id;
            if (tc.function?.name) c.name += tc.function.name;
            if (tc.function?.arguments) c.arguments += tc.function.arguments;
          }
        }
        clearTimeout(timer);
        const toolCalls = Object.values(calls);
        end({
          tokens: { input: usage.input, output: usage.output, cachedInput: usage.cachedInput },
          output: preview({ content, toolCalls }),
        });
        return { content, toolCalls, model, usage };
      } catch (raw) {
        clearTimeout(timer);
        const err = classify(raw, o.signal, timedOut);
        lastErr = err;
        const willRetry = err.retryable && !emitted && !o.signal?.aborted;
        end({ status: willRetry ? "retried" : "error", error: `${err.kind}: ${err.message}` });
        if (!willRetry) throw err;
        const isLastOnModel = t === triesOnThisModel - 1;
        if (isLastOnModel && m === models.length - 1) break;
        const nextModel = isLastOnModel ? models[m + 1] : model;
        const delayMs = err.retryAfterMs ?? Math.min(4000, 300 * 2 ** (attempt - 1)) + Math.random() * 150;
        o.onRetry?.({ attempt, model, error: err, nextModel, delayMs });
        await sleep(delayMs, o.signal);
      } finally {
        o.signal?.removeEventListener("abort", onOuterAbort);
      }
    }
  }
  throw lastErr ?? new LlmError("LLM unavailable", "upstream", false);
}

export async function embed(texts: string[]): Promise<{ vectors: number[][]; tokens: number }> {
  const res = await openai().embeddings.create({ model: config.embeddingModel, input: texts });
  return { vectors: res.data.map((d) => d.embedding), tokens: res.usage.prompt_tokens };
}
