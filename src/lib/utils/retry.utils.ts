/**
 * Retry helpers for transient Google API / GCS / Firestore failures.
 */

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** Extract a readable message from Google-style errors (often JSON in .message). */
export function formatGoogleError(error: unknown): string {
  const raw = String((error as any)?.message || error || 'Unknown error');

  try {
    const parsed = JSON.parse(raw);
    const nested = parsed?.error || parsed;
    if (nested?.message) {
      const status = nested.status || nested.code;
      return status ? `${nested.message} (${status})` : String(nested.message);
    }
  } catch {
    // not JSON
  }

  const jsonMatch = raw.match(/\{[\s\S]*"message"\s*:\s*"([^"]+)"/);
  if (jsonMatch?.[1]) {
    return jsonMatch[1];
  }

  return raw.length > 240 ? `${raw.slice(0, 240)}…` : raw;
}

export function isTransientGoogleError(error: unknown): boolean {
  const code = String((error as any)?.code || (error as any)?.status || '');
  const msg = String((error as any)?.message || error || '').toLowerCase();
  const formatted = formatGoogleError(error).toLowerCase();

  return (
    code === '503' ||
    code === '429' ||
    code === '500' ||
    code === '8' || // gRPC UNAVAILABLE
    code === '4' || // gRPC DEADLINE_EXCEEDED
    msg.includes('unavailable') ||
    msg.includes('deadline expired') ||
    msg.includes('deadline exceeded') ||
    msg.includes('timeout') ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('too many requests') ||
    formatted.includes('unavailable') ||
    formatted.includes('deadline')
  );
}

export async function withRetries<T>(
  fn: (attempt: number) => Promise<T>,
  options?: {
    retries?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
    shouldRetry?: (error: unknown, attempt: number) => boolean;
    onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
  }
): Promise<T> {
  const retries = options?.retries ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 800;
  const maxDelayMs = options?.maxDelayMs ?? 12_000;
  const shouldRetry = options?.shouldRetry ?? isTransientGoogleError;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= retries || !shouldRetry(error, attempt)) {
        throw error;
      }
      const delayMs = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
      // small jitter to avoid thundering herd under concurrency
      const jitter = Math.floor(Math.random() * 250);
      options?.onRetry?.(error, attempt + 1, delayMs + jitter);
      await sleep(delayMs + jitter);
    }
  }
  throw lastError;
}
