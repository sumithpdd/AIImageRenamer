/**
 * Token accounting + estimated spend for Gemini calls.
 * Inspired by AIDevCampHalloweenHack usage tracking.
 */

export type UsageOperation = 'analyze' | 'rename' | 'scan' | 'organize' | 'cleanup' | 'other';

export interface TokenUsage {
  input: number;
  output: number;
  thinking: number;
  total: number;
}

export interface UsageEvent {
  id: string;
  projectId?: string;
  projectName?: string;
  jobId?: string;
  operation: UsageOperation;
  model?: string;
  /** Per-call or rollup label, e.g. image filename */
  label?: string;
  usage: TokenUsage;
  /** Estimated USD cost for this event */
  costUsd: number;
  createdAt: string;
}

/** Shape returned by @google/genai generateContent (`usageMetadata`). */
export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
  prompt_token_count?: number;
  candidates_token_count?: number;
  thoughts_token_count?: number;
  total_token_count?: number;
}

/** USD per 1M tokens — override via env if needed */
export interface ModelPricing {
  inputPerMillion: number;
  outputPerMillion: number;
  thinkingPerMillion?: number;
}

/**
 * Defaults aligned with https://ai.google.dev/gemini-api/docs/pricing (approx).
 * Env overrides: GEMINI_PRICE_INPUT_PER_M / GEMINI_PRICE_OUTPUT_PER_M
 */
const DEFAULT_FLASH: ModelPricing = {
  inputPerMillion: Number(process.env.GEMINI_PRICE_INPUT_PER_M || 0.1),
  outputPerMillion: Number(process.env.GEMINI_PRICE_OUTPUT_PER_M || 0.4),
  thinkingPerMillion: Number(process.env.GEMINI_PRICE_THINKING_PER_M || 0.4)
};

const DEFAULT_PRO: ModelPricing = {
  inputPerMillion: Number(process.env.GEMINI_PRICE_PRO_INPUT_PER_M || 1.25),
  outputPerMillion: Number(process.env.GEMINI_PRICE_PRO_OUTPUT_PER_M || 5),
  thinkingPerMillion: Number(process.env.GEMINI_PRICE_PRO_THINKING_PER_M || 5)
};

const MODEL_PRICING: Record<string, ModelPricing> = {
  'gemini-3-flash-preview': DEFAULT_FLASH,
  'gemini-3-pro-preview': DEFAULT_PRO,
  'gemini-2.0-flash': DEFAULT_FLASH,
  'gemini-2.0-pro': DEFAULT_PRO,
  'gemini-1.5-flash': {
    inputPerMillion: 0.075,
    outputPerMillion: 0.3
  },
  'gemini-1.5-pro': DEFAULT_PRO
};

export function emptyUsage(): TokenUsage {
  return { input: 0, output: 0, thinking: 0, total: 0 };
}

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    thinking: a.thinking + b.thinking,
    total: a.total + b.total
  };
}

export function extractUsageFromResponse(res: any): TokenUsage {
  const meta: GeminiUsageMetadata | undefined =
    res?.usageMetadata ||
    res?.response?.usageMetadata ||
    res?.usage ||
    undefined;

  if (!meta) return emptyUsage();

  const input = meta.promptTokenCount ?? meta.prompt_token_count ?? 0;
  const output = meta.candidatesTokenCount ?? meta.candidates_token_count ?? 0;
  const thinking = meta.thoughtsTokenCount ?? meta.thoughts_token_count ?? 0;
  const total =
    meta.totalTokenCount ??
    meta.total_token_count ??
    input + output + thinking;

  return { input, output, thinking, total };
}

export function pricingForModel(model?: string): ModelPricing {
  if (!model) return DEFAULT_FLASH;
  if (MODEL_PRICING[model]) return MODEL_PRICING[model];
  const lower = model.toLowerCase();
  if (lower.includes('pro')) return DEFAULT_PRO;
  return DEFAULT_FLASH;
}

export function estimateCostUsd(usage: TokenUsage, model?: string): number {
  const pricing = pricingForModel(model);
  const input = (usage.input / 1_000_000) * pricing.inputPerMillion;
  const output = (usage.output / 1_000_000) * pricing.outputPerMillion;
  const thinking =
    (usage.thinking / 1_000_000) * (pricing.thinkingPerMillion ?? pricing.outputPerMillion);
  return input + output + thinking;
}

export function fmtTokens(n: number): string {
  return Math.round(n || 0).toLocaleString('en-GB');
}

export function fmtUsd(n: number): string {
  if (!n || n < 0.0001) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

export function describeUsage(u: TokenUsage | undefined): string {
  if (!u || !u.total) return '0 tokens';
  const parts = [`in ${fmtTokens(u.input)}`, `out ${fmtTokens(u.output)}`];
  if (u.thinking) parts.push(`thinking ${fmtTokens(u.thinking)}`);
  return `${fmtTokens(u.total)} tokens (${parts.join(' · ')})`;
}
