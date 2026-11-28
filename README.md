# Eddie: a Customer Support AI Agent (chat + realtime voice)

Eddie is a full-stack client support agent for **Edward.co**, a technology consulting firm (advisory hours, retainers, managed cloud services, enterprise partnerships). Clients can **chat** (streamed over SSE) or **talk** (OpenAI Realtime over WebRTC, with barge-in). In either mode Eddie verifies the client, checks their engagement tier and contract, retrieves tier-specific policy from a vector DB, takes a simulated account action, and hands over to a person when it isn't confident.

> The policies in `data/policies` and the client accounts in `src/lib/tools/mockdb.ts` are **demo data** written for this prototype, not Edward.co's real terms. Swap in the real documents and re-run `npm run ingest`. Each step streams to the UI as it runs. An observability drawer shows the prompt trace, latency, token counts and estimated cost for every turn.

> **Live demo:** [edwardco-support-agent.vercel.app](https://edwardco-support-agent.vercel.app) · **Loom:** `<your-loom-url>`

| | |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, Tailwind v4 |
| Backend | Next.js Route Handlers (Node runtime), deployed on Vercel |
| LLM | OpenAI `gpt-4.1-mini` (agent) → `gpt-4o-mini` (fallback), `gpt-4o-mini` (guard + verifier) |
| Voice | OpenAI Realtime (`gpt-realtime-mini`) via WebRTC, semantic VAD, `gpt-4o-mini-transcribe` |
| RAG | `text-embedding-3-small` → Supabase **pgvector** (HNSW, cosine), with a bundled local index as fallback |
| Orchestration | Custom state machine (no framework), see [`src/lib/agent/loop.ts`](src/lib/agent/loop.ts) |
| Memory | Supabase `support_sessions` (JSONB), shared by chat and voice |

---

## 1. Architecture

```
                    ┌─────────────────────────── Browser ────────────────────────────┐
                    │  Chat UI (SSE reader)        Voice UI (WebRTC + WebAudio)      │
                    │  live step timeline          waveform · live captions · barge-in│
                    │  Observability drawer  ◄── traces from both channels           │
                    └──────┬─────────────────────────────┬───────────────┬───────────┘
              POST /api/chat (SSE)        POST /api/realtime/session    │ SDP + audio (WebRTC)
                           │               (ephemeral key + memory)     ▼
┌──────────────────────────▼───────────────┐    │         ┌──────────────────────────┐
│ Agent state machine (per chat turn)      │    │         │  OpenAI Realtime API     │
│  GUARD → REASON ⇄ ACT → VERIFY → RESPOND │    │         │  speech↔speech, tools    │
│     └────────── FALLBACK / ESCALATE ─────┤    │         └────────────┬─────────────┘
└──────┬─────────────────┬─────────────────┘    │      function_call events (data channel)
       │                 │                      │                      │
       ▼                 ▼                      ▼                      ▼
┌─────────────┐  ┌────────────────────┐  ┌──────────────────────────────────────────┐
│ OpenAI chat │  │ Tool executor      │◄─┤ POST /api/tools (voice relays tool calls)│
│ retry +     │  │ gating · timeouts  │  └──────────────────────────────────────────┘
│ fallback    │  │ retry · fault inj. │
└─────────────┘  └───┬──────────┬─────┘
                     │          │
          ┌──────────▼──┐  ┌────▼──────────────────────────┐
          │ Mock CRM /  │  │ Supabase                       │
          │ billing /   │  │  policy_chunks (pgvector)      │
          │ contracts   │  │  support_sessions (memory)     │
          └─────────────┘  └────────────────────────────────┘
```

### Why two transport paths
- **Chat** goes through my server, which owns the whole loop. That lets me add an input guardrail, a post-answer grounding verifier, retries and model fallback, and stream every step over **SSE**. I chose SSE over WebSockets because the traffic is one-way and request-scoped, it works on serverless without sticky connections, and it reconnects with plain `fetch`.
- **Voice** connects the browser **directly to OpenAI Realtime over WebRTC**, using a short-lived client secret that my server mints. This gives the lowest latency and native echo cancellation, and the server truncates audio when the user barges in. A server relay would add a hop and work against Vercel's function limits. **Every tool call still runs on my server** (`/api/tools`) against the same session state, so identity gating and business rules are identical in both modes.

---

## 2. Multi-step tool orchestration

The agent is a **hand-rolled state machine** (`GUARD → REASON ⇄ ACT → VERIFY → RESPOND`, plus `FALLBACK` and `ESCALATE`), not LangGraph or Mastra. With only a few states, an explicit loop is easier to read, trace and fault-inject, and every transition emits an SSE `step` event and a trace span.

| Tool | Purpose |
|---|---|
| `verify_identity(email, pin)` | Verify the customer. Locks after 3 failed attempts. |
| `get_subscription(customer_id)` | Engagement tier (prospect / advisory / retainer / managed / enterprise), plan, payment status, last invoice, prepaid or monthly hours |
| `get_contract_status(customer_id)` | Contract type and status (`active / in_renewal / expired / suspended`), term, engagement lead |
| `search_policies(query)` | RAG over policies, **filtered to the verified tier** |
| `execute_action(action, confirmed_by_user)` | refund unused prepaid hours / cancel engagement / auto-renew off / SLA credit / portal 2FA reset |
| `escalate_to_human(reason, summary, priority)` | Creates a ticket with the expected response time for the customer's tier |

**Guardrails live in code, not only in the prompt** ([`src/lib/tools/index.ts`](src/lib/tools/index.ts)):
- Account tools return `AUTH_REQUIRED` until identity is verified. A `customer_id` that doesn't match the session returns `FORBIDDEN`, so the model can't read another customer's account.
- `execute_action` returns `PRECONDITION_FAILED` unless subscription **and** contract were both fetched first, which forces the verify → tier → contract chain.
- Actions use a **two-phase commit**. The first call with `confirmed_by_user=false` returns a *preview* (for example, "ETF $18,000 = 50% × 8 remaining months × $4,500"). The model must ask the customer and call again with `true`.
- Business rules (unused prepaid hours refundable within 30 days, retainer fees non-refundable, one refund per 12 months, 30 days' notice on retainers, 50% ETF on Managed Services terms, Enterprise changes must escalate, suspended accounts are blocked, SSO-managed 2FA) are enforced by the tool. The model's interpretation can't override them.
- Loop guard: an identical repeated call within one turn is skipped, and a step budget (8) ends in escalation.

---

## 3. RAG and grounding

**Corpus:** 12 policy and guide docs in [`data/policies`](data/policies) (engagement models, refunds, contracts, invoices, SLA credits, security, deliverables, project delivery, and tier-specific retainer, managed-services and enterprise guides). Each doc's frontmatter lists the tiers it applies to (`tiers: [managed, enterprise]`).

### Chunking choices
1. **One chunk per H2 section.** I wrote the policy docs so that each section is a single rule ("Eligibility window", "Annual contracts"). That is the right unit both to retrieve and to cite, so the citation `[refund-policy#eligibility-window]` points at exactly one rule.
2. **Size cap and overlap:** a section longer than ~220 words is split on block boundaries (paragraph, list or table) with a one-block overlap. Rules are never cut mid-sentence, and tables stay whole.
3. **Contextual header:** each chunk is embedded as `"<Doc title> > <Section>\n\n<body>"`. Short sections like "Downgrades" often never repeat their topic words in the body, so the breadcrumb helps recall.
4. **Tier metadata is copied onto every chunk.** At query time, pgvector filters `WHERE 'all' = ANY(tiers) OR <tier> = ANY(tiers)`. Unverified users only see public docs, and an Enterprise admin guide never reaches a Free customer.

The result is 53 chunks of roughly 30–110 words each. Run `npm run ingest -- --dry` to inspect them.

**Why not fixed 512-token windows?** On a small, well-structured policy corpus, fixed windows mix unrelated rules into one chunk. That dilutes the similarity score and makes citations vague. If the corpus grew to thousands of loosely structured docs (help-centre articles, tickets), I would move to recursive splitting plus hybrid BM25 search plus a reranker (see trade-offs).

### Confidence and escalation (three layers)
1. **Retrieval threshold.** Chunks below `RAG_MIN_SCORE` (0.38 cosine) are dropped. The top score maps to a confidence band: `high ≥ 0.50`, then `medium`, then `low` (nothing above the floor). The tool result carries explicit guidance. On `low`, the model is told not to answer from general knowledge and to clarify or escalate.
2. **Input guardrail.** `gpt-4o-mini`, plus a regex pre-filter for obvious prompt injection, classifies each message as support, smalltalk, out_of_scope, prompt_injection or abusive, and flags when the customer wants a human. Out-of-scope messages get a polite canned reply and never enter the tool loop.
3. **Secondary verification.** After the answer streams, a separate verifier model checks every factual claim against the evidence actually retrieved in this turn (policy chunks plus tool results). If it finds unsupported claims, the UI marks the answer *unverified*, appends a disclaimer, and **automatically opens an escalation ticket**. Passing answers get a "grounded" badge.

The guard and verifier both **fail open** if they are unavailable, and the trace shows it. Blocking every message during a guard-model outage would be a worse experience, and the tool-level rules still apply.

---

## 4. Resilience

| Failure | Handling |
|---|---|
| LLM timeout | Idle timeout that resets on every streamed chunk, then retry with exponential backoff and jitter |
| 429 rate limit | Honours `Retry-After`, retries, then falls back to `FALLBACK_MODEL` |
| 5xx / full outage | Retries are exhausted, then a deterministic, honest message plus an **auto-escalation ticket**, so the customer doesn't need to repeat themselves |
| Mid-stream failure | **No retry once tokens have reached the user**, to avoid duplicated text. The partial answer is marked as degraded. |
| Tool failure or timeout | One retry for retryable errors. If it still fails, the model gets a structured error plus guidance ("tell the customer what you couldn't check, offer escalation"). |
| Browser stream stalls | 45 s client idle timeout, then an error bubble with a **Retry** button that re-sends without duplicating the message |
| Voice connection drops or mic is denied | Switches back to chat automatically with a notice. Memory is kept. |

**Fault injection (developer tools button → Inject faults)** makes these paths demoable. For the LLM: timeout ×1, 429 ×1, full outage. For tools: transient 503 or hard down, targeted at any tool. Each retry and fallback appears in both the step timeline and the trace waterfall.

---

## 5. Session memory across chat and voice

- `support_sessions` stores `messages[]` (with a `channel` field) and `state` (verified customer, tier, contract, executed actions, escalations).
- **Chat → voice:** the Realtime session is minted with instructions that include the current `SESSION STATE` and the last 12 turns. Eddie picks up mid-conversation, and an already-verified customer is not asked to verify again.
- **Voice → chat:** final user and assistant transcripts are written to the same session as they complete, and tool calls from voice mutate the same `state`. Interrupted replies are stored as `…[interrupted]`, so the model knows what the customer didn't hear.
- Only final text and compact state go into memory, not raw tool payloads. That keeps the prompt small and cacheable.

---

## 6. Voice: interruption handling

- `semantic_vad` with `interrupt_response: true`. When the customer starts speaking while Eddie is talking, the server cancels the response and truncates the unplayed audio. The client sees `input_audio_buffer.speech_started` while a response is active, marks that reply **interrupted** in the UI, and shows the live user caption right away.
- The manual **Interrupt** button sends `response.cancel` plus `output_audio_buffer.clear`.
- The waveform reads two `AnalyserNode`s (microphone and remote stream) and draws whichever speaker is active, in a different colour for each.
- **Voice latency** (end of user speech → first audio frame) is shown live and recorded in the trace. Realtime `response.done` usage (text and audio tokens) is priced into the cost estimate.

---

## 7. Observability

Every chat turn and voice turn produces a `Trace` made of spans (`guard`, `llm`, `retrieval`, `tool`, `verify`, `realtime`). Each span records its start offset, duration, model, attempt number, tokens (input, cached input, output, audio), estimated cost, the full prompt (`messages` plus tool list), output, and any error. The drawer (developer tools button → Observability) shows:
- session KPIs: turns, estimated cost, average and p95 latency, average TTFT or first audio, total tokens, recovered failures
- a per-turn **waterfall**. Click a span to see its prompt and output JSON.
- live session memory

Costs use list prices in [`src/lib/pricing.ts`](src/lib/pricing.ts) and are **estimates**.

---

## 8. Key trade-offs

| Decision | Upside | Cost / what I'd do next |
|---|---|---|
| Custom state machine instead of LangGraph | Small, explicit, every transition traced and fault-injectable | No built-in checkpointing or human-in-the-loop resume. Fine at this size; I'd adopt LangGraph for branching sub-agents. |
| Stream first, verify after | Users see the first token in about 1 s instead of waiting for verification | An ungrounded claim is visible briefly before the warning appears. For high-stakes flows (refund amounts) I'd buffer and verify before streaming. |
| Direct WebRTC to Realtime | Lowest latency, native barge-in | The voice path can't run my post-answer verifier. It relies on the same gated tools and confidence bands, and on prompt rules. Next step: a server-side sideband connection to audit voice turns. |
| Section-based chunking | Precise citations, high similarity on rule-shaped questions | Depends on well-authored docs. Messy corpora need recursive splitting, hybrid BM25, and a reranker. |
| pgvector (Supabase) | One managed service for vectors *and* memory, SQL tier filters | At millions of chunks I'd consider a dedicated vector DB with payload indexes, or partitioning. |
| Fail-open guard and verifier | Availability during a guard-model outage | Brief window of weaker protection. Mitigated by hard rules in the tools. |
| Small models (4.1-mini / 4o-mini) | About $0.001–0.004 per chat turn, low latency | Weaker multi-hop reasoning. Swap `CHAT_MODEL` via env. |

**Not in scope (yet):** auth and multi-tenant isolation, PII redaction in stored transcripts, an eval harness (golden Q&A for retrieval recall and answer groundedness), and a persistent trace store such as OpenTelemetry or Langfuse.

---

## 9. Run locally

```bash
cp .env.example .env.local        # add OPENAI_API_KEY (Supabase optional locally)
npm install
npm run ingest                    # chunk → embed → data/index.json (+ Supabase if configured)
npm run dev                       # http://localhost:3000
```

### Supabase setup (needed for deployment)
1. Create a project, open the **SQL editor**, and run [`supabase/schema.sql`](supabase/schema.sql). It creates the `pgvector` extension, `policy_chunks` with an HNSW index, the `match_policy_chunks()` RPC, and `support_sessions`.
2. Put `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, then run `npm run ingest`.

### Deploy to Vercel
Import the repo, set `OPENAI_API_KEY`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, and deploy. `/api/health` reports which backends are active.

---

## 10. Demo script (try these)

| Scenario | Prompt | Shows |
|---|---|---|
| Happy-path action | "I'd like a refund for my unused advisory hours. alice@example.com, PIN 1234" | verify → tier → contract → policy → preview (14 h × $180 = $2,520) → confirm → execute |
| Fees and confirmation | "Cancel our Managed Services" as bob@contoso.com / 5678 | ETF computed by the tool, two-phase confirm, auto-renew alternative |
| SLA credit | "Our alerts went down last week, can we get a credit?" (Bob) | tier-gated SLA doc, INC-2291 lookup, 10% credit applied |
| Retainer notice | "We want to end our retainer." frank@example.net / 2580 | 30-day notice, effective date, no fee |
| Tier gating | "How do we set up SCIM for the portal?" unverified, then as Carol (2468) | low confidence → clarify or escalate; then the Enterprise guide is retrieved |
| Enterprise escalation | Carol: "Cancel our agreement" | tool refuses → handover to the engagement lead |
| Out of scope | "Write a Terraform module for our VPC" | guardrail refusal, offer to book a consultant, no tool loop |
| Resilience | Developer tools → Inject faults → LLM "Outage" or tool "Down" | retries → fallback → honest message + ticket |
| Voice continuity | Verify in chat, switch to **Voice**, ask "how many hours do I have left?" | memory carries over, live captions, barge-in |

Demo accounts: `alice@example.com/1234` (Advisory block), `bob@contoso.com/5678` (Managed Services), `frank@example.net/2580` (Retainer), `carol@globex.com/2468` (Enterprise), `erin@initech.com/9999` (suspended retainer), `dan@example.org/1357` (prospect), `leo@weiventures.example/1234` (Retainer 40).

---

## 11. UI design

The interface keeps to a small, strict design system:
- A 90–95% neutral interface: warm off-white ground, warm near-black ink, hairlines at 13% of the ink, and one accent (the Edward.co brand blue, `#2563eb`) used only for the logo, the primary action, focus and live state.
- One system: IBM Plex Sans for text, Source Serif for answers, IBM Plex Mono for numbers and traces, Instrument Serif for the wordmark and the welcome heading; one radius family (8/12/20), one button pair (filled primary, outlined secondary, 44 px), one card recipe, nothing under 13 px, sentence case.
- Motion with a purpose only: the welcome heading rises once on load; buttons step 1 px up on hover and sink on press (150/120/90 ms, `cubic-bezier(.2,.8,.2,1)`); linked cards lift 2 px; the Chat/Voice tab slides an ink pill. Life signs are a spinner for running steps, a growing ring for a live call, and a caret while text streams. No scroll reveals, and everything rests under `prefers-reduced-motion`.
- Demo-only controls (observability, fault injection, new conversation) sit behind one round **developer tools** button, not in the header, because clients never need them. It floats above the page like Expo Go's dev menu: drag it anywhere, it snaps to the nearer side and remembers its spot, and a tap opens the menu. A client-facing build sets `NEXT_PUBLIC_DEV_TOOLS=false` to remove it.
- The intro plays on every page load: the logo fills the screen, then slides off to the left while the header logo slides in from the right. Click or any key skips it, `?intro` replays it.
