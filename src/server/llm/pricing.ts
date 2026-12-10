/**
 * USD per million tokens, Anthropic first-party list prices (prompts under 100K tokens).
 * Used to log what each fallback call cost; update when prices change.
 */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICES[model];
  if (!price) return 0; // unknown model: still logged, cost reported as 0
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

export function hasKnownPrice(model: string): boolean {
  return model in PRICES;
}
