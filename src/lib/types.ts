// Types shared by server and client.

export type Channel = "chat" | "voice";

export type SpanKind = "guard" | "llm" | "tool" | "retrieval" | "verify" | "fallback" | "realtime";

export interface Span {
  id: string;
  kind: SpanKind;
  name: string;
  startMs: number; // relative to trace start
  durationMs: number;
  status: "ok" | "error" | "retried" | "skipped";
  model?: string;
  attempt?: number;
  tokens?: { input: number; output: number; cachedInput?: number; audioInput?: number; audioOutput?: number };
  costUsd?: number;
  input?: unknown; // prompt / tool args (truncated)
  output?: unknown; // completion / tool result (truncated)
  error?: string;
}

export interface Trace {
  id: string;
  turnId: string;
  channel: Channel;
  userText: string;
  startedAt: number; // epoch ms
  totalMs: number;
  ttftMs?: number; // time to first streamed token
  spans: Span[];
  totals: { inputTokens: number; outputTokens: number; costUsd: number; llmCalls: number; toolCalls: number };
}

export type StepKind = "guard" | "think" | "tool" | "retrieval" | "verify" | "fallback" | "escalation";

export interface Step {
  id: string;
  kind: StepKind;
  label: string;
  status: "running" | "done" | "error" | "warning";
  detail?: string;
  durationMs?: number;
  tool?: string;
  args?: unknown;
  result?: unknown;
}

export type Verification = { status: "passed" | "failed" | "skipped"; detail: string };

// Server-Sent Events emitted by /api/chat
export type AgentEvent =
  | { type: "turn_start"; turnId: string }
  | { type: "step"; step: Step }
  | { type: "token"; delta: string }
  | { type: "verification"; verification: Verification }
  | { type: "escalation"; ticketId: string; reason: string }
  | { type: "state"; state: PublicSessionState }
  | { type: "trace"; trace: Trace }
  | { type: "error"; message: string; kind: string; retryable: boolean }
  | { type: "done" };

export interface StoredMessage {
  role: "user" | "assistant";
  content: string;
  channel: Channel;
  ts: number;
}

export interface SessionState {
  verifiedCustomerId?: string;
  customerName?: string;
  tier?: string;
  subscriptionChecked?: boolean;
  contractStatus?: string;
  contractChecked?: boolean;
  failedVerifications: number;
  actions: { id: string; action: string; ts: number }[];
  escalations: { ticketId: string; reason: string; ts: number }[];
  /** Last action preview shown to the client; a confirmed execute must match it (enforced in code). */
  pendingPreview?: { action: string; customerId: string; ts: number };
}

export type PublicSessionState = Pick<
  SessionState,
  "verifiedCustomerId" | "customerName" | "tier" | "contractStatus" | "actions" | "escalations"
>;

export interface Session {
  id: string;
  messages: StoredMessage[];
  state: SessionState;
  updatedAt: number;
}

// Fault injection controls exposed in the UI so reviewers can see fallbacks.
export interface Chaos {
  llm?: "none" | "timeout" | "rate_limit" | "outage";
  tool?: "none" | "transient" | "hard";
  toolName?: string; // which tool to break ("any" = first tool called)
}
