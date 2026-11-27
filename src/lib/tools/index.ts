import { config } from "../config";
import { retrievePolicies } from "../rag/retrieve";
import type { Chaos, SessionState } from "../types";
import { dateInDays, daysSince, findByEmail, findById, monthsUntil } from "./mockdb";

// -- Tool schemas (provider-neutral; adapted for Chat Completions + Realtime) --
export interface ToolDef {
  name: string;
  label: string; // human label for the UI timeline
  description: string;
  parameters: Record<string, unknown>;
}

const ACTIONS = ["issue_refund", "cancel_engagement", "turn_off_auto_renew", "apply_service_credit", "reset_2fa"] as const;

export const TOOLS: ToolDef[] = [
  {
    name: "verify_identity",
    label: "Verifying identity",
    description:
      "Verify the client's identity with their account email and 4-digit support PIN. REQUIRED before any account-specific lookup or action. Never guess the PIN.",
    parameters: {
      type: "object",
      properties: { email: { type: "string" }, pin: { type: "string", description: "4-digit support PIN" } },
      required: ["email", "pin"],
      additionalProperties: false,
    },
  },
  {
    name: "get_subscription",
    label: "Checking engagement plan",
    description:
      "Get the verified client's engagement tier (prospect / advisory / retainer / managed / enterprise), plan, billing, payment status, last invoice, prepaid or monthly hours, and renewal date.",
    parameters: {
      type: "object",
      properties: { customer_id: { type: "string" } },
      required: ["customer_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_contract_status",
    label: "Checking contract status",
    description: "Get the verified client's contract type, status (active / in_renewal / expired / suspended), term dates and engagement lead.",
    parameters: {
      type: "object",
      properties: { customer_id: { type: "string" } },
      required: ["customer_id"],
      additionalProperties: false,
    },
  },
  {
    name: "search_policies",
    label: "Searching Edward.co policies",
    description:
      "Semantic search over Edward.co's client policies and tier-specific guides. Results are automatically filtered to the verified client's engagement tier. Use for ANY policy, billing, contract, SLA or how-to question. Cite results by their [source] id.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Self-contained search query, e.g. 'refund unused prepaid advisory hours after 30 days'" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "execute_action",
    label: "Executing account action",
    description:
      "Execute an account action for the verified client. Requires verify_identity, get_subscription and get_contract_status to have been called. Call first with confirmed_by_user=false to get a preview of consequences (fees, dates, amounts); only call with confirmed_by_user=true after the client explicitly agrees.",
    parameters: {
      type: "object",
      properties: {
        customer_id: { type: "string" },
        action: { type: "string", enum: [...ACTIONS] },
        confirmed_by_user: { type: "boolean" },
        incident_id: { type: "string", description: "Required for apply_service_credit, e.g. INC-2291" },
        reason: { type: "string" },
      },
      required: ["customer_id", "action", "confirmed_by_user"],
      additionalProperties: false,
    },
  },
  {
    name: "escalate_to_human",
    label: "Handing over to a specialist",
    description:
      "Open a ticket for an Edward.co specialist. Use when policies don't cover the question, confidence is low, the request needs the engagement lead / legal / finance, a tool keeps failing, there is a security incident or outage, or the client asks for a person.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string" },
        summary: { type: "string", description: "Concise summary of the issue for the specialist" },
        priority: { type: "string", enum: ["low", "normal", "high", "urgent"] },
      },
      required: ["reason", "summary", "priority"],
      additionalProperties: false,
    },
  },
];

export const toolLabel = (name: string) => TOOLS.find((t) => t.name === name)?.label ?? name;

export const chatTools = () =>
  TOOLS.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters } }));

export const realtimeTools = () =>
  TOOLS.map((t) => ({ type: "function" as const, name: t.name, description: t.description, parameters: t.parameters }));

// -- Execution ----------------------------------------------------------------
export type ToolOutcome = { ok: boolean; result: Record<string, unknown>; attempts: number; durationMs: number };

class ToolError extends Error {
  constructor(public code: string, message: string, public retryable = false) {
    super(message);
  }
}

export interface ToolCtx {
  state: SessionState;
  chaos?: Chaos;
  chaosUsed?: { tool: boolean };
  onRetry?: (attempt: number, err: string) => void;
}

