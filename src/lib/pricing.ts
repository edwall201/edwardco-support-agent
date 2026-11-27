// USD per 1M tokens. Public list prices at time of writing — treat cost as an
// *estimate* (cached-input discounts are applied when the API reports them).
type Price = { input: number; cachedInput?: number; output: number; audioInput?: number; audioOutput?: number };

export const PRICES: Record<string, Price> = {
  "gpt-4.1": { input: 2.0, cachedInput: 0.5, output: 8.0 },
  "gpt-4.1-mini": { input: 0.4, cachedInput: 0.1, output: 1.6 },
  "gpt-4.1-nano": { input: 0.1, cachedInput: 0.025, output: 0.4 },
  "gpt-4o": { input: 2.5, cachedInput: 1.25, output: 10.0 },
  "gpt-4o-mini": { input: 0.15, cachedInput: 0.075, output: 0.6 },
  "text-embedding-3-small": { input: 0.02, output: 0 },
  "text-embedding-3-large": { input: 0.13, output: 0 },
  "gpt-realtime": { input: 4.0, cachedInput: 0.4, output: 16.0, audioInput: 32.0, audioOutput: 64.0 },
  "gpt-realtime-mini": { input: 0.6, cachedInput: 0.06, output: 2.4, audioInput: 10.0, audioOutput: 20.0 },
};

function priceFor(model: string): Price | undefined {
  if (PRICES[model]) return PRICES[model];
  // dated snapshots, e.g. gpt-4.1-mini-2025-04-14
  const base = Object.keys(PRICES)
    .sort((a, b) => b.length - a.length)
    .find((k) => model.startsWith(k));
  return base ? PRICES[base] : undefined;
}

export function estimateCost(
  model: string,
  u: { input?: number; cachedInput?: number; output?: number; audioInput?: number; audioOutput?: number },
): number {
  const p = priceFor(model);
  if (!p) return 0;
  const cached = u.cachedInput ?? 0;
  const freshInput = Math.max(0, (u.input ?? 0) - cached);
  const usd =
    freshInput * p.input +
    cached * (p.cachedInput ?? p.input) +
    (u.output ?? 0) * p.output +
    (u.audioInput ?? 0) * (p.audioInput ?? p.input) +
    (u.audioOutput ?? 0) * (p.audioOutput ?? p.output);
  return usd / 1_000_000;
}
