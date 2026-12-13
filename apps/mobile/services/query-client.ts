import { QueryClient } from '@tanstack/react-query';

/**
 * Determines whether a failed React Query request should be automatically retried.
 * Never retries auth/client 4xx errors or missing-session sentinels; retries transient
 * network drops, 5xx responses, and Render cold-start timeouts up to 2 times.
 */
export function shouldRetryQueryError(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  const err = error as {
    name?: string;
    status?: number;
    response?: { status?: number };
  } | null;

  if (!err) return true;
  if (err.name === 'SessionExpiredError' || err.name === 'NoSessionError') {
    return false;
  }

  const status = err.response?.status ?? err.status;
  if (
    typeof status === 'number' &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  ) {
    return false;
  }

  return true;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetryQueryError,
      retryDelay: attemptIndex => Math.min(1200 * 2 ** attemptIndex, 6000),
      staleTime: 20 * 1000,
      refetchOnMount: true,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    },
  },
});