const fail = (code: string, message: string, extra: Record<string, unknown> = {}) => ({ error: code, message, ...extra });
const jitter = (min: number, max: number) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));
const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

// The model tends to quote fees from policy text and ask "shall I proceed?" without calling the
// preview, so the client's "yes" then hits the code-level gate and has to be asked again.
// Steering it at the point where it has all the facts makes the preview the natural next call.
const ACTION_HINT =
  "Only if the client explicitly asked you to DO something (issue a refund, cancel, turn off auto-renew, apply an SLA credit, reset 2FA): once you have the relevant policy, call execute_action with confirmed_by_user=false IN THIS SAME TURN, before replying, and quote the exact figures from that preview; never calculate fees, refund amounts or effective dates yourself. If they only asked a question (what is the policy, how many hours, am I eligible), just answer it and do not call execute_action.";

const RESPONSE_TIME: Record<string, string> = {
  prospect: "within 2 business days",
  advisory: "within 1 business day",
  retainer: "within 4 business hours",
  managed: "within 1 hour for Severity 1, otherwise 1 business day",
  enterprise: "within 1 hour, plus your engagement lead",
};

function requireVerified(state: SessionState, customerId?: string) {
  if (!state.verifiedCustomerId) throw new ToolError("AUTH_REQUIRED", "Client identity is not verified. Call verify_identity first.");
  if (customerId && customerId !== state.verifiedCustomerId)
    throw new ToolError("FORBIDDEN", "customer_id does not match the verified client for this session.");
  const c = findById(state.verifiedCustomerId);
  if (!c) throw new ToolError("NOT_FOUND", "Client record not found.");
  return c;
}

