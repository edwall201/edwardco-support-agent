import type { Channel, Step, Verification } from "../types";

export interface UIMessage {
  id: string;
  role: "user" | "assistant";
  channel: Channel;
  content: string;
  steps: Step[];
  status: "streaming" | "done" | "error" | "interrupted";
  verification?: Verification;
  escalation?: { ticketId: string; reason: string };
  error?: { message: string; kind: string; retryable: boolean };
  retryText?: string; // user text to resend on retry
  traceId?: string;
  ts: number;
}

export const newId = (p = "m") => `${p}_${Math.random().toString(36).slice(2, 10)}`;

export function upsertStep(steps: Step[], s: Step): Step[] {
  const i = steps.findIndex((x) => x.id === s.id);
  if (i === -1) return [...steps, s];
  const copy = steps.slice();
  copy[i] = { ...copy[i], ...s };
  return copy;
}
