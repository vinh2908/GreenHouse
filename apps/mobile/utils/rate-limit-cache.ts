// utils/rate-limit-cache.ts — Pure helpers for 429 retry/backoff and non-empty cache fallback (R32).

export const MAX_429_RETRIES = 2;

export function isNetworkError(err: unknown): boolean {
  const e = err as { response?: unknown } | null;
  return !!e && typeof e === 'object' && !e.response;
}

export function isRateLimitError(err: unknown): boolean {
  const e = err as { response?: { status?: number } } | null;
  return e?.response?.status === 429;
}

export function shouldFallbackToOfflineCache(err: unknown): boolean {
  return isNetworkError(err) || isRateLimitError(err);
}

export function hasNonEmptyJobList(data: unknown): boolean {
  if (!data) return false;
  if (Array.isArray(data)) return data.length > 0;
  if (typeof data === 'object') {
    const obj = data as { items?: unknown[]; jobs?: unknown[] };
    if (Array.isArray(obj.items)) return obj.items.length > 0;
    if (Array.isArray(obj.jobs)) return obj.jobs.length > 0;
  }
  return false;
}

export function shouldRetryRateLimit(
  config: { method?: string; _rateLimitRetryCount?: number } | null | undefined,
  err: unknown,
): boolean {
  if (!config || !isRateLimitError(err)) return false;
  const method = String(config.method || 'get').toLowerCase();
  if (method !== 'get' && method !== 'head') return false;
  return (config._rateLimitRetryCount ?? 0) < MAX_429_RETRIES;
}

export function getRateLimitRetryDelayMs(
  err: unknown,
  attempt: number,
  randomFn: () => number = Math.random,
): number {
  const headers = (err as { response?: { headers?: Record<string, string | undefined> } })?.response
    ?.headers;
  const rawRetryAfter = headers?.['retry-after'] ?? headers?.['Retry-After'];
  if (rawRetryAfter != null) {
    const sec = Number(rawRetryAfter);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(8000, Math.round(sec * 1000));
    }
  }
  const baseMs = 800 * Math.pow(2, Math.max(0, attempt));
  const jitterMs = Math.round(Math.max(0, Math.min(1, randomFn())) * 400);
  return Math.min(8000, baseMs + jitterMs);
}

/**
 * R32: Khi lỗi mạng / 429, giữ nguyên dữ liệu đang hiển thị (previousData) nếu có,
 * hoặc fallback sang cache CHỈ KHI cache có phần tử thực sự (không bao giờ rơi về [] giả).
 */
export function resolveListFallbackOnError<T>(
  err: unknown,
  previousData: T | null | undefined,
  cachedData: unknown,
): T | null {
  if (!shouldFallbackToOfflineCache(err)) return null;
  if (hasNonEmptyJobList(previousData)) {
    return previousData as T;
  }
  if (hasNonEmptyJobList(cachedData)) {
    if (
      previousData &&
      typeof previousData === 'object' &&
      !Array.isArray(previousData) &&
      Array.isArray(cachedData)
    ) {
      return { ...(previousData as Record<string, unknown>), items: cachedData } as T;
    }
    return cachedData as T;
  }
  return null;
}