async function impl(name: string, args: Record<string, unknown>, ctx: ToolCtx): Promise<Record<string, unknown>> {
  const s = ctx.state;
  switch (name) {
    case "verify_identity": {
      await jitter(250, 600);
      if (s.failedVerifications >= 3) return fail("LOCKED", "Too many failed attempts. The client must reset their support PIN by email.");
      const c = findByEmail(String(args.email ?? ""));
      if (!c || c.pin !== String(args.pin ?? "").trim()) {
        s.failedVerifications++;
        return fail("VERIFICATION_FAILED", "Email and PIN do not match.", { attempts_remaining: Math.max(0, 3 - s.failedVerifications) });
      }
      s.verifiedCustomerId = c.id;
      s.customerName = c.name;
      s.failedVerifications = 0;
      return { verified: true, customer_id: c.id, name: c.name, company: c.company };
    }
    case "get_subscription": {
      await jitter(300, 700);
      const c = requireVerified(s, args.customer_id as string);
      s.tier = c.engagement.tier;
      s.subscriptionChecked = true;
      const e = c.engagement;
      return {
        customer_id: c.id,
        company: c.company,
        tier: e.tier,
        plan: e.plan,
        billing: e.billing,
        payment_status: e.status,
        last_invoice: e.lastInvoiceDate ? { date: e.lastInvoiceDate, amount_usd: e.lastInvoiceAmount, days_ago: daysSince(e.lastInvoiceDate) } : null,
        prepaid_hours: e.prepaidHours
          ? {
              purchased: e.prepaidHours.purchased,
              used: e.prepaidHours.used,
              remaining: e.prepaidHours.purchased - e.prepaidHours.used,
              rate_usd: e.hourlyRate,
              purchased_on: e.prepaidHours.purchasedOn,
              days_since_purchase: daysSince(e.prepaidHours.purchasedOn),
              expires_on: e.prepaidHours.expiresOn,
            }
          : null,
        monthly_hours: e.monthlyHours
          ? { included: e.monthlyHours, used_this_period: e.monthlyHoursUsed ?? 0, remaining_this_period: e.monthlyHours - (e.monthlyHoursUsed ?? 0) }
          : null,
        monthly_fee_usd: e.monthlyFee || null,
        renewal_date: e.renewalDate,
        refunds_last_12_months: e.refundsLast12mo,
        sso_enforced: e.ssoEnforced,
      };
    }
    case "get_contract_status": {
      await jitter(300, 700);
      const c = requireVerified(s, args.customer_id as string);
      s.contractStatus = c.contract.status;
      s.contractChecked = true;
      return {
        customer_id: c.id,
        contract_type: c.contract.type,
        status: c.contract.status,
        start_date: c.contract.startDate ?? null,
        end_date: c.contract.endDate ?? null,
        months_remaining: monthsUntil(c.contract.endDate),
        monthly_value_usd: c.contract.monthlyValue ?? null,
        engagement_lead: c.contract.engagementLead ?? null,
        next_step: ACTION_HINT,
      };
    }
    case "search_policies": {
      const r = await retrievePolicies(String(args.query ?? ""), s.tier ?? "public");
      return {
        query: r.query,
        filtered_for_tier: r.tier,
        confidence: r.confidence,
        top_score: r.topScore,
        results: r.chunks.map((c) => ({ source: c.id, title: `${c.title} > ${c.section}`, score: c.score, text: c.content })),
        guidance:
          r.confidence === "low"
            ? "NO sufficiently relevant policy found. Do NOT answer from general knowledge. If the question was vague, you may search once more with a clearer query; otherwise call escalate_to_human and tell the client no policy covers it, giving the ticket ID."
            : r.confidence === "medium"
              ? "Partially relevant matches. Answer only what the text explicitly supports; otherwise escalate."
              : "Answer strictly from these results and cite [source] ids.",
        ...(s.subscriptionChecked && s.contractChecked && !s.pendingPreview ? { next_step: ACTION_HINT } : {}),
        _meta: { backend: r.backend, embedding_tokens: r.embeddingTokens, dropped_below_threshold: r.droppedBelowThreshold },
      };
    }
    case "execute_action":
      return executeAction(args, s);
    case "escalate_to_human": {
      await jitter(200, 400);
      const ticketId = `ESC-${Math.floor(10000 + Math.random() * 89999)}`;
      s.escalations.push({ ticketId, reason: String(args.reason ?? ""), ts: Date.now() });
      const lead = s.verifiedCustomerId ? findById(s.verifiedCustomerId)?.contract.engagementLead : undefined;
      return {
        ticket_id: ticketId,
        priority: args.priority ?? "normal",
        expected_response: RESPONSE_TIME[s.tier ?? "prospect"] ?? RESPONSE_TIME.prospect,
        assigned_to: lead ? `Engagement lead (${lead})` : s.tier === "managed" ? "Managed Services on-call" : "Client Success",
      };
    }
    default:
      throw new ToolError("UNKNOWN_TOOL", `Unknown tool ${name}`);
  }
}

async function executeAction(args: Record<string, unknown>, s: SessionState): Promise<Record<string, unknown>> {
  await jitter(400, 900);
  const c = requireVerified(s, args.customer_id as string);
  if (!s.subscriptionChecked || !s.contractChecked)
    return fail("PRECONDITION_FAILED", "Call get_subscription and get_contract_status before executing actions.");
  const action = String(args.action);
  // Two-phase commit, enforced here rather than trusted to the model: a confirmed call only
  // executes if this exact action was previewed to this client in the last 30 minutes.
  const p = s.pendingPreview;
  const previewed = !!p && p.action === action && p.customerId === c.id && Date.now() - p.ts < 30 * 60_000;
  const skippedPreview = args.confirmed_by_user === true && !previewed;
  const confirmed = args.confirmed_by_user === true && previewed;
  const e = c.engagement;

  const blocked = (message: string, next?: string) => fail("ACTION_NOT_ALLOWED", message, next ? { next_step: next } : {});
  const preview = (summary: string, details: Record<string, unknown> = {}) => {
    s.pendingPreview = { action, customerId: c.id, ts: Date.now() };
    return {
      status: "needs_confirmation",
      action,
      summary,
      ...details,
      ...(skippedPreview ? { note: "Not executed: the client has not seen this preview yet. Show it first." } : {}),
      instruction: "Explain this to the client and ask for an explicit yes before calling again with confirmed_by_user=true.",
    };
  };
  const done = (summary: string, details: Record<string, unknown> = {}) => {
    const id = `ACT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    s.actions.push({ id, action, ts: Date.now() });
    s.pendingPreview = undefined; // one confirmation, one execution
    return { status: "completed", confirmation_id: id, action, summary, ...details };
  };
  if (s.actions.some((a) => a.action === action) && action !== "reset_2fa")
    return blocked(`${action} was already completed in this session (${s.actions.find((a) => a.action === action)!.id}).`, "Do not repeat it; share the earlier confirmation ID.");

  if (e.status !== "active" && action !== "reset_2fa")
    return blocked(`The engagement is ${e.status}; account changes are blocked until the outstanding balance is paid.`, "Direct the client to Client portal → Billing → Invoices.");

  switch (action) {
    case "issue_refund": {
      if (e.tier === "prospect") return blocked("There are no payments on this account to refund.");
      if (e.tier === "enterprise") return blocked("Enterprise refunds and credits follow the MSA.", "escalate_to_human to the engagement lead.");
      if (e.tier === "retainer") return blocked("Retainer fees are not refundable; unused hours roll over one month.", "Offer cancel_engagement with 30 days' notice if they want to stop.");
      if (e.tier === "managed") return blocked("Managed Services fees are not refunded; SLA breaches are compensated with service credits.", "Offer apply_service_credit if there was a qualifying incident.");
      if (e.refundsLast12mo >= 1) return blocked("The client already received a refund in the last 12 months (limit 1).");
      const ph = e.prepaidHours!;
      const age = daysSince(ph.purchasedOn);
      if (age > 30) return blocked(`The block was bought ${age} days ago; unused hours are refundable only within 30 days of purchase.`, "Unused hours stay valid until the block expires.");
      const remaining = ph.purchased - ph.used;
      if (remaining <= 0) return blocked("All prepaid hours in this block have been used.");
      const amount = remaining * e.hourlyRate;
      if (!confirmed)
        return preview(`Refund ${remaining} unused hours × ${usd(e.hourlyRate)} = ${usd(amount)} to the original payment method (5–10 business days). The block then closes, and the ${ph.used} hours already used stay billed.`, { amount_usd: amount, hours_refunded: remaining });
      return done(`Refunded ${usd(amount)} for ${remaining} unused hours to the original payment method.`, { amount_usd: amount, eta: "5–10 business days" });
    }
    case "cancel_engagement": {
      if (e.tier === "prospect") return blocked("There is no active engagement to cancel.");
      if (e.tier === "advisory") return blocked("Advisory blocks have no ongoing contract to cancel; unused hours stay valid until the block expires.", "If within 30 days of purchase, offer issue_refund for unused hours.");
      if (c.contract.type === "enterprise_msa") return blocked("Enterprise agreements cannot be cancelled by support.", "escalate_to_human to the engagement lead and Legal.");
      if (c.contract.type === "annual_term" && c.contract.status === "active") {
        const months = monthsUntil(c.contract.endDate);
        const fee = c.contract.monthlyValue ?? e.monthlyFee;
        const etf = Math.round(0.5 * fee * months);
        if (!confirmed)
          return preview(`Cancelling the active Managed Services term now incurs an early termination fee of ${usd(etf)} (50% × ${months} remaining months × ${usd(fee)}). Alternative: turn off auto-renewal at no cost; service then ends ${c.contract.endDate}.`, { early_termination_fee_usd: etf, months_remaining: months });
        return done(`Managed Services term cancelled. Early termination fee ${usd(etf)} will be invoiced; the handover package follows within 10 business days.`, { early_termination_fee_usd: etf });
      }
      const effective = dateInDays(30);
      if (!confirmed)
        return preview(`Cancel the ${e.plan} with 30 days' notice: it stays active and invoiced until ${effective}, then ends. No fee. Rolled-over hours expire on that date.`, { effective_date: effective });
      return done(`${e.plan} will end on ${effective} after the 30-day notice period. No fee.`, { effective_date: effective });
    }
    case "turn_off_auto_renew": {
      if (e.billing !== "annual") return blocked("Auto-renewal only applies to Managed Services annual terms.");
      if (!confirmed) return preview(`Turn off auto-renewal; Managed Services stay active until ${c.contract.endDate} and then end. No fee.`);
      return done(`Auto-renewal turned off. Managed Services end on ${c.contract.endDate}.`);
    }
    case "apply_service_credit": {
      if (!["managed", "enterprise"].includes(e.tier)) return blocked(`${e.plan} is consulting time and has no availability SLA or service credits.`);
      // INC-2291 is the only SLA-qualifying incident this period, so it is the default; the preview names it for the client to confirm
      const inc = String(args.incident_id || "INC-2291").toUpperCase();
      if (inc !== "INC-2291") return blocked(`Incident ${inc} is not an SLA-qualifying incident in the log. The only qualifying incident this period is INC-2291 (Nov 18, monitoring and alerting outage, US-East).`, "Check with the client whether they mean INC-2291, or escalate.");
      const credit = Math.round(e.monthlyFee * 0.1);
      if (!confirmed) return preview(`Apply a 10% service credit (${usd(credit)}) for INC-2291 (Nov 18, 3h10m monitoring and alerting outage in US-East) to the next invoice.`, { credit_usd: credit, incident_id: inc });
      return done(`Service credit of ${usd(credit)} applied to the next invoice.`, { credit_usd: credit, incident_id: inc });
    }
    case "reset_2fa": {
      if (e.ssoEnforced) return blocked("SSO is enforced for this organisation; 2FA is managed by their identity provider.", "Refer the user to their IT admin.");
      if (!confirmed) return preview("Email a client-portal 2FA reset link (valid 30 minutes) to the account email.");
      return done(`2FA reset link sent to ${c.email.replace(/^(.).*(@.*)$/, "$1***$2")}.`);
    }
    default:
      return blocked(`Unsupported action ${action}.`);
  }
}

function shouldInjectFault(name: string, ctx: ToolCtx, attempt: number): boolean {
  const mode = ctx.chaos?.tool ?? "none";
  if (mode === "none") return false;
  const target = ctx.chaos?.toolName && ctx.chaos.toolName !== "any" ? ctx.chaos.toolName : null;
  if (target && target !== name) return false;
  if (!target && ctx.chaosUsed?.tool && attempt === 1) return false; // "any": break only the first tool of the turn
  if (mode === "transient" && attempt > 1) return false; // fails once, retry succeeds
  if (ctx.chaosUsed) ctx.chaosUsed.tool = true;
  return true;
}

/** Run a tool with timeout, one retry on retryable errors, and fault injection. Never throws. */
export async function runTool(name: string, rawArgs: string | Record<string, unknown>, ctx: ToolCtx): Promise<ToolOutcome> {
  const t0 = Date.now();
  let args: Record<string, unknown>;
  try {
    args = typeof rawArgs === "string" ? (rawArgs ? JSON.parse(rawArgs) : {}) : rawArgs;
  } catch {
    return { ok: false, result: fail("BAD_ARGUMENTS", "Tool arguments were not valid JSON."), attempts: 1, durationMs: 0 };
  }
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await Promise.race([
        (async () => {
          if (shouldInjectFault(name, ctx, attempt)) {
            await jitter(300, 500);
            throw new ToolError("UPSTREAM_UNAVAILABLE", `[chaos] ${name} backend returned 503`, true);
          }
          return impl(name, args, ctx);
        })(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new ToolError("TIMEOUT", `${name} timed out after ${config.toolTimeoutMs}ms`, true)), config.toolTimeoutMs)),
      ]);
      return { ok: !("error" in result), result, attempts: attempt, durationMs: Date.now() - t0 };
    } catch (e) {
      const err = e instanceof ToolError ? e : new ToolError("INTERNAL", e instanceof Error ? e.message : String(e), true);
      if (err.retryable && attempt < maxAttempts) {
        ctx.onRetry?.(attempt, err.message);
        await jitter(300, 500);
        continue;
      }
      return {
        ok: false,
        result: fail(err.code, err.message, {
          retryable: false,
          guidance: err.retryable ? "This system is unavailable right now. Apologise, tell the client what you could not do, and offer escalate_to_human." : undefined,
        }),
        attempts: attempt,
        durationMs: Date.now() - t0,
      };
    }
  }
  return { ok: false, result: fail("INTERNAL", "unreachable"), attempts: maxAttempts, durationMs: Date.now() - t0 };
}
